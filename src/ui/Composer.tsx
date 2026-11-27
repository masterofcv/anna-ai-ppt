import { useRef, useState } from 'react';
import { generatePresentation } from '../model/generate.ts';
import type { PageGenerator } from '../model/generate.ts';
import type { Deck, Orientation } from '../model/deck.ts';
import { editSlide, moveSlide, parseDeck } from '../model/deck.ts';
import { changePages, composeOutline, textPageCount } from '../model/compose.ts';
import { sceneFor } from '../layout/scene.ts';
import { SlidePreview } from './SlidePreview.tsx';
import { imageRequirementFromText, planSlideImages, imageCounts } from '../model/images.ts';
import type { ImageRequirement } from '../model/images.ts';
import type { ImageGenerator } from '../model/generate.ts';

interface Props {
  deck: Deck;
  ready: boolean;
  hasDraft: boolean;
  status: string;
  onChange(deck: Deck): void;
  onOpen(): void;
  mockOutline?: () => Promise<unknown>;
  realOutline?: (source: string, pageCount: number, orientation: string) => Promise<unknown>;
  generatePage?: PageGenerator;
  generateImage?: ImageGenerator;
  quoteImages?: (count: number) => Promise<{ totalCU: number; remainingCU: number; model: string }>;
  restoreImages?: (deck: Deck) => Promise<Deck>;
}

