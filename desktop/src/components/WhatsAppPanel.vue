<template>
  <q-dialog :model-value="open" persistent>
    <q-card class="wa-panel">
      <q-card-section class="wa-heading">
        <div class="text-h6">WhatsApp experimental</div>
        <button class="btn" :disabled="busy || status.connection === 'sending'" @click="close">Fechar painel</button>
      </q-card-section>
      <q-card-section class="wa-body">
        <p>Integração não oficial. O WhatsApp pode restringir a conta. Use uma conta secundária.</p>
        <p role="status">{{ status.detail }} <span v-if="status.account">{{ status.account }}</span></p>
        <p v-if="status.lastError" role="alert" class="warning">
          <span v-if="status.lastError.message !== status.detail">{{ status.lastError.message }} </span>
          Fase {{ status.lastError.phase }}.
          <span v-if="status.lastError.code !== undefined">Código {{ status.lastError.code }}.</span>
          <span v-if="status.lastError.exitCode != null">Saída do auxiliar {{ status.lastError.exitCode }}.</span>
          <span v-if="status.lastError.signal">Sinal {{ status.lastError.signal }}.</span>
        </p>
        <p v-if="error" role="alert" class="warning">{{ error }}</p>

        <div v-if="status.canRecoverLock && status.connection === 'error'" class="wa-actions">
          <span>A liberação remove apenas o bloqueio local e preserva a sessão salva.</span>
          <button class="btn primary" :disabled="busy" @click="recoverLock">Liberar lock residual</button>
        </div>
        <template v-else-if="canConnect">
          <label class="wa-consent"><input v-model="consent" type="checkbox"> Aceito vincular ou reconectar minha conta usando esta integração experimental.</label>
          <button class="btn primary" :disabled="!consent || busy || (operation && status.send?.stage !== 'ready')" @click="connect">{{ status.savedSession ? 'Reconectar' : 'Vincular por QR' }}</button>
          <button v-if="canForget" class="btn" :disabled="busy || operation" @click="forgetConfirmation = true">Esquecer sessão local</button>
          <div v-if="canForget && forgetConfirmation" class="wa-actions">
            <span>Remover o vínculo salvo neste computador? Depois será preciso vincular por QR.</span>
            <button class="btn" :disabled="busy" @click="forgetConfirmation = false">Voltar</button>
            <button class="btn danger" :disabled="busy || operation" @click="forgetSession">Confirmar remoção local</button>
          </div>
        </template>
        <template v-if="pairing">
          <canvas v-if="status.qr" ref="canvas" class="wa-qr" role="img" aria-label="QR de pareamento do WhatsApp" />
          <p v-if="status.qr">No celular, abra Aparelhos conectados e toque em Conectar aparelho.</p>
          <button class="btn" :disabled="busy" @click="run({ action: 'disconnect', reason: 'pairing-cancel' })">Cancelar conexão</button>
        </template>
        <button class="btn" :disabled="busy || status.connection === 'sending' || (operation && !labEnabled)" :aria-expanded="labEnabled" @click="toggleLab">
          {{ labEnabled ? 'Sair do laboratório' : 'Laboratório de compatibilidade' }}
        </button>
        <label v-if="!labEnabled" class="wa-profile">
          Perfil de envio
          <select v-model="profileId" :disabled="busy || operation || preparing">
            <option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</option>
          </select>
        </label>
        <fieldset v-if="!labEnabled && isCustom" class="wa-custom" :disabled="busy || operation || preparing">
          <legend>Opções do perfil personalizado</legend>
          <label class="wa-profile">Tipo
            <select v-model="custom.type">
              <option value="animated">Animada</option>
              <option value="static">Estática</option>
            </select>
          </label>
          <label v-if="custom.type === 'animated'" class="wa-profile">Animação máxima (s)
            <input v-model.number="custom.animationSeconds" type="number" min="0.2" :max="MAX_CUSTOM_ANIMATION_SECONDS" step="0.1">
          </label>
          <label class="wa-profile">Áudio máximo (s)
            <input v-model.number="custom.audioSeconds" type="number" min="0.2" :max="MAX_CUSTOM_AUDIO_SECONDS" step="0.1">
          </label>
          <label class="wa-profile">WebP máximo (KB de 1.000 bytes)
            <input v-model.number="custom.webpKB" type="number" min="1" :max="MAX_CUSTOM_WEBP_KB" step="0.001">
          </label>
          <label class="wa-profile">Ogg máximo (KB de 1.000 bytes)
            <input v-model.number="custom.oggKB" type="number" min="1" :max="MAX_CUSTOM_OGG_KB" step="0.001">
          </label>
          <label class="wa-profile">Bitrate Opus
            <select v-model.number="custom.bitrateKbps">
              <option v-for="rate in CUSTOM_OPUS_BITRATES" :key="rate" :value="rate">
                {{ rate }} kbps{{ rate === 64 ? ' (padrão)' : ' (experimental)' }}
              </option>
            </select>
          </label>
          <label v-if="custom.type === 'animated'" class="wa-profile">FPS
            <select v-model.number="custom.fps">
              <option v-for="fps in CUSTOM_FPS" :key="fps" :value="fps">{{ fps }}</option>
            </select>
          </label>
          <label v-if="custom.type === 'animated'" class="wa-profile">Resolução interna
            <select v-model.number="custom.resolution">
              <option v-for="size in CUSTOM_RESOLUTIONS" :key="size" :value="size">{{ size }}×{{ size }}</option>
            </select>
          </label>
          <label class="wa-profile">Qualidade WebP (0–100)
            <input v-model.number="custom.quality" type="number" min="0" max="100" step="1">
          </label>
          <label class="wa-consent"><input v-model="custom.adaptive" type="checkbox"> Compressão adaptativa do WebP</label>
        </fieldset>
        <label v-if="!labEnabled && !isCustom" class="wa-profile">Motor de áudio
          <select v-model="audioProfile" :disabled="busy || preparing || status.connection === 'sending'">
            <option value="compatibility">Compatibilidade (padrão)</option>
            <option value="original">Original (legado)</option>
          </select>
        </label>
        <p v-if="!labEnabled && !isCustom && audioProfile === 'original'" class="warning">No iPhone testado, figurinhas geradas pelo motor Original falharam na reprodução de áudio.</p>
        <p v-if="!labEnabled && !isCustom" class="wa-note">Até {{ presetProfile.seconds }} s de corte · WebP até {{ presetProfile.webpBytes.toLocaleString('pt-BR') }} bytes.</p>
        <p v-if="!labEnabled && effectiveVariant" class="wa-note"><span v-if="isCustom">Motor Compatibilidade · </span>variante {{ effectiveVariant }}.</p>
        <p v-if="!labEnabled && effectiveVariant === null" class="warning">Variante padrão inválida em ZAPSTICKER_WIRE_VARIANT.</p>
        <p v-if="!labEnabled && presetProfile.experimental" class="wa-note">A aceitação pelo WhatsApp e a reprodução nos aparelhos não são garantidas.</p>
        <p v-if="!labEnabled && (isCustom ? custom.type === 'static' : presetProfile.static)" class="wa-note">Usa o primeiro quadro e mantém o áudio de todo o corte.</p>
        <div v-if="status.connection === 'connected'" class="wa-actions">
          <button class="btn" :disabled="busy" @click="run({ action: 'disconnect', reason: 'user-disconnect' })">Desconectar</button>
          <button class="btn danger" :disabled="busy || operation" @click="revocation = true">Revogar vínculo</button>
        </div>
        <button v-if="!labEnabled && canPrepareHere" class="btn primary"
          :disabled="busy || operation || preparing || Boolean(preparationReason) || effectiveVariant === null"
          @click="prepareCut">{{ status.connection === 'connected' ? 'Preparar corte selecionado' : 'Preparar corte offline' }}</button>
        <div v-if="revocation && status.connection === 'connected'" class="wa-actions">
          <span>Revogar este aparelho e remover a sessão local?</span>
          <button class="btn" @click="revocation = false">Voltar</button>
          <button class="btn danger" :disabled="busy" @click="revoke">Confirmar revogação</button>
        </div>
        <p class="wa-note">Você também pode desvincular o ZapSticker Studio pelo celular em Aparelhos conectados.</p>
        <p v-if="!labEnabled && preparationReason" class="wa-note">{{ preparationReason }}</p>

        <CompatibilityLab v-if="labEnabled" :status="status" :cut-reason="cutReason" :cut-duration="cutDuration" :cut-key="cutKey" :parent-busy="busy" @prepare="(profile, lab) => emit('prepare', profile, { lab })" />
        <section v-else-if="status.send && !status.send.labOptions" aria-label="Envio da figurinha">
          <p role="status">{{ status.send.detail }}</p>
          <template v-if="status.send.stage === 'ready' && status.send.summary">
            <video v-if="status.previewUrl" :src="status.previewUrl" controls playsinline aria-label="Prévia local do corte" class="wa-preview" />
            <p><strong>{{ status.send.summary.name }}</strong> · {{ directProfile(status.send.summary.profileId).name }}<span v-if="status.send.summary.experimental && !status.send.summary.animated"> (experimental)</span></p>
            <p v-if="status.send.summary.animated && status.send.summary.custom">
              Animada · {{ status.send.summary.frames }} quadros · FPS {{ status.send.summary.custom?.fps ?? status.send.summary.fps }} solicitado,
              {{ status.send.summary.fps }} no encoder, {{ status.send.summary.effectiveFps?.toFixed(2) }} medido
            </p>
            <p v-else-if="status.send.summary.animated">Animada · {{ status.send.summary.fps }} FPS</p>
            <p v-else>Estática · 1 quadro · FPS não se aplica</p>
            <p>Qualidade WebP {{ status.send.summary.custom?.quality ?? status.send.summary.quality }} solicitada · {{ status.send.summary.quality }} no encoder</p>
            <p v-if="preparedAudio">Motor {{ preparedAudio.profile === 'compatibility' ? 'Compatibilidade' : 'Original' }} · {{ preparedAudio.bitrateKbps }} kbps configurados<span v-if="status.send.summary.custom && preparedAudio.bitrateKbps !== 64"> (experimental)</span> · {{ preparedAudio.codec.toUpperCase() }} mono · {{ preparedAudio.sampleRateHz / 1000 }} kHz</p>
            <p v-if="preparedAudio">Variante {{ preparedAudio.variant }} · duração declarada {{ preparedAudio.wireSeconds }} s</p>
            <p>Ogg {{ format(status.send.summary.audioDuration) }} · WebP {{ format(status.send.summary.animationDuration) }}<template v-if="status.send.summary.animated"> · diferença {{ format(status.send.summary.avDelta) }}</template></p>
            <p>WebP {{ formatSize(status.send.summary.webpBytes) }}</p>
            <p>Ogg {{ formatSize(status.send.summary.audioBytes) }}</p>
            <p v-if="status.send.summary.custom && status.send.summary.animated">
              Resolução interna {{ status.send.summary.custom.resolution }} px solicitada · {{ status.send.summary.webpAttempts?.at(-1)?.resolution }} px efetiva · WebP 512×512
            </p>
            <details v-if="status.send.summary.webpAttempts?.length">
              <summary>{{ status.send.summary.webpAttempts.length }} tentativa(s) WebP · adaptativa {{ status.send.summary.custom?.adaptive ? 'ativada' : 'desativada' }}</summary>
              <ol>
                <li v-for="(attempt, index) in status.send.summary.webpAttempts" :key="index">
                  {{ attempt.fps ? `${attempt.fps} FPS · ${attempt.resolution} px internos` : 'Estática' }} · qualidade {{ attempt.quality }} · {{ formatSize(attempt.bytes) }} · {{ attemptLabels[attempt.outcome] }}
                </li>
              </ol>
            </details>
            <p v-if="status.account">Destino {{ status.account }}.</p>
            <p v-else>Conecte sua conta para confirmar o envio.</p>
            <button class="btn primary" :disabled="!canConfirm" @click="confirmSend">Confirmar envio para minha conta</button>
          </template>
          <button v-if="canCancel" class="btn" :disabled="busy" @click="run({ action: 'cancel' })">Cancelar preparação</button>
        </section>

        <details>
          <summary>Histórico local</summary>
          <p v-if="!history.length">Nenhuma operação registrada.</p>
          <ul v-else class="wa-history">
            <li v-for="(item, index) in history" :key="index">
              {{ new Date(item.date).toLocaleString('pt-BR') }} · {{ item.name }} · {{ format(item.duration) }} · {{ item.result }}
              <span v-if="item.profileId"> · {{ directProfile(item.profileId).name }}</span>
              <span v-if="item.metrics"> · animação {{ format(item.metrics.animationDuration) }} · áudio {{ format(item.metrics.audioDuration) }} · WebP {{ item.metrics.webpBytes }} bytes · Ogg {{ item.metrics.audioBytes }} bytes</span>
            </li>
          </ul>
          <button v-if="history.length" class="btn" :disabled="busy" @click="clearHistory">Limpar histórico</button>
        </details>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue';
