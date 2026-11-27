import type { Deck } from '../model/deck.ts';
import type { SlideImage } from '../model/images.ts';
import { readImageAsset } from './image-asset.ts';
import type { ImageAsset } from './image-asset.ts';

interface ImageModel {
  modelName: string; isUserPreferred?: boolean; isPlatformDefault?: boolean;
  capabilities: { jobs?: boolean; options: { resolution?: { values: string[] }; aspect_ratio?: { values: string[] } } };
  pricing: { unit?: string; inputCU?: number; outputCU?: number; cuByResolution?: Record<string, number>; cuPerImage?: number };
}
interface ImageJob {
  jobId: string; state: string; model?: string; billedCostCU?: number;
  result?: { images: { url: string | null; r2Key: string; width: number; height: number }[] };
}
export interface ImageRuntime {
  llm?: { catalog?: (args: { serviceType?: string }) => Promise<{ models: ImageModel[]; quota: { remainingCU: number } }> };
  image?: {
    generateAwait(args: object, options: { timeoutMs: number; onProgress: () => void }): Promise<ImageJob>;
    getJob(args: { jobId: string }): Promise<ImageJob>;
  };
  web?: { image_fetch(args: { url: string; max_bytes: number; purpose: string }): Promise<{ get_url: string; path: string; quota_consumed: number }> };
  files?: { download_url(args: { path: string }): Promise<{ get_url: string }> };
  upload?: {
    inline(args: { filename: string; mime_type: string; content_b64: string; purpose: string }): Promise<{ r2_key: string; download_url: string }>;
    confirm(args: { r2_key: string }): Promise<{ download_url: string }>;
  };
}

