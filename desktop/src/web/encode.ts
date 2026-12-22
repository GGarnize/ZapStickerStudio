import { OFFICIAL, inspectOfficialOpus, inspectOfficialWebp, makeOfficialPack } from '../../../src/media/official-whatsapp.ts';
import { MEDIA_DURATION_TOLERANCE } from '../../../src/media/export-policy.ts';
import { chooseVisual, compareVisual, estimateVisualBytes, estimateWithStartup, predictedVisualMs, refineVisual,
  chooseSimpleVisual, initialSimpleVisual, simpleVisualScore, sampleVisualStructure, visualSamples, VISUAL_TIME_MS, type ProcessingMode, type VisualOption } from './visual-budget.ts';
import { inspectOpus, inspectSticker } from '../../../web-companion/media.mjs';
import { writeStoredZip } from '../../../web-companion/zip.mjs';
import type { Cut, ExportRequest, WebPreviewMetrics } from '../shared/contracts.ts';
import { SIMPLE_AUDIO_BITRATES, SIMPLE_PROCESSING_MODE } from '../shared/simple-creation.ts';
import { encodingPlan, type EncodingPlan } from '../shared/web-profiles.ts';
import { elapsedMs, type WebPerformance } from './performance.ts';

export type WebFile = { name: string; bytes: Uint8Array; type: 'zip' | 'webp' | 'opus' };
export type EncodeStep =
  | { operation: 'audio'; start: number; duration: number; bitrate: number }
  | ({ operation: 'visual'; start: number; duration: number; animated: boolean; official: boolean; fps: number; quality: number; resolution: number; attempt: number; budget: number; adaptive: boolean; compressionLevel: number; sample?: boolean } & Cut['framing'])
  | ({ operation: 'tray'; start: number } & Cut['framing']);

export type EncodeRunner = {
  run(args: string[], seconds: number, detail: string, step?: EncodeStep): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  outputBytes?(): number | undefined;
  visualPlan?(plan: EncodingPlan): EncodingPlan;
  visualMode?: ProcessingMode;
  preparationMs?: number;
  remove(path: string): Promise<void>;
  stage?(detail: string): void;
  reused?(): void;
  checkCancelled?(): void;
};

function framing({ mode, cropX, cropY }: Cut['framing'], pad = 'black') {
  const scale = 'scale=512:512:force_original_aspect_ratio=';
  return mode === 'fill'
    ? `${scale}increase:force_divisible_by=2,crop=512:512:(iw-ow)*${cropX.toFixed(4)}:(ih-oh)*${cropY.toFixed(4)},setsar=1`
    : `${scale}decrease:force_divisible_by=2,pad=512:512:(ow-iw)/2:(oh-ih)/2:${pad},setsar=1`;
}

export function webAudioArgs(input: string, output: string, start: number, duration: number, bitrate: number) {
  const fadeOut = Math.max(0, duration - 0.12).toFixed(3);
  return ['-nostdin', '-protocol_whitelist', 'file', '-ss', start.toFixed(3), '-t', duration.toFixed(3), '-i', input,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '48000',
    '-af', `aresample=async=1:first_pts=0,afade=t=in:d=0.02,afade=t=out:st=${fadeOut}:d=0.12,volumedetect`,
    '-c:a', 'libopus', '-b:a', `${bitrate}k`, '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', output];
}

function visualArgs(source: string, cut: Cut, plan: EncodingPlan, option: VisualOption, official: boolean, compressionLevel: number) {
  const filters = plan.animated ? [`fps=${option.fps}`] : [];
  if (official) filters.push('format=yuva420p');
  filters.push(framing(cut.framing, official ? 'black@0' : 'black'));
  if (option.resolution < 512) filters.push(`scale=${option.resolution}:${option.resolution}:flags=area`, 'scale=512:512:flags=bicubic');
  return [
    '-protocol_whitelist', 'file', '-ss', cut.start.toFixed(3), '-i', source, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', filters.join(','), '-map_metadata', '-1',
    ...(plan.animated ? ['-t', plan.videoSeconds.toFixed(3), '-c:v', 'libwebp_anim', '-loop', '0'] : ['-frames:v', '1', '-c:v', 'libwebp']),
    '-quality', String(option.quality), '-compression_level', String(compressionLevel), 'visual.webp',
  ];
}

