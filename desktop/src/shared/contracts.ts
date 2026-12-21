import type { WebPerformance } from '../web/performance.ts';
import type { ExportProfile, PortableOptions } from '../../../src/media/export-policy.ts';
import type { OfficialPackOptions } from '../../../src/media/official-whatsapp.ts';
import type { PortableSummary } from '../../../web-companion/package.mjs';
import type { WhatsAppCommand, WhatsAppHistory, WhatsAppView } from '../../../src/wa/contracts.ts';
import type { WebExportSettings, WebProfileId, WebProjectSettings } from './web-profiles.ts';

export const IPC = {
  pickVideo: 'zss:pick-video', pickOutput: 'zss:pick-output', analyze: 'zss:analyze',
  preparePlayback: 'zss:prepare-playback', prepareAuxiliary: 'zss:prepare-auxiliary', saveProject: 'zss:save-project', openProject: 'zss:open-project',
  relocateSource: 'zss:relocate-source', exportStart: 'zss:export-start', exportCancel: 'zss:export-cancel',
  showOutput: 'zss:show-output', status: 'zss:status', exportProgress: 'zss:export-progress', exportDone: 'zss:export-done',
  restoreOutput: 'zss:restore-output', whatsapp: 'zss:whatsapp', whatsappStatus: 'zss:whatsapp-status'
} as const;

export type Framing = { mode: 'fit' | 'fill'; cropX: number; cropY: number };
export type Cut = { id: string; name: string; start: number; end: number; framing: Framing };
export type Preferences = { volume: number; rate: 0.5 | 1 | 1.5 | 2; loop: boolean; muted: boolean; zoom: number };
export type ProjectDocument = { schemaVersion: 1; sourcePath: string; outputPath?: string; selectedCutId?: string; cuts: Cut[]; preferences: Preferences; web?: WebProjectSettings };
export type SourceInfo = { sourceId: string; displayName: string; sourcePath: string; mediaUrl: string; duration: number; width: number; height: number; hasAudio: boolean; videoCodec: string; audioCodec?: string; container: string; frameTimes: number[]; frameDurations: number[]; isVariableFrameRate: boolean; chromiumCompatible: boolean };
export type PreparationWarning = { scope: 'proxy' | 'waveform' | 'frames' | 'thumbnails'; message: string; detail?: string };
export type PlaybackAssets = { mediaUrl: string; proxied: boolean; warnings: PreparationWarning[] };
export type AuxiliaryAssets = { waveform: number[]; thumbnails: Array<{ time: number; url: string }>; frameTimes: number[]; frameDurations: number[]; isVariableFrameRate: boolean; warnings: PreparationWarning[] };
export type ExportRequest = { sourceId: string; outputId: string; cuts: Cut[]; profile?: ExportProfile | 'official'; portable?: PortableOptions; official?: OfficialPackOptions; web?: WebExportSettings; simple?: { includeAudio: boolean } };
export type ExportDownload = { name: string; url: string; type: 'zip' | 'webp' | 'opus' };
export type WebPreviewMetrics = { name: string; animationMs: number; audioMs: number; webpBytes: number; opusBytes: number; frames: number; fps?: number; quality: number; internalResolution: number; width: number; height: number; compressionLevel: number; attempts: number; totalMs: number; requestedMs: number; officialIssues: string[]; reusedFrom?: number };
export type WebExportResult = { profile: WebProfileId; simple?: boolean; performance?: WebPerformance; downloads: ExportDownload[]; previews: Array<WebPreviewMetrics & { imageUrl: string; audioUrl?: string }> };
export type ExportProgress = { jobId: string; cutId: string; cutName: string; index: number; total: number; percent: number; completedCuts?: number; elapsedMs?: number; stagePercent?: number; engine?: 'native' | 'wasm'; reused?: number; fallbackReason?: string; performance?: WebPerformance; detail: string; state: 'running' | 'done' | 'partial' | 'error' | 'cancelled'; outputPath?: string; error?: string; portableSummary?: PortableSummary; webResult?: WebExportResult };
export type AppStatus = { whatsapp: WhatsAppView; versions: { editor: string; electron: string }; packageLimit: number };
export type OpenProjectResult = { document: ProjectDocument; source?: SourceInfo; sourceMissing: boolean; projectPath: string; outputId?: string };

export interface DesktopApi {
  pickVideo(): Promise<SourceInfo | undefined>;
  pickOutputFolder(): Promise<{ id: string; displayPath: string } | undefined>;
  restoreOutputFolder(): Promise<{ id: string; displayPath: string } | undefined>;
  preparePlayback(sourceId: string): Promise<PlaybackAssets>;
  prepareAuxiliary(sourceId: string): Promise<AuxiliaryAssets>;
  saveProject(document: ProjectDocument): Promise<{ path: string } | undefined>;
  openProject(): Promise<OpenProjectResult | undefined>;
  relocateSource(projectPath: string): Promise<SourceInfo | undefined>;
  startExport(request: ExportRequest): Promise<{ jobId: string }>;
  cancelExport(jobId: string): Promise<void>;
  showOutput(outputId: string): Promise<void>;
  status(): Promise<AppStatus>;
  onExportProgress(callback: (event: ExportProgress) => void): () => void;
  whatsapp(command: WhatsAppCommand): Promise<WhatsAppView | WhatsAppHistory[]>;
  onWhatsAppStatus(callback: (status: WhatsAppView) => void): () => void;
}

