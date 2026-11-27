// Isolated project browser test. No personal browser profile, trace, or raw session URL is retained.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(root, '.playwright-browsers');
const { chromium } = await import('@playwright/test');
const clean = value => String(value)
  .replace(/([?&](?:t|token)=)[^\s&"'<>]+/gi, '$1[REDACTED]')
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');
const output = resolve(root, 'artifacts/browser');
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)
      ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(clean(error.message)));
  page.on('console', message => { if (message.type() === 'error') errors.push(clean(message.text()).slice(0, 600)); });
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith('/api/')) requests.push({ path, status: response.status() });
  });
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'domcontentloaded' });
  const app = page.frameLocator('#app');
  let appVisible = false;
  try {
    await app.getByText('Anna Slides', { exact: true }).waitFor({ timeout: 15_000 });
    appVisible = true;
  } catch { /* Report only; never dump the parent DOM containing the dev iframe URL. */ }
  const report = {
    harnessTitle: await page.title(),
    appVisible,
    harnessStatus: await page.locator('#status').textContent(),
    harnessMeta: await page.locator('#meta').textContent(),
    harnessLog: appVisible ? '(omitted after successful bootstrap)' : clean((await page.locator('#log').textContent() ?? '').slice(-2000)),
    appHeadings: appVisible ? await app.locator('h1,h2').allTextContents() : [],
    appButtons: appVisible ? await app.getByRole('button').allTextContents() : [],
    storageStatus: appVisible ? await app.getByRole('status').allTextContents() : [],
    errors,
    requests,
  };
  if (appVisible) await app.locator('.app-shell').screenshot({ path: resolve(output, 'inspected-app.png') });
  writeFileSync(resolve(output, 'inspection.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await context.close();
} catch (error) {
  console.error(clean(error.message));
  process.exitCode = 1;
} finally {
  await browser.close();
}
