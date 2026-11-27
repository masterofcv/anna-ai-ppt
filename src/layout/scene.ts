import { FONT_FACE } from '../model/deck.ts';
import type { Deck, Orientation, Slide } from '../model/deck.ts';
import type { ImageAsset } from '../platform/image-asset.ts';

export const PX_PER_INCH = 320 / 3;

interface Box { x: number; y: number; w: number; h: number }
export interface TextItem extends Box {
  kind: 'text'; role: 'title' | 'body' | 'label'; text: string;
  fontSize: number; color: string; bold: boolean; fontFace: string;
}
export interface ShapeItem extends Box { kind: 'shape'; color: string }
export interface ImageItem extends Box { kind: 'image'; data: string; alt: string }
export type SceneItem = TextItem | ShapeItem | ImageItem;
export interface Scene { width: number; height: number; background: string; items: SceneItem[] }

export function pageSize(orientation: Orientation) {
  return orientation === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1280 };
}

function text(role: TextItem['role'], value: string, box: Box, fontSize: number, color = '252541', bold = false): TextItem {
  return { kind: 'text', role, text: value, ...box, fontSize, color, bold, fontFace: FONT_FACE };
}

/** A deterministic layout shared by the browser preview and native PPTX objects. */
export function sceneFor(deck: Deck, slide: Slide, imageData?: string | Record<string, ImageAsset>, imageSize?: { width: number; height: number }): Scene {
  const { width, height } = pageSize(deck.orientation);
  const portrait = deck.orientation === 'portrait';
  const items: SceneItem[] = [
    { kind: 'shape', x: 0, y: 0, w: 14, h: height, color: '7560D9' },
    text('label', 'ANNA SLIDES   /   课程与项目', { x: 60, y: 42, w: width - 120, h: 26 }, 17, '77748C'),
    text('label', String(deck.slides.findIndex(item => item.id === slide.id) + 1).padStart(2, '0') + ' / ' + String(deck.pageCount).padStart(2, '0'),
      { x: 60, y: height - 52, w: width - 120, h: 24 }, 17, '8B879D'),
  ];
  if (slide.images?.length) {
    items.push(text('title', slide.title, { x: 60, y: 110, w: width - 120, h: 150 }, 52, '252541', true));
    const textWidth = portrait ? width - 120 : 600;
    slide.body.forEach((line, index) => items.push(text('body', line, { x: 60, y: 290 + index * 105, w: textWidth, h: 95 }, 28, '555269')));
    const box = portrait ? { x: 60, y: 680, w: 600, h: 500 } : { x: 730, y: 270, w: 490, h: 350 };
    const columns = slide.images.length === 1 ? 1 : slide.images.length <= 4 ? 2 : 3;
    const rows = Math.ceil(slide.images.length / columns);
    const cellWidth = (box.w - 14 * (columns - 1)) / columns;
    const cellHeight = (box.h - 14 * (rows - 1)) / rows;
    slide.images.forEach((image, index) => {
      const x = box.x + (index % columns) * (cellWidth + 14);
      const y = box.y + Math.floor(index / columns) * (cellHeight + 14);
      const asset = typeof imageData === 'object' && image.sha256 ? imageData[image.sha256] : undefined;
      if (image.status === 'ready' && asset) {
        const scale = Math.min(cellWidth / asset.width, cellHeight / asset.height);
        const w = asset.width * scale;
        const h = asset.height * scale;
        items.push({ kind: 'image', data: asset.data, alt: image.alt, x: x + (cellWidth - w) / 2, y: y + (cellHeight - h) / 2, w, h });
      } else {
        items.push({ kind: 'shape', x, y, w: cellWidth, h: cellHeight, color: 'EEEAFB' });
        items.push(text('label', image.status === 'failed' ? '配图未完成' : '等待配图', { x: x + 10, y: y + 15, w: cellWidth - 20, h: 30 }, 20, '77748C'));
      }
    });
  } else if (slide.layout === 'cover') {
    const titleWidth = portrait ? width - 120 : 735;
    items.push(
      text('label', '让观点与证据彼此连接', { x: 60, y: portrait ? 140 : 142, w: titleWidth, h: 32 }, 21, '7560D9', true),
      text('title', slide.title, { x: 60, y: portrait ? 210 : 206, w: titleWidth, h: portrait ? 260 : 225 }, portrait ? 66 : 76, '252541', true),
      text('body', slide.body.join('\n\n'), { x: 60, y: portrait ? 514 : 466, w: titleWidth, h: portrait ? 234 : 150 }, 27, '666279'),
    );
    if (typeof imageData === 'string') {
      const box = { x: portrait ? 170 : 900, y: portrait ? 864 : 240, w: portrait ? 380 : 290, h: portrait ? 228 : 174 };
      if (imageSize && imageSize.width > 0 && imageSize.height > 0) {
        const scale = Math.min(box.w / imageSize.width, box.h / imageSize.height);
        const w = imageSize.width * scale;
        const h = imageSize.height * scale;
        box.x += (box.w - w) / 2;
        box.y += (box.h - h) / 2;
        box.w = w;
        box.h = h;
      }
      items.push({ kind: 'image', data: imageData, alt: '观点、证据、行动的示意插图', ...box });
    }
  } else {
    items.push(text('title', slide.title, { x: 60, y: 120, w: width - 120, h: portrait ? 220 : 135 }, portrait ? 52 : 58, '252541', true));
    const top = portrait ? 394 : 300;
    const row = portrait ? 194 : 102;
    slide.body.forEach((line, index) => {
      items.push(
        { kind: 'shape', x: 60, y: top + index * row, w: 43, h: 43, color: 'EEEAFB' },
        text('label', String(index + 1).padStart(2, '0'), { x: 69, y: top + 8 + index * row, w: 31, h: 27 }, 18, '7560D9', true),
        text('body', line, { x: 126, y: top + index * row, w: width - 186, h: portrait ? 152 : 78 }, 30, '555269'),
      );
    });
  }
  const accent = { violet: '7560D9', ocean: '1676A3', forest: '277B58' }[deck.theme ?? 'violet'];
  for (const item of items) {
    if (item.kind !== 'image' && item.color === '7560D9') item.color = accent;
  }
  return { width, height, background: 'FFFEFC', items };
}

