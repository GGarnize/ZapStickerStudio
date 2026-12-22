import { validInterval } from '../../../src/media/export-policy.ts';
import { assertOfficialOptions } from '../../../src/media/official-whatsapp.ts';
import type { ExportDownload, ExportProgress, ExportRequest, ProjectDocument, SourceInfo, WebExportResult } from '../shared/contracts.ts';
import type { EditorPlatform } from '../shared/editor-platform.ts';
import { createId } from '../shared/ids.ts';
import { assertCut } from '../shared/validation.ts';
import { encodingPlan } from '../shared/web-profiles.ts';
import { simpleWebSettings } from '../shared/simple-creation.ts';
import { openVideoFile, pickVideoFile } from './media.ts';
import { WebProjects } from './projects.ts';
import { mediaDebug, mediaStep } from './media-access.ts';
import type { WebFile } from './encode.ts';
import { elapsedMs, type WebPerformance } from './performance.ts';

const MIME = { webp: 'image/webp', opus: 'audio/ogg', zip: 'application/zip' } as const;

export class WebPlatform implements EditorPlatform {
  protected readonly officialDraft: boolean = false;
  readonly projects = new WebProjects();
  private source?: { file: File; info: SourceInfo; projectId?: string };
  private job?: { id: string; controller: AbortController };
  private listeners = new Set<(event: ExportProgress) => void>();
  private downloads: ExportDownload[] = [];
  private auxiliaries?: AbortController;

  private async openFile(file: File, projectId?: string) {
    const info = await openVideoFile(file);
    this.auxiliaries?.abort();
    if (this.source) URL.revokeObjectURL(this.source.info.mediaUrl);
    this.source = { file, info, projectId };
    this.clearDownloads();
    return info;
  }

  async pickVideo(fromFiles = false) {
    return await pickVideoFile((file) => this.openFile(file), fromFiles);
  }

  async preparePlayback(sourceId: string) {
    if (this.source?.info.sourceId !== sourceId) throw new Error('A origem mudou.');
    return { mediaUrl: this.source.info.mediaUrl, proxied: false, warnings: [] };
  }

  reportPreviewError(error?: MediaError | null) {
    const name = error?.code === MediaError.MEDIA_ERR_NETWORK ? 'NotReadableError' : 'MediaError';
    mediaDebug('prévia', 'Object URL', this.source?.file, new DOMException('Falha na prévia.', name));
  }

  protected cancelAuxiliary() { this.auxiliaries?.abort(); }

  protected get isConverting() { return this.job !== undefined; }

  protected async prepareMediaAuxiliary(file: File, info: SourceInfo, signal: AbortSignal) {
    const { prepareWebAuxiliary } = await import('./auxiliary.ts');
    signal.throwIfAborted();
    return await prepareWebAuxiliary(file, info, signal);
  }

  async prepareAuxiliary(sourceId: string) {
    const source = this.source;
    if (!source || source.info.sourceId !== sourceId) throw new Error('A origem mudou.');
    this.auxiliaries?.abort();
    const controller = new AbortController();
    this.auxiliaries = controller;
    return await this.prepareMediaAuxiliary(source.file, source.info, controller.signal);
  }

  async saveProject(document: ProjectDocument) {
    const source = this.source;
    if (!source) throw new Error('Abra um vídeo para salvar.');
    const id = await mediaStep('salvar projeto', 'IndexedDB/OPFS', source.file,
      () => this.projects.save(document, source.file, source.projectId));
    source.projectId = id;
    return { path: id };
  }

  async openProject(id?: string) {
    if (!id) return undefined;
    const { document, file } = await mediaStep('abrir projeto', 'IndexedDB/OPFS', undefined, () => this.projects.open(id));
    return { document, source: await this.openFile(file, id), sourceMissing: false, projectPath: id };
  }

  async removeProject(id: string) {
    await this.projects.remove(id);
    if (this.source?.projectId !== id) return false;
    this.auxiliaries?.abort();
    URL.revokeObjectURL(this.source.info.mediaUrl);
    this.source = undefined;
    this.clearDownloads();
    return true;
  }

