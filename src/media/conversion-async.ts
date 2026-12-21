import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { runProcessAsync } from '../process-async.ts';
import { MAX_WEBP_BYTES } from './conversion.ts';
import { assertExportDuration, assertPortableOptions, DEFAULT_PORTABLE_OPTIONS, DURATION_EPSILON, exceedsConservativeDuration, MEDIA_DURATION_TOLERANCE, validInterval, type ConversionProfile, type ExportProfile, type PortableOptions } from './export-policy.ts';
import { applyDirectSoundExif, directSoundHash } from './direct-exif.ts';
import { assertCustomDirectOptions, assertDirectDuration, CUSTOM_FPS, DirectPreparationError, directProfile, staticAudioLimit,
  type CustomDirectOptions, type DirectProfileId, type WebpAttempt } from './direct-profile.ts';
import { inspectWebp } from './webp.ts';
import { makePackage, type PortableSummary } from '../../web-companion/package.mjs';
import { ENTRY_LIMITS } from '../../web-companion/zip.mjs';

export type FramingOptions = { mode: 'fit' | 'fill'; cropX: number; cropY: number };
export type AudioProfile = 'original' | 'compatibility';
export type ConversionProgress = { stage: 'probe' | 'mp4' | 'audio' | 'webp' | 'finalize'; percent: number; detail: string };
export type AsyncConversionOptions = {
  input: string;
  startSeconds: number;
  endSeconds: number;
  destination: string;
  framing: FramingOptions;
  profile?: ConversionProfile;
  directProfileId?: DirectProfileId;
  custom?: CustomDirectOptions;
  audioProfile?: AudioProfile;
  onAudioCommand?: (args: string[]) => void;
  packageLimit?: number;
  portable?: PortableOptions;
  signal?: AbortSignal;
  onProgress?: (progress: ConversionProgress) => void;
};

export function audioArguments(profile: AudioProfile, source: string, mp4: string, audio: string, start: number, duration: number, bitrateKbps = 64) {
  const logging = ['-hide_banner', '-loglevel', 'error', '-y'];
  const progress = ['-progress', 'pipe:2', '-nostats', audio];
  if (profile === 'original') {
    return [...logging, '-i', mp4, '-t', String(duration), '-vn', '-c:a', 'libopus', '-b:a', '48k',
      '-ac', '1', '-avoid_negative_ts', 'make_zero', ...progress];
  }
  // Audio parameters from coelhobugado/whatsapp-figurinhas-com-som v0.5.0 (MIT).
  const seek = start > 0 ? ['-ss', start.toFixed(3)] : [];
  const fadeOut = Math.max(0, duration - 0.12).toFixed(3);
  const filter = ['aresample=async=1:first_pts=0', 'afade=t=in:d=0.02', `afade=t=out:st=${fadeOut}:d=0.12`, 'volumedetect'].join(',');
  return [...logging, '-nostdin', '-protocol_whitelist', 'file', ...seek, '-t', duration.toFixed(3), '-i', source,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '48000', '-af', filter, '-c:a', 'libopus',
    '-b:a', `${bitrateKbps}k`, '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', ...progress];
}

function clamp(value: number): number { return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.5)); }

export function framingFilter(framing: FramingOptions, padColor = 'black'): string {
  if (framing.mode === 'fill') {
    return `scale=512:512:force_original_aspect_ratio=increase:force_divisible_by=2,crop=512:512:(iw-ow)*${clamp(framing.cropX).toFixed(4)}:(ih-oh)*${clamp(framing.cropY).toFixed(4)},setsar=1`;
  }
  return `scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=512:512:(ow-iw)/2:(oh-ih)/2:${padColor},setsar=1`;
}

async function hash(path: string, signal?: AbortSignal): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) digest.update(chunk);
  return digest.digest('hex');
}