export interface LayoutIssue { pageId: string; message: string }

/** Never truncate text, shrink it into illegibility, or add an unrequested page. */
export function layoutIssues(deck: Deck): LayoutIssue[] {
  return deck.slides.flatMap(slide => {
    const scene = sceneFor(deck, slide);
    const messages = new Set<string>();
    if (slide.images?.length && slide.body.length > 3) messages.add('图文页最多三条正文，请将详细内容放入讲解备注，避免遮挡图片。');
    if (!slide.title.trim()) messages.add('请填写页面标题。');
    for (const item of scene.items) {
      if (item.x < 0 || item.y < 0 || item.x + item.w > scene.width || item.y + item.h > scene.height
        || (item.kind === 'text' && item.role !== 'label' && item.y + item.h > scene.height - 70)) {
        messages.add('内容超出本页版式，请缩短文字或减少要点。');
      }
      if (item.kind === 'text') {
        const columns = Math.max(1, item.w / item.fontSize);
        const lines = item.text.split('\n').reduce((sum, line) => {
          const units = [...line].reduce((width, character) => width + (character.codePointAt(0)! <= 255 ? 0.6 : 1), 0);
          return sum + Math.max(1, Math.ceil(units / columns));
        }, 0);
        if (lines * item.fontSize * 1.25 > item.h) messages.add('文字可能超出文本框，请检查预览并缩短内容。');
      }
    }
    return [...messages].map(message => ({ pageId: slide.id, message }));
  });
}
