import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const browser = await chromium.launch({ headless: true });
const output = resolve('artifacts/real');
mkdirSync(output, { recursive: true });
const report = { mode: 'real', llmCalls: 0, pages: 0, download: false, officeOpenAndEdit: 'not_verified' };
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['localhost', '127.0.0.1'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)
      ? route.continue() : route.abort();
  });
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/session/call') return;
    const body = request.postDataJSON();
    if (body?.ns === 'llm' && body?.method === 'complete') report.llmCalls++;
  });
  await page.goto('http://localhost:5182/');
  const app = page.frameLocator('#app');
  await expect(app.getByText(/Real 模式 · 每次点击/)).toBeVisible({ timeout: 15000 });
  await app.getByLabel('总页数', { exact: true }).fill('2');
  await app.getByLabel('主题或资料', { exact: true }).fill('校园节水项目汇报。预算 12.5 万元，周期 6 周。目标为减少浪费，通过巡检、宣传和每周复盘推进。尚无实施成效数据。');
  await app.getByRole('button', { name: '生成大纲', exact: true }).click();
  await expect.poll(async () => await app.locator('.outline-card').count() > 0 || await app.getByRole('alert').count() > 0, { timeout: 120000 }).toBe(true);
  if (await app.getByRole('alert').count()) {
    const message = await app.getByRole('alert').innerText();
    throw new Error(message.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]').replace(/([?&](?:token|t)=)[^\s&]+/g, '$1[REDACTED]'));
  }
  report.pages = await app.locator('.outline-card').count();
  assert.equal(report.pages, 2);
  assert.equal(report.llmCalls, 1);
  await app.getByRole('button', { name: '生成 2 页 PPT', exact: true }).click();
  await expect.poll(async () => await app.locator('.thumbnail-button').count() === 2 || await app.getByRole('alert').count() > 0, { timeout: 240000 }).toBe(true);
  if (await app.getByRole('alert').count()) throw new Error(await app.getByRole('alert').innerText());
  await expect(app.locator('.thumbnail-button')).toHaveCount(2);
  assert.equal(report.llmCalls, 3);
  await expect(app.getByLabel('讲解备注')).not.toHaveValue('');
  const downloaded = page.waitForEvent('download', { timeout: 15000 });
  await app.getByRole('button', { name: '↓ 下载 PPTX', exact: true }).click({ timeout: 15000 });
  const file = await downloaded;
  assert.equal(await file.failure(), null);
  await file.saveAs(resolve(output, 'real-two-page.pptx'));
  report.download = true;
  await app.locator('.app-shell').screenshot({ path: resolve(output, 'real-editor.png') });
  report.result = 'pass';
} catch (error) {
  report.result = 'fail';
  report.error = error.message;
  process.exitCode = 1;
} finally {
  writeFileSync(resolve(output, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
}