type MediaProbe = { streams?: Array<{ codec_type?: string; codec_name?: string; channels?: number; duration?: string }>; format?: { duration?: string; format_name?: string } };
function positive(...values: unknown[]): number | undefined { for (const value of values) { const parsed = Number(value); if (Number.isFinite(parsed) && parsed > 0) return parsed; } }
async function probeMedia(path: string, signal?: AbortSignal): Promise<MediaProbe> { return JSON.parse((await runProcessAsync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-show_streams', '-show_format', '-of', 'json', path], { signal, maxBytes: 4 * 1024 ** 2 })).stdout) as MediaProbe; }
function assertEffectiveDuration(duration: number | undefined, requested: number) {
  if (!duration || Math.abs(duration - requested) > MEDIA_DURATION_TOLERANCE) throw new Error('Duração efetiva da exportação não corresponde ao corte.');
  return duration;
}
async function validateMp4(path: string, requested: number, signal?: AbortSignal) {
  const probe = await probeMedia(path, signal);
  const video = probe.streams?.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams?.find((stream) => stream.codec_type === 'audio');
  if (video?.codec_name !== 'h264' || audio?.codec_name !== 'aac') throw new Error('MP4 exportado precisa conter vídeo H.264 e áudio AAC.');
  const duration = assertEffectiveDuration(positive(probe.format?.duration, video.duration), requested);
  const videoDuration = assertEffectiveDuration(positive(video.duration, duration), requested);
  const audioDuration = assertEffectiveDuration(positive(audio.duration, duration), requested);
  if (Math.abs(audioDuration - videoDuration) > MEDIA_DURATION_TOLERANCE) throw new Error('Vídeo e áudio do MP4 fora de sincronia.');
  return duration;
}
async function validatePackage(paths: { webp: string; audio: string }, requested: number, signal?: AbortSignal, direct?: ReturnType<typeof directProfile>) {
  const buffer = await readFile(paths.webp, { signal });
  const limit = direct?.webpBytes ?? MAX_WEBP_BYTES;
  if (buffer.length > limit) throw new Error(`O WebP excede ${limit} bytes.`);
  const webpInfo = inspectWebp(buffer);
  if (webpInfo.width !== 512 || webpInfo.height !== 512 ||
      (direct?.static ? webpInfo.animated || webpInfo.frames !== 0 : !webpInfo.animated || webpInfo.frames < 2)) {
    throw new Error('WebP exportado não corresponde ao modo visual 512x512.');
  }
  const audioProbe = await probeMedia(paths.audio, signal);
  const audio = audioProbe.streams?.find((stream) => stream.codec_type === 'audio');
  if (!audio || audio.codec_name !== 'opus' || audio.channels !== 1 || !String(audioProbe.format?.format_name).includes('ogg')) throw new Error('Áudio exportado não é Ogg/Opus mono válido.');
  const webpDuration = direct?.static ? 0 : assertEffectiveDuration(webpInfo.duration, requested);
  const audioDuration = assertEffectiveDuration(positive(audio.duration, audioProbe.format?.duration), requested);
  const avDelta = Math.abs(webpDuration - audioDuration);
  if (!direct?.static && avDelta > MEDIA_DURATION_TOLERANCE) throw new Error(`Áudio e animação fora de sincronia (${avDelta.toFixed(3)} s).`);
  return { webpDuration, audioDuration, avDelta, webpBytes: buffer.length };
}
export async function validateGeneratedMedia(paths: { mp4: string; webp: string; audio: string }, requested: number, signal?: AbortSignal, profile: ExportProfile = 'package', packageLimit?: number) {
  assertExportDuration(requested, profile, packageLimit);
  const mp4Duration = await validateMp4(paths.mp4, requested, signal);
  if (profile === 'mp4') return { mp4Duration };
  if (profile === 'zss') throw new Error('Valide o arquivo portátil com o importador .zss.');
  return { mp4Duration, ...await validatePackage(paths, requested, signal) };
}

function ffmpegProgress(duration: number, base: number, weight: number, notify: AsyncConversionOptions['onProgress'], stage: ConversionProgress['stage'], detail: string) {
  let previous = -1;
  return (line: string) => {
    const match = /^(?:out_time_us|out_time_ms)=(\d+)$/.exec(line);
    if (!match) return;
    const ratio = Math.min(1, Number(match[1]) / 1_000_000 / duration);
    const percent = Math.round(base + weight * ratio);
    if (percent > previous) { previous = percent; notify?.({ stage, percent, detail }); }
  };
}

async function ensureDestinationFree(destination: string): Promise<void> {
  try { await stat(destination); throw new Error('A pasta de saída já existe; use um nome único.'); }
  catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
}

async function encodeWebp(mp4: string, webp: string, duration: number, options: AsyncConversionOptions, sound?: { hash: string; id: string }) {
  let attempt = 0;
  let fits = false;
  const frameRates = [15, 12, 10, 8, 6];
  const qualities = [75, 55, 35, 20, 10];
  const attempts = frameRates.length * qualities.length;
  for (const fps of frameRates) {
    for (const [qualityIndex, quality] of qualities.entries()) {
      options.signal?.throwIfAborted();
      const base = 40 + (attempt++ / attempts) * 52;
      const detail = `Codificando WebP (${fps} fps, qualidade ${quality})`;
      options.onProgress?.({ stage: 'webp', percent: Math.round(base), detail });
      await runProcessAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp4, '-an', '-vf', `fps=${fps}`, '-c:v', 'libwebp_anim', '-quality', String(quality), '-compression_level', '6', '-loop', '0', '-progress', 'pipe:2', '-nostats', webp], { signal: options.signal, onStderrLine: ffmpegProgress(duration, base, 52 / attempts, options.onProgress, 'webp', detail) });
      if ((await stat(webp)).size > MAX_WEBP_BYTES) continue;
      const bytes = await readFile(webp, { signal: options.signal });
      const info = inspectWebp(bytes);
      if (info.animated && info.frames >= 2 && Math.abs(info.duration - duration) <= MEDIA_DURATION_TOLERANCE) {
        if (sound) {
          const decorated = applyDirectSoundExif(bytes, sound.hash, sound.id);
          if (decorated.length > MAX_WEBP_BYTES) continue;
          await writeFile(webp, decorated, { signal: options.signal });
        }
        return { fps, quality };
      }
      fits = true;
      // Lower quality at this frame rate can merge more frames, so try the next rate.
      attempt += qualities.length - 1 - qualityIndex;
      break;
    }
  }
  if (sound) throw new DirectPreparationError(fits
    ? 'O WebP não manteve a animação e a duração do corte. Ajuste o corte ou escolha outro perfil.'
    : 'O WebP com EXIF não coube em 500.000 bytes. Ajuste o corte ou escolha outro perfil.');
  if (fits) throw new Error('O WebP não manteve a animação e a duração do corte.');
  throw new Error('O WebP não coube em 500.000 bytes. Use o MP4 ou ajuste o corte manualmente.');
}

async function encodePortable(mp4: string, webp: string, audio: string, duration: number, portable: PortableOptions,
  signal: AbortSignal, options: AsyncConversionOptions) {
  const { fps, quality, includeMp4, budget } = portable;
  const detail = `Codificando WebP (${fps} fps, qualidade ${quality})`;
  options.onProgress?.({ stage: 'webp', percent: 40, detail });
  await runProcessAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp4, '-an',
    '-vf', `fps=${fps}`, '-c:v', 'libwebp_anim', '-quality', String(quality), '-compression_level', '4',
    '-loop', '1', '-fs', String(ENTRY_LIMITS['figurinha.webp']), '-progress', 'pipe:2', '-nostats', webp],
  { signal, onStderrLine: ffmpegProgress(duration, 40, 52, options.onProgress, 'webp', detail) });
  options.onProgress?.({ stage: 'finalize', percent: 95, detail: 'Validando EXIF e montando .zss' });
  const inputs = [{ path: webp, limit: ENTRY_LIMITS['figurinha.webp'] }, { path: audio, limit: ENTRY_LIMITS['audio.ogg'] }];
  if (includeMp4) inputs.push({ path: mp4, limit: ENTRY_LIMITS['corte.mp4'] });
  for (const { path, limit } of inputs) {
    if ((await stat(path)).size > limit) throw new Error('Mídia excede o limite operacional do .zss.');
  }
  return makePackage({ webp: await readFile(webp, { signal }), ogg: await readFile(audio, { signal }),
    mp4: includeMp4 ? await readFile(mp4, { signal }) : undefined, cutSeconds: duration, fps, quality, budget });
}

