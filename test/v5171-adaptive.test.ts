import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWebJob, type EncodeRunner } from '../desktop/src/web/encode.ts';
import type { ExportRequest } from '../desktop/src/shared/contracts.ts';
import type { WebPerformance } from '../desktop/src/web/performance.ts';
import { chooseVisual, estimateWithStartup, refineVisual, sampleVisualStructure } from '../desktop/src/web/visual-budget.ts';

const request: ExportRequest = {
  sourceId: 'synthetic', outputId: 'download', profile: 'package',
  web: { profile: 'experimental', animated: true,
    custom: { type: 'animated', animationSeconds: 3, audioSeconds: 3, bitrateKbps: 64, webpKB: 1000, oggKB: 2000,
      quality: 100, fps: 15, resolution: 512, adaptive: true } },
  cuts: [{ id: 'cut', name: 'cut', start: 0, end: 3, framing: { mode: 'fit', cropX: 0.5, cropY: 0.5 } }],
};
const plan = { animated: true, videoSeconds: 3, audioSeconds: 3, bitrate: 64,
  quality: 100, fps: 15, resolution: 512, webpBytes: 1_000_000, oggBytes: 2_000_000, adaptive: true };
const first = { quality: 100, fps: 15, resolution: 512 };

function chunk(tag: string, body: Buffer) {
  const header = Buffer.alloc(8);
  header.write(tag);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body, Buffer.alloc(body.length % 2)]);
}

// Container fixtures let the actual production duration and budget validators run.
function webp(totalBytes: number, duration = 3000) {
  const canvas = Buffer.from([2, 0, 0, 0, 255, 1, 0, 255, 1, 0]);
  const frame = Buffer.alloc(16);
  frame.writeUIntLE(511, 6, 3);
  frame.writeUIntLE(511, 9, 3);
  frame.writeUIntLE(duration / 2, 12, 3);
  const vp8l = Buffer.from([0x2f, 0xff, 0xc1, 0x7f, 0]);
  const frameData = Buffer.concat([frame, chunk('VP8L', vp8l)]);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', canvas), chunk('ANIM', Buffer.alloc(6)),
    chunk('ANMF', frameData), chunk('ANMF', frameData)]);
  const padding = chunk('JUNK', Buffer.alloc(totalBytes - body.length - 16, 0x12));
  return chunk('RIFF', Buffer.concat([body, padding]));
}

function opus() {
  const head = Buffer.from('4f707573486561640101000080bb0000000000', 'hex');
  const tags = Buffer.concat([Buffer.from('OpusTags'), Buffer.alloc(8)]);
  const page = (sequence: number, flags: number, granule: number, data: Buffer) => {
    const header = Buffer.alloc(28);
    header.write('OggS');
    header[5] = flags;
    header.writeUInt32LE(granule, 6);
    header.writeUInt32LE(1, 14);
    header.writeUInt32LE(sequence, 18);
    header[26] = 1;
    header[27] = data.length;
    const bytes = Buffer.concat([header, data]);
    let crc = 0;
    for (const byte of bytes) {
      crc ^= byte << 24;
      for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
    }
    bytes.writeUInt32LE(crc >>> 0, 22);
    return bytes;
  };
  return Buffer.concat([page(0, 2, 0, head), page(1, 0, 0, tags), page(2, 4, 144_000, Buffer.from([0xf8, 0xff, 0xfe]))]);
}

type Output = Buffer | Error;
function fixture(outputs: Output[], preparationMs = 0) {
  let output: Buffer | undefined;
  let index = 0;
  const runner: EncodeRunner = {
    preparationMs,
    async run(_args, _seconds, _stage, step) {
      if (step?.operation === 'audio') { output = opus(); return; }
      const result = outputs[index++];
      if (result instanceof Error) throw result;
      assert.ok(result, 'Unexpected visual attempt');
      output = result;
    },
    async read() { assert.ok(output); return Uint8Array.from(output); },
    outputBytes() { return output?.length; },
    async remove() { output = undefined; },
  };
  const metrics: WebPerformance = { profile: 'experimental', sourceBytes: 0, cuts: [] };
  return { runner, metrics };
}

test('uses measured slack to improve a valid result and keeps it after a subsequent encoder failure', async () => {
  const better = webp(570_000);
  const { runner, metrics } = fixture([webp(1_260_000), webp(550_000), better, new Error('encoder failure')]);
  const result = await encodeWebJob(runner, 'input', request, () => {}, metrics);
  const attempts = metrics.cuts[0]!.attempts;
  assert.deepEqual(attempts.map(item => item.outcome), ['budget', 'ready', 'ready', 'error']);
  assert.ok(attempts[2]!.quality > attempts[1]!.quality);
  assert.deepEqual(Buffer.from(result.previews[0]!.image.bytes), better);
  assert.equal(metrics.cuts[0]!.visualSearch!.selectedAttempt, 3);
  assert.equal(result.previews[0]!.animationMs, result.previews[0]!.audioMs);
});

