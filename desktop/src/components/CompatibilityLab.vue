<template>
  <section class="lab" aria-label="Laboratório de compatibilidade">
    <p>Integração não oficial. Use uma conta secundária e confirme cada mensagem. A prévia é local. O ACK registra aceitação do relay. Entrega e reprodução são observações manuais.</p>
    <div class="options">
      <label>Origem
        <select v-model="origin" :disabled="locked">
          <option value="B">Amostra B importada</option>
          <option value="A">Amostra A importada</option>
          <option value="local">Par WebP + Ogg autorizado</option>
          <option value="cut">Corte selecionado no projeto</option>
        </select>
      </label>
      <label>Experimento
        <select v-model="preset" :disabled="locked">
          <option v-for="id in presets" :key="id" :value="id">{{ id === 'custom' ? '' : id + ' · ' }}{{ LAB_PRESETS[id] }}</option>
        </select>
      </label>
      <label>Variante efetiva
        <select v-model="variant" :disabled="locked || preset !== 'custom'">
          <option v-for="id in LAB_VARIANTS" :key="id" :value="id">{{ id }}</option>
        </select>
      </label>
      <label v-if="origin === 'cut'">Perfil do corte
        <select v-model="profile" :disabled="locked">
          <option v-for="id in cutProfiles" :key="id" :value="id">{{ directProfile(id).name }}</option>
        </select>
      </label>
      <label v-if="origin === 'cut' && preset !== 'T14'">Perfil de áudio
        <select v-model="audioProfile" :disabled="locked">
          <option value="original">Original</option>
          <option value="compatibility">Compatibilidade · Coelho v0.5.0</option>
        </select>
      </label>
    </div>
    <p v-if="preset === 'T1'">T1 usa outro par completo. Uma diferença de reprodução pode envolver qualquer característica da mídia.</p>
    <p v-if="preset === 'T6'">T6 combina T2, T3, T4 e T5 para triagem. Execute primeiro os testes isolados.</p>
    <p v-if="preset === 'T7'">Remove apenas o campo 24 do StickerMessage. O WebP de B mantém seu EXIF.</p>
    <p v-if="preset === 'T8'">Perfil de referência. Omite o campo 24, remove o hash do EXIF e segue as mesmas regras para dimensões e duração no protobuf. T5 e T7 isolam os fatores principais.</p>
    <p v-if="preset === 'T13'">Importe o par original do Coelho com EXIF convencional.</p>
    <p v-if="preset === 'T14'">Usa o perfil de áudio Compatibilidade. Salve o par preparado para enviar pelo executor da referência.</p>
    <p v-if="preset === 'T15'">Importe os dois arquivos usados no T14 e confira os hashes antes de enviar pelo ZapSticker.</p>
    <p v-if="preset === 'custom'">Comparação exploratória. As variantes podem alterar mais de um campo.</p>
    <p v-if="cutBlock" role="status">{{ cutBlock }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <button class="btn" :disabled="locked || active || Boolean(cutBlock) || !canPrepare" @click="prepare">
      {{ origin === 'cut' ? 'Preparar corte localmente' : 'Selecionar WebP e Ogg e preparar' }}
    </button>
    <template v-if="send">
      <p role="status">{{ send.detail }}</p>
      <button v-if="cancelable" class="btn" :disabled="busy || parentBusy" @click="run({ action: 'cancel' })">Descartar preparação</button>
      <template v-if="send.stage === 'ready' && summary && lab">
        <strong>{{ summary.name }}</strong>
        <p>{{ lab.preset }} · {{ lab.origin }} · {{ lab.variant }} · {{ directProfile(summary.profileId).name }}</p>
        <p v-if="lab.origin === 'cut'">Áudio {{ lab.audioProfile === 'compatibility' ? 'Compatibilidade · Coelho v0.5.0' : 'Original' }}.</p>
        <div v-if="status.labPreview" class="preview">
          <img :src="status.labPreview.webp" alt="Prévia local da figurinha">
          <audio :src="status.labPreview.ogg" controls aria-label="Prévia local do áudio" />
        </div>
        <p>{{ lab.dimensions.width }} × {{ lab.dimensions.height }} · {{ lab.dimensions.frames }} quadros · VP8X {{ lab.webpFlags }}</p>
        <p>WebP {{ summary.webpBytes }} bytes / {{ summary.animationDuration.toFixed(3) }} s · Ogg {{ summary.audioBytes }} bytes / {{ summary.audioDuration.toFixed(3) }} s · diferença A/V {{ summary.avDelta.toFixed(3) }} s.</p>
        <p>EXIF {{ exifLabels[lab.exif] }}. WebP {{ lab.unchanged.webp ? 'idêntico byte a byte à origem' : 'com EXIF modificado' }}. Ogg idêntico byte a byte ao arquivo validado.</p>
        <details>
          <summary>Hashes SHA-256 e campos esperados no wire</summary>
          <dl>
            <dt>WebP de origem</dt><dd>{{ lab.input.webp }}</dd>
            <dt>WebP preparado</dt><dd>{{ lab.output.webp }}</dd>
            <dt>Ogg de origem e preparado</dt><dd>{{ lab.output.ogg }}</dd>
            <template v-if="lab.audioCommand">
              <dt>Comando de áudio com caminhos omitidos</dt><dd><code>ffmpeg {{ lab.audioCommand.join(' ') }}</code></dd>
            </template>
          </dl>
          <table>
            <thead><tr><th>Campo</th><th>Tipo</th><th>Valor</th><th>Frente ao T0</th></tr></thead>
            <tbody><tr v-for="field in previewFields" :key="field.path">
              <td>{{ field.path }}</td><td>{{ field.value === 'ausente' ? '—' : field.wire }}</td>
              <td>{{ field.value }}</td><td>{{ field.changed ? 'Alterado' : 'Igual' }}</td>
            </tr></tbody>
          </table>
        </details>
        <p v-if="baselineBlock" role="status">{{ baselineBlock }}</p>
        <p v-if="status.account">Destino {{ status.account }}.</p>
        <button v-if="status.labPreview" class="btn" :disabled="locked || stale" @click="run({ action: 'export-lab', id: summary.id })">Salvar par preparado</button>
        <p v-if="exportDirectory" role="status">Par salvo em <code>{{ exportDirectory }}</code></p>
        <button v-if="lab.preset !== 'T14'" class="btn primary" :disabled="!canSend" @click="confirmSend">Confirmar um envio para minha conta</button>
      </template>
    </template>
    <details>
      <summary>Resultados do laboratório ({{ records.length }})</summary>
      <p v-if="!records.length">Os registros aparecem após a preparação local.</p>
      <article v-for="entry in records" :key="entry.id">
        <strong>{{ entry.options.preset }} · {{ entry.options.origin }} · {{ entry.options.variant }}</strong>
        <p>{{ new Date(entry.date).toLocaleString('pt-BR') }} · {{ stageLabel(entry.stage) }}</p>
        <label>WhatsApp / iOS (versões)
          <input :value="entry.versions" maxlength="38" placeholder="2.26.0 / 26.1" @change="setVersions(entry, $event)">
        </label>
        <label v-for="device in devices" :key="device" class="device">
          {{ device }} · entrega observada
          <select v-model="entry.devices[device].delivery" @change="persist">
            <option v-for="value in deliveries" :key="value">{{ value }}</option>
          </select>
          Reprodução
          <select v-model="entry.devices[device].playback" @change="persist">
            <option v-for="value in playbacks" :key="value">{{ value }}</option>
          </select>
        </label>
      </article>
      <div v-if="records.length" class="actions">
        <button class="btn" @click="copyReport('Markdown')">Copiar Markdown</button>
        <button class="btn" @click="copyReport('JSON')">Copiar JSON</button>
      </div>
      <textarea v-if="report" :value="report" readonly aria-label="Relatório sanitizado copiável" @focus="($event.target as HTMLTextAreaElement).select()" />
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { assertDirectDuration, directProfile, type DirectProfileId } from '../../../src/media/direct-profile.ts';
import { LAB_PRESETS, LAB_VARIANTS, labPresetOrigin, sameLabOptions, type LabOptions, type LabOrigin, type LabPreset } from '../../../src/wa/lab-contracts.ts';
import type { WhatsAppCommand, WhatsAppView } from '../../../src/wa/contracts.ts';
import { devices, deliveries, playbacks, LAB_STORAGE_KEY, labReport, readLabHistory, recordLabAttempt, stageLabel, cleanVersions, compareLabFields, type LabAttempt } from '../shared/lab-history.ts';

const props = defineProps<{ status: WhatsAppView; cutReason: string; cutDuration?: number; cutKey?: string; parentBusy: boolean }>();
const emit = defineEmits<{ prepare: [profile: DirectProfileId, options: LabOptions] }>();
const cutProfiles: DirectProfileId[] = ['conservative', 'experimental-10s', 'experimental-20s'];
const exifLabels = { absent: 'ausente', 'without-hash': 'original sem sound-sha256', matched: 'com hash conferido', removed: 'com sound-sha256 removido' };
const origin = ref<LabOrigin>('B');
const preset = ref<LabPreset>('T0');
const variant = ref<LabOptions['variant']>('envelope134');
const profile = ref<DirectProfileId>('conservative');
const audioProfile = ref<NonNullable<LabOptions['audioProfile']>>('original');
const busy = ref(false);
const invalidating = ref(false);
const stale = ref(false);
const error = ref('');
const exportDirectory = ref('');
const report = ref('');
const records = ref(readLabHistory());
const send = computed(() => props.status.send?.labOptions ? props.status.send : undefined);
const summary = computed(() => send.value?.summary);
const lab = computed(() => summary.value?.lab);
const presets = computed(() => (Object.keys(LAB_PRESETS) as LabPreset[]).filter((id) =>
  id === 'custom' || id === 'T13' || id === 'T14' || id === 'T15' || labPresetOrigin(id) === origin.value));
const options = computed<LabOptions>(() => ({
  origin: origin.value, preset: preset.value, variant: preset.value === 'custom' ? variant.value : 'envelope134',
  ...(origin.value === 'cut' && { audioProfile: preset.value === 'T14' ? 'compatibility' : audioProfile.value }),
}));
const inPreparation = computed(() => ['preparing', 'validating'].includes(send.value?.stage ?? ''));
const cancelable = computed(() => props.status.connection !== 'sending' && (inPreparation.value || send.value?.stage === 'ready'));
const active = computed(() => cancelable.value || props.status.connection === 'sending');
const locked = computed(() => busy.value || props.parentBusy || invalidating.value || inPreparation.value || props.status.connection === 'sending');
const canPrepare = computed(() => ['connected', 'disconnected', 'error'].includes(props.status.connection));
const cutBlock = computed(() => {
  if (origin.value !== 'cut') return '';
  if (props.cutReason || props.cutDuration === undefined) return props.cutReason || 'Selecione um corte com áudio.';
  try { assertDirectDuration(props.cutDuration, directProfile(profile.value)); }
  catch (failure) { return (failure as Error).message; }
  return '';
});
const baseline = computed(() => records.value.find((item) => item.options.preset === 'T0' && item.media)?.media);
const previewFields = computed(() => lab.value ? compareLabFields(lab.value, baseline.value) : []);
const baselineBlock = computed(() => {
  const current = lab.value;
  if (current?.origin !== 'B' || current.preset === 'T0' || current.preset === 'custom') return '';
  if (!baseline.value) return 'Prepare T0 com o B original para conferir os mesmos hashes de origem.';
  return baseline.value.input.webp === current.input.webp && baseline.value.input.ogg === current.input.ogg
    ? '' : 'Os hashes divergem do T0 registrado. Selecione o mesmo par B.';
});
const canSend = computed(() => {
  const prepared = lab.value;
  return prepared?.preset !== 'T14' && send.value?.stage === 'ready' && !locked.value && !stale.value && !baselineBlock.value && props.status.connection === 'connected' &&
    prepared && sameLabOptions(prepared, options.value);
});

watch(origin, (value) => {
  if (labPresetOrigin(preset.value) === value) return;
  preset.value = value === 'B' ? 'T0' : value === 'A' ? 'T1' : 'custom';
  variant.value = 'envelope134';
}, { flush: 'sync' });
watch(preset, (value) => {
  const requiredOrigin = labPresetOrigin(value);
  if (requiredOrigin) {
    variant.value = 'envelope134';
    origin.value = requiredOrigin;
  }
}, { flush: 'sync' });
watch([options, profile, () => origin.value === 'cut' && props.cutKey], async () => {
  stale.value = true;
  if (!cancelable.value || invalidating.value) return;
  invalidating.value = true;
  if (!await run({ action: 'cancel' })) error.value = 'Preparação anterior bloqueada. Descarte-a antes de continuar.';
  invalidating.value = false;
}, { flush: 'sync' });
watch(send, (event) => {
  if (!event) return;
  if (recordLabAttempt(records.value, event)) persist();
}, { immediate: true, flush: 'sync' });

async function run(command: WhatsAppCommand) {
  if (busy.value || props.parentBusy) return false;
  busy.value = true;
  error.value = '';
  try {
    const result = await window.zapSticker.whatsapp(command);
    if (command.action === 'export-lab' && !Array.isArray(result)) exportDirectory.value = result.labExportDirectory ?? '';
    return true;
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Falha na operação local.';
    return false;
  } finally { busy.value = false; }
}
function prepare() {
  if (locked.value || active.value || cutBlock.value || !canPrepare.value) return;
  stale.value = false;
  exportDirectory.value = '';
  if (origin.value === 'cut') emit('prepare', profile.value, { ...options.value });
  else void run({ action: 'prepare-lab', options: { ...options.value } });
}
async function confirmSend() {
  const id = summary.value?.id;
  if (canSend.value && id) await run({ action: 'send', id, confirm: true, lab: { ...options.value } });
}
function persist() {
  report.value = '';
  try { localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(records.value)); }
  catch { error.value = 'Histórico disponível apenas nesta janela. Não foi possível salvar localmente.'; }
}
function setVersions(item: LabAttempt, event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  item.versions = cleanVersions(input.value.trim());
  input.value = item.versions;
  persist();
}
async function copyReport(format: 'Markdown' | 'JSON') {
  report.value = labReport(records.value, format);
  try { await navigator.clipboard.writeText(report.value); }
  catch { /* O campo de relatório continua selecionável. */ }
}
</script>

