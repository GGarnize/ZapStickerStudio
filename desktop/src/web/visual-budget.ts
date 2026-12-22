import { CUSTOM_RESOLUTIONS } from '../../../src/media/direct-profile.ts';
import type { EncodingPlan } from '../shared/web-profiles.ts';
import type { WebPerformance } from './performance.ts';

export type VisualOption = { fps: number; quality: number; resolution: number };
export type ProcessingMode = 'fast' | 'balanced' | 'quality';
type Observation = VisualOption & { bytes: number };
type Source = WebPerformance['nativeSource'];

export const VISUAL_TIME_MS = { fast: 15_000, balanced: 45_000, quality: 90_000 } as const;

type MeasuredAttempt = WebPerformance['cuts'][number]['attempts'][number];

export function predictedVisualMs(option: VisualOption, attempts: MeasuredAttempt[], source: Source) {
  const reference = attempts.findLast(item => item.bytes > 0 && item.fps === option.fps)
    ?? attempts.findLast(item => item.bytes > 0);
  if (!reference) return Infinity;
  const expensiveDecode = source?.videoCodec === 'hevc' || (source?.width ?? 0) * (source?.height ?? 0) >= 1920 * 1080;
  const fixedShare = expensiveDecode ? 0.65 : 0.4;
  const frameRatio = reference.fps ? option.fps / reference.fps : 1;
  // The internal resize still produces a 512 px canvas. Do not scale cost by internal area.
  return (reference.seekDecodeEncodeMs + reference.readMs + (reference.validationMs ?? 0))
    * (fixedShare + (1 - fixedShare) * frameRatio) * 1.15 + 100;
}

function visualScore(option: VisualOption, first: VisualOption, mode: ProcessingMode, animated: boolean, activity = 1) {
  const cadence = animated ? Math.log(option.fps / first.fps) : 0;
  const detail = Math.log(option.resolution / first.resolution);
  const fpsWeight = mode === 'quality' ? 0.38 : mode === 'fast' ? 0.46 : 0.55;
  // The fraction of distinct encoded sample frames gives a tentative cadence priority.
  return fpsWeight * (0.55 + 0.45 * activity) * cadence + (mode === 'quality' ? 0.46 : 0.36) * detail
    + 0.67 * Math.log((option.quality + 22) / (first.quality + 22));
}

export function sampleVisualStructure(webp: Uint8Array) {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  let firstFrameBytes = 0;
  let frames = 0;
  let overhead = 12;
  for (let offset = 12; offset + 8 <= webp.length;) {
    const length = view.getUint32(offset + 4, true);
    const chunkBytes = 8 + length + (length % 2);
    if (offset + chunkBytes > webp.length) return undefined;
    if (view.getUint32(offset) === 0x414e4d46 && length >= 16) { // ANMF
      if (!frames) firstFrameBytes = chunkBytes;
      frames++;
    } else if (!frames) overhead += chunkBytes;
    offset += chunkBytes;
  }
  return frames >= 2 ? { frames, startupBytes: overhead + firstFrameBytes } : undefined;
}

export function estimateWithStartup(samples: NonNullable<WebPerformance['cuts'][number]['samples']>, seconds: number) {
  const raw = estimateVisualBytes(samples, seconds);
  if (raw === undefined || samples.some(sample => sample.startupBytes === undefined)) return raw;
  const startup = Math.max(...samples.map(sample => sample.startupBytes!));
  const steady = estimateVisualBytes(samples.map(sample => ({
    duration: sample.duration, bytes: sample.bytes - sample.startupBytes!,
  })), seconds)!;
  // A long animation can introduce new full frames. Keep most of the raw estimate until a full measurement exists.
  return Math.max(Math.ceil(raw * 0.75), steady + startup);
}

export function visualSamples(plan: EncodingPlan, source: Source, minimumSeconds = 4) {
  if (!plan.animated || !plan.adaptive || plan.videoSeconds < minimumSeconds) return [];
  const expensiveDecode = source?.videoCodec === 'hevc' || (source?.width ?? 0) * (source?.height ?? 0) >= 1920 * 1080;
  const duration = Math.max(6 / plan.fps, expensiveDecode ? 0.8 : 1);
  if (duration * 3 > plan.videoSeconds) return [];
  return [0.18, 0.68].map(fraction => ({ offset: (plan.videoSeconds - duration) * fraction, duration }));
}

