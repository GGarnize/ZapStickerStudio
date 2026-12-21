<template>
  <div ref="scroller" class="timeline-scroll" tabindex="0" aria-label="Timeline de cortes" :class="{ grabbing: gesture?.mode === 'move' && gesture.moved }"
    @scroll="scrolled" @pointerdown="scrub" @pointermove="move" @pointerup="finish"
    @pointercancel="cancel" @lostpointercapture="cancel">
    <div class="timeline-content" :style="{ width: `${width + 2 * inset}px`, height: `${height}px` }">
      <canvas ref="canvas" class="timeline-canvas" height="108" role="img" :aria-label="waveform.length ? 'Forma de onda do áudio' : 'Linha de tempo'" />
      <div v-if="pendingStart !== undefined" class="pending" :style="region(pendingStart, Math.max(pendingStart, currentTime))" />
      <button v-for="item in cuts" :key="item.id" class="cut-region"
        :class="{ selected: item.id === cut?.id, warning: exceedsConservativeDuration(shown(item).end - shown(item).start),
          invalid: !validInterval(shown(item).start, shown(item).end, duration) }"
        :style="{ ...region(shown(item).start, shown(item).end), top: laneTop(item.id) + 'px' }"
        :title="`${item.name} · ${formatTime(shown(item).start)} – ${formatTime(shown(item).end)}`"
        :aria-pressed="item.id === cut?.id" @pointerdown.stop="begin($event, 'move', item)"
        @click.stop="keyboardSelect($event, item.id)">
        {{ item.name }} · {{ (shown(item).end - shown(item).start).toFixed(3) }} s
      </button>
      <template v-if="cut && active">
        <button v-for="side in sides" :key="side" class="handle" :class="[side, { narrow: x(active.end) - x(active.start) < 36 }]"
          :style="{ left: x(active[side]) + 'px', top: laneTop(cut.id) + 'px' }"
          :aria-label="side === 'start' ? 'Arrastar início' : 'Arrastar fim'"
          @pointerdown.stop="begin($event, side, cut)">{{ side === 'start' ? 'I' : 'O' }}</button>
      </template>
      <div class="playhead" :style="{ left: x(currentTime) + 'px' }">
        <button aria-label="Arrastar playhead" @pointerdown.stop="scrub($event, false)" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, ref, watch } from 'vue';
import { exceedsConservativeDuration, validInterval } from '../../../src/media/export-policy.ts';
import { formatTime } from '../../../src/media/time.ts';
import type { Cut } from '../shared/contracts.ts';
import { cutDto } from '../shared/project.ts';
import { clamp, cutLanes, pixelToTime, rangeAfterDrag, snapTime, timeToPixel, zoomScroll, type DragMode } from '../shared/timeline.ts';

const props = defineProps<{ duration: number; currentTime: number; cut?: Cut; cuts: Cut[]; draft?: Cut; pendingStart?: number; zoom: number; waveform: number[]; thumbnails: Array<{ time: number; url: string }>; frameTimes: number[] }>();
const emit = defineEmits<{ seek: [time: number, final: boolean]; edit: [cut: Cut, preview: number]; finish: [cancelled: boolean]; select: [id?: string] }>();
const scroller = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const viewportWidth = ref(1);
const inset = 24;
const sides = ['start', 'end'] as const;
const width = computed(() => Math.max(1, Math.min(8_000_000, (viewportWidth.value - 2 * inset) * props.zoom)));
const x = (time: number) => inset + timeToPixel(time, props.duration, width.value);
const lanes = computed(() => cutLanes(props.cuts));
const laneTop = (id: string) => 107 + (lanes.value.get(id) ?? 0) * 27;
const height = computed(() => 107 + Math.max(1, ...[...lanes.value.values()].map((lane) => lane + 1)) * 27);
const active = computed(() => props.draft ?? props.cut);
const shown = (item: Cut) => props.draft?.id === item.id ? props.draft : item;
const region = (start: number, end: number) => ({ left: x(start) + 'px', width: Math.max(0, x(end) - x(start)) + 'px' });

