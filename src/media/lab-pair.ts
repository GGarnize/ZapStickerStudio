import { createHash } from 'node:crypto';
import { constants, lstatSync, openSync, closeSync, fstatSync, readSync } from 'node:fs';
import { realpath, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { inspectOpus, inspectSticker } from '../../web-companion/media.mjs';
import { runBinaryProcessAsync } from '../process-async.ts';
import { LAB_VERSION, labFactors, labFields, type LabOptions, type LabSummary } from '../wa/lab-contracts.ts';
import { assertCustomDirectOptions, directProfile, DirectPreparationError, MAX_DIRECT_AUDIO_BYTES, staticAudioLimit,
  type CustomDirectOptions, type DirectProfileId } from './direct-profile.ts';
import { directSoundHash } from './direct-exif.ts';
import { MEDIA_DURATION_TOLERANCE } from './export-policy.ts';
import { inspectWebp } from './webp.ts';
import type { MediaValidation } from './validation.ts';

type Pair = { sticker: Buffer; ogg: Buffer };
export type PreparedLabPair = {
  summary: LabSummary;
  media: Pick<MediaValidation, 'webp' | 'audio' | 'avDelta' | 'directProfileId' | 'custom'>;
  audioBytes: number;
  waveform?: Buffer;
  directory: string;
};

function invalid(message: string): never { throw new DirectPreparationError(message); }
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function readCapped(path: string, limit: number): Buffer {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink()) invalid('Escolha um arquivo local regular.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.ino !== before.ino || file.dev !== before.dev || file.size < 1 || file.size > limit) {
      invalid('Arquivo local mudou ou excede o limite operacional.');
    }
    const bytes = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) invalid('Arquivo local mudou durante a leitura.');
      offset += count;
    }
    const after = fstatSync(fd);
    if (after.size !== file.size || after.mtimeMs !== file.mtimeMs) invalid('Arquivo local mudou durante a leitura.');
    return bytes;
  } finally { closeSync(fd); }
}