export function estimateVisualBytes(samples: { bytes: number; duration: number }[], seconds: number) {
  if (samples.length !== 2) return undefined;
  const [low, high] = samples.map(({ bytes, duration }) => bytes / duration).sort((a, b) => a - b) as [number, number];
  // Blend both windows, leaning toward the more expensive one when their rates diverge.
  return Math.ceil(seconds * (0.4 * low + 0.6 * high));
}

function estimatedRatio(option: VisualOption, reference: Observation, slope: number) {
  return Math.exp((option.quality - reference.quality) * slope)
    * (option.resolution / reference.resolution) ** 0.55
    * (option.fps / reference.fps || 1) ** 0.88;
}

export function chooseVisual(plan: EncodingPlan, first: VisualOption, attempts: Observation[],
  estimate: number | undefined, mode: ProcessingMode, official: boolean, finalAttempt: boolean,
  { adaptiveSearch = false, usedOptions = attempts }: { adaptiveSearch?: boolean; usedOptions?: VisualOption[] } = {}): VisualOption | undefined {
  const previous = attempts.at(-1);
  const reference = previous ?? (estimate !== undefined ? { ...first, bytes: estimate } : undefined);
  if (!reference || (!previous && reference.bytes <= plan.webpBytes)) return first;

  const sameGeometry = attempts.slice(0, -1).findLast(item => item.fps === reference.fps
    && item.resolution === reference.resolution && item.quality !== reference.quality);
  const observedSlope = sameGeometry
    ? Math.log(reference.bytes / sameGeometry.bytes) / (reference.quality - sameGeometry.quality) : 0.013;
  const slope = Math.max(0.006, Math.min(0.032, observedSlope));
  const minimumFps = official ? 5 : 3;
  const availableFps = plan.animated
    ? [...new Set([first.fps, 24, 20, 18, 15, 12, 10, 8, 6, 5, 4, 3])]
      .filter(fps => fps <= first.fps && fps >= minimumFps && plan.videoSeconds * fps >= 2)
    : [0];
  const resolutions = official ? [512] : CUSTOM_RESOLUTIONS.filter(size => size <= first.resolution);
  const used = (option: VisualOption) => usedOptions.some(item => sameVisual(item, option));

  // When a full encode overshoots, first correct quality at the measured
  // cadence and resolution. Coupling a quality increase with downscaling can
  // raise the actual size sharply for high-detail or high-motion clips.
  const overshoot = reference.bytes / plan.webpBytes;
  const geometryRetries = previous ? attempts.filter(item => item.fps === previous.fps
    && item.resolution === previous.resolution).length : 0;
  if (previous && overshoot > 1 && previous.quality > 0 && (!adaptiveSearch || geometryRetries === 1)) {
    const safety = finalAttempt ? 0.88 : 0.95;
    const quality = Math.max(0, Math.min(previous.quality - 1,
      Math.floor(previous.quality - Math.log(overshoot / safety) / slope)));
    const option = { fps: previous.fps, resolution: previous.resolution, quality };
    if (!used(option) && (!adaptiveSearch || (!finalAttempt && (quality >= 20 || official || !plan.animated)))) return option;
  }

  const margin = previous ? (overshoot > 1.25 ? 0.89 : 0.95) : 0.94;
  // Keep a safety reserve, but do not make the final step target only 76% of
  // the budget. Actual output is checked against the hard limit after encode.
  const target = plan.webpBytes * (finalAttempt ? 0.88 : margin);
  const candidates = availableFps.flatMap(fps => resolutions.map(resolution => {
    const baseline = { fps, resolution, quality: 0 };
    const maxQuality = Math.min(first.quality, Math.floor(Math.log(target / (reference.bytes * estimatedRatio(baseline, reference, slope))) / slope));
    return { ...baseline, quality: Math.max(0, maxQuality) };
  })).filter(option => !used(option) && (!adaptiveSearch || !previous || geometryRetries < 2
    || option.fps !== previous.fps || option.resolution !== previous.resolution));
  const predicted = (option: VisualOption) => reference.bytes * estimatedRatio(option, reference, slope);
  const fit = candidates.filter(option => predicted(option) <= target);
  const score = (option: VisualOption) => visualScore(option, first, mode, plan.animated);
  if (fit.length) return fit.sort((a, b) => score(b) - score(a))[0];
  const leastOversize = candidates.sort((a, b) => predicted(a) - predicted(b))[0];
  // A highly conservative estimate can place even the minimum candidate well
  // above the limit. Keep a small initial quality floor so the first measured
  // full encode can calibrate the prediction instead of starting at Q0.
  if (!previous && leastOversize?.quality === 0 && first.quality >= 20) {
    if (adaptiveSearch && plan.animated && !official && mode !== 'fast') {
      // An extrapolation with no feasible candidate cannot distinguish the floor from a modest full encode.
      return { fps: Math.min(6, first.fps), resolution: Math.min(192, first.resolution), quality: Math.min(45, first.quality) };
    }
    return { ...leastOversize, quality: Math.min(20, first.quality) };
  }
  return leastOversize;
}

