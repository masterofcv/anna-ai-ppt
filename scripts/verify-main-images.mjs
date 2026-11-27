import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mockImageBytes } from './mock-image-bytes.mjs';
// Dedicated headless CI browser + dedicated local Harness. Does not control a personal browser.
// No trace, video, parent dashboard screenshot, session payload, or signed URL is retained.
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { createExample, editSlide, moveSlide, setOrientation } from '../src/model/deck.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(root, '.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const output = resolve(root, 'artifacts/main-images-mock');
mkdirSync(output, { recursive: true });
const clean = value => String(value)
  .replace(/([?&](?:t|token)=)[^\s&"'<>]+/gi, '$1[REDACTED]')
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');

const probe = createServer();
await new Promise((accept, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', accept); });
const port = probe.address().port;
await new Promise(accept => probe.close(accept));
const base = `http://127.0.0.1:${port}`;
const harness = spawn(process.execPath, ['scripts/harness.mjs', 'mock', String(port)], {
  cwd: root, stdio: ['ignore', 'ignore', 'pipe'],
});
let startupError = '';
harness.stderr.on('data', bytes => { startupError = clean(startupError + bytes.toString('utf8')).slice(-1200); });
const report = { checks: [], downloads: [], pageErrors: [], remoteRequestsBlocked: 0, fullDashboardRefreshRestoresDraft: null, officeOpenAndEdit: 'not_verified' };
let browser;

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (harness.exitCode !== null) throw new Error(`Test Harness exited: ${startupError}`);
    try {
      const response = await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch { /* startup */ }
    await pause(200);
  }
  throw new Error(`Test Harness did not become ready: ${startupError}`);
}
async function restrict(context) {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    report.remoteRequestsBlocked++;
    return route.abort();
  });
}
async function saved(app) {
  await expect(app.getByRole('status')).toBeVisible();
  await expect(app.getByRole('status')).toHaveText('Anna 存储已确认', { timeout: 10_000 });
}
async function download(page, app, filename, orientation) {
  const event = page.waitForEvent('download', { timeout: 15_000 });
  await app.getByRole('button', { name: '↓ 下载 PPTX', exact: true }).click();
  const file = await event;
  assert.equal(await file.failure(), null);
  assert.ok(file.suggestedFilename().endsWith(`${orientation === 'portrait' ? '竖版' : '横版'}.pptx`));
  const path = resolve(output, filename);
  await file.saveAs(path);
  report.downloads.push({ filename, orientation, suggestedFilename: file.suggestedFilename() });
  return path;
}

try {
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  const jobs = new Map();
  const uploads = new Map();
  const byKey = new Map();
  let submissions = 0;
  let textCalls = 0;
  let allowLastAsset = false;
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol)) return route.abort();
    const respond = result => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
    if (url.pathname.startsWith('/mock-upload/')) return route.fulfill({ status: 200, contentType: 'image/png', body: uploads.get(url.pathname.slice('/mock-upload/'.length)) });
    if (url.pathname.startsWith('/mock-asset/')) {
      const index = Number(url.pathname.match(/(\d+)\.png/)[1]);
      if (index === 5 && !allowLastAsset) return route.fulfill({ status: 404, body: 'temporary missing artifact' });
      return route.fulfill({ status: 200, contentType: 'image/png', body: mockImageBytes(index) });
    }
    if (url.pathname === '/api/session/call') {
      const call = request.postDataJSON();
      if (call.ns === 'llm' && call.method === 'complete') textCalls++;
      if (call.ns === 'upload' && call.method === 'inline') {
        assert.equal(call.args.purpose, 'user_artifact');
        const bytes = Buffer.from(call.args.content_b64, 'base64');
        const key = createHash('sha256').update(bytes).digest('hex');
        uploads.set(key, bytes);
        return respond({ r2_key: key, download_url: base + '/mock-upload/' + key });
      }
      if (call.ns === 'upload' && call.method === 'confirm') return respond({ download_url: base + '/mock-upload/' + call.args.r2_key });
      if (call.ns === 'llm' && call.method === 'catalog') return respond({ models: [{ modelName: 'mock-image-model', isUserPreferred: true, capabilities: { jobs: true, options: { resolution: { values: ['0.5K'] }, aspect_ratio: { values: ['3:2'] } } }, pricing: { cuByResolution: { '0.5K': 1 } } }], quota: { remainingCU: 1000 } });
      if (call.ns === 'image' && call.method === 'generateAsync') {
        assert.equal(call.args.n, 1);
        if (!byKey.has(call.args.idempotencyKey)) {
          const index = submissions++;
          const jobId = 'ijob_mock_' + index;
          byKey.set(call.args.idempotencyKey, jobId);
          jobs.set(jobId, { index, prompt: call.args.prompt });
        }
        return respond({ jobId: byKey.get(call.args.idempotencyKey), kind: 'image', state: 'queued', idempotentReplay: false, deadlineAt: new Date(Date.now() + 60000).toISOString() });
      }
      if (call.ns === 'image' && call.method === 'getJob') {
        const { index } = jobs.get(call.args.jobId);
        return respond({ jobId: call.args.jobId, state: 'succeeded', model: 'mock-image-model', billedCostCU: 0, result: { images: [{ url: base + '/mock-asset/' + index + '.png', r2Key: 'mock/' + index + '.png', width: 96, height: 64 }] } });
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(base);
  const app = page.frameLocator('#app');
  await expect(app.getByRole('button', { name: '生成大纲', exact: true })).toBeVisible();
  await app.getByLabel('主题或资料', { exact: true }).fill('环保主题，至少包含 6 张图片。');
  await app.getByRole('button', { name: '生成大纲', exact: true }).click();
  await expect(app.locator('.outline-card')).toHaveCount(6);
  await expect(app.getByText(/配图已插入 0 \/ 6 张/)).toBeVisible();
  await app.getByRole('button', { name: '生成 6 页 PPT', exact: true }).click();
  await expect(app.getByRole('button', { name: '编辑已完成内容', exact: true })).toBeVisible({ timeout: 60000 });
  assert.equal(submissions, 6);
  assert.equal(textCalls, 7);
  await expect(app.getByText(/配图已插入 5 \/ 6 张/)).toBeVisible();
  await app.getByRole('button', { name: '编辑已完成内容', exact: true }).click();
  await expect(app.getByRole('button', { name: '↓ 下载 PPTX', exact: true })).toBeDisabled();
  await saved(app);
  await app.getByRole('button', { name: '创建首页', exact: true }).click();
  allowLastAsset = true;
  await app.getByRole('button', { name: '重试未完成页面', exact: true }).click();
  await expect(app.locator('.thumbnail-button')).toHaveCount(6, { timeout: 20000 });
  await expect(app.locator('.thumbnail-frame img')).toHaveCount(6);
  assert.equal(submissions, 6);
  assert.equal(textCalls, 7);
  const hashes = [...jobs.values()].map(({ index }) => createHash('sha256').update(mockImageBytes(index)).digest('hex'));
  for (const orientation of ['landscape', 'portrait']) {
    await app.getByRole('button', { name: orientation === 'landscape' ? '横版 16:9' : '竖版 9:16', exact: true }).click();
    const file = await download(page, app, 'six-images-' + orientation + '.pptx', orientation);
    const checked = spawnSync('python', ['-X', 'utf8', 'scripts/check-pictured-deck.py', file, JSON.stringify(hashes), orientation], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
    await app.locator('.app-shell').screenshot({ path: resolve(output, orientation + '.png') });
  }
  await saved(app);
  await app.locator('body').evaluate(() => window.location.reload());
  await expect(app.getByRole('button', { name: '继续当前作品' })).toBeEnabled({ timeout: 30000 });
  await app.getByRole('button', { name: '继续当前作品' }).click();
  await expect(app.locator('.thumbnail-frame img')).toHaveCount(6);
  assert.equal(submissions, 6);
  await saved(app);
  await app.getByRole('button', { name: '创建首页', exact: true }).click();
  await app.getByLabel('主题或资料', { exact: true }).fill('纯文字环保主题，不要图片。');
  await app.getByLabel('总页数', { exact: true }).fill('2');
  await app.getByRole('button', { name: '生成大纲', exact: true }).click();
  await app.getByRole('button', { name: '生成 2 页 PPT', exact: true }).click();
  await expect(app.locator('.thumbnail-button')).toHaveCount(2);
  assert.equal(submissions, 6);
  await expect(app.locator('.thumbnail-frame img')).toHaveCount(0);
  report.checks.push('Main App minimum six-picture plan', 'Six SDK image jobs with distinct simulated picture resources', 'One resource fails: preserves text and five pictures; full export disabled', 'Retry reads existing job without new image or LLM calls', 'Landscape and portrait PPTX each contain six exact distinct assets and native text', 'Iframe reload restores pictures without generation', 'Pure-text request makes zero new image calls');
  report.mockLayer = 'HTTP RPC backend test double; official browser SDK and App code unchanged';
  report.imageSubmissions = submissions;
  report.result = 'pass';
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.result = 'fail';
  report.error = clean(error.message);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  writeFileSync(resolve(output, 'verification.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  // Terminate only the process tree created above, leaving the user's port-5180 Harness alone.
  if (harness.exitCode === null && harness.pid) {
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(harness.pid), '/T', '/F'], { stdio: 'ignore' });
    else harness.kill('SIGTERM');
  }
}
