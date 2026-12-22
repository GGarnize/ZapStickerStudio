<template>
  <section class="panel simple-creation" aria-labelledby="simple-title">
    <h1 id="simple-title">Crie uma figurinha</h1>
    <template v-if="source && cut">
      <p class="simple-source">{{ source.displayName }}</p>
      <p class="simple-meta">{{ seconds(source.duration) }} · {{ source.hasAudio ? 'Com faixa de áudio' : 'Sem faixa de áudio' }}</p>
      <fieldset :disabled="busy">
        <legend>Trecho do vídeo</legend>
        <p v-if="cut.start === 0 && cut.end === source.duration">O vídeo inteiro está selecionado.</p>
        <dl class="simple-selection" aria-label="Trecho selecionado">
          <div><dt>Início</dt><dd data-time="start">{{ timecode(cut.start) }}</dd></div>
          <div><dt>Fim</dt><dd data-time="end">{{ timecode(cut.end) }}</dd></div>
          <div><dt>Duração</dt><dd data-time="duration">{{ timecode(length) }}</dd></div>
        </dl>
        <div class="simple-time-controls">
          <label class="simple-control">
            Início do trecho
            <input type="range" min="0" :max="maxStart" step="any" :value="cut.start" :disabled="maxStart <= 0"
              :aria-valuetext="timecode(cut.start)" @input="updateSlider('start', $event)">
          </label>
          <label class="simple-control">
            Início (s)
            <input type="number" inputmode="decimal" min="0" :max="maxStart" step="any" :value="inputSeconds(cut.start)"
              :disabled="maxStart <= 0" @change="commitNumber('start', $event)" @keydown.enter.prevent="finishNumber">
          </label>
        </div>
        <label class="simple-control">
          Duração predefinida
          <select :value="durationPreset" @change="chooseDuration">
            <option value="custom">Personalizado</option>
            <option v-for="preset in SIMPLE_DURATIONS" :key="preset" :value="preset" :disabled="!presetFits(preset)">
              {{ preset }} segundos{{ presetFits(preset) ? '' : ' (indisponível)' }}
            </option>
          </select>
        </label>
        <p v-if="maxLength < maxSeconds" class="simple-meta">Até {{ timecode(maxLength) }} a partir do início escolhido.</p>
        <div v-if="durationPreset === 'custom'" class="simple-time-controls">
          <label class="simple-control">
            Duração do trecho
            <input type="range" :min="Math.min(minSeconds, maxLength)" :max="maxLength" step="any" :value="length"
              :disabled="maxLength <= minSeconds" :aria-valuetext="timecode(length)" @input="updateSlider('duration', $event)">
          </label>
          <label class="simple-control">
            Duração (s)
            <input type="number" inputmode="decimal" :min="Math.min(minSeconds, maxLength)" :max="maxLength"
              step="any" :value="inputSeconds(length)" :disabled="maxLength <= minSeconds"
              @change="commitNumber('duration', $event)" @keydown.enter.prevent="finishNumber">
          </label>
        </div>
        <p v-if="rangeNotice" class="simple-meta" role="status">{{ rangeNotice }}</p>
        <button class="btn" :disabled="!ready" @click="$emit('preview')">{{ playing ? 'Pausar trecho' : 'Reproduzir trecho' }}</button>
      </fieldset>
      <fieldset :disabled="busy">
        <legend>Enquadramento</legend>
        <div class="simple-actions">
          <button v-for="item in framing" :key="item.mode" class="btn" :class="{ 'simple-selected': cut.framing.mode === item.mode }"
            :aria-pressed="cut.framing.mode === item.mode" @click="$emit('frame', item.mode)">{{ item.label }}</button>
        </div>
      </fieldset>
      <label class="simple-audio">
        <input type="checkbox" :checked="includeAudio && source.hasAudio" :disabled="!source.hasAudio || busy"
          @change="$emit('audio', ($event.target as HTMLInputElement).checked)">
        Incluir áudio original
      </label>
      <p v-if="!source.hasAudio" class="simple-meta">O resultado será uma figurinha sem som.</p>
      <div v-if="progress?.state === 'running' || cancelling" class="simple-progress" role="status">
        {{ cancelling ? 'Cancelando…' : progress?.detail?.startsWith('Áudio') ? 'Preparando áudio…' : 'Criando sua figurinha…' }}
      </div>
      <template v-if="progress?.state === 'error'">
        <p class="warning" role="alert">{{ conversionError }}</p>
        <WebPerformanceReport v-if="progress.performance" :metrics="progress.performance" compact />
      </template>
      <p v-if="progress?.state === 'cancelled'" role="status">Conversão cancelada. Você pode tentar de novo.</p>
      <div class="simple-actions">
        <button class="btn primary" :disabled="busy || length < minSeconds - 0.000001" @click="$emit('create')">Criar figurinha</button>
        <button v-if="progress?.state === 'running' || cancelling" class="btn" :disabled="cancelling" @click="$emit('cancel')">Cancelar conversão</button>
      </div>
      <p v-if="length < minSeconds - 0.000001" class="warning">Escolha um trecho de pelo menos 0,2 segundo.</p>
    </template>
    <template v-else>
      <p>Escolha um vídeo e transforme até {{ maxSeconds }} segundos em uma figurinha, com ou sem som.</p>
      <button class="btn primary" :disabled="busy" @click="$emit('open')">Escolher vídeo</button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { Cut, ExportProgress, SourceInfo } from '../shared/contracts.ts';
