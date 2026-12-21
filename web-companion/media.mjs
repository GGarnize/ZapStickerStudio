const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const MAX_SECONDS = 120;
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u24 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
const tag = (bytes, offset, length = 4) => String.fromCharCode(...bytes.subarray(offset, offset + length));

function requireMedia(condition, media) {
  if (!condition) throw new Error(media + ' inválido ou fora do perfil .zss.');
}

function* riffChunks(bytes, start, end) {
  const view = viewOf(bytes);
  for (let offset = start; offset < end;) {
    requireMedia(offset + 8 <= end, 'Chunk WebP');
    const size = view.getUint32(offset + 4, true);
    const dataEnd = offset + 8 + size;
    const next = dataEnd + (size % 2);
    requireMedia(next <= end && (!(size % 2) || bytes[dataEnd] === 0), 'Padding ou tamanho WebP');
    yield { type: tag(bytes, offset), offset, next, data: bytes.subarray(offset + 8, dataEnd) };
    offset = next;
  }
}

function frameDimensions(chunks) {
  const image = chunks.at(-1);
  requireMedia(image && (chunks.length === 1
    || (chunks.length === 2 && chunks[0].type === 'ALPH' && image.type === 'VP8 ')), 'Quadro WebP');
  const { type, data } = image;
  const view = viewOf(data);
  if (type === 'VP8 ') {
    requireMedia(data.length >= 10 && (data[0] & 1) === 0 && u24(data, 3) === 0x2a019d, 'VP8');
    return [view.getUint16(6, true) & 0x3fff, view.getUint16(8, true) & 0x3fff];
  }
  requireMedia(type === 'VP8L' && data.length >= 5 && data[0] === 0x2f && (data[4] & 0xe0) === 0, 'VP8L');
  const bits = view.getUint32(1, true);
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
}

export function inspectSticker(bytes, { staticImage = false, allowSimpleStatic = false } = {}) {
  requireMedia(bytes.length >= 30 && tag(bytes, 0) === 'RIFF' && tag(bytes, 8) === 'WEBP'
    && viewOf(bytes).getUint32(4, true) === bytes.length - 8, 'RIFF WebP');
  if (staticImage && allowSimpleStatic && tag(bytes, 12) !== 'VP8X') {
    const [width, height] = frameDimensions([...riffChunks(bytes, 12, bytes.length)]);
    requireMedia(width === 512 && height === 512, 'Dimensões da imagem WebP');
    return { durationMs: 0, frameEnds: [] };
  }
  let animation = false;
  let exif;
  const frameEnds = [];
  const stillChunks = [];
  let durationMs = 0;
  for (const chunk of riffChunks(bytes, 12, bytes.length)) {
    const { data, type, offset } = chunk;
    if (offset === 12 || type === 'VP8X') {
      requireMedia(offset === 12 && type === 'VP8X' && data.length === 10
        && (data[0] & 0xc3) === (staticImage ? 0 : 2) && u24(data, 1) === 0
        && u24(data, 4) === 511 && u24(data, 7) === 511, 'Canvas VP8X');
    } else if (type === 'ANIM') {
      requireMedia(!staticImage && !animation && data.length === 6, 'ANIM');
      animation = true;
    } else if (type === 'ANMF') {
      requireMedia(animation && data.length >= 24 && frameEnds.length < MAX_SECONDS * 30 && (data[15] & 0xfc) === 0, 'ANMF');
      const width = u24(data, 6) + 1;
      const height = u24(data, 9) + 1;
      const delay = u24(data, 12);
      requireMedia(u24(data, 0) * 2 + width <= 512 && u24(data, 3) * 2 + height <= 512 && delay >= 8, 'Limites do quadro WebP');
      const subchunks = [];
      for (const subchunk of riffChunks(data, 16, data.length)) {
        requireMedia(subchunks.length < 2, 'Subchunks ANMF');
        subchunks.push(subchunk);
      }
      const [actualWidth, actualHeight] = frameDimensions(subchunks);
      requireMedia(actualWidth === width && actualHeight === height, 'Dimensões do quadro WebP');
      durationMs += delay;
      frameEnds.push(durationMs);
    } else if (type === 'EXIF') {
      requireMedia(!exif, 'EXIF duplicado');
      exif = chunk;
    } else if (type === 'VP8 ' || type === 'VP8L' || type === 'ALPH') {
      requireMedia(staticImage && stillChunks.length < 2, 'Estrutura WebP');
      stillChunks.push(chunk);
    }
  }
  if (staticImage) {
    const [width, height] = frameDimensions(stillChunks);
    requireMedia(width === 512 && height === 512, 'Dimensões da imagem WebP');
  } else {
    requireMedia(frameEnds.length >= 2 && durationMs <= (MAX_SECONDS + 0.15) * 1000, 'Duração WebP');
  }
  requireMedia(Boolean(bytes[20] & 0x08) === Boolean(exif), 'Flags WebP');
  return { durationMs, frameEnds, exif };
}

