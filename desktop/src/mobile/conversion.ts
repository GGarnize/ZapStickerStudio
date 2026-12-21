import { Capacitor, registerPlugin } from '@capacitor/core';
import { encodeWebJob, type EncodeRunner, type EncodeStep } from '../web/encode.ts';
import { SIMPLE_PROCESSING_MODE } from '../shared/simple-creation.ts';
import { elapsedMs, type NativeOperationMetrics, type WebPerformance } from '../web/performance.ts';
import type { ExportRequest } from '../shared/contracts.ts';
import { nativeVisualPlan, type NativeMode } from './visual-policy.ts';

export type EnginePreference = 'auto' | 'native' | 'wasm';
export const ENGINE_LABELS = { native: 'Nativo Android', wasm: 'WASM — Compatibilidade' } as const;
export const NATIVE_WAVEFORM_MAX_SECONDS = 900;
const LEGACY_CHUNK = 384 * 1024;
const BINARY_CHUNK = 1024 * 1024;
const MAX_INPUT = 512 * 1024 ** 2;

type NativeStep = EncodeStep | { operation: 'waveform' };
type NativeResult = Omit<NativeOperationMetrics, 'operation'> & { path?: string; peaks?: number[] };
type Metadata = {
  format?: { duration?: string };
  streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; pix_fmt?: string }[];
};
type Session = { id: string };

interface SourcePort {
  onmessage: ((event: MessageEvent<string>) => void) | null;
  postMessage(bytes: ArrayBuffer): void;
}

interface MobileConversion {
  capabilities(): Promise<{ available: boolean; version?: string; reason?: string }>;
  begin(options: { size: number }): Promise<Session>;
  append(options: Session & { data: string }): Promise<{ writeMs?: number }>;
  metadata(options: Session): Promise<Metadata>;
  convert(options: Session & NativeStep & { operationId?: number }): Promise<NativeResult>;
  cancel(options: Session): Promise<void>;
  release(options: Session): Promise<void>;
  addListener(name: 'progress', listener: (event: { id: string; operationId: number; microseconds: number }) => void):
    Promise<{ remove(): Promise<void> }>;
}

const native = registerPlugin<MobileConversion>('MobileConversion');

export function getEnginePreference(): EnginePreference {
  const saved = localStorage.getItem('zss-mobile-engine');
  return saved === 'native' || saved === 'auto' ? saved : 'wasm';
}

export function setEnginePreference(value: EnginePreference) { localStorage.setItem('zss-mobile-engine', value); }

export function getNativeMode(): NativeMode {
  const saved = localStorage.getItem('zss-mobile-mode');
  return saved === 'fast' || saved === 'quality' ? saved : 'balanced';
}

export function setNativeMode(value: NativeMode) { localStorage.setItem('zss-mobile-mode', value); }

export async function nativeCapabilities() {
  try { return await native.capabilities(); }
  catch (error) { return { available: false, reason: error instanceof Error ? error.message : String(error) }; }
}

function sourcePort() { return (window as Window & { ZssSourceTransfer?: SourcePort }).ZssSourceTransfer; }
export function canPrepareNativeWaveform(file: File) { return Boolean(sourcePort()) && file.size <= MAX_INPUT; }

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function appendBinary(port: SourcePort, session: Session, offset: number, data: ArrayBuffer, signal: AbortSignal) {
  signal.throwIfAborted();
  const packet = new Uint8Array(40 + data.byteLength);
  packet.set(new TextEncoder().encode(session.id));
  new DataView(packet.buffer).setUint32(36, offset);
  packet.set(new Uint8Array(data), 40);
  const prefix = session.id + ':' + offset + ':';
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('O canal binário do Android não confirmou o recebimento.')), 12_000);
    function finish(error?: unknown, writeMs = 0) {
      clearTimeout(timer);
      port.onmessage = null;
      signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(writeMs);
    }
    function abort() { finish(signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
    port.onmessage = ({ data }) => {
      if (typeof data !== 'string' || !data.startsWith(prefix)) return;
      const value = Number(data.slice(prefix.length));
      if (Number.isFinite(value)) finish(undefined, value);
      else finish(new Error('Falha ao gravar o bloco de origem no Android.'));
    };
    try { port.postMessage(packet.buffer); }
    catch (error) { finish(error); }
  });
}

