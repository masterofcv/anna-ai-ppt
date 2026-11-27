import { parseDeck } from './deck.ts';
import type { Deck, Orientation } from './deck.ts';

/** Offline extractive draft. No invented facts and no model/network calls. */
export function composeOutline(source: string, pageCount: number, orientation: Orientation): Deck {
  const input = source.trim();
  if (!input || input.length > 12000) throw new Error('请输入 1 至 12000 字的主题或资料。');
  const facts = input.split(/[\n。！？]+/).map(line => line.trim()).filter(Boolean);
  const title = facts[0].slice(0, 28);
  const sections = ['背景与目标', '核心问题', '关键观点', '实践方法', '实施安排', '总结与行动'];
  const slides = Array.from({ length: pageCount }, (_, index) => {
    const start = Math.floor(index * facts.length / pageCount);
    const end = Math.floor((index + 1) * facts.length / pageCount);
    const body = facts.slice(start, end);
    return {
      id: crypto.randomUUID(), layout: index === 0 ? 'cover' as const : 'content' as const,
      title: index === 0 ? title : sections[(index - 1) % sections.length],
      body: body.length ? body : [`请补充${index === 0 ? '介绍与目标' : sections[(index - 1) % sections.length]}，确认后生成页面。`],
    };
  });
  return parseDeck({ schemaVersion: 1, id: crypto.randomUUID(), revision: 1, title, orientation,
    pageCount, slides, source: input, stage: 'outline', theme: 'violet' });
}

export function textPageCount(source: string): number | null {
  const found = source.match(/(?:^|\D)(\d{1,3})\s*页/);
  return found ? Number(found[1]) : null;
}

export function changePages(deck: Deck, slides: Deck['slides']): Deck {
  return parseDeck({ ...deck, slides, pageCount: slides.length, revision: deck.revision + 1 });
}
