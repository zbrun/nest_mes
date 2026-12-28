import { useLayoutEffect, useRef } from 'react';
import { useViewState } from '../view-state.js';
import { positionFrame, wheelScale, zoomFrame } from './line-editor.js';

const origin = { left: 0, top: 0, width: 0, height: 0 };

export function useCanvasZoom(viewport, editing, scale, setZoom, drag, draggingModel) {
  const [frame, setFrame] = useViewState('canvasFrame', origin);
  const pan = useRef(null);
  const applied = useRef(frame);
  function startPan(event) {
    if (event.button !== 0 || pan.current || drag.current || draggingModel.current) return;
    if (event.target.closest('button, [role="button"]')) return;
    const el = event.currentTarget;
    if (event.clientX >= el.getBoundingClientRect().left + el.clientWidth ||
        event.clientY >= el.getBoundingClientRect().top + el.clientHeight) return;
    event.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture(event.pointerId);
    el.dataset.panning = 'true';
    pan.current = {
      id: event.pointerId,
      x: el.scrollLeft - frame.left + event.clientX,
      y: el.scrollTop - frame.top + event.clientY,
    };
  }

  function movePan(event) {
    const start = pan.current;
    if (start?.id !== event.pointerId) return;
    setFrame(positionFrame(event.currentTarget, start.x - event.clientX, start.y - event.clientY));
  }

  function endPan(event) {
    if (pan.current?.id !== event.pointerId) return;
    pan.current = null;
    delete event.currentTarget.dataset.panning;
  }

  function zoomTo(next, x, y) {
    const el = viewport.current;
    if (!next) {
      setFrame(origin);
      el?.scrollTo(0, 0);
    } else if (el && next !== scale) {
      setFrame(zoomFrame(el, frame, next / scale, x ?? el.clientWidth / 2, y ?? el.clientHeight / 2));
    }
    setZoom(next);
  }

  useLayoutEffect(() => {
    if (frame !== origin && frame !== applied.current) viewport.current?.scrollTo(frame.scrollLeft, frame.scrollTop);
    applied.current = frame;
  }, [frame, viewport]);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!editing || !el) return;
    function wheel(event) {
      if (!event.deltaY || event.shiftKey) return;
      event.preventDefault();
      if (pan.current || drag.current || draggingModel.current) return;
      const rect = el.getBoundingClientRect();
      zoomTo(wheelScale(scale, event.deltaY, event.deltaMode),
        event.clientX - rect.left - el.clientLeft, event.clientY - rect.top - el.clientTop);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [editing, scale, frame, viewport, drag, draggingModel, setZoom]);

  return [frame, zoomTo, {
    onPointerDown: startPan, onPointerMove: movePan, onPointerUp: endPan,
    onPointerCancel: endPan, onLostPointerCapture: endPan,
  }];
}
