<template>
  <MobileHome v-if="mobile" v-show="mobilePage !== 'editor'"
    :page="mobilePage === 'editor' ? 'home' : mobilePage" :encoded-url="mobileEncodedUrl" @navigate="navigateMobile" @persisted="recordMobilePersistence" />
  <main v-show="!mobile || mobilePage === 'editor'" class="app" :class="{ 'web-editor': web, 'mobile-editor': mobile, 'simple-editor': simpleMode }" :style="layoutStyle">
    <header class="topbar">
      <div class="brand">ZapSticker Studio <small v-if="!simpleMode">{{ mobile ? 'Mobile · editor local' : web ? 'V5 · editor Web local' : 'V4 · editor local' }}</small></div>
      <button v-if="mobile" class="btn" :disabled="webBusy" @click="navigateMobile('home')">Início</button>
      <a v-if="web && !mobile" class="btn web-about" href="/sobre.html" target="_blank" rel="noopener">Sobre e privacidade</a>
      <nav v-if="web" class="editor-modes" aria-label="Modo do editor">
        <button class="btn" :class="{ 'simple-selected': simpleMode }" :aria-pressed="simpleMode"
          :disabled="webBusy" @click="switchEditor('simple')">Modo simples</button>
        <button class="btn" :class="{ 'simple-selected': !simpleMode }" :aria-pressed="!simpleMode"
          :disabled="webBusy" @click="switchEditor('advanced')">Editor avançado</button>
      </nav>
      <button v-if="!simpleMode || source" class="btn" :disabled="!!web && webBusy" @click="openVideo()">{{ simpleMode ? 'Trocar vídeo' : 'Abrir vídeo' }}</button>
      <span v-if="!simpleMode" class="path" :title="source?.sourcePath">{{ source?.displayName || 'Nenhuma origem' }}</span>
      <button v-if="!web" class="btn" @click="chooseOutput">Pasta de saída</button>
      <span v-if="!web" class="path output-path" :title="outputPath">{{ outputPath || 'Não escolhida' }}</span>
      <button v-if="!simpleMode" class="btn" :disabled="!!web && webBusy" @click="openProject()">Abrir projeto</button>
      <button v-if="!simpleMode" class="btn" :disabled="!source || (!!web && webBusy)" @click="saveProject">Salvar projeto</button>
      <div v-if="!mobile && !simpleMode" class="layout-options">
        <label>Painel lateral
          <select v-model="layout.side" class="btn" aria-label="Posição do painel lateral">
            <option value="left">À esquerda</option><option value="right">À direita</option>
          </select>
        </label>
        <button class="btn" @click="restoreLayout">Restaurar layout</button>
      </div>
      <div v-if="web && webNotice" class="warning web-notice" role="alert">
        <span>{{ webNotice }}</span>
        <button v-if="offerFiles" class="btn" :disabled="webBusy" @click="openVideo(true)">Procurar em Arquivos</button>
        <button class="btn" @click="webNotice = ''">Fechar aviso</button>
      </div>
    </header>

    <section ref="workspace" class="workspace" :class="{ 'side-left': layout.side === 'left', 'simple-empty': simpleMode && !source }">
      <section v-show="!simpleMode || source" class="panel preview-wrap">
        <div v-if="source" class="square" :class="(simpleMode ? simpleCut : selectedCut)?.framing.mode || 'fit'"
          :style="{ ...objectPosition, '--source-aspect': source.width / source.height }">
          <video
            ref="video"
            :src="playbackUrl"
            playsinline
            preload="metadata"
            @timeupdate="timeUpdate"
            @loadedmetadata="mediaLoaded"
            @canplay="mediaReady = true; mediaLoading = false"
            @waiting="mediaLoading = true"
            @playing="onPlaying"
            @pause="playing = false; stopPlaybackTracking()"
            @ended="onEnded"
            @error="mediaFailed"
          />
          <div v-if="mediaLoading" class="media-overlay">Preparando reprodução…</div>
          <div v-if="mediaError" class="media-overlay error">{{ mediaError }}<button class="btn" @click="retryPlayback">Tentar novamente</button></div>
        </div>
        <div v-else-if="web && !mobile" class="empty web-intro">
          <p>Crie figurinhas com som a partir dos seus vídeos. O editor é gratuito e processa os arquivos no navegador.</p>
          <p>Exporte um ZIP Oficial para importar no ZapSticker Studio Mobile para Android, em homologação. A entrega direta pelo portal está prevista para uma etapa futura.</p>
        </div>
        <div v-else class="empty">Abra um vídeo local para começar.<br>Os arquivos nunca são enviados para um backend.</div>
      </section>

      <SimpleCreation v-if="simpleMode" :source="source" :cut="simpleCut" :playing="playing" :ready="mediaReady"
        :include-audio="simpleAudio" :busy="webBusy" :progress="simpleProgress" :cancelling="cancellingSimple"
        v-model:duration-preset="simpleDurationPreset"
        @open="openVideo()" @range="updateSimpleRange" @frame="updateSimpleFraming" @audio="simpleAudio = $event"
        @preview="previewSimple" @create="exportSimple" @cancel="cancelSimple" />
      <div id="simple-result" ref="simpleResultPanel" v-show="simpleMode && simpleProgress?.webResult" class="simple-result panel" />

      <EditorSeparator v-if="!mobile" v-show="!simpleMode" axis="x" label="Largura do painel lateral" controls="editor-side"
        :min="limits.widthMin" :max="sideMax" :value="Math.min(layout.width, sideMax)"
        :direction="layout.side === 'left' ? 1 : -1" @change="layout.width = $event" />
      <aside v-show="!simpleMode" id="editor-side" class="side panel">
        <div class="cut-toolbar">
          <b>Cortes ({{ cuts.length }})</b><span class="spacer" />
          <button class="btn" :disabled="!source" @click="markCut">Novo</button>
          <button class="btn" :disabled="!selectedCut" @click="select()">Desselecionar</button>
          <button class="btn" :disabled="!selectedCut" @click="duplicate">Duplicar</button>
          <button class="btn danger" :disabled="!selectedCut" @click="removeCut">Excluir</button>
        </div>
        <div id="editor-cut-settings" ref="cutSettings" class="side-scroll">
          <p v-if="web && source" class="status">{{ source.displayName }} · {{ source.width }}×{{ source.height }} · {{ formatDuration(source.duration) }} · {{ source.videoCodec }}{{ source.audioCodec ? ' / ' + source.audioCodec : ' · sem áudio' }}</p>
          <div class="cuts">
            <button v-for="cut in cuts" :key="cut.id" class="cut" :aria-pressed="cut.id === selectedCutId" :class="{ active: cut.id === selectedCutId }" @click="select(cut.id)">
              <span><b>{{ cut.name }}</b><small>{{ formatTime(displayCut(cut).start) }} — {{ formatTime(displayCut(cut).end) }} · {{ formatDuration(displayCut(cut).end-displayCut(cut).start) }}</small></span>
              <span v-if="cutDurationNotice(displayCut(cut))" class="state" :title="cutDurationNotice(displayCut(cut))">{{ web ? 'Duração' : '> 5 s' }}</span>
            </button>
            <div v-if="!cuts.length" class="empty compact">Nenhum corte. Navegue no vídeo e clique em Novo.</div>
          </div>
          <div v-if="displaySelection" class="inspector field-grid">
            <label class="field full">Nome <input :value="textEdits.name ?? displaySelection.name" maxlength="100" @input="editText('name', $event)" @change="rename" @blur="delete textEdits.name"></label>
            <label class="field">{{ web ? 'Início (s)' : 'Início' }} <input :inputmode="web ? 'decimal' : undefined" :value="textEdits.start ?? edgeLabel(displaySelection.start)" @input="editText('start', $event)" @change="setTime('start', $event)" @blur="delete textEdits.start"></label>
            <label class="field">{{ web ? 'Fim (s)' : 'Fim' }} <input :inputmode="web ? 'decimal' : undefined" :value="textEdits.end ?? edgeLabel(displaySelection.end)" @input="editText('end', $event)" @change="setTime('end', $event)" @blur="delete textEdits.end"></label>
            <label class="field">Duração <input :class="{ invalid: source && !validInterval(displaySelection.start, displaySelection.end, source.duration), caution: !!cutDurationNotice(displaySelection) }" :value="formatDuration(displaySelection.end-displaySelection.start)" disabled></label>
            <label class="field">Enquadramento <select :value="displaySelection.framing.mode" @change="setFraming('mode', $event)"><option value="fit">Encaixar</option><option value="fill">Preencher</option></select></label>
            <p v-if="web && cutDurationNotice(displaySelection)" class="warning field full">{{ cutDurationNotice(displaySelection) }}</p>
            <div v-if="!web && exportFormat === 'package' && longCut(displaySelection)" class="warning field full">Pacote acima de 5 s é experimental. <button class="btn" @click="adjustFive">Ajustar para 5 s</button></div>
            <template v-if="displaySelection.framing.mode === 'fill'">
              <label class="field">Horizontal <input :value="displaySelection.framing.cropX" type="range" min="0" max="1" step="0.01" @input="previewFraming('cropX', $event)" @change="setFraming('cropX', $event)"></label>
              <label class="field">Vertical <input :value="displaySelection.framing.cropY" type="range" min="0" max="1" step="0.01" @input="previewFraming('cropY', $event)" @change="setFraming('cropY', $event)"></label>
            </template>
            <div v-if="source && !source.hasAudio" class="warning field full">A exportação exige uma origem com áudio.</div>
          </div>
          <div v-if="preparationWarnings.length" class="preparation-warnings">
            <b>Preparação parcial</b>
            <div v-for="(warning, index) in preparationWarnings" :key="`${warning.scope}-${index}`" class="warning-row">
              {{ warning.message }}
              <details v-if="warning.detail"><summary>Detalhes</summary><code>{{ warning.detail }}</code></details>
            </div>
            <button class="btn" :disabled="auxiliaryLoading || playbackLoading" @click="retryPreparation">Tentar recursos novamente</button>
          </div>
        </div>
        <EditorSeparator v-if="!mobile" axis="y" label="Divisão entre cortes e conversão" controls="editor-cut-settings editor-conversion"
          :min="limits.cutsMin" :max="limits.cutsMax" :value="layout.cuts" :units-per-pixel="splitScale"
          :step="3" @change="layout.cuts = $event" />
        <div id="editor-conversion" ref="conversionPanel" class="export-panel">
          <WebExportOptions v-if="web" v-model="webOptions" />
          <div class="controls compact-controls">
            <select v-if="!web" v-model="exportFormat" class="btn" aria-label="Formato de exportação" :disabled="Boolean(jobId) || startingExport">
              <option value="mp4">MP4 com áudio</option><option value="package">Pacote de figurinha V4</option><option value="zss">Pacote portátil .zss</option>
              <option value="official">WhatsApp oficial (ZIP intermediário)</option>
            </select>
            <button v-if="exportFormat !== 'official' || mobile" class="btn primary" :disabled="!canExport || (!!web && webBusy)" @click="exportCuts(false)">{{ mobile ? 'Converter selecionado' : 'Exportar selecionado' }}</button>
            <button class="btn primary" :disabled="!canExportAll || (!!web && webBusy)" @click="exportCuts(true)">{{ mobile ? 'Converter todos' : exportFormat === 'official' ? 'Exportar pacote ZIP' : 'Exportar todos' }}</button>
            <button v-if="jobId" class="btn danger" @click="cancelExport">Cancelar</button>
          </div>
          <div v-if="exportFormat === 'official'" class="field-grid">
            <label v-if="!mobile" class="field">Identificador <input v-model.trim="officialOptions.identifier" maxlength="128" placeholder="meu-pacote"></label>
            <label class="field">Nome do pacote <input v-model.trim="officialOptions.name" maxlength="128"></label>
            <label class="field">Autor <input v-model.trim="officialOptions.publisher" maxlength="128"></label>
            <label class="field">Tipo visual
              <select v-model="officialOptions.animated" class="btn">
                <option :value="false">Estático</option><option :value="true">Animado</option>
              </select>
            </label>
            <label class="field full">Emojis para os cortes (1 a 3, separados por espaços) <input v-model.trim="officialEmojis" maxlength="194"></label>
            <p v-if="mobile" class="status field full">Cortes de até 10 s. Salve o resultado em um pacote novo ou existente. A importação no WhatsApp exige de 3 a 30 figurinhas.</p>
            <p v-else class="status field full">Inclui todos os cortes (3 a 30, até 10 s cada). O primeiro quadro vira o ícone. O ZIP é intermediário e precisa de um app para a importação.</p>
          </div>
          <div v-if="exportFormat === 'zss'" class="field-grid">
            <label class="field">Orçamento WebP
              <select v-model="budgetChoice" class="btn">
                <option :value="500000">500.000 bytes</option>
                <option :value="1000000">1.000.000 bytes</option>
                <option value="custom">Personalizado</option>
                <option :value="null">Sem orçamento de saída</option>
              </select>
            </label>
            <label v-if="budgetChoice === 'custom'" class="field">Orçamento em bytes <input v-model.number="customBudget" type="number" min="1" max="33554432" step="1"></label>
            <label class="field">FPS <input v-model.number="portableOptions.fps" type="number" min="6" max="30" step="1"></label>
            <label class="field">Qualidade <input v-model.number="portableOptions.quality" type="number" min="0" max="100" step="1"></label>
            <label class="full"><input v-model="portableOptions.includeMp4" type="checkbox"> Incluir MP4 dentro do .zss</label>
            <p class="warning field full">Somente para exportação local e prévia. Compatibilidade com WhatsApp ainda não comprovada.</p>
          </div>
          <details v-if="mobile" class="status">
            <summary>Configuração avançada</summary>
            <label>Motor de conversão
              <select v-model="conversionEngine" :disabled="Boolean(jobId) || startingExport">
                <option value="auto">Automático</option>
                <option value="native">Nativo Android</option>
                <option value="wasm">WASM — Compatibilidade</option>
              </select>
            </label>
            <label v-if="conversionEngine !== 'wasm' && webOptions.profile !== 'official' && webOptions.profile !== 'experimental'">Modo de processamento nativo
              <select v-model="nativeMode" :disabled="Boolean(jobId) || startingExport">
                <option value="fast">Rápido · 10 FPS, interno 256 px</option>
                <option value="balanced">Equilibrado · 15 FPS, interno 512 px</option>
                <option value="quality">Qualidade máxima · 20 FPS, interno 512 px</option>
              </select>
            </label>
            <p v-if="conversionEngine !== 'wasm' && webOptions.profile === 'official'">Processamento automático conforme as regras oficiais de tamanho, duração e formato.</p>
            <p v-if="conversionEngine !== 'wasm' && webOptions.profile === 'experimental'">O perfil Experimental usa os valores das Configurações experimentais.</p>
          </details>
          <p v-if="exportEvent?.fallbackReason" class="warning" role="status">Motor nativo indisponível. {{ exportEvent.fallbackReason }} Usando WASM.</p>
          <section v-if="web && exportEvent?.state === 'running'" class="status web-progress" aria-label="Conversão local">
            <p role="status">Figurinha {{ exportEvent.index + 1 }} de {{ exportEvent.total }} · {{ exportEvent.detail }}</p>
            <p>Tempo decorrido {{ formatElapsed(conversionElapsed) }}<template v-if="exportEvent.engine"> · {{ ENGINE_LABELS[exportEvent.engine] }}</template> · Reaproveitados {{ exportEvent.reused ?? 0 }}</p>
            <label>Figurinhas concluídas
              <progress :value="exportEvent.completedCuts ?? 0" :max="exportEvent.total" />
            </label>
            <label v-if="exportEvent.stagePercent !== undefined">{{ exportEvent.detail.includes('tentativa') ? 'Progresso desta tentativa WebP' : 'Progresso desta etapa' }}<span v-if="exportEvent.stagePercent !== undefined"> · {{ exportEvent.stagePercent }}%</span>
              <progress :value="exportEvent.stagePercent" max="100" />
            </label>
          </section>
          <p v-if="web && exportEvent?.engine && exportEvent.state !== 'running'" class="status">
            {{ ENGINE_LABELS[exportEvent.engine] }} · {{ formatElapsed(exportEvent.elapsedMs ?? 0) }} · Reaproveitados {{ exportEvent.reused ?? 0 }}
          </p>
          <WebPerformanceReport v-if="web && exportEvent?.performance && !exportEvent.webResult" :metrics="exportEvent.performance" />
          <div v-if="exportEvent && !exportEvent.webResult && (!web || exportEvent.state !== 'running')" class="status" role="status"><span>{{ exportEvent.cutName }}: {{ exportEvent.detail }} ({{ exportEvent.percent }}%)</span><div class="progress"><span :style="{ width: `${exportEvent.percent}%` }" /></div><span v-if="exportEvent.error">{{ exportEvent.error }}</span></div>
          <p v-if="exportEvent?.portableSummary" class="status">
            WebP {{ exportEvent.portableSummary.bytes.toLocaleString('pt-BR') }} bytes · áudio {{ exportEvent.portableSummary.audioBytes.toLocaleString('pt-BR') }} bytes ·
            animação {{ formatDuration(exportEvent.portableSummary.duration) }} · áudio {{ formatDuration(exportEvent.portableSummary.audioDuration) }} ·
            {{ exportEvent.portableSummary.frames }} quadros · {{ exportEvent.portableSummary.fps }} FPS configurados · qualidade {{ exportEvent.portableSummary.quality }}
          </p>
          <Teleport v-if="web && exportEvent?.webResult" to="#simple-result" :disabled="!simpleMode">
            <WebExportResult v-show="!simpleMode || simpleProgress?.webResult" :key="exportEvent.jobId"
              :result="exportEvent.webResult" :mobile="mobile" @save-pack="saveMobileResult" @zip-saved="recordZipWrite" @create-another="openVideo()" />
          </Teleport>
          <div v-if="!web" class="wa-editor-action">
            <button class="btn" :disabled="waOperation" @click="openWhatsApp">WhatsApp experimental</button>
            <span v-if="waCutReason || waStatus.connection === 'unavailable'" class="status">{{ waCutReason || waStatus.detail }}</span>
            <span v-else-if="waOperation" class="status">{{ waStatus.send?.detail }}</span>
          </div>
          <div v-if="!web" class="export-footer">
            <button v-if="outputId" class="btn" @click="showOutput">Abrir saída</button>
            <button class="btn" @click="openWhatsApp">WhatsApp · {{ waLabel }}</button>
          </div>
        </div>
      </aside>
    </section>

    <section v-show="!simpleMode" class="playback-controls panel">
      <button class="btn primary" :disabled="!source || !mediaReady" @click="togglePlay">{{ playing ? 'Pausar' : 'Reproduzir' }}</button>
      <button v-if="!web || source?.frameTimes.length" class="btn" :disabled="!source || !source.frameTimes.length" title="Quadro anterior (←)" @click="step(-1)">◀ quadro</button>
      <button v-if="!web || source?.frameTimes.length" class="btn" :disabled="!source || !source.frameTimes.length" title="Próximo quadro (→)" @click="step(1)">quadro ▶</button>
      <span class="timecode">{{ formatTime(currentTime) }} / {{ formatTime(source?.duration || 0) }}</span>
      <input class="full-seek" :value="currentTime" type="range" min="0" :max="source?.duration || 0" step="any" :disabled="!source" aria-label="Posição no vídeo" @input="scrubPreview(Number(($event.target as HTMLInputElement).value), true)">
      <label>Volume <input v-model.number="preferences.volume" type="range" min="0" max="1" step="0.01" @input="syncVideo"></label>
      <button class="btn" :disabled="!source?.hasAudio" @click="preferences.muted = !preferences.muted; syncVideo()">{{ preferences.muted ? 'Ativar áudio' : 'Mudo' }}</button>
      <select v-model.number="preferences.rate" class="btn" @change="syncVideo"><option :value="0.5">0,5×</option><option :value="1">1×</option><option :value="1.5">1,5×</option><option :value="2">2×</option></select>
      <button class="btn" :class="{ primary: preferences.loop }" :disabled="!selectedCut" @click="preferences.loop = !preferences.loop">Loop do corte</button>
    </section>

    <section v-show="!simpleMode" id="editor-timeline" class="timeline-panel panel">
      <EditorSeparator v-if="!mobile" axis="y" label="Altura da timeline" controls="editor-timeline"
        :min="limits.timelineMin" :max="timelineMax" :value="Math.min(layout.timeline, timelineMax)" :direction="-1"
        @change="layout.timeline = $event" />
      <div class="timeline-head">
        <b>Timeline</b>
        <label>Zoom <input v-model.number="preferences.zoom" type="range" min="1" max="50" step="0.5"></label>
        <button class="btn" :disabled="preferences.zoom === 1" @click="preferences.zoom = 1">Encaixar vídeo</button>
        <span v-if="auxiliaryLoading">{{ web ? 'Preparando forma de onda e miniaturas…' : 'Gerando timestamps, waveform e miniaturas…' }}</span>
        <span v-else-if="source && web">
          {{ auxiliary?.waveform.length && auxiliary?.thumbnails.length ? 'Forma de onda e miniaturas disponíveis' : auxiliary?.waveform.length ? 'Forma de onda disponível' : auxiliary?.thumbnails.length ? 'Miniaturas disponíveis' : 'Ajuste os cortes em milissegundos' }}
        </span>
        <span v-else-if="source">{{ source.isVariableFrameRate ? 'VFR · timestamps reais' : source.frameTimes.length ? 'Timestamps reais carregados' : 'Seek contínuo; quadros indisponíveis' }}</span>
      </div>
      <div class="controls timeline-actions">
        <button class="btn" :disabled="!source" @click="markIn">Marcar início <span class="key-hint">[I]</span></button>
        <button class="btn" :disabled="!source" @click="markOut">Marcar fim <span class="key-hint">[O]</span></button>
        <button class="btn primary" :disabled="!source" @click="markCut">{{ pendingStart === undefined ? 'Iniciar corte' : 'Finalizar corte' }} <span class="key-hint">[C]</span></button>
        <button class="btn" :disabled="!selectedCut || !mediaReady" @click="playCut">Reproduzir corte <span class="key-hint">[L]</span></button>
        <button v-if="!web || pendingStart !== undefined" class="btn" :disabled="pendingStart === undefined" @click="pendingStart = undefined">Cancelar marcação <span class="key-hint">[Esc]</span></button>
        <button class="btn" :disabled="!undoStack.length || !!draft" @click="restoreHistory('undo')">Desfazer</button>
        <button class="btn" :disabled="!redoStack.length || !!draft" @click="restoreHistory('redo')">Refazer</button>
        <span v-if="pendingStart !== undefined" class="marking" role="status">Início marcado em {{ formatTime(pendingStart) }}</span>
      </div>
      <TimelineEditor
        v-if="source"
        :key="loadSequence"
        :duration="source.duration"
        :current-time="currentTime"
        :cut="selectedCut"
        :cuts="cuts"
        :draft="draft"
        :pending-start="pendingStart"
        :zoom="preferences.zoom"
        :waveform="auxiliary?.waveform || []"
        :thumbnails="auxiliary?.thumbnails || []"
        :frame-times="source.frameTimes"
        @seek="scrubPreview"
        @edit="previewEdit"
        @finish="finishEdit"
        @select="select"
      />
      <div v-else class="timeline-empty">A timeline aparecerá aqui assim que um vídeo for aberto.</div>
    </section>
  </main>
  <WhatsAppPanel v-if="!web" :open="waOpen" :status="waStatus" :cut-reason="waCutReason" :cut-duration="waCutDuration" :cut-key="waCutKey" :preparing="waPreparing" @close="waOpen = false" @prepare="prepareWhatsApp" />
  <q-dialog v-if="web" v-model="projectPicker">
    <div class="panel web-projects" aria-label="Projetos locais">
      <h2>Projetos locais</h2>
      <p v-if="!localProjects.length">Nenhum projeto salvo neste navegador.</p>
      <div v-for="item in localProjects" :key="item.id" class="web-project">
        <span>{{ item.name }} <small>{{ new Date(item.updated).toLocaleString('pt-BR') }} · {{ item.location }}</small></span>
        <button class="btn primary" :disabled="projectBusy" @click="openProject(item.id)">Abrir</button>
        <button class="btn danger" :disabled="projectBusy" @click="deleteProject(item.id)">Excluir projeto e mídia</button>
      </div>
      <p class="status">Os dados ficam neste navegador e podem ser removidos por ele.</p>
      <button class="btn" @click="projectPicker = false">Fechar</button>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Dialog, Notify } from 'quasar';
