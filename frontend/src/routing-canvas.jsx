import { ActionButton } from './ui.jsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const padding = 36;
const maxScale = 3;
const initialView = { x: padding, y: padding, scale: 1 };

export function RoutingCanvas({ graph, expanded, children, label = "流程图画布", fitOnResize = false }) {
  const viewport = useRef(null);
  const content = useRef(null);
  const gesture = useRef(null);
  const suppressClick = useRef(false);
  const minimum = useRef(0.05);
  const [view, setView] = useState(initialView);
  const [dragging, setDragging] = useState(false);

  const fit = useCallback(() => {
    const { clientWidth, clientHeight } = viewport.current;
    const { offsetWidth, offsetHeight } = content.current;
    if (!clientWidth || !clientHeight || !offsetWidth || !offsetHeight) return false;
    const scale = Math.min(1, Math.max(1, clientWidth - padding * 2) / offsetWidth,
      Math.max(1, clientHeight - padding * 2) / offsetHeight);
    minimum.current = Math.min(0.05, scale);
    setView({ x: (clientWidth - offsetWidth * scale) / 2, y: (clientHeight - offsetHeight * scale) / 2, scale });
    return true;
  }, []);

  useLayoutEffect(() => {
    if (fit() && !fitOnResize) return;
    const observer = new ResizeObserver(() => {
      if (fit() && !fitOnResize) observer.disconnect();
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [graph, expanded, fit, fitOnResize]);

  const zoom = useCallback((factor, point) => {
    setView((current) => {
      const scale = Math.min(maxScale, Math.max(minimum.current, current.scale * factor));
      const ratio = scale / current.scale;
      return { x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio, scale };
    });
  }, []);

  function centerZoom(factor) {
    const { clientWidth, clientHeight } = viewport.current;
    zoom(factor, { x: clientWidth / 2, y: clientHeight / 2 });
  }

  useEffect(() => {
    const element = viewport.current;
    function onWheel(event) {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
      zoom(Math.exp(-delta * 0.002), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    }
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [zoom]);

  function endDrag(event) {
    if (gesture.current?.id !== event.pointerId) return;
    gesture.current = null;
    setDragging(false);
  }

  function move(event) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (!start.moved) {
      if (Math.hypot(x, y) < 5) return;
      start.moved = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    setView((current) => ({ ...current, x: start.panX + x, y: start.panY + y }));
  }

  function navigate(event) {
    if (event.target !== event.currentTarget) return;
    const offsets = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] };
    const position = offsets[event.key];
    if (position) {
      setView((current) => ({ ...current, x: current.x + position[0], y: current.y + position[1] }));
    } else if (event.key === '+' || event.key === '=') centerZoom(1.25);
    else if (event.key === '-') centerZoom(0.8);
    else if (event.key === 'Home') fit();
    else return;
    event.preventDefault();
  }

  function revealFocusedNode(event) {
    if (!event.target.matches('button:focus-visible')) return;
    const area = viewport.current.getBoundingClientRect();
    const node = event.target.getBoundingClientRect();
    const dx = node.left < area.left ? area.left - node.left + padding
      : node.right > area.right ? area.right - node.right - padding : 0;
    const dy = node.top < area.top ? area.top - node.top + padding
      : node.bottom > area.bottom ? area.bottom - node.bottom - padding : 0;
    if (dx || dy) setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
  }

  return <>
    <div className="routing-canvas-controls" role="group" aria-label="画布控制">
      <ActionButton className="button secondary" type="button" aria-label="缩小" onClick={() => centerZoom(0.8)}>−</ActionButton>
      <span aria-label="当前缩放比例">{Math.round(view.scale * 100)}%</span>
      <ActionButton className="button secondary" type="button" aria-label="放大" onClick={() => centerZoom(1.25)}>+</ActionButton>
      <ActionButton className="button secondary" type="button" onClick={fit}>适应窗口</ActionButton>
    </div>
    <div className="routing-flow-track" ref={viewport} tabIndex={0} role="region" aria-label={label}
      data-dragging={dragging} data-overview={view.scale < 0.55}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressClick.current = false;
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: view.x, panY: view.y };
      }}
      onPointerMove={move} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      onPointerLeave={(event) => { if (!gesture.current?.moved) endDrag(event); }}
      onClickCapture={(event) => {
        if (suppressClick.current && event.detail !== 0) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }
      }}
      onKeyDown={navigate} onFocus={revealFocusedNode}>
      <div className="routing-canvas-content" ref={content}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
        {children}
      </div>
    </div>
  </>;
}
