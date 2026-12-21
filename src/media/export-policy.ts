import { MAX_SECONDS } from '../../web-companion/media.mjs';
import { ENTRY_LIMITS } from '../../web-companion/zip.mjs';

export const CONSERVATIVE_DURATION = 5;
export const MAX_WEBP_BYTES = 500_000;
export const DEFAULT_PACKAGE_LIMIT = 30;
export const DURATION_EPSILON = 0.000001;
export const MEDIA_DURATION_TOLERANCE = 0.25;

export type ExportProfile = 'mp4' | 'package' | 'experimental-package' | 'zss';
export type ConversionProfile = ExportProfile | 'send';
export type PortableOptions = { budget: number | null; fps: number; quality: number; includeMp4: boolean };
export const DEFAULT_PORTABLE_OPTIONS: PortableOptions = { budget: 1000000, fps: 15, quality: 75, includeMp4: false };

export function assertPortableOptions(options: PortableOptions | undefined): asserts options is PortableOptions {
  if (!options || !(options.budget === null || (Number.isInteger(options.budget) && options.budget > 0 && options.budget <= ENTRY_LIMITS['figurinha.webp']))
    || !Number.isInteger(options.fps) || options.fps < 6 || options.fps > 30
    || !Number.isInteger(options.quality) || options.quality < 0 || options.quality > 100
    || typeof options.includeMp4 !== 'boolean') {
    throw new Error('Opções do .zss inválidas. Use 6–30 FPS, qualidade 0–100 e orçamento de 1 a 33.554.432 bytes ou sem orçamento.');
  }
}

export function validInterval(start: number, end: number, duration = Infinity): boolean {
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && end <= duration;
}

export function exceedsConservativeDuration(duration: number): boolean {
  return duration > CONSERVATIVE_DURATION + DURATION_EPSILON;
}

export function packageLimit(setting?: string): number {
  const limit = setting === undefined ? DEFAULT_PACKAGE_LIMIT : Number(setting);
  if (!Number.isFinite(limit) || limit < CONSERVATIVE_DURATION) throw new Error('ZAPSTICKER_PACKAGE_MAX_SECONDS inválido.');
  return limit;
}

export function assertExportDuration(duration: number, profile: ExportProfile, limit = DEFAULT_PACKAGE_LIMIT): void {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Duração de corte inválida.');
  switch (profile) {
    case 'mp4': return;
    case 'zss':
      if (duration > MAX_SECONDS + DURATION_EPSILON) throw new Error(`O .zss excede o teto operacional de ${MAX_SECONDS} s. Escolha MP4 ou ajuste o corte.`);
      return;
    case 'package':
      if (exceedsConservativeDuration(duration)) throw new Error('Pacotes acima de 5 segundos exigem confirmação experimental.');
      return;
    case 'experimental-package':
      if (duration > limit + DURATION_EPSILON) throw new Error(`O pacote excede o teto operacional de ${limit} s. Escolha MP4 ou ajuste o corte.`);
      return;
    default: throw new Error('Perfil de exportação inválido.');
  }
}

