import { reactive, watch } from 'vue';
import { clamp } from './timeline.ts';

const STORAGE_KEY = 'zapsticker.editor-layout.v1';
const defaults = { side: 'right' as 'left' | 'right', width: 360, timeline: 245, cuts: 54 };
export const editorLayoutLimits = { widthMin: 260, widthMax: 640, timelineMin: 164, timelineMax: 520, cutsMin: 25, cutsMax: 75 };

export function useEditorLayout() {
  const layout = reactive({ ...defaults });
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<typeof defaults> | null;
    if (stored?.side === 'left' || stored?.side === 'right') layout.side = stored.side;
    const { widthMin, widthMax, timelineMin, timelineMax, cutsMin, cutsMax } = editorLayoutLimits;
    if (typeof stored?.width === 'number' && Number.isFinite(stored.width)) layout.width = clamp(stored.width, widthMin, widthMax);
    if (typeof stored?.timeline === 'number' && Number.isFinite(stored.timeline)) layout.timeline = clamp(stored.timeline, timelineMin, timelineMax);
    if (typeof stored?.cuts === 'number' && Number.isFinite(stored.cuts)) layout.cuts = clamp(stored.cuts, cutsMin, cutsMax);
  } catch { /* The editor also runs with storage disabled. */ }
  watch(layout, (value) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); }
    catch { /* The current window keeps its preferences in memory. */ }
  });
  return { layout, restoreLayout: () => Object.assign(layout, defaults) };
}