export function Composer({ deck, ready, hasDraft, status, onChange, onOpen, mockOutline, realOutline, generatePage, generateImage, quoteImages, restoreImages }: Props) {
  const generationRunning = useRef(false);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState('');
  const [count, setCount] = useState('6');
  const [manualCount, setManualCount] = useState(false);
  const [orientation, setOrientation] = useState<Orientation>('landscape');
  const [manualOrientation, setManualOrientation] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const [priceNote, setPriceNote] = useState('');
  const [imageMode, setImageMode] = useState<'auto' | 'none' | 'count'>('auto');
  const [imageNumber, setImageNumber] = useState('6');
  const [manualImages, setManualImages] = useState(false);
  const [review, setReview] = useState(deck.stage === 'outline' || deck.stage === 'generating');
  const requested = textPageCount(source);
  const textOrientation = /竖版|9\s*[:：]\s*16/.test(source) ? 'portrait' : /横版|16\s*[:：]\s*9/.test(source) ? 'landscape' : null;
  const conflict = (requested !== null && requested !== Number(count)) || (textOrientation !== null && textOrientation !== orientation);
  function input(value: string) {
    setSource(value);
    setConfirmed(false);
    const pages = textPageCount(value);
    if (!manualCount && pages !== null && pages >= 1 && pages <= 30) setCount(String(pages));
    if (!manualOrientation && /竖版|9\s*[:：]\s*16/.test(value)) setOrientation('portrait');
    else if (!manualOrientation && /横版|16\s*[:：]\s*9/.test(value)) setOrientation('landscape');
    try {
      const images = imageRequirementFromText(value);
      if (!manualImages) {
        setImageMode(images.mode === 'auto' || images.mode === 'none' ? images.mode : 'count');
        if (images.count) setImageNumber(String(images.count));
      }
    } catch { setMessage('图片数量需在 0 至 30 张之间。'); }
  }
  async function generate() {
    if (busy) return;
    setBusy(true);
    try {
      if (!Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > 30) throw new Error('页数需要是 1 至 30 的整数，包含封面。');
      if (conflict && !confirmed) throw new Error('请先确认使用控件选择的页数与方向。');
      let next = composeOutline(source, Number(count), orientation);
      const inferred = imageRequirementFromText(source);
      const requirement: ImageRequirement = imageMode === 'count' ? { mode: inferred.mode === 'minimum' && !manualImages ? 'minimum' : 'exact', count: Number(imageNumber) } : { mode: imageMode, count: 0 };
      const imageConflict = manualImages && inferred.mode !== 'auto' && (requirement.mode === 'auto' || (requirement.mode === 'none' ? inferred.count > 0 : inferred.mode === 'none' || requirement.count !== inferred.count));
      if (imageConflict && !confirmed) throw new Error('图片控件与文字要求冲突，请勾选确认最终设置。');
      if (mockOutline || realOutline) {
        const response = realOutline ? await realOutline(source + '\n最终图片要求：' + JSON.stringify(requirement), next.pageCount, orientation) : await mockOutline!();
        if (!Array.isArray(response) || response.length < next.pageCount) throw new Error('返回页面数不足，原稿已保留。');
        next = parseDeck({ ...next, slides: response.slice(0, next.pageCount).map((page, index) => ({ ...page, id: next.slides[index].id, images: (page.imagePrompts ?? page.images ?? []).map((image: { prompt: string; alt?: string }) => ({ id: crypto.randomUUID(), prompt: image.prompt, alt: image.alt ?? page.title, status: 'planned', version: 1 })) })) });
      }
      next = parseDeck(planSlideImages(next, requirement));
      onChange(next);
      setMessage('');
      setReview(true);
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  function update(next: Deck) { onChange(next); setMessage(''); }
  async function buildPresentation() {
    if (generationRunning.current || !generatePage) return;
    generationRunning.current = true;
    setBusy(true);
    setMessage('');
    try {
      const counts = imageCounts(deck);
      if ((deck.imageRequirement?.mode === 'minimum' || deck.imageRequirement?.mode === 'exact') && counts.planned < deck.imageRequirement.count) throw new Error('图片数量不足，请先重新规划配图。');
      const prompts = deck.slides.flatMap(slide => slide.images ?? []).map(image => image.prompt.trim());
      if (prompts.some(prompt => !prompt) || new Set(prompts).size !== prompts.length) throw new Error('配图描述为空或重复，请为每张图片填写不同的相关画面。');
      const pending = deck.slides.flatMap(slide => slide.images ?? []).filter(image => image.status !== 'ready' && !image.jobId).length;
      if (pending && quoteImages) {
        const quote = await quoteImages(pending);
        setPriceNote(`本次配图预计 ${quote.totalCU} CU，按 ${quote.model} 当前价格生成。`);
      }
      const result = await generatePresentation(deck, generatePage, onChange, generateImage);
      if (result.stage === 'complete') onOpen();
      else setMessage('部分页面生成失败或排版溢出。已完成页面已保留，重试只处理未完成页面。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '生成未完成，原稿已保留。'); }
    finally { generationRunning.current = false; setBusy(false); }
  }
  function reviewOriginal() {
    const slides = deck.generation!.outline.map(outline => {
      const current = deck.slides.find(slide => slide.id === outline.id)!;
      return { ...outline, images: outline.images?.map(image => current.images?.find(item => item.id === image.id && item.prompt === image.prompt) ?? image) };
    });
    update({ ...deck, slides, generation: undefined, stage: 'outline', revision: deck.revision + 1 });
  }
  return <div className="app-shell">
    <header className="app-header"><div className="brand"><span className="brand-mark">a</span><strong>Anna Slides</strong></div>
      <span role="status">{status}</span>
      {hasDraft && <button className="button secondary" disabled={!ready || busy} onClick={() => { if (deck.stage === 'outline' || deck.stage === 'generating') setReview(true); else onOpen(); }}>继续当前作品</button>}
    </header>
    <main className="compose-main">
      <label className="field"><span>打开本地草稿备份</span><input disabled={busy} type="file" accept=".json,application/json" onChange={async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
          if (file.size > 2 * 1024 * 1024) throw new Error('备份文件超过 2 MB。');
          const parsed = parseDeck(JSON.parse(await file.text()));
          const restored = restoreImages ? await restoreImages(parsed) : parsed;
          onChange(restored);
          setReview(restored.stage === 'outline' || restored.stage === 'generating');
          if (restored.stage !== 'outline' && restored.stage !== 'generating') onOpen();
        } catch { setMessage('无法读取这份草稿，请选择本应用导出的 JSON 备份。'); }
      }} /></label>
      {!review ? <>
        <h1>你的下一个演示，从一个主题开始。</h1>
        <p>输入主题或粘贴课程、项目资料，审核大纲后生成可编辑的演示稿。</p>
        <label className="field"><span>主题或资料</span><textarea rows={7} maxLength={12000} value={source} onChange={event => input(event.target.value)} placeholder="例如：校园节水项目汇报。也可以粘贴已有资料，保留其中的事实和数字。" /></label>
        <div className="compose-settings">
          <label>总页数（含封面） <input aria-label="总页数" type="number" min={1} max={30} step={1} value={count} onChange={event => { setCount(event.target.value); setManualCount(true); setConfirmed(false); }} /></label>
          <div className="segmented"><button aria-pressed={orientation === 'landscape'} onClick={() => { setOrientation('landscape'); setManualOrientation(true); setConfirmed(false); }}>横版 16:9</button><button aria-pressed={orientation === 'portrait'} onClick={() => { setOrientation('portrait'); setManualOrientation(true); setConfirmed(false); }}>竖版 9:16</button></div>
        </div>
        <div className="compose-settings"><label>配图方式 <select aria-label="配图方式" value={imageMode} onChange={event => { setImageMode(event.target.value as typeof imageMode); setManualImages(true); setConfirmed(false); }}><option value="auto">按内容自动规划</option><option value="none">纯文字</option><option value="count">指定图片数量</option></select></label>{imageMode === 'count' && <label>图片数量 <input aria-label="图片数量" type="number" min={1} max={30} value={imageNumber} onChange={event => { setImageNumber(event.target.value); setManualImages(true); setConfirmed(false); }} /></label>}</div>
        {manualImages && <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> 确认使用当前页数、方向及图片控件设置</label>}
        {conflict && !manualImages && <label className="warning"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> 文字要求与控件冲突。确认采用 {count} 页、{orientation === 'portrait' ? '竖版' : '横版'}。</label>}
        <p className="connection-note">{realOutline ? 'Real 模式 · 每次点击生成大纲会调用 Anna 模型并消耗额度。失败后由你决定是否重试。' : mockOutline ? 'Mock 模式 · Anna SDK 返回固定测试内容，可测试大纲、编辑与导出。' : '本地整理模式 · 按资料分段生成大纲。仅有主题时提供待补充结构，事实与数字由你审核补充。'}</p>
        <button className="button primary" disabled={busy || !ready || !source.trim() || (conflict && !confirmed)} onClick={() => void generate()}>{busy ? '正在生成大纲…' : '生成大纲'}</button>
        <p>最终要求为 {count} 页 · {orientation === 'portrait' ? '竖版 9:16' : '横版 16:9'}</p>
      </> : <>
        <div className="compose-settings"><div><h1>审核逐页大纲</h1><p>共 {deck.pageCount} 页 · {deck.orientation === 'portrait' ? '竖版 9:16' : '横版 16:9'} · 确认后逐页扩写正文与讲解备注</p></div><button disabled={busy} className="button secondary" onClick={() => setReview(false)}>返回需求</button></div>
        {deck.generation && <div role="status"><p>已完成 {deck.generation.completed.length} / {deck.pageCount} 页{busy ? ' · 正在逐页生成…' : ''}</p>{deck.generation.outline.map((page, index) => <p key={page.id}>第 {index + 1} 页 · {deck.generation!.completed.includes(page.id) ? '已完成' : deck.generation!.failed.includes(page.id) ? '失败，可重试' : '等待生成'}</p>)}<button className="button secondary" disabled={busy} onClick={reviewOriginal}>重新审核原大纲</button></div>}
        <p role="status">配图已插入 {imageCounts(deck).ready} / {imageCounts(deck).planned} 张{deck.imageRequirement?.mode === 'minimum' ? `，要求至少 ${deck.imageRequirement.count} 张` : ''}</p>
        {deck.slides.flatMap(slide => slide.images ?? []).filter(image => image.status !== 'failed').map(image => <p key={image.id}>{image.alt} · {{ planned: '等待生成', pending: '图片生成或读取中', ready: '已插入' }[image.status as 'planned' | 'pending' | 'ready']}</p>)}
        {deck.slides.flatMap(slide => slide.images ?? []).filter(image => image.status === 'failed').map(image => <div className="warning" key={image.id}><p>{image.alt}：{image.error}</p><button className="button secondary" disabled={busy} onClick={() => update({ ...deck, revision: deck.revision + 1, slides: deck.slides.map(slide => ({ ...slide, images: slide.images?.map(item => item.id === image.id ? { id: item.id, prompt: item.prompt, alt: item.alt, version: item.version + 1, status: 'planned' } : item) })) })}>重新生成此图（付费）</button></div>)}
        {deck.generation && !busy && <button className="button secondary" onClick={onOpen}>编辑已完成内容</button>}
        <fieldset disabled={busy || Boolean(deck.generation)} className="outline-fields">
        <div className="outline-list">{deck.slides.map((slide, index) => <section className="outline-card" key={slide.id}>
          <div className="compose-settings"><strong>第 {index + 1} 页</strong><div className="reorder-actions"><button className="button subtle" disabled={index === 0} onClick={() => update(moveSlide(deck, slide.id, -1))}>上移</button><button className="button subtle" disabled={index === deck.pageCount - 1} onClick={() => update(moveSlide(deck, slide.id, 1))}>下移</button><button className="button subtle" disabled={deck.pageCount === 1} onClick={() => update(changePages(deck, deck.slides.filter(page => page.id !== slide.id)))}>删除</button></div></div>
          <label className="field"><span>第 {index + 1} 页标题</span><input maxLength={240} value={slide.title} onChange={event => update(editSlide(deck, slide.id, { title: event.target.value, body: slide.body }))} /></label>
          <label className="field"><span>第 {index + 1} 页要点</span><textarea rows={3} value={slide.body.join('\n')} onChange={event => { try { update(editSlide(deck, slide.id, { title: slide.title, body: event.target.value.split('\n') })); } catch { setMessage('每页最多 12 条，每条最多 600 字。'); } }} /></label>
          {slide.images?.map(image => <label className="field" key={image.id}><span>第 {index + 1} 页配图描述</span><textarea rows={2} maxLength={2000} value={image.prompt} onChange={event => update({ ...deck, revision: deck.revision + 1, slides: deck.slides.map(page => page.id === slide.id ? { ...page, images: page.images!.map(item => item.id === image.id ? { id: item.id, prompt: event.target.value, alt: item.alt, version: item.version + 1, status: 'planned' } : item) } : page) })} /></label>)}
        </section>)}</div>
        <button className="button secondary" disabled={deck.pageCount >= 30} onClick={() => update(changePages(deck, [...deck.slides, { id: crypto.randomUUID(), layout: 'content', title: '新页面', body: ['填写本页要点'] }]))}>添加一页</button>
        <button className="button secondary" onClick={() => update(planSlideImages(deck, deck.imageRequirement ?? { mode: 'auto', count: 0 }))}>重新规划配图</button>
        <h2>选择整套风格</h2>
        <div className="style-options">{(['violet', 'ocean', 'forest'] as const).map((theme, index) => <button className="style-card" aria-pressed={(deck.theme ?? 'violet') === theme} key={theme} onClick={() => update(parseDeck({ ...deck, theme, revision: deck.revision + 1 }))}>
          <div className="style-preview"><SlidePreview scene={sceneFor({ ...deck, theme }, deck.slides[0])} label={`${theme} 风格预览`} miniature /></div>{['清晰紫', '海洋蓝', '森林绿'][index]}
        </button>)}</div>
        </fieldset>
        {generatePage ? <button className="button primary" disabled={busy || !ready || deck.slides.some(slide => !slide.title.trim())} onClick={() => void buildPresentation()}>{busy ? `正在生成 ${deck.generation?.completed.length ?? 0}/${deck.pageCount} 页…` : deck.generation ? '重试未完成页面' : `生成 ${deck.pageCount} 页 PPT`}</button> : <><p>Off 模式可预览大纲排版。切换到 Mock 或 Real 后，可逐页生成完整内容。</p><button className="button secondary" disabled={!ready} onClick={() => { update({ ...deck, imageRequirement: { mode: 'none', count: 0 }, slides: deck.slides.map(slide => ({ ...slide, images: [] })), stage: 'complete', revision: deck.revision + 1 }); onOpen(); }}>仅排版大纲</button></>}
      </>}
      {priceNote && <p>{priceNote}</p>}
      {message && <p role="alert" className="warning">{message}</p>}
    </main>
  </div>;
}