import WhatsAppPanel from './components/WhatsAppPanel.vue';
import type { LabOptions } from '../../src/wa/lab-contracts.ts';
import type { AudioProfile } from '../../src/media/conversion-async.ts';
import type { WhatsAppView } from '../../src/wa/contracts.ts';
import { assertDirectDuration, directProfile, type CustomDirectOptions, type DirectProfileId } from '../../src/media/direct-profile.ts';
import TimelineEditor from './components/TimelineEditor.vue';
import EditorSeparator from './components/EditorSeparator.vue';
import { editorLayoutLimits as limits, useEditorLayout } from './shared/editor-layout.ts';
import WebExportOptions from './components/WebExportOptions.vue';
import WebExportResult from './components/WebExportResult.vue';
import SimpleCreation from './components/SimpleCreation.vue';
import { changeSimpleRange, simpleCutFor, simpleWebSettings, SIMPLE_MIN_SECONDS, type SimpleDurationPreset } from './shared/simple-creation.ts';
import { desktopPlatform } from './shared/editor-platform.ts';
import { DEFAULT_WEB_EXPORT } from './shared/web-profiles.ts';
import { WebPlatform } from './web/platform.ts';
import MobileHome from './mobile/MobileHome.vue';
import WebPerformanceReport from './components/WebPerformanceReport.vue';
import { webDurationNotice } from './shared/web-profiles.ts';
import { MobileEditorPlatform } from './mobile/platform.ts';
import { ENGINE_LABELS, getEnginePreference, getNativeMode, setEnginePreference, setNativeMode } from './mobile/conversion.ts';
import { MediaAccessError, UNREADABLE_VIDEO } from './web/media-access.ts';
import type { ProjectListItem } from './web/projects.ts';
import type { AppStatus, AuxiliaryAssets, Cut, ExportProgress, ExportRequest, PlaybackAssets, PreparationWarning, ProjectDocument, SourceInfo } from './shared/contracts';
import { cutDto, cutFromRange, DEFAULT_PREFERENCES, duplicateCut, preferencesDto } from './shared/project';
import { snapTime } from './shared/timeline';
import { editorShortcut } from './shared/shortcuts';
import { assertPortableOptions, CONSERVATIVE_DURATION, DEFAULT_PACKAGE_LIMIT, DEFAULT_PORTABLE_OPTIONS, DURATION_EPSILON, exceedsConservativeDuration, validInterval } from '../../src/media/export-policy.ts';
import { assertOfficialDuration, assertOfficialOptions } from '../../src/media/official-whatsapp.ts';
import { formatTime } from '../../src/media/time.ts';

