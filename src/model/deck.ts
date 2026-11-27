export type Orientation = 'landscape' | 'portrait';
import { parseImageRequirement, parseSlideImages } from './images.ts';
import type { ImageRequirement, SlideImage } from './images.ts';

export interface Slide {
  id: string;
  layout: 'cover' | 'content';
  title: string;
  body: string[];
  notes?: string;
  images?: SlideImage[];
}

export interface Deck {
  schemaVersion: 1;
  id: string;
  revision: number;
  title: string;
  orientation: Orientation;
  pageCount: number;
  stage?: 'outline' | 'generating' | 'complete';
  generation?: { outline: Slide[]; completed: string[]; failed: string[] };
  theme?: 'violet' | 'ocean' | 'forest';
  source?: string;
  imageRequirement?: ImageRequirement;
  slides: Slide[];
}

export const FONT_FACE = 'Microsoft YaHei';

export function createExample(): Deck {
  return {
    schemaVersion: 1,
    id: 'two-page-validation',
    revision: 1,
    title: '把一个想法，讲清楚',
    orientation: 'landscape',
    pageCount: 2,
    slides: [
      {
        id: 'page-introduction',
        layout: 'cover',
        title: '把一个想法，\n讲清楚。',
        body: ['课程展示与项目汇报', '从明确的问题出发，让观点、证据和结论彼此连接。'],
      },
      {
        id: 'page-key-points',
        layout: 'content',
        title: '让表达，有一条清晰的线。',
        body: ['问题：我们希望解决什么？', '证据：哪些事实支持这个判断？', '行动：接下来准备怎么做？'],
      },
    ],
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate persisted, external data before it can replace the current document. */
export function parseDeck(value: unknown): Deck {
  if (!record(value) || value.schemaVersion !== 1 || typeof value.id !== 'string' || !value.id
    || !Number.isSafeInteger(value.revision) || (value.revision as number) < 1
    || typeof value.title !== 'string' || value.title.length > 160
    || !['landscape', 'portrait'].includes(value.orientation as string)
    || !Number.isInteger(value.pageCount) || (value.pageCount as number) < 1 || (value.pageCount as number) > 30
    || !Array.isArray(value.slides) || value.slides.length !== value.pageCount
    || (value.id === 'two-page-validation' && value.pageCount !== 2)
    || (value.stage !== undefined && !['outline', 'generating', 'complete'].includes(value.stage as string))
    || (value.theme !== undefined && !['violet', 'ocean', 'forest'].includes(value.theme as string))
    || (value.source !== undefined && (typeof value.source !== 'string' || value.source.length > 12000))) {
    throw new Error('草稿格式不受支持；没有覆盖当前内容。');
  }
  const ids = new Set<string>();
  const slides = value.slides.map((slide: unknown): Slide => {
    if (!record(slide) || typeof slide.id !== 'string' || !slide.id || ids.has(slide.id)
      || !['cover', 'content'].includes(slide.layout as string)
      || typeof slide.title !== 'string' || slide.title.length > 240
      || !Array.isArray(slide.body) || slide.body.length > 12
      || !slide.body.every((line: unknown) => typeof line === 'string' && line.length <= 600)
      || (slide.notes !== undefined && (typeof slide.notes !== 'string' || slide.notes.length > 4000))) {
      throw new Error('页面内容格式无效；没有覆盖当前内容。');
    }
    ids.add(slide.id);
    return { id: slide.id, layout: slide.layout as Slide['layout'], title: slide.title, body: [...slide.body] as string[], ...(typeof slide.notes === 'string' ? { notes: slide.notes } : {}), ...(slide.images !== undefined ? { images: parseSlideImages(slide.images) } : {}) };
  });
  let generation: Deck['generation'];
  const imageIds = slides.flatMap(slide => slide.images?.map(image => image.id) ?? []);
  if (imageIds.length > 30 || new Set(imageIds).size !== imageIds.length) throw new Error('图片 ID 重复或图片数量过多。');
  if (value.generation !== undefined) {
    const state = value.generation;
    if (!record(state) || !Array.isArray(state.completed) || !Array.isArray(state.failed)
      || ![...state.completed, ...state.failed].every(id => typeof id === 'string' && ids.has(id))
      || new Set([...state.completed, ...state.failed]).size !== state.completed.length + state.failed.length) throw new Error('生成进度格式无效。');
    const outline = parseDeck({ ...value, generation: undefined, slides: state.outline }).slides;
    if (outline.some((page, index) => page.id !== slides[index].id)) throw new Error('生成进度与大纲不一致。');
    generation = { outline, completed: [...state.completed] as string[], failed: [...state.failed] as string[] };
  }
  return {
    schemaVersion: 1, id: value.id, revision: value.revision as number,
    title: value.title, orientation: value.orientation as Orientation,
    pageCount: slides.length, slides,
    ...(value.stage ? { stage: value.stage as Deck['stage'] } : {}),
    ...(value.theme ? { theme: value.theme as Deck['theme'] } : {}),
    ...(typeof value.source === 'string' ? { source: value.source } : {}),
    ...(generation ? { generation } : {}),
    ...(value.imageRequirement !== undefined ? { imageRequirement: parseImageRequirement(value.imageRequirement) } : {}),
  };
}

export function editSlide(deck: Deck, id: string, change: Pick<Slide, 'title' | 'body'>): Deck {
  if (!deck.slides.some(slide => slide.id === id)) throw new Error('页面不存在。');
  return parseDeck({
    ...deck,
    revision: deck.revision + 1,
    slides: deck.slides.map(slide => slide.id === id ? { ...slide, ...change } : slide),
  });
}

export function setOrientation(deck: Deck, orientation: Orientation): Deck {
  if (deck.orientation === orientation) return deck;
  return parseDeck({ ...deck, orientation, revision: deck.revision + 1 });
}

export function moveSlide(deck: Deck, id: string, direction: -1 | 1): Deck {
  const index = deck.slides.findIndex(slide => slide.id === id);
  if (index < 0) throw new Error('页面不存在。');
  const target = index + direction;
  if (target < 0 || target >= deck.slides.length) return deck;
  const slides = [...deck.slides];
  [slides[index], slides[target]] = [slides[target], slides[index]];
  const generation = deck.generation ? { ...deck.generation, outline: slides.map(page => deck.generation!.outline.find(original => original.id === page.id)!) } : undefined;
  return parseDeck({ ...deck, revision: deck.revision + 1, slides, generation });
}
