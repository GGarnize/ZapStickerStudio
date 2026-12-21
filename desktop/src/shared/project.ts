import type { Cut, Preferences, ProjectDocument } from './contracts.ts';
import { assertProject } from './validation.ts';
import { createId } from './ids.ts';

export const DEFAULT_PREFERENCES: Preferences = { volume: 1, rate: 1, loop: false, muted: false, zoom: 1 };
export function createCut(at: number, duration: number, sourceDuration: number, name: string): Cut {
  const start = Math.max(0, Math.min(at, Math.max(0, sourceDuration - 0.001)));
  return cutFromRange(start, Math.min(sourceDuration, start + Math.max(0.001, duration)), name);
}
export function cutFromRange(start: number, end: number, name: string): Cut {
  return { id: createId(), name, start, end, framing: { mode: 'fit', cropX: 0.5, cropY: 0.5 } };
}
export function cutDto({ id, name, start, end, framing }: Cut): Cut {
  return { id, name, start, end, framing: { mode: framing.mode, cropX: framing.cropX, cropY: framing.cropY } };
}
export function preferencesDto({ volume, rate, loop, muted, zoom }: Preferences): Preferences {
  return { volume, rate, loop, muted, zoom };
}
export function duplicateCut(cut: Cut, name: string): Cut { return { ...cutDto(cut), id: createId(), name: name.slice(0, 100) }; }
export function serializeProject(project: ProjectDocument): string { assertProject(project); return `${JSON.stringify(project, null, 2)}\n`; }
export function parseProject(text: string): ProjectDocument { const value: unknown = JSON.parse(text); assertProject(value); return value; }
