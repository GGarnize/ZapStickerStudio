import { createHash } from 'node:crypto';
import { inspectSticker, readExif, stickerExif } from '../../web-companion/media.mjs';

export function directSoundHash(ogg: Uint8Array): string {
  return createHash('sha256').update(ogg).digest('base64');
}

export function verifyDirectSoundExif(webp: Uint8Array, hash: string, staticImage = false): void {
  const exif = inspectSticker(webp, { staticImage }).exif;
  if (!exif) throw new Error('EXIF sonoro ausente no WebP de envio.');
  const metadata = readExif(exif.data);
  if (metadata['sound-sha256'] !== hash) throw new Error('sound-sha256 do EXIF diverge do áudio final.');
}

export function applyDirectSoundExif(webp: Uint8Array, hash: string, id: string, staticImage = false): Uint8Array {
  const decorated = stickerExif(staticImage ? withStaticCanvas(webp) : webp, hash, id, { staticImage });
  verifyDirectSoundExif(decorated, hash, staticImage);
  return decorated;
}

export function hasDirectSoundExif(webp: Uint8Array, staticImage = false): boolean {
  return Boolean(inspectSticker(webp, { staticImage }).exif);
}

function withStaticCanvas(webp: Uint8Array): Uint8Array {
  const bytes = Buffer.from(webp);
  if (bytes.toString('ascii', 12, 16) === 'VP8X') return bytes;
  const lossless = bytes.toString('ascii', 12, 16) === 'VP8L';
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP' || (!lossless && bytes.toString('ascii', 12, 16) !== 'VP8 ') ||
      bytes.readUInt32LE(4) !== bytes.length - 8) {
    throw new Error('Imagem estática WebP inválida.');
  }
  inspectSticker(bytes, { staticImage: true, allowSimpleStatic: true });
  // EXIF requires an extended VP8X canvas. Preserve the VP8L alpha signal.
  const header = Buffer.alloc(18);
  header.write('VP8X');
  header.writeUInt32LE(10, 4);
  if (lossless && ((bytes[24] ?? 0) & 0x10)) header[8] = 0x10;
  header.writeUIntLE(511, 12, 3);
  header.writeUIntLE(511, 15, 3);
  const extended = Buffer.concat([bytes.subarray(0, 12), header, bytes.subarray(12)]);
  extended.writeUInt32LE(extended.length - 8, 4);
  return extended;
}