import { assertDirectDuration, CUSTOM_FPS, CUSTOM_OPUS_BITRATES, CUSTOM_RESOLUTIONS, DEFAULT_CUSTOM_DIRECT_OPTIONS, DEFAULT_DIRECT_PROFILE,
  directProfile, MAX_CUSTOM_ANIMATION_SECONDS, MAX_CUSTOM_AUDIO_SECONDS, MAX_CUSTOM_OGG_KB, MAX_CUSTOM_WEBP_KB,
  type CustomDirectOptions, type DirectProfileId } from '../../../src/media/direct-profile.ts';
import type { WhatsAppCommand, WhatsAppHistory, WhatsAppView } from '../../../src/wa/contracts.ts';
import type { LabOptions } from '../../../src/wa/lab-contracts.ts';
import type { AudioProfile } from '../../../src/media/conversion-async.ts';
import CompatibilityLab from './CompatibilityLab.vue';

const props = defineProps<{ open: boolean; status: WhatsAppView; cutReason: string; cutDuration?: number; cutKey?: string; preparing?: boolean }>();
const emit = defineEmits<{ close: []; prepare: [profileId: DirectProfileId, options: { audioProfile: AudioProfile; custom?: CustomDirectOptions } | { lab: LabOptions }] }>();
const profileIds: DirectProfileId[] = ['conservative', 'experimental-10s', 'experimental-20s', 'static-audio', 'custom'];
const profileId = ref<DirectProfileId>(DEFAULT_DIRECT_PROFILE);
const custom = ref<CustomDirectOptions>({ ...DEFAULT_CUSTOM_DIRECT_OPTIONS });
const isCustom = computed(() => profileId.value === 'custom');
const audioProfile = ref<AudioProfile>('compatibility');
const selectedAudio = computed(() => isCustom.value ? 'compatibility' : audioProfile.value);
const effectiveVariant = computed(() => selectedAudio.value === 'compatibility' ? 'envelope134' : props.status.defaultVariant);
const preparedAudio = computed(() => props.status.send?.summary?.audioSettings);
const profiles = computed(() => profileIds.map((id) => directProfile(id, props.status.staticMaxSeconds)));
const presetProfile = computed(() => directProfile(profileId.value, props.status.staticMaxSeconds));
const canPrepareHere = computed(() => props.status.connection === 'connected' ||
  (isCustom.value && ['disconnected', 'error'].includes(props.status.connection)));
