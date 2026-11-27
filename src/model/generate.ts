import { parseDeck } from './deck.ts';
import type { Deck, Slide } from './deck.ts';
import { layoutIssues } from '../layout/scene.ts';
import type { SlideImage } from './images.ts';
import { imageCounts, isIllustrationDirective } from './images.ts';

export type PageGenerator = (deck: Deck, index: number) => Promise<unknown>;
export type ImageGenerator = (image: SlideImage, deck: Deck, progress: (image: SlideImage) => void) => Promise<SlideImage>;

/** Snapshot approved outlines. Retry only unfinished pages, preserving each successful result. */
export async function generatePresentation(input: Deck, generate: PageGenerator, progress: (deck: Deck) => void, generateImage?: ImageGenerator): Promise<Deck> {
  let deck = parseDeck({ ...input, stage: 'generating', generation: input.generation ?? { outline: input.slides, completed: [], failed: [] } });
  progress(deck);
  for (let index = 0; index < deck.pageCount; index++) {
    const outline = deck.generation!.outline[index];
    if (deck.generation!.completed.includes(outline.id)) continue;
    try {
      const result = await generate(deck, index);
      if (typeof result !== 'object' || result === null) throw new Error('页面返回无效。');
      const page = result as Partial<Slide>;
      if (!Array.isArray(page.body) || page.body.length === 0 || !page.body.every(line => typeof line === 'string' && line.trim())
        || typeof page.notes !== 'string' || !page.notes.trim()) throw new Error('页面正文或讲解备注为空。');
      if (page.body.some(isIllustrationDirective)) throw new Error('插图提示不能作为正文。');
      const next = parseDeck({ ...deck, revision: deck.revision + 1, slides: deck.slides.map((slide, position) => position === index ? { ...outline, body: page.body, notes: page.notes } : slide) });
      if (layoutIssues(next).some(issue => issue.pageId === outline.id)) throw new Error('页面内容溢出。');
      deck = { ...next, generation: { ...next.generation!, completed: [...next.generation!.completed, outline.id], failed: next.generation!.failed.filter(id => id !== outline.id) } };
    } catch {
      deck = { ...deck, revision: deck.revision + 1, generation: { ...deck.generation!, failed: [...new Set([...deck.generation!.failed, outline.id])] } };
    }
    progress(deck);
  }
  if (generateImage) {
    for (const slide of deck.slides) {
      if (!deck.generation!.completed.includes(slide.id)) continue;
      for (const image of slide.images ?? []) {
        if (image.status === 'ready') continue;
        const updateImage = (next: SlideImage) => {
          deck = { ...deck, revision: deck.revision + 1, slides: deck.slides.map(page => page.id === slide.id ? { ...page, images: page.images!.map(item => item.id === image.id ? next : item) } : page) };
          progress(deck);
        };
        try {
          const ready = await generateImage(image, deck, updateImage);
          const duplicate = deck.slides.flatMap(page => page.images ?? []).some(other => other.id !== image.id && other.status === 'ready' && other.sha256 === ready.sha256);
          if (duplicate) updateImage({ ...ready, status: 'failed', error: '生成结果与另一张图片重复，请调整描述后再生成。' });
          else updateImage(ready);
        } catch {
          const current = deck.slides.flatMap(page => page.images ?? []).find(item => item.id === image.id)!;
          updateImage({ ...current, status: 'failed', error: current.error ?? '图片生成或读取失败，可查询已有任务后继续。' });
        }
      }
    }
  }
  const counts = imageCounts(deck);
  const required = deck.imageRequirement?.mode === 'minimum' || deck.imageRequirement?.mode === 'exact' ? deck.imageRequirement.count : counts.planned;
  const imagesComplete = counts.ready === counts.planned && counts.ready >= required && counts.failed === 0;
  deck = { ...deck, revision: deck.revision + 1, stage: deck.generation!.completed.length === deck.pageCount && imagesComplete ? 'complete' : 'generating' };
  progress(deck);
  return deck;
}
