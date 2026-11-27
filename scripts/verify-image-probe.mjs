// Isolated phase-0 proof. Every Harness is forced to Mock and uses a fresh local port.
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { EXAMPLE_IMAGE } from '../src/assets/example-image.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(root, '.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const output = resolve(root, 'artifacts/image-probe');
mkdirSync(output, { recursive: true });
const png = Buffer.from(EXAMPLE_IMAGE.split(',')[1], 'base64');
const hash = createHash('sha256').update(png).digest('hex');
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));
manifest.ui.bundle.entry = 'image-probe.html';
writeFileSync(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
const report = { result: 'running', checks: [], rpcCounts: {}, realImageCalls: 0, stagingVerified: false, officeOpenAndEdit: 'not_verified' };
const children = [];
let browser;
const clean = value => String(value).replace(/([?&](?:t|token)=)[^\s&"'<>]+/gi, '$1[REDACTED]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');
const media = createHttpServer((request, response) => {
  if (request.url === '/cors.png') response.setHeader('Access-Control-Allow-Origin', '*');
  if (request.url === '/invalid.png') { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('invalid image'); return; }
  if (request.url === '/corrupt.png') { response.setHeader('Access-Control-Allow-Origin', '*'); response.writeHead(200, { 'Content-Type': 'image/png' }); response.end('corrupt'); return; }
  response.writeHead(200, { 'Content-Type': 'image/png' });
  response.end(png);
});
await new Promise(accept => media.listen(0, '127.0.0.1', accept));
const mediaBase = `http://127.0.0.1:${media.address().port}`;

async function freePort() {
  const server = createServer();
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  const port = server.address().port;
  await new Promise(accept => server.close(accept));
  return port;
}

async function harness(name, imagePath, jobState = 'succeeded') {
  const port = await freePort();
  const image = { url: `${mediaBase}/${imagePath}`, r2Key: 'phase0/fixed.png', mimeType: 'image/png', width: 480, height: 288, expiresIn: 1800 };
  const terminal = { jobId: 'ijob_phase0', kind: 'image', state: jobState, result: { images: [image] }, error: { code: 'IMAGE_PROVIDER_ERROR', message: 'simulated provider failure' } };
  const rows = [
    { ns: 'llm', method: 'catalog', result: { models: [{ modelName: 'fal-ai/nano-banana-2', isUserPreferred: true, capabilities: { jobs: true } }] } },
    { ns: 'image', method: 'generate', result: { images: [{ ...image, r2_key: image.r2Key }], model: 'mock-image' } },
    { ns: 'image', method: 'generateAsync', result: { jobId: terminal.jobId, kind: 'image', state: 'queued', deadlineAt: new Date(Date.now() + 60000).toISOString(), idempotentReplay: false } },
    { ns: 'image', method: 'getJob', result: terminal },
  ];
  if (name === 'missing-fixture') rows.splice(1);
  const fixture = resolve(output, `${name}.jsonl`);
  writeFileSync(fixture, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const cli = fileURLToPath(import.meta.resolve('@anna-ai/cli'));
  const child = spawn(process.execPath, [cli, 'dev', '--slug', 'image-probe', '--manifest', resolve(output, 'manifest.json'), '--bundle', resolve(root, '.image-probe-bundle'), '--mock-llm', fixture, '--storage', 'legacy', '--port', String(port), '--no-watch'], {
    cwd: root,
    env: { ...process.env, UV_CACHE_DIR: resolve(root, '.uv-cache'), UV_TOOL_DIR: resolve(root, '.uv-tools'), UV_TOOL_BIN_DIR: resolve(root, '.uv-bin'), UV_PYTHON_DOWNLOADS: 'never' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.push(child);
  let stderr = '';
  child.stderr.on('data', bytes => { stderr = clean(stderr + bytes.toString('utf8')).slice(-1200); });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Mock Harness stopped: ${stderr}`);
    try { if ((await fetch(`${base}/api/config`)).ok) return base; } catch { /* starting */ }
    await pause(200);
  }
  throw new Error(`Mock Harness startup timeout: ${stderr}`);
}

async function contextPage(base, restrictCsp = false) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (restrictCsp && url.pathname.endsWith('/image-probe.html')) {
      const response = await route.fetch();
      return route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "connect-src 'self'; img-src 'self' data:" } });
    }
    if (['127.0.0.1', 'localhost'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    throw new Error('External browser request is forbidden in the Mock proof.');
  });
  const page = await context.newPage();
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/session/call') return;
    const args = request.postDataJSON();
    const key = `${args.ns}.${args.method}`;
    report.rpcCounts[key] = (report.rpcCounts[key] ?? 0) + 1;
  });
  await page.goto(base);
  const app = page.frameLocator('#app');
  await expect(app.getByRole('button', { name: 'sync', exact: true })).toBeEnabled({ timeout: 15000 });
  return { context, page, app };
}

try {
  const healthy = await harness('success', 'cors.png');
  const headers = await fetch(`${healthy}/anna-apps/image-probe/dev/image-probe.html`);
  report.harnessCspHeader = headers.headers.get('content-security-policy');
  browser = await chromium.launch({ headless: true });
  const { context, page, app } = await contextPage(healthy);
  for (const mode of ['sync', 'await', 'manual']) {
    await app.getByRole('button', { name: mode, exact: true }).click();
    await expect(app.getByTestId('asset-hash')).toHaveText(hash, { timeout: 15000 });
    await expect(app.locator('.slide img')).toHaveCount(1);
    assert.equal(await app.locator('.slide img').evaluate(img => img.complete && img.naturalWidth === 480 && img.naturalHeight === 288), true);
    report.checks.push(`Official SDK + native Mock ${mode}: resource fetch/decode/hash/preview`);
  }
  const countBefore = report.rpcCounts['image.generateAsync'];
  await app.getByRole('button', { name: 'await', exact: true }).click();
  assert.equal(report.rpcCounts['image.generateAsync'], countBefore);
  for (const orientation of ['landscape', 'portrait']) {
    await app.getByRole('button', { name: orientation === 'landscape' ? '横版' : '竖版', exact: true }).click();
    const download = page.waitForEvent('download');
    await app.getByRole('button', { name: '下载验证 PPTX', exact: true }).click();
    const file = await download;
    assert.equal(await file.failure(), null);
    await file.saveAs(resolve(output, `${orientation}.pptx`));
    const checked = spawnSync('python', ['-X', 'utf8', resolve(root, 'scripts/check-image-probe.py'), resolve(output, `${orientation}.pptx`), hash, orientation], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
    await app.locator('.preview-host').screenshot({ path: resolve(output, `${orientation}.png`) });
  }
  assert.equal(report.rpcCounts['image.generateAsync'], countBefore);
  report.checks.push('Cache, orientation changes and repeated downloads do not generate another image', 'Both downloaded PPTX files embed exact preview bytes, one independent image and native Chinese text');
  await context.close();
  const cspCase = await contextPage(healthy, true);
  await cspCase.app.getByRole('button', { name: 'sync', exact: true }).click();
  await expect(cspCase.app.getByRole('alert')).toBeVisible();
  await expect(cspCase.app.getByRole('button', { name: '下载验证 PPTX', exact: true })).toBeDisabled();
  report.checks.push('Simulated restrictive connect-src blocks cross-origin bytes even with CORS enabled');
  await cspCase.context.close();

  for (const [name, path, state, button] of [
    ['cors-blocked', 'blocked.png', 'succeeded', 'sync'],
    ['invalid-mime', 'invalid.png', 'succeeded', 'sync'],
    ['failed-job', 'cors.png', 'failed', 'await'],
    ['missing-fixture', 'cors.png', 'succeeded', 'sync'],
    ['wait-timeout', 'cors.png', 'running', 'await'],
    ['decode-failed', 'corrupt.png', 'succeeded', 'sync'],
  ]) {
    const { context: testContext, app: testApp } = await contextPage(await harness(name, path, state));
    await testApp.getByRole('button', { name: button, exact: true }).click();
    await expect(testApp.getByRole('alert')).toBeVisible({ timeout: 15000 });
    await expect(testApp.getByRole('button', { name: '下载验证 PPTX', exact: true })).toBeDisabled();
    report.checks.push(`${name}: explicit failure, export disabled, no text fallback`);
    await testContext.close();
  }
  report.result = 'pass';
} catch (error) {
  report.result = 'fail';
  report.error = clean(error.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const child of children) if (child.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  await new Promise(accept => media.close(accept));
  writeFileSync(resolve(output, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
