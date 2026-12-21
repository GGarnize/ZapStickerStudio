import type { SourceInfo } from '../shared/contracts.ts';
import { createId } from '../shared/ids.ts';
import { mediaDebug, mediaStep, preparePickedFile } from './media-access.ts';

type Box = { kind: string; start: number; end: number };
async function boxes(file: Blob, start: number, end: number): Promise<Box[]> {
  const result: Box[] = [];
  for (let offset = start; offset < end;) {
    if (result.length >= 10_000 || end - offset < 8) throw new Error('Estrutura MP4 inválida.');
    const data = new DataView(await file.slice(offset, Math.min(end, offset + 16)).arrayBuffer());
    const size = data.getUint32(0);
    const header = size === 1 ? 16 : 8;
    const length = size === 1 && data.byteLength >= header ? Number(data.getBigUint64(8)) : size || end - offset;
    if (length < header || length > end - offset) throw new Error('Estrutura MP4 inválida.');
    result.push({ kind: fourCC(data, 4), start: offset + header, end: offset + length });
    offset += length;
  }
  return result;
}

const fourCC = (data: DataView, offset: number) => String.fromCharCode(
  data.getUint8(offset), data.getUint8(offset + 1), data.getUint8(offset + 2), data.getUint8(offset + 3),
);

async function children(file: Blob, parent?: Box) {
  return parent ? await boxes(file, parent.start, parent.end) : [];
}

export async function mp4Tracks(file: Blob) {
  const top = await boxes(file, 0, file.size);
  const movie = top.find((box) => box.kind === 'moov');
  if (!movie) throw new Error('O MP4 não contém metadados de vídeo.');
  let videoCodec: string | undefined;
  let audioCodec: string | undefined;
  for (const track of (await children(file, movie)).filter((box) => box.kind === 'trak')) {
    const media = (await children(file, track)).find((box) => box.kind === 'mdia');
    const items = await children(file, media);
    const handler = items.find((box) => box.kind === 'hdlr');
    if (!handler || handler.end - handler.start < 12) continue;
    const type = fourCC(new DataView(await file.slice(handler.start + 8, handler.start + 12).arrayBuffer()), 0);
    if (type !== 'vide' && type !== 'soun') continue;
    const info = await children(file, items.find((box) => box.kind === 'minf'));
    const table = await children(file, info.find((box) => box.kind === 'stbl'));
    const description = table.find((box) => box.kind === 'stsd');
    const codec = description && description.end - description.start >= 16
      ? fourCC(new DataView(await file.slice(description.start + 12, description.start + 16).arrayBuffer()), 0) : 'desconhecido';
    if (type === 'vide') videoCodec ??= codec;
    else audioCodec ??= codec;
  }
  if (!videoCodec) throw new Error('O MP4 não contém uma faixa de vídeo.');
  return { videoCodec, audioCodec };
}

export async function openVideoFile(file: File): Promise<SourceInfo> {
  const tracks = await mediaStep('metadados MP4', 'leitura por segmentos', file, () => mp4Tracks(file));
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  try {
    await mediaStep('prévia', 'Object URL', file, () => new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => fail('O navegador demorou demais para ler o MP4.'), 15_000);
      function fail(message: string) { clearTimeout(timeout); reject(new Error(message)); }
      video.onloadedmetadata = () => { clearTimeout(timeout); resolve(); };
      video.onerror = () => {
        if (video.error?.code === MediaError.MEDIA_ERR_NETWORK) {
          clearTimeout(timeout);
          reject(new DOMException('O navegador perdeu acesso ao vídeo.', 'NotReadableError'));
        } else fail('O navegador não conseguiu reproduzir este MP4. Experimente MP4 com H.264 e AAC.');
      };
      video.src = url;
    }));
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) throw new Error('Duração ou dimensões indisponíveis no MP4.');
    return {
      sourceId: createId(), sourcePath: file.name, displayName: file.name, mediaUrl: url,
      duration: video.duration, width: video.videoWidth, height: video.videoHeight, hasAudio: Boolean(tracks.audioCodec),
      ...tracks, container: 'MP4', frameTimes: [], frameDurations: [], isVariableFrameRate: false, chromiumCompatible: true,
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    video.onloadedmetadata = null;
    video.onerror = null;
    video.removeAttribute('src');
    video.load();
  }
}

export function pickVideoFile<T>(open: (file: File) => Promise<T>, fromFiles = false): Promise<T | undefined> {
  const input = document.createElement('input');
  input.type = 'file';
  if (!fromFiles) input.accept = 'video/mp4,.mp4';
  input.style.cssText = 'position:fixed;left:-100px;width:1px;height:1px;opacity:0';
  document.body.append(input);
  return new Promise((resolve, reject) => {
    input.onchange = async () => {
      const file = input.files?.[0];
      try {
        if (!file) { resolve(undefined); return; }
        mediaDebug('seleção', 'seletor HTML', file);
        const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        // Começa a leitura dentro do evento e mantém o input até a prévia estar pronta.
        resolve(await open(await preparePickedFile(file, mobile)));
      } catch (error) { reject(error); }
      finally { input.remove(); }
    };
    input.oncancel = () => { input.remove(); resolve(undefined); };
    input.click();
  });
}
