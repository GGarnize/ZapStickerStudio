<template>
  <section class="web-export-result" aria-labelledby="web-export-title">
    <h2 id="web-export-title">{{ result.previews.length === 1 ? 'Figurinha gerada com sucesso!' : 'Figurinhas geradas com sucesso!' }}</h2>
    <div v-if="result.simple" class="simple-actions">
      <button v-if="mobile && (zip || image)" class="btn primary" :disabled="savingZip" @click="saveResult">
        {{ zip ? 'Salvar WebP e áudio (ZIP)' : 'Salvar figurinha (.webp)' }}
      </button>
      <a v-else-if="zip" class="btn primary" :href="zip.url" :download="zip.name">Baixar WebP e áudio (ZIP)</a>
      <a v-else-if="image" class="btn primary" :href="image.url" :download="image.name">Baixar figurinha (.webp)</a>
      <button class="btn" @click="$emit('create-another')">Criar outra figurinha</button>
    </div>
    <template v-else>
      <p class="status">Perfil {{ WEB_PROFILE_LABELS[result.profile] }} · {{ result.previews.length }} {{ result.previews.length === 1 ? 'figurinha' : 'figurinhas' }}</p>
      <button v-if="mobile" class="btn primary" @click="$emit('save-pack')">Salvar em pacote</button>
      <a v-else-if="zip" class="btn primary" :href="zip.url" :download="zip.name">Baixar {{ zip.name }}</a>
      <button v-if="mobile && zip" class="btn" :disabled="savingZip" @click="saveResult">Salvar ZIP no Android</button>
    </template>
    <p v-if="zipStatus" :class="zipFailed ? 'warning' : 'status'" :role="zipFailed ? 'alert' : 'status'">{{ zipStatus }}</p>
    <p v-if="!result.simple && result.performance?.totalMs !== undefined" class="status">
      {{ result.performance.engine === 'native' ? 'Nativo Android' : 'WASM — Compatibilidade' }} ·
      Total {{ duration(result.performance.totalMs) }}
    </p>
    <ul v-if="!result.simple && result.performance?.officialIssues?.length" class="warning">
      <li v-for="issue in result.performance.officialIssues" :key="issue">{{ issue }}</li>
    </ul>
    <p v-else-if="!result.simple && result.profile === 'official' && result.performance?.officialIssues" class="status">A mídia e a quantidade atendem aos limites oficiais verificados localmente.</p>
    <WebPerformanceReport v-if="!result.simple && result.performance" :metrics="result.performance" />
    <article v-for="(sticker, index) in result.previews" :key="index" class="web-result">
      <img :src="sticker.imageUrl" :alt="`Prévia de ${sticker.name}`" loading="lazy">
      <div>
        <strong>{{ sticker.name }}</strong>
        <p v-if="result.simple" class="simple-meta">{{ duration(sticker.animationMs) }} · {{ sticker.fps }} FPS · {{ result.profile === 'official' ? 'Mídia compatível com o perfil oficial' : 'Perfil experimental' }} · {{ sticker.audioUrl ? 'Com áudio' : 'Sem áudio' }}</p>
        <p v-else class="status">
          {{ sticker.animationMs ? `Animação ${duration(sticker.animationMs)} · ${sticker.frames} quadros` : 'Imagem estática' }} · WebP {{ size(sticker.webpBytes) }}<br>
          Áudio {{ duration(sticker.audioMs) }} · Ogg {{ size(sticker.opusBytes) }}<br>
          Solicitado {{ duration(sticker.requestedMs) }} ·
          <template v-if="sticker.fps">{{ sticker.fps }} FPS · </template>
          {{ sticker.internalResolution }} px internos · {{ sticker.width }} × {{ sticker.height }} final ·
          WebP Q{{ sticker.quality }} (nível {{ sticker.compressionLevel }})<br>
          {{ sticker.reusedFrom ? 'Reaproveitada da figurinha ' + sticker.reusedFrom : sticker.attempts + ' tentativa(s)' }}
          · {{ duration(sticker.totalMs) }}
        </p>
        <audio v-if="sticker.audioUrl" :src="sticker.audioUrl" :aria-label="`Áudio de ${sticker.name}`" controls preload="none" @error="audioFailures.add(sticker.audioUrl!)" />
        <p v-if="sticker.audioUrl && audioFailures.has(sticker.audioUrl)" class="status">A prévia Ogg está indisponível neste dispositivo.</p>
        <DeliveryRequest v-if="deliveryBase && sticker.audioUrl" :sticker="sticker" :base="deliveryBase" :health="health" :availability="availability" />
      </div>
    </article>
    <template v-if="result.simple">
      <p v-if="zip" class="simple-meta">O ZIP guarda os arquivos WebP e Ogg da figurinha. A entrega pelo WhatsApp, quando disponível, tem uma etapa de revisão.</p>
      <WebPerformanceReport v-if="result.performance" :metrics="result.performance" compact />
    </template>
    <p v-if="!result.simple && compatibility" class="warning">{{ compatibility }}</p>
    <p v-if="!result.simple && mobile && result.profile !== 'official'" class="status">O catálogo verifica quais figurinhas atendem aos requisitos do WhatsApp Business.</p>
    <template v-if="!result.simple && !mobile">
    <h3>Como usar minha figurinha?</h3>
    <dl>
      <dt>Importação oficial</dt>
      <dd>Transfira o ZIP para o Android e escolha Importar pacote no Mobile. O catálogo verifica se o pacote pode ser adicionado ao WhatsApp Business.</dd>
      <dt>Exportação de arquivos</dt>
      <dd>O ZIP reúne a imagem ou animação WebP e o áudio Ogg. Os dois arquivos servem para guardar ou inspecionar o resultado. Enviá-los separadamente não produz uma figurinha sonora.</dd>
    </dl>
    <details v-if="individual.length">
      <summary>Downloads individuais</summary>
      <div class="web-downloads">
        <a v-for="file in individual" :key="file.name" class="btn" :href="file.url" :download="file.name">Baixar {{ file.name }}</a>
      </div>
    </details>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import DeliveryRequest from './DeliveryRequest.vue';