const mobile = __ZSS_MOBILE__;
const { layout, restoreLayout } = useEditorLayout();
const workspace = ref<HTMLElement>();
const cutSettings = ref<HTMLElement>();
const conversionPanel = ref<HTMLElement>();
const sideMax = ref(limits.widthMax);
const timelineMax = ref(limits.timelineMax);
const splitScale = ref(1);

const layoutStyle = computed(() => ({
  '--editor-sidebar': Math.min(layout.width, sideMax.value) + 'px',
  '--editor-timeline': Math.min(layout.timeline, timelineMax.value) + 'px',
  '--cut-share': layout.cuts + 'fr',
  '--conversion-share': (100 - layout.cuts) + 'fr',
}));

function measureLayout() {
  const width = workspace.value?.clientWidth || window.innerWidth;
  sideMax.value = Math.max(limits.widthMin, Math.min(limits.widthMax, Math.floor(width * 0.55), width - 260));
  timelineMax.value = Math.max(limits.timelineMin, Math.min(limits.timelineMax, Math.floor(window.innerHeight * 0.48)));
  const height = (cutSettings.value?.clientHeight ?? 0) + (conversionPanel.value?.clientHeight ?? 0);
  if (height > 0) splitScale.value = 100 / height;
}

let layoutObserver: ResizeObserver | undefined;
onMounted(() => {
  if (mobile) return;
  measureLayout();
  layoutObserver = new ResizeObserver(measureLayout);
  for (const element of [workspace.value, cutSettings.value, conversionPanel.value]) {
    if (element) layoutObserver.observe(element);
  }
  window.addEventListener('resize', measureLayout);
});
onBeforeUnmount(() => {
  layoutObserver?.disconnect();
  window.removeEventListener('resize', measureLayout);
});
const modeKey = 'zapsticker:editor-mode';
type EditorMode = 'simple' | 'advanced';
function preferredEditor(): EditorMode {
  try { return localStorage.getItem(modeKey) === 'advanced' ? 'advanced' : 'simple'; }
  catch { return 'simple'; }
}
const editorMode = ref<EditorMode>(__ZSS_ELECTRON__ ? 'advanced' : preferredEditor());
const simpleMode = computed(() => editorMode.value === 'simple');
const mobilePage = ref<'home' | 'editor' | 'packages'>(simpleMode.value ? 'editor' : 'home');
const mobileEncodedUrl = ref<string>();
const web = __ZSS_ELECTRON__ ? undefined : mobile ? new MobileEditorPlatform() : new WebPlatform();
const platform = web ?? (window.zapSticker ? desktopPlatform(window.zapSticker) : undefined);
const desktop = web ? undefined : window.zapSticker;
const webOptions = ref({ ...DEFAULT_WEB_EXPORT, profile: mobile ? 'official' as const : DEFAULT_WEB_EXPORT.profile, custom: { ...DEFAULT_WEB_EXPORT.custom } });
const projectPicker = ref(false);
const projectBusy = ref(false);
const webNotice = ref('');
const offerFiles = ref(false);
const localProjects = ref<ProjectListItem[]>([]);
const source = ref<SourceInfo>();
const auxiliary = ref<AuxiliaryAssets>();
const playback = ref<PlaybackAssets>();
const playbackUrl = ref('');
const video = ref<HTMLVideoElement>();
const cuts = reactive<Cut[]>([]);
const simpleCut = ref<Cut>();
const simpleDurationPreset = ref<SimpleDurationPreset>('custom');
let simpleCutPending = false;
const simpleAudio = ref(true);
const simpleResultPanel = ref<HTMLElement>();
const cancellingSimple = ref(false);
const selectedCutId = ref<string>();
const pendingStart = ref<number>();
const draft = ref<Cut>();
const framingDraft = ref<Cut>();
const textEdits = reactive<Partial<Record<'name' | 'start' | 'end', string>>>({});
const currentTime = ref(0);
const playing = ref(false);
const mediaReady = ref(false);
const mediaLoading = ref(false);
const mediaError = ref('');
const playbackLoading = ref(false);
const auxiliaryLoading = ref(false);
const preparationWarnings = ref<PreparationWarning[]>([]);
const outputId = ref<string>();
const outputPath = ref('');
const preferences = reactive(preferencesDto(DEFAULT_PREFERENCES));
const exportFormat = ref<'mp4' | 'package' | 'zss' | 'official'>(mobile ? 'official' : 'mp4');
const officialOptions = reactive({ identifier: '', name: mobile ? 'Minhas figurinhas' : '', publisher: mobile ? 'ZapSticker Studio' : '', animated: false });
const officialEmojis = ref('🎵');
const portableOptions = reactive({ ...DEFAULT_PORTABLE_OPTIONS });
const budgetChoice = ref<number | 'custom' | null>(DEFAULT_PORTABLE_OPTIONS.budget);
const customBudget = ref(750000);
const startingExport = ref(false);
const jobId = ref<string>();
const webBusy = computed(() => !!jobId.value || startingExport.value || projectBusy.value);
const exportEvent = ref<ExportProgress>();
const simpleJob = ref(false);
const simpleProgress = computed(() => simpleJob.value ? exportEvent.value : undefined);
const conversionElapsed = ref(0);
const conversionEngine = ref(mobile ? getEnginePreference() : 'auto');
const nativeMode = ref(mobile ? getNativeMode() : 'balanced');
watch(nativeMode, (value) => { if (mobile) setNativeMode(value); });
watch(conversionEngine, (value) => { if (mobile) setEnginePreference(value); });
watch(() => exportEvent.value?.state, (state, _, onCleanup) => {
  if (state !== 'running' || !web) return;
  const start = performance.now() - (exportEvent.value?.elapsedMs ?? 0);
  const tick = () => { conversionElapsed.value = Math.round(performance.now() - start); };
  tick();
  const timer = window.setInterval(tick, 250);
  onCleanup(() => window.clearInterval(timer));
});
const status = ref<AppStatus>();
const waOpen = ref(false);
const waStatus = ref<WhatsAppView>({ connection: 'disconnected', detail: 'Abra o painel para verificar a integração experimental.', savedSession: false });
const waLabel = computed(() => ({
  disconnected: 'Desconectado', unavailable: 'Indisponível', 'waiting-qr': 'Aguardando QR',
  connecting: 'Conectando', connected: 'Conectado', sending: 'Enviando', error: 'Erro',
})[waStatus.value.connection]);
const waOperation = computed(() => ['preparing', 'validating', 'ready', 'uploading', 'relay', 'relayed'].includes(waStatus.value.send?.stage ?? ''));
let removeWhatsAppStatus = () => {};
let outputChoice = false;
const waPreparing = ref(false);
const selectedCut = computed(() => cuts.find((cut) => cut.id === selectedCutId.value));
const displaySelection = computed(() => draft.value ?? framingDraft.value ?? selectedCut.value);
const displayCut = (cut: Cut) => draft.value?.id === cut.id ? draft.value : cut;
const objectPosition = computed(() => {
  const framing = (simpleMode.value ? simpleCut.value : displaySelection.value)?.framing;
  return framing?.mode === 'fill' ? { '--position': `${framing.cropX * 100}% ${framing.cropY * 100}%` } : {};
});
const longCut = (cut: Cut) => exceedsConservativeDuration(cut.end - cut.start);
const cutDurationNotice = (cut: Cut) => web
  ? webDurationNotice(webOptions.value, cut.end - cut.start)
  : longCut(cut) ? '> 5 s' : '';
