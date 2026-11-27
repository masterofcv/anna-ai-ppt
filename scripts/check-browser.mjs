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
const output = resolve(root, 'artifacts/browser');
mkdirSync(output, { recursive: true });
const clean = value => String(value)
  .replace(/([?&](?:t|token)=)[^\s&"'<>]+/gi, '$1[REDACTED]')
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');

const probe = createServer();
await new Promise((accept, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', accept); });
const port = probe.address().port;
await new Promise(accept => probe.close(accept));
const base = `http://127.0.0.1:${port}`;
const harness = spawn(process.execPath, ['scripts/harness.mjs', 'off', String(port)], {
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
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  await restrict(context);
  const page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(clean(error.message)));
  let aiCalls = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/session/call') return;
    const namespace = request.postDataJSON()?.ns;
    if (['llm', 'agent', 'image', 'upload'].includes(namespace)) aiCalls++;
  });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  const app = page.frameLocator('#app');
  await expect(app.getByRole('button', { name: /开始两页 PPT 测试/ })).toBeEnabled({ timeout: 15_000 });
  await expect(app.getByRole('status')).toHaveText('Anna 接入模式');
  await expect(app.getByText('主题生成入口尚未开放', { exact: true })).toBeVisible();
  await app.locator('.app-shell').screenshot({ path: resolve(output, 'welcome-harness.png') });
  report.checks.push('Harness session + SDK handshake + explicit test entrance');

  await app.getByRole('button', { name: '竖版 9:16', exact: true }).click();
  await app.getByRole('button', { name: /开始两页 PPT 测试/ }).click();
  await expect(app.getByRole('heading', { name: '我的第一份演示稿' })).toBeVisible();
  await expect(app.getByRole('button', { name: '竖版 9:16', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await saved(app);
  const originalTitle = await app.getByLabel(/页面标题/).inputValue();
  await app.locator('.thumbnail-button').nth(1).click();
  const title = '局部修改验证：预算与行动';
  const body = ['预算 12.5 万元，周期 6 周。', '只修改当前页，第一页保持原文。'];
  await app.getByLabel(/页面标题/).fill(title);
  await app.getByLabel(/正文要点/).fill(body.join('\n'));
  await saved(app);
  await app.locator('.thumbnail-button').nth(0).click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue(originalTitle);
  await app.locator('.thumbnail-button').nth(1).click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue(title);
  await app.locator('.app-shell').screenshot({ path: resolve(output, 'editor-portrait.png') });
  const portraitPath = await download(page, app, 'browser-portrait.pptx', 'portrait');
  report.checks.push('Portrait entry + native edit + other page preserved + iframe download');

  await app.getByRole('button', { name: '↑ 前移', exact: true }).click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue(title);
  await app.getByRole('button', { name: '横版 16:9', exact: true }).click();
  await saved(app);
  await app.locator('.app-shell').screenshot({ path: resolve(output, 'editor-landscape.png') });
  const landscapePath = await download(page, app, 'browser-landscape.pptx', 'landscape');
  report.checks.push('Stable page identity after reorder + landscape iframe download');

  await app.locator('body').evaluate(() => window.location.reload());
  await expect(app.getByRole('button', { name: /继续编辑两页稿/ })).toBeEnabled({ timeout: 15_000 });
  await app.getByRole('button', { name: /继续编辑两页稿/ }).click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue(title);
  await expect(app.getByRole('button', { name: '横版 16:9', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await saved(app);
  report.checks.push('App iframe reload restores saved content, order and orientation');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(app.getByRole('button', { name: /两页/ }).filter({ hasText: /测试|继续编辑/ })).toBeEnabled({ timeout: 15_000 });
  report.fullDashboardRefreshRestoresDraft = await app.getByRole('button', { name: /继续编辑两页稿/ }).count() > 0;
  assert.equal(aiCalls, 0);
  report.checks.push('No AI or upload calls during the browser workflow');
  await context.close();

  const edited = editSlide(createExample(), 'page-key-points', { title, body });
  const expectedFiles = [
    { path: portraitPath, deck: setOrientation(edited, 'portrait') },
    { path: landscapePath, deck: moveSlide(edited, 'page-key-points', -1) },
  ];
  const verified = spawnSync(process.env.ANNA_PPT_PYTHON || 'python', ['-X', 'utf8', 'scripts/check-pptx.py'], {
    cwd: root, input: JSON.stringify(expectedFiles), encoding: 'utf8', timeout: 30_000,
  });
  if (verified.error) throw verified.error;
  assert.equal(verified.status, 0, verified.stderr);
  report.pptxStructure = JSON.parse(verified.stdout);
  report.checks.push('Actual browser downloads retain two pages, aspect ratio, Chinese native text and independent pictures');

  for (const width of [390, 320]) {
    const small = await browser.newContext({ viewport: { width, height: 844 }, acceptDownloads: true });
    await restrict(small);
    const standalone = await small.newPage();
    standalone.on('pageerror', error => report.pageErrors.push(clean(error.message)));
    await standalone.goto(`${base}/anna-apps/ai-ppt/dev/index.html`);
    await expect(standalone.getByRole('button', { name: /开始两页 PPT 测试/ })).toBeEnabled();
    await expect(standalone.getByRole('status')).toHaveText('独立界面预览 · 仅本次会话');
    await standalone.getByRole('button', { name: /开始两页 PPT 测试/ }).click();
    await expect(standalone.getByRole('heading', { name: '我的第一份演示稿' })).toBeVisible();
    assert.ok(await standalone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await standalone.locator('.app-shell').screenshot({ path: resolve(output, `editor-${width}px.png`) });
    report.checks.push(`${width}px standalone entrance and editor have no horizontal page overflow`);
    await small.close();
  }
  assert.deepEqual(report.pageErrors, []);
  assert.equal(report.remoteRequestsBlocked, 0);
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
