import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountBundle, HostApiError } from '@anna-ai/cli/test';
import { createExample, parseDeck } from '../src/model/deck.ts';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

test('installed Anna helper permits this app scope without legacy capability declarations', async () => {
  const harness = await mountBundle({ manifest });
  const deck = createExample();
  await harness.runtime.call('storage', 'set', { key: 'validation/two-page-v1', scope: 'app', value: deck });
  const value = await harness.runtime.call('storage', 'get', { key: 'validation/two-page-v1', scope: 'app' });
  // CLI/test's mock returns the bare value. It is not the production SDK's storage response envelope.
  assert.deepEqual(parseDeck(value), deck);
  assert.equal(harness.calls.byNs('storage.set').length, 1);
  assert.equal(harness.calls.last()?.outcome, 'ok');
});

test('installed Anna helper denies undeclared cross-app scopes and third-party providers', async () => {
  const harness = await mountBundle({ manifest });
  for (const [ns, method, args] of [
    ['storage', 'set', { key: 'x', value: 1, scope: 'user' }],
    ['storage', 'get', { key: 'x', scope: 'app', owner: 'another-app' }],
    ['credentials', 'get_token', { provider: 'google' }],
  ] as const) {
    await assert.rejects(harness.runtime.call(ns, method, args), HostApiError);
    assert.equal(harness.calls.last()?.outcome, 'denied');
  }
});

test('declared ping is distinguishable from an undeclared tool without running any Executa', async () => {
  const testManifest = { ...manifest, required_executas: [{ tool_id: 'tool-contract-fixture' }] };
  const mocks = { 'tools.invoke': () => ({ success: true, data: { pong: true } }) };
  const harness = await mountBundle({ manifest: testManifest, mocks });
  const result = await harness.runtime.tools.invoke({ tool_id: 'tool-contract-fixture', method: 'ping', args: {} });
  assert.deepEqual(result, { success: true, data: { pong: true } });
  await assert.rejects(harness.runtime.tools.invoke({ tool_id: 'undeclared', method: 'ping' }), HostApiError);
  assert.equal(harness.calls.last()?.outcome, 'denied');
  const app = await mountBundle({ manifest, mocks });
  for (const tool_id of ['tool-dev-ai-ppt', 'tool-contract-fixture', 'undeclared']) {
    await assert.rejects(app.runtime.tools.invoke({ tool_id, method: 'ping' }), HostApiError);
    assert.equal(app.calls.last()?.outcome, 'denied');
  }
});
