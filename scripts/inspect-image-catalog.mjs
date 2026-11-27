// Read-only model discovery through the existing Real Harness. No image or text generation.
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol)) return route.abort();
    if (url.pathname === '/api/session/call') {
      const call = request.postDataJSON();
      if (call.ns === 'image' || call.ns === 'agent' || (call.ns === 'llm' && call.method !== 'catalog')) return route.abort();
    }
    return route.continue();
  });
  await page.goto('http://localhost:5182/');
  const app = page.frameLocator('#app');
  await expect(app.locator('body')).toBeVisible();
  const result = await app.locator('body').evaluate(async () => {
    const sdk = await import('/static/anna-apps/_sdk/latest/index.js');
    const runtime = await sdk.AnnaAppRuntime.connect();
    const raw = await runtime.llm.catalog({ serviceType: 'image_gen' });
    const catalog = raw?.ok === true ? raw.result : raw;
    return {
      checkedAt: new Date().toISOString(),
      quota: catalog.quota,
      models: catalog.models.filter(model => model.isUserPreferred || (model.modelName ?? '').includes('nano-banana')).map(model => ({
        modelName: model.modelName, isUserPreferred: model.isUserPreferred, isPlatformDefault: model.isPlatformDefault,
        pricing: model.pricing, capabilities: { jobs: model.capabilities?.jobs, sizeInput: model.capabilities?.sizeInput, options: model.capabilities?.options },
      })),
    };
  });
  mkdirSync('artifacts/image-probe', { recursive: true });
  writeFileSync('artifacts/image-probe/live-catalog.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally { await browser.close(); }