import { SIMPLE_MAX_SECONDS as maxSeconds, SIMPLE_MIN_SECONDS as minSeconds, SIMPLE_DURATIONS, type SimpleDurationPreset } from '../shared/simple-creation.ts';
import WebPerformanceReport from './WebPerformanceReport.vue';

const props = defineProps<{
  source?: SourceInfo; cut?: Cut; includeAudio: boolean; playing: boolean; ready: boolean;
  busy: boolean; cancelling: boolean; progress?: ExportProgress;
}>();
const durationPreset = defineModel<SimpleDurationPreset>('durationPreset', { required: true });
const emit = defineEmits<{
  open: []; preview: []; range: [field: 'start' | 'duration', value: number];
  frame: [mode: Cut['framing']['mode']]; audio: [value: boolean]; create: []; cancel: [];
}>();
const framing = [{ mode: 'fit', label: 'Encaixar' }, { mode: 'fill', label: 'Preencher' }] as const;
const length = computed(() => props.cut ? props.cut.end - props.cut.start : 0);
const maxStart = computed(() => Math.max(0, (props.source?.duration ?? 0) - length.value));
const maxLength = computed(() => Math.min(maxSeconds, (props.source?.duration ?? 0) - (props.cut?.start ?? 0)));
const conversionError = computed(() => {
  const detail = props.progress?.detail ?? '';
  if (/movimento|animação válida/i.test(detail)) return 'Não foi possível criar uma animação com este trecho. Escolha uma parte do vídeo com movimento.';
  if (/orçamento|memória|excede/i.test(detail)) return 'Não foi possível concluir a conversão com este trecho. Tente uma duração menor.';
  if (/áudio/i.test(detail) && props.includeAudio) return 'O áudio deste trecho não pôde ser incluído. Tente outro trecho ou desmarque “Incluir áudio original”.';
  return 'Não foi possível converter o vídeo. Tente de novo ou escolha outro vídeo em MP4.';
});
const seconds = (value: number) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} s`;
const inputSeconds = (value: number) => Number(value.toFixed(9));
function timecode(value: number) {
  const ms = Math.round(value * 1000);
  const minutes = String(Math.floor(ms / 60_000)).padStart(2, '0');
  const wholeSeconds = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${minutes}:${wholeSeconds}${fraction ? ',' + fraction : ''}`;
}

const rangeNotice = ref('');
watch(() => props.source?.sourceId, () => { rangeNotice.value = ''; });

function presetFits(preset: number) {
  return preset <= maxLength.value + 1e-9;
}

function chooseDuration(event: Event) {
  const select = event.target as HTMLSelectElement;
  rangeNotice.value = '';
  if (select.value === 'custom') {
    durationPreset.value = 'custom';
    return;
  }
  const preset = SIMPLE_DURATIONS.find(value => String(value) === select.value);
  if (preset !== undefined && presetFits(preset)) {
    durationPreset.value = preset;
    emit('range', 'duration', preset);
  }
}

function updateSlider(field: 'start' | 'duration', event: Event) {
  rangeNotice.value = '';
  emit('range', field, (event.target as HTMLInputElement).valueAsNumber);
}

async function commitNumber(field: 'start' | 'duration', event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.valueAsNumber;
  rangeNotice.value = '';
  if (Number.isFinite(value)) {
    emit('range', field, value);
    await nextTick();
  }
  const applied = field === 'start' ? props.cut?.start ?? 0 : length.value;
  input.value = String(inputSeconds(applied));
  if (Number.isFinite(value) && Math.abs(value - applied) > 1e-8) {
    rangeNotice.value = `${field === 'start' ? 'Início ajustado' : 'Duração ajustada'} para ${timecode(applied)}.`;
  }
}

function finishNumber(event: KeyboardEvent) {
  (event.target as HTMLInputElement).blur();
}
</script>