test('over-limit or short refinements cannot replace the valid media', async () => {
  const valid = webp(340_000);
  const { runner, metrics } = fixture([webp(1_370_000), valid, webp(1_000_002), webp(595_000, 2400)]);
  const result = await encodeWebJob(runner, 'input', request, () => {}, metrics);
  assert.deepEqual(Buffer.from(result.previews[0]!.image.bytes), valid);
  assert.deepEqual(metrics.cuts[0]!.attempts.map(item => item.outcome), ['budget', 'ready', 'budget', 'invalid']);
  assert.equal(result.previews[0]!.animationMs, 3000);
});

test('manual requests run once at the requested settings and enforce the hard cap', async () => {
  const manual = structuredClone(request);
  Object.assign(manual.web!.custom, { adaptive: false, quality: 57, fps: 10, resolution: 320 });
  const disabled = fixture([webp(230_000)]);
  const result = await encodeWebJob(disabled.runner, 'input', manual, () => {}, disabled.metrics);
  const preview = result.previews[0]!;
  assert.deepEqual([preview.quality, preview.fps, preview.internalResolution, preview.attempts], [57, 10, 320, 1]);
  assert.equal(disabled.metrics.cuts[0]!.visualSearch!.stop, 'manual');
  const oversized = fixture([webp(1_000_002)]);
  await assert.rejects(encodeWebJob(oversized.runner, 'input', manual, () => {}, oversized.metrics), /excede o orçamento/);
  assert.equal(oversized.metrics.cuts[0]!.attempts.length, 1);
});

test('processing window gates an otherwise worthwhile refinement and a recovery attempt', async () => {
  const attempt = (fps: number, quality: number, bytes: number, outcome: 'ready' | 'budget') =>
    ({ fps, quality, resolution: 512, bytes, outcome, seekDecodeEncodeMs: 1000, readMs: 0 });
  const best = attempt(8, 55, 350_000, 'ready');
  assert.ok(refineVisual(plan, first, best, [best], 'fast', 1, () => true));
  assert.equal(refineVisual(plan, first, best, [best], 'fast', 1, () => false), undefined);
  const { runner, metrics } = fixture([webp(1_300_000)], 45_000);
  await assert.rejects(encodeWebJob(runner, 'input', request, () => {}, metrics), /Orçamento de processamento atingido/);
  assert.equal(metrics.cuts[0]!.attempts.length, 1);
  assert.equal(metrics.cuts[0]!.visualSearch!.stop, 'time');
});

test('audio, startup and elapsed work can exhaust refinement time without losing the valid result', async context => {
  let now = 0;
  context.mock.method(performance, 'now', () => now);
  const valid = webp(340_000);
  const { runner, metrics } = fixture([webp(1_370_000), valid], 10_000);
  runner.visualMode = 'fast';
  const run = runner.run;
  runner.run = async (...args) => {
    const step = args[3];
    if (step?.operation === 'audio') now += 2000;
    else if (step?.operation === 'visual') now += step.attempt === 1 ? 600 : 1100;
    await run(...args);
  };
  const result = await encodeWebJob(runner, 'input', request, () => {}, metrics);
  assert.deepEqual(Buffer.from(result.previews[0]!.image.bytes), valid);
  assert.equal(metrics.cuts[0]!.visualSearch!.stop, 'time');
  assert.equal(metrics.cuts[0]!.visualSearch!.elapsedMs, 13_700);
});

test('cancellation propagates even after retaining a valid result', async () => {
  const { runner, metrics } = fixture([webp(1_260_000), webp(500_000)]);
  const run = runner.run;
  const controller = new AbortController();
  runner.checkCancelled = () => controller.signal.throwIfAborted();
  runner.run = async (...args) => {
    const step = args[3];
    if (step?.operation === 'visual' && step.attempt === 3) controller.abort();
    controller.signal.throwIfAborted();
    await run(...args);
  };
  await assert.rejects(encodeWebJob(runner, 'input', request, () => {}, metrics), { name: 'AbortError' });
});

test('large estimates use a moderate first encode and repeated overshoot changes geometry', () => {
  const initial = chooseVisual({ ...plan, videoSeconds: 60 }, first, [], 155_000_000, 'balanced', false, false,
    { adaptiveSearch: true })!;
  assert.deepEqual(initial, { fps: 6, quality: 45, resolution: 192 });
  const oversized = [{ ...first, bytes: 3_200_000 }, { ...first, quality: 30, bytes: 2_000_000 }];
  const recovery = chooseVisual(plan, first, oversized, undefined, 'balanced', false, false, { adaptiveSearch: true })!;
  assert.ok(recovery.fps < first.fps || recovery.resolution < first.resolution);
  const structure = sampleVisualStructure(webp(200))!;
  assert.equal(structure.frames, 2);
  const samples = [0, 2].map(start => ({ start, duration: 1, bytes: 1000, ms: 1, startupBytes: 800 }));
  assert.equal(estimateWithStartup(samples, 60), 45_000);
});