export async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return {
    hex: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''),
    base64: btoa(String.fromCharCode(...digest)),
  };
}

export function stickerExif(bytes, audioHash, packageId, options) {
  const { exif } = inspectSticker(bytes, options);
  const json = encoder.encode(JSON.stringify({
    'sticker-pack-id': packageId,
    'sticker-pack-name': 'ZapSticker Studio',
    'sticker-pack-publisher': 'ZapSticker Studio',
    'sound-sha256': audioHash,
  }));
  const payloadSize = 26 + json.length;
  const offset = exif?.offset ?? bytes.length;
  const oldEnd = exif?.next ?? bytes.length;
  const chunkSize = 8 + payloadSize + payloadSize % 2;
  const result = new Uint8Array(bytes.length - (oldEnd - offset) + chunkSize);
  result.set(bytes.subarray(0, offset));
  result.set(bytes.subarray(oldEnd), offset + chunkSize);
  result.set(encoder.encode('EXIF'), offset);
  const view = viewOf(result);
  view.setUint32(4, result.length - 8, true);
  result[20] |= 0x08;
  view.setUint32(offset + 4, payloadSize, true);
  const tiff = offset + 8;
  result.set(encoder.encode('II'), tiff);
  view.setUint16(tiff + 2, 42, true);
  view.setUint32(tiff + 4, 8, true);
  view.setUint16(tiff + 8, 1, true);
  view.setUint16(tiff + 10, 0x5741, true);
  view.setUint16(tiff + 12, 7, true);
  view.setUint32(tiff + 14, json.length, true);
  view.setUint32(tiff + 18, 26, true);
  result.set(json, tiff + 26);
  return result;
}

export function readExif(data) {
  requireMedia(data?.length >= 28 && data.length <= 4096, 'EXIF');
  const view = viewOf(data);
  requireMedia(tag(data, 0, 2) === 'II' && view.getUint16(2, true) === 42
    && view.getUint32(4, true) === 8 && view.getUint16(8, true) === 1
    && view.getUint16(10, true) === 0x5741 && view.getUint16(12, true) === 7
    && view.getUint32(14, true) === data.length - 26
    && view.getUint32(18, true) === 26 && view.getUint32(22, true) === 0, 'TIFF EXIF');
  return JSON.parse(decoder.decode(data.subarray(26)));
}

const oggTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index << 24;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc & 0x80000000 ? 0x04c11db7 : 0);
  return crc;
});

export function inspectOpus(bytes, maxSeconds = MAX_SECONDS) {
  const view = viewOf(bytes);
  let offset = 0;
  let sequence = 0;
  let serial;
  let granule = 0;
  let preSkip = 0;
  let eos = false;
  while (offset < bytes.length) {
    requireMedia(!eos && offset + 27 <= bytes.length && tag(bytes, offset) === 'OggS' && bytes[offset + 4] === 0, 'Página Ogg');
    const flags = bytes[offset + 5];
    const segments = bytes[offset + 26];
    const payload = offset + 27 + segments;
    requireMedia((flags === (sequence === 0 ? 2 : 0) || (sequence > 1 && flags === 4))
      && segments > 0 && payload <= bytes.length && bytes[payload - 1] < 255, 'Segmentos Ogg');
    let end = payload;
    for (let i = offset + 27; i < payload; i++) end += bytes[i];
    requireMedia(end <= bytes.length && end > payload && view.getUint32(offset + 18, true) === sequence
      && (sequence === 0 || serial === view.getUint32(offset + 14, true)), 'Sequência Ogg');
    serial = view.getUint32(offset + 14, true);
    let crc = 0;
    for (let i = offset; i < end; i++) {
      const byte = i >= offset + 22 && i < offset + 26 ? 0 : bytes[i];
      crc = (crc << 8) ^ oggTable[((crc >>> 24) ^ byte) & 255];
    }
    requireMedia((crc >>> 0) === view.getUint32(offset + 22, true), 'CRC Ogg');
    const nextGranule = Number(view.getBigUint64(offset + 6, true));
    requireMedia(nextGranule >= granule && nextGranule <= (maxSeconds + 2) * 48000
      && (sequence < 2 ? nextGranule === 0 : nextGranule > granule), 'Tempo Ogg');
    granule = nextGranule;
    if (sequence === 0) {
      requireMedia(segments === 1 && end - payload === 19 && tag(bytes, payload, 8) === 'OpusHead'
        && bytes[payload + 8] === 1 && bytes[payload + 9] === 1 && bytes[payload + 18] === 0
        && view.getUint32(payload + 12, true) === 48000, 'Opus mono 48 kHz');
      preSkip = view.getUint16(payload + 10, true);
    } else if (sequence === 1) {
      requireMedia(end - payload >= 16 && tag(bytes, payload, 8) === 'OpusTags', 'OpusTags');
    }
    eos = flags === 4;
    sequence++;
    offset = end;
  }
  const durationMs = (granule - preSkip) / 48;
  requireMedia(eos && durationMs > 0 && durationMs <= (maxSeconds + 0.15) * 1000, 'Duração Opus');
  return { durationMs };
}

