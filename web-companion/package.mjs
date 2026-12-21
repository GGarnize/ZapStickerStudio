import { inspectMp4, inspectOpus, inspectSticker, MAX_SECONDS, readExif, sha256, stickerExif } from './media.mjs';
import { ENTRY_LIMITS, readZip, writeZip } from './zip.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const videoName = 'figurinha.webp', audioName = 'audio.ogg', mp4Name = 'corte.mp4';
const names = [videoName, audioName, mp4Name];
const MAX_DELTA_MS = 150;

function check(condition, message) {
  if (!condition) throw new Error(message);
}
function hasKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

async function validate(entries, manifest) {
  check(hasKeys(manifest, ['format', 'version', 'id', 'cutSeconds', 'fps', 'quality', 'files'])
    && manifest.format === 'zapsticker-studio' && manifest.version === 1
    && typeof manifest.id === 'string' && /^zss-[a-f0-9-]{36}$/.test(manifest.id)
    && Number.isFinite(manifest.cutSeconds) && manifest.cutSeconds > 0 && manifest.cutSeconds <= MAX_SECONDS
    && Number.isInteger(manifest.fps) && manifest.fps >= 6 && manifest.fps <= 30
    && Number.isInteger(manifest.quality) && manifest.quality >= 0 && manifest.quality <= 100, 'Manifesto .zss v1 inválido.');
  const present = names.filter((name) => entries.has(name));
  check(hasKeys(manifest.files, present) && present.includes(videoName) && present.includes(audioName), 'Arquivos divergentes do manifesto.');
  const digests = new Map();
  for (const name of present) {
    const bytes = entries.get(name);
    const record = manifest.files[name];
    check(bytes.length > 0 && bytes.length <= ENTRY_LIMITS[name], 'Arquivo fora do limite operacional.');
    const digest = await sha256(bytes);
    check(hasKeys(record, ['bytes', 'sha256']) && record.bytes === bytes.length && record.sha256 === digest.hex,
      'Tamanho ou SHA-256 divergente em ' + name + '.');
    digests.set(name, digest);
  }
  const sticker = inspectSticker(entries.get(videoName));
  const audio = inspectOpus(entries.get(audioName));
  const metadata = readExif(sticker.exif?.data);
  check(hasKeys(metadata, ['sticker-pack-id', 'sticker-pack-name', 'sticker-pack-publisher', 'sound-sha256'])
    && metadata['sticker-pack-id'] === manifest.id
    && metadata['sticker-pack-name'] === 'ZapSticker Studio'
    && metadata['sticker-pack-publisher'] === 'ZapSticker Studio'
    && metadata['sound-sha256'] === digests.get(audioName).base64, 'Metadados ou sound-sha256 do EXIF divergentes.');
  check(Math.max(sticker.durationMs, audio.durationMs, manifest.cutSeconds * 1000)
    - Math.min(sticker.durationMs, audio.durationMs, manifest.cutSeconds * 1000) <= MAX_DELTA_MS, 'Durações fora de sincronia.');
  if (entries.has(mp4Name)) inspectMp4(entries.get(mp4Name));
  return { manifest, sticker, audio, webp: entries.get(videoName), ogg: entries.get(audioName) };
}

export async function importPackage(bytes) {
  const entries = readZip(bytes);
  const manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  return validate(entries, manifest);
}

export async function makePackage({ webp, ogg, mp4, cutSeconds, fps, quality, budget }) {
  check(webp.length <= ENTRY_LIMITS[videoName] && ogg.length <= ENTRY_LIMITS[audioName], 'Mídia fora do limite operacional.');
  const id = 'zss-' + crypto.randomUUID();
  const audioHash = await sha256(ogg);
  const sticker = stickerExif(webp, audioHash.base64, id);
  check(budget === null || sticker.length <= budget,
    'WebP com EXIF ocupa ' + sticker.length + ' bytes e excede o orçamento de ' + budget + ' bytes. Ajuste qualidade, FPS ou orçamento.');
  const entries = new Map([[videoName, sticker], [audioName, ogg]]);
  if (mp4) entries.set(mp4Name, mp4);
  const files = {};
  for (const [name, bytes] of entries) {
    check(bytes.length <= ENTRY_LIMITS[name], 'Mídia fora do limite operacional.');
    files[name] = { bytes: bytes.length, sha256: (await sha256(bytes)).hex };
  }
  const manifest = { format: 'zapsticker-studio', version: 1, id, cutSeconds, fps, quality, files };
  const verified = await validate(entries, manifest);
  entries.set('manifest.json', encoder.encode(JSON.stringify(manifest)));
  return {
    archive: writeZip(entries),
    summary: { bytes: sticker.length, audioBytes: ogg.length, duration: verified.sticker.durationMs / 1000,
      audioDuration: verified.audio.durationMs / 1000, frames: verified.sticker.frameEnds.length, fps, quality },
  };
}
