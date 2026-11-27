import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createExample, setOrientation } from '../model/deck.ts';
import type { Orientation } from '../model/deck.ts';
import { sceneFor } from '../layout/scene.ts';
import { SlidePreview } from '../ui/SlidePreview.tsx';
import { readImageAsset } from '../platform/image-asset.ts';
import type { ImageAsset } from '../platform/image-asset.ts';
import '../ui/styles.css';

interface Job {
  jobId: string;
  state: string;
  model?: string;
  billedCostCU?: number;
  estimatedCostCU?: number;
  result?: { images: { url: string | null; r2Key: string }[] };
}
interface Request {
  prompt: string; n: number; model: string; aspect_ratio: string;
  params: { resolution: string; output_format: string; enable_web_search: boolean; thinking_level: string };
  idempotencyKey?: string;
}
interface Runtime {
  web: { image_fetch(args: { url: string; max_bytes: number; purpose: string }): Promise<{ get_url: string; path: string; quota_consumed: number }> };
  llm: { catalog(args: { serviceType?: string }): Promise<{ models: { modelName: string; isUserPreferred?: boolean; serviceType?: string; pricing?: unknown }[]; quota?: { remainingCU: number } }> };
  image: {
    generate(args: Request): Promise<{ images: { url: string; r2_key: string }[] }>;
    generateAsync(args: Request): Promise<Job>;
    generateAwait(args: Request, options: { timeoutMs: number }): Promise<Job>;
    getJob(args: { jobId: string }, options?: { timeoutMs: number }): Promise<Job>;
  };
}