const valid = (cut: Cut | undefined) => Boolean(cut && source.value && validInterval(cut.start, cut.end, source.value.duration));
const waCutReason = computed(() => {
  if (!source.value || !selectedCut.value) return 'Selecione um corte para enviar.';
  if (!source.value.hasAudio) return 'A origem precisa conter áudio.';
  if (draft.value || framingDraft.value || !valid(selectedCut.value)) return 'Conclua o ajuste do corte antes de enviar.';
  return '';
});
const waCutDuration = computed(() => selectedCut.value && selectedCut.value.end - selectedCut.value.start);
const waCutKey = computed(() => source.value && selectedCut.value && JSON.stringify([source.value.sourceId, cutDto(selectedCut.value)]));
const exportReady = computed(() => source.value?.hasAudio && !jobId.value && !startingExport.value && !draft.value);
const canExport = computed(() => Boolean(exportReady.value && valid(selectedCut.value)));
const canExportAll = computed(() => Boolean(exportReady.value && cuts.length && cuts.every(valid)));
watch(() => webOptions.value.profile, (profile) => { if (web) exportFormat.value = profile === 'official' ? 'official' : 'package'; });
type Snapshot = { cuts: Cut[]; selectedCutId?: string };
const undoStack = ref<Snapshot[]>([]);
const redoStack = ref<Snapshot[]>([]);
const snapshot = (): Snapshot => ({ cuts: cuts.map(cutDto), selectedCutId: selectedCutId.value });
let removeProgress = () => {};
const loadSequence = ref(0);
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let previewTime = 0;
let restorePlaybackTime: number | undefined;
let oneShotEnd: number | undefined;
let playbackFrame = 0;
let partialExport = false;