async function encodeVisual(runner: EncodeRunner, source: string, cut: Cut, plan: EncodingPlan, official: boolean,
  timings: WebPerformance['cuts'][number], sourceInfo: WebPerformance['nativeSource'], cutStarted: number, preparationMs: number, simple: boolean) {
  const attempts = timings.attempts;
  const mode = simple ? SIMPLE_PROCESSING_MODE : official ? 'balanced' : runner.visualMode ?? 'balanced';
  const compressionLevel = mode === 'fast' && plan.animated ? 3 : 4;
  const first = { fps: plan.fps, quality: plan.quality, resolution: plan.resolution };
  const initial = simple ? initialSimpleVisual(plan, sourceInfo) : first;
  const maxAttempts = plan.adaptive ? 4 : 1;
  const budgetMs = VISUAL_TIME_MS[mode];
  const timeSpent = () => elapsedMs(cutStarted) + preparationMs;
  const search: NonNullable<typeof timings.visualSearch> = {
    mode, budgetMs, preparationMs, activity: 1, stop: plan.adaptive ? 'attempts' : 'manual', elapsedMs: 0,
  };
  timings.visualSearch = search;
  const samples = timings.samples = [] as NonNullable<typeof timings.samples>;
  const windows = visualSamples({ ...plan, fps: initial.fps }, sourceInfo, simple || official || runner.outputBytes ? 4 : 8);
  for (const [index, { offset, duration }] of windows.entries()) {
    // A single sample cannot support the two-window extrapolation.
    const projectedMs = (samples[0]?.ms ?? 350) * (windows.length - index) * 1.25;
    if (timeSpent() + projectedMs >= budgetMs) break;
    const started = performance.now();
    const sampleCut = { ...cut, start: cut.start + offset };
    try {
      await runner.run(visualArgs(source, sampleCut, { ...plan, videoSeconds: duration }, initial, official, compressionLevel),
        duration, `Estimando compressão · amostra ${index + 1}/${windows.length}`, {
          operation: 'visual', start: sampleCut.start, duration, animated: true, official, ...initial, ...cut.framing,
          attempt: 0, budget: plan.webpBytes, adaptive: true, compressionLevel, sample: true,
        });
      const reported = runner.outputBytes?.();
      const sample = reported === undefined || reported <= 2 * 1024 ** 2 ? await runner.read('visual.webp') : undefined;
      const bytes = reported ?? sample!.length;
      const structure = sample && sampleVisualStructure(sample);
      samples.push({ start: sampleCut.start, duration, bytes, ...structure, ms: elapsedMs(started) });
    } catch {
      runner.checkCancelled?.();
      samples.push({ start: sampleCut.start, duration, bytes: 0, ms: elapsedMs(started) });
      break;
    } finally {
      await runner.remove('visual.webp').catch(() => {});
    }
  }
  const measuredSamples = samples.filter(({ bytes }) => bytes > 0);
  timings.rawEstimatedWebpBytes = estimateVisualBytes(measuredSamples, plan.videoSeconds);
  const estimate = timings.estimatedWebpBytes = estimateWithStartup(measuredSamples, plan.videoSeconds);
  const withFrames = measuredSamples.filter(({ frames }) => frames !== undefined);
  if (withFrames.length) {
    search.activity = Math.min(1, Math.max(...withFrames.map(sample => sample.frames! / (sample.duration * initial.fps))));
  }
  const canAfford = (option: VisualOption) => timeSpent() + predictedVisualMs(option, attempts, sourceInfo) <= budgetMs;
  let best: { webp: Uint8Array; info: ReturnType<typeof inspectSticker> | ReturnType<typeof inspectOfficialWebp>;
    option: VisualOption; bytes: number; compressionLevel: number; score: number } | undefined;
  let failure = 'O WebP não coube no orçamento.';
  for (let index = 0; index < maxAttempts; index++) {
    runner.checkCancelled?.();
    const observations = attempts.filter(item => item.outcome === 'budget');
    const simpleCandidate = (affordable: (option: VisualOption) => boolean) => chooseSimpleVisual(
      plan, initial, attempts, estimate, search.activity, best?.score, affordable, sourceInfo);
    const option = simple ? simpleCandidate(index ? canAfford : () => true) : !plan.adaptive ? first : best
      ? refineVisual(plan, first, { ...best.option, bytes: best.bytes }, attempts, mode, search.activity, canAfford)
      : chooseVisual(plan, first, observations, estimate, mode, official, index === maxAttempts - 1,
        { adaptiveSearch: true, usedOptions: attempts });
    if (!option || attempts.some(item => item.fps === option.fps && item.quality === option.quality && item.resolution === option.resolution)) {
      const blockedByTime = simple ? simpleCandidate(() => true) : best && refineVisual(plan, first, { ...best.option, bytes: best.bytes },
        attempts, mode, search.activity, () => true);
      search.stop = blockedByTime ? 'time' : 'no-candidate';
      break;
    }
    if (index && !canAfford(option)) {
      search.stop = 'time';
      break;
    }
    const path = 'visual.webp';
    const encodeStart = performance.now();
    const params = `${plan.animated ? option.fps + ' FPS · ' : ''}${option.resolution} px · Q${option.quality}`;
    const stage = index ? 'Ajuste de compressão' : 'Conversão visual';
    let webp: Uint8Array;
    let seekDecodeEncodeMs = 0;
    let readMs = 0;
    let bytes = 0;
    try {
      await runner.run(visualArgs(source, cut, plan, option, official, compressionLevel), plan.videoSeconds,
        `${stage} · tentativa ${index + 1}/${maxAttempts} · ${params}`, {
          operation: 'visual', start: cut.start, duration: plan.videoSeconds, animated: plan.animated, official,
          ...option, ...cut.framing, attempt: index + 1, budget: plan.webpBytes, adaptive: plan.adaptive, compressionLevel,
        });
      seekDecodeEncodeMs = elapsedMs(encodeStart);
      runner.checkCancelled?.();
      const readStart = performance.now();
      bytes = runner.outputBytes?.() ?? 0;
      if (bytes > plan.webpBytes) {
        attempts.push({ ...option, compressionLevel, bytes, seekDecodeEncodeMs, readMs, outcome: 'budget' });
        failure = `WebP de ${bytes.toLocaleString('pt-BR')} bytes excede o orçamento de ${plan.webpBytes.toLocaleString('pt-BR')}.`;
        continue;
      }
      webp = await runner.read(path);
      readMs = elapsedMs(readStart);
    } catch (error) {
      runner.checkCancelled?.();
      if (!best) throw error;
      attempts.push({ ...option, compressionLevel, bytes, seekDecodeEncodeMs: seekDecodeEncodeMs || elapsedMs(encodeStart), readMs, outcome: 'error' });
      search.stop = 'refinement-failed';
      break;
    } finally {
      await runner.remove(path).catch(() => {});
    }
    runner.checkCancelled?.();
    const attempt = { ...option, compressionLevel, bytes: webp.length, seekDecodeEncodeMs, readMs };
    if (webp.length > plan.webpBytes) {
      attempts.push({ ...attempt, outcome: 'budget' });
      failure = `WebP de ${webp.length.toLocaleString('pt-BR')} bytes excede o orçamento de ${plan.webpBytes.toLocaleString('pt-BR')}.`;
      continue;
    }
    runner.stage?.('Validando mídia visual…');
    const validationStart = performance.now();
    try {
      const info = official ? inspectOfficialWebp(webp, plan.animated) : inspectSticker(webp, { staticImage: !plan.animated, allowSimpleStatic: true });
      if (plan.animated && Math.abs(info.durationMs / 1000 - plan.videoSeconds) > 1 / option.fps + 0.003) {
        throw new Error('Duração da animação fora da tolerância.');
      }
      attempts.push({ ...attempt, outcome: 'ready', validationMs: elapsedMs(validationStart) });
      const score = simpleVisualScore(option, webp.length, seekDecodeEncodeMs + readMs, plan, search.activity);
      const better = best && (simple ? score > best.score
        : compareVisual(option, best.option, first, mode, plan.animated, search.activity) > 0);
      if (!best || better) {
        best = { webp, info, option, bytes: webp.length, compressionLevel, score };
        search.selectedAttempt = index + 1;
      }
    } catch {
      attempts.push({ ...attempt, outcome: 'invalid', validationMs: elapsedMs(validationStart) });
      failure = 'O encoder não preservou uma animação válida. Use um corte com movimento, ajuste FPS/duração ou escolha Estática.';
    }
  }
  search.elapsedMs = timeSpent();
  runner.checkCancelled?.();
  if (best) return best;
  const timeNotice = search.stop === 'time' ? ' Orçamento de processamento atingido.' : '';
  throw new Error(failure + timeNotice + ` Tentativas completas: ${attempts.length}/${maxAttempts}. Ajuste o perfil, FPS ou duração do corte.`);
}