  onExportProgress(listener: (event: ExportProgress) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async startExport(request: ExportRequest) {
    if (this.job) throw new Error('Já existe uma conversão em andamento.');
    const source = this.source;
    if (!source || source.info.sourceId !== request.sourceId || !request.web) throw new Error('Origem ou perfil indisponível.');
    if (request.simple) {
      if (typeof request.simple.includeAudio !== 'boolean' || request.cuts.length !== 1 || request.official) {
        throw new Error('Selecione um único trecho para criar a figurinha.');
      }
      const cut = request.cuts[0]!;
      request = { ...request, web: simpleWebSettings(cut.end - cut.start) };
    }
    if (request.simple?.includeAudio !== false && !source.info.hasAudio) {
      throw new Error('A exportação de figurinhas com som precisa de uma faixa de áudio.');
    }
    if (!request.cuts.length || request.cuts.length > 1000) throw new Error('Quantidade de cortes inválida.');
    const settings = request.web!;
    if (settings.profile === 'official' && !request.simple) {
      assertOfficialOptions(request.official, request.cuts.length, this.officialDraft);
      if (!globalThis.crypto?.subtle) throw new Error('O ZIP oficial exige localhost ou HTTPS para calcular a versão do pacote.');
      if (request.official.animated !== settings.animated) throw new Error('Tipo visual do pacote oficial inconsistente.');
    }
    let budget = 0;
    for (const cut of request.cuts) {
      assertCut(cut);
      if (!validInterval(cut.start, cut.end, source.info.duration)) throw new Error('Corte fora do vídeo.');
      const plan = encodingPlan(settings, cut.end - cut.start);
      budget += plan.webpBytes + (request.simple?.includeAudio === false ? 0 : plan.oggBytes);
    }
    if (budget > 128 * 1024 ** 2) throw new Error('O orçamento combinado deste lote é maior que 128 MiB. Exporte em lotes menores.');
    const id = createId();
    const controller = new AbortController();
    this.job = { id, controller };
    this.clearDownloads();
    void this.convert(id, source.file, request, controller.signal);
    return { jobId: id };
  }

  async cancelExport(jobId: string) {
    if (this.job?.id === jobId) this.job.controller.abort();
  }

  protected async convertMedia(file: File, request: ExportRequest, signal: AbortSignal,
    emit: (detail: string, percent?: number) => void, onCut: (index: number) => void, metrics: WebPerformance) {
    metrics.engine = 'wasm';
    emit('Carregando FFmpeg WASM…');
    const { convertWithWasm } = await import('./wasm.ts');
    return await mediaStep('conversão', 'Worker WASM', file, () => convertWithWasm(file, request, signal, emit, onCut, metrics));
  }

  private async convert(id: string, file: File, request: ExportRequest, signal: AbortSignal) {
    const start = performance.now();
    const info = this.source?.info;
    const metrics: WebPerformance = { profile: request.web!.profile, sourceBytes: file.size, cuts: [],
      source: info && { duration: info.duration, width: info.width, height: info.height, videoCodec: info.videoCodec, audioCodec: info.audioCodec } };
    let global = 0;
    const heap = () => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    let index = 0;
    const emit = (detail: string, stagePercent?: number, state: ExportProgress['state'] = 'running', webResult?: WebExportResult) => {
      const cut = request.cuts[index]!;
      global = state === 'done' ? 100 : Math.max(global, Math.min(99, Math.floor((metrics.completedCuts ?? 0) / request.cuts.length * 100)));
      for (const listener of this.listeners) listener({
        jobId: id, cutId: cut.id, cutName: cut.name, index, total: request.cuts.length, detail, percent: global, completedCuts: metrics.completedCuts, state, webResult,
        stagePercent, elapsedMs: elapsedMs(start), engine: metrics.engine, reused: metrics.reused, fallbackReason: metrics.fallbackReason, performance: state !== 'running' ? metrics : undefined,
      });
    };
    try {
      const encoded = await this.convertMedia(file, request, signal, emit, (current) => { index = current; }, metrics);
      signal.throwIfAborted();
      const resultStart = performance.now();
      const profile = request.web!.profile;
      const urls = new WeakMap<Uint8Array, string>();
      const downloads = encoded.zip ? [this.createDownload(encoded.zip, urls)] : [];
      const previews = encoded.previews.map(({ image, audio, ...metrics }) => {
        const visual = this.createDownload(image, urls);
        const sound = audio && this.createDownload(audio, urls);
        if (profile !== 'official' || request.simple) downloads.push(visual, ...(sound ? [sound] : []));
        return { ...metrics, imageUrl: visual.url, audioUrl: sound?.url };
      });
      metrics.resultMs = elapsedMs(resultStart);
      metrics.totalMs = elapsedMs(start);
      metrics.heapJsBytes = heap();
      emit('Conversão concluída', undefined, 'done', { profile, simple: Boolean(request.simple), downloads, previews, performance: metrics });
    } catch (error) {
      metrics.totalMs = elapsedMs(start);
      metrics.heapJsBytes = heap();
      this.clearDownloads();
      emit(signal.aborted ? 'Conversão cancelada.' : error instanceof Error ? error.message : String(error), undefined, signal.aborted ? 'cancelled' : 'error');
    } finally {
      if (this.job?.id === id) this.job = undefined;
    }
  }

  private createDownload({ name, bytes, type }: WebFile, urls: WeakMap<Uint8Array, string>) {
    let url = urls.get(bytes);
    if (!url) {
      const buffer = bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Uint8Array.from(bytes);
      url = URL.createObjectURL(new Blob([buffer], { type: MIME[type] }));
      urls.set(bytes, url);
    }
    const file = { name, type, url };
    this.downloads.push(file);
    return file;
  }

  private clearDownloads() {
    for (const url of new Set(this.downloads.map((file) => file.url))) URL.revokeObjectURL(url);
    this.downloads = [];
  }

  dispose() {
    this.auxiliaries?.abort();
    this.job?.controller.abort();
    if (this.source) URL.revokeObjectURL(this.source.info.mediaUrl);
    this.source = undefined;
    this.clearDownloads();
  }
}
