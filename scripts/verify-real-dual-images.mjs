// Real two-image App verification with a persisted 200-CU test ledger and no LLM calls.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { composeOutline } from '../src/model/compose.ts';
import { planSlideImages } from '../src/model/images.ts';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const output = 'artifacts/real-dual-images';
mkdirSync(output, { recursive: true });
const ledger = JSON.parse(readFileSync('AI_USAGE_LEDGER.json', 'utf8'));
if (ledger.calls.some(call => call.id.startsWith('main-dual-'))) throw new Error('Prior dual-image attempts exist; recover their jobs instead of resubmitting.');
const seed = planSlideImages(composeOutline('环保主题双图技术验收', 2, 'landscape'), { mode: 'exact', count: 2 });
const prompts = [
  '自然写实摄影：干净的社区回收站，分类垃圾桶与整洁绿化环境，一位居民把可回收物投放到回收区，表现垃圾分类与循环利用。不要出现可读文字、标签或商标。',
  '自然写实摄影：阳光下的低碳社区，屋顶太阳能板、绿色树木和自行车道路，表现清洁能源与绿色出行。不要出现可读文字或商标。',
];
seed.slides.forEach((slide, index) => {
  slide.title = index === 0 ? '垃圾分类与循环利用' : '清洁能源与绿色出行';
  slide.body = [index === 0 ? '做好分类投放，让资源再次利用。' : '用绿色能源和低碳出行改善环境。'];
  slide.notes = '这是预设文案，验证真实图片与页面绑定、保存恢复和导出。';
  slide.images[0].prompt = prompts[index];
  slide.images[0].alt = slide.title;
});
seed.stage = 'generating';
seed.generation = { outline: structuredClone(seed.slides), completed: seed.slides.map(slide => slide.id), failed: [] };
writeFileSync(resolve(output, 'input-draft.json'), JSON.stringify(seed));
const report = { result: 'pending', imageSubmissions: 0, llmCalls: 0, hostFetchCU: 0, assetUploads: 0, actualCU: 0, officeOpenAndEdit: 'not_verified', productionCspVerified: false };
const browser = await chromium.launch({ headless: true });
let lastQuote;
let savedOriginal = false;
let page;
function saveLedger() { writeFileSync('AI_USAGE_LEDGER.json', JSON.stringify(ledger, null, 2)); }
try {
  page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol) && !(url.protocol === 'https:' && request.method() === 'GET')) return route.abort();
    if (url.pathname !== '/api/session/call') return route.continue();
    const call = request.postDataJSON();
    if (call.ns === 'llm' && call.method !== 'catalog') { report.llmCalls++; return route.abort(); }
    if (['agent', 'apps'].includes(call.ns)) return route.abort();
    let entry;
    if (call.ns === 'image' && call.method === 'generateAsync') {
      assert.ok(lastQuote, 'Model, price and quota must be known before submission');
      assert.equal(call.args.model, 'fal-ai/nano-banana-2');
      assert.equal(call.args.n, 1);
      assert.equal(call.args.params.resolution, '0.5K');
      assert.equal(call.args.params.enable_web_search, false);
      assert.equal(call.args.params.thinking_level, 'minimal');
      assert.ok(lastQuote.price > 0 && lastQuote.price <= 52 && lastQuote.remainingCU >= lastQuote.price);
      const spent = ledger.calls.reduce((sum, item) => sum + (item.actualCU ?? item.reservedCU), 0);
      assert.ok(spent + lastQuote.price <= ledger.budgetCU);
      assert.ok(report.imageSubmissions < 2);
      entry = { id: 'main-dual-' + (++report.imageSubmissions), purpose: '主应用环保双图、资源归档、APS恢复与导出', model: call.args.model, reservedCU: lastQuote.price, remainingBefore: lastQuote.remainingCU, requestKey: call.args.idempotencyKey, startedAt: new Date().toISOString(), result: 'submitted' };
      ledger.calls.push(entry);
      saveLedger();
    }
    const response = await route.fetch({ timeout: 60000 });
    const raw = await response.json();
    const result = raw?.ok === true ? raw.result : raw;
    if (call.ns === 'llm' && call.method === 'catalog') {
      const model = result.models.find(item => item.isUserPreferred);
      lastQuote = { model: model.modelName, price: model.pricing.cuByResolution['0.5K'], remainingCU: result.quota.remainingCU };
    }
    if (entry) { entry.jobId = result.jobId; saveLedger(); }
    if (call.ns === 'image' && call.method === 'getJob') {
      const existing = ledger.calls.find(item => item.jobId === result.jobId);
      if (existing && ['succeeded', 'failed', 'cancelled', 'expired'].includes(result.state)) {
        existing.result = result.state;
        existing.actualCU = typeof result.billedCostCU === 'number' ? result.billedCostCU : undefined;
        existing.finishedAt = new Date().toISOString();
        saveLedger();
      }
    }
    if (call.ns === 'web' && call.method === 'image_fetch') report.hostFetchCU += result.quota_consumed ?? 0;
    if (call.ns === 'upload' && call.method === 'inline') report.assetUploads++;
    if (!savedOriginal && call.ns === 'storage' && call.method === 'get' && result.value?.schemaVersion === 1) {
      writeFileSync(resolve(output, 'preexisting-draft.json'), JSON.stringify(result.value));
      savedOriginal = true;
    }
    return route.fulfill({ response });
  });
  await page.goto('http://localhost:5184/');
  const app = page.frameLocator('#app');
  await expect(app.getByLabel('打开本地草稿备份')).toBeVisible({ timeout: 15000 });
  await expect(app.locator('header [role="status"]')).not.toHaveText('正在读取草稿', { timeout: 30000 });
  if (await app.locator('header [role="status"]').innerText() === '保存已暂停') throw new Error('APS 读取失败，停止真实调用。');
  await app.getByLabel('打开本地草稿备份').setInputFiles(resolve(output, 'input-draft.json'));
  await app.getByRole('button', { name: '重试未完成页面', exact: true }).click();
  await expect.poll(async () => await app.locator('.thumbnail-button').count() === 2 || await app.getByRole('alert').count() > 0, { timeout: 300000 }).toBe(true);
  if (await app.getByRole('alert').count()) throw new Error(await app.getByRole('alert').innerText());
  await expect(app.locator('.thumbnail-frame img')).toHaveCount(2);
  assert.equal(report.imageSubmissions, 2);
  assert.equal(report.llmCalls, 0);
  assert.equal(report.assetUploads, 2);
  const backupEvent = page.waitForEvent('download');
  await app.getByRole('button', { name: '备份草稿', exact: true }).click();
  await (await backupEvent).saveAs(resolve(output, 'completed-draft.json'));
  const completed = JSON.parse(readFileSync(resolve(output, 'completed-draft.json'), 'utf8'));
  const hashes = completed.slides.flatMap(slide => slide.images.map(image => image.sha256));
  assert.equal(new Set(hashes).size, 2);
  assert.ok(completed.slides.every(slide => slide.images[0].uploadKey));
  for (const orientation of ['landscape', 'portrait']) {
    await app.getByRole('button', { name: orientation === 'landscape' ? '横版 16:9' : '竖版 9:16', exact: true }).click();
    const download = page.waitForEvent('download');
    await app.getByRole('button', { name: '↓ 下载 PPTX', exact: true }).click();
    const file = await download;
    await file.saveAs(resolve(output, orientation + '.pptx'));
    const checked = spawnSync('python', ['-X', 'utf8', 'scripts/check-pictured-deck.py', resolve(output, orientation + '.pptx'), JSON.stringify(hashes), orientation], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
    await app.locator('.canvas-stage').screenshot({ path: resolve(output, orientation + '.png') });
  }
  await expect(app.getByRole('status')).toHaveText('Anna 存储已确认', { timeout: 15000 });
  await page.reload();
  await expect(app.getByRole('button', { name: '继续当前作品' })).toBeEnabled({ timeout: 60000 });
  await app.getByRole('button', { name: '继续当前作品' }).click();
  await expect(app.locator('.thumbnail-frame img')).toHaveCount(2);
  assert.equal(report.imageSubmissions, 2);
  assert.equal(report.assetUploads, 2);
  report.apsRefreshRestored = true;
  report.actualCU = ledger.calls.filter(item => item.id.startsWith('main-dual-')).reduce((sum, item) => sum + item.actualCU, 0);
  assert.ok(Number.isFinite(report.actualCU));
  report.result = 'pass';
} catch (error) {
  report.result = 'fail';
  report.error = error.message.replace(/([?&](?:t|token)=)[^\s&]+/gi, '$1[REDACTED]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');
  process.exitCode = 1;
} finally {
  saveLedger();
  writeFileSync(resolve(output, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report, consumedCU: ledger.calls.reduce((sum, item) => sum + (item.actualCU ?? item.reservedCU), 0) }, null, 2));
  await page?.unrouteAll({ behavior: 'ignoreErrors' });
  await browser.close();
}