type EncodedPreview = WebPreviewMetrics & { image: WebFile; audio?: WebFile };

export function mediaCacheKey(source: string, cut: Cut, profile: string, plan: EncodingPlan) {
  return JSON.stringify([source, cut.start, cut.end, cut.framing.mode, cut.framing.cropX, cut.framing.cropY, profile, plan]);
}

async function encodeAudio(runner: EncodeRunner, input: string, cut: Cut, plan: EncodingPlan, official: boolean,
  timings: WebPerformance['cuts'][number], bitrate: number) {
  let start = performance.now();
  await runner.run(webAudioArgs(input, 'sound.ogg', cut.start, plan.audioSeconds, bitrate), plan.audioSeconds, 'Áudio Ogg/Opus',
    { operation: 'audio', start: cut.start, duration: plan.audioSeconds, bitrate });
  timings.audioEncodeMs = (timings.audioEncodeMs ?? 0) + elapsedMs(start);
  start = performance.now();
  const opus = await runner.read('sound.ogg');
  await runner.remove('sound.ogg');
  timings.audioReadMs = (timings.audioReadMs ?? 0) + elapsedMs(start);
  start = performance.now();
  if (opus.length > plan.oggBytes) return undefined;
  const audio = official ? inspectOfficialOpus(opus) : inspectOpus(opus, Math.max(1, plan.audioSeconds));
  if (Math.abs(audio.durationMs / 1000 - plan.audioSeconds) > MEDIA_DURATION_TOLERANCE) {
    throw new Error('A faixa de áudio de ' + cut.name + ' não cobre a duração solicitada.');
  }
  timings.audioValidationMs = elapsedMs(start);
  return { opus, durationMs: audio.durationMs, bitrate };
}

