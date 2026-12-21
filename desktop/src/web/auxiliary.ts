import type { AuxiliaryAssets, SourceInfo } from '../shared/contracts.ts';

const WAVEFORM_BYTES = 24 * 1024 ** 2;
const WAVEFORM_SECONDS = 120;

export function canUseWebWaveform(file: File, info: SourceInfo) {
  return info.hasAudio && file.size <= WAVEFORM_BYTES && info.duration <= WAVEFORM_SECONDS;
}

export function waveformPeaks(channels: readonly Float32Array[], count = 512) {
  const length = channels[0]?.length ?? 0;
  if (!length) return [];
  const buckets = Math.min(count, length);
  return Array.from({ length: buckets }, (_, index) => {
    const start = Math.floor(index * length / buckets);
    const end = Math.floor((index + 1) * length / buckets);
    const stride = Math.max(1, Math.floor((end - start) / 96));
    let peak = 0;
    for (const channel of channels) {
      for (let offset = start; offset < end; offset += stride) peak = Math.max(peak, Math.abs(channel[offset]!));
    }
    return Math.min(1, peak);
  });
}

async function waveform(file: File, signal: AbortSignal) {
  if (typeof OfflineAudioContext !== 'function') throw new Error('Web Audio indisponível.');
  const context = new OfflineAudioContext(1, 1, 16000);
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  const pcm = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  return waveformPeaks(Array.from({ length: Math.min(2, pcm.numberOfChannels) }, (_, index) => pcm.getChannelData(index)));
}

function mediaEvent(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', signal: AbortSignal, trigger: () => void) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(fail, 7000);
    function finish(error?: unknown) {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', fail);
      signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve();
    }
    function ready() { finish(); }
    function fail() { finish(new Error('O navegador não disponibilizou o quadro.')); }
    function abort() { finish(signal.reason ?? new DOMException('Cancelado', 'AbortError')); }
    video.addEventListener(event, ready, { once: true });
    video.addEventListener('error', fail, { once: true });
    signal.addEventListener('abort', abort, { once: true });
    try { trigger(); } catch (error) { finish(error); }
  });
}

async function thumbnails(info: SourceInfo, signal: AbortSignal) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const canvas = document.createElement('canvas');
  const size = Math.min(1, 128 / Math.max(info.width, info.height));
  canvas.width = Math.max(1, Math.round(info.width * size));
  canvas.height = Math.max(1, Math.round(info.height * size));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas indisponível.');
  const frames: AuxiliaryAssets['thumbnails'] = [];
  try {
    await mediaEvent(video, 'loadeddata', signal, () => { video.src = info.mediaUrl; });
    for (let index = 0; index < 6; index++) {
      const time = info.duration * (index + 0.5) / 6;
      try { await mediaEvent(video, 'seeked', signal, () => { video.currentTime = time; }); }
      catch (error) { if (frames.length && !signal.aborted) return frames; throw error; }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ time, url: canvas.toDataURL('image/jpeg', 0.65) });
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export async function prepareWebAuxiliary(file: File, info: SourceInfo, signal: AbortSignal, nativeWaveform?: () => Promise<number[]>): Promise<AuxiliaryAssets> {
  const warnings: AuxiliaryAssets['warnings'] = [];
  const canDecode = canUseWebWaveform(file, info);
  if (info.hasAudio && !canDecode && !nativeWaveform) {
    warnings.push({ scope: 'waveform', message: 'Na Web, a forma de onda é gerada para vídeos de até 24 MiB e 120 s.' });
  }
  const [images, audio] = await Promise.allSettled([
    thumbnails(info, signal),
    nativeWaveform ? nativeWaveform() : canDecode ? waveform(file, signal) : Promise.resolve([]),
  ]);
  signal.throwIfAborted();
  if (images.status === 'rejected') warnings.push({ scope: 'thumbnails', message: 'O navegador não conseguiu gerar miniaturas para este vídeo.' });
  if (audio.status === 'rejected') warnings.push({ scope: 'waveform', message: nativeWaveform ? 'A forma de onda nativa ficou indisponível para este vídeo.' : 'O navegador não conseguiu gerar a forma de onda para este áudio.' });
  return {
    thumbnails: images.status === 'fulfilled' ? images.value : [], waveform: audio.status === 'fulfilled' ? audio.value : [],
    frameTimes: [], frameDurations: [], isVariableFrameRate: false, warnings,
  };
}