async function withNativeSource<T>(file: File, signal: AbortSignal, operation: (session: Session) => Promise<T>,
  metrics?: WebPerformance) {
  if (file.size > MAX_INPUT) throw new Error('A origem excede o teto de 512 MiB.');
  signal.throwIfAborted();
  const started = performance.now();
  const session = await native.begin({ size: file.size });
  let cancel: Promise<void> | undefined;
  const abort = () => { cancel ??= native.cancel(session).catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  let readMs = 0;
  let transferMs = 0;
  let writeMs = 0;
  try {
    signal.throwIfAborted();
    const port = sourcePort();
    const chunk = port ? BINARY_CHUNK : LEGACY_CHUNK;
    if (metrics) {
      metrics.sourceMode = 'private-file';
      metrics.sourceTransport = port ? 'array-buffer' : 'base64';
    }
    for (let offset = 0; offset < file.size; offset += chunk) {
      signal.throwIfAborted();
      let start = performance.now();
      const bytes = await file.slice(offset, offset + chunk).arrayBuffer();
      readMs += performance.now() - start;
      signal.throwIfAborted();
      start = performance.now();
      writeMs += port ? await appendBinary(port, session, offset, bytes, signal)
        : (await native.append({ ...session, data: base64(new Uint8Array(bytes)) })).writeMs ?? 0;
      transferMs += performance.now() - start;
    }
    if (metrics) metrics.nativePreparationMs = elapsedMs(started);
    return await operation(session);
  } finally {
    if (metrics) {
      metrics.sourceReadMs = Math.round(readMs);
      metrics.sourceTransferMs = Math.round(transferMs);
      metrics.sourceWriteMs = Math.round(writeMs);
      metrics.nativePreparationMs ??= elapsedMs(started);
    }
    signal.removeEventListener('abort', abort);
    await cancel;
    const cleanupStart = performance.now();
    await native.release(session);
    if (metrics) metrics.nativeCleanupMs = elapsedMs(cleanupStart);
  }
}

export async function prepareNativeWaveform(file: File, signal: AbortSignal) {
  return await withNativeSource(file, signal, async (session) => {
    const response = await native.convert({ ...session, operation: 'waveform' });
    signal.throwIfAborted();
    return response.peaks ?? [];
  });
}

function summarizeMetadata(metadata: Metadata): WebPerformance['nativeSource'] {
  const video = metadata.streams?.find((stream) => stream.codec_type === 'video');
  const audio = metadata.streams?.find((stream) => stream.codec_type === 'audio');
  const duration = Number(metadata.format?.duration);
  return { duration: Number.isFinite(duration) ? duration : undefined, videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name, width: video?.width, height: video?.height,
    fps: video?.avg_frame_rate, pixelFormat: video?.pix_fmt };
}

type Update = (detail: string, percent?: number) => void;

export async function convertWithNative(file: File, request: ExportRequest, signal: AbortSignal,
  update: Update, onCut: (index: number) => void, metrics: WebPerformance) {
  const preparationStarted = performance.now();
  const mode = getNativeMode();
  const profile = request.web!.profile;
  const visualOperations: NativeOperationMetrics[] = [];
  const threads: NonNullable<WebPerformance['nativeThreads']> = { decoder: 4, filters: 2 };
  Object.assign(metrics, { schemaVersion: 2, nativeMode: request.simple ? SIMPLE_PROCESSING_MODE
    : profile === 'official' ? 'automatic' : profile === 'experimental' ? 'experimental' : mode, nativeOperations: visualOperations, nativeThreads: threads });
  update('Preparando a origem no cache privado…');
  return await withNativeSource(file, signal, async (session) => {
    update('Lendo metadados da origem…');
    const probe = performance.now();
    try { metrics.nativeSource = summarizeMetadata(await native.metadata(session)); }
    catch { signal.throwIfAborted(); }
    metrics.nativeProbeMs = elapsedMs(probe);
    let output: NativeResult | undefined;
    let entry: NativeOperationMetrics | undefined;
    let progress: { duration: number; detail: string; last: number; operationId: number; nextUpdate: number } | undefined;
    let cut = 0;
    let operationId = 0;
    const listener = await native.addListener('progress', (event) => {
      if (event.id !== session.id || event.operationId !== progress?.operationId || !progress?.duration || event.microseconds <= 0) return;
      const percent = Math.min(99, Math.round(event.microseconds / 10000 / progress.duration));
      if (percent > progress.last && performance.now() >= progress.nextUpdate) {
        progress.nextUpdate = performance.now() + 500;
        progress.last = percent;
        update(progress.detail, percent);
      }
    });
    async function execute(step: NativeStep, duration: number, detail: string) {
      signal.throwIfAborted();
      progress = { duration: step.operation === 'audio' ? duration : 0, detail, last: 0, operationId: ++operationId, nextUpdate: 0 };
      update(detail);
      try {
        const result = await native.convert({ ...session, ...step, operationId });
        const { path: _path, peaks: _peaks, ...timings } = result;
        entry = { ...timings, operation: step.operation as NativeOperationMetrics['operation'], cut, attempt: 'attempt' in step ? step.attempt : undefined };
        if (step.operation === 'visual') entry.webpCompressionLevel = step.compressionLevel;
        visualOperations.push(entry);
        if (result.maxRssKiB) metrics.nativePeakRssKiB = Math.max(metrics.nativePeakRssKiB ?? 0, result.maxRssKiB);
        if (result.processThreadsObserved) threads.totalProcessPeakObserved = Math.max(threads.totalProcessPeakObserved ?? 0, result.processThreadsObserved);
        return result;
      } finally { progress = undefined; }
    }
    const runner: EncodeRunner = {
      preparationMs: elapsedMs(preparationStarted),
      async run(_args, duration, detail, step) {
        if (!step) throw new Error('Operação do motor nativo indisponível.');
        output = await execute(step, duration, detail);
      },
      async read() {
        signal.throwIfAborted();
        if (!output?.path) throw new Error('O FFmpeg não gerou um arquivo.');
        const start = performance.now();
        const response = await fetch(Capacitor.convertFileSrc(output.path), { signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Falha ao ler o resultado do motor nativo.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (entry) entry.resultTransferMs = elapsedMs(start);
        if (bytes.byteLength !== output.bytes) throw new Error('Resultado nativo incompleto.');
        return bytes;
      },
      outputBytes: () => output?.bytes,
      visualPlan: request.simple ? undefined : (plan) => nativeVisualPlan(plan, mode, profile === 'experimental'),
      visualMode: request.simple ? SIMPLE_PROCESSING_MODE : profile === 'experimental' ? 'balanced' : mode,
      async remove() { output = undefined; },
      stage: update,
      reused() { metrics.reused = (metrics.reused ?? 0) + 1; },
      checkCancelled() { signal.throwIfAborted(); },
    };
    try {
      return await encodeWebJob(runner, 'input', request, (index) => {
        onCut(index);
        cut = index + 1;
      }, metrics);
    } finally { await listener.remove(); }
  }, metrics);
}