export function createAnnaImages(runtime: ImageRuntime) {
  const assets: Record<string, ImageAsset> = {};
  const uploadedKeys = new Map<string, string>();
  let uncertainCharge = false;

  async function quoteImages(count: number) {
    if (uncertainCharge) throw new Error('上一笔图片费用尚未确认，已停止新的生成调用。');
    if (!runtime.llm?.catalog) throw new Error('当前宿主不支持图片模型目录。');
    const catalog = await runtime.llm.catalog({ serviceType: 'image_gen' });
    const model = catalog.models.find(item => item.isUserPreferred) ?? catalog.models.find(item => item.isPlatformDefault);
    if (!model?.capabilities.jobs || !model.capabilities.options.resolution?.values.includes('0.5K') || !model.capabilities.options.aspect_ratio?.values.includes('3:2')) throw new Error('当前模型未提供所需的低成本图片任务能力。');
    const unitCU = model.pricing.cuByResolution?.['0.5K'];
    const remainingCU = catalog.quota?.remainingCU;
    if (!Number.isFinite(unitCU) || unitCU! <= 0 || !Number.isFinite(remainingCU)) throw new Error('无法确认图片价格或剩余额度，已停止调用。');
    const totalCU = unitCU! * count;
    if (totalCU > remainingCU) throw new Error(`图片预计需要 ${totalCU} CU，账号剩余额度不足。`);
    return { model: model.modelName, unitCU: unitCU!, totalCU, remainingCU };
  }

  async function loadJob(image: SlideImage, job: ImageJob, progress?: (image: SlideImage) => void): Promise<SlideImage> {
    if (job.state !== 'succeeded' || job.result?.images.length !== 1 || !job.result.images[0].url) throw new Error('已有图片任务未完成或资源已过期，请稍后查询。');
    const result = job.result.images[0];
    let storagePath = image.storagePath;
    let importCU = 0;
    const asset = image.sha256 && assets[image.sha256] ? assets[image.sha256] : await readImageAsset(result.url!, runtime.web ? async () => {
      const imported = await runtime.web!.image_fetch({ url: result.url!, max_bytes: 8 * 1024 * 1024, purpose: 'ai-ppt-image-import' });
      storagePath = imported.path;
      importCU = imported.quota_consumed;
      return imported.get_url;
    } : undefined);
    assets[asset.sha256] = asset;
    if (image.sha256 && image.sha256 !== asset.sha256) throw new Error('图片内容校验失败，请检查资源。');
    let ready: SlideImage = { ...image, status: 'pending', error: undefined, jobId: job.jobId, r2Key: result.r2Key, storagePath, sha256: asset.sha256, width: asset.width, height: asset.height, model: job.model, billedCU: (job.billedCostCU ?? image.billedCU ?? 0) + importCU };
    progress?.(ready);
    if (!ready.uploadKey && uploadedKeys.has(asset.sha256)) ready.uploadKey = uploadedKeys.get(asset.sha256);
    if (!ready.uploadKey && runtime.upload) {
      const extension = asset.mimeType === 'image/jpeg' ? 'jpg' : asset.mimeType === 'image/webp' ? 'webp' : 'png';
      const uploaded = await runtime.upload.inline({ filename: asset.sha256 + '.' + extension, mime_type: asset.mimeType, content_b64: asset.data.split(',')[1], purpose: 'user_artifact' });
      ready = { ...ready, uploadKey: uploaded.r2_key };
      uploadedKeys.set(asset.sha256, uploaded.r2_key);
      progress?.(ready);
    }
    return { ...ready, status: 'ready' };
  }

  async function generateImage(image: SlideImage, deck: Deck, progress: (image: SlideImage) => void): Promise<SlideImage> {
    if (image.sha256 && assets[image.sha256] && (image.uploadKey || !runtime.upload)) return { ...image, status: 'ready', error: undefined };
    if (!runtime.image) throw new Error('当前宿主不支持图片任务。');
    let current: SlideImage = { ...image, status: 'pending', error: undefined };
    let submitted = false;
    let settled = false;
    progress(current);
    try {
      if (current.jobId) return await loadJob(current, await runtime.image.getJob({ jobId: current.jobId }), next => { current = next; progress(next); });
      const quote = await quoteImages(1);
      const bytes = new TextEncoder().encode(JSON.stringify([deck.id, image.id, image.version, image.prompt, quote.model, '0.5K', '3:2']));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      submitted = true;
      const job = await runtime.image.generateAwait({ prompt: image.prompt, model: quote.model, n: 1, aspect_ratio: '3:2', fit: 'strict', params: { resolution: '0.5K', output_format: 'png', enable_web_search: false, thinking_level: 'minimal' }, idempotencyKey: key, clientTag: `ai-ppt-${image.id}` }, { timeoutMs: 180000, onProgress: () => progress(current) });
      settled = true;
      if (typeof job.billedCostCU !== 'number') uncertainCharge = true;
      current = { ...current, jobId: job.jobId, model: job.model, billedCU: job.billedCostCU };
      progress(current);
      return await loadJob(current, job, next => { current = next; progress(next); });
    } catch (error) {
      // A transport failure or wait timeout does not prove the provider did not charge.
      // Existing jobs remain queryable, but new paid submissions stop in this session.
      if (submitted && !settled) uncertainCharge = true;
      if (error && typeof error === 'object' && 'jobId' in error) current.jobId = String(error.jobId);
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'image_unavailable';
      progress({ ...current, status: 'failed', error: current.jobId ? `图片任务或资源尚不可用（${code}），继续时先查询原任务。` : `图片生成未完成（${code}），原有文字已保留。` });
      throw error;
    }
  }

  async function restoreImages(deck: Deck): Promise<Deck> {
    if (!deck.slides.some(slide => slide.images?.length)) return deck;
    const slides = [];
    for (const slide of deck.slides) {
      const images: SlideImage[] = [];
      for (const image of slide.images ?? []) {
        if (image.status !== 'ready') { images.push(image); continue; }
        try {
          if (image.uploadKey && runtime.upload) {
            const resource = await runtime.upload.confirm({ r2_key: image.uploadKey });
            const asset = await readImageAsset(resource.download_url, runtime.web ? async () => (await runtime.web!.image_fetch({ url: resource.download_url, max_bytes: 8 * 1024 * 1024, purpose: 'ai-ppt-asset-restore' })).get_url : undefined);
            if (image.sha256 && image.sha256 !== asset.sha256) throw new Error('图片内容校验失败。');
            assets[asset.sha256] = asset;
            uploadedKeys.set(asset.sha256, image.uploadKey);
            images.push({ ...image, sha256: asset.sha256 });
          } else if (image.storagePath && !image.storagePath.startsWith('web-images/dev/') && runtime.files) {
            const resource = await runtime.files.download_url({ path: image.storagePath });
            const asset = await readImageAsset(resource.get_url);
            if (image.sha256 && image.sha256 !== asset.sha256) throw new Error('图片内容校验失败。');
            assets[asset.sha256] = asset;
            images.push({ ...image, sha256: asset.sha256 });
          } else if (image.jobId && runtime.image) images.push(await loadJob(image, await runtime.image.getJob({ jobId: image.jobId })));
          else images.push({ ...image, status: 'failed', error: '缺少图片资源引用，请重新检查草稿。' });
        } catch { images.push({ ...image, status: 'failed', error: '图片资源恢复失败，文字已保留，可查询原任务。' }); }
      }
      slides.push({ ...slide, ...(slide.images ? { images } : {}) });
    }
    const failed = slides.some(slide => slide.images?.some(image => image.status === 'failed'));
    return { ...deck, slides, stage: failed ? 'generating' : deck.stage, ...(failed && !deck.generation && deck.stage === 'complete' ? { generation: { outline: deck.slides, completed: deck.slides.map(slide => slide.id), failed: [] } } : {}) };
  }
  return { assets, quoteImages, generateImage, restoreImages };
}
