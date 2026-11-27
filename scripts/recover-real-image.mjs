// Query and download the existing paid job. Never submits image generation.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.playwright-browsers');
const { chromium, expect } = await import('@playwright/test');
const ledger = JSON.parse(readFileSync('AI_USAGE_LEDGER.json', 'utf8'));
const jobId = ledger.calls[0].jobId;
const browser = await chromium.launch({ headless: true });
const failures = [];
let resourceUrl;
try {
  const page = await browser.newPage();
  page.on('request', request => { if (new URL(request.url()).hostname.endsWith('.r2.cloudflarestorage.com')) resourceUrl = request.url(); });
  page.on('requestfailed', request => failures.push({ host: new URL(request.url()).hostname, reason: request.failure()?.errorText }));
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/session/call') {
      const call = request.postDataJSON();
      console.log(`Read-only RPC ${call.ns}.${call.method}`);
      if (!['window', 'storage'].includes(call.ns) && !(call.ns === 'image' && call.method === 'getJob') && !(call.ns === 'web' && call.method === 'image_fetch')) return route.abort();
    }
    return route.continue();
  });
  await page.goto('http://localhost:5183/');
  const app = page.frameLocator('#app');
  await expect(app.getByRole('button', { name: 'await', exact: true })).toBeEnabled({ timeout: 15000 });
  await app.getByLabel('已有任务 ID').fill(jobId);
  await app.getByRole('button', { name: '恢复已有图片', exact: true }).click();
  await expect.poll(async () => await app.getByTestId('asset-hash').count()>0 || await app.getByRole('alert').count()>0, {timeout:45000}).toBe(true);
  const result = JSON.parse(await app.getByTestId('job-report').innerText());
  if (await app.getByRole('alert').count()) result.error = await app.getByRole('alert').innerText();
  if (await app.getByTestId('asset-hash').count()) result.base64 = await app.locator('.slide img').getAttribute('src');
  if (result.base64) {
    writeFileSync('artifacts/real-image/environment.png', Buffer.from(result.base64.split(',')[1], 'base64'));
    delete result.base64;
    const hash = await app.getByTestId('asset-hash').innerText();
    const dimensions = await app.locator('.slide img').evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight }));
    for (const direction of ['landscape', 'portrait']) {
      await app.getByRole('button', { name: direction === 'landscape' ? '横版' : '竖版', exact: true }).click();
      const downloading = page.waitForEvent('download');
      await app.getByRole('button', { name: '下载验证 PPTX', exact: true }).click();
      const file = await downloading;
      await file.saveAs(resolve(`artifacts/real-image/${direction}.pptx`));
      const checked = spawnSync('python', ['-X', 'utf8', 'scripts/check-image-probe.py', `artifacts/real-image/${direction}.pptx`, hash, direction, String(dimensions.width), String(dimensions.height)], { encoding: 'utf8' });
      if (checked.status !== 0) throw new Error(checked.stderr);
      await app.locator('.preview-host').screenshot({ path: resolve(`artifacts/real-image/${direction}.png`) });
    }
    ledger.calls[0].result = 'success_with_official_host_fetch';
    writeFileSync('AI_USAGE_LEDGER.json', JSON.stringify(ledger, null, 2));
    writeFileSync('artifacts/real-image/verification.json', JSON.stringify({ result: 'pass', paidSubmissions: 1, actualCU: ledger.calls[0].actualCU, dimensions, sha256: hash, directions: ['landscape', 'portrait'], independentPicture: true, nativeText: true, hostFetchCU: result.hostFetchCU, officeOpenAndEdit: 'not_verified' }, null, 2));
  }
  if (resourceUrl) {
    try {
      const response = await fetch(resourceUrl, { signal: AbortSignal.timeout(15000) });
      result.serverFetch = { status: response.status, contentType: response.headers.get('content-type'), allowOrigin: response.headers.get('access-control-allow-origin') };
      const bytes = Buffer.from(await response.arrayBuffer());
      result.serverFetch.bytes = bytes.length;
      if (response.ok) writeFileSync('artifacts/real-image/server-downloaded.png', bytes);
    } catch (error) { result.serverFetch = { error: error.name }; }
  }
  writeFileSync('artifacts/real-image/recovery.json', JSON.stringify({ result, failures }, null, 2));
  console.log(JSON.stringify({ result, failures }, null, 2));
} finally { await browser.close(); }
