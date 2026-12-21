import { lstatSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { OUTPUT_NAMES } from './conversion.ts';
import { runProcess } from '../process.ts';
import { inspectWebp } from './webp.ts';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { exceedsConservativeDuration, MEDIA_DURATION_TOLERANCE } from './export-policy.ts';
import { applyDirectSoundExif, directSoundHash, hasDirectSoundExif, verifyDirectSoundExif } from './direct-exif.ts';
import { assertCustomDirectOptions, assertDirectDuration, directProfile, staticAudioLimit,
  type CustomDirectOptions, type DirectProfileId } from './direct-profile.ts';

type Frame = { best_effort_timestamp_time?: string; pts_time?: string; pkt_duration_time?: string; duration_time?: string };
type Stream = { codec_type?: string; codec_name?: string; width?: number; height?: number; channels?: number; sample_rate?: string; duration?: string; nb_read_frames?: string; avg_frame_rate?: string };
type Probe = { streams?: Stream[]; format?: { duration?: string; format_name?: string }; frames?: Frame[] };

export type MediaValidation = {
  directory: string;
  durationRequested: number;
  webp: { bytes: number; codec: string; width: number; height: number; frames: number; duration: number };
  audio: { codec: string; channels: number; duration: number };
  mp4: { duration: number };
  avDelta: number;
  hashes?: { webp: string; audio: string };
  directProfileId?: DirectProfileId;
  custom?: CustomDirectOptions;
};

function finite(values: unknown[]): number | undefined {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) return number;
  }
}

function frameDuration(probe: Probe): number | undefined {
  const frames = probe.frames ?? [];
  let end = 0;
  for (const frame of frames) {
    const start = finite([frame.best_effort_timestamp_time, frame.pts_time]) ?? 0;
    const duration = finite([frame.duration_time, frame.pkt_duration_time]) ?? 0;
    end = Math.max(end, start + duration);
  }
  if (end > 0) return end;
  const video = probe.streams?.find((stream) => stream.codec_type === 'video');
  const count = Number(video?.nb_read_frames);
  const [num, den] = String(video?.avg_frame_rate ?? '').split('/').map(Number);
  return Number.isFinite(count) && count > 0 && num > 0 && den > 0 ? count / (num / den) : undefined;
}

function probe(path: string, includeFrames = true): Probe {
  return JSON.parse(runProcess('ffprobe', ['-v', 'error', ...(includeFrames ? ['-count_frames', '-show_frames'] : []),
    '-show_streams', '-show_format', '-of', 'json', path])) as Probe;
}

