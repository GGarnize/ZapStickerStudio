import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runProcessAsync } from '../process-async.ts';
import { audioArguments, framingFilter, type FramingOptions } from './conversion-async.ts';
import { validInterval } from './export-policy.ts';
import {
  assertOfficialDuration, assertOfficialOptions, inspectOfficialOpus, inspectOfficialWebp,
  makeOfficialPack, OFFICIAL, OFFICIAL_VISUAL_ATTEMPTS, type OfficialPackOptions,
} from './official-whatsapp.ts';

type OfficialCut = { input: string; start: number; end: number; framing: FramingOptions };

function inputArgs(cut: OfficialCut) {
  return ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-max_alloc', '268435456',
    '-protocol_whitelist', 'file', '-ss', String(cut.start), '-i', resolve(cut.input), '-map', '0:v:0', '-an', '-sn', '-dn'];
}

function assertMeasuredDuration(ms: number, expectedMs: number, toleranceMs: number) {
  if (Math.abs(ms - expectedMs) > toleranceMs) throw new Error('A duração produzida difere da duração do corte.');
}

async function encodeSticker(cut: OfficialCut, animated: boolean, folder: string, signal: AbortSignal) {
  const webpPath = join(folder, 'sticker.webp');
  const opusPath = join(folder, 'sticker.opus');
  const duration = cut.end - cut.start;
  const framing = `format=yuva420p,${framingFilter(cut.framing, 'black@0')}`;
  const limit = animated ? OFFICIAL.animatedBytes : OFFICIAL.staticBytes;
  const attempts = animated ? OFFICIAL_VISUAL_ATTEMPTS.animated : OFFICIAL_VISUAL_ATTEMPTS.static;
  let rejected = `WebP excede ${limit} bytes.`;
  let webp;
  for (const [fps = 0, quality = 75] of attempts) {
    const visual = animated
      ? ['-t', String(duration), '-vf', `${framing},fps=${fps}`, '-c:v', 'libwebp_anim', '-loop', '0']
      : ['-vf', framing, '-frames:v', '1', '-c:v', 'libwebp'];
    await runProcessAsync('ffmpeg', [...inputArgs(cut), ...visual, '-quality', String(quality),
      '-compression_level', '4', webpPath], { signal });
    if ((await stat(webpPath)).size > limit) continue;
    const encoded = await readFile(webpPath, { signal });
    try {
      const { durationMs } = inspectOfficialWebp(encoded, animated);
      if (animated) assertMeasuredDuration(durationMs, duration * 1000, 1000 / fps + 1);
      webp = encoded;
      break;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      rejected = error.message;
    }
  }
  if (!webp) throw new Error(rejected);
  await runProcessAsync('ffmpeg', audioArguments('compatibility', resolve(cut.input), '', opusPath,
    cut.start, duration, OFFICIAL.bitrateKbps), { signal });
  const opus = await readFile(opusPath, { signal });
  assertMeasuredDuration(inspectOfficialOpus(opus).durationMs, duration * 1000, 25);
  return { webp, opus };
}

export async function convertOfficialPack(cuts: readonly OfficialCut[], options: OfficialPackOptions,
  cancellation?: AbortSignal, onCut?: (index: number) => void) {
  assertOfficialOptions(options, cuts.length);
  for (const cut of cuts) {
    if (!validInterval(cut.start, cut.end)) throw new Error('Intervalo de corte inválido.');
    assertOfficialDuration(cut.end - cut.start);
  }
  const timeout = AbortSignal.timeout(600_000);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  signal.throwIfAborted();
  const folder = await mkdtemp(join(tmpdir(), 'zss-official-'));
  try {
    const stickers = [];
    for (const [index, cut] of cuts.entries()) {
      onCut?.(index);
      stickers.push(await encodeSticker(cut, options.animated, folder, signal));
    }
    const first = cuts[0]!;
    const trayPath = join(folder, 'tray.png');
    await runProcessAsync('ffmpeg', [...inputArgs(first), '-vf',
      `format=rgba,${framingFilter(first.framing, 'black@0')},scale=96:96,format=pal8`,
      '-frames:v', '1', '-c:v', 'png', '-update', '1', trayPath], { signal });
    const pack = await makeOfficialPack(options, await readFile(trayPath, { signal }), stickers);
    signal.throwIfAborted();
    return pack;
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 4 });
  }
}