function notify(message: string, type: 'positive' | 'negative' | 'warning' = 'negative') {
  Notify.create({ message, type, ...(web ? { position: 'top' as const } : {}) });
}
function isAbort(error: unknown) { return error instanceof DOMException && error.name === 'AbortError'; }

function switchEditor(mode: EditorMode) {
  if (mode === editorMode.value || webBusy.value) return;
  video.value?.pause();
  clearPreview();
  oneShotEnd = undefined;
  editorMode.value = mode;
  try { localStorage.setItem(modeKey, mode); } catch { /* The current tab can still switch modes. */ }
  syncVideo();
  if (mode === 'advanced') {
    if (simpleCutPending && !cuts.length && simpleCut.value && valid(simpleCut.value)) insertCut(cutDto(simpleCut.value));
    simpleCutPending = false;
    if (source.value && !auxiliary.value && !auxiliaryLoading.value) void loadAuxiliary();
    void nextTick(measureLayout);
  } else if (simpleCut.value) seek(simpleCut.value.start);
}

function updateSimpleRange(field: 'start' | 'duration', value: number) {
  if (!source.value || !simpleCut.value || webBusy.value) return;
  video.value?.pause();
  oneShotEnd = undefined;
  simpleCut.value = changeSimpleRange(simpleCut.value, source.value.duration, field, value);
  seek(simpleCut.value.start);
}

function updateSimpleFraming(mode: Cut['framing']['mode']) {
  if (simpleCut.value && !webBusy.value) simpleCut.value.framing.mode = mode;
}

async function previewSimple() {
  if (playing.value) { video.value?.pause(); return; }
  await playRange(simpleCut.value);
}

