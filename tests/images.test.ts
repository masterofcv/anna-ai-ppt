import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeOutline } from '../src/model/compose.ts';
import { parseDeck, setOrientation } from '../src/model/deck.ts';
import { imageRequirementFromText, planSlideImages, imageCounts } from '../src/model/images.ts';
import { generatePresentation } from '../src/model/generate.ts';
import { sceneFor, layoutIssues } from '../src/layout/scene.ts';
import { createPptx } from '../src/export/pptx.ts';
import { createAnnaImages } from '../src/platform/anna-images.ts';

test('image requirements recognize minimum, Chinese numbers, pure text and automatic planning', () => {
  assert.deepEqual(imageRequirementFromText('环保主题，至少包含 6 张图片'), { mode: 'minimum', count: 6 });
  assert.deepEqual(imageRequirementFromText('需要六张配图'), { mode: 'exact', count: 6 });
  assert.deepEqual(imageRequirementFromText('至少二十张图片'), { mode: 'minimum', count: 20 });
  assert.deepEqual(imageRequirementFromText('纯文字，不要图片'), { mode: 'none', count: 0 });
  assert.deepEqual(imageRequirementFromText('环境保护'), { mode: 'auto', count: 0 });
  assert.throws(() => imageRequirementFromText('需要99张图片'));
});

test('plans bind pictures to pages and keep illustration directives out of body', () => {
  const input = composeOutline('环保', 6, 'landscape');
  input.slides[0].body.push('配图建议：清澈河流');
  const planned = planSlideImages(input, { mode: 'minimum', count: 6 });
  assert.equal(imageCounts(planned).planned, 6);
  assert.ok(planned.slides[0].images!.some(image => image.prompt === '清澈河流'));
  assert.ok(!planned.slides[0].body.some(line => line.startsWith('配图建议')));
  assert.deepEqual(parseDeck(JSON.parse(JSON.stringify(planned))), planned);
  assert.equal(imageCounts(planSlideImages(input, { mode: 'auto', count: 0 })).planned, 1);
  assert.equal(imageCounts(planSlideImages(composeOutline('环保', 6, 'landscape'), { mode: 'auto', count: 0 })).planned, 3);
  assert.equal(imageCounts(planSlideImages(input, { mode: 'none', count: 0 })).planned, 0);
  const contentPlan = { ...input, slides: input.slides.map((slide, index) => ({ ...slide, body: ['环保行动'], images: index === 2 ? [{ id: 'planned-one', prompt: '湿地恢复现场', alt: '湿地恢复', status: 'planned' as const, version: 1 }] : [] })) };
  assert.equal(imageCounts(planSlideImages(contentPlan, { mode: 'auto', count: 0 })).planned, 1);
  assert.throws(() => planSlideImages(composeOutline('环保', 1, 'portrait'), { mode: 'exact', count: 7 }));
});

test('picture failures preserve text and completed pictures; retry handles only unfinished images', async () => {
  const deck = planSlideImages(composeOutline('环保', 2, 'portrait'), { mode: 'exact', count: 2 });
  const first = deck.slides[0].images![0].id;
  let calls = 0;
  const partial = await generatePresentation(deck, async () => ({ body: ['以巡检与复盘落实环保行动。'], notes: '补充行动安排。' }), () => {}, async image => {
    calls++;
    if (image.id !== first) throw new Error('temporary provider error');
    return { ...image, status: 'ready', sha256: 'a'.repeat(64), jobId: 'ijob_one' };
  });
  assert.equal(partial.stage, 'generating');
  assert.equal(partial.generation!.completed.length, 2);
  assert.equal(imageCounts(partial).ready, 1);
  const done = await generatePresentation(parseDeck(JSON.parse(JSON.stringify(partial))), async () => { throw new Error('Text must not regenerate'); }, () => {}, async image => {
    calls++;
    assert.notEqual(image.id, first);
    return { ...image, status: 'ready', sha256: 'b'.repeat(64), jobId: 'ijob_two' };
  });
  assert.equal(calls, 3);
  assert.equal(done.stage, 'complete');
  assert.equal(imageCounts(done).ready, 2);
  assert.deepEqual(done.slides[0], partial.slides[0]);
});

test('duplicate image bytes cannot satisfy two-picture requirement or enable export', async () => {
  const deck = planSlideImages(composeOutline('环保', 2, 'landscape'), { mode: 'exact', count: 2 });
  const done = await generatePresentation(deck, async () => ({ body: ['具体环保行动'], notes: '行动讲解。' }), () => {}, async image => ({ ...image, status: 'ready', sha256: 'a'.repeat(64) }));
  assert.equal(done.stage, 'generating');
  assert.equal(imageCounts(done).ready, 1);
  assert.equal(imageCounts(done).failed, 1);
  await assert.rejects(createPptx(done, {}), /图片/);
});

