<template>
  <section class="panel simple-creation" aria-labelledby="simple-title">
    <h1 id="simple-title">Crie uma figurinha</h1>
    <template v-if="source && cut">
      <p class="simple-source">{{ source.displayName }}</p>
      <p class="simple-meta">{{ seconds(source.duration) }} · {{ source.hasAudio ? 'Com faixa de áudio' : 'Sem faixa de áudio' }}</p>
      <fieldset :disabled="busy">
        <legend>Trecho do vídeo</legend>
        <p v-if="source.duration > maxSeconds">Escolha até {{ maxSeconds }} segundos. O trecho selecionado está indicado abaixo.</p>
        <p v-else-if="cut.start === 0 && cut.end === source.duration">O vídeo inteiro está selecionado.</p>
        <p class="simple-selection"><strong>{{ seconds(length) }} selecionados</strong>
          <span v-if="cut.start > 0 || cut.end < source.duration"> · de {{ seconds(cut.start) }} a {{ seconds(cut.end) }}</span>
        </p>
        <label v-if="source.duration > maxSeconds || cut.start > 0" class="simple-control">
          Início do trecho
          <input type="range" min="0" :max="source.duration - length" step="any" :value="cut.start"
            @input="$emit('range', 'start', numberValue($event))">
        </label>
        <label class="simple-control">
          Duração do trecho
          <input type="range" :min="Math.min(minSeconds, maxLength)" :max="maxLength" step="any" :value="length"
            :disabled="maxLength <= minSeconds" @input="$emit('range', 'duration', numberValue($event))">
        </label>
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
import { computed } from 'vue';
import type { Cut, ExportProgress, SourceInfo } from '../shared/contracts.ts';
import { SIMPLE_MAX_SECONDS as maxSeconds, SIMPLE_MIN_SECONDS as minSeconds } from '../shared/simple-creation.ts';
import WebPerformanceReport from './WebPerformanceReport.vue';

const props = defineProps<{
  source?: SourceInfo; cut?: Cut; includeAudio: boolean; playing: boolean; ready: boolean;
  busy: boolean; cancelling: boolean; progress?: ExportProgress;
}>();
defineEmits<{
  open: []; preview: []; range: [field: 'start' | 'duration', value: number];
  frame: [mode: Cut['framing']['mode']]; audio: [value: boolean]; create: []; cancel: [];
}>();
const framing = [{ mode: 'fit', label: 'Encaixar' }, { mode: 'fill', label: 'Preencher' }] as const;
const length = computed(() => props.cut ? props.cut.end - props.cut.start : 0);
const maxLength = computed(() => Math.min(maxSeconds, (props.source?.duration ?? 0) - (props.cut?.start ?? 0)));
const conversionError = computed(() => {
  const detail = props.progress?.detail ?? '';
  if (/movimento|animação válida/i.test(detail)) return 'Não foi possível criar uma animação com este trecho. Escolha uma parte do vídeo com movimento.';
  if (/orçamento|memória|excede/i.test(detail)) return 'Não foi possível concluir a conversão com este trecho. Tente uma duração menor.';
  if (/áudio/i.test(detail) && props.includeAudio) return 'O áudio deste trecho não pôde ser incluído. Tente outro trecho ou desmarque “Incluir áudio original”.';
  return 'Não foi possível converter o vídeo. Tente de novo ou escolha outro vídeo em MP4.';
});
const seconds = (value: number) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} s`;
const numberValue = (event: Event) => (event.target as HTMLInputElement).valueAsNumber;
</script>