async function activateSource(selected: SourceInfo | undefined, resetCuts: boolean) {
  const sequence = ++loadSequence.value;
  clearPreview();
  oneShotEnd = undefined;
  video.value?.pause();
  stopPlaybackTracking();
  pendingStart.value = undefined;
  draft.value = undefined;
  framingDraft.value = undefined;
  delete textEdits.name;
  delete textEdits.start;
  delete textEdits.end;
  restorePlaybackTime = undefined;
  undoStack.value = [];
  redoStack.value = [];
  source.value = selected;
  simpleDurationPreset.value = 'custom';
  simpleCut.value = selected ? simpleCutFor(selected.duration) : undefined;
  simpleCutPending = Boolean(selected && simpleMode.value && resetCuts);
  simpleAudio.value = Boolean(selected?.hasAudio);
  playback.value = undefined;
  auxiliary.value = undefined;
  playbackUrl.value = selected?.mediaUrl ?? '';
  preparationWarnings.value = [];
  currentTime.value = 0;
  mediaReady.value = false;
  mediaLoading.value = Boolean(selected);
  auxiliaryLoading.value = false;
  playbackLoading.value = false;
  mediaError.value = '';
  if (resetCuts) { cuts.splice(0, cuts.length); selectedCutId.value = undefined; }
  if (!selected) return;
  await nextTick();
  syncVideo();
  void loadPlayback(sequence);
  if (!simpleMode.value) void loadAuxiliary(sequence);
}
async function openVideo(fromFiles = false) {
  if (!platform || (web && webBusy.value)) return;
  if (web) projectBusy.value = true;
  try {
    const selected = web ? await web.pickVideo(fromFiles) : await platform.pickVideo();
    if (selected) {
      if (web) { exportEvent.value = undefined; webNotice.value = ''; }
      await activateSource(selected, true);
    }
  }
  catch (error) {
    if (web) {
      offerFiles.value = error instanceof MediaAccessError;
      const debug = new URLSearchParams(location.search).get('debugMedia') === '1' && error instanceof MediaAccessError;
      webNotice.value = message(error) + (debug ? ` Etapa: ${error.stage}.` : '');
    } else notify(message(error));
  }
  finally { if (web) projectBusy.value = false; }
}
async function loadPlayback(sequence = loadSequence.value) {
  if (!source.value) return;
  const sourceId = source.value.sourceId;
  playbackLoading.value = true;
  try {
    const result = await platform!.preparePlayback(sourceId);
    if (sequence !== loadSequence.value || source.value?.sourceId !== sourceId) return;
    playback.value = result;
    preparationWarnings.value.push(...result.warnings);
    if (result.mediaUrl !== playbackUrl.value) {
      restorePlaybackTime = currentTime.value;
      mediaReady.value = false; mediaLoading.value = true; playbackUrl.value = result.mediaUrl;
    }
    if (result.proxied) notify('Proxy local criado; os cortes continuam usando o tempo da fonte original.', 'positive');
  } catch (error) { if (!isAbort(error) && sequence === loadSequence.value) { mediaError.value = message(error); notify(mediaError.value); } }
  finally { if (sequence === loadSequence.value) playbackLoading.value = false; }
}
async function loadAuxiliary(sequence = loadSequence.value) {
  if (!source.value) return;
  const sourceId = source.value.sourceId;
  auxiliaryLoading.value = true;
  try {
    const result = await platform!.prepareAuxiliary(sourceId);
    if (sequence !== loadSequence.value || source.value?.sourceId !== sourceId) return;
    auxiliary.value = result;
    source.value.frameTimes = result.frameTimes;
    source.value.frameDurations = result.frameDurations;
    source.value.isVariableFrameRate = result.isVariableFrameRate;
    preparationWarnings.value.push(...result.warnings);
  } catch (error) { if (!isAbort(error) && sequence === loadSequence.value) preparationWarnings.value.push({ scope: 'frames', message: 'Recursos auxiliares indisponíveis; o vídeo continua editável.', detail: message(error) }); }
  finally { if (sequence === loadSequence.value) auxiliaryLoading.value = false; }
}
function retryPlayback() { mediaError.value = ''; mediaLoading.value = true; void loadPlayback(); }
function retryPreparation() { preparationWarnings.value = []; void loadPlayback(); void loadAuxiliary(); }
async function chooseOutput() {
  if (outputChoice || !desktop) return undefined;
  outputChoice = true;
  try {
    const value = await desktop.pickOutputFolder();
    if (value) { outputId.value = value.id; outputPath.value = value.displayPath; }
    return value;
  } finally { outputChoice = false; }
}
async function openWhatsApp() {
  waOpen.value = true;
  try {
    const result = await desktop!.whatsapp({ action: 'status' });
    if (!Array.isArray(result)) applyWhatsAppStatus(result);
  } catch (error) { notify(message(error)); }
}
function applyWhatsAppStatus(value: WhatsAppView) {
  if ((value.revision ?? 0) >= (waStatus.value.revision ?? 0)) waStatus.value = value;
}
async function prepareWhatsApp(profileId: DirectProfileId, options: { audioProfile: AudioProfile; custom?: CustomDirectOptions } | { lab: LabOptions }) {
  const lab = 'lab' in options;
  const custom = 'custom' in options ? options.custom : undefined;
  if (!waOpen.value || waPreparing.value || waCutReason.value || waOperation.value || (!lab && !custom && waStatus.value.connection !== 'connected') || !source.value || !selectedCut.value) return;
  waPreparing.value = true;
  try {
    assertDirectDuration(selectedCut.value.end - selectedCut.value.start, directProfile(profileId, waStatus.value.staticMaxSeconds, custom));
    await desktop!.whatsapp({ action: 'prepare', request: { sourceId: source.value.sourceId, cut: cutDto(selectedCut.value), profileId, ...options } });
    if (!waOpen.value) await desktop!.whatsapp({ action: 'cancel' });
  } catch (error) { notify(message(error)); }
  finally { waPreparing.value = false; }
}
function pushSnapshot(stack: Snapshot[], value: Snapshot) {
  stack.push(value);
  if (stack.length > 50) stack.shift();
}
function recordEdit() {
  pushSnapshot(undoStack.value, snapshot());
  redoStack.value = [];
}
function restoreHistory(direction: 'undo' | 'redo') {
  if (draft.value) return;
  const [from, to] = direction === 'undo' ? [undoStack.value, redoStack.value] : [redoStack.value, undoStack.value];
  const item = from.pop();
  if (!item) return;
  pushSnapshot(to, snapshot());
  cuts.splice(0, cuts.length, ...item.cuts.map(cutDto));
  select(item.selectedCutId);
}
function select(id?: string) {
  if (selectedCutId.value !== id) framingDraft.value = undefined;
  selectedCutId.value = id;
}
function insertCut(cut: Cut) { recordEdit(); cuts.push(cut); select(cut.id); }
function duplicate() {
  if (!selectedCut.value || draft.value) return;
  insertCut(duplicateCut(selectedCut.value, `${selectedCut.value.name} cópia`));
}
function removeCut() {
  const index = cuts.findIndex((cut) => cut.id === selectedCutId.value);
  if (index < 0 || draft.value) return;
  recordEdit();
  cuts.splice(index, 1);
  select(cuts[Math.min(index, cuts.length - 1)]?.id);
}
function replaceCut(value: Cut) {
  const index = cuts.findIndex((cut) => cut.id === value.id);
  const previous = cuts[index];
  if (!previous) return false;
  if (previous.name === value.name && previous.start === value.start && previous.end === value.end &&
    previous.framing.mode === value.framing.mode && previous.framing.cropX === value.framing.cropX && previous.framing.cropY === value.framing.cropY) return false;
  recordEdit();
  cuts[index] = cutDto(value);
  return true;
}
function markedTime(allowEof: boolean) {
  const media = source.value;
  if (!media) return undefined;
  const value = video.value?.currentTime ?? currentTime.value;
  // EOF is valid for O, but a new start must leave room for a positive range.
  if (!allowEof && value >= media.duration) return undefined;
  return snapTime(value, media.frameTimes, media.duration, 0, media.duration, allowEof);
}
function startMark() {
  const time = markedTime(false);
  if (time === undefined) { notify('Posicione o playhead antes do fim do vídeo para marcar o início.', 'warning'); return; }
  pendingStart.value = time;
}
function finishMark() {
  const start = pendingStart.value;
  const end = markedTime(true);
  if (start === undefined || end === undefined || end <= start) {
    notify('Marque o fim em um quadro posterior ao início.', 'warning');
    return;
  }
  let index = cuts.length + 1;
  const names = new Set(cuts.map((cut) => cut.name));
  while (names.has(`Corte ${index}`)) index++;
  insertCut(cutFromRange(start, end, `Corte ${index}`));
  pendingStart.value = undefined;
}
function markCut() {
  if (!source.value || draft.value) return;
  if (pendingStart.value === undefined) startMark();
  else finishMark();
}
function markIn() {
  if (!source.value || draft.value) return;
  if (pendingStart.value !== undefined || !selectedCut.value) startMark();
  else markEdge('start');
}
function markOut() {
  if (!source.value || draft.value) return;
  if (pendingStart.value !== undefined) finishMark();
  else if (selectedCut.value) markEdge('end');
  else notify('Marque um início ou selecione um corte.', 'warning');
}
function markEdge(side: 'start' | 'end') {
  const time = markedTime(side === 'end');
  if (time === undefined || !updateEdge(side, time)) notify('O início precisa ser anterior ao fim e estar dentro do vídeo.', 'warning');
}
function updateEdge(side: 'start' | 'end', time: number) {
  if (!source.value || !selectedCut.value || draft.value) return false;
  const updated = { ...cutDto(selectedCut.value), [side]: time };
  if (!validInterval(updated.start, updated.end, source.value.duration)) return false;
  if (replaceCut(updated)) scrubPreview(time, true);
  return true;
}
function seek(value: number) {
  if (!Number.isFinite(value)) return;
  const bounded = Math.max(0, Math.min(source.value?.duration ?? 0, value));
  currentTime.value = bounded;
  if (video.value && video.value.currentTime !== bounded) video.value.currentTime = bounded;
}
function clearPreview() { clearTimeout(previewTimer); previewTimer = undefined; }
function scrubPreview(time: number, final: boolean) {
  oneShotEnd = undefined;
  video.value?.pause();
  currentTime.value = time;
  previewTime = time;
  if (final) { clearPreview(); seek(time); }
  else if (previewTimer === undefined) {
    seek(time);
    previewTimer = setTimeout(() => { previewTimer = undefined; seek(previewTime); }, 45);
  }
}
function previewEdit(cut: Cut, time: number) {
  draft.value = cut;
  scrubPreview(time, false);
}
function finishEdit(cancelled: boolean) {
  const value = draft.value;
  draft.value = undefined;
  clearPreview();
  if (!value) return;
  if (cancelled) { currentTime.value = video.value?.currentTime ?? currentTime.value; return; }
  replaceCut(value);
  seek(previewTime);
}
async function togglePlay() {
  if (!video.value || !source.value) return;
  oneShotEnd = undefined;
  if (!video.value.paused) { video.value.pause(); return; }
  if (preferences.loop && pendingStart.value === undefined && selectedCut.value && valid(selectedCut.value) &&
    (video.value.currentTime < selectedCut.value.start || video.value.currentTime >= selectedCut.value.end)) seek(selectedCut.value.start);
  try { await video.value.play(); playing.value = true; mediaError.value = ''; }
  catch (error) { playing.value = false; mediaError.value = `Não foi possível reproduzir: ${message(error)}`; notify(mediaError.value); }
}
async function playCut() {
  await playRange(selectedCut.value);
}
async function playRange(cut?: Cut) {
  if (!video.value || !mediaReady.value || !cut || !valid(cut)) return;
  clearPreview();
  const { start, end } = cut;
  oneShotEnd = end;
  seek(start);
  try { await video.value.play(); }
  catch (error) { oneShotEnd = undefined; notify(message(error)); }
}
function onPlaying() {
  playing.value = true;
  mediaLoading.value = false;
  stopPlaybackTracking();
  playbackFrame = requestAnimationFrame(trackPlayback);
}
function stopPlaybackTracking() { cancelAnimationFrame(playbackFrame); playbackFrame = 0; }
function trackPlayback() {
  timeUpdate();
  if (video.value && !video.value.paused && !video.value.ended) playbackFrame = requestAnimationFrame(trackPlayback);
}
function timeUpdate() {
  if (!video.value || (!simpleMode.value && draft.value) || previewTimer !== undefined) return;
  currentTime.value = video.value.currentTime;
  if (oneShotEnd !== undefined && currentTime.value >= oneShotEnd) {
    const end = oneShotEnd;
    video.value.pause();
    oneShotEnd = undefined;
    seek(end);
    return;
  }
  if (!simpleMode.value && !video.value.paused && !video.value.ended && oneShotEnd === undefined && preferences.loop && pendingStart.value === undefined &&
    selectedCut.value && valid(selectedCut.value) && currentTime.value >= selectedCut.value.end) seek(selectedCut.value.start);
}
function onEnded() {
  playing.value = false;
  stopPlaybackTracking();
  const wasOneShot = oneShotEnd !== undefined;
  oneShotEnd = undefined;
  if (!simpleMode.value && !wasOneShot && preferences.loop && pendingStart.value === undefined && selectedCut.value && valid(selectedCut.value)) {
    seek(selectedCut.value.start);
    void video.value?.play().catch((error) => { mediaError.value = message(error); });
  }
}
function step(direction: -1 | 1) {
  const media = source.value;
  if (!media?.frameTimes.length) { notify('Os timestamps reais dos quadros ainda não estão disponíveis.', 'warning'); return; }
  const time = video.value?.currentTime ?? currentTime.value;
  const edge = time + direction * 0.000001;
  const next = direction > 0
    ? snapTime(edge, media.frameTimes, media.duration, edge)
    : snapTime(edge, media.frameTimes, media.duration, 0, edge, false);
  scrubPreview(next ?? (direction > 0 ? media.duration : 0), true);
}
function syncVideo() {
  if (!video.value) return;
  video.value.volume = simpleMode.value ? 1 : preferences.volume;
  video.value.muted = simpleMode.value ? !simpleAudio.value : preferences.muted;
  video.value.playbackRate = simpleMode.value ? 1 : preferences.rate;
}
watch(simpleAudio, syncVideo);
function mediaLoaded() {
  mediaReady.value = true;
  mediaLoading.value = false;
  if (restorePlaybackTime !== undefined) { seek(restorePlaybackTime); restorePlaybackTime = undefined; }
  syncVideo();
}
function mediaFailed() {
  const native = video.value?.error;
  mediaReady.value = false;
  mediaLoading.value = false;
  if (web) {
    web.reportPreviewError(native);
    if (native?.code === MediaError.MEDIA_ERR_NETWORK) {
      offerFiles.value = true;
      webNotice.value = UNREADABLE_VIDEO;
      mediaError.value = 'A prévia perdeu acesso ao vídeo.';
    } else {
      mediaError.value = 'Não foi possível reproduzir o vídeo. Experimente um MP4 com H.264 e AAC.';
    }
  } else mediaError.value = `Falha ao carregar a mídia${native?.message ? `: ${native.message}` : '.'}`;
}
const edgeLabel = (seconds: number) => web ? seconds.toFixed(3) : formatTime(seconds);
function editText(field: 'name' | 'start' | 'end', event: Event) {
  textEdits[field] = (event.target as HTMLInputElement).value;
}
function setTime(side: 'start' | 'end', event: Event) {
  const input = event.target as HTMLInputElement;
  const old = selectedCut.value?.[side];
  if (old === undefined || !source.value || draft.value) return;
  try {
    if (input.value === edgeLabel(old)) return;
    const raw = input.value.trim();
    const value = web && /^\d+(?:[.,]\d{1,3})?$/.test(raw) ? Number(raw.replace(',', '.')) : parseTime(raw);
    if (value > source.value.duration) throw new Error('Tempo fora do vídeo.');
    // Campos numéricos permitem manter ou informar um tempo preciso, inclusive uma borda fora da grade VFR.
    if (!updateEdge(side, value)) throw new Error('Intervalo inválido.');
  } catch (error) {
    notify(message(error));
    input.value = edgeLabel(old);
  }
}
function rename(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!selectedCut.value || draft.value) return;
  const name = input.value.trim();
  if (!name) { input.value = selectedCut.value.name; notify('Informe um nome para o corte.', 'warning'); return; }
  input.value = name;
  replaceCut({ ...cutDto(selectedCut.value), name });
}
function setFraming(field: 'mode' | 'cropX' | 'cropY', event: Event) {
  framingDraft.value = undefined;
  if (!selectedCut.value || draft.value) return;
  const value = (event.target as HTMLInputElement).value;
  const cut = cutDto(selectedCut.value);
  if (field === 'mode') cut.framing.mode = value === 'fill' ? 'fill' : 'fit';
  else cut.framing[field] = Number(value);
  replaceCut(cut);
}
function previewFraming(field: 'cropX' | 'cropY', event: Event) {
  if (!selectedCut.value || draft.value) return;
  const cut = cutDto(selectedCut.value);
  cut.framing[field] = Number((event.target as HTMLInputElement).value);
  framingDraft.value = cut;
}
function adjustFive() {
  if (selectedCut.value) updateEdge('end', selectedCut.value.start + CONSERVATIVE_DURATION);
}
function projectDocument(): ProjectDocument {
  return { schemaVersion: 1, sourcePath: source.value?.sourcePath || '', outputPath: outputPath.value || undefined,
    selectedCutId: selectedCutId.value, cuts: cuts.map(cutDto), preferences: preferencesDto(preferences),
    ...(web ? { web: {
      export: { ...webOptions.value, custom: { ...webOptions.value.custom } },
      official: { ...officialOptions, emojis: officialEmojis.value.split(/\s+/) },
    } } : {}) };
}
async function saveProject() {
  if (!platform || (web && webBusy.value)) return;
  if (web) projectBusy.value = true;
  try {
    const saved = await platform.saveProject(projectDocument());
    if (saved) { webNotice.value = ''; notify('Projeto salvo localmente.', 'positive'); }
  } catch (error) {
    if (web) {
      offerFiles.value = false;
      webNotice.value = `O projeto não pôde ser salvo. Você pode continuar editando e exportando nesta aba. ${message(error)}`;
    } else notify(message(error));
  }
  finally { if (web) projectBusy.value = false; }
}
async function openProject(id?: string) {
  if (!platform || (web && webBusy.value)) return;
  if (web) projectBusy.value = true;
  try {
    if (web && !id) {
      localProjects.value = await web.projects.list();
      projectPicker.value = true;
      return;
    }
    const value = web ? await web.openProject(id) : await platform.openProject();
    if (!value) return;
    if (web) {
      projectPicker.value = false;
      exportEvent.value = undefined;
      const saved = value.document.web;
      webOptions.value = saved?.export ?? { ...DEFAULT_WEB_EXPORT, custom: { ...DEFAULT_WEB_EXPORT.custom } };
      Object.assign(officialOptions, { identifier: '', name: '', publisher: '', animated: false }, saved?.official);
      officialEmojis.value = saved?.official.emojis.join(' ') || '🎵';
    }
    cuts.splice(0, cuts.length, ...value.document.cuts.map(cutDto));
    Object.assign(preferences, preferencesDto(value.document.preferences));
    select(value.document.selectedCutId && cuts.some((cut) => cut.id === value.document.selectedCutId) ? value.document.selectedCutId : undefined);
    outputPath.value = value.document.outputPath || '';
    outputId.value = 'outputId' in value ? value.outputId as string | undefined : undefined;
    await activateSource(value.source, false);
    if (value.sourceMissing && desktop) {
      const sequence = loadSequence.value;
      const relocated = await desktop.relocateSource(value.projectPath);
      if (sequence !== loadSequence.value) return;
      if (relocated) await activateSource(relocated, false);
      else notify('Fonte não localizada; o projeto foi aberto sem mídia.', 'warning');
    }
  } catch (error) { notify(message(error)); }
  finally { if (web) projectBusy.value = false; }
}
function deleteProject(id: string) {
  if (!web || projectBusy.value) return;
  Dialog.create({ title: 'Excluir projeto e mídia local?', message: 'O arquivo original fora do navegador permanece no dispositivo.',
    ok: { label: 'Excluir' }, cancel: { label: 'Voltar' } }).onOk(async () => {
    projectBusy.value = true;
    try {
      if (await web.removeProject(id)) {
        exportEvent.value = undefined;
        await activateSource(undefined, true);
      }
      localProjects.value = await web.projects.list();
    }
    catch (error) { notify(message(error)); }
    finally { projectBusy.value = false; }
  });
}
function confirmExperimental(limit: number) {
  return new Promise<boolean>((resolve) => {
    Dialog.create({
      title: 'Exportar pacote experimental?',
      message: `Este pacote inclui corte acima de 5 s. O teto de processamento local é ${limit} s. A compatibilidade com WhatsApp não foi confirmada.`,
      ok: { label: 'Exportar pacote' }, cancel: { label: 'Voltar' }
    }).onOk(() => resolve(true)).onDismiss(() => resolve(false));
  });
}
async function exportCuts(all: boolean) {
  if (!platform || !(all ? canExportAll.value : canExport.value) || !source.value || (web && webBusy.value)) return;
  const sourceId = source.value.sourceId;
  const sequence = loadSequence.value;
  const selected = (all ? cuts : [selectedCut.value!]).map(cutDto);
  let profile: ExportRequest['profile'] = web ? (webOptions.value.profile === 'official' ? 'official' : 'package') : exportFormat.value;
  startingExport.value = true;
  try {
    const portable = profile === 'zss'
      ? { ...portableOptions, budget: budgetChoice.value === 'custom' ? customBudget.value : budgetChoice.value }
      : undefined;
    if (profile === 'zss') assertPortableOptions(portable);
    if (web) {
      const incompatible = selected.find(cut => cutDurationNotice(cut));
      if (incompatible) throw new Error(cutDurationNotice(incompatible));
    }
    const official = profile === 'official'
      ? { ...officialOptions, emojis: officialEmojis.value.split(/\s+/) }
      : undefined;
    if (profile === 'official') {
      if (mobile && official) official.identifier = 'meu-pacote';
      assertOfficialOptions(official, selected.length, mobile);
      for (const cut of selected) assertOfficialDuration(cut.end - cut.start);
    }
    const targetId = web ? (mobile ? 'mobile' : 'download') : outputId.value ?? (await chooseOutput())?.id;
    if (!targetId || sequence !== loadSequence.value) return;
    if (!web && profile === 'package' && selected.some(longCut)) {
      const limit = status.value?.packageLimit ?? DEFAULT_PACKAGE_LIMIT;
      if (selected.some((cut) => cut.end - cut.start > limit + DURATION_EPSILON)) throw new Error(`O pacote excede o teto operacional de ${limit} s. Escolha MP4 ou ajuste o corte.`);
      if (!await confirmExperimental(limit) || sequence !== loadSequence.value) return;
      profile = 'experimental-package';
    }
    const settings = web ? { ...webOptions.value, animated: official?.animated ?? webOptions.value.animated, custom: { ...webOptions.value.custom } } : undefined;
    await startExportRequest({ sourceId, outputId: targetId, cuts: selected, profile, portable, official, web: settings });
  } catch (error) { notify(message(error)); }
  finally { startingExport.value = false; }
}
async function startExportRequest(request: ExportRequest) {
  if (!platform) return;
  exportEvent.value = undefined;
  simpleJob.value = Boolean(request.simple);
  partialExport = false;
  const result = await platform.startExport(request);
  jobId.value = result.jobId;
  const earlyEvent = exportEvent.value as ExportProgress | undefined;
  if (earlyEvent?.jobId === result.jobId) handleExportProgress(earlyEvent);
}