function sameVisual(a: VisualOption, b: VisualOption) {
  return a.fps === b.fps && a.resolution === b.resolution && a.quality === b.quality;
}

export function compareVisual(a: VisualOption, b: VisualOption, first: VisualOption, mode: ProcessingMode,
  animated: boolean, activity: number) {
  return visualScore(a, first, mode, animated, activity) - visualScore(b, first, mode, animated, activity);
}

export function refineVisual(plan: EncodingPlan, first: VisualOption, best: Observation, attempts: MeasuredAttempt[],
  mode: ProcessingMode, activity: number, canAfford: (option: VisualOption) => boolean) {
  const measured = attempts.filter(item => item.outcome === 'ready' || item.outcome === 'budget');
  const target = plan.webpBytes * 0.93;
  const qualityLimit = (option: VisualOption) => measured.reduce((limit, item) =>
    item.outcome === 'budget' && item.fps === option.fps && item.resolution === option.resolution
      ? Math.min(limit, item.quality - 1) : limit, first.quality);
  const geometries = [{ fps: best.fps, resolution: best.resolution }];
  if (mode !== 'fast') {
    const fpsSteps = [...new Set([3, 4, 5, 6, 8, 10, 12, 15, 18, 20, 24, first.fps])]
      .filter(fps => fps <= first.fps && fps > best.fps).sort((a, b) => a - b);
    for (const fps of fpsSteps.slice(0, mode === 'quality' ? 3 : 2)) geometries.push({ fps, resolution: best.resolution });
    for (const resolution of CUSTOM_RESOLUTIONS.filter(size => size <= first.resolution && size > best.resolution).slice(0, 2)) {
      geometries.push({ fps: best.fps, resolution });
    }
  }
  const candidates = geometries.map(geometry => {
    const option = { ...geometry, quality: best.quality };
    const sameGeometry = measured.filter(item => item.fps === option.fps && item.resolution === option.resolution);
    const lower = sameGeometry.findLast(item => item.outcome === 'ready') ?? best;
    const upper = sameGeometry.filter(item => item.outcome === 'budget' && item.quality > lower.quality)
      .sort((a, b) => a.quality - b.quality)[0];
    const pairedSlope = (reference: Observation) => Math.log(reference.bytes
      / (lower.bytes * estimatedRatio({ ...reference, quality: lower.quality }, lower, 0))) / (reference.quality - lower.quality);
    // The local bracket captures the steep high-Q transition. Cross-geometry failures
    // only raise the default slope when they provide a meaningful quality interval.
    const fallbackSlope = measured.reduce((slope, item) => item.outcome === 'budget' && item.quality - lower.quality >= 10
      ? Math.max(slope, pairedSlope(item)) : slope, 0.013);
    const recentPair = sameGeometry.findLast(item => item.quality !== lower.quality);
    const qualitySlope = Math.max(0.006, Math.min(0.16, upper ? pairedSlope(upper)
      : recentPair ? pairedSlope(recentPair) : fallbackSlope));
    const ratio = target / (lower.bytes * estimatedRatio({ ...option, quality: lower.quality }, lower, 0));
    const growth = mode === 'fast' ? 14 : 32;
    option.quality = Math.min(qualityLimit(option), best.quality + growth,
      Math.floor(lower.quality + Math.log(ratio) / qualitySlope));
    return option;
  }).filter(option => option.quality >= best.quality && !attempts.some(item => sameVisual(item, option)));
  const gain = (option: VisualOption) => compareVisual(option, best, first, mode, plan.animated, activity);
  return candidates.filter(option => gain(option) >= (mode === 'fast' ? 0.075 : 0.025) && canAfford(option))
    .sort((a, b) => gain(b) - gain(a))[0];
}

