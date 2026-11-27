import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExample, editSlide, moveSlide, parseDeck, setOrientation } from '../src/model/deck.ts';
import { layoutIssues, pageSize, PX_PER_INCH, sceneFor } from '../src/layout/scene.ts';
import { runtimeStore, unwrap } from '../src/platform/storage.ts';
import { composeOutline, changePages, textPageCount } from '../src/model/compose.ts';
import { generatePresentation } from '../src/model/generate.ts';

test('image geometry contains non-matching source ratios in both preview and export scenes', () => {
  for (const orientation of ['landscape', 'portrait'] as const) {
    const deck = setOrientation(createExample(), orientation);
    const scene = sceneFor(deck, deck.slides[0], 'fixture', { width: 200, height: 400 });
    const image = scene.items.find(item => item.kind === 'image')!;
    assert.equal(image.w / image.h, 0.5);
    assert.ok(image.x >= 0 && image.y >= 0 && image.x + image.w <= scene.width && image.y + image.h <= scene.height);
  }
});

test('full generation expands approved outlines, preserves constraints and retries only failed pages', async () => {
  const original = composeOutline('校园节水。预算 12.5 万元。周期 6 周。', 3, 'portrait');
  const approved = editSlide(original, original.slides[2].id, { title: '审核后的行动', body: ['先巡检再复盘'] });
  const calls: number[] = [];
  const partial = await generatePresentation(approved, async (deck, index) => {
    calls.push(index);
    assert.deepEqual(deck.generation!.outline, approved.slides);
    if (index === 1) throw new Error('model temporarily unavailable');
    return { title: '不应覆盖标题', body: ['巡检记录浪费点，明确每周复盘安排。'], notes: '按审核大纲逐项讲解目标、执行顺序和验收方法。' };
  }, () => {});
  assert.equal(partial.stage, 'generating');
  assert.deepEqual(calls, [0, 1, 2]);
  assert.deepEqual(partial.slides[1], approved.slides[1]);
  assert.equal(partial.generation!.completed.length, 2);
  const resumed = parseDeck(JSON.parse(JSON.stringify(partial)));
  const done = await generatePresentation(resumed, async (_, index) => {
    assert.equal(index, 1);
    return { body: ['预算用于巡检与宣传，六周内每周复盘。'], notes: '对预算用途与执行节奏进行详细讲解。' };
  }, () => {});
  assert.equal(done.stage, 'complete');
  assert.equal(done.pageCount, 3);
  assert.equal(done.orientation, 'portrait');
  assert.equal(done.slides[2].title, '审核后的行动');
  assert.deepEqual(done.slides[0], partial.slides[0]);
  assert.equal(moveSlide(done, done.slides[2].id, -1).slides[1].notes, done.slides[2].notes);
  assert.deepEqual(approved.slides, original.slides.map((page, index) => index === 2 ? { ...page, title: '审核后的行动', body: ['先巡检再复盘'] } : page));
});

test('malformed or overflowing full-page content preserves the approved page for retry', async () => {
  const deck = composeOutline('课程展示', 2, 'landscape');
  const done = await generatePresentation(deck, async (_, index) => index === 0
    ? { body: ['超长'.repeat(250)], notes: '讲解备注' }
    : { body: [], notes: '' }, () => {});
  assert.equal(done.stage, 'generating');
  assert.deepEqual(done.slides, deck.slides);
  assert.equal(done.generation!.failed.length, 2);
});

test('topic drafts honor page counts and retain supplied numbers through edit and restore', () => {
  for (const orientation of ['landscape', 'portrait'] as const) {
    for (const count of [1, 2, 6, 30]) {
      const deck = composeOutline('项目汇报。预算 12.5 万元。周期 6 周。', count, orientation);
      assert.equal(deck.pageCount, count);
      assert.equal(deck.slides.length, count);
      assert.equal(deck.orientation, orientation);
      assert.ok(deck.slides.flatMap(page => page.body).join('').includes('12.5'));
      assert.deepEqual(parseDeck(JSON.parse(JSON.stringify(deck))), deck);
    }
  }
  assert.equal(textPageCount('请做 10 页'), 10);
  assert.throws(() => composeOutline('主题', 1.5, 'portrait'));
  assert.throws(() => composeOutline('主题', 31, 'portrait'));
});