const attemptLabels = { ready: 'selecionada', budget: 'acima do orçamento', animation: 'animação ou duração inválida' };
const preparationReason = computed(() => {
  if (props.cutReason || props.cutDuration === undefined) return props.cutReason;
  try { assertDirectDuration(props.cutDuration, directProfile(profileId.value, props.status.staticMaxSeconds, isCustom.value ? custom.value : undefined)); }
  catch (error) { return error instanceof Error ? error.message : 'Duração inválida.'; }
  return '';
});
const consent = ref(false);
const labEnabled = ref(false);
const busy = ref(false);
const revocation = ref(false);
const forgetConfirmation = ref(false);
const error = ref('');
const history = ref<WhatsAppHistory[]>([]);
const canvas = ref<HTMLCanvasElement>();
const pairing = computed(() => ['connecting', 'waiting-qr'].includes(props.status.connection) && !props.status.detail.startsWith('Revogando'));
const canConnect = computed(() => ['error', 'disconnected'].includes(props.status.connection) ||
  props.status.canRestartWorker === true);
const canForget = computed(() => props.status.savedSession && ['error', 'disconnected'].includes(props.status.connection));
const operation = computed(() => ['preparing', 'validating', 'ready', 'uploading', 'relay', 'relayed'].includes(props.status.send?.stage ?? ''));
const canCancel = computed(() => props.status.connection !== 'sending' && ['preparing', 'validating', 'ready'].includes(props.status.send?.stage ?? ''));
const preparing = computed(() => props.preparing || ['preparing', 'validating'].includes(props.status.send?.stage ?? ''));
const canConfirm = computed(() => !busy.value && props.status.connection === 'connected' && props.status.send?.stage === 'ready' &&
  preparedAudio.value?.profile === selectedAudio.value);
