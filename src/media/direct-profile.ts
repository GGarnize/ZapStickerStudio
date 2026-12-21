import { CONSERVATIVE_DURATION, DURATION_EPSILON, MAX_WEBP_BYTES } from './export-policy.ts';

export const DEFAULT_DIRECT_PROFILE = 'conservative';
export const DEFAULT_STATIC_SECONDS = 30;
export const MAX_STATIC_SECONDS = 60;
export const MAX_DIRECT_AUDIO_BYTES = 2 * 1024 ** 2;

export const CUSTOM_FPS = [5, 10, 15, 20, 30] as const;
export const CUSTOM_RESOLUTIONS = [128, 192, 256, 320, 384, 448, 512] as const;
export const MAX_CUSTOM_ANIMATION_SECONDS = 60;
export const MAX_CUSTOM_AUDIO_SECONDS = 240;
export const MAX_CUSTOM_WEBP_KB = 2000;
export const MAX_CUSTOM_OGG_KB = MAX_DIRECT_AUDIO_BYTES / 1000;
export const CUSTOM_OPUS_BITRATES = [16, 24, 32, 48, 64, 80, 96] as const;

export type CustomDirectOptions = {
  type: 'animated' | 'static';
  animationSeconds: number;
  audioSeconds: number;
  webpKB: number;
  oggKB: number;
  bitrateKbps: typeof CUSTOM_OPUS_BITRATES[number];
  fps: typeof CUSTOM_FPS[number];
  quality: number;
  resolution: typeof CUSTOM_RESOLUTIONS[number];
  adaptive: boolean;
};
export const DEFAULT_CUSTOM_DIRECT_OPTIONS: CustomDirectOptions = {
  type: 'animated', animationSeconds: 20, audioSeconds: 20, webpKB: 1000, oggKB: 1000, bitrateKbps: 64,
  fps: 15, quality: 75, resolution: 512, adaptive: true,
};
export type DirectProfileId = 'conservative' | 'experimental-10s' | 'experimental-20s' | 'static-audio' | 'custom';
export type WebpAttempt = { fps: number; quality: number; resolution: number; bytes: number; outcome: 'ready' | 'budget' | 'animation' };

// Keep this module usable by the editor. Runtime configuration is supplied by the main process.
const names: Record<DirectProfileId, string> = {
  conservative: 'Conservador',
  'experimental-10s': 'Experimental 10 s / 1 MB',
  'experimental-20s': 'Experimental 20 s / 2 MB',
  'static-audio': 'Estática + áudio longo',
  custom: 'Personalizado (experimental)',
};

export class DirectPreparationError extends Error {}

export function assertDirectProfileId(value: unknown): asserts value is DirectProfileId {
  if (typeof value !== 'string' || !Object.hasOwn(names, value)) throw new Error('Perfil de envio inválido.');
}

export function staticAudioLimit(setting?: string): number {
  const seconds = Number(setting);
  return Number.isInteger(seconds) && seconds >= 16 && seconds <= MAX_STATIC_SECONDS ? seconds : DEFAULT_STATIC_SECONDS;
}

export function assertCustomDirectOptions(value: unknown): asserts value is CustomDirectOptions {
  const keys = Object.keys(DEFAULT_CUSTOM_DIRECT_OPTIONS);
  const options = value as CustomDirectOptions;
  const inRange = (number: number, min: number, max: number) => Number.isFinite(number) && number >= min && number <= max;
  const validBudget = (kb: number, max: number) =>
    inRange(kb, 1, max) && Math.abs(kb * 1000 - Math.round(kb * 1000)) < DURATION_EPSILON;
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).length !== keys.length ||
      !keys.every((key) => Object.hasOwn(options, key)) || !['animated', 'static'].includes(options.type) ||
      !inRange(options.animationSeconds, 0.2, MAX_CUSTOM_ANIMATION_SECONDS) || !inRange(options.audioSeconds, 0.2, MAX_CUSTOM_AUDIO_SECONDS) ||
      !validBudget(options.webpKB, MAX_CUSTOM_WEBP_KB) || !validBudget(options.oggKB, MAX_CUSTOM_OGG_KB) ||
      !CUSTOM_OPUS_BITRATES.includes(options.bitrateKbps) || !CUSTOM_FPS.includes(options.fps) || !CUSTOM_RESOLUTIONS.includes(options.resolution) ||
      !Number.isInteger(options.quality) || !inRange(options.quality, 0, 100) || typeof options.adaptive !== 'boolean') {
    throw new DirectPreparationError('Configuração inválida. Use 0,2–60 s de animação, 0,2–240 s de áudio, WebP de 1–2.000 KB e Ogg de 1–2.097,152 KB. Os orçamentos aceitam até três casas decimais. Selecione FPS, bitrate e resolução na lista e use qualidade inteira de 0 a 100.');
  }
}

export function directProfile(id: DirectProfileId = DEFAULT_DIRECT_PROFILE, staticSeconds = DEFAULT_STATIC_SECONDS,
  custom: CustomDirectOptions = DEFAULT_CUSTOM_DIRECT_OPTIONS) {
  assertDirectProfileId(id);
  if (id === 'custom') {
    assertCustomDirectOptions(custom);
    const isStatic = custom.type === 'static';
    return { id, name: names[id], experimental: true, static: isStatic,
      seconds: isStatic ? custom.audioSeconds : Math.min(custom.animationSeconds, custom.audioSeconds),
      webpBytes: Math.round(custom.webpKB * 1000), oggBytes: Math.round(custom.oggKB * 1000), custom };
  }
  return {
    id,
    name: names[id],
    experimental: id !== 'conservative',
    static: id === 'static-audio',
    oggBytes: MAX_DIRECT_AUDIO_BYTES,
    seconds: { conservative: CONSERVATIVE_DURATION, 'experimental-10s': 10, 'experimental-20s': 20, 'static-audio': staticSeconds }[id],
    webpBytes: { conservative: MAX_WEBP_BYTES, 'experimental-10s': 1_000_000, 'experimental-20s': 2_000_000, 'static-audio': MAX_WEBP_BYTES }[id],
  };
}

export function assertDirectDuration(duration: number, profile: ReturnType<typeof directProfile>) {
  if (!Number.isFinite(duration) || duration <= 0) throw new DirectPreparationError('Duração de corte inválida.');
  if (profile.custom) {
    const exceeded = [
      ...(!profile.static && duration > profile.custom.animationSeconds + DURATION_EPSILON ? [`animação (${profile.custom.animationSeconds} s)`] : []),
      ...(duration > profile.custom.audioSeconds + DURATION_EPSILON ? [`áudio (${profile.custom.audioSeconds} s)`] : []),
    ];
    if (exceeded.length) {
      throw new DirectPreparationError(`O corte de ${duration.toFixed(3)} s excede o limite de ${exceeded.join(' e ')}. Ajuste o corte ou os limites do perfil.`);
    }
  }
  if (duration > profile.seconds + DURATION_EPSILON) {
    throw new DirectPreparationError(`O corte excede o limite de ${profile.seconds} s do perfil ${profile.name}. Escolha outro perfil ou ajuste o corte.`);
  }
}
