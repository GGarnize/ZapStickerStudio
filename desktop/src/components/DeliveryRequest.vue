<template>
  <div class="sticker-delivery">
    <button v-if="!request" class="btn" :disabled="!!unavailable || busy || confirming" @click="confirming = true">
      Receber pelo WhatsApp (experimental)
    </button>
    <p v-if="unavailable && !request" class="status">{{ unavailable }}</p>
    <div v-if="confirming">
      <p>A figurinha passa por revisão. Após a aprovação, abra a conversa com o bot e envie o comando de resgate.</p>
      <p>Áudio {{ seconds(sticker.audioMs) }} · {{ sticker.animationMs ? 'Animação ' + seconds(sticker.animationMs) : 'Imagem estática' }}.</p>
      <button class="btn primary" :disabled="busy || !!unavailable" @click="submit">Confirmar envio</button>
      <button class="btn" :disabled="busy" @click="confirming = false">Cancelar</button>
    </div>
    <div v-if="request" aria-live="polite">
      <p class="status">{{ labels[request.state] }}</p>
      <p v-if="active(request.state)" class="status">Validade até {{ new Date(request.expires).toLocaleString('pt-BR') }}.</p>
      <template v-if="command">
        <p>Envie ao bot <code>{{ command }}</code></p>
        <a v-if="claimUrl" class="btn" :href="claimUrl" target="_blank" rel="noopener noreferrer">Abrir conversa no WhatsApp</a>
        <button class="btn" @click="copyCommand">Copiar comando</button>
        <p v-if="copyStatus" class="status" role="status">{{ copyStatus }}</p>
      </template>
    </div>
    <p v-if="issue" class="warning" role="status">{{ issue }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import type { WebExportResult } from '../shared/contracts.ts';
import { deliveryJson, type DeliveryHealth, type DeliveryStatus } from '../shared/delivery.ts';
import { sha256 } from '../../../web-companion/media.mjs';

const props = defineProps<{
  sticker: WebExportResult['previews'][number]; base: string; health?: DeliveryHealth; availability: string;
}>();
const confirming = ref(false);
const busy = ref(false);
const issue = ref('');
const request = ref<DeliveryStatus>();
const copyStatus = ref('');
const lifetime = new AbortController();
const totalBytes = computed(() => props.sticker.webpBytes + props.sticker.opusBytes);
const seconds = (ms: number) => (ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) + ' s';
const labels = {
  pending: 'Aguardando moderação de conteúdo.',
  available: 'Disponível para resgate.',
  awaiting_operator: 'Resgate solicitado. Aguardando autorização do operador.',
  processing: 'Entrega em processamento.',
  accepted: 'O WhatsApp aceitou o envio. Abra a conversa com o bot para conferir.',
  failed: 'A entrega falhou.',
  uncertain: 'Resultado incerto. Consulte a conversa antes de solicitar outra entrega.',
  expired: 'Solicitação expirada.',
  rejected: 'Conteúdo rejeitado na moderação.',
};
const active = (state: DeliveryStatus['state']) => ['pending', 'available', 'awaiting_operator', 'processing'].includes(state);
const command = computed(() => request.value?.code && `RESGATAR ${request.value.code}`);
const claimUrl = computed(() => {
  const url = request.value?.botUrl;
  return command.value && url && /^https:\/\/wa\.me\/[1-9]\d{6,14}$/.test(url)
    ? `${url}?text=${encodeURIComponent(command.value)}` : undefined;
});
const unavailable = computed(() => {
  if (props.availability) return props.availability;
  const health = props.health;
  if (!health) return 'Consultando serviço local…';
  if (!health.enabled || !health.transport) return 'Entrega indisponível.';
  if (totalBytes.value > health.maxBytes) return 'Figurinha acima do limite de bytes do serviço.';
  const cap = props.sticker.animationMs ? health.maxSeconds : health.maxStaticSeconds;
  if (Math.max(props.sticker.animationMs, props.sticker.audioMs) > cap * 1000 + 150) return 'Duração acima do limite do serviço.';
  return '';
});

let timer: ReturnType<typeof setTimeout>;
onUnmounted(() => { clearTimeout(timer); lifetime.abort(); });

async function copyCommand() {
  if (!command.value) return;
  try {
    await navigator.clipboard.writeText(command.value);
    copyStatus.value = 'Comando copiado.';
  } catch { copyStatus.value = 'Selecione o comando acima para copiá-lo.'; }
}

function poll(id: string) {
  timer = setTimeout(async () => {
    try {
      request.value = await deliveryJson<DeliveryStatus>(props.base + '/requests/' + id, lifetime.signal);
      issue.value = '';
    } catch {
      issue.value = 'Não foi possível atualizar a solicitação. A consulta será retomada.';
    }
    if (!lifetime.signal.aborted && request.value && active(request.value.state)) poll(id);
  }, 2500);
}

async function submit() {
  const audioUrl = props.sticker.audioUrl;
  if (busy.value || unavailable.value || !audioUrl) return;
  busy.value = true;
  issue.value = '';
  try {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(65_000)]);
    const preview = async (url: string) => {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error('A prévia local não está disponível.');
      return new Uint8Array(await response.arrayBuffer());
    };
    const [webp, ogg] = await Promise.all([preview(props.sticker.imageUrl), preview(audioUrl)]);
    if (webp.length !== props.sticker.webpBytes || ogg.length !== props.sticker.opusBytes) throw new Error('Tamanho da prévia divergente.');
    const [imageHash, audioHash] = await Promise.all([sha256(webp), sha256(ogg)]);
    request.value = await deliveryJson<DeliveryStatus>(props.base + '/requests', signal, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Webp-Bytes': String(webp.length),
        'X-Webp-Sha256': imageHash.hex, 'X-Ogg-Sha256': audioHash.hex },
      body: new Blob([webp, ogg]),
    }, 65_000);
    confirming.value = false;
    poll(request.value.id);
  } catch (error) {
    issue.value = error instanceof Error ? error.message : 'Upload indisponível.';
  } finally {
    busy.value = false;
  }
}
</script>
