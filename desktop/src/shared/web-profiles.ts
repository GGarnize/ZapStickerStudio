import { CONSERVATIVE_DURATION, DURATION_EPSILON, DEFAULT_PACKAGE_LIMIT, MAX_WEBP_BYTES } from '../../../src/media/export-policy.ts';
import { assertCustomDirectOptions, DEFAULT_CUSTOM_DIRECT_OPTIONS, MAX_CUSTOM_ANIMATION_SECONDS, MAX_DIRECT_AUDIO_BYTES } from '../../../src/media/direct-profile.ts';
import type { CustomDirectOptions } from '../../../src/media/direct-profile.ts';
import { OFFICIAL, OFFICIAL_VISUAL_ATTEMPTS, assertOfficialDuration } from '../../../src/media/official-whatsapp.ts';
import type { OfficialPackOptions } from '../../../src/media/official-whatsapp.ts';

export type WebProfileId = 'official' | 'universal' | 'extended' | 'experimental';
export type WebExportSettings = { profile: WebProfileId; animated: boolean; custom: CustomDirectOptions };
export type WebProjectSettings = { export: WebExportSettings; official: OfficialPackOptions };
export type EncodingPlan = {
  animated: boolean; videoSeconds: number; audioSeconds: number; webpBytes: number; oggBytes: number;
  bitrate: number; fps: number; quality: number; resolution: number; adaptive: boolean;
};
export const WEB_PROFILE_LABELS: Record<WebProfileId, string> = {
  official: 'Oficial', universal: 'Universal', extended: 'Estendido recomendado', experimental: 'Experimental',
};
export const DEFAULT_WEB_EXPORT: WebExportSettings = {
  profile: 'universal', animated: true, custom: { ...DEFAULT_CUSTOM_DIRECT_OPTIONS },
};

export function encodingPlan(settings: WebExportSettings, seconds: number): EncodingPlan {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Intervalo de corte inválido.');
  const { profile, custom } = settings;
  if (!Object.hasOwn(WEB_PROFILE_LABELS, profile) || typeof settings.animated !== 'boolean') throw new Error('Perfil inválido.');
  if (profile === 'experimental') {
    assertCustomDirectOptions(custom);
    const animated = custom.type === 'animated';
    if (animated && custom.audioSeconds > MAX_CUSTOM_ANIMATION_SECONDS) {
      throw new Error('Selecione Estática para gerar áudio com mais de 60 s.');
    }
    const notice = webDurationNotice(settings, seconds);
    if (notice) throw new Error(notice);
    return {
      animated, videoSeconds: animated ? seconds : 0,
      audioSeconds: seconds, webpBytes: Math.round(custom.webpKB * 1000),
      oggBytes: Math.round(custom.oggKB * 1000), bitrate: custom.bitrateKbps, fps: custom.fps,
      quality: custom.quality, resolution: custom.resolution, adaptive: custom.adaptive,
    };
  }
  const animated = settings.animated;
  const official = profile === 'official';
  const universal = profile === 'universal';
  const limit = official ? OFFICIAL.durationMs / 1000 : universal ? CONSERVATIVE_DURATION : DEFAULT_PACKAGE_LIMIT;
  if (official) assertOfficialDuration(seconds);
  else if (seconds > limit + DURATION_EPSILON) throw new Error(`O perfil ${WEB_PROFILE_LABELS[profile]} exige cortes de até ${limit} s.`);
  return {
    animated, videoSeconds: animated ? seconds : 0, audioSeconds: seconds, bitrate: OFFICIAL.bitrateKbps,
    webpBytes: official ? (animated ? OFFICIAL.animatedBytes : OFFICIAL.staticBytes) : universal ? MAX_WEBP_BYTES : 1_000_000,
    oggBytes: official ? OFFICIAL.audioBytes : MAX_DIRECT_AUDIO_BYTES,
    fps: official ? OFFICIAL_VISUAL_ATTEMPTS[animated ? 'animated' : 'static'][0][0] : 15, quality: 75, resolution: 512, adaptive: true,
  };
}

export function webDurationNotice(settings: WebExportSettings, seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (settings.profile === 'experimental') {
    const { custom } = settings;
    const limits: string[] = [];
    if (custom.type === 'animated' && seconds > custom.animationSeconds + DURATION_EPSILON) {
      limits.push('A animação está configurada para ' + custom.animationSeconds + ' s');
    }
    if (seconds > custom.audioSeconds + DURATION_EPSILON) limits.push('O áudio está configurado para ' + custom.audioSeconds + ' s');
    return limits.length ? `Corte solicitado de ${Number(seconds.toFixed(3)).toLocaleString('pt-BR')} s. ` + limits.join(' · ') + '. Ajuste as durações em Configurações experimentais para usar o corte completo.' : '';
  }
  try { encodingPlan(settings, seconds); return ''; }
  catch (error) { return error instanceof Error ? error.message : 'Duração incompatível com o perfil.'; }
}