test('pure-text decks make no image calls and generated image instructions fail as body', async () => {
  const deck = planSlideImages(composeOutline('环保', 2, 'landscape'), { mode: 'none', count: 0 });
  const done = await generatePresentation(deck, async () => ({ body: ['保护生态环境'], notes: '说明环保意义。' }), () => {}, async () => { throw new Error('Must not call images'); });
  assert.equal(done.stage, 'complete');
  const invalid = await generatePresentation(deck, async () => ({ body: ['插图建议：一条河流'], notes: '说明。' }), () => {});
  assert.equal(invalid.stage, 'generating');
});

test('gallery scenes contain one to six picture objects in both orientations with native text', () => {
  for (const direction of ['landscape', 'portrait'] as const) for (const count of [1, 2, 3, 6]) {
    const deck = planSlideImages(setOrientation(composeOutline('环保行动', 1, direction), direction), { mode: 'exact', count });
    const assets = Object.fromEntries(deck.slides[0].images!.map((image, index) => {
      image.status = 'ready'; image.sha256 = String(index);
      return [image.sha256, { data: 'fixture', mimeType: 'image/png', width: 600, height: 400, sha256: image.sha256 }];
    }));
    const scene = sceneFor(deck, deck.slides[0], assets);
    assert.equal(scene.items.filter(item => item.kind === 'image').length, count);
    assert.ok(scene.items.some(item => item.kind === 'text' && item.role === 'body'));
    for (const image of scene.items.filter(item => item.kind === 'image')) {
      assert.ok(Math.abs(image.w / image.h - 1.5) < 1e-10);
      assert.ok(image.x >= 0 && image.y >= 0 && image.x + image.w <= scene.width && image.y + image.h <= scene.height);
    }
  }
  const crowded = planSlideImages(composeOutline('环保', 1, 'portrait'), { mode: 'exact', count: 1 });
  crowded.slides[0].body = ['第一点', '第二点', '第三点', '第四点'];
  assert.ok(layoutIssues(crowded).some(issue => issue.message.includes('遮挡图片')));
});

test('unknown prices and insufficient quota block paid image submission', async () => {
  const model = { modelName: 'fal-ai/nano-banana-2', isUserPreferred: true, capabilities: { jobs: true, options: { resolution: { values: ['0.5K'] }, aspect_ratio: { values: ['3:2'] } } }, pricing: { cuByResolution: { '0.5K': 52 } } };
  const low = createAnnaImages({ llm: { catalog: async () => ({ models: [model], quota: { remainingCU: 40 } }) } });
  await assert.rejects(low.quoteImages(1), /不足/);
  const unknown = createAnnaImages({ llm: { catalog: async () => ({ models: [{ ...model, pricing: {} }], quota: { remainingCU: 500 } }) } });
  await assert.rejects(unknown.quoteImages(1), /价格/);
});

test('an uncertain paid image failure stops new submissions but permits querying the original job', async () => {
  const deck = planSlideImages(composeOutline('环保', 2, 'landscape'), { mode: 'exact', count: 2 });
  let submissions = 0;
  let queries = 0;
  const model = { modelName: 'mock-image', isUserPreferred: true, capabilities: { jobs: true, options: { resolution: { values: ['0.5K'] }, aspect_ratio: { values: ['3:2'] } } }, pricing: { cuByResolution: { '0.5K': 52 } } };
  const tools = createAnnaImages({
    llm: { catalog: async () => ({ models: [model], quota: { remainingCU: 1000 } }) },
    image: {
      generateAwait: async () => { submissions++; throw Object.assign(new Error('wait_timeout'), { jobId: 'ijob_pending' }); },
      getJob: async () => { queries++; return { jobId: 'ijob_pending', state: 'running' }; },
    },
  });
  let pending = deck.slides[0].images![0];
  await assert.rejects(tools.generateImage(pending, deck, next => { pending = next; }));
  assert.equal(pending.jobId, 'ijob_pending');
  await assert.rejects(tools.generateImage(pending, deck, () => {}));
  assert.equal(queries, 1);
  await assert.rejects(tools.generateImage(deck.slides[1].images![0], deck, () => {}), /费用尚未确认/);
  assert.equal(submissions, 1);
});
