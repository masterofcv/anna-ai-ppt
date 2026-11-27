// Resume already-paid image jobs. All generation calls are blocked at the HTTP boundary.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const output = 'artifacts/real-dual-images';
const ledger = JSON.parse(readFileSync('AI_USAGE_LEDGER.json', 'utf8'));
const draft = JSON.parse(readFileSync(output + '/input-draft.json', 'utf8'));
draft.slides.forEach((slide, index) => {
  const call = ledger.calls.find(item => item.id === 'main-dual-' + (index + 1));
  Object.assign(slide.images[0], { status: 'failed', jobId: call.jobId, model: call.model, billedCU: call.actualCU });
});
writeFileSync(output + '/recovery-input.json', JSON.stringify(draft));
const browser = await chromium.launch({ headless: true });
const report = { blockedPaidCalls: 0, rpc: [] };
try {
  const page = await browser.newPage({ acceptDownloads: true });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== '/api/session/call') return route.continue();
    const call = request.postDataJSON();
    if (call.ns === 'llm' && call.method !== 'catalog' || call.ns === 'image' && ['generate', 'generateAsync', 'edit', 'editAsync'].includes(call.method)) {
      report.blockedPaidCalls++; return route.abort();
    }
    const response = await route.fetch();
    const raw = await response.json();
    if (call.ns === 'upload') {
      const value = raw.ok === true ? raw.result : raw;
      const summary = { method: call.method, ok: raw.ok, fields: Object.keys(value ?? {}), error: value?.error?.code ?? value?.error?.message ?? value?.detail?.errorCode, message: value?.error?.message };
      report.rpc.push(summary);
      console.log(JSON.stringify(summary));
    }
    return route.fulfill({ response });
  });
  await page.goto('http://localhost:5184/');
  const app = page.frameLocator('#app');
  await expect(app.getByLabel('打开本地草稿备份')).toBeVisible();
  await expect(app.locator('header [role="status"]')).not.toHaveText('正在读取草稿', { timeout: 30000 });
  await app.getByLabel('打开本地草稿备份').setInputFiles(resolve(output, 'recovery-input.json'));
  await app.getByRole('button', { name: '重试未完成页面', exact: true }).click();
  await expect.poll(async () => await app.locator('.thumbnail-button').count() === 2 || await app.getByRole('alert').count() > 0, { timeout: 120000 }).toBe(true);
  if (await app.getByRole('alert').count()) report.error = await app.getByRole('alert').innerText();
  report.imageObjects = await app.locator('.thumbnail-frame img').count();
  if (!report.imageObjects) {
    report.pageErrors = await app.locator('.warning').allTextContents();
    await app.getByRole('button', { name: '编辑已完成内容', exact: true }).click();
  }
  const downloading = page.waitForEvent('download');
  await app.getByRole('button', { name: '备份草稿', exact: true }).click();
  await (await downloading).saveAs(resolve(output, 'recovered-draft.json'));
  await expect(app.getByRole('status')).toHaveText('Anna 存储已确认', { timeout: 15000 });
  if (report.imageObjects === 2) {
    const completed = JSON.parse(readFileSync(output + '/recovered-draft.json', 'utf8'));
    const hashes = completed.slides.flatMap(slide => slide.images.map(image => image.sha256));
    if (new Set(hashes).size !== 2 || !completed.slides.every(slide => slide.images[0].uploadKey)) throw new Error('图片归档或去重检查失败。');
    for (const orientation of ['landscape', 'portrait']) {
      await app.getByRole('button', { name: orientation === 'landscape' ? '横版 16:9' : '竖版 9:16', exact: true }).click();
      const downloading = page.waitForEvent('download');
      await app.getByRole('button', { name: '↓ 下载 PPTX', exact: true }).click();
      const file = await downloading;
      await file.saveAs(resolve(output, orientation + '.pptx'));
      const checked = spawnSync('python', ['-X', 'utf8', 'scripts/check-pictured-deck.py', resolve(output, orientation + '.pptx'), JSON.stringify(hashes), orientation], { encoding: 'utf8' });
      if (checked.status !== 0) throw new Error(checked.stderr);
      await app.locator('.canvas-stage').screenshot({ path: resolve(output, orientation + '.png') });
    }
    await expect(app.getByRole('status')).toHaveText('Anna 存储已确认', { timeout: 15000 });
    await page.reload();
    await expect(app.getByRole('button', { name: '继续当前作品' })).toBeEnabled({ timeout: 60000 });
    await app.getByRole('button', { name: '继续当前作品' }).click();
    await expect(app.locator('.thumbnail-frame img')).toHaveCount(2);
    report.apsRefreshRestored = true;
    writeFileSync(output + '/verification.json', JSON.stringify({ result: 'pass', imageSubmissions: 2, llmCalls: 0, actualCU: 104, distinctPictures: 2, directions: ['landscape', 'portrait'], archivedPictures: 2, apsRefreshRestored: true, recoveryPaidCalls: report.blockedPaidCalls, productionCspVerified: false, officeOpenAndEdit: 'not_verified' }, null, 2));
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  writeFileSync(output + '/recovery-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
