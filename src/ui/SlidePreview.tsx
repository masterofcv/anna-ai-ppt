import { useEffect, useRef, useState } from 'react';
import type { Scene } from '../layout/scene.ts';

export function SlidePreview({ scene, label, miniature = false }: { scene: Scene; label: string; miniature?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const update = () => {
      const { width, height } = element.getBoundingClientRect();
      setScale(Math.max(0, Math.min(width / scene.width, height / scene.height)));
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [scene.width, scene.height]);
  return <div className={miniature ? 'preview-host miniature' : 'preview-host'} ref={host} role="img" aria-label={label}>
    <div className="slide-footprint" style={{ width: scene.width * scale, height: scene.height * scale }}>
      <div className="slide" style={{ width: scene.width, height: scene.height, background: `#${scene.background}`, transform: `scale(${scale})` }}>
        {scene.items.map((item, index) => {
          const box = { left: item.x, top: item.y, width: item.w, height: item.h };
          if (item.kind === 'shape') return <div key={index} className="slide-object" style={{ ...box, background: `#${item.color}` }} />;
          if (item.kind === 'image') return <img key={index} className="slide-object" src={item.data} alt="" style={box} />;
          return <div key={index} className="slide-object slide-text" style={{ ...box, fontFamily: `"${item.fontFace}", sans-serif`, fontSize: item.fontSize, fontWeight: item.bold ? 700 : 400, color: `#${item.color}` }}>{item.text}</div>;
        })}
      </div>
    </div>
  </div>;
}
