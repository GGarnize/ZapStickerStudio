import { importPackage } from './package.mjs';
import { ARCHIVE_LIMIT } from './zip.mjs';

const input = document.querySelector('#package');
const status = document.querySelector('#status');
const details = document.querySelector('#details');
const preview = document.querySelector('#preview');
const context = document.querySelector('canvas').getContext('2d');
const play = document.querySelector('#play');
const stop = document.querySelector('#stop');
const audio = new Audio();
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
let current;
let generation = 0;
let animation = 0;
let clockRequest = 0;
let decoding = null;

function halt() {
  animation++;
  cancelAnimationFrame(clockRequest);
  audio.pause();
  if (audio.readyState) audio.currentTime = 0;
  play.disabled = false;
  stop.disabled = true;
}

function clear() {
  halt();
  current?.decoder?.close();
  if (current?.url) URL.revokeObjectURL(current.url);
  current = undefined;
  decoding = null;
  audio.removeAttribute('src');
  audio.load();
  preview.hidden = true;
  context.clearRect(0, 0, 512, 512);
}

async function draw(session, index, token) {
  const { image } = await session.decoder.decode({ frameIndex: index });
  try {
    if (session === current && token === animation) {
      context.clearRect(0, 0, 512, 512);
      context.drawImage(image, 0, 0);
      session.frame = index;
    }
  } finally {
    image.close();
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : 'Falha inesperada.';
}

input.addEventListener('change', async () => {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const ticket = ++generation;
  clear();
  input.disabled = true;
  status.textContent = 'Validando pacote…';
  try {
    if (file.size > ARCHIVE_LIMIT) throw new Error('Arquivo excede o limite operacional do .zss.');
    const result = await importPackage(new Uint8Array(await file.arrayBuffer()));
    if (ticket !== generation) return;
    const { sticker, manifest } = result;
    details.textContent = [
      number.format(sticker.durationMs / 1000) + ' s de animação',
      number.format(result.audio.durationMs / 1000) + ' s de áudio',
      number.format(file.size) + ' bytes no pacote',
      number.format(result.webp.length) + ' bytes no WebP',
      sticker.frameEnds.length + ' quadros',
      manifest.fps + ' FPS configurados',
      'qualidade ' + manifest.quality,
    ].join(' · ');
    preview.hidden = false;
    play.disabled = true;
    status.textContent = 'Pacote íntegro. Preparando a prévia…';
    const session = { result, frame: -1 };
    current = session;
    if (!globalThis.ImageDecoder || !await ImageDecoder.isTypeSupported('image/webp')) {
      throw new Error('Este navegador não oferece decodificação de WebP animado para a prévia sincronizada.');
    }
    if (ticket !== generation) return;
    session.decoder = new ImageDecoder({ type: 'image/webp', data: result.webp, preferAnimation: true });
    await session.decoder.tracks.ready;
    if (ticket !== generation) return;
    if (session.decoder.tracks.selectedTrack?.frameCount !== sticker.frameEnds.length) throw new Error('O decodificador encontrou uma contagem de quadros divergente.');
    await draw(session, 0, animation);
    if (ticket !== generation) return;
    session.url = URL.createObjectURL(new Blob([result.ogg], { type: 'audio/ogg; codecs=opus' }));
    audio.src = session.url;
    play.disabled = false;
    status.textContent = 'Pacote íntegro e pronto para prévia local.';
  } catch (error) {
    if (ticket !== generation) return;
    if (preview.hidden) {
      status.textContent = 'Importação recusada. ' + errorMessage(error);
    } else {
      current?.decoder?.close();
      play.disabled = true;
      status.textContent = 'Prévia indisponível. ' + errorMessage(error);
    }
  } finally {
    if (ticket === generation) input.disabled = false;
  }
});

play.addEventListener('click', async () => {
  if (!current?.url) return;
  const session = current;
  const token = ++animation;
  const ends = session.result.sticker.frameEnds;
  play.disabled = true;
  stop.disabled = false;
  try {
    audio.currentTime = 0;
    await audio.play();
    if (token !== animation) return;
    status.textContent = 'Reproduzindo prévia local.';
    function tick() {
      if (token !== animation) return;
      const elapsed = audio.currentTime * 1000;
      const next = ends.findIndex((end) => elapsed < end);
      const frame = next < 0 ? ends.length - 1 : next;
      if (session.frame !== frame && !decoding) {
        const task = draw(session, frame, token);
        decoding = task;
        void task.catch((error) => {
          if (token !== animation) return;
          halt();
          status.textContent = 'Falha na prévia. ' + errorMessage(error);
        }).finally(() => { if (decoding === task) decoding = null; });
      }
      clockRequest = requestAnimationFrame(tick);
    }
    tick();
  } catch (error) {
    if (token !== animation) return;
    halt();
    status.textContent = 'Falha na reprodução. ' + errorMessage(error);
  }
});

function stopPreview() {
  const session = current;
  if (!session?.url) return;
  halt();
  const token = animation;
  status.textContent = 'Prévia encerrada.';
  void draw(session, 0, token).catch((error) => {
    if (token === animation) status.textContent = 'Falha na prévia. ' + errorMessage(error);
  });
}
stop.addEventListener('click', stopPreview);
audio.addEventListener('ended', stopPreview);
audio.addEventListener('error', () => {
  if (!current?.url) return;
  halt();
  play.disabled = true;
  status.textContent = 'O navegador não conseguiu decodificar o áudio deste pacote.';
});
window.addEventListener('pagehide', () => { generation++; clear(); });