const experimentalEncodes = [[15, 75], [12, 65], [10, 55], [8, 45], [6, 35], [6, 25], [6, 15], [6, 8], [6, 0]] as const;
const staticEncodes = [[0, 45], [0, 30], [0, 15], [0, 5]] as const;

function customEncodes(custom: CustomDirectOptions) {
  const fps = custom.type === 'static' ? 0 : custom.fps;
  const resolution = fps ? custom.resolution : 512;
  if (!custom.adaptive) return [[fps, custom.quality, resolution]] as const;
  const middleQuality = Math.floor(custom.quality * 0.75);
  const resolutions = fps ? [384, 256, 192, 128].filter((size) => size < resolution) : [];
  const lowestResolution = resolutions.at(-1) ?? resolution;
  const qualities = [...new Set([0.5, 0.25, 0].map((scale) => Math.floor(custom.quality * scale)))].filter((quality) => quality < middleQuality);
  return [
    [fps, custom.quality, resolution] as const,
    ...(middleQuality < custom.quality ? [[fps, middleQuality, resolution] as const] : []),
    ...resolutions.map((size) => [fps, middleQuality, size] as const),
    ...qualities.map((quality) => [fps, quality, lowestResolution] as const),
    ...CUSTOM_FPS.filter((rate) => rate < fps).reverse().map((rate) => [rate, 0, lowestResolution] as const),
  ];
}