import { deliveryJson, type DeliveryHealth } from '../shared/delivery.ts';
import WebPerformanceReport from './WebPerformanceReport.vue';
import { exportMobileWebp, exportMobileZip } from '../mobile/platform.ts';
import type { WebExportResult } from '../shared/contracts.ts';
import { WEB_PROFILE_LABELS } from '../shared/web-profiles.ts';

const props = defineProps<{ result: WebExportResult; mobile?: boolean }>();
const emit = defineEmits<{ 'save-pack': []; 'zip-saved': [ms: number]; 'create-another': [] }>();
const deliveryBase = __ZSS_ELECTRON__ ? '' : props.mobile ? 'https://localhost:49253/api/delivery' : __ZSS_WEB_DELIVERY_BASE__;
const health = ref<DeliveryHealth>();
const availability = ref('');
const live = new AbortController();
let probeTimer: ReturnType<typeof setTimeout>;

async function probeDelivery() {
  try {
    health.value = await deliveryJson<DeliveryHealth>(deliveryBase + '/health', live.signal);
    availability.value = !health.value.enabled ? 'Envios desabilitados pelo operador.'
      : !health.value.transport ? 'Bot indisponível.' : '';
  } catch {
    availability.value = 'Serviço local de entrega indisponível.';
  }
  if (!live.signal.aborted) probeTimer = setTimeout(() => { void probeDelivery(); }, 5000);
}
onMounted(() => { if (deliveryBase && props.result.previews.some(preview => preview.audioUrl)) void probeDelivery(); });
onUnmounted(() => { clearTimeout(probeTimer); live.abort(); });
const audioFailures = reactive(new Set<string>());
const savingZip = ref(false);
const zipStatus = ref('');
const zipFailed = ref(false);

async function saveResult() {
  const file = zip.value ?? image.value;
  if (!file || savingZip.value) return;
  zipFailed.value = false;
  zipStatus.value = '';
  savingZip.value = true;
  try {
    const save = file.type === 'webp' ? exportMobileWebp : exportMobileZip;
    const result = await save(file.url, file.name);
    zipStatus.value = result.saved ? 'Arquivo salvo no destino escolhido.' : 'Exportação cancelada.';
    if (result.persistenceMs !== undefined) emit('zip-saved', result.persistenceMs);
  } catch (error) {
    zipFailed.value = true;
    zipStatus.value = error instanceof Error ? error.message : String(error);
  } finally { savingZip.value = false; }
}
const zip = computed(() => props.result.downloads.find(({ type }) => type === 'zip'));
const image = computed(() => props.result.downloads.find(({ type }) => type === 'webp'));
const individual = computed(() => props.result.downloads.filter(({ type }) => type !== 'zip'));
const compatibility = computed(() => {
  if (props.result.profile === 'official') return '';
  const limits = ['A reprodução varia conforme o cliente do WhatsApp.'];
  if (props.result.previews.some(({ webpBytes }) => webpBytes > 1024 ** 2)) limits.push('O Android testado apresentou falha visual acima de aproximadamente 1 MiB.');
  if (props.result.previews.some(({ audioMs }) => audioMs > 30_000)) limits.push('O Android testado interrompeu áudios longos perto de 30 s.');
  if (props.result.previews.some(({ audioMs }) => audioMs > 60_000)) limits.push('Durações acima de 60 s ainda não foram homologadas nos aparelhos do projeto.');
  return limits.join(' ');
});
const duration = (ms: number) => `${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} s`;
const size = (bytes: number) => `${bytes.toLocaleString('pt-BR')} bytes`;
</script>
