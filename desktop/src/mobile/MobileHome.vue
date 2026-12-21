<template>
  <main class="mobile-library">
    <header class="mobile-header">
      <div>
        <h1>{{ page === 'home' ? 'ZapSticker Studio' : 'Minhas figurinhas' }}</h1>
        <p v-if="page === 'home'">Crie figurinhas com som e organize seus pacotes.</p>
      </div>
      <button v-if="page === 'packages'" class="btn" :disabled="busy" @click="navigate('home')">Início</button>
    </header>
    <nav class="mobile-actions" aria-label="Ações">
      <button class="btn" :class="{ primary: page === 'home' }" :disabled="busy" @click="navigate('editor')">{{ page === 'home' ? 'Criar figurinha' : 'Abrir editor' }}</button>
      <button class="btn" :disabled="busy" @click="pickZip">Importar pacote</button>
      <button v-if="page === 'home'" class="btn" :disabled="busy" @click="navigate('packages')">Minhas figurinhas</button>
      <button v-else class="btn" :disabled="busy" @click="showNew = !showNew">Novo pacote</button>
    </nav>
    <input ref="picker" type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden @change="importFile">
    <p v-if="status" :role="failed ? 'alert' : 'status'" :class="failed ? 'warning' : 'status'">{{ status }}</p>

    <section v-if="incoming" class="panel mobile-panel">
      <h2>Salvar {{ incoming.media.length }} {{ incoming.media.length === 1 ? 'figurinha' : 'figurinhas' }}</h2>
      <p class="status">{{ incoming.animated ? 'Animadas' : 'Estáticas' }} · {{ WEB_PROFILE_LABELS[incoming.profile] }}</p>
      <details v-if="incomingIssues.length" class="warning" open>
        <summary>Requisitos pendentes para o WhatsApp Business</summary>
        <ul><li v-for="{ index, issues } in incomingIssues" :key="index">Figurinha {{ index + 1 }}. {{ issues?.join(' ') }}</li></ul>
      </details>
      <form class="mobile-form" @submit.prevent="saveIncoming">
        <label>Destino
          <select v-model="destination" :disabled="busy" required>
            <option value="" disabled>Escolha o destino</option>
            <option value="new">Criar novo pacote</option>
            <option v-for="pack in compatible" :key="pack.identifier" :value="pack.identifier">{{ pack.name }} · {{ pack.stickers.length }}/30</option>
          </select>
        </label>
        <label v-if="destination === 'new'">Nome <input v-model.trim="incomingName" maxlength="128" required :disabled="busy"></label>
        <button class="btn primary" :disabled="busy || !destination">Salvar no catálogo</button>
        <button type="button" class="btn" :disabled="busy" @click="closeIncoming">Cancelar</button>
      </form>
    </section>

    <section v-if="page === 'packages'" class="panel mobile-panel">
      <form v-if="showNew" class="mobile-form" @submit.prevent="makeDraft">
        <label>Nome do pacote <input v-model.trim="newName" maxlength="128" required :disabled="busy"></label>
        <label>Tipo visual
          <select v-model="newAnimated" :disabled="busy"><option :value="false">Estático</option><option :value="true">Animado</option></select>
        </label>
        <button class="btn primary" :disabled="busy">Criar pacote</button>
      </form>
      <label v-if="library.length">Pacote
        <select v-model="selectedId" :disabled="busy">
          <option value="">Selecione um pacote</option>
          <option v-for="pack in library" :key="pack.identifier" :value="pack.identifier">{{ pack.name }} · {{ pack.stickers.length }}/30</option>
        </select>
      </label>
      <p v-else class="status">Crie um pacote ou importe um ZIP para começar.</p>
      <template v-if="selected">
        <p class="status">{{ packStatus }} · {{ selected.animated_sticker_pack ? 'Animado' : 'Estático' }}</p>
        <div class="mobile-actions">
          <button class="btn primary" :disabled="busy || !selected.officialReady" @click="enablePack">Adicionar ao WhatsApp Business</button>
        </div>
        <form class="mobile-form" @submit.prevent="renamePack">
          <label>Nome do pacote <input v-model.trim="rename" maxlength="128" required :disabled="busy"></label>
          <button class="btn" :disabled="busy">Renomear</button>
          <button type="button" class="btn danger" :disabled="busy" @click="deletePack">Excluir pacote</button>
        </form>
        <details v-if="packIssues.length" class="warning">
          <summary>{{ packIssues.length }} de {{ selected.stickers.length }} figurinhas com restrições para importação oficial</summary>
          <p>Estas figurinhas podem ser usadas no catálogo local.</p>
          <ul>
            <li v-for="({ index, name, issues }) in packIssues" :key="index">{{ name || ('Figurinha ' + (index + 1)) }}. {{ issues?.join(' ') }}</li>
          </ul>
        </details>
        <ol class="mobile-stickers">
          <li v-for="(sticker, index) in selected.stickers" :key="sticker.image_file">
            <div class="mobile-sticker">
              <img v-if="thumbnails[sticker.image_file]" :src="thumbnails[sticker.image_file]" alt="" class="thumb">
              <span class="sticker-name">{{ sticker.name || ('Figurinha ' + (index + 1)) }} {{ sticker.emojis.join(' ') }}</span>
              <button class="btn" :disabled="busy" @click="showSticker(sticker, index)">Prévia</button>
              <button class="btn danger" :disabled="busy" @click="removeSticker(index)">Remover</button>
            </div>

            <div v-if="preview?.index === index" class="mobile-preview">
              <img :src="preview.image" :alt="`Figurinha ${index + 1}`">
              <audio v-if="preview.sound" :src="preview.sound" controls preload="metadata" aria-label="Som da figurinha" />
            </div>
          </li>
        </ol>
      </template>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { createPack, packs, prepareZip, saveLocalPack, type MobilePack, type MobileSticker } from './platform.ts';
