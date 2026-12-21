export type WebpInfo = { width: number; height: number; animated: boolean; frames: number; duration: number };

function uint24le(buffer: Uint8Array, offset: number): number {
  return (buffer[offset] ?? 0) | ((buffer[offset + 1] ?? 0) << 8) | ((buffer[offset + 2] ?? 0) << 16);
}

export function inspectWebp(buffer: Uint8Array): WebpInfo {
  if (buffer.length < 30 || Buffer.from(buffer.subarray(0, 4)).toString('ascii') !== 'RIFF' || Buffer.from(buffer.subarray(8, 12)).toString('ascii') !== 'WEBP') throw new Error('figurinha.webp não é um container WebP RIFF válido.');
  let offset = 12;
  let width = 0; let height = 0; let animated = false; let frames = 0; let durationMs = 0;
  while (offset + 8 <= buffer.length) {
    const type = Buffer.from(buffer.subarray(offset, offset + 4)).toString('ascii');
    const size = new DataView(buffer.buffer, buffer.byteOffset + offset + 4, 4).getUint32(0, true);
    const payload = offset + 8;
    const end = payload + size;
    if (end > buffer.length) throw new Error('figurinha.webp contém chunk truncado.');
    if (type === 'VP8X' && size >= 10) {
      animated = ((buffer[payload] ?? 0) & 0x02) !== 0;
      width = uint24le(buffer, payload + 4) + 1;
      height = uint24le(buffer, payload + 7) + 1;
    } else if (type === 'ANMF' && size >= 16) {
      frames += 1;
      durationMs += uint24le(buffer, payload + 12);
    }
    offset = end + (size % 2);
  }
  if (!width || !height) throw new Error('figurinha.webp não declara canvas VP8X.');
  if (animated && frames < 1) throw new Error('figurinha.webp marca animação sem quadros ANMF.');
  return { width, height, animated, frames, duration: durationMs / 1000 };
}

