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
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  await restrict(context);
  const page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(clean(error.message)));
  await page.goto(base);
  const app = page.frameLocator('#app');
  await expect(app.getByRole('button', { name: '生成大纲', exact: true })).toBeVisible();
  await app.getByLabel('总页数', { exact: true }).fill('4');
  await app.getByLabel('总页数', { exact: true }).fill('6');
  await app.getByLabel('主题或资料', { exact: true }).fill('校园节水项目，10 页。预算 12.5 万元。调研 100 人。计划 6 周。每周复盘。成果展示。');
  await expect(app.getByRole('button', { name: '生成大纲', exact: true })).toBeDisabled();
  await app.getByRole('checkbox').check();
  await app.getByRole('button', { name: '竖版 9:16', exact: true }).click();
  await app.getByRole('checkbox').check();
  await app.getByRole('button', { name: '生成大纲', exact: true }).click();
  await expect(app.getByRole('heading', { name: '审核逐页大纲' })).toBeVisible();
  await expect(app.locator('.outline-card')).toHaveCount(6);
  await app.getByRole('button', { name: '添加一页', exact: true }).click();
  await expect(app.locator('.outline-card')).toHaveCount(7);
  await app.getByRole('button', { name: '删除', exact: true }).last().click();
  await app.getByRole('button', { name: /海洋蓝/ }).click();
  await app.getByRole('button', { name: '仅排版大纲', exact: true }).click();
  await saved(app);
  await expect(app.locator('.thumbnail-button')).toHaveCount(6);
  const firstTitle = await app.getByLabel(/页面标题/).inputValue();
  await app.locator('.thumbnail-button').nth(2).click();
  await app.getByLabel(/页面标题/).fill('第三页修改');
  await app.getByLabel(/正文要点/).fill('预算 12.5 万元，周期 6 周。');
  await saved(app);
  await app.locator('.thumbnail-button').first().click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue(firstTitle);
  await app.locator('.thumbnail-button').nth(2).click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue('第三页修改');
  const path = await download(page, app, 'six-page-portrait.pptx', 'portrait');
  await app.locator('.app-shell').screenshot({ path: resolve(output, 'composer-editor.png') });
  await app.getByRole('button', { name: '▷ 播放', exact: true }).click();
  await app.getByRole('button', { name: '下一页 →', exact: true }).click();
  await expect(app.getByRole('dialog')).toContainText('第 4 页 / 6');
  await app.getByRole('button', { name: '退出播放 · Esc', exact: true }).click();
  const backupEvent = page.waitForEvent('download');
  await app.getByRole('button', { name: '备份草稿', exact: true }).click();
  const backup = await backupEvent;
  const backupPath = resolve(output, 'six-page-draft.json');
  await backup.saveAs(backupPath);
  await app.locator('body').evaluate(() => window.location.reload());
  await expect(app.getByRole('button', { name: '继续当前作品' })).toBeEnabled({ timeout: 15000 });
  await app.getByRole('button', { name: '继续当前作品' }).click();
  await expect(app.locator('.thumbnail-button')).toHaveCount(6);
  await app.locator('.thumbnail-button').nth(2).click();
  await expect(app.getByLabel(/页面标题/)).toHaveValue('第三页修改');
  const verified = spawnSync('python', ['-X', 'utf8', '-c', "import sys,zipfile,xml.etree.ElementTree as E; z=zipfile.ZipFile(sys.argv[1]); r=E.fromstring(z.read('ppt/presentation.xml')); n={'p':'http://schemas.openxmlformats.org/presentationml/2006/main'}; assert len(r.find('p:sldIdLst',n))==6; sz=r.find('p:sldSz',n); assert int(sz.attrib['cx'])*16==int(sz.attrib['cy'])*9; assert z.testzip() is None; assert '第三页修改' in z.read('ppt/slides/slide3.xml').decode(); print('six-page editable Chinese portrait PPTX passed')", path], {encoding:'utf8'});
  assert.equal(verified.status, 0, verified.stderr);
  const standalone = await context.newPage();
  await standalone.setViewportSize({ width: 320, height: 844 });
  await standalone.goto(`${base}/anna-apps/ai-ppt/dev/index.html`);
  await standalone.getByLabel('打开本地草稿备份').setInputFiles(backupPath);
  await expect(standalone.locator('.thumbnail-button')).toHaveCount(6);
  assert.ok(await standalone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await standalone.locator('.thumbnail-button').nth(2).click();
  await expect(standalone.getByLabel(/页面标题/)).toHaveValue('第三页修改');
  await standalone.getByRole('button', { name: '横版 16:9', exact: true }).click();
  await download(standalone, standalone, 'six-page-landscape.pptx', 'landscape');
  await standalone.close();
  assert.deepEqual(report.pageErrors, []);
  report.checks.push('Page-count conflict requires explicit confirmation', 'Outline add/delete synchronizes count', 'Six-page portrait with selected theme', 'Only page three edited', 'Actual iframe PPTX download + ZIP/XML/count/geometry', 'Playback advances beyond page two', 'Iframe reload restores six-page edited deck');
  report.checks.push('JSON backup reopens six-page edited draft in a new independent page', '320px editor has no horizontal overflow', 'Landscape browser download after restore');
  report.result = 'pass';
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.result = 'fail';
  report.error = clean(error.message);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  writeFileSync(resolve(output, 'composer-verification.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  // Terminate only the process tree created above, leaving the user's port-5180 Harness alone.
  if (harness.exitCode === null && harness.pid) {
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(harness.pid), '/T', '/F'], { stdio: 'ignore' });
    else harness.kill('SIGTERM');
  }
}