function Probe() {
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [status, setStatus] = useState('正在连接 SDK');
  const [orientation, setDirection] = useState<Orientation>('landscape');
  const [asset, setAsset] = useState<ImageAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [jobId, setJobId] = useState('');
  const [jobReport, setJobReport] = useState('');
  const [prompt, setPrompt] = useState('第 0 阶段模拟图片');
  const [waitSeconds, setWaitSeconds] = useState(6);
  const [catalogReport, setCatalogReport] = useState('');
  const cache = useRef(new Map<string, ImageAsset>());
  const lock = useRef(false);
  const deck = setOrientation(createExample(), orientation);
  useEffect(() => {
    if (window.parent === window) { setStatus('请从 Mock Harness iframe 打开验证页'); return; }
    const sdkUrl = '/static/anna-apps/_sdk/latest/index.js';
    void import(/* @vite-ignore */ sdkUrl).then(async sdk => {
      setRuntime(await sdk.AnnaAppRuntime.connect());
      setStatus('SDK 已连接 · 第 0 阶段验证');
    }).catch(() => setError('SDK 连接失败'));
  }, []);

  async function run(mode: 'sync' | 'await' | 'manual') {
    if (!runtime || lock.current) return;
    const cacheKey = `${mode}:${prompt}`;
    const previous = cache.current.get(cacheKey);
    if (previous) { setAsset(previous); setError(''); setStatus('复用本次会话已读取的图片'); return; }
    lock.current = true;
    setBusy(true);
    setError('');
    setAsset(null);
    setStatus('正在读取模型目录并验证图片接口');
    try {
      const catalog = await runtime.llm.catalog({ serviceType: 'image_gen' });
      const model = catalog.models.find(item => item.isUserPreferred) ?? catalog.models[0];
      if (!model) throw new Error('没有可用图像模型。');
      const request: Request = { prompt, model: model.modelName, n: 1, aspect_ratio: '3:2', params: { resolution: '0.5K', output_format: 'png', enable_web_search: false, thinking_level: 'minimal' } };
      let url: string | null;
      if (mode === 'sync') {
        const response = await runtime.image.generate(request);
        if (response.images.length !== 1) throw new Error('图片数量不符。');
        url = response.images[0].url;
      } else {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prompt));
        const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('').slice(0, 32);
        request.idempotencyKey = `phase0-${mode}-${key}-v2`;
        let job: Job;
        if (mode === 'await') job = await runtime.image.generateAwait(request, { timeoutMs: waitSeconds * 1000 });
        else {
          job = await runtime.image.generateAsync(request);
          setJobId(job.jobId);
          // Deliberately one query in this technical probe, not a production scheduler.
          job = await runtime.image.getJob({ jobId: job.jobId });
        }
        setJobId(job.jobId);
        setJobReport(JSON.stringify({ jobId: job.jobId, state: job.state, model: job.model, billedCostCU: job.billedCostCU, estimatedCostCU: job.estimatedCostCU }));
        if (job.state !== 'succeeded' || job.result?.images.length !== 1) throw new Error('图片任务尚未成功。');
        url = job.result.images[0].url;
      }
      if (!url) throw new Error('图片资源已失效。');
      const loaded = await readImageAsset(url);
      cache.current.set(cacheKey, loaded);
      setAsset(loaded);
      setStatus('图片读取、解码与预览成功');
    } catch (failure) {
      if (typeof failure === 'object' && failure !== null && 'jobId' in failure) {
        setJobId(String(failure.jobId));
        setJobReport(JSON.stringify({ jobId: failure.jobId, state: 'unknown' }));
      }
      setStatus('验证失败');
      const code = typeof failure === 'object' && failure !== null && 'code' in failure ? String(failure.code) : 'image_read_failed';
      setError(`图片未完成（${code}），当前结果不可导出。`);
    } finally { lock.current = false; setBusy(false); }
  }

  async function exportProof() {
    if (!asset || busy) return;
    setBusy(true);
    setError('');
    try {
      const { createPptx, downloadBlob } = await import('../export/pptx.ts');
      const blob = await createPptx(deck, asset.data, asset);
      downloadBlob(blob, `image-probe-${orientation}.pptx`);
      setStatus('已发起验证文件下载');
    } catch { setError('验证文件导出失败，请检查图片与布局。'); }
    finally { setBusy(false); }
  }

  async function recover() {
    if (!runtime || lock.current || !jobId) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const job = await runtime.image.getJob({ jobId }, { timeoutMs: 20000 });
      const image = job.result?.images[0];
      setJobReport(JSON.stringify({ jobId: job.jobId, state: job.state, model: job.model, billedCostCU: job.billedCostCU, imageOrigin: image?.url ? new URL(image.url).origin : null }));
      if (job.state !== 'succeeded' || !image?.url) throw new Error('图片任务未成功。');
      const loaded = await readImageAsset(image.url, async () => {
        const imported = await runtime.web.image_fetch({ url: image.url!, max_bytes: 8 * 1024 * 1024, purpose: 'ai-ppt-single-image-proof' });
        setJobReport(JSON.stringify({ jobId: job.jobId, state: job.state, model: job.model, billedCostCU: job.billedCostCU, hostFetchCU: imported.quota_consumed, path: imported.path }));
        return imported.get_url;
      });
      setAsset(loaded);
      setStatus('已恢复已付费图片');
    } catch (failure) {
      setStatus('恢复失败');
      setError(failure instanceof Error ? failure.name + ': ' + failure.message.replace(/https?:\/\/\S+/g, '[资源地址已省略]') : '恢复失败');
    } finally { setBusy(false); lock.current = false; }
  }

  return <main className="compose-main">
    <h1>图片最小链路验证</h1>
    <p>固定技术样本，用于检查 SDK、图片字节、预览和导出。</p>
    <p role="status">{status}</p>
    <button className="button secondary" disabled={!runtime || busy} onClick={() => { if (runtime) void runtime.llm.catalog({}).then(catalog => setCatalogReport(JSON.stringify({ quota: catalog.quota, models: catalog.models.filter(model => model.isUserPreferred || /qwen/i.test(model.modelName)).map(model => ({ name: model.modelName, type: model.serviceType, preferred: model.isUserPreferred, pricing: model.pricing })) }))); }}>查询模型费用</button>
    {catalogReport && <p data-testid="catalog-report">{catalogReport}</p>}
    <label className="field"><span>图片描述</span><input value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
    <label>等待秒数 <input aria-label="等待秒数" type="number" min={1} max={900} value={waitSeconds} onChange={event => setWaitSeconds(Number(event.target.value))} /></label>
    <label className="field"><span>已有任务 ID</span><input value={jobId} onChange={event => setJobId(event.target.value)} /></label>
    <button className="button secondary" disabled={!runtime || busy || !jobId} onClick={() => void recover()}>恢复已有图片</button>
    <div className="compose-settings">
      {(['sync', 'await', 'manual'] as const).map(mode => <button className="button secondary" disabled={!runtime || busy} key={mode} onClick={() => void run(mode)}>{mode}</button>)}
      <button className="button secondary" onClick={() => setDirection('landscape')}>横版</button>
      <button className="button secondary" onClick={() => setDirection('portrait')}>竖版</button>
      <button className="button primary" disabled={!asset || busy} onClick={() => void exportProof()}>下载验证 PPTX</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {jobId && <p>任务 {jobId}</p>}
    {jobReport && <p data-testid="job-report">{jobReport}</p>}
    {asset && <p data-testid="asset-hash">{asset.sha256}</p>}
    <div style={{ height: 520 }}><SlidePreview scene={sceneFor(deck, deck.slides[0], asset?.data, asset ?? undefined)} label="单图链路预览" /></div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Probe />);