async function encodeExperimentalWebp(mp4: string, webp: string, duration: number, options: AsyncConversionOptions,
  direct: ReturnType<typeof directProfile>, sound: { hash: string; id: string }) {
  const attempts = direct.custom ? customEncodes(direct.custom) :
    (direct.static ? staticEncodes : experimentalEncodes).map(([fps, quality]) => [fps, quality, 512] as const);
  const webpAttempts: WebpAttempt[] = [];
  let invalidAnimation = false;
  for (const [index, [fps, quality, resolution]] of attempts.entries()) {
    options.signal?.throwIfAborted();
    const detail = `Preparação local ${index + 1}/${attempts.length} · ${fps ? `${fps} FPS · ${resolution}px internos` : 'imagem estática'} · qualidade ${quality}`;
    const base = 40 + (index / attempts.length) * 52;
    options.onProgress?.({ stage: 'webp', percent: Math.round(base), detail });
    // Downsample detail, then restore the sticker canvas. The cut and framing stay fixed.
    const filters = [`fps=${fps}`];
    if (resolution < 512) filters.push(`scale=${resolution}:${resolution}:flags=area`, 'scale=512:512:flags=bicubic');
    const visual = direct.static
      ? ['-frames:v', '1', '-c:v', 'libwebp', '-lossless', '0']
      : ['-vf', filters.join(','), '-c:v', 'libwebp_anim', '-loop', '0'];
    await runProcessAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...(direct.custom ? ['-max_alloc', '268435456'] : []), '-i', mp4, '-an', ...visual,
      '-quality', String(quality), '-compression_level', '4', '-progress', 'pipe:2', '-nostats', webp],
    { signal: options.signal, onStderrLine: ffmpegProgress(duration, base, 52 / attempts.length, options.onProgress, 'webp', detail) });
    const size = (await stat(webp)).size;
    if (size > direct.webpBytes) {
      webpAttempts.push({ fps, quality, resolution, bytes: size, outcome: 'budget' });
      continue;
    }
    const bytes = await readFile(webp, { signal: options.signal });
    if (!direct.static) {
      // The encoder can collapse identical frames into a simple WebP without VP8X.
      const info = bytes.toString('ascii', 12, 16) === 'VP8X' ? inspectWebp(bytes) : undefined;
      const tolerance = direct.custom ? (1 / fps) + 0.002 : MEDIA_DURATION_TOLERANCE;
      if (!info?.animated || info.frames < 2 || Math.abs(info.duration - duration) > tolerance) {
        invalidAnimation = true;
        webpAttempts.push({ fps, quality, resolution, bytes: size, outcome: 'animation' });
        continue;
      }
    }
    const decorated = applyDirectSoundExif(bytes, sound.hash, sound.id, direct.static);
    if (decorated.length > direct.webpBytes) {
      webpAttempts.push({ fps, quality, resolution, bytes: decorated.length, outcome: 'budget' });
      continue;
    }
    await writeFile(webp, decorated, { signal: options.signal });
    webpAttempts.push({ fps, quality, resolution, bytes: decorated.length, outcome: 'ready' });
    return { fps, quality, ...(direct.custom && { webpAttempts }) };
  }
  if (direct.custom) {
    const smallest = Math.min(...webpAttempts.map(({ bytes }) => bytes));
    const reason = invalidAnimation
      ? 'As versões que couberam perderam quadros ou não mantiveram a duração do corte.'
      : `O menor WebP medido (${smallest} bytes) excedeu o orçamento de ${direct.webpBytes} bytes.`;
    throw new DirectPreparationError(`Falha após ${webpAttempts.length} tentativa(s). ${reason}`);
  }
  if (invalidAnimation) throw new DirectPreparationError('O WebP não manteve uma animação com a duração do corte dentro do orçamento. Ajuste o corte ou escolha outro perfil.');
  throw new DirectPreparationError(`O WebP com EXIF não coube no limite de ${direct.webpBytes} bytes. Ajuste o corte ou escolha outro perfil.`);
}