type Gesture = {
  id: number; clientX: number; clientY: number; anchor: number; mode: DragMode | 'scrub';
  original?: Cut; frames: readonly number[]; moved: boolean; duration: number; touch: boolean; tapOnly: boolean; deselect: boolean;
};
const gesture = shallowRef<Gesture>();
let resizeObserver: ResizeObserver | undefined;
let redraw = 0;
const images = new Map<string, HTMLImageElement>();

function eventTime(event: PointerEvent): number {
  const viewport = scroller.value!;
  const local = event.clientX - viewport.getBoundingClientRect().left - viewport.clientLeft + viewport.scrollLeft;
  return pixelToTime(local - inset, props.duration, width.value);
}
function begin(event: PointerEvent, mode: Gesture['mode'], item?: Cut, deselect = false, tapScrub = false): boolean {
  const viewport = scroller.value;
  if (!viewport || event.button !== 0 || !event.isPrimary || gesture.value) return false;
  viewport.focus({ preventScroll: true });
  const current = item && props.cuts.find((cut) => cut.id === item.id);
  if (item && !current) return false;
  viewport.setPointerCapture(event.pointerId);
  const touch = event.pointerType === 'touch';
  gesture.value = { id: event.pointerId, anchor: eventTime(event), clientX: event.clientX, clientY: event.clientY, mode,
    original: current && cutDto(current), frames: props.frameTimes, moved: false, duration: props.duration, touch, deselect,
    tapOnly: touch && (tapScrub || (mode === 'move' && item?.id !== props.cut?.id)) };
  if (item && !touch) emit('select', item.id);
  if (!touch) event.preventDefault();
  return true;
}
function scrub(event: PointerEvent, deselect = true) {
  const viewport = scroller.value;
  if (!viewport) return;
  const rect = viewport.getBoundingClientRect();
  if (event.clientX >= rect.left + viewport.clientLeft + viewport.clientWidth ||
    event.clientY >= rect.top + viewport.clientTop + viewport.clientHeight) return;
  const clearSelection = deselect && event.clientY - rect.top + viewport.scrollTop > 20;
  if (!begin(event, 'scrub', undefined, clearSelection, deselect) || event.pointerType === 'touch') return;
  if (clearSelection) emit('select');
  move(event);
}
function keyboardSelect(event: MouseEvent, id: string) {
  if (event.detail === 0) emit('select', id);
}
function move(event: PointerEvent, final = false) {
  const current = gesture.value;
  if (!current || current.id !== event.pointerId) return;
  const dx = Math.abs(event.clientX - current.clientX);
  const dy = Math.abs(event.clientY - current.clientY);
  if (current.tapOnly) {
    if (!current.moved && Math.max(dx, dy) > 7) gesture.value = { ...current, moved: true };
    if (!final || gesture.value?.moved) return;
    if (current.original) { emit('select', current.original.id); return; }
  }
  const time = eventTime(event);
  if (current.mode === 'scrub') {
    if (current.touch && !final && dx < 7) return;
    if (current.touch && final && current.deselect) emit('select');
    emit('seek', snapTime(time, current.frames, current.duration) ?? clamp(time, 0, current.duration), final);
    return;
  }
  if (!current.moved && dx < (current.touch ? 7 : 3)) {
    if (current.touch && final && dy < 7 && current.original) emit('select', current.original.id);
    return;
  }
  if (!current.moved) {
    if (current.touch && dy > dx) return;
    gesture.value = { ...current, moved: true };
    if (current.touch && current.original) emit('select', current.original.id);
  }
  const original = current.original!;
  const updated = rangeAfterDrag(original, current.mode, time - current.anchor, current.duration, current.frames);
  emit('edit', updated, current.mode === 'end' ? updated.end : updated.start);
}
function release(cancelled: boolean) {
  const current = gesture.value;
  if (!current) return;
  gesture.value = undefined;
  const viewport = scroller.value;
  if (viewport?.hasPointerCapture(current.id)) viewport.releasePointerCapture(current.id);
  if (current.mode !== 'scrub' && current.moved && !current.tapOnly) emit('finish', cancelled);
}
function finish(event: PointerEvent) {
  if (event.pointerId !== gesture.value?.id) return;
  move(event, true);
  release(false);
}
function cancel(event: PointerEvent) {
  if (event.pointerId === gesture.value?.id) release(true);
}
async function revealSelection() {
  await nextTick();
  const viewport = scroller.value;
  const selected = viewport?.querySelector<HTMLElement>('.cut-region.selected');
  if (!viewport || !selected || gesture.value) return;
  const { offsetLeft: left, offsetTop: top, offsetWidth, offsetHeight } = selected;
  const { clientWidth, clientHeight } = viewport;
  if (top < viewport.scrollTop) viewport.scrollTop = top;
  else if (top + offsetHeight > viewport.scrollTop + clientHeight) viewport.scrollTop = top + offsetHeight - clientHeight;
  if (left < viewport.scrollLeft || left >= viewport.scrollLeft + clientWidth) viewport.scrollLeft = Math.max(0, left - inset);
  else if (offsetWidth < clientWidth && left + offsetWidth > viewport.scrollLeft + clientWidth) {
    viewport.scrollLeft = left + offsetWidth - clientWidth + inset;
  }
  queueDraw();
}
watch(() => props.cut?.id, revealSelection);
function scrolled() { queueDraw(); }
function queueDraw() {
  if (!redraw) redraw = requestAnimationFrame(() => { redraw = 0; draw(); });
}
function draw() {
  const element = canvas.value;
  const viewport = scroller.value;
  if (!element || !viewport) return;
  const visible = viewport.clientWidth;
  if (element.width !== visible) element.width = visible;
  const offset = viewport.scrollLeft;
  const context = element.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, visible, element.height);
  context.save();
  context.beginPath();
  context.rect(inset - offset, 0, width.value, element.height);
  context.clip();
  const pxPerSecond = width.value / props.duration;
  const candidates = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600];
  const step = candidates.find((candidate) => candidate * pxPerSecond >= 74) ?? Math.ceil(74 / pxPerSecond / 3600) * 3600;
  const first = Math.max(0, Math.ceil((offset - inset - 74) / pxPerSecond / step));
  const last = Math.min(Math.floor(props.duration / step), Math.ceil((offset + visible - inset) / pxPerSecond / step));
  context.font = '11px sans-serif';
  for (let tick = first; tick <= last; tick++) {
    const time = tick * step;
    const px = x(time) - offset;
    context.fillStyle = '#59646e';
    context.fillRect(px, 0, 1, 18);
    context.fillStyle = '#b5bec6';
    const label = formatTime(time);
    context.fillText(step < 1 ? label.replace(/^00:/, '') : label.split('.')[0]!.replace(/^00:/, ''), px + 3, 13);
  }
  for (const [index, thumbnail] of props.thumbnails.entries()) {
    const previous = props.thumbnails[index - 1];
    const next = props.thumbnails[index + 1];
    const start = previous ? x((previous.time + thumbnail.time) / 2) : inset;
    const end = next ? x((thumbnail.time + next.time) / 2) : x(props.duration);
    if (end <= offset || start >= offset + visible || end <= start) continue;
    context.fillStyle = index % 2 ? '#242d34' : '#202930';
    context.fillRect(start - offset, 22, end - start, 57);
    let image = images.get(thumbnail.url);
    if (!image) {
      image = new Image();
      image.onload = queueDraw;
      image.src = thumbnail.url;
      images.set(thumbnail.url, image);
    }
    if (!image.naturalWidth) continue;
    const scale = Math.min((end - start) / image.naturalWidth, 57 / image.naturalHeight);
    const imageWidth = image.naturalWidth * scale;
    const imageHeight = image.naturalHeight * scale;
    // Center in the tile at fit zoom; keep the sample near the tile start on long zoomed sources.
    const padding = Math.min(20, (end - start - imageWidth) / 2);
    context.drawImage(image, start - offset + padding, 22 + (57 - imageHeight) / 2, imageWidth, imageHeight);
  }
  const sampleWidth = width.value / Math.max(1, props.waveform.length);
  const sampleStart = Math.max(0, Math.floor((offset - inset) / sampleWidth));
  const sampleEnd = Math.min(props.waveform.length, Math.ceil((offset + visible - inset) / sampleWidth));
  context.fillStyle = '#2fd1b2';
  for (let index = sampleStart; index < sampleEnd; index++) {
    const halfHeight = (props.waveform[index] ?? 0) * 12;
    context.fillRect(inset + index * sampleWidth - offset, 93 - halfHeight, Math.max(1, sampleWidth), halfHeight * 2);
  }
  context.restore();
}
watch(() => props.zoom, async (zoom, previous) => {
  const viewport = scroller.value;
  if (!viewport) return;
  release(true);
  const oldWidth = Math.min(8_000_000, (viewportWidth.value - 2 * inset) * previous);
  const oldX = inset + timeToPixel(props.currentTime, props.duration, Math.max(1, oldWidth));
  const left = zoomScroll(oldX, x(props.currentTime), viewport.scrollLeft, viewport.clientWidth);
  await nextTick();
  viewport.scrollLeft = left;
  queueDraw();
});
watch(() => props.thumbnails, () => {
  const urls = new Set(props.thumbnails.map((thumbnail) => thumbnail.url));
  for (const [url, image] of images) if (!urls.has(url)) { image.onload = null; images.delete(url); }
  queueDraw();
});
watch(() => props.waveform, queueDraw);
onMounted(() => {
  resizeObserver = new ResizeObserver(() => {
    if (scroller.value) viewportWidth.value = scroller.value.clientWidth;
    queueDraw();
  });
  if (scroller.value) resizeObserver.observe(scroller.value);
});
onBeforeUnmount(() => {
  release(true);
  resizeObserver?.disconnect();
  for (const image of images.values()) image.onload = null;
  cancelAnimationFrame(redraw);
});
</script>

