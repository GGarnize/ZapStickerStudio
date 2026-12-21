import type { Cut } from '../../desktop/src/shared/contracts.ts';
import type { CustomDirectOptions, DirectProfileId, WebpAttempt } from '../media/direct-profile.ts';
import type { AudioProfile } from '../media/conversion-async.ts';
import type { Cause, Diagnostic } from './diagnostics.ts';
import type { LabOptions, LabSummary } from './lab-contracts.ts';
import type { WireVariantId } from '../protocol/sticker-audio-envelope.ts';

export type WhatsAppConnection = 'unavailable' | 'disconnected' | 'waiting-qr' | 'connecting' | 'connected' | 'sending' | 'error';
export type SendProgress = 'uploading' | 'relay' | 'relayed';
export type SendStage = 'preparing' | 'validating' | 'ready' | SendProgress | 'accepted' | 'rejected' | 'failed' | 'uncertain' | 'cancelled';
export type SendMetrics = { animated: boolean; animationDuration: number; audioDuration: number; webpBytes: number; audioBytes: number; avDelta: number; fps: number; quality: number };
export type SendSummary = SendMetrics & { id: string; name: string; duration: number; profileId: DirectProfileId; experimental: boolean; lab?: LabSummary;
  frames?: number; effectiveFps?: number; custom?: CustomDirectOptions; webpAttempts?: WebpAttempt[];
  audioSettings?: { profile: AudioProfile; bitrateKbps: CustomDirectOptions['bitrateKbps']; codec: string; sampleRateHz: number; variant: WireVariantId; wireSeconds: number; command?: string[] } };
export type SendStatus = { stage: SendStage; operationId: string; detail: string; name: string; duration: number; profileId: DirectProfileId; summary?: SendSummary; labOptions?: LabOptions };
export type WhatsAppStatus = {
  connection: WhatsAppConnection;
  detail: string;
  savedSession: boolean;
  canRecoverLock?: boolean;
  account?: string;
  qr?: string[];
  send?: SendStatus;
};
export type PrepareSticker = { sourceId: string; cut: Cut; profileId?: DirectProfileId; audioProfile?: AudioProfile; lab?: LabOptions; custom?: CustomDirectOptions };
export type WhatsAppCommand =
  | { action: 'status' | 'cancel' | 'history' | 'clear-history' }
  | { action: 'disconnect'; reason?: 'panel-close' | 'pairing-cancel' | 'user-disconnect' }
  | { action: 'connect'; consent: true }
  | { action: 'qr-render-failed'; revision: number }
  | { action: 'logout'; confirm: true }
  | { action: 'forget-session'; confirm: true }
  | { action: 'recover-lock'; confirm: true }
  | { action: 'prepare'; request: PrepareSticker }
  | { action: 'prepare-lab'; options: LabOptions }
  | { action: 'enable-lab'; enabled: boolean }
  | { action: 'export-lab'; id: string }
  | { action: 'send'; id: string; confirm: true; audioProfile?: AudioProfile; lab?: LabOptions };
export type WorkerCommand = Exclude<WhatsAppCommand, { action: 'prepare' | 'prepare-lab' | 'enable-lab' | 'export-lab' | 'qr-render-failed' }>
  | ({ action: 'prepare'; sourcePath: string } & Omit<PrepareSticker, 'sourceId'>)
  | { action: 'prepare-lab'; options: LabOptions; webpPath: string; oggPath: string; name: string }
  | { action: 'qr-render-failed' };
export type WorkerRequest = { id: number; command: WorkerCommand };
export type WorkerEvent =
  | { type: 'status'; value: WhatsAppStatus; cause?: Cause }
  | { type: 'reply'; id: number; error?: string };
export type WhatsAppHistory = { name: string; duration: number; date: string; result: string; profileId?: DirectProfileId; metrics?: SendMetrics };
export type WhatsAppView = WhatsAppStatus & {
  previewUrl?: string; staticMaxSeconds?: number; revision?: number; lastError?: Diagnostic; canRestartWorker?: boolean;
  labPreview?: { webp: string; ogg: string };
  labExportDirectory?: string;
  defaultVariant?: WireVariantId | null;
};