<style scoped>
.lab { display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; min-width: 0; gap: 9px; overflow-wrap: anywhere; }
.lab > *, .lab label, .device > * { min-width: 0; }
.lab p { margin: 0; }
.lab select, .lab input, .lab textarea { box-sizing: border-box; min-width: 0; width: 100%; background: #171c21; color: #edf2f7; border: 1px solid #49515a; padding: 5px; }
.lab label, .options, .device { display: grid; gap: 5px; }
.options { grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.options label:nth-child(2) { grid-column: 1 / -1; }
.lab .btn { white-space: normal; overflow-wrap: anywhere; }
.preview, .actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.preview img { width: 112px; height: 112px; object-fit: contain; background: #171c21; }
.preview audio { width: 235px; max-width: 100%; }
.lab table { width: 100%; table-layout: fixed; text-align: left; font-size: .85rem; }
.lab th:first-child { width: 34%; }
.lab th:nth-child(2) { width: 13%; }
.lab th, .lab td { padding: 4px; border-bottom: 1px solid #49515a; }
.lab dd { margin-left: 0; overflow-wrap: anywhere; font-size: .8rem; }
.lab article { border-top: 1px solid #49515a; margin-top: 8px; padding: 8px 0; }
.device { margin: 4px 0; grid-template-columns: repeat(auto-fit, minmax(min(100%, 125px), 1fr)); }
.lab textarea { display: block; width: 100%; min-height: 100px; }
</style>
