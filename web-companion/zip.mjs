export const ENTRY_LIMITS = Object.freeze({
  'manifest.json': 4096,
  'figurinha.webp': 32 * 1024 ** 2,
  'audio.ogg': 2 * 1024 ** 2,
  'corte.mp4': 64 * 1024 ** 2,
});
export const ARCHIVE_LIMIT = Object.values(ENTRY_LIMITS).reduce((sum, size) => sum + size, 1024);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const local = 0x04034b50, central = 0x02014b50, end = 0x06054b50;
const table = Uint32Array.from({ length: 256 }, (_, index) => {
  for (let bit = 0; bit < 8; bit++) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0);
  return index;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
function check(condition, message = 'ZIP inválido ou fora dos limites permitidos.') {
  if (!condition) throw new Error(message);
}

export function readStoredZip(bytes, { maxBytes, minEntries, maxEntries, maxName, entryLimit }) {
  check(bytes.length >= 22 && bytes.length <= maxBytes, 'ZIP incompleto ou maior que o limite permitido.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (pos) => view.getUint16(pos, true);
  const u32 = (pos) => view.getUint32(pos, true);
  const trailer = bytes.length - 22;
  const count = u16(trailer + 10);
  const directory = u32(trailer + 16);
  check(u32(trailer) === end && u32(trailer + 4) === 0 && count === u16(trailer + 8)
    && count >= minEntries && count <= maxEntries && u16(trailer + 20) === 0
    && directory + u32(trailer + 12) === trailer, 'Diretório ZIP inválido ou quantidade de arquivos fora do limite.');
  const entries = new Map();
  let position = directory;
  let offset = 0;
  for (let index = 0; index < count; index++) {
    check(position + 46 <= trailer && u32(position) === central, 'O diretório de arquivos do ZIP está incompleto.');
    const length = u16(position + 28);
    const size = u32(position + 24);
    const crc = u32(position + 16);
    check(length <= maxName && length > 0 && position + 46 + length <= trailer
      && u16(position + 6) <= 20 && u32(position + 8) === 0
      && u32(position + 20) === size && u32(position + 30) === 0 && u16(position + 34) === 0
      && u32(position + 38) === 0 && u32(position + 42) === offset, 'Use o ZIP original do ZapSticker Studio, com entradas sem compressão.');
    let name;
    try { name = decoder.decode(bytes.subarray(position + 46, position + 46 + length)); }
    catch { throw new Error('O ZIP contém um nome de arquivo com codificação inválida.'); }
    const limit = entryLimit(name);
    check(limit > 0, 'O ZIP contém um caminho ou tipo de arquivo não permitido.');
    check(!entries.has(name), 'O ZIP contém um arquivo duplicado.');
    check(size > 0 && size <= limit, 'O ZIP contém um arquivo vazio ou maior que o limite permitido.');
    const start = offset + 30 + length;
    check(start <= directory && start + size <= directory && u32(offset) === local && u16(offset + 4) === u16(position + 6)
      && u32(offset + 6) === 0 && u32(offset + 14) === crc && u32(offset + 18) === size
      && u32(offset + 22) === size && u16(offset + 26) === length && u16(offset + 28) === 0
      && encoder.encode(name).length === length
      && encoder.encode(name).every((byte, index) => bytes[offset + 30 + index] === byte), 'O cabeçalho local não corresponde ao diretório do ZIP.');
    const data = bytes.subarray(start, start + size);
    check(crc32(data) === crc, 'A verificação CRC do ZIP falhou. Transfira ou exporte o pacote novamente.');
    entries.set(name, data);
    offset = start + size;
    position += 46 + length;
  }
  check(offset === directory && position === trailer, 'O ZIP contém dados fora das entradas declaradas.');
  return entries;
}

export function readZip(bytes) {
  const entries = readStoredZip(bytes, {
    maxBytes: ARCHIVE_LIMIT, minEntries: 3, maxEntries: 4, maxName: 16,
    entryLimit: (name) => Object.hasOwn(ENTRY_LIMITS, name) ? ENTRY_LIMITS[name] : 0,
  });
  check(entries.has('manifest.json') && entries.has('figurinha.webp') && entries.has('audio.ogg'));
  return entries;
}

export function writeZip(entries) {
  check(entries.size === 3 || entries.size === 4);
  for (const [name, data] of entries) {
    check(Object.hasOwn(ENTRY_LIMITS, name) && data.length > 0 && data.length <= ENTRY_LIMITS[name]);
  }
  return writeStoredZip(entries);
}

export function writeStoredZip(entries) {
  if (entries.size === 0 || entries.size >= 65535) throw new Error('Quantidade de arquivos inválida para ZIP.');
  let directory = 0;
  let directorySize = 0;
  for (const [name, data] of entries) {
    if (name.length > 65535 || name.split('/').some((part) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part) || part.endsWith('.'))) {
      throw new Error('Caminho de arquivo inválido para ZIP.');
    }
    directory += 30 + name.length + data.length;
    directorySize += 46 + name.length;
  }
  if (directory + directorySize + 22 >= 2 ** 32) throw new Error('ZIP excede o limite de tamanho.');
  const bytes = new Uint8Array(directory + directorySize + 22);
  const view = new DataView(bytes.buffer);
  const u16 = (pos, value) => view.setUint16(pos, value, true);
  const u32 = (pos, value) => view.setUint32(pos, value, true);
  let offset = 0;
  let position = directory;
  for (const [name, data] of entries) {
    const filename = encoder.encode(name);
    const crc = crc32(data);
    u32(offset, local);
    u16(offset + 4, 20);
    u32(offset + 14, crc);
    u32(offset + 18, data.length);
    u32(offset + 22, data.length);
    u16(offset + 26, filename.length);
    bytes.set(filename, offset + 30);
    bytes.set(data, offset + 30 + filename.length);
    u32(position, central);
    u16(position + 4, 20);
    u16(position + 6, 20);
    u32(position + 16, crc);
    u32(position + 20, data.length);
    u32(position + 24, data.length);
    u16(position + 28, filename.length);
    u32(position + 42, offset);
    bytes.set(filename, position + 46);
    offset += 30 + filename.length + data.length;
    position += 46 + filename.length;
  }
  u32(position, end);
  u16(position + 8, entries.size);
  u16(position + 10, entries.size);
  u32(position + 12, directorySize);
  u32(position + 16, directory);
  return bytes;
}
