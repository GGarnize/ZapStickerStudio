import assert from 'node:assert/strict';
import test from 'node:test';
import { MediaAccessError, MOBILE_SNAPSHOT_LIMIT, mediaStep, preparePickedFile, UNREADABLE_VIDEO } from '../desktop/src/web/media-access.ts';
import { waveformPeaks } from '../desktop/src/web/auxiliary.ts';
import { openVideoFile } from '../desktop/src/web/media.ts';
import { encodingPlan, DEFAULT_WEB_EXPORT } from '../desktop/src/shared/web-profiles.ts';
import { OFFICIAL_VISUAL_ATTEMPTS } from '../src/media/official-whatsapp.ts';

test('copia os bytes no seletor mobile, mantendo nome, MIME e data', async () => {
  const file = new File([new Uint8Array([21, 34, 55])], 'teste.mp4', { type: 'video/mp4', lastModified: 123 });
  const snapshot = await preparePickedFile(file, true);
  assert.notEqual(snapshot, file);
  assert.deepEqual([snapshot.name, snapshot.type, snapshot.lastModified], [file.name, file.type, file.lastModified]);
  assert.deepEqual(new Uint8Array(await snapshot.arrayBuffer()), new Uint8Array([21, 34, 55]));
});

test('tenta FileReader quando arrayBuffer falha ao ler a seleção', async () => {
  const file = new File(['abc'], 'teste.mp4');
  file.arrayBuffer = () => Promise.reject(new DOMException('mensagem do provedor', 'NotReadableError'));
  const result = await preparePickedFile(file, true, async (blob) => await Blob.prototype.arrayBuffer.call(blob));
  assert.equal(await result.text(), 'abc');
});

test('traduz referência ilegível e mantém a etapa sem expor conteúdo', async () => {
  const file = new File(['abc'], 'teste.mp4');
  const fail = () => Promise.reject(new DOMException('mensagem do provedor', 'NotReadableError'));
  file.arrayBuffer = fail;
  await assert.rejects(preparePickedFile(file, true, fail), (error: unknown) => error instanceof MediaAccessError &&
    error.stage === 'cópia temporária' && error.message === UNREADABLE_VIDEO);
  await assert.rejects(mediaStep('metadados MP4', 'leitura por segmentos', file, fail),
    (error: unknown) => error instanceof MediaAccessError && error.stage === 'metadados MP4');
  await assert.rejects(preparePickedFile(new File([], 'vazio.mp4'), true), /arquivo selecionado está vazio/);
});

test('arquivos grandes e seleção Desktop passam pela leitura curta sem duplicar a fonte', async () => {
  const file = new File(['suficiente para o cabeçalho'], 'teste.mp4');
  file.arrayBuffer = () => { throw new Error('não deveria copiar'); };
  assert.equal(await preparePickedFile(file, false), file);
  Object.defineProperty(file, 'size', { value: MOBILE_SNAPSHOT_LIMIT + 1024 });
  assert.equal(await preparePickedFile(file, true), file);
});

test('falha de leitura de um segmento é reportada antes da prévia do vídeo', async () => {
  const file = new File(['cabecalho MP4 ilegivel'], 'teste.mp4');
  const slice = file.slice.bind(file);
  file.slice = (...args) => {
    const blob = slice(...args);
    blob.arrayBuffer = () => Promise.reject(new DOMException('referência perdida', 'NotReadableError'));
    return blob;
  };
  await assert.rejects(openVideoFile(file), (error: unknown) => error instanceof MediaAccessError &&
    error.stage === 'metadados MP4');
});

test('forma de onda reúne canais, limita a amplitude e usa a mesma grade temporal', () => {
  assert.deepEqual(waveformPeaks([Float32Array.of(0, -.5, 0, .2), Float32Array.of(0, 0, 2, 0)], 2), [.5, 1]);
  assert.deepEqual(waveformPeaks([]), []);
});

test('perfil oficial Web adota o primeiro FPS e a qualidade do plano Desktop', () => {
  const plan = encodingPlan({ ...DEFAULT_WEB_EXPORT, profile: 'official' }, 2);
  assert.deepEqual([plan.fps, plan.quality], [...OFFICIAL_VISUAL_ATTEMPTS.animated[0]]);
  assert.deepEqual([plan.resolution, plan.bitrate, plan.webpBytes, plan.oggBytes], [512, 64, 512000, 262144]);
  assert.equal(encodingPlan(DEFAULT_WEB_EXPORT, 2).fps, 15);
});