watch(audioProfile, () => {
  if (!props.status.send?.labOptions && canCancel.value) void run({ action: 'cancel' });
}, { flush: 'sync' });
const format = (seconds: number) => seconds.toFixed(3) + ' s';
const formatSize = (bytes: number) => `${bytes.toLocaleString('pt-BR')} bytes · ${(bytes / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} KB · ${(bytes / 1024 ** 2).toLocaleString('pt-BR', { maximumFractionDigits: 6 })} MiB`;

watchEffect(() => {
  const element = canvas.value;
  const matrix = props.status.qr;
  if (!element || !matrix?.length) return;
  try {
    const scale = 4;
    element.width = element.height = (matrix.length + 8) * scale;
    const context = element.getContext('2d');
    if (!context) throw new Error();
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, element.width, element.height);
    context.fillStyle = '#000000';
    matrix.forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        if (row[x] === '1') context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
      }
    });
  } catch {
    const revision = props.status.revision;
    if (revision) void window.zapSticker.whatsapp({ action: 'qr-render-failed', revision }).catch(() => {
      error.value = 'Não foi possível renderizar o QR nem informar o auxiliar.';
    });
  }
}, { flush: 'post' });

async function run(command: WhatsAppCommand) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await window.zapSticker.whatsapp(command);
    if (Array.isArray(result)) history.value = result;
    return true;
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Falha na operação local.';
  } finally {
    busy.value = false;
  }
}
async function toggleLab() {
  const enabled = !labEnabled.value;
  if (await run({ action: 'enable-lab', enabled })) labEnabled.value = enabled;
}
async function connect() {
  if (!consent.value) return;
  forgetConfirmation.value = false;
  consent.value = false;
  await run({ action: 'connect', consent: true });
}
async function revoke() {
  revocation.value = false;
  await run({ action: 'logout', confirm: true });
}
async function forgetSession() {
  if (await run({ action: 'forget-session', confirm: true })) {
    consent.value = false;
    forgetConfirmation.value = false;
  }
}
async function recoverLock() {
  forgetConfirmation.value = false;
  await run({ action: 'recover-lock', confirm: true });
}
async function confirmSend() {
  const id = props.status.send?.summary?.id;
  if (id && canConfirm.value) await run({ action: 'send', id, confirm: true, audioProfile: selectedAudio.value });
}
function prepareCut() {
  emit('prepare', profileId.value, { audioProfile: selectedAudio.value, ...(isCustom.value && { custom: { ...custom.value } }) });
}
async function clearHistory() { await run({ action: 'clear-history' }); }
async function close() {
  if (busy.value || props.status.connection === 'sending') return;
  forgetConfirmation.value = false;
  if (pairing.value) await run({ action: 'disconnect', reason: 'panel-close' });
  if (labEnabled.value) {
    if (!await run({ action: 'enable-lab', enabled: false })) return;
    labEnabled.value = false;
  } else if (canCancel.value) await run({ action: 'cancel' });
  consent.value = false;
  revocation.value = false;
  emit('close');
}
async function refreshHistory() {
  const result = await window.zapSticker.whatsapp({ action: 'history' }).catch(() => undefined);
  if (Array.isArray(result)) history.value = result;
}
watch(() => [props.open, props.status.send?.stage], () => {
  if (props.open) void refreshHistory();
});
</script>

<style scoped>
.wa-panel { width: 490px; max-width: 92vw; }
.wa-heading, .wa-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.wa-heading { justify-content: space-between; }
.wa-body { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 10px; padding-top: 0; overflow-wrap: anywhere; }
.wa-body > * { min-width: 0; max-width: 100%; }
.wa-body p { margin: 0; }
.wa-consent { display: flex; gap: 7px; align-items: flex-start; }
.wa-profile { display: grid; gap: 4px; }
.wa-custom { display: flex; flex-wrap: wrap; gap: 10px; }
.wa-custom input[type='number'] { width: 9ch; }
.wa-qr { max-width: 100%; height: auto; image-rendering: pixelated; }
.wa-note { opacity: .85; font-size: .9em; }
.wa-preview { display: block; width: 180px; max-width: 100%; margin-bottom: 8px; background: black; }
.wa-history { max-height: 140px; overflow: auto; padding-left: 18px; }
</style>

