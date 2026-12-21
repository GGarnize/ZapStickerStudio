<template>
  <details class="performance-report" :open="!compact && metrics.engine === 'native'">
    <summary>{{ compact ? 'Detalhes da conversão' : 'Desempenho da conversão' }}</summary>
    <button class="btn" @click="copy">{{ copied ? 'Relatório copiado' : 'Copiar relatório' }}</button>
    <textarea ref="report" :value="text" readonly rows="8" aria-label="Relatório de desempenho"></textarea>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatPerformance, type WebPerformance } from '../web/performance.ts';

const props = defineProps<{ metrics: WebPerformance; compact?: boolean }>();
const report = ref<HTMLTextAreaElement>();
const text = computed(() => formatPerformance(props.metrics));
const copied = ref(false);

async function copy() {
  try { await navigator.clipboard.writeText(text.value); copied.value = true; }
  catch { report.value?.focus(); report.value?.select(); }
}
</script>

<style scoped>
.performance-report { margin-block: 12px; }
.performance-report .btn { margin-block: 8px; }
textarea { display: block; width: 100%; padding: 8px; color: inherit; background: #171c27; border: 1px solid #495467; resize: vertical; }
</style>