async function exportSimple() {
  const media = source.value;
  const cut = simpleCut.value;
  if (!web || !media || !cut || !valid(cut) || cut.end - cut.start < SIMPLE_MIN_SECONDS - DURATION_EPSILON || webBusy.value) return;
  video.value?.pause();
  startingExport.value = true;
  try {
    await startExportRequest({
      sourceId: media.sourceId, outputId: mobile ? 'mobile' : 'download', cuts: [cutDto(cut)],
      profile: 'package', web: simpleWebSettings(cut.end - cut.start), simple: { includeAudio: media.hasAudio && simpleAudio.value },
    });
  } catch (error) { webNotice.value = message(error); }
  finally { startingExport.value = false; }
}

async function cancelSimple() {
  if (!jobId.value || cancellingSimple.value) return;
  cancellingSimple.value = true;
  try { await platform?.cancelExport(jobId.value); }
  catch (error) { cancellingSimple.value = false; webNotice.value = message(error); }
}

async function cancelExport() { if (jobId.value) await platform?.cancelExport(jobId.value).catch((error) => notify(message(error))); }
async function showOutput() { if (outputId.value) await desktop?.showOutput(outputId.value).catch((error) => notify(message(error))); }
function navigateMobile(page: 'home' | 'editor' | 'packages') {
  if (page !== 'editor') {
    video.value?.pause();
    document.querySelectorAll<HTMLAudioElement>('.app audio').forEach((audio) => audio.pause());
  }
  if (page !== 'packages') mobileEncodedUrl.value = undefined;
  mobilePage.value = page;
  window.scrollTo(0, 0);
}

