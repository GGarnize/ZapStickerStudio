// Copyright holders retain their rights until the publication candidate is approved.
// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspectOpus, inspectSticker } from '../web-companion/media.mjs';

const [baseline, candidate, outputArgument] = process.argv.slice(2);
assert.ok(baseline && candidate && outputArgument, 'Uso: node test/v523-wasm-regression.mjs <esm-original> <esm-candidato> <relatorio.json>');
const playwright = process.env.ZSS_PLAYWRIGHT || '.cache/v50-browser/node_modules/playwright-core/index.mjs';
const browsers = await import(pathToFileURL(resolve(playwright)));
const output = resolve(outputArgument);
const workspace = join(dirname(output), 'synthetic-fixtures');
await mkdir(workspace, { recursive: true });
const reuseFixtures = process.env.ZSS_WASM_REUSE_FIXTURES === '1';

const cases = [
  { name: 'h264', ext: 'mp4', video: ['-c:v', 'libx264'], audio: ['-c:a', 'aac'] },
  { name: 'hevc', ext: 'mp4', video: ['-c:v', 'libx265', '-x265-params', 'pools=1:frame-threads=1:log-level=error'], audio: ['-c:a', 'aac'] },
  { name: 'webm', ext: 'webm', video: ['-c:v', 'libvpx-vp9'], audio: ['-c:a', 'libopus'] },
  { name: 'silent', ext: 'mp4', video: ['-c:v', 'libx264'], audio: [] },
];
const files = new Map();
for (const sample of cases) {
  const file = join(workspace, `${sample.name}.${sample.ext}`);
  if (!reuseFixtures) execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=12',
    ...(sample.audio.length ? ['-f', 'lavfi', '-i', 'sine=f=600:r=48000'] : []), '-t', '2', '-pix_fmt', 'yuv420p',
    ...sample.video, ...sample.audio, file], { timeout: 30_000 });
  files.set(`/fixture/${sample.name}`, file);
}
const transparent = join(workspace, 'alpha.png');
if (!reuseFixtures) execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
  'color=black@0.0:s=64x64,format=rgba', '-frames:v', '1', transparent], { timeout: 30_000 });
files.set('/fixture/alpha', transparent);

const names = { js: 'text/javascript', wasm: 'application/wasm' };
const enginePaths = Object.fromEntries(Object.entries({ baseline, candidate }).filter(([, path]) => path !== '-'));
assert.ok(Object.keys(enginePaths).length > 0);
const wrapper = resolve('desktop/node_modules/@ffmpeg/ffmpeg/dist/esm');
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/') return response.end('<!doctype html><meta charset=utf-8><title>WASM regression</title>');
    let file = files.get(url.pathname);
    const worker = /^\/wrapper\/([A-Za-z-]+\.js)$/.exec(url.pathname);
    if (worker) file = join(wrapper, worker[1]);
    const core = /^\/(baseline|candidate)\/(ffmpeg-core\.(?:js|wasm))$/.exec(url.pathname);
    if (core) file = resolve(enginePaths[core[1]], core[2]);
    if (!file) return response.writeHead(404).end();
    response.setHeader('content-type', names[extname(file).slice(1)] || 'application/octet-stream');
    response.end(await readFile(file));
  } catch {
    response.writeHead(500).end();
  }
});
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { cores: {}, fixtures: {}, runs: [] };
for (const [name, file] of files) report.fixtures[name] = sha256(await readFile(file));
for (const [name, directory] of Object.entries(enginePaths)) {
  report.cores[name] = {};
  for (const ext of ['js', 'wasm']) report.cores[name][ext] = sha256(await readFile(join(directory, `ffmpeg-core.${ext}`)));
}
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const base = `http://127.0.0.1:${server.address().port}`;