export async function convertClipAsync(options: AsyncConversionOptions) {
  const profile = options.profile === undefined ? 'package' : options.profile;
  if (profile === 'send' && options.directProfileId === 'custom') assertCustomDirectOptions(options.custom);
  const direct = profile === 'send' ? directProfile(options.directProfileId, staticAudioLimit(process.env.ZAPSTICKER_STATIC_MAX_SECONDS), options.custom) : undefined;
  const portable = profile === 'zss' ? options.portable ?? DEFAULT_PORTABLE_OPTIONS : undefined;
  if (portable) assertPortableOptions(portable);
  const signals = [AbortSignal.timeout(600_000)];
  if (options.signal) signals.push(options.signal);
  const signal = AbortSignal.any(signals);
  signal.throwIfAborted();
  const duration = options.endSeconds - options.startSeconds;
  if (!validInterval(options.startSeconds, options.endSeconds)) throw new Error('Intervalo de corte inválido.');
  if (direct?.experimental) assertDirectDuration(duration, direct);
  else assertExportDuration(duration, profile === 'send' ? 'package' : profile, options.packageLimit);
  const source = resolve(options.input);
  const output = resolve(options.destination);
  const archive = 'figurinha.zss';
  await ensureDestinationFree(output);
  options.onProgress?.({ stage: 'probe', percent: 1, detail: 'Analisando a origem' });
  const probe = await probeMedia(source, signal);
  if (!probe.streams?.some((stream) => stream.codec_type === 'video') || !probe.streams.some((stream) => stream.codec_type === 'audio')) throw new Error('A exportação exige uma origem com vídeo e áudio.');
  const sourceDuration = Number(probe.format?.duration);
  if (!Number.isFinite(sourceDuration) || !validInterval(options.startSeconds, options.endSeconds, sourceDuration + DURATION_EPSILON)) throw new Error('Fim fora da duração do vídeo.');

  const temp = join(dirname(output), `.zapsticker-tmp-${randomUUID()}`);
  await mkdir(temp, { recursive: false });
  const mp4 = join(temp, 'corte.mp4');
  const webp = join(temp, 'figurinha.webp');
  const audio = join(temp, 'audio.ogg');
  const manifest = join(temp, 'manifest.json');
  try {
    const framing = framingFilter(options.framing);
    const videoFilter = direct?.static ? `trim=end_frame=1,${framing},tpad=stop_mode=clone:stop_duration=${duration},fps=15` : framing;
    await runProcessAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-max_alloc', '268435456', '-protocol_whitelist', 'file', '-ss', String(options.startSeconds), '-i', source, '-t', String(duration), '-map', '0:v:0', '-map', '0:a:0', '-vf', videoFilter, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-c:a', 'aac', '-b:a', '128k', '-fs', '268435456', '-movflags', '+faststart', '-progress', 'pipe:2', '-nostats', mp4], { signal, onStderrLine: ffmpegProgress(duration, 2, profile === 'mp4' ? 92 : 28, options.onProgress, 'mp4', 'Gerando MP4') });
    if ((await stat(mp4)).size >= 268435456) throw new Error('O MP4 atingiu o limite operacional de 256 MiB.');
    const mp4Duration = await validateMp4(mp4, duration, signal);
    let result;
    let portableSummary: PortableSummary | undefined;
    let packageError: string | undefined;
    if (profile !== 'mp4') {
      try {
        const args = audioArguments(direct?.custom ? 'compatibility' : options.audioProfile ?? 'original',
          source, mp4, audio, options.startSeconds, duration, direct?.custom?.bitrateKbps);
        options.onAudioCommand?.(args.map((arg) => arg === source ? '<fonte>' : arg === mp4 ? '<corte.mp4>' : arg === audio ? '<audio.ogg>' : arg));
        await runProcessAsync('ffmpeg', args, { signal, onStderrLine: ffmpegProgress(duration, 30, 10, options.onProgress, 'audio', 'Gerando Ogg/Opus') });
        if (direct?.custom) {
          const oggBytes = (await stat(audio)).size;
          if (oggBytes > direct.oggBytes) {
            throw new DirectPreparationError(`O Ogg gerado (${oggBytes} bytes) excede o orçamento de ${direct.oggBytes} bytes. Ajuste o orçamento, o bitrate Opus ou o corte.`);
          }
        }
        if (portable) {
          const bundle = await encodePortable(mp4, webp, audio, duration, portable, signal, options);
          await writeFile(join(temp, archive), bundle.archive, { signal });
          await Promise.all([webp, audio].map((path) => rm(path)));
          portableSummary = bundle.summary;
        } else {
          const sound = profile === 'send' ? {
            hash: directSoundHash(await readFile(audio, { signal })), id: `zss-send-${randomUUID()}`,
          } : undefined;
          const chosen = direct?.experimental && sound
            ? await encodeExperimentalWebp(mp4, webp, duration, { ...options, signal }, direct, sound)
            : await encodeWebp(mp4, webp, duration, { ...options, signal }, sound);
          options.onProgress?.({ stage: 'finalize', percent: 95, detail: 'Validando e gravando manifesto' });
          const measured = await validatePackage({ webp, audio }, duration, signal, direct);
          const [mp4Sha256, webpSha256, audioSha256] = await Promise.all([hash(mp4, signal), hash(webp, signal), hash(audio, signal)]);
          const compatibility = direct?.experimental
            ? { schemaVersion: 4 as const, directProfile: direct.id, ...(direct.custom && { custom: direct.custom }) }
            : exceedsConservativeDuration(duration)
            ? { schemaVersion: 3 as const, profile: 'experimental-package' as const, effectiveDurations: { mp4: mp4Duration, webp: measured.webpDuration, audio: measured.audioDuration } }
            : { schemaVersion: 2 as const };
          const document = { ...compatibility, source, startSeconds: options.startSeconds, endSeconds: options.endSeconds,
            durationRequested: duration, webpBytes: measured.webpBytes, audioBytes: (await stat(audio)).size,
            mp4Sha256, webpSha256, audioSha256, ...(sound ? { soundExif: true } : {}),
            framing: { mode: options.framing.mode, cropX: clamp(options.framing.cropX), cropY: clamp(options.framing.cropY) }, ...chosen, whatsappSend: false };
          await writeFile(manifest, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', signal });
          result = document;
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (direct) {
          if (error instanceof DirectPreparationError) throw error;
          throw new DirectPreparationError('Não foi possível codificar ou validar WebP, EXIF, Ogg/Opus e duração. Confira a origem, ajuste o corte ou escolha outro perfil.');
        }
        packageError = error instanceof Error ? error.message : 'Falha ao gerar o pacote.';
        await Promise.all([webp, audio, manifest, join(temp, archive)].map((path) => rm(path, { force: true })));
      }
    }
    signal?.throwIfAborted();
    await rename(temp, output);
    options.onProgress?.({ stage: 'finalize', percent: 100, detail: packageError ? 'MP4 preservado; pacote indisponível' : 'Concluído' });
    return { result, output, mp4Duration, packageError, portableSummary };
  } catch (error) {
    await rm(temp, { recursive: true, force: true, maxRetries: 4 });
    throw error;
  }
}
