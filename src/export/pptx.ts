import pptxgen from 'pptxgenjs';
import { FONT_FACE, parseDeck } from '../model/deck.ts';
import type { Deck } from '../model/deck.ts';
import type { ImageAsset } from '../platform/image-asset.ts';
import { imageCounts } from '../model/images.ts';
import { layoutIssues, pageSize, PX_PER_INCH, sceneFor } from '../layout/scene.ts';

/** Generate editable OOXML objects. No screenshot of the slide is used. */
export async function createPptx(input: Deck, imageData?: string | Record<string, ImageAsset>, imageSize?: { width: number; height: number }): Promise<Blob> {
  const deck = parseDeck(input);
  if (layoutIssues(deck).length) throw new Error('部分文字可能溢出，请先调整内容再导出。');
  const available = new Set(typeof imageData === 'object' ? Object.keys(imageData) : []);
  const counts = imageCounts(deck, available);
  const required = deck.imageRequirement?.mode === 'minimum' || deck.imageRequirement?.mode === 'exact' ? deck.imageRequirement.count : counts.planned;
  if (counts.ready < required || counts.ready !== counts.planned) throw new Error('图片未全部插入或实际图片数量不足，无法导出完整作品。');
  const size = pageSize(deck.orientation);
  const pptx = new pptxgen();
  pptx.defineLayout({ name: 'ANNA', width: size.width / PX_PER_INCH, height: size.height / PX_PER_INCH });
  pptx.layout = 'ANNA';
  pptx.title = deck.title;
  pptx.author = 'Anna AI PPT';
  pptx.subject = deck.id === 'two-page-validation' ? '两页接入验证' : 'Anna Slides 演示文稿';
  pptx.theme = { headFontFace: FONT_FACE, bodyFontFace: FONT_FACE };
  for (const page of deck.slides) {
    const scene = sceneFor(deck, page, imageData, imageSize);
    const slide = pptx.addSlide();
    if (page.notes) slide.addNotes(page.notes);
    slide.background = { color: scene.background };
    for (const item of scene.items) {
      const box = { x: item.x / PX_PER_INCH, y: item.y / PX_PER_INCH, w: item.w / PX_PER_INCH, h: item.h / PX_PER_INCH };
      if (item.kind === 'shape') {
        slide.addShape(pptx.ShapeType.rect, { ...box, line: { color: item.color, transparency: 100 }, fill: { color: item.color } });
      } else if (item.kind === 'image') {
        slide.addImage({ ...box, data: item.data, altText: item.alt });
      } else {
        slide.addText(item.text, {
          ...box, fontFace: item.fontFace, fontSize: item.fontSize * 72 / PX_PER_INCH,
          bold: item.bold, color: item.color, margin: 0, breakLine: false,
          valign: 'top', paraSpaceAfter: 0,
          lineSpacingMultiple: 1.25,
        });
      }
    }
  }
  return await pptx.write({ outputType: 'blob', compression: true }) as Blob;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Leave time for the browser to consume the URL. Initiation is not proof of a completed save.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