test('outline page operations synchronize count and do not accept an empty deck', () => {
  const deck = composeOutline('项目汇报', 6, 'landscape');
  const changed = editSlide(deck, deck.slides[2].id, { title: '只改第三页', body: ['预算 12.5 万元'] });
  assert.deepEqual(changed.slides[0], deck.slides[0]);
  assert.deepEqual(changed.slides[3], deck.slides[3]);
  assert.equal(changePages(changed, changed.slides.slice(1)).pageCount, 5);
  assert.throws(() => changePages(deck, []));
});

test('the two-page contract counts the cover and rejects hidden extra slides', () => {
  const deck = createExample();
  assert.equal(deck.pageCount, 2);
  assert.equal(deck.slides.length, 2);
  assert.throws(() => parseDeck({ ...deck, slides: [...deck.slides, { ...deck.slides[0], id: 'extra' }] }));
  assert.throws(() => parseDeck({ ...deck, pageCount: 3 }));
  assert.throws(() => parseDeck({ ...deck, slides: [deck.slides[0], deck.slides[0]] }));
});

test('editing by stable page id preserves every other page and the source document', () => {
  const original = createExample();
  const snapshot = structuredClone(original);
  const target = original.slides[1].id;
  const edited = editSlide(original, target, { title: '中文修改：证据与行动', body: ['金额 12.5 万元', '保留事实与数字。'] });
  assert.deepEqual(original, snapshot);
  assert.deepEqual(edited.slides[0], original.slides[0]);
  assert.equal(edited.slides[1].title, '中文修改：证据与行动');
  assert.equal(edited.pageCount, 2);
  assert.equal(edited.revision, original.revision + 1);
  assert.throws(() => editSlide(original, 'missing', { title: 'x', body: [] }));
});

test('reordering moves complete pages, then edits the same id rather than an old index', () => {
  const deck = createExample();
  const moved = moveSlide(deck, deck.slides[1].id, -1);
  assert.deepEqual(moved.slides.map(page => page.id), [deck.slides[1].id, deck.slides[0].id]);
  const edited = editSlide(moved, deck.slides[1].id, { title: '只改原来的第二页', body: ['新内容'] });
  assert.equal(edited.slides[0].title, '只改原来的第二页');
  assert.deepEqual(edited.slides[1], deck.slides[0]);
  assert.equal(moveSlide(deck, deck.slides[0].id, -1), deck);
});

test('orientation changes preserve all content and produce exact 16:9 / 9:16 geometry', () => {
  const wide = createExample();
  const portrait = setOrientation(wide, 'portrait');
  assert.deepEqual(portrait.slides, wide.slides);
  assert.equal(setOrientation(wide, 'landscape'), wide);
  assert.equal(pageSize('landscape').width / pageSize('landscape').height, 16 / 9);
  assert.equal(pageSize('portrait').width / pageSize('portrait').height, 9 / 16);
  assert.equal(pageSize('landscape').width / PX_PER_INCH, 12);
  assert.equal(pageSize('portrait').width / PX_PER_INCH, 6.75);
});

for (const orientation of ['landscape', 'portrait'] as const) {
  test(`${orientation}: example fits page bounds and retains editable text objects`, () => {
    const deck = setOrientation(createExample(), orientation);
    assert.deepEqual(layoutIssues(deck), []);
    for (const page of deck.slides) {
      const scene = sceneFor(deck, page, 'data:image/png;base64,fixture');
      assert.ok(scene.items.some(item => item.kind === 'text' && item.role === 'title' && item.text === page.title));
      for (const item of scene.items) {
        assert.ok(item.x >= 0 && item.y >= 0 && item.w > 0 && item.h > 0);
        assert.ok(item.x + item.w <= scene.width && item.y + item.h <= scene.height);
      }
      if (page.layout === 'cover') assert.equal(scene.items.filter(item => item.kind === 'image').length, 1);
    }
  });
}