export function initialSimpleVisual(plan: EncodingPlan, source: Source): VisualOption {
  const shortSide = Math.min(source?.width || 384, source?.height || 384);
  const fps = Math.min(plan.fps, plan.videoSeconds <= 6 ? 20 : 15);
  const bytesPerFrame = plan.webpBytes / (plan.videoSeconds * fps);
  const targetSize = Math.min(shortSide, bytesPerFrame >= 4000 ? 384 : bytesPerFrame >= 1800 ? 256 : 192);
  return {
    fps, resolution: CUSTOM_RESOLUTIONS.findLast(size => size <= targetSize) ?? 128,
    quality: Math.min(plan.quality, bytesPerFrame >= 4000 ? 58 : bytesPerFrame >= 1800 ? 48 : 40),
  };
}

export function simpleVisualScore(option: VisualOption, bytes: number, ms: number, plan: EncodingPlan, activity: number) {
  const cadence = Math.min(option.fps, 15) / 15;
  return (0.95 + 0.35 * activity) * Math.log(cadence)
    + 0.25 * activity * Math.log(option.fps / Math.min(option.fps, 15))
    + 0.30 * Math.log((option.quality + 25) / 75) + 0.22 * Math.log(option.resolution / 256)
    - 0.025 * bytes / plan.webpBytes - 0.10 * ms / VISUAL_TIME_MS.fast;
}

export function chooseSimpleVisual(plan: EncodingPlan, initial: VisualOption, attempts: MeasuredAttempt[],
  estimate: number | undefined, activity: number, bestScore: number | undefined, canAfford: (option: VisualOption) => boolean, source: Source) {
  const measured = attempts.filter(item => item.outcome === 'ready' || item.outcome === 'budget');
  if (!attempts.length && (estimate === undefined || estimate <= plan.webpBytes * 1.03)) return initial;
  const sample = { ...initial, bytes: estimate ?? plan.webpBytes };
  const fpsSteps = [...new Set([plan.fps, initial.fps, 18, 15, 12, 10, 8, 5])]
    .filter(fps => fps <= plan.fps && plan.videoSeconds * fps >= 2);
  const sizes = CUSTOM_RESOLUTIONS.filter(size => size <= Math.max(initial.resolution, 256));
  const candidates = fpsSteps.flatMap(fps => sizes.flatMap(resolution => [64, 56, 48, 40, 32, 24, 16, 8, 0]
    .filter(quality => quality <= plan.quality).map(quality => ({ fps, resolution, quality }))));
  // Match cadence and internal size before extrapolating from a full encode. Samples
  // include a startup frame and serve only until a full measurement is available.
  const predicted = (option: VisualOption) => {
    const distance = (item: Observation) => Math.abs(Math.log(option.fps / item.fps))
      + Math.abs(Math.log(option.resolution / item.resolution)) + Math.abs(option.quality - item.quality) / 100;
    const reference = measured.reduce<Observation | undefined>((closest, item) =>
      !closest || distance(item) < distance(closest) ? item : closest, undefined) ?? sample;
    const pair = measured.findLast(item => item.fps === reference.fps
      && item.resolution === reference.resolution && item.quality !== reference.quality);
    const slope = pair ? Math.max(0.008, Math.min(0.08,
      Math.log(reference.bytes / pair.bytes) / (reference.quality - pair.quality))) : 0.010;
    return reference.bytes * Math.exp((option.quality - reference.quality) * slope)
      * (option.fps / reference.fps) ** 0.90 * (option.resolution / reference.resolution) ** 0.9;
  };
  const remaining = candidates.filter(option => !attempts.some(item => sameVisual(item, option))
    && !measured.some(item => item.outcome === 'budget' && item.fps === option.fps
      && item.resolution === option.resolution && item.quality <= option.quality));
  const ranked = remaining.map(option => {
    const bytes = predicted(option);
    const ms = predictedVisualMs(option, attempts, source);
    return { option, bytes, score: simpleVisualScore(option, bytes, Number.isFinite(ms) ? ms : 0, plan, activity) };
  });
  const target = plan.webpBytes * (measured.length ? 0.92 : 0.88);
  const preferred = ranked.filter(item => item.bytes <= target && (bestScore === undefined || item.score > bestScore + 0.035))
    .sort((a, b) => b.score - a.score);
  const affordable = preferred.find(item => canAfford(item.option));
  if (affordable || bestScore !== undefined) return affordable?.option;
  // With no usable result, prefer cadence while there are retries left. Reserve
  // the lowest predicted size for the last attempt if every option looks oversized.
  return ranked.filter(item => canAfford(item.option)).sort((a, b) => {
    if (attempts.length >= 3) return a.bytes - b.bytes;
    const score = (item: typeof a) => item.score - 1.1 * Math.max(0, Math.log(item.bytes / target));
    return score(b) - score(a);
  })[0]?.option;
}
