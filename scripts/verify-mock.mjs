import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  let llmCalls = 0;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['localhost', '127.0.0.1'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)
      ? route.continue() : route.abort();
  });
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/session/call') return;
    const body = request.postDataJSON();
    if (body?.ns === 'llm' && body?.method === 'complete') llmCalls++;
  });
  await page.goto('http://localhost:5181/');
  const app = page.frameLocator('#app');
  await expect(app.getByText(/Mock 模式 · Anna SDK/)).toBeVisible({ timeout: 15000 });
  await app.getByLabel('主题或资料', { exact: true }).fill('项目汇报，纯文字，不要图片');
  await app.getByRole('button', { name: '生成大纲', exact: true }).click();
  await expect(app.locator('.outline-card')).toHaveCount(6, { timeout: 15000 });
  await expect(app.getByLabel('第 1 页标题', { exact: true })).toHaveValue('Mock 演示封面');
  assert.equal(llmCalls, 1);
  await app.getByRole('button', { name: '生成 6 页 PPT', exact: true }).click();
  await expect(app.locator('.thumbnail-button')).toHaveCount(6, { timeout: 30000 });
  assert.equal(llmCalls, 7);
  await expect(app.getByLabel(/正文要点/)).toHaveValue('围绕审核主题补充执行方法和关键解释。');
  await expect(app.getByLabel('讲解备注')).not.toHaveValue('');
  const download = page.waitForEvent('download');
  await app.getByRole('button', { name: '↓ 下载 PPTX', exact: true }).click();
  const file = await download;
  assert.equal(await file.failure(), null);
  mkdirSync('artifacts/mock', { recursive: true });
  await file.saveAs(resolve('artifacts/mock/full-six-page.pptx'));
  const checked = spawnSync('python', ['-X', 'utf8', '-c', "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; notes=[n for n in z.namelist() if n.startswith('ppt/notesSlides/notesSlide') and n.endswith('.xml')]; assert len(notes)==6; assert all('Mock' in z.read(n).decode('utf-8') for n in notes)", resolve('artifacts/mock/full-six-page.pptx')], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr);
  writeFileSync('artifacts/mock/full-generation-verification.json', JSON.stringify({ result: 'pass', outlineCalls: 1, pageCalls: 6, notesPages: 6, downloaded: true, officeOpenAndEdit: 'not_verified' }, null, 2));
  console.log('PASS: Mock fixture via seven SDK calls (outline + six expanded pages), detailed body, notes, editor and download.');
} finally { await browser.close(); }