function requireRegularFile(path: string): void {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Arquivo inválido ou link simbólico não permitido: ${path}`);
}

function sha256Bytes(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }
function sha256(path: string): string { return sha256Bytes(readFileSync(path)); }

export function validateOutputDirectory(inputDirectory: string,
  options: { requireSoundExif?: boolean; directProfileId?: DirectProfileId; custom?: CustomDirectOptions } = {}): MediaValidation {
  if (options.directProfileId === 'custom') assertCustomDirectOptions(options.custom);
  const profile = directProfile(options.directProfileId, staticAudioLimit(process.env.ZAPSTICKER_STATIC_MAX_SECONDS), options.custom);
  const directory = resolve(inputDirectory);
  const [mp4Path, webpPath, audioPath, manifestPath] = OUTPUT_NAMES.map((name) => join(directory, name));
  for (const path of [mp4Path, webpPath, audioPath, manifestPath]) requireRegularFile(path);

  let manifest: Record<string, unknown>;
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>; }
  catch { throw new Error('manifest.json ausente, inválido ou adulterado.'); }
  const requested = Number(manifest.durationRequested);
  if (profile.experimental
    ? manifest.schemaVersion !== 4 || manifest.directProfile !== profile.id || manifest.soundExif !== true
    : manifest.schemaVersion !== 2) {
    throw new Error('Manifesto antigo ou incompatível com o perfil selecionado.');
  }
  if (profile.custom && !isDeepStrictEqual(manifest.custom, profile.custom)) throw new Error('Configuração personalizada diverge do manifesto.');
  if (!profile.experimental && (!Number.isFinite(requested) || requested <= 0 || exceedsConservativeDuration(requested))) throw new Error('Duração inválida no manifesto.');
  assertDirectDuration(requested, profile);
  const audioBytes = statSync(audioPath).size;
  if (audioBytes <= 0 || audioBytes > profile.oggBytes) throw new Error('Ogg fora do orçamento do perfil de envio.');
  const webpBytes = statSync(webpPath).size;
  if (webpBytes <= 0 || webpBytes > profile.webpBytes) throw new Error(`figurinha.webp excede ${profile.webpBytes} bytes ou está vazia.`);
  const webpBuffer = readFileSync(webpPath);
  if (Number(manifest.webpBytes) !== webpBytes || webpBuffer.length !== webpBytes) throw new Error('figurinha.webp não corresponde ao tamanho registrado no manifesto.');
  if (Number(manifest.audioBytes) !== audioBytes) throw new Error('audio.ogg não corresponde ao tamanho registrado no manifesto.');
  const hashes = { webp: sha256Bytes(webpBuffer), audio: sha256(audioPath) };
  if (manifest.mp4Sha256 !== sha256(mp4Path) || manifest.webpSha256 !== hashes.webp || manifest.audioSha256 !== hashes.audio) throw new Error('Uma mídia foi adulterada ou não corresponde aos hashes do manifesto.');
  if (options.requireSoundExif || manifest.soundExif === true) verifyDirectSoundExif(webpBuffer, directSoundHash(readFileSync(audioPath)), profile.static);

  const webpInfo = inspectWebp(webpBuffer);
  const audioProbe = probe(audioPath, !profile.custom);
  const mp4Probe = probe(mp4Path, !profile.custom);
  const audio = audioProbe.streams?.find((stream) => stream.codec_type === 'audio');
  const cutVideo = mp4Probe.streams?.find((stream) => stream.codec_type === 'video');
  const cutAudio = mp4Probe.streams?.find((stream) => stream.codec_type === 'audio');
  if (webpInfo.width !== 512 || webpInfo.height !== 512) throw new Error(`Resolução inválida: ${webpInfo.width}x${webpInfo.height}, esperado 512x512.`);
  if (profile.static ? webpInfo.animated || webpInfo.frames !== 0 : !webpInfo.animated || webpInfo.frames < 2) {
    throw new Error('A estrutura do WebP não corresponde ao modo visual do perfil.');
  }
  if (!audio || audio.codec_name !== 'opus') throw new Error('audio.ogg precisa usar codec Opus.');
  if (audio.channels !== 1) throw new Error('audio.ogg precisa ser mono.');
  if (Number(audio.sample_rate) !== 48_000) throw new Error('audio.ogg precisa usar 48 kHz.');
  if (audioProbe.streams?.length !== 1) throw new Error('audio.ogg precisa conter apenas a faixa Opus, sem vídeo ou capa.');
  if (!String(audioProbe.format?.format_name).includes('ogg')) throw new Error('audio.ogg precisa usar container Ogg.');
  if (!cutVideo || !cutAudio) throw new Error('corte.mp4 precisa conter vídeo e áudio.');

  const webpDuration = profile.static ? 0 : finite([webpInfo.duration]);
  const audioDuration = finite([audio.duration, audioProbe.format?.duration]);
  const mp4Duration = finite([mp4Probe.format?.duration, cutVideo.duration]);
  if (webpDuration === undefined || !audioDuration || !mp4Duration) throw new Error('Não foi possível medir a duração efetiva das mídias.');
  const containerTolerance = MEDIA_DURATION_TOLERANCE;
  const measured = profile.static ? [audioDuration, mp4Duration] : [webpDuration, audioDuration, mp4Duration];
  if (measured.some((duration) => duration > profile.seconds + containerTolerance)) throw new Error('A duração de uma mídia excede a tolerância de 250 ms do perfil.');
  if (measured.some((duration) => Math.abs(requested - duration) > containerTolerance)) throw new Error('Duração efetiva não corresponde ao manifesto.');
  const avDelta = Math.abs(webpDuration - audioDuration);
  if (!profile.static && avDelta > containerTolerance) throw new Error(`Áudio e animação fora de sincronia (${avDelta.toFixed(3)}s).`);

  return { directory, durationRequested: requested, webp: { bytes: webpBytes, codec: 'webp', width: webpInfo.width, height: webpInfo.height, frames: profile.static ? 1 : webpInfo.frames, duration: webpDuration }, audio: { codec: audio.codec_name, channels: audio.channels, duration: audioDuration }, mp4: { duration: mp4Duration }, avDelta, hashes, directProfileId: options.directProfileId, ...(profile.custom && { custom: profile.custom }) };
}

export function loadDirectPayload(validation: MediaValidation): { sticker: Buffer; ogg: Buffer } {
  const profile = directProfile(validation.directProfileId, staticAudioLimit(process.env.ZAPSTICKER_STATIC_MAX_SECONDS), validation.custom);
  const webpPath = join(validation.directory, 'figurinha.webp');
  const audioPath = join(validation.directory, 'audio.ogg');
  requireRegularFile(webpPath);
  requireRegularFile(audioPath);
  if (statSync(webpPath).size > profile.webpBytes || statSync(audioPath).size > profile.oggBytes) {
    throw new Error('Mídia excede os limites operacionais do envio direto.');
  }
  const webp = readFileSync(webpPath);
  const ogg = readFileSync(audioPath);
  if (!validation.hashes || sha256Bytes(webp) !== validation.hashes.webp || sha256Bytes(ogg) !== validation.hashes.audio) {
    throw new Error('A mídia mudou após a validação.');
  }
  const hash = directSoundHash(ogg);
  const sticker = profile.experimental || hasDirectSoundExif(webp)
    ? webp
    : Buffer.from(applyDirectSoundExif(webp, hash, `zss-send-${validation.hashes.webp.slice(0, 32)}`, profile.static));
  if (sticker.length > profile.webpBytes) throw new Error(`WebP excede ${profile.webpBytes.toLocaleString('pt-BR')} bytes com EXIF. Prepare outro corte ou perfil.`);
  if (ogg.length > profile.oggBytes) throw new Error('Ogg fora do orçamento do perfil de envio.');
  verifyDirectSoundExif(sticker, hash, profile.static);
  return { sticker, ogg };
}