export async function readLabPair(webp: string, ogg: string): Promise<Pair> {
  for (const path of [webp, ogg]) {
    if (path.startsWith('\\\\') || (await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) {
      invalid('Escolha arquivos locais, sem redirecionamento por links.');
    }
  }
  return { sticker: readCapped(webp, directProfile('experimental-20s').webpBytes), ogg: readCapped(ogg, MAX_DIRECT_AUDIO_BYTES) };
}

function inspectExif(data: Uint8Array) {
  const bytes = Buffer.from(data);
  const endian = bytes.toString('ascii', 0, 2);
  if (bytes.length < 8 || bytes.length > 4096 || (endian !== 'II' && endian !== 'MM')) invalid('EXIF fora do formato de metadados de figurinha.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = endian === 'II';
  const ifd = view.getUint32(4, little);
  const entry = ifd + 2;
  const entryEnd = entry + 12;
  if (view.getUint16(2, little) !== 42 || ifd < 8 || ifd % 2 || entryEnd > bytes.length ||
      view.getUint16(ifd, little) !== 1 || view.getUint16(entry, little) !== 0x5741 ||
      view.getUint16(entry + 2, little) !== 7) invalid('Diretório TIFF EXIF inválido.');
  const countOffset = entry + 4;
  const length = view.getUint32(countOffset, little);
  const valueOffset = view.getUint32(entry + 8, little);
  // Sticker metadata also exists without the four-byte next-IFD pointer.
  if (length <= 4 || valueOffset % 2 || valueOffset + length !== bytes.length ||
      (valueOffset !== entryEnd && (valueOffset < entryEnd + 4 || view.getUint32(entryEnd, little) !== 0))) {
    invalid('Diretório TIFF EXIF inválido.');
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(valueOffset));
  const record: unknown = JSON.parse(json);
  if (!record || typeof record !== 'object' || Array.isArray(record)) invalid('Metadados EXIF inválidos.');
  const hashKeys = [...json.matchAll(/("(?:\\.|[^"\\])*")\s*:/g)].filter((key) => JSON.parse(key[1]!) === 'sound-sha256');
  if (hashKeys.length !== Number(Object.hasOwn(record, 'sound-sha256'))) invalid('sound-sha256 duplicado ou fora da raiz do EXIF.');
  return { record: record as Record<string, unknown>, little, countOffset, valueOffset };
}

function withoutExifHash(sticker: Buffer, exif: { data: Uint8Array; offset: number; next: number }, metadata: ReturnType<typeof inspectExif>) {
  const { record, little, valueOffset, countOffset } = metadata;
  const { 'sound-sha256': _removed, ...remaining } = record;
  const json = Buffer.from(JSON.stringify(remaining));
  const length = valueOffset + json.length;
  const chunk = Buffer.alloc(8 + length + length % 2);
  chunk.write('EXIF');
  chunk.writeUInt32LE(length, 4);
  chunk.set(exif.data.subarray(0, valueOffset), 8);
  new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).setUint32(8 + countOffset, json.length, little);
  chunk.set(json, 8 + valueOffset);
  const copy = Buffer.concat([sticker.subarray(0, exif.offset), chunk, sticker.subarray(exif.next)]);
  copy.writeUInt32LE(copy.length - 8, 4);
  return copy;
}

export function waveformFromPcm(pcm: Buffer): Buffer {
  const samples = pcm.length / 2;
  if (!Number.isInteger(samples) || samples < 64) invalid('PCM insuficiente para medir a waveform.');
  const peaks = Array.from({ length: 64 }, (_, bar) => {
    let peak = 0;
    for (let i = Math.floor(samples * bar / 64); i < Math.floor(samples * (bar + 1) / 64); i++) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
    }
    return peak;
  });
  const max = Math.max(1, ...peaks);
  return Buffer.from(peaks.map((peak) => Math.round(100 * peak / max)));
}

export async function prepareLabPair(input: Pair, options: LabOptions, directory: string,
  signal: AbortSignal, profileId?: DirectProfileId, custom?: CustomDirectOptions): Promise<PreparedLabPair> {
  try {
    if (profileId === 'custom') assertCustomDirectOptions(custom);
    const { sticker, ogg } = input;
    if (ogg.length > MAX_DIRECT_AUDIO_BYTES || sticker.length > directProfile('experimental-20s').webpBytes) invalid('Par excede os limites operacionais.');
    const info = inspectWebp(sticker);
    const requestedProfile = directProfile(profileId, staticAudioLimit(process.env.ZAPSTICKER_STATIC_MAX_SECONDS), custom);
    const staticImage = requestedProfile.static;
    const { exif } = inspectSticker(sticker, { staticImage });
    const duration = inspectOpus(ogg, requestedProfile.custom ? requestedProfile.seconds : undefined).durationMs / 1000;
    const preSkip = ogg.readUInt16LE(27 + ogg[26]! + 10);
    const factors = labFactors(options);
    // FFprobe in the direct-send path reports the granule duration including initial padding.
    // Reference video conversion derives durationMs from the finished WebP.
    const wireSeconds = Math.max(1, Math.ceil(factors.reference ? info.duration : duration + preSkip / 48_000));
    const avDelta = staticImage ? 0 : Math.abs(info.duration - duration);
    if (avDelta > MEDIA_DURATION_TOLERANCE) invalid('Diferença de duração entre áudio e animação acima de 250 ms.');
    const profile = (profileId ? [profileId] : ['conservative', 'experimental-10s', 'experimental-20s'] as const)
      .map((id) => directProfile(id, staticAudioLimit(process.env.ZAPSTICKER_STATIC_MAX_SECONDS), custom))
      .find((p) => sticker.length <= p.webpBytes && ogg.length <= p.oggBytes && Math.max(info.duration, duration) <= p.seconds + MEDIA_DURATION_TOLERANCE);
    if (!profile) invalid('Par fora dos limites do perfil de envio.');
    const metadata = exif && inspectExif(exif.data);
    const hasHash = metadata && Object.hasOwn(metadata.record, 'sound-sha256');
    if (hasHash && metadata.record['sound-sha256'] !== directSoundHash(ogg)) invalid('sound-sha256 do EXIF diverge do Ogg.');
    if (options.preset === 'T1' && (!exif || hasHash)) invalid('T1 espera o EXIF original da amostra A, sem sound-sha256.');
    if ((options.preset === 'T13' || options.preset === 'T15') && (!exif || hasHash)) {
      invalid('Selecione o par com EXIF convencional, sem sound-sha256.');
    }
    if (options.preset !== 'custom' && options.origin === 'B' && !hasHash) invalid('Selecione o B original, com sound-sha256 correspondente ao Ogg.');
    if (factors.removeExifHash && (!hasHash || !exif || !metadata)) invalid('O par já está sem sound-sha256. Selecione o B original.');
    const output = factors.removeExifHash && exif && metadata
      ? withoutExifHash(sticker, exif, metadata) : sticker;
    signal.throwIfAborted();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, 'figurinha.webp'), output, { mode: 0o600, flag: 'wx' });
    const oggPath = join(directory, 'audio.ogg');
    await writeFile(oggPath, ogg, { mode: 0o600, flag: 'wx' });
    const pcm = await runBinaryProcessAsync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror',
      '-protocol_whitelist', 'file', '-f', 'ogg', '-i', oggPath, '-map', '0:a:0',
      '-f', 's16le', '-ac', '1', '-ar', '48000', 'pipe:1'], AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    Math.ceil((profile.seconds + MEDIA_DURATION_TOLERANCE) * 48_000) * 2);
    const decodedDuration = pcm.length / (2 * 48_000);
    if (pcm.length % 2 || decodedDuration <= 0 || Math.abs(decodedDuration - duration) > 0.02) {
      invalid('A duração decodificada diverge do Ogg Opus em mais de 20 ms.');
    }
    const payload = { sticker: readCapped(join(directory, 'figurinha.webp'), profile.webpBytes), ogg: readCapped(oggPath, profile.oggBytes) };
    if (!payload.sticker.equals(output) || !payload.ogg.equals(ogg)) invalid('A cópia local diverge da mídia validada.');
    const audio = { codec: 'opus', channels: 1, duration };
    const { width, height, frames } = info;
    const summary: LabSummary = {
      ...options, version: LAB_VERSION, baseline: 'T0',
      input: { webp: digest(sticker), ogg: digest(ogg) }, output: { webp: digest(payload.sticker), ogg: digest(payload.ogg) },
      unchanged: { webp: payload.sticker.equals(sticker), ogg: payload.ogg.equals(ogg) },
      dimensions: { width, height, frames }, webpFlags: sticker[20]!,
      wireSeconds,
      exif: factors.removeExifHash ? 'removed' : hasHash ? 'matched' : exif ? 'without-hash' : 'absent',
      fields: labFields(options, width, height, ogg.length, wireSeconds),
    };
    return { summary, media: { webp: { ...info, bytes: output.length, codec: 'webp' }, audio, avDelta, directProfileId: profile.id,
      ...(profile.custom && { custom: profile.custom }) },
      audioBytes: ogg.length, directory, waveform: factors.waveform ? waveformFromPcm(pcm) : undefined };
  } catch (error) {
    if (error instanceof DirectPreparationError || signal.aborted) throw error;
    invalid('Falha na integridade RIFF/EXIF ou Ogg Opus, na decodificação ou na cópia local.');
  }
}

export function loadLabPair(lab: PreparedLabPair): Pair {
  const profile = directProfile(lab.media.directProfileId, undefined, lab.media.custom);
  const sticker = readCapped(join(lab.directory, 'figurinha.webp'), profile.webpBytes);
  const ogg = readCapped(join(lab.directory, 'audio.ogg'), profile.oggBytes);
  if (digest(sticker) !== lab.summary.output.webp || digest(ogg) !== lab.summary.output.ogg) {
    invalid('A mídia do laboratório mudou após a preparação.');
  }
  return { sticker, ogg };
}