try {
  for (const browserName of ['chromium', 'firefox']) {
    const executablePath = browserName === 'chromium' ? process.env.ZSS_WEB_BROWSER : process.env.ZSS_FIREFOX;
    const browser = await browsers[browserName].launch(executablePath ? { executablePath } : {});
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 },
        ...(browserName === 'chromium' ? { isMobile: true, hasTouch: true } : {}) });
      await page.goto(base);
      for (const variant of Object.keys(enginePaths)) {
        const measured = await page.evaluate(async ({ variant, cases }) => {
          const { FFmpeg } = await import('/wrapper/index.js');
          const engine = new FFmpeg();
          let log = [];
          engine.on('log', entry => log.push(entry.message));
          const command = async (...args) => {
            log = [];
            const code = await engine.exec(['-hide_banner', ...args]);
            if (code !== 0) throw new Error(`Conversão ${variant}: ${args.join(' ')}: ${log.slice(-5).join(' ')}`);
            return log.join('\n');
          };
          const path = `/${variant}/ffmpeg-core`;
          const fetchBytes = async url => new Uint8Array(await (await fetch(url)).arrayBuffer());
          const result = {};
          try {
            await engine.load({ coreURL: new URL(`${path}.js`, location.href).href, wasmURL: new URL(`${path}.wasm`, location.href).href });
            result.configuration = (await command('-version')).split('\n').slice(0, 3);
            result.outputs = [];
            for (const sample of cases) {
              const input = `clip.${sample.ext}`;
              await engine.writeFile(input, await fetchBytes(`/fixture/${sample.name}`));
              await command('-ss', '0.5', '-i', input, '-t', '1', '-an', '-vf',
                'fps=12,scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2',
                '-c:v', 'libwebp_anim', '-quality', '80', '-loop', '0', 'sticker.webp');
              const ogg = [];
              if (sample.audio.length) {
                await command('-ss', '0.5', '-i', input, '-t', '1', '-vn', '-c:a', 'libopus', '-b:a', '64k', 'track.ogg');
                ogg.push(...await engine.readFile('track.ogg'));
                await engine.deleteFile('track.ogg');
              }
              result.outputs.push({ name: sample.name, webp: [...await engine.readFile('sticker.webp')], ogg });
              await engine.deleteFile('sticker.webp');
              await engine.deleteFile(input);
            }
            await engine.writeFile('alpha.png', await fetchBytes('/fixture/alpha'));
            await command('-i', 'alpha.png', '-vf', 'scale=512:512', '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1', 'static.webp');
            result.static = [...await engine.readFile('static.webp')];
            return result;
          } finally { engine.terminate(); }
        }, { variant, cases });

        const still = Buffer.from(measured.static);
        assert.equal(inspectSticker(still, { staticImage: true, allowSimpleStatic: true }).durationMs, 0);
        const staticFile = join(workspace, 'static-verified.webp');
        await writeFile(staticFile, still);
        const rgba = execFileSync('ffmpeg', ['-v', 'error', '-i', staticFile, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { timeout: 15_000 });
        assert.equal(rgba.length, 512 * 512 * 4);
        assert.equal(rgba[3], 0);
        const media = measured.outputs.map(({ name, webp, ogg }) => {
          const visual = inspectSticker(Buffer.from(webp));
          const audio = ogg.length ? inspectOpus(Buffer.from(ogg)) : null;
          assert.ok(visual.frameEnds.length > 1);
          assert.ok(visual.durationMs >= 900 && visual.durationMs <= 1100, `${variant}/${name}: duração WebP ${visual.durationMs}`);
          if (audio) assert.ok(Math.abs(audio.durationMs - visual.durationMs) <= 120, `${variant}/${name}: diferença A/V`);
          assert.equal(Boolean(audio), name !== 'silent');
          return { name, width: 512, height: 512, frames: visual.frameEnds.length, webpBytes: webp.length, opusBytes: ogg.length,
            webpSha256: sha256(Buffer.from(webp)), opusSha256: ogg.length ? sha256(Buffer.from(ogg)) : null,
            visualMs: visual.durationMs, audioMs: audio?.durationMs ?? 0 };
        });
        report.runs.push({ browser: browserName, variant, configuration: measured.configuration, media, transparent: true });
        await writeFile(output, JSON.stringify(report, null, 2) + '\n');
      }
    } finally { await browser.close(); }
  }
} finally { server.close(); }