async function encodeCut(runner: EncodeRunner, input: string, cut: Cut, plan: EncodingPlan, official: boolean,
  timings: WebPerformance['cuts'][number], sourceInfo: WebPerformance['nativeSource'], cutStarted: number, preparationMs: number, simple: boolean) {
  let audio: Awaited<ReturnType<typeof encodeAudio>>;
  if (plan.audioSeconds > 0) {
    for (const bitrate of simple ? SIMPLE_AUDIO_BITRATES : [plan.bitrate]) {
      runner.checkCancelled?.();
      audio = await encodeAudio(runner, input, cut, plan, official, timings, bitrate);
      if (audio) break;
    }
    if (!audio) throw new Error('O áudio de ' + cut.name + ' excede o orçamento de ' + plan.oggBytes + ' bytes.');
  }
  const visual = await encodeVisual(runner, input, cut, plan, official, timings, sourceInfo, cutStarted, preparationMs, simple);
  return { opus: audio?.opus, durationMs: audio?.durationMs ?? 0, bitrate: audio?.bitrate, ...visual };
}

export async function encodeWebJob(runner: EncodeRunner, input: string, request: ExportRequest, onCut: (index: number) => void,
  metrics?: WebPerformance): Promise<{ zip?: WebFile; previews: EncodedPreview[] }> {
  const settings = request.web!;
  const official = settings.profile === 'official';
  const includeAudio = request.simple?.includeAudio !== false;
  const encoded = [];
  // The runner, mounted source and filter policy are constant for the lifetime of this cache.
  const cache = new Map<string, { index: number; media: Awaited<ReturnType<typeof encodeCut>> }>();
  let preparationMs = runner.preparationMs ?? 0;
  for (const [index, cut] of request.cuts.entries()) {
    runner.checkCancelled?.();
    onCut(index);
    const start = performance.now();
    const timings: WebPerformance['cuts'][number] = { totalMs: 0, attempts: [] };
    metrics?.cuts.push(timings);
    try {
      const requestedPlan = encodingPlan(settings, cut.end - cut.start);
      const basePlan = includeAudio
        ? { ...requestedPlan, bitrate: request.simple ? SIMPLE_AUDIO_BITRATES[0] : requestedPlan.bitrate }
        : { ...requestedPlan, audioSeconds: 0, oggBytes: 0 };
      const modePlan = official ? basePlan : runner.visualPlan?.(basePlan) ?? basePlan;
      const nativeFps = metrics?.nativeSource?.fps?.split('/').map(Number);
      const sourceFps = nativeFps && nativeFps[0]! / (nativeFps[1] ?? 1);
      const plan = (request.simple || settings.profile !== 'experimental') && sourceFps && sourceFps >= 5 && sourceFps < modePlan.fps - 0.5
        ? { ...modePlan, fps: Math.round(sourceFps) } : modePlan;
      timings.requested = { start: cut.start, end: cut.end, framing: cut.framing, plan: modePlan };
      const key = mediaCacheKey(input, cut, settings.profile, plan);
      let result = cache.get(key);
      if (result) {
        runner.reused?.();
        runner.stage?.('Reutilizando mídia de um corte idêntico');
        timings.reusedFrom = result.index + 1;
      } else {
        const media = await encodeCut(runner, input, cut, plan, official, timings,
          metrics?.nativeSource ?? metrics?.source, start, preparationMs, Boolean(request.simple));
        preparationMs = 0;
        result = { index, media };
        cache.set(key, result);
      }
      encoded.push({ cut, plan, timings, ...result.media });
      if (metrics) metrics.completedCuts = index + 1;
    } finally { timings.totalMs = elapsedMs(start); }
  }
  runner.checkCancelled?.();

  const officialIssues: string[] = [];
  if (request.official && official && (encoded.length < OFFICIAL.minStickers || encoded.length > OFFICIAL.maxStickers)) {
    officialIssues.push(`O pacote precisa de ${OFFICIAL.minStickers} a ${OFFICIAL.maxStickers} figurinhas.`);
  }
  const previews = encoded.map(({ cut, plan, webp, opus, info, durationMs, option, compressionLevel, timings }, index): EncodedPreview => {
    const stem = `corte-${String(index + 1).padStart(2, '0')}`;
    const issues: string[] = [];
    const visualLimit = plan.animated ? OFFICIAL.animatedBytes : OFFICIAL.staticBytes;
    const opusBytes = opus?.length ?? 0;
    if (webp.length > visualLimit) issues.push(`WebP excede ${visualLimit} bytes.`);
    if (info.durationMs > OFFICIAL.durationMs) issues.push('A animação excede 10 s.');
    if (opusBytes > OFFICIAL.audioBytes) issues.push(`Áudio excede ${OFFICIAL.audioBytes} bytes.`);
    if (durationMs > OFFICIAL.durationMs) issues.push('O áudio excede 10 s.');
    if (issues.length) officialIssues.push(`Figurinha ${index + 1}: ${issues.join(' ')}`);
    const effective = {
      animationMs: info.durationMs, audioMs: durationMs, webpBytes: webp.length, opusBytes,
      frames: info.frameEnds.length || 1, fps: plan.animated ? option.fps : undefined,
      quality: option.quality, internalResolution: option.resolution, width: 512, height: 512, compressionLevel,
      attempts: timings.attempts.length, totalMs: timings.totalMs, reusedFrom: timings.reusedFrom,
      requestedMs: Math.round((cut.end - cut.start) * 1000), officialIssues: issues,
    };
    timings.effective = effective;
    return {
      name: cut.name, ...effective,
      image: { name: `${stem}.webp`, bytes: webp, type: 'webp' },
      audio: opus && { name: `${stem}.ogg`, bytes: opus, type: 'opus' },
    };
  });
  if (metrics) metrics.officialIssues = officialIssues;
  if (!includeAudio) return { previews };
  if (official && request.official) {
    const first = request.cuts[0]!;
    await runner.run(['-protocol_whitelist', 'file', '-ss', first.start.toFixed(3), '-i', input, '-map', '0:v:0', '-an',
      '-vf', `format=rgba,${framing(first.framing, 'black@0')},scale=96:96,format=pal8`, '-frames:v', '1', '-map_metadata', '-1', 'tray.png'], 0, 'Ícone do pacote', { operation: 'tray', start: first.start, ...first.framing });
    const tray = await runner.read('tray.png');
    await runner.remove('tray.png');
    if (tray.length > OFFICIAL.trayBytes) throw new Error('O ícone gerado excedeu o limite oficial.');
    runner.stage?.('Gerando ZIP oficial');
    const zipStart = performance.now();
    const pack = await makeOfficialPack(request.official, tray, encoded.map(({ opus, ...media }) => {
      if (!opus) throw new Error('Áudio indisponível para o pacote oficial.');
      return { ...media, opus };
    }), request.outputId === 'mobile');
    if (metrics) metrics.zipMs = elapsedMs(zipStart);
    return { zip: { name: `${request.official.identifier}.zip`, bytes: pack.archive, type: 'zip' }, previews };
  }
  runner.stage?.('Gerando ZIP');
  const zipStart = performance.now();
  const manifest = encoded.map(({ cut, bitrate, option }, index) => {
    const { image, audio, name: _name, animationMs, audioMs, webpBytes, opusBytes, frames, fps } = previews[index]!;
    if (!audio) throw new Error('Áudio indisponível para a exportação ZIP.');
    const metrics = { animationMs, audioMs, webpBytes, opusBytes, frames, fps };
    return { ...cut, ...metrics, webp: image.name, ogg: audio.name, width: 512, height: 512,
      quality: option.quality, internalResolution: option.resolution,
      sampleRate: 48000, channels: 1, targetBitrateKbps: bitrate,
      averageBitrateKbps: Number((metrics.opusBytes * 8 / metrics.audioMs).toFixed(2)) };
  });
  // Consumers of manifest v1 accept only the legacy package labels.
  const metadata = new TextEncoder().encode(JSON.stringify({
    schemaVersion: 1, profile: request.simple ? 'experimental' : settings.profile, cuts: manifest,
  }, null, 2));
  const zipEntries = new Map(previews.flatMap(({ image, audio }) => audio
    ? [[image.name, image.bytes], [audio.name, audio.bytes]] as const : [[image.name, image.bytes]] as const));
  zipEntries.set('manifest.json', metadata);
  const zip = writeStoredZip(zipEntries);
  if (metrics) metrics.zipMs = elapsedMs(zipStart);
  return { zip: { name: 'zapsticker.zip', bytes: zip, type: 'zip' }, previews };
}