<style scoped>
.timeline-scroll { position:relative; overflow:auto; border:1px solid #343d45; border-radius:8px; background:#171d22; touch-action:pan-x pan-y pinch-zoom; cursor:crosshair; scrollbar-color:#58636b #171d22 }
.timeline-content { position:relative }
.timeline-canvas { position:sticky; left:0; display:block; pointer-events:none }
.cut-region { position:absolute; height:25px; border:1px solid #48a996; background:#23594e; z-index:1; color:#f0f4f2; padding:0 3px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:11px; text-align:center; cursor:grab }
.cut-region.selected { touch-action:pan-y pinch-zoom; z-index:2; border:2px solid #8af7e1; background:#17493e }
.cut-region.warning { color:#ffe2a1; border-color:#cf9f39; background:#4f3e21 }
.cut-region.selected.warning { border-color:#ffdb7c }
.cut-region.invalid { border-color:#ff6574; background:#642c35 }
.grabbing, .grabbing .cut-region { cursor:grabbing }
.handle { touch-action:pan-y pinch-zoom; position:absolute; width:24px; height:24px; transform:translateX(-50%); border:1px solid #48370e; border-radius:4px; background:#f6bf45; color:#17130a; padding:0; font-size:10px; font-weight:800; cursor:ew-resize; z-index:4 }
.handle.start.narrow { transform:translateX(-100%) }
.handle.end.narrow { transform:none }
.pending { position:absolute; top:20px; height:85px; min-width:1px; border-left:2px solid #f6bf45; background:#f6bf4540; pointer-events:none }
.playhead { position:absolute; top:0; bottom:0; width:2px; background:#ff6574; pointer-events:none; z-index:5 }
.playhead button { touch-action:pan-y pinch-zoom; display:block; width:20px; height:18px; transform:translateX(-9px); padding:0; background:#ff6574; border:0; clip-path:polygon(0 0,100% 0,100% 50%,50% 100%,0 50%); cursor:ew-resize; pointer-events:auto }
</style>