function saveMobileResult() {
  mobileEncodedUrl.value = exportEvent.value?.webResult?.downloads.find(({ type }) => type === 'zip')?.url;
  if (mobileEncodedUrl.value) navigateMobile('packages');
}

function recordMobilePersistence({ validationMs, persistenceMs }: { validationMs: number; persistenceMs: number }) {
  const result = exportEvent.value?.webResult;
  if (!result?.performance || !mobileEncodedUrl.value) return;
  result.performance.importValidationMs = validationMs;
  result.performance.persistenceMs = persistenceMs;
}

function recordZipWrite(ms: number) {
  const metrics = exportEvent.value?.webResult?.performance;
  if (metrics) metrics.exportWriteMs = ms;
}

function keyboard(event: KeyboardEvent) {
  if (simpleMode.value || waOpen.value || (mobile && mobilePage.value !== 'editor')) return;
  const action = editorShortcut(event);
  if (!action || !source.value || (draft.value && action !== 'escape') ||
    (action === 'escape' && pendingStart.value === undefined)) return;
  event.preventDefault();
  switch (action) {
    case 'play': void togglePlay(); break;
    case 'previous': step(-1); break;
    case 'next': step(1); break;
    case 'in': markIn(); break;
    case 'out': markOut(); break;
    case 'cut': markCut(); break;
    case 'playCut': void playCut(); break;
    case 'escape': pendingStart.value = undefined; break;
    case 'undo': restoreHistory('undo'); break;
    case 'redo': restoreHistory('redo'); break;
  }
}
function parseTime(value: string) { const match = /^(?:(\d+):)?([0-5]?\d):([0-5]?\d(?:\.\d{1,3})?)$/.exec(value.trim()); if (!match) throw new Error('Use HH:MM:SS.mmm.'); return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]); }
function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}min ${seconds % 60}s` : `${seconds}s`;
}
function formatDuration(value: number) { return `${Math.max(0, value).toFixed(3)} s`; }
function message(error: unknown) { return error instanceof Error ? error.message : 'Falha desconhecida.'; }

function handleExportProgress(event: ExportProgress) {
  if (event.jobId !== jobId.value && !startingExport.value) return;
  exportEvent.value = event;
  if (event.jobId !== jobId.value) return;
  if (event.state !== 'running') cancellingSimple.value = false;
  if (event.state === 'partial') {
    partialExport = true;
    notify(`${event.cutName}: ${event.error ?? event.detail}`, 'warning');
  }
  if (event.state === 'error' || event.state === 'cancelled') {
    jobId.value = undefined;
    if (!simpleMode.value) notify(event.error || event.detail, event.state === 'error' ? 'negative' : 'warning');
  } else if ((event.state === 'done' || event.state === 'partial') && event.index === event.total - 1) {
    jobId.value = undefined;
    if (simpleMode.value && event.webResult) void nextTick(() => simpleResultPanel.value?.scrollIntoView({ block: 'nearest' }));
    if (!web) notify(partialExport ? 'Exportação concluída com saída parcial. Os MP4 válidos foram preservados.' : 'Exportação concluída.', partialExport ? 'warning' : 'positive');
  }
}
onMounted(() => {
  window.addEventListener('keydown', keyboard);
  if (!platform) { notify('A ponte segura do Electron não está disponível.'); return; }
  removeProgress = platform.onExportProgress(handleExportProgress);
  if (!desktop) return;
  removeWhatsAppStatus = desktop.onWhatsAppStatus(applyWhatsAppStatus);
  void desktop.status().then((value) => { status.value = value; applyWhatsAppStatus(value.whatsapp); }).catch((error) => notify(message(error)));
  const sequence = loadSequence.value;
  void desktop.restoreOutputFolder().then((value) => {
    if (value && !outputId.value && !outputChoice && sequence === loadSequence.value) {
      outputId.value = value.id;
      outputPath.value = value.displayPath;
    }
  }).catch(() => {});
});
onBeforeUnmount(() => {
  ++loadSequence.value;
  window.removeEventListener('keydown', keyboard);
  clearPreview();
  stopPlaybackTracking();
  removeProgress();
  removeWhatsAppStatus();
  platform?.dispose?.();
});
</script>

<style scoped>
.wa-editor-action{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px}
.square.fill video{object-position:var(--position,50% 50%)}
</style>
