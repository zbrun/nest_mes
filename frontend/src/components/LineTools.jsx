import { useRef } from 'react';
import {
  IconArrowRight, IconDragArrow, IconLayout, IconLeft, IconMinus, IconPlus, IconRight, IconUndo, IconUser,
} from '@arco-design/web-react/icon';
import { catalogModels, MachineImage, ModelCaption } from './MachineLedger.jsx';

export function ModelShelf({ models, onAdd, onDrag }) {
  const strip = useRef(null);
  function slide(direction) {
    const list = strip.current;
    list.scrollBy({ left: direction * Math.max(160, list.clientWidth - 160), behavior: 'smooth' });
  }
  const entries = catalogModels(models);
  return <div className="machine-shelf" role="group" aria-label="产线设备">
    <div className="shelf-label">
      <strong>产线设备</strong>
      <span>共 {entries.length} 种</span>
    </div>
    <button type="button" className="shelf-scroll" aria-label="向左浏览机型" onClick={() => slide(-1)}><IconLeft /></button>
    <div className="shelf-strip" ref={strip}>
      {!entries.length && <span>暂无产线设备</span>}
      {entries.map(spec =>
        <button key={spec.model} type="button" className="shelf-device" draggable
          title={(spec.kind === 'manual' ? spec.name : spec.model + ' · ' + spec.name) + ' · 拖至画板或点击添加'} onClick={() => onAdd(spec)}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'copy';
            event.dataTransfer.setData('application/x-mes-model', spec.model);
            onDrag(spec.model);
          }}
          onDragEnd={() => onDrag(null)}>
          <MachineImage spec={spec} />
          <ModelCaption spec={spec} />
        </button>)}
    </div>
    <button type="button" className="shelf-scroll" aria-label="向右浏览机型" onClick={() => slide(1)}><IconRight /></button>
  </div>;
}

function DirectionIcon({ both = false }) {
  return <svg width="1.3em" height="1em" viewBox="0 0 26 20" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 10H24M18 4L24 10L18 16" />
    {both && <path d="M8 4L2 10L8 16" />}
  </svg>;
}

export function CanvasTools({ count, mode, setMode, sequence, layout, zoom, addManual, undo, canUndo }) {
  return <div className="canvas-tools" role="group" aria-label="拓扑工具">
    <button type="button" title="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={undo}><IconUndo />撤销</button>
    <button type="button" aria-pressed={!mode} onClick={() => setMode(null)}><IconDragArrow />移动</button>
    <button type="button" title="单向连线" disabled={!count} aria-pressed={mode === 'from' || mode === 'to'}
      onClick={() => setMode(mode === 'from' || mode === 'to' ? null : 'from')}><DirectionIcon />单向</button>
    <button type="button" title="双向连线" disabled={!count} aria-pressed={mode === 'both'}
      onClick={() => setMode(mode === 'both' ? null : 'both')}><DirectionIcon both />双向</button>
    {sequence && <button type="button" title="按工位顺序连线" disabled={count < 2}
      onClick={sequence}><IconArrowRight />顺连</button>}
    {addManual && <button type="button" title="添加人工工位" onClick={addManual}><IconUser />人工</button>}
    <button type="button" title="自动布局" disabled={!count} onClick={layout}><IconLayout />布局</button>
    <div className="canvas-zoom">{zoom}</div>
  </div>;
}

export function ZoomTools({ scale, setZoom }) {
  return <>
    <button type="button" title="放大" aria-label="放大" onClick={() => setZoom(Math.min(2, scale + 0.1))}><IconPlus /></button>
    <button type="button" title="适应宽度" onClick={() => setZoom(0)}>{Math.round(scale * 100)}%</button>
    <button type="button" title="缩小" aria-label="缩小" onClick={() => setZoom(Math.max(0.25, scale - 0.1))}><IconMinus /></button>
  </>;
}

export function AlignmentGuides({ guides, scale }) {
  return guides?.map(({ x, y, width, height }) => (
    <div key={width ? 'row' : 'column'} aria-hidden="true" className="station-guide"
      style={{ left: x * scale, top: y * scale, width: width ? width * scale : 1,
        height: height ? height * scale : 1 }} />
  ));
}