test('overflow is reported without dropping text or adding pages', () => {
  const deck = createExample();
  const body = Array.from({ length: 10 }, (_, index) => `完整保留第 ${index + 1} 条信息`);
  const edited = editSlide(deck, deck.slides[1].id, { title: '标题', body });
  assert.ok(layoutIssues(edited).length > 0);
  assert.deepEqual(edited.slides[1].body, body);
  assert.equal(edited.slides.length, 2);
  assert.ok(layoutIssues(editSlide(deck, deck.slides[0].id, { title: '', body: [] })).length > 0);
});

test('restore validates untrusted stored data and does not retain mutable references', () => {
  const input = createExample();
  const restored = parseDeck(input);
  restored.slides[0].body.push('不会改变原对象');
  assert.notDeepEqual(restored, input);
  assert.throws(() => parseDeck({ ...input, schemaVersion: 99 }));
  assert.throws(() => parseDeck({ ...input, orientation: 'square' }));
  assert.throws(() => parseDeck({ ...input, revision: NaN }));
});

test('SDK normalization distinguishes wire errors, unwrapped results and simple acknowledgements', () => {
  assert.deepEqual(unwrap({ ok: true, result: { value: 0 } }), { value: 0 });
  assert.deepEqual(unwrap({ value: false }), { value: false });
  assert.deepEqual(unwrap({ ok: true }), { ok: true });
  assert.throws(() => unwrap({ ok: false, error: { code: 'permission_denied' } }), { code: 'permission_denied' });
});

test('APS adapter carries an etag forward and pauses after a conflict rather than overwriting', async () => {
  const calls: unknown[] = [];
  let conflict = false;
  const store = runtimeStore({
    window: { async set_title() {} },
    storage: {
      async get() { return { value: createExample(), exists: true, etag: 'etag-1' }; },
      async set(args) {
        calls.push(args);
        if (conflict) throw Object.assign(new Error('conflict'), { code: 'precondition_failed' });
        return { etag: 'etag-2', generation: 2 };
      },
    },
  });
  await store.load();
  const edited = setOrientation(createExample(), 'portrait');
  await store.save(edited);
  assert.deepEqual(calls[0], { key: 'validation/two-page-v1', scope: 'app', value: edited, if_match: 'etag-1' });
  conflict = true;
  await assert.rejects(store.save(edited), { code: 'precondition_failed' });
  await assert.rejects(store.save(edited));
  assert.equal(calls.length, 2);
});

test('legacy acknowledgement reads an etag back, but refuses a raced value', async () => {
  let reads = 0;
  let writes = 0;
  const other = setOrientation(createExample(), 'portrait');
  const store = runtimeStore({
    window: { async set_title() {} },
    storage: {
      async get() { return { value: ++reads === 1 ? createExample() : other, etag: `etag-${reads}` }; },
      async set() { writes++; return { ok: true }; },
    },
  });
  await store.load();
  await assert.rejects(store.save(createExample()));
  await assert.rejects(store.save(createExample()));
  assert.equal(writes, 1);
});

test('a missing key can initialize a sample; a broken existing draft cannot be overwritten', async () => {
  let writes = 0;
  const missing = runtimeStore({
    window: { async set_title() {} },
    storage: { async get() { return { ok: false, error: { code: 'not_found' } }; }, async set() { return { etag: 'new' }; } },
  });
  assert.equal(await missing.load(), null);
  await missing.save(createExample());
  const broken = runtimeStore({
    window: { async set_title() {} },
    storage: { async get() { return { value: { schemaVersion: 99 } }; }, async set() { writes++; } },
  });
  await assert.rejects(broken.load());
  await assert.rejects(broken.save(createExample()));
  assert.equal(writes, 0);
});
