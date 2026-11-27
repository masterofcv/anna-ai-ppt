// One paid image only. Reservation is persisted before submission; reruns cannot resubmit it.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const ledgerPath = 'AI_USAGE_LEDGER.json';
const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : { budgetCU: 200, calls: [] };
if (ledger.calls.some(call => call.id === 'environment-single-v1')) throw new Error('Image attempt already recorded. Recover its job instead of resubmitting.');
const browser = await chromium.launch({ headless: true });
const report = { paidSubmissions: 0, result: 'pending' };
let entry;
try {
  const page = await browser.newPage({ acceptDownloads: true });
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (!local && !['data:', 'blob:'].includes(url.protocol) && !(url.protocol === 'https:' && request.method() === 'GET')) return route.abort();
    if (url.pathname === '/api/session/call') {
      const call = request.postDataJSON();
      if (call.ns === 'agent' || (call.ns === 'llm' && call.method !== 'catalog') || (call.ns === 'image' && call.method === 'generate')) return route.abort();
      if (call.ns === 'image' && call.method === 'generateAsync') {
        assert.equal(call.args.n, 1);
        assert.equal(report.paidSubmissions, 0);
        report.paidSubmissions++;
      }
    }
    return route.continue();
  });
  await page.goto('http://localhost:5183/');
  const app = page.frameLocator('#app');
  await expect(app.getByRole('button', { name: 'await', exact: true })).toBeEnabled({ timeout: 15000 });
  async function catalog() {
    return app.locator('body').evaluate(async () => {
      const sdk = await import('/static/anna-apps/_sdk/latest/index.js');
      const runtime = await sdk.AnnaAppRuntime.connect();
      const result = await runtime.llm.catalog({ serviceType: 'image_gen' });
      const model = result.models.find(model => model.isUserPreferred);
      return { remainingCU: result.quota.remainingCU, model: model.modelName, jobs: model.capabilities.jobs, cost: model.pricing.cuByResolution['0.5K'] };
    });
  }
  const before = await catalog();
  assert.equal(before.model, 'fal-ai/nano-banana-2');
  assert.equal(before.jobs, true);
  assert.ok(Number.isFinite(before.cost) && before.cost > 0 && before.cost <= 52);
  const spent = ledger.calls.reduce((sum, call) => sum + (call.actualCU ?? call.reservedCU), 0);
  assert.ok(spent + before.cost <= ledger.budgetCU && before.remainingCU >= before.cost);
  entry = { id: 'environment-single-v1', purpose: '环保主题单图 SDK、资源读取、预览和 PPTX 验证', model: before.model, reservedCU: before.cost, remainingBefore: before.remainingCU, startedAt: new Date().toISOString(), result: 'reserved' };
  ledger.calls.push(entry);
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
  await app.getByLabel('图片描述').fill('自然写实摄影：清澈河流、茂盛树林和远处低碳城市，表现生态修复与环境保护。清新自然光，无文字，无商标，无数据图表。');
  await app.getByLabel('等待秒数').fill('180');
  await app.getByRole('button', { name: 'await', exact: true }).click();
  await expect.poll(async () => await app.getByTestId('asset-hash').count() > 0 || await app.getByRole('alert').count() > 0, { timeout: 210000 }).toBe(true);
  const job = await app.getByTestId('job-report').count() ? JSON.parse(await app.getByTestId('job-report').innerText()) : {};
  entry.jobId = job.jobId;
  entry.state = job.state;
  entry.actualCU = typeof job.billedCostCU === 'number' ? job.billedCostCU : undefined;
  const after = await catalog();
  entry.remainingAfter = after.remainingCU;
  entry.observedBalanceDecreaseCU = Math.round((before.remainingCU - after.remainingCU) * 100) / 100;
  if (await app.getByRole('alert').count()) throw new Error(await app.getByRole('alert').innerText());
  assert.equal(job.state, 'succeeded');
  assert.ok(Number.isFinite(entry.actualCU), 'Actual billed cost must be known before further paid calls');
  const hash = await app.getByTestId('asset-hash').innerText();
  const imageData = await app.locator('.slide img').getAttribute('src');
  mkdirSync('artifacts/real-image', { recursive: true });
  writeFileSync('artifacts/real-image/environment.png', Buffer.from(imageData.split(',')[1], 'base64'));
  const dimensions = await app.locator('.slide img').evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight }));
  report.dimensions = dimensions;
  for (const direction of ['landscape', 'portrait']) {
    await app.getByRole('button', { name: direction === 'landscape' ? '横版' : '竖版', exact: true }).click();
    const downloading = page.waitForEvent('download');
    await app.getByRole('button', { name: '下载验证 PPTX', exact: true }).click();
    const file = await downloading;
    assert.equal(await file.failure(), null);
    await file.saveAs(resolve(`artifacts/real-image/${direction}.pptx`));
    await app.locator('.preview-host').screenshot({ path: resolve(`artifacts/real-image/${direction}.png`) });
  }
  report.sha256 = hash;
  report.result = 'pass';
  entry.result = 'success';
} catch (error) {
  report.result = 'fail';
  report.error = error.message.replace(/([?&](?:t|token)=)[^\s&]+/gi, '$1[REDACTED]');
  if (entry) entry.result = 'needs_investigation';
  process.exitCode = 1;
} finally {
  if (entry) entry.finishedAt = new Date().toISOString();
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
  mkdirSync('artifacts/real-image', { recursive: true });
  writeFileSync('artifacts/real-image/verification.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report, ledger }, null, 2));
  await browser.close();
}