export function inspectMp4(bytes) {
  const view = viewOf(bytes);
  function* boxes(start, end) {
    for (let offset = start; offset < end;) {
      requireMedia(offset + 8 <= end, 'Box MP4');
      const size = view.getUint32(offset);
      requireMedia(size >= 8 && offset + size <= end, 'Tamanho de box MP4');
      yield { type: tag(bytes, offset + 4), start: offset + 8, end: offset + size };
      offset += size;
    }
  }
  function descriptor(offset, limit, expected) {
    requireMedia(offset < limit && bytes[offset++] === expected, 'Descritor AAC');
    let size = 0;
    for (let count = 0; count < 4 && offset < limit; count++) {
      const byte = bytes[offset++];
      size = (size << 7) | (byte & 127);
      if (!(byte & 128)) {
        requireMedia(offset + size <= limit, 'Tamanho do descritor AAC');
        return { start: offset, end: offset + size };
      }
    }
    throw new Error('Comprimento inválido no descritor AAC.');
  }
  function checkSample(sample) {
    const video = sample.type === 'avc1';
    requireMedia(video || sample.type === 'mp4a', 'Codec MP4');
    const start = sample.start + (video ? 78 : 28);
    requireMedia(start < sample.end, 'Cabeçalho do codec MP4');
    let found = false;
    for (const config of boxes(start, sample.end)) {
      if (video && config.type === 'avcC') {
        requireMedia(!found && config.end - config.start >= 7 && bytes[config.start] === 1, 'Configuração AVC');
        found = true;
      } else if (!video && config.type === 'esds') {
        requireMedia(!found && config.start + 4 < config.end && view.getUint32(config.start) === 0, 'Configuração AAC');
        const stream = descriptor(config.start + 4, config.end, 3);
        requireMedia(stream.end - stream.start >= 3 && (bytes[stream.start + 2] & 0xe0) === 0, 'Trilha AAC');
        const decoder = descriptor(stream.start + 3, stream.end, 4);
        requireMedia(decoder.end - decoder.start > 13 && bytes[decoder.start] === 0x40 && (bytes[decoder.start + 1] >>> 2) === 5, 'Codec AAC');
        const codec = descriptor(decoder.start + 13, decoder.end, 5);
        requireMedia(codec.end - codec.start >= 2 && (bytes[codec.start] >>> 3) === 2, 'Perfil AAC-LC');
        found = true;
      }
    }
    requireMedia(found, 'Configuração de codec MP4');
  }
  let fileType = false, data = false, movie = false;
  const codecs = [];
  for (const box of boxes(0, bytes.length)) {
    if (box.type === 'ftyp') fileType = box.start === 8 && box.end - box.start >= 8;
    if (box.type === 'mdat') data = box.start < box.end;
    if (box.type !== 'moov') continue;
    requireMedia(!movie, 'MP4 com múltiplos moov');
    movie = true;
    for (const track of boxes(box.start, box.end)) {
      if (track.type !== 'trak') continue;
      let descriptions = 0;
      for (const media of boxes(track.start, track.end)) {
        if (media.type !== 'mdia') continue;
        for (const info of boxes(media.start, media.end)) {
          if (info.type !== 'minf') continue;
          for (const table of boxes(info.start, info.end)) {
            if (table.type !== 'stbl') continue;
            for (const desc of boxes(table.start, table.end)) {
              if (desc.type !== 'stsd') continue;
              requireMedia(++descriptions === 1 && desc.start + 8 < desc.end && view.getUint32(desc.start + 4) === 1, 'Descrição de codec MP4');
              for (const sample of boxes(desc.start + 8, desc.end)) {
                requireMedia(codecs.length < 2, 'Número de codecs MP4');
                checkSample(sample);
                codecs.push(sample.type);
              }
            }
          }
        }
      }
      requireMedia(descriptions === 1, 'Trilha MP4');
    }
  }
  requireMedia(fileType && data && movie && codecs.includes('avc1') && codecs.includes('mp4a'), 'MP4 AVC/MP4A');
}