import { destinationFits, type ImportPack } from './pack-zip.ts';
import { WEB_PROFILE_LABELS } from '../shared/web-profiles.ts';

const props = defineProps<{ page: 'home' | 'packages'; encodedUrl?: string }>();
const emit = defineEmits<{ navigate: [page: 'home' | 'editor' | 'packages']; persisted: [metrics: { validationMs: number; persistenceMs: number }] }>();
const picker = ref<HTMLInputElement>();
const library = ref<MobilePack[]>([]);
const selectedId = ref('');
const selected = computed(() => library.value.find((pack) => pack.identifier === selectedId.value));
const packIssues = computed(() => selected.value?.stickers.map(({ issues, name }, index) => ({ issues, name, index }))
  .filter(({ issues }) => issues?.length) ?? []);
const incoming = shallowRef<ImportPack>();
const compatible = computed(() => incoming.value ? library.value.filter((pack) => destinationFits(incoming.value!, pack)) : []);
const incomingIssues = computed(() => incoming.value?.media.map(({ issues }, index) => ({ issues, index })).filter(({ issues }) => issues?.length) ?? []);
const incomingName = ref('');
const incomingUrl = ref('');
const destination = ref('');
const rename = ref('');
const newName = ref('');
const newAnimated = ref(false);
const showNew = ref(false);
const busy = ref(false);
const failed = ref(false);
const status = ref('');
const savedUrl = ref('');
const preview = ref<{ index: number; image: string; sound?: string }>();
const thumbnails = ref<Record<string, string>>({});
const packStatus = computed(() => {
  const pack = selected.value;
  if (!pack) return '';
  const count = pack.stickers.length;
  const first = count + ' de 30 figurinhas.';
  if (pack.officialReady) return first + ' Pacote pronto para adicionar ao WhatsApp.';
  const countHint = ['', ' Faltam 2 para adicionar ao WhatsApp.', ' Falta 1 para adicionar ao WhatsApp.'][count] ?? '';
  const mediaHint = pack.stickers.some(({ issues }) => issues?.length) ? ' Confira o resumo das restrições.' : '';
  return first + countHint + mediaHint + (!countHint && !mediaHint ? ' O pacote ainda não atende aos requisitos oficiais.' : '');
});

watch([selected, () => props.page], async ([pack, page], _, onCleanup) => {
  let active = true;
  onCleanup(() => { active = false; });
  rename.value = pack?.name ?? '';
  preview.value = undefined;
  thumbnails.value = {};
  if (page !== 'packages' || !pack) return;
  for (const { image_file } of pack.stickers) {
    if (!active) break;
    const result = await packs.thumbnail({ id: pack.identifier, file: image_file }).catch(() => undefined);
    if (active && result) thumbnails.value[image_file] = 'data:image/png;base64,' + result.data;
  }
});

watch(() => [props.page, props.encodedUrl] as const, ([page, url]) => {
  if (page !== 'packages') return;
  void perform(async () => {
    await refresh();
    if (!url || url === savedUrl.value || url === incomingUrl.value) return;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Resultado da conversão indisponível.');
    await loadIncoming(await response.blob(), url);
  });
}, { immediate: true });

function clearStatus() { failed.value = false; status.value = ''; }
async function perform(operation: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  clearStatus();
  try { await operation(); }
  catch (error) {
    failed.value = true;
    status.value = error instanceof Error ? error.message : String(error);
  } finally { busy.value = false; }
}

