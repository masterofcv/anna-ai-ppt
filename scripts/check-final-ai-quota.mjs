// Read-only catalog check through the probe's existing official SDK connection.
// No credentials, complete signed URL, or parent Harness state is persisted.
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route('**/api/session/call', route => {
    const call = route.request().postDataJSON();
    if (call.ns === 'image' || call.ns === 'llm' && call.method !== 'catalog') return route.abort();
    return route.continue();
  });
  await page.goto('http://localhost:5183/');
  const app = page.frameLocator('#app');
  await app.getByRole('button', { name: '查询模型费用', exact: true }).click();
  await expect(app.getByTestId('catalog-report')).toBeVisible({ timeout: 30000 });
  const result = JSON.parse(await app.getByTestId('catalog-report').innerText());
  const report = { checkedAt: new Date().toISOString(), remainingCU: result.quota?.remainingCU, models: result.models, paidCalls: 0 };
  mkdirSync('artifacts/real-dual-images', { recursive: true });
  writeFileSync('artifacts/real-dual-images/final-catalog.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ checkedAt: report.checkedAt, remainingCU: report.remainingCU, paidCalls: 0 }));
} finally { await browser.close(); }
