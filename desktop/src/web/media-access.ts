export type MediaStage = 'seleção' | 'leitura inicial' | 'cópia temporária' | 'metadados MP4' | 'prévia' | 'salvar projeto' | 'abrir projeto' | 'conversão';

export const UNREADABLE_VIDEO = 'Não foi possível acessar o vídeo selecionado. Tente selecionar novamente ou abrir uma cópia armazenada na pasta Downloads do seu dispositivo.';
export const MOBILE_SNAPSHOT_LIMIT = 32 * 1024 ** 2;
type MediaMethod = 'seletor HTML' | 'arrayBuffer' | 'FileReader' | 'leitura por segmentos' | 'Object URL' | 'IndexedDB/OPFS' | 'Worker WASM';

export class MediaAccessError extends Error {
  readonly stage: MediaStage;

  constructor(stage: MediaStage, cause: unknown) {
    super(UNREADABLE_VIDEO, { cause });
    this.name = 'MediaAccessError';
    this.stage = stage;
  }
}

export function isUnreadable(error: unknown) {
  if (error instanceof Error && ['NotReadableError', 'NotFoundError', 'SecurityError'].includes(error.name)) return true;
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /\bNotReadableError\b|the requested file could not be read/i.test(detail);
}

export function mediaDebug(stage: MediaStage, method: MediaMethod, file?: Pick<File, 'size' | 'type'>, error?: unknown) {
  if (typeof location === 'undefined' || new URLSearchParams(location.search).get('debugMedia') !== '1') return;
  const type = file?.type;
  const name = error instanceof Error ? error.name : error ? 'Erro' : undefined;
  const safeMessage = error instanceof Error && /^The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired\.?$/i.test(error.message)
    ? error.message : error ? (isUnreadable(error) ? 'A referência do arquivo não pôde ser lida.' : 'A operação falhou nesta etapa.') : undefined;
  console.info('[ZapSticker mídia]', {
    etapa: stage, método: method, mime: type && /^[-+.\w]+\/[-+.\w]+$/.test(type) ? type : 'indefinido', bytes: file?.size,
    contextoSeguro: globalThis.isSecureContext, opfs: typeof navigator.storage?.getDirectory === 'function',
    indexedDB: typeof globalThis.indexedDB !== 'undefined', exceção: name, mensagem: safeMessage,
  });
}

export async function mediaStep<T>(stage: MediaStage, method: MediaMethod, file: File | undefined, action: () => Promise<T>): Promise<T> {
  mediaDebug(stage, method, file);
  try { return await action(); }
  catch (error) {
    mediaDebug(stage, method, file, error);
    if (isUnreadable(error)) throw new MediaAccessError(stage, error);
    throw error;
  }
}

function readWithFileReader(blob: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new DOMException('Falha de leitura.', 'NotReadableError'));
    reader.onabort = () => reject(new DOMException('Leitura cancelada.', 'AbortError'));
    reader.readAsArrayBuffer(blob);
  });
}

export async function preparePickedFile(
  file: File,
  snapshot: boolean,
  fallback = readWithFileReader,
): Promise<File> {
  if (!file.size) throw new Error('O arquivo selecionado está vazio. Escolha um vídeo disponível no dispositivo.');
  if (!snapshot || file.size > MOBILE_SNAPSHOT_LIMIT) {
    await mediaStep('leitura inicial', 'leitura por segmentos', file, async () => {
      const header = await file.slice(0, 16).arrayBuffer();
      if (!header.byteLength) throw new DOMException('Leitura incompleta.', 'NotReadableError');
    });
    return file;
  }
  let bytes: ArrayBuffer;
  try {
    bytes = await mediaStep('cópia temporária', 'arrayBuffer', file, () => file.arrayBuffer());
  } catch (error) {
    if (!(error instanceof MediaAccessError)) throw error;
    bytes = await mediaStep('cópia temporária', 'FileReader', file, () => fallback(file));
  }
  if (bytes.byteLength !== file.size) {
    const error = new DOMException('Leitura incompleta.', 'NotReadableError');
    mediaDebug('cópia temporária', 'arrayBuffer', file, error);
    throw new MediaAccessError('cópia temporária', error);
  }
  return new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
}
