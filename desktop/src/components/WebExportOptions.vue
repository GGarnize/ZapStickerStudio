<template>
  <div class="field-grid">
    <label class="field full">Perfil de figurinha
      <select v-model="settings.profile">
        <option v-for="(label, id) in WEB_PROFILE_LABELS" :key="id" :value="id">{{ label }}</option>
      </select>
    </label>
    <label v-if="settings.profile !== 'experimental' && settings.profile !== 'official'" class="field full">Tipo visual
      <select v-model="settings.animated"><option :value="true">Animada</option><option :value="false">Estática</option></select>
    </label>
    <details v-if="settings.profile === 'experimental'" class="field full web-advanced">
      <summary>Configurações experimentais</summary>
      <div class="field-grid">
      <label class="field">Tipo visual
        <select v-model="settings.custom.type"><option value="animated">Animada</option><option value="static">Estática</option></select>
      </label>
      <label v-if="settings.custom.type === 'animated'" class="field">Animação (s) <input v-model.number="settings.custom.animationSeconds" type="number" min="0.2" max="60" step="0.001"></label>
      <label class="field">Áudio (s) <input v-model.number="settings.custom.audioSeconds" type="number" min="0.2" :max="settings.custom.type === 'static' ? 240 : 60" step="0.001"></label>
      <label v-if="settings.custom.type === 'animated'" class="field">FPS
        <select v-model.number="settings.custom.fps"><option v-for="value in CUSTOM_FPS" :key="value">{{ value }}</option></select>
      </label>
      <label class="field">WebP (KB) <input v-model.number="settings.custom.webpKB" type="number" min="1" max="2000" step="0.001"></label>
      <label class="field">Ogg (KB) <input v-model.number="settings.custom.oggKB" type="number" min="1" max="2097.152" step="0.001"></label>
      <label class="field">Opus (kbps)
        <select v-model.number="settings.custom.bitrateKbps"><option v-for="value in CUSTOM_OPUS_BITRATES" :key="value" :value="value">{{ value }}</option></select>
      </label>
      <label class="field">Resolução interna (px)
        <select v-model.number="settings.custom.resolution"><option v-for="value in CUSTOM_RESOLUTIONS" :key="value" :value="value">{{ value }}</option></select>
      </label>
      <label class="field">Qualidade <input v-model.number="settings.custom.quality" type="number" min="0" max="100" step="1"></label>
      <label class="full"><input v-model="settings.custom.adaptive" type="checkbox"> Compressão adaptativa</label>
      <p class="status field full">As durações começam no início do corte. Os padrões são 20 s para animação e áudio. Ajuste cada campo para cobrir o corte completo. O áudio estático pode chegar a 240 s. Cada KB equivale a 1.000 bytes.</p>
      <p class="warning field full">No Android testado, WebP acima de ~1 MiB pode falhar e o som pode parar perto de 30 s. O iPhone 11 tocou as amostras de 60 s por inteiro. Os 240 s foram verificados apenas offline. A reprodução varia entre clientes.</p>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { CUSTOM_FPS, CUSTOM_OPUS_BITRATES, CUSTOM_RESOLUTIONS } from '../../../src/media/direct-profile.ts';
import { WEB_PROFILE_LABELS, type WebExportSettings } from '../shared/web-profiles.ts';

const settings = defineModel<WebExportSettings>({ required: true });
</script>
