import type { Cut } from './contracts.ts';

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const timeToPixel = (time: number, duration: number, width: number) => clamp(time, 0, duration) / duration * width;
export const pixelToTime = (pixel: number, duration: number, width: number) => pixel / width * duration;
export const zoomScroll = (oldX: number, newX: number, scroll: number, viewport: number) =>
  newX - (oldX >= scroll && oldX <= scroll + viewport ? oldX - scroll : viewport / 2);

function lowerBound(frames: readonly number[], value: number): number {
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle]! < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function snapTime(time: number, frames: readonly number[], duration: number, min = 0, max = duration, allowEof = true): number | undefined {
  if (max < min) return undefined;
  const target = clamp(time, min, max);
  if (!frames.length) return target;
  const first = lowerBound(frames, min);
  const upper = lowerBound(frames, max);
  const last = frames[upper] === max ? upper : upper - 1;
  const index = lowerBound(frames, target);
  const candidates = last >= first ? [frames[clamp(index - 1, first, last)], frames[clamp(index, first, last)]] : [];
  if (allowEof && max === duration) candidates.push(duration);
  let closest: number | undefined;
  for (const candidate of candidates) {
    if (candidate === undefined || (!allowEof && candidate === duration)) continue;
    if (closest === undefined || Math.abs(candidate - target) < Math.abs(closest - target)) closest = candidate;
  }
  return closest;
}

export type DragMode = 'start' | 'end' | 'move';

export function rangeAfterDrag(cut: Cut, mode: DragMode, delta: number, duration: number, frames: readonly number[]): Cut {
  if (delta === 0) return cut;
  if (mode === 'start') {
    const start = snapTime(cut.start + delta, frames, duration, 0, cut.end - 1e-9, false);
    return start === undefined ? cut : { ...cut, start };
  }
  if (mode === 'end') {
    const end = snapTime(cut.end + delta, frames, duration, cut.start + 1e-9);
    return end === undefined ? cut : { ...cut, end };
  }
  const length = cut.end - cut.start;
  if (length > duration) return cut;
  const target = cut.start + delta;
  if (target <= 0) return { ...cut, start: 0, end: length };
  if (target >= duration - length) return { ...cut, start: duration - length, end: duration };
  const start = snapTime(target, frames, duration, 0, duration - length, false);
  return start === undefined ? cut : { ...cut, start, end: Math.min(duration, start + length) };
}

export function cutLanes(cuts: readonly Cut[]): Map<string, number> {
  const ends: number[] = [];
  const lanes = new Map<string, number>();
  for (const cut of [...cuts].sort((a, b) => a.start - b.start)) {
    const available = ends.findIndex((end) => end <= cut.start);
    const lane = available < 0 ? ends.length : available;
    ends[lane] = cut.end;
    lanes.set(cut.id, lane);
  }
  return lanes;
}
