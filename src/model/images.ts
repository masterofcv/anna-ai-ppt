import type { Deck, Slide } from './deck.ts';

export interface ImageRequirement { mode: 'auto' | 'none' | 'minimum' | 'exact'; count: number }
export interface SlideImage {
  id: string;
  prompt: string;
  alt: string;
  status: 'planned' | 'pending' | 'ready' | 'failed';
  version: number;
  jobId?: string;
  r2Key?: string;
  storagePath?: string;
  uploadKey?: string;
  sha256?: string;
  width?: number;
  height?: number;
  model?: string;
  billedCU?: number;
  error?: string;
}

export function parseImageRequirement(value: unknown): ImageRequirement {
  const item = value as ImageRequirement;
  if (!item || !['auto', 'none', 'minimum', 'exact'].includes(item.mode) || !Number.isInteger(item.count) || item.count < 0 || item.count > 30 || (item.mode === 'none' && item.count !== 0) || (['minimum', 'exact'].includes(item.mode) && item.count === 0)) throw new Error('图片数量要求无效。');
  return { mode: item.mode, count: item.count };
}

export function parseSlideImages(value: unknown): SlideImage[] {
  if (!Array.isArray(value) || value.length > 6) throw new Error('每页最多规划六张图片。');
  return value.map(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || typeof item.prompt !== 'string' || item.prompt.length > 2000
      || typeof item.alt !== 'string' || item.alt.length > 240 || !['planned', 'pending', 'ready', 'failed'].includes(item.status) || !Number.isInteger(item.version) || item.version < 1) throw new Error('图片规划格式无效。');
    const result: SlideImage = { id: item.id, prompt: item.prompt, alt: item.alt, status: item.status, version: item.version };
    for (const key of ['jobId', 'r2Key', 'storagePath', 'uploadKey', 'sha256', 'model', 'error'] as const) {
      if (item[key] !== undefined) {
        if (typeof item[key] !== 'string' || item[key].length > 512 || /https?:\/\//i.test(item[key])) throw new Error('图片引用格式无效。');
        result[key] = item[key];
      }
    }
    for (const key of ['width', 'height', 'billedCU'] as const) if (item[key] !== undefined) {
      if (!Number.isFinite(item[key]) || item[key] < 0) throw new Error('图片尺寸或费用无效。');
      result[key] = item[key];
    }
    return result;
  });
}

function chineseNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const digits = '零一二三四五六七八九';
  if (text === '两') return 2;
  if (text.includes('十')) {
    const [left, right] = text.split('十');
    return (left ? digits.indexOf(left) : 1) * 10 + (right ? digits.indexOf(right) : 0);
  }
  return digits.indexOf(text);
}

export function imageRequirementFromText(source: string): ImageRequirement {
  if (/纯文字|不(?:需要|要)(?:任何)?(?:图片|配图|插图)|不要图|无图|不配图/.test(source)) return { mode: 'none', count: 0 };
  const found = source.match(/(?:(至少|不少于|最少|恰好|正好|仅)\s*)?(?:包含|需要|使用|插入)?\s*([零一二两三四五六七八九十\d]+)\s*(?:张|幅)\s*(?:图片|配图|插图|图像|图)/);
  if (found) {
    const count = chineseNumber(found[2]);
    return parseImageRequirement({ mode: found[1] && /至少|不少于|最少/.test(found[1]) ? 'minimum' : count === 0 ? 'none' : 'exact', count });
  }
  return { mode: 'auto', count: 0 };
}

export function planSlideImages(deck: Deck, requirement: ImageRequirement): Deck {
  let target = requirement.mode === 'none' ? 0 : requirement.mode === 'auto' ? Math.max(1, Math.ceil(deck.pageCount / 2)) : requirement.count;
  if (target > deck.pageCount * 6) throw new Error('图片数量超过当前页数的版面容量，请调整页数或图片数量。');
  const suggestions: { prompt: string; pageIndex: number; image?: SlideImage }[] = [];
  const slides: Slide[] = deck.slides.map((slide, pageIndex) => {
    const body = slide.body.filter(line => {
      const found = line.match(/^\s*(?:配图|插图|图片|图像)(?:建议|说明|描述|提示)?\s*[：:]\s*(.+)$/);
      if (found) suggestions.push({ prompt: found[1], pageIndex });
      return !found;
    });
    for (const image of slide.images ?? []) suggestions.push({ prompt: image.prompt, pageIndex, image });
    return { ...slide, body: body.length ? body : ['请补充本页内容'], images: [] };
  });
  // Preserve the reviewed, content-specific model plan when no count was requested.
  if (requirement.mode === 'auto' && suggestions.length) target = Math.min(30, suggestions.length);
  for (let index = 0; index < target; index++) {
    const suggestion = suggestions[index];
    const pageIndex = suggestion?.pageIndex ?? (index + (requirement.mode === 'auto' && slides.length > 1 ? 1 : 0)) % slides.length;
    const page = slides[pageIndex];
    if (page.images!.length >= 6) throw new Error('图片分配超过单页容量，请调整大纲配图。');
    const prompt = suggestion?.prompt ?? `为“${page.title}”绘制相关主题插图，重点表现：${page.body[index % page.body.length]}。画面服务于课程或项目讲解，避免无关装饰，不生成文字或虚构数据。`;
    page.images!.push(suggestion?.image ? { ...suggestion.image } : { id: crypto.randomUUID(), prompt, alt: page.title, status: 'planned', version: 1 });
  }
  return { ...deck, imageRequirement: requirement, slides };
}

export function imageCounts(deck: Deck, availableHashes?: Set<string>) {
  const images = deck.slides.flatMap(slide => slide.images ?? []);
  const hashes = new Set(images.filter(image => image.status === 'ready' && image.sha256 && (!availableHashes || availableHashes.has(image.sha256))).map(image => image.sha256!));
  return { planned: images.length, ready: hashes.size, failed: images.filter(image => image.status === 'failed').length };
}

export function isIllustrationDirective(line: string): boolean {
  return /^\s*[【\[]?(?:配图|插图|图片|图像)(?:建议|说明|描述|提示|安排)?[】\]]?\s*[：:]/.test(line)
    || /^\s*(?:建议|请)(?:在本页)?(?:插入|添加|放置|使用).*(?:图片|照片|插图|配图)/.test(line);
}
