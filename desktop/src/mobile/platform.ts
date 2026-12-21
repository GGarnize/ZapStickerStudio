import { registerPlugin } from '@capacitor/core';
import { WebPlatform } from '../web/platform.ts';
import type { ExportRequest, SourceInfo } from '../shared/contracts.ts';
import { elapsedMs, type WebPerformance } from '../web/performance.ts';
import { canPrepareNativeWaveform, convertWithNative, getEnginePreference, nativeCapabilities,
  NATIVE_WAVEFORM_MAX_SECONDS, prepareNativeWaveform } from './conversion.ts';
import { MAX_OFFICIAL_ZIP_BYTES } from './official-zip.ts';

import { destinationFits, readPackZip, type ImportPack } from './pack-zip.ts';

export class MobileEditorPlatform extends WebPlatform {
  protected override readonly officialDraft = true;
  private waveformTask?: Promise<number[]>;

  protected override async prepareMediaAuxiliary(file: File, info: SourceInfo, signal: AbortSignal) {
    const { canUseWebWaveform, prepareWebAuxiliary } = await import('../web/auxiliary.ts');
    signal.throwIfAborted();
    if (this.isConverting || canUseWebWaveform(file, info) || !info.hasAudio
      || info.duration > NATIVE_WAVEFORM_MAX_SECONDS || !canPrepareNativeWaveform(file)) {
      return await prepareWebAuxiliary(file, info, signal);
    }
    const previous = this.waveformTask;
    const pending = (async () => {
      await previous?.catch(() => {});
      signal.throwIfAborted();
      return await prepareNativeWaveform(file, signal);
    })();
    this.waveformTask = pending;
    try { return await prepareWebAuxiliary(file, info, signal, () => pending); }
    finally { if (this.waveformTask === pending) this.waveformTask = undefined; }
  }

  protected override async convertMedia(file: File, request: ExportRequest, signal: AbortSignal,
    emit: (detail: string, percent?: number) => void, onCut: (index: number) => void, metrics: WebPerformance) {
    const pending = this.waveformTask;
    if (pending) {
      this.cancelAuxiliary();
      await pending.catch(() => {});
      signal.throwIfAborted();
    }
    const preference = getEnginePreference();
    if (preference !== 'wasm') {
      emit('Verificando FFmpeg nativo…');
      const start = performance.now();
      const caps = await nativeCapabilities();
      signal.throwIfAborted();
      if (caps.available) {
        metrics.engine = 'native';
        metrics.engineVersion = caps.version;
        metrics.engineMs = elapsedMs(start);
        return await convertWithNative(file, request, signal, emit, onCut, metrics);
      }
      if (preference === 'native') throw new Error(caps.reason ?? 'Motor nativo indisponível.');
      metrics.fallbackReason = caps.reason ?? 'Motor nativo indisponível.';
      emit('Motor nativo indisponível. Iniciando WASM.');
    }
    return await super.convertMedia(file, request, signal, emit, onCut, metrics);
  }
}

export type MobileSticker = { image_file: string; sound_file?: string; emojis: string[]; issues?: string[]; name?: string };
export type MobilePack = {
  identifier: string;
  name: string;
  publisher: string;
  animated_sticker_pack: boolean;
  stickers: MobileSticker[];
  tray_image_file?: string;
  officialReady?: boolean;
};

interface MobilePacks {
  list(): Promise<{ packs: MobilePack[] }>;
  begin(input: { id?: string; name: string; publisher: string; animated: boolean; tray?: string }): Promise<{ id: string }>;
  append(input: { id: string; image: string; sound?: string; emojis: string[]; issues?: string[]; name?: string }): Promise<void>;
  finish(input: { id: string }): Promise<void>;
  abort(input: { id: string }): Promise<void>;
  edit(input: { id: string; action: 'rename' | 'remove' | 'delete'; name?: string; index?: number }): Promise<void>;
  thumbnail(input: { id: string; file: string }): Promise<{ data: string }>;
  preview(input: { id: string; file: string }): Promise<{ data: string }>;
  stageExport(input: { data: string; first: boolean }): Promise<void>;
  discardExport(): Promise<void>;
  exportZip(input: { name: string }): Promise<{ saved: boolean; persistenceMs?: number }>;
  exportWebp(input: { name: string }): Promise<{ saved: boolean; persistenceMs?: number }>;
  enable(input: { id: string }): Promise<{ accepted: boolean }>;
}

export const packs = registerPlugin<MobilePacks>('MobilePacks');

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export async function createPack(name: string, animated: boolean) {
  const { id } = await packs.begin({ name, animated, publisher: 'ZapSticker Studio' });
  try { await packs.finish({ id }); }
  catch (error) { await packs.abort({ id }); throw error; }
  return id;
}

export async function prepareZip(file: Blob) {
  if (file.size > MAX_OFFICIAL_ZIP_BYTES) throw new Error('O ZIP excede 24 MiB. Exporte um lote menor.');
  return readPackZip(new Uint8Array(await file.arrayBuffer()));
}

export async function saveLocalPack({ name, publisher, animated, tray, media, profile }: ImportPack, destination?: MobilePack) {
  if (destination && !destinationFits({ name, publisher, animated, tray, media, profile }, destination)) {
    throw new Error('Escolha um pacote do mesmo tipo com espaço e compatibilidade para todas as figurinhas.');
  }
  const start = performance.now();
  const { id } = await packs.begin({ id: destination?.identifier, name, publisher, animated, tray: tray && base64(tray) });
  try {
    for (const { image, sound, emojis, issues, name: stickerName } of media) {
      await packs.append({ id, image: base64(image), sound: sound && base64(sound), emojis, issues, name: stickerName });
    }
    await packs.finish({ id });
  } catch (error) {
    await packs.abort({ id }).catch(() => {});
    throw error;
  }
  return { id, persistenceMs: Math.round(performance.now() - start) };
}

export async function exportMobileZip(url: string, name: string) {
  return await exportMobileFile(url, name, 'exportZip');
}

export async function exportMobileWebp(url: string, name: string) {
  return await exportMobileFile(url, name, 'exportWebp');
}

async function exportMobileFile(url: string, name: string, method: 'exportZip' | 'exportWebp') {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Resultado da conversão indisponível.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('A leitura do arquivo não está disponível.');
  let first = true;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      for (let offset = 0; offset < value.length; offset += 192 * 1024) {
        await packs.stageExport({ data: base64(value.subarray(offset, offset + 192 * 1024)), first });
        first = false;
      }
    }
    return await packs[method]({ name });
  } finally {
    await reader.cancel().catch(() => {});
    await packs.discardExport().catch(() => {});
  }
}