async function refresh() { library.value = (await packs.list()).packs; }
function navigate(page: 'home' | 'editor' | 'packages') {
  clearStatus();
  if (page !== 'packages') closeIncoming();
  emit('navigate', page);
}
function pickZip() {
  clearStatus();
  closeIncoming();
  picker.value?.click();
}
function closeIncoming() {
  incoming.value = undefined;
  incomingUrl.value = '';
  destination.value = '';
}
async function loadIncoming(file: Blob, url = '') {
  const start = performance.now();
  const pack = await prepareZip(file);
  incoming.value = pack;
  incomingUrl.value = url;
  incomingName.value = pack.name;
  destination.value = '';
  validationMs.value = Math.round(performance.now() - start);
}
const validationMs = ref(0);

function importFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  void perform(async () => {
    await loadIncoming(file);
    await refresh();
    emit('navigate', 'packages');
  });
}

function saveIncoming() {
  const pack = incoming.value;
  const id = destination.value;
  if (!pack || !id) return;
  void perform(async () => {
    const target = library.value.find(({ identifier }) => identifier === id);
    if (id !== 'new' && !target) throw new Error('O pacote selecionado está indisponível.');
    const saved = await saveLocalPack({ ...pack, name: incomingName.value }, target);
    selectedId.value = saved.id;
    if (incomingUrl.value) savedUrl.value = incomingUrl.value;
    emit('persisted', { validationMs: validationMs.value, persistenceMs: saved.persistenceMs });
    closeIncoming();
    await refresh();
    status.value = 'Figurinhas salvas no catálogo.';
  });
}

function makeDraft() {
  void perform(async () => {
    selectedId.value = await createPack(newName.value, newAnimated.value);
    newName.value = '';
    showNew.value = false;
    await refresh();
    status.value = 'Pacote criado. Adicione figurinhas pelo editor ou importe um ZIP.';
  });
}

function renamePack() {
  void perform(async () => {
    await packs.edit({ id: selectedId.value, action: 'rename', name: rename.value });
    await refresh();
    status.value = 'Pacote renomeado.';
  });
}

function deletePack() {
  if (!window.confirm('Excluir este pacote do aplicativo?')) return;
  void perform(async () => {
    await packs.edit({ id: selectedId.value, action: 'delete' });
    selectedId.value = '';
    await refresh();
    status.value = 'Pacote excluído.';
  });
}

function removeSticker(index: number) {
  if (!window.confirm('Remover esta figurinha do pacote?')) return;
  void perform(async () => {
    await packs.edit({ id: selectedId.value, action: 'remove', index });
    await refresh();
    status.value = 'Figurinha removida.';
  });
}

function showSticker(sticker: MobileSticker, index: number) {
  if (preview.value?.index === index) { preview.value = undefined; return; }
  void perform(async () => {
    const id = selectedId.value;
    const image = await packs.preview({ id, file: sticker.image_file });
    const sound = sticker.sound_file && await packs.preview({ id, file: sticker.sound_file });
    preview.value = { index, image: 'data:image/webp;base64,' + image.data, sound: sound ? 'data:audio/ogg;base64,' + sound.data : undefined };
  });
}

function enablePack() {
  void perform(async () => {
    const { accepted } = await packs.enable({ id: selectedId.value });
    status.value = accepted ? 'O WhatsApp Business aceitou o pacote. Confira as figurinhas e os sons.' : 'Importação encerrada sem confirmação.';
  });
}
</script>

<style scoped>
.mobile-library {
  max-width: 760px;
  height: 100%;
  overflow-y: auto;
  margin: auto;
  color-scheme: dark;
  padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
}
.mobile-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }
h1 { font-size: 1.8rem; line-height: 1.2; margin: 12px 0; }
h2 { font-size: 1.3rem; line-height: 1.2; margin: 0 0 16px; }
.mobile-panel { padding: 16px; margin-top: 16px; }
.mobile-actions, .mobile-form, .mobile-sticker { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mobile-form { margin: 12px 0; align-items: end; }
label { display: grid; gap: 4px; min-width: 0; flex: 1 1 165px; }
input, select { width: 100%; padding: 8px; color: inherit; background: #171c27; border: 1px solid #495467; border-radius: 7px; }
.btn { min-height: 44px; }
.mobile-stickers { display: grid; gap: 12px; list-style: none; padding: 0; }
.mobile-stickers li { border-top: 1px solid #343e4f; padding-top: 10px; }
.sticker-name { flex: 1; min-width: 100px; overflow-wrap: anywhere; }
.thumb { width: 46px; height: 46px; object-fit: contain; }
.mobile-preview { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 8px; }
.mobile-preview img { width: 110px; height: 110px; object-fit: contain; }
.mobile-preview audio { max-width: 100%; }
</style>

