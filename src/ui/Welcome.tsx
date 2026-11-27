import type { Deck, Orientation } from '../model/deck.ts';
import { sceneFor } from '../layout/scene.ts';
import { EXAMPLE_IMAGE } from '../assets/example-image.ts';
import { SlidePreview } from './SlidePreview.tsx';

interface Props {
  deck: Deck;
  orientation: Orientation;
  ready: boolean;
  connected: boolean;
  hasDraft: boolean;
  description: string;
  notice: string;
  onOrientation(value: Orientation): void;
  onBegin(): void;
}

export function Welcome({ deck, orientation, ready, connected, hasDraft, description, notice, onOrientation, onBegin }: Props) {
  const preview = { ...deck, orientation };
  return <div className="welcome-screen app-shell">
    <header className="app-header">
      <div className="brand"><span className="brand-mark">a</span><div><strong>Anna Slides</strong><span className="brand-caption">把想法，变成清晰的表达</span></div></div>
      <span className="pill">固定两页 · 接入验证版</span>
    </header>
    <main className="welcome-main">
      <section className="welcome-copy">
        <span className="eyebrow">PREVIEW · EDIT · EXPORT</span>
        <h1>从两页开始，<br />把演示稿真正做出来。</h1>
        <p className="welcome-intro">先体验页面预览、修改文字与可编辑 PPTX 导出。本轮使用固定示例，不调用 AI，也不消耗 Anna 额度。</p>
        <fieldset className="welcome-direction">
          <legend>先选择页面方向</legend>
          <div className="segmented">
            <button disabled={!ready} aria-pressed={orientation === 'landscape'} onClick={() => onOrientation('landscape')}>横版 16:9</button>
            <button disabled={!ready} aria-pressed={orientation === 'portrait'} onClick={() => onOrientation('portrait')}>竖版 9:16</button>
          </div>
        </fieldset>
        <button className="button primary welcome-start" disabled={!ready} onClick={onBegin}>
          {!ready ? '正在准备测试环境…' : hasDraft ? '继续编辑两页稿 →' : '开始两页 PPT 测试 →'}
        </button>
        <p className="welcome-mode" role="status">{!ready ? '正在检查 Anna 连接…' : connected ? 'Anna 接入模式' : '独立界面预览 · 仅本次会话'}</p>
        {notice && <p className="welcome-notice">{notice}</p>}
        <p className="welcome-connection">{description}</p>
        <div className="welcome-scope"><strong>主题生成入口尚未开放</strong><p>“输入主题 → 生成大纲 → 选择风格”属于下一开发阶段。当前按钮只打开两页测试稿，不会生成 AI 内容。</p></div>
      </section>
      <section className="welcome-example" aria-label="两页稿预览">
        <div className="welcome-example-head"><span>{hasDraft ? '当前两页稿' : '两页固定示例'}</span><span>{orientation === 'landscape' ? '16:9' : '9:16'}</span></div>
        <div className="welcome-preview"><SlidePreview scene={sceneFor(preview, deck.slides[0], EXAMPLE_IMAGE)} label="开始前的页面预览" /></div>
        <div className="welcome-steps"><span><b>01</b> 预览横竖版</span><span><b>02</b> 修改当前页</span><span><b>03</b> 下载 PPTX</span></div>
        <p>{hasDraft ? '继续进入会保留当前文字；切换方向只改变排版。' : '进入后可修改标题、正文和顺序，再下载演示稿。'}</p>
      </section>
    </main>
  </div>;
}
