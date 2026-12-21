import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import coreAsset from '@ffmpeg/core?url';
import wasmAsset from '@ffmpeg/core/wasm?url';
import { encodeWebJob, type EncodeRunner } from './encode.ts';
import type { ExportRequest } from '../shared/contracts.ts';
import { SIMPLE_PROCESSING_MODE } from '../shared/simple-creation.ts';
import { elapsedMs, type WebPerformance } from './performance.ts';

const fallbackBytes = 128 * 1024 ** 2;
export const MAX_WEB_INPUT_BYTES = 512 * 1024 ** 2;

export async function convertWithWasm(file: File, request: ExportRequest, signal: AbortSignal,
  update: (detail: string, percent?: number) => void, onCut: (index: number) => void, metrics: WebPerformance) {
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') throw new Error('Este navegador não disponibiliza Web Workers e WebAssembly.');
  if (file.size > MAX_WEB_INPUT_BYTES) throw new Error('A origem excede o teto Web de 512 MiB. Use uma cópia menor ou o editor Desktop.');
  signal.throwIfAborted();
  const preparationStarted = performance.now();
  const engine = new FFmpeg();
  const abort = () => engine.terminate();
  signal.addEventListener('abort', abort, { once: true });
  let logs: string[] = [];
  let report = (_microseconds: number) => {};
  engine.on('log', ({ message }) => { logs.push(message); if (logs.length > 24) logs.shift(); });
  engine.on('progress', ({ time }) => report(time));
  try {
    update('Carregando FFmpeg WASM…');
    let start = performance.now();
    await engine.load({
      coreURL: new URL(coreAsset, location.href).href,
      wasmURL: new URL(wasmAsset, location.href).href,
    }, { signal });
    metrics.engineMs = elapsedMs(start);
    await engine.createDir('/source');
    const inputName = 'input.mp4';
    let input = `/source/${inputName}`;
    update('Preparando o vídeo local…');
    start = performance.now();
    try {
      const mounted = await engine.mount(FFFSType.WORKERFS, { blobs: [{ name: inputName, data: file }] }, '/source');
      if (!mounted) throw new Error('WORKERFS indisponível');
      metrics.sourceMode = 'mount';
      metrics.sourceTransferMs = elapsedMs(start);
    } catch {
      signal.throwIfAborted();
      if (file.size > fallbackBytes) throw new Error('O worker precisa copiar este arquivo para a memória e aceita até 128 MiB neste navegador.');
      input = inputName;
      metrics.sourceMode = 'copy';
      start = performance.now();
      const bytes = new Uint8Array(await file.arrayBuffer());
      metrics.sourceReadMs = elapsedMs(start);
      signal.throwIfAborted();
      start = performance.now();
      await engine.writeFile(input, bytes, { signal });
      metrics.sourceTransferMs = elapsedMs(start);
    }
    const runner: EncodeRunner = {
      preparationMs: elapsedMs(preparationStarted),
      visualMode: request.simple ? SIMPLE_PROCESSING_MODE : undefined,
      async run(args, seconds, detail, step) {
        signal.throwIfAborted();
        logs = [];
        update(detail);
        let lastPercent = 0;
        let nextUpdate = 0;
        report = (microseconds) => {
          if (step?.operation !== 'audio' || !seconds || microseconds <= 0) return;
          const percent = Math.min(99, Math.round(microseconds / 10000 / seconds));
          if (percent <= lastPercent || performance.now() < nextUpdate) return;
          nextUpdate = performance.now() + 500;
          lastPercent = percent;
          update(detail, percent);
        };
        try {
          const code = await engine.exec(['-hide_banner', '-loglevel', 'error', '-max_alloc', '268435456', ...args], -1, { signal });
          if (code !== 0) throw new Error(`${detail}: ${logs.slice(-3).join(' ').trim() || `FFmpeg encerrou com código ${code}.`}`);
        } finally { report = () => {}; }
      },
      async read(path) {
        signal.throwIfAborted();
        const data = await engine.readFile(path);
        if (typeof data === 'string' || !data.length) throw new Error('O FFmpeg não gerou um arquivo válido.');
        return data;
      },
      async remove(path) { await engine.deleteFile(path); },
      stage: update,
      reused() { metrics.reused = (metrics.reused ?? 0) + 1; },
      checkCancelled() { signal.throwIfAborted(); },
    };
    return await encodeWebJob(runner, input, request, onCut, metrics);
  } catch (error) {
    signal.throwIfAborted();
    const detail = String(error);
    if (error instanceof RangeError || /out of memory|cannot enlarge memory|allocation|memory access out of bounds/i.test(detail)) {
      throw new Error('Memória insuficiente para a conversão. Use um vídeo menor, reduza duração/FPS ou use o Desktop.');
    }
    throw error instanceof Error ? error : new Error(detail);
  } finally {
    signal.removeEventListener('abort', abort);
    // Terminar o worker descarta o filesystem virtual, o vídeo montado e o heap WASM.
    engine.terminate();
  }
}
