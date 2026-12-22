import { DEFAULT_PACKAGE_LIMIT, MAX_WEBP_BYTES } from '../../../src/media/export-policy.ts';
import { OFFICIAL } from '../../../src/media/official-whatsapp.ts';
import { DEFAULT_WEB_EXPORT, type WebExportSettings } from './web-profiles.ts';
import type { Cut } from './contracts.ts';
import { cutFromRange } from './project.ts';
import type { ProcessingMode } from '../web/visual-budget.ts';

export const SIMPLE_MAX_SECONDS = DEFAULT_PACKAGE_LIMIT;
export const SIMPLE_MIN_SECONDS = 0.2;
export const SIMPLE_DURATIONS = [5, 10, 15, 30] as const;
export type SimpleDurationPreset = 'custom' | typeof SIMPLE_DURATIONS[number];
export const SIMPLE_PROCESSING_MODE: ProcessingMode = 'fast';

export const SIMPLE_AUDIO_BITRATES = [32, 24, 16] as const;

export function simpleWebSettings(seconds: number): WebExportSettings {
  return {
    profile: seconds * 1000 <= OFFICIAL.durationMs + 1e-6 ? 'official' : 'experimental', animated: true,
    custom: { ...DEFAULT_WEB_EXPORT.custom, animationSeconds: SIMPLE_MAX_SECONDS, audioSeconds: SIMPLE_MAX_SECONDS,
      webpKB: MAX_WEBP_BYTES / 1000, oggKB: 500, bitrateKbps: SIMPLE_AUDIO_BITRATES[0], fps: 20, quality: 72 },
  };
}

export function simpleCutFor(duration: number): Cut {
  return cutFromRange(0, Math.min(duration, 10), 'Minha figurinha');
}

export function changeSimpleRange(cut: Cut, sourceDuration: number, field: 'start' | 'duration', value: number): Cut {
  if (!Number.isFinite(value)) return cut;
  if (field === 'start') {
    const length = cut.end - cut.start;
    const start = Math.max(0, Math.min(value, sourceDuration - length));
    return { ...cut, start, end: Math.min(sourceDuration, start + length) };
  }
  const remaining = Math.min(SIMPLE_MAX_SECONDS, sourceDuration - cut.start);
  const length = Math.min(remaining, Math.max(SIMPLE_MIN_SECONDS, value));
  return { ...cut, end: Math.min(sourceDuration, cut.start + length) };
}
