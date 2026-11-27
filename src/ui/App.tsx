import { useEffect, useRef, useState } from 'react';
import { EXAMPLE_IMAGE } from '../assets/example-image.ts';
import { createExample, editSlide, moveSlide, setOrientation, parseDeck } from '../model/deck.ts';
import type { Deck, Orientation } from '../model/deck.ts';
import { layoutIssues, sceneFor } from '../layout/scene.ts';
import { connectStore } from '../platform/storage.ts';
import type { DraftStore, SaveState } from '../platform/storage.ts';
import { SlidePreview } from './SlidePreview.tsx';
import { Composer } from './Composer.tsx';
import { Welcome } from './Welcome.tsx';
import { imageCounts } from '../model/images.ts';

const saveLabels: Record<SaveState, string> = {
  session: '仅本次会话', loading: '正在读取草稿', pending: '有未保存修改',
  saving: '正在保存', saved: 'Anna 存储已确认', error: '保存已暂停',
};

export function App() {
  const [deck, setDeck] = useState<Deck>(createExample);
  const [screen, setScreen] = useState<'welcome' | 'editor'>('welcome');
  const [entryOrientation, setEntryOrientation] = useState<Orientation>('landscape');
  const [hasDraft, setHasDraft] = useState(false);
  const [selected, setSelected] = useState('page-introduction');
  const [store, setStore] = useState<DraftStore | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('loading');
  const [notice, setNotice] = useState('');
  const [undoDeck, setUndoDeck] = useState<Deck | null>(null);
  const [exporting, setExporting] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [editorOpen, setEditorOpen] = useState(true);
  const latestRevision = useRef(deck.revision);
  const lastSavedRevision = useRef<number | null>(null);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const readFailed = useRef(false);
  const savePaused = useRef(false);
  latestRevision.current = deck.revision;

  useEffect(() => {
    let active = true;
    void connectStore().then(async connection => {
      if (!active) return;
      try {
        const restored = await connection.load();
        if (!active) return;
        if (restored) {
          setDeck(restored);
          setEntryOrientation(restored.orientation);
          setHasDraft(true);
          setSelected(restored.slides[0].id);
          lastSavedRevision.current = restored.revision;
          setNotice('已恢复当前作品。');
        }
        setSaveState(connection.connected ? restored ? 'saved' : 'pending' : 'session');
      } catch {
        if (!active) return;
        readFailed.current = true;
        setSaveState('error');
        setNotice('未能读取原草稿，自动保存已暂停，避免覆盖已有内容。请检查后刷新。');
      }
      if (active) setStore(connection);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if ((screen !== 'editor' && deck.id === 'two-page-validation') || !store?.connected || readFailed.current || savePaused.current || lastSavedRevision.current === deck.revision) return;
    setSaveState('pending');
    const timer = window.setTimeout(() => {
      setSaveState('saving');
      writes.current = writes.current.then(async () => {
        await store.save(deck);
        lastSavedRevision.current = deck.revision;
        if (latestRevision.current === deck.revision) setSaveState('saved');
      }).catch(() => {
        savePaused.current = true;
        setSaveState('error');
        setNotice('保存没有得到确认，内容仍保留在页面中。请先导出，再检查连接；不要直接刷新。');
      });
    }, 550);
    return () => clearTimeout(timer);
  }, [deck, store, screen]);

  const active = deck.slides.find(page => page.id === selected) ?? deck.slides[0];
  const pageIndex = deck.slides.findIndex(page => page.id === active.id);
  const scene = sceneFor(deck, active, deck.id === 'two-page-validation' ? EXAMPLE_IMAGE : store?.assets);
  const pictures = imageCounts(deck, new Set(Object.keys(store?.assets ?? {})));
  const missingPictures = pictures.ready !== pictures.planned || ((deck.imageRequirement?.mode === 'minimum' || deck.imageRequirement?.mode === 'exact') && pictures.ready < deck.imageRequirement.count);
  const issues = layoutIssues(deck);
  const activeIssues = issues.filter(issue => issue.pageId === active.id);

  function update(title: string, body: string[]) {
    try {
      const next = editSlide(deck, active.id, { title, body });
      setUndoDeck(deck);
      setDeck(next);
      if (!readFailed.current && !savePaused.current) setNotice('');
    } catch {
      setNotice('本次修改未应用：正文最多 12 行，每行最多 600 字；当前内容已保留。');
    }
  }

  async function exportFile() {
    if (exporting) return;
    setExporting(true);
    setNotice('正在生成可编辑的文字和独立图片对象…');
    try {
      const { createPptx, downloadBlob } = await import('../export/pptx.ts');
      const blob = await createPptx(deck, deck.id === 'two-page-validation' ? EXAMPLE_IMAGE : store?.assets);
      downloadBlob(blob, `${deck.id === 'two-page-validation' ? '两页演示' : '演示稿'}-${deck.orientation === 'portrait' ? '竖版' : '横版'}.pptx`);
      setNotice('已发起下载。请确认浏览器确实保存了文件，再用 PowerPoint 或 WPS 检查可编辑性。');
    } catch {
      setNotice('导出未完成。请检查文字溢出提示；若没有溢出，请检查浏览器与依赖是否正常。');
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    if (!playing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPlaying(false);
      if (event.key === 'ArrowRight') setSelected(deck.slides[Math.min(pageIndex + 1, deck.pageCount - 1)].id);
      if (event.key === 'ArrowLeft') setSelected(deck.slides[Math.max(pageIndex - 1, 0)].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playing, deck.slides, pageIndex]);

  if (screen === 'welcome' && !new URLSearchParams(window.location.search).has('validation')) return <Composer
    deck={deck} ready={store !== null} hasDraft={hasDraft} status={saveLabels[saveState]} mockOutline={store?.mockOutline} realOutline={store?.realOutline} generatePage={store?.generatePage} generateImage={store?.generateImage} quoteImages={store?.quoteImages} restoreImages={store?.restoreImages}
    onChange={next => { setDeck(previous => ({ ...next, revision: previous.revision + 1 })); setHasDraft(true); }}
    onOpen={() => { setSelected(deck.slides[0].id); setScreen('editor'); }}
  />;

  if (screen === 'welcome') return <Welcome
    deck={deck} orientation={entryOrientation} ready={store !== null} connected={store?.connected ?? false}
    hasDraft={hasDraft} description={store?.description ?? '准备就绪后，即可开始固定两页测试。'} notice={notice}
    onOrientation={setEntryOrientation}
    onBegin={() => {
      setDeck(previous => setOrientation(previous, entryOrientation));
      setHasDraft(true);
      setScreen('editor');
    }}
  />;

  return <div className="app-shell">
    <header className="app-header">
      <div className="brand"><span className="brand-mark">a</span><div><strong>Anna Slides</strong><span className="brand-caption">把想法，变成清晰的表达</span></div></div>
      <div className="header-actions">
        <button className="button subtle" onClick={async () => {
          const { downloadBlob } = await import('../export/pptx.ts');
          downloadBlob(new Blob([JSON.stringify(deck)], { type: 'application/json' }), 'anna-slides-draft.json');
        }}>备份草稿</button>
        <button className="button subtle" disabled={saveState === 'pending' || saveState === 'saving'} onClick={() => {
          setEntryOrientation(deck.orientation);
          setScreen('welcome');
        }}>创建首页</button>
        <button className="button subtle" onClick={() => setPlaying(true)}>▷ 播放</button>
        <button className="button primary" disabled={exporting || issues.length > 0 || !store || missingPictures} onClick={() => void exportFile()}>{exporting ? '正在准备…' : '↓ 下载 PPTX'}</button>
      </div>
    </header>

    <div className="validation-banner"><span className="pill">{store?.realOutline ? 'Real 模式' : store?.mockOutline ? 'Mock 模式' : '本地整理模式'}</span><span>审核文字后导出 PPTX</span><div className="header-center"><span className={`save-dot ${saveState}`} /><span role="status">{saveLabels[saveState]}</span></div></div>

    <div className={`workspace ${editorOpen ? '' : 'editor-collapsed'}`}>
      <aside className="page-rail" aria-label="页面列表">
        <div className="rail-heading"><strong>页面</strong><span>共 {deck.pageCount} 页</span></div>
        <div className="thumbnail-list">{deck.slides.map((slide, index) => <button key={slide.id} className={`thumbnail-button ${slide.id === active.id ? 'selected' : ''}`} onClick={() => setSelected(slide.id)} aria-current={slide.id === active.id ? 'page' : undefined}>
          <span className="thumbnail-frame"><SlidePreview scene={sceneFor(deck, slide, deck.id === 'two-page-validation' ? EXAMPLE_IMAGE : store?.assets)} label={`第 ${index + 1} 页：${slide.title}`} miniature /></span>
          <span className="thumbnail-label"><span>{String(index + 1).padStart(2, '0')}</span><span>{slide.layout === 'cover' ? '引入问题' : '表达观点'}</span></span>
        </button>)}</div>
        <div className="rail-note">封面也计入页数。<br />插图仅作示意，不代表真实数据。</div>
      </aside>

      <main className="canvas-area">
        <div className="canvas-toolbar"><div><span className="eyebrow">让表达更清晰</span><h1>{deck.id === 'two-page-validation' ? '我的第一份演示稿' : deck.title}</h1></div>
          <div className="segmented" aria-label="页面方向">
            <button disabled={!store} aria-pressed={deck.orientation === 'landscape'} onClick={() => setDeck(value => setOrientation(value, 'landscape'))}>横版 16:9</button>
            <button disabled={!store} aria-pressed={deck.orientation === 'portrait'} onClick={() => setDeck(value => setOrientation(value, 'portrait'))}>竖版 9:16</button>
          </div>
        </div>
        <div className="canvas-stage"><SlidePreview scene={scene} label={`当前第 ${pageIndex + 1} 页`} /></div>
        <div className="canvas-bottom"><span>第 {pageIndex + 1} 页 / 共 {deck.pageCount} 页</span><button className="text-button" onClick={() => setEditorOpen(value => !value)}>{editorOpen ? '收起编辑面板 →' : '← 编辑当前页'}</button></div>
        <div className="messages" aria-live="polite">
          {activeIssues.map(issue => <p className="warning" key={issue.message}>{issue.message}</p>)}
          {notice && <p>{notice}</p>}
          {pictures.planned > 0 && <p className={missingPictures ? 'warning' : ''}>实际插入 {pictures.ready} / {pictures.planned} 张配图{missingPictures ? '，请先回到创建首页继续配图。' : ''}</p>}
          <p className="connection-note">{store?.description ?? '正在连接并检查草稿，请稍候…'}</p>
        </div>
      </main>

      {editorOpen && <aside className="editor-panel" aria-label="编辑当前页">
        <div className="editor-heading"><span className="eyebrow">CURRENT PAGE</span><h2>编辑第 {pageIndex + 1} 页</h2><p>修改这里的文字，预览与 PPTX 会一起更新。</p></div>
        <label className="field"><span>页面标题 <small>{active.title.length}/240</small></span><textarea rows={4} maxLength={240} value={active.title} disabled={!store} onChange={event => update(event.target.value, active.body)} /></label>
        <label className="field"><span>正文要点 <small>一行一条 · 最多 12 行</small></span><textarea rows={9} maxLength={2000} value={active.body.join('\n')} disabled={!store} onChange={event => update(active.title, event.target.value.split('\n'))} /></label>
        <button className="button secondary" disabled={!undoDeck} onClick={() => { if (undoDeck) setDeck({ ...undoDeck, revision: deck.revision + 1 }); setUndoDeck(null); }}>撤销最近修改</button>
        <label className="field"><span>讲解备注</span><textarea rows={6} maxLength={4000} value={active.notes ?? ''} onChange={event => { setUndoDeck(deck); setDeck(parseDeck({ ...deck, revision: deck.revision + 1, slides: deck.slides.map(page => page.id === active.id ? { ...page, notes: event.target.value } : page) })); }} /></label>
        <label className="field"><span>单页版式</span><select value={active.layout} onChange={event => { setUndoDeck(deck); setDeck(parseDeck({ ...deck, revision: deck.revision + 1, slides: deck.slides.map(page => page.id === active.id ? { ...page, layout: event.target.value } : page) })); }}><option value="cover">封面</option><option value="content">要点</option></select></label>
        <label className="field"><span>整套风格</span><select value={deck.theme ?? 'violet'} onChange={event => { setUndoDeck(deck); setDeck(parseDeck({ ...deck, revision: deck.revision + 1, theme: event.target.value })); }}><option value="violet">清晰紫</option><option value="ocean">海洋蓝</option><option value="forest">森林绿</option></select></label>
        <div className="editor-rule" />
        <span className="field-caption">页面顺序</span>
        <div className="reorder-actions"><button className="button secondary" disabled={pageIndex === 0 || !store} onClick={() => setDeck(value => moveSlide(value, active.id, -1))}>↑ 前移</button><button className="button secondary" disabled={pageIndex === deck.pageCount - 1 || !store} onClick={() => setDeck(value => moveSlide(value, active.id, 1))}>↓ 后移</button></div>
        <div className="editor-tip"><strong>文字保持可编辑</strong><p>导出为真正的文本框和独立图片，不是整页截图。字体效果还需要在办公软件中确认。</p></div>
      </aside>}
    </div>

    {playing && <div className="presentation" role="dialog" aria-modal="true" aria-label="播放预览"><div className="presentation-top"><span>第 {pageIndex + 1} 页 / {deck.pageCount}</span><button className="button secondary" onClick={() => setPlaying(false)}>退出播放 · Esc</button></div><div className="presentation-stage"><SlidePreview scene={scene} label={`播放第 ${pageIndex + 1} 页`} /></div><div className="presentation-controls"><button className="button secondary" disabled={pageIndex === 0} onClick={() => setSelected(deck.slides[pageIndex - 1].id)}>← 上一页</button><button className="button secondary" disabled={pageIndex === deck.pageCount - 1} onClick={() => setSelected(deck.slides[pageIndex + 1].id)}>下一页 →</button></div></div>}
  </div>;
}
