import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { readStoredZip } from '../web-companion/zip.mjs';

const work = resolve('.cache/v522/browser');
mkdirSync(work, { recursive: true });
const image = process.env.ZSS_WEB_TEST_IMAGE || 'zapsticker-web:v522-local';
const container = 'zss-v522-smoke-' + randomBytes(5).toString('hex');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000 }).trim();
const assets = process.env.ZSS_WEB_TEST_ASSETS || 'desktop/dist/web-production/assets';
const wasm = readdirSync(assets).find(name => name.endsWith('.wasm'));
const expectedCore = process.env.ZSS_WEB_TEST_CORE || '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7';
const candidateReport = process.env.ZSS_WEB_TEST_CANDIDATE_REPORT;
let browser;
try {
  docker('run', '-d', '--name', container, '-p', '127.0.0.1::8080', image);
  const port = Number(docker('port', container, '8080/tcp').split(':').at(-1));
  const nginx = new URL('http://127.0.0.1:' + port);
  for (let index = 0; index < 40; index++) {
    if (await fetch(new URL('/healthz', nginx)).then(result => result.ok, () => false)) break;
    if (index === 39) throw new Error('O Nginx local não respondeu ao health.');
    await delay(200);
  }
  const health = await fetch(new URL('/healthz', nginx));
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('strict-transport-security'), null);
  const proxy = await fetch(nginx, { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(proxy.headers.get('strict-transport-security'), 'max-age=31536000');
  assert.equal(proxy.headers.get('x-frame-options'), 'DENY');
  assert.equal(proxy.headers.get('x-content-type-options'), 'nosniff');
  assert.match(proxy.headers.get('permissions-policy'), /microphone=\(\)/);
  const html = await proxy.text();
  assert.match(html, /connect-src 'self' blob:;/);
  assert.equal((await fetch(new URL('/sobre.html', nginx))).status, 200);
  for (const path of ['/admin', '/invites', '/media/test', '/api/delivery/health', '/assets/unknown.wasm', '/assets/index.js.map', '/.env']) {
    assert.equal((await fetch(new URL(path, nginx), { headers: { Accept: 'text/html' } })).status, 404);
  }
  const resource = await fetch(new URL('/assets/' + wasm, nginx), { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(resource.headers.get('content-type'), 'application/wasm');
  assert.equal(resource.headers.get('content-encoding'), 'gzip');
  assert.match(resource.headers.get('cache-control'), /immutable/);
  assert.equal(createHash('sha256').update(Buffer.from(await resource.arrayBuffer())).digest('hex'), expectedCore);
  if (candidateReport) {
    const license = await (await fetch(new URL('/licencas/index.html', nginx))).text();
    assert.match(license, /fontes-ffmpeg-wasm\.tar\.gz/);
    const provenance = await (await fetch(new URL('/licencas/core.json', nginx))).json();
    assert.equal(provenance.binary_sha256['esm/ffmpeg-core.wasm'], expectedCore);
    const source = await fetch(new URL('/licencas/fontes-ffmpeg-wasm.tar.gz', nginx));
    assert.equal(source.status, 200);
    assert.equal(createHash('sha256').update(Buffer.from(await source.arrayBuffer())).digest('hex'), provenance.source_sha256);
    const editor = await fetch(new URL('/licencas/codigo-editor.zip', nginx));
    assert.equal(editor.status, 200);
    assert.equal(createHash('sha256').update(Buffer.from(await editor.arrayBuffer())).digest('hex'), provenance.editor_source_sha256);
  }
  console.log('Nginx: health, cache, gzip, MIME, hash, headers e rotas privadas negadas.');

  const input = resolve(work, 'synthetic.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=navy:s=160x90:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=48000', '-t', '2', '-vf',
    "drawbox=x=12:y=12:w=54:h=54:c=yellow:t=fill:enable='between(t,0.5,1.5)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input], { timeout: 30_000 });

  const playwright = process.env.ZSS_PLAYWRIGHT || '.cache/v50-browser/node_modules/playwright-core/index.mjs';
  const { chromium } = await import(pathToFileURL(resolve(playwright)));
  const base = new URL(process.env.ZSS_WEB_TEST_URL || nginx);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
  browser = await chromium.launch({ executablePath: process.env.ZSS_WEB_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    ignoreHTTPSErrors: process.env.ZSS_WEB_TEST_LOCAL_TLS === '1' });
  const seen = [];
  context.on('request', req => { if (/^https?:/.test(req.url())) seen.push(new URL(req.url())); });
  const page = await context.newPage();
  await page.goto(base.href);
  assert.ok(await page.evaluate(() => isSecureContext && typeof Worker === 'function'));
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Sobre e privacidade' }).click();
  const about = await popup;
  await about.getByRole('heading', { name: 'Privacidade', exact: true }).waitFor();
  for (const section of ['Uso', 'Compatibilidade', 'Licenças']) await about.getByRole('navigation').getByRole('link', { name: section }).click();
  assert.ok(await about.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await about.close();
  const selected = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Escolher vídeo' }).click();
  await (await selected).setFiles(input);
  await page.getByText('O vídeo inteiro está selecionado.').waitFor();
  assert.ok(await page.evaluate(() => document.querySelector('main.app').scrollWidth <= innerWidth + 1));
  await page.route('**/*.wasm', route => route.abort('internetdisconnected'));
  const create = page.getByRole('button', { name: 'Criar figurinha', exact: true });
  await create.click();
  await page.locator('.simple-creation [role="alert"]').waitFor({ timeout: 25_000 });
  await page.unroute('**/*.wasm');
  await create.click();
  const zip = page.getByRole('link', { name: 'Baixar WebP e áudio (ZIP)' });
  await zip.waitFor({ timeout: 45_000 });
  await page.waitForFunction(() => document.querySelector('.web-export-result img')?.naturalWidth === 512);
  const download = page.waitForEvent('download');
  await zip.click();
  const file = resolve(work, 'preview.zip');
  await (await download).saveAs(file);
  const entries = readStoredZip(readFileSync(file), { maxBytes: 1024 ** 2 * 2, minEntries: 3, maxEntries: 3, maxName: 100, entryLimit: () => 1024 ** 2 });
  assert.deepEqual([...entries.keys()].sort(), ['corte-01.ogg', 'corte-01.webp', 'manifest.json']);
  if (candidateReport) {
    const settings = JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))).cuts[0];
    await page.getByText('Detalhes da conversão', { exact: true }).click();
    const performance = JSON.parse(await page.getByRole('textbox', { name: 'Relatório de desempenho' }).inputValue());
    assert.equal(performance.cuts[0].visualSearch.mode, 'fast');
    assert.ok(performance.attempts > 0);
    assert.ok(Math.abs(settings.animationMs - settings.audioMs) <= 120);
    assert.deepEqual([settings.width, settings.height], [512, 512]);
    writeFileSync(candidateReport, JSON.stringify({ wasmSha256: expectedCore, settings, performance }, null, 2));
  }
  assert.equal(await page.getByRole('button', { name: /Receber pelo WhatsApp/ }).count(), 0);
  assert.ok(seen.every(url => url.origin === base.origin && !url.pathname.startsWith('/api/')));
  console.log('Chromium mobile: navegação, isolamento, recuperação de erro WASM, conversão básica e ZIP.');
} finally {
  await browser?.close();
  spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore', timeout: 20_000 });
}
