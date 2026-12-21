<template>
  <div class="editor-separator" role="separator" tabindex="0"
    :class="axis" :aria-label="label" :aria-orientation="axis === 'x' ? 'vertical' : 'horizontal'"
    :aria-controls="controls" :aria-valuemin="min" :aria-valuemax="max" :aria-valuenow="value"
    @pointerdown="start" @pointermove="move" @pointerup="finish" @pointercancel="cancel"
    @lostpointercapture="cancel" @keydown="adjust" />
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { clamp } from '../shared/timeline.ts';

const props = withDefaults(defineProps<{
  axis: 'x' | 'y'; label: string; controls: string; value: number; min: number; max: number;
  direction?: number; unitsPerPixel?: number; step?: number;
}>(), { direction: 1, unitsPerPixel: 1, step: 12 });
const emit = defineEmits<{ change: [value: number] }>();
const drag = ref<{ pointer: number; coordinate: number; value: number; scale: number }>();
const coordinate = (event: PointerEvent) => props.axis === 'x' ? event.clientX : event.clientY;

function update(value: number) {
  emit('change', Math.round(clamp(value, props.min, props.max)));
}

function start(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || drag.value) return;
  const target = event.currentTarget as HTMLElement;
  event.preventDefault();
  target.focus({ preventScroll: true });
  target.setPointerCapture(event.pointerId);
  drag.value = { pointer: event.pointerId, coordinate: coordinate(event), value: props.value,
    scale: props.direction * props.unitsPerPixel };
}

function move(event: PointerEvent) {
  const active = drag.value;
  if (!active || event.pointerId !== active.pointer) return;
  const delta = coordinate(event) - active.coordinate;
  if (delta) update(active.value + delta * active.scale);
}

function finish(event: PointerEvent) {
  move(event);
  cancel(event);
}

function cancel(event: PointerEvent) {
  if (event.pointerId === drag.value?.pointer) drag.value = undefined;
}

function adjust(event: KeyboardEvent) {
  const [before, after] = props.axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  let next: number;
  if (event.key === 'Home') next = props.min;
  else if (event.key === 'End') next = props.max;
  else if (event.key === before || event.key === after) {
    next = props.value + (event.key === after ? 1 : -1) * props.direction * props.step * (event.shiftKey ? 3 : 1);
  } else return;
  event.preventDefault();
  event.stopPropagation();
  update(next);
}
</script>

<style scoped>
.editor-separator {
  position: relative; touch-action: none; user-select: none; border-radius: 5px;
  display: grid; place-items: center; min-width: 0; min-height: 0;
}
.editor-separator::before { content: ''; display: block; background: #58636b; border-radius: 3px; }
.x { cursor: col-resize; }
.y { cursor: row-resize; }
.x::before { width: 3px; height: 30px; max-height: 65%; }
.y::before { width: 34px; height: 3px; max-width: 65%; }
.editor-separator:is(:hover, :focus-visible) { background: #203630; outline: none; }
.editor-separator:is(:hover, :focus-visible)::before { background: #25d1b2; }
</style>
