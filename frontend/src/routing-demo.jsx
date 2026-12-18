import { ActionButton } from './ui.jsx';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Foam3D } from './foam-drawing.jsx';
import { placementGroups } from './material-appearance.js';
import { routingPicture } from './routing-preview.js';

export function RoutingDemo({ active, foam, plan, selectedStep }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const cameraControls = useRef(null);
  const expandedCamera = useRef(null);
  const press = useRef(null);
  const dialog = useRef(null);
  const dialogTitle = useId();
  const last = plan.length;
  const stepIndex = frameIndex - 1;
  const step = plan[stepIndex];
  const groups = useMemo(() => placementGroups(foam), [foam]);
  const picture = useMemo(() => routingPicture(foam, plan, stepIndex, groups), [foam, plan, stepIndex, groups]);

  useEffect(() => {
    if (!active || !playing || frameIndex >= last) return;
    const timer = setTimeout(() => {
      setFrameIndex(frameIndex + 1);
      if (frameIndex + 1 === last) setPlaying(false);
    }, 1350);
    return () => clearTimeout(timer);
  }, [active, playing, frameIndex, last]);

  useEffect(() => {
    if (selectedStep == null) return;
    setPlaying(false);
    setFrameIndex(selectedStep + 1);
  }, [selectedStep]);

  function seek(index) {
    setPlaying(false);
    setFrameIndex(index + 1);
  }

  function openView() {
    if (dialog.current.open) return;
    dialog.current.showModal();
    setExpanded(true);
  }

  const previewPointer = {
    onPointerDown(event) {
      press.current = event.isPrimary && event.button === 0
        ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
    },
    onPointerMove(event) {
      const start = press.current;
      if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) {
        press.current = null;
      }
    },
    onPointerUp(event) {
      const start = press.current;
      press.current = null;
      if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 5) openView();
    },
    onPointerCancel() { press.current = null; },
  };

  function viewActions(orbit) {
    return <div className="actions">
      <ActionButton type="button" className="button secondary" disabled={stepIndex < 0} onClick={() => seek(stepIndex - 1)}>上一步</ActionButton>
      <ActionButton type="button" className="button" disabled={!last} onClick={() => {
        if (frameIndex === last) setFrameIndex(0);
        setPlaying(!playing);
      }}>{playing ? '暂停' : frameIndex === last ? '重播' : '播放'}</ActionButton>
      <ActionButton type="button" className="button secondary" disabled={stepIndex >= plan.length - 1} onClick={() => seek(stepIndex + 1)}>下一步</ActionButton>
      <ActionButton type="button" className="button secondary" onClick={() => orbit.current?.rotateLeft(Math.PI / 2)}>旋转视角</ActionButton>
      <ActionButton type="button" className="button secondary" onClick={() => orbit.current?.reset()}>复位视角</ActionButton>
    </div>;
  }

  const stepSelector = <label className="routing-demo-step">演示工序
    <select value={stepIndex} onChange={(event) => seek(Number(event.target.value))}>
      <option value={-1}>1 · 选料</option>
      {plan.map(({ operation, target }, index) => <option value={index} key={index}>
        {index + 2} · {operation} · {target}
      </option>)}
    </select>
  </label>;
  const imageLabel = step ? `原泡工序爆炸图，${step.operation}` : '3D 示意图，待加工原泡';
  const unavailable = '当前浏览器无法使用 WebGL，可在下方查看工序和切割位置。';

  return <section className="routing-demo" aria-label="3D 工序爆炸图">
    <div className="routing-demo-header">
      <h2>3D 工序爆炸图</h2>
      {viewActions(cameraControls)}
    </div>
    {stepSelector}
    <div className="routing-viewport">
      <Foam3D {...picture} orbit={cameraControls} pointer={previewPointer} label={imageLabel} fallback={unavailable} />
      <button type="button" className="button secondary routing-enlarge" aria-haspopup="dialog" onClick={openView}>放大查看</button>
    </div>
    <dialog className="foam-dialog routing-view-dialog" ref={dialog} aria-labelledby={dialogTitle} onClose={() => setExpanded(false)}>
      <div className="foam-toolbar">
        <h3 id={dialogTitle}>3D 工序爆炸图</h3>
        <button type="button" onClick={() => dialog.current.close()}>关闭</button>
      </div>
      {expanded && <>
        {viewActions(expandedCamera)}
        {stepSelector}
        <Foam3D {...picture} orbit={expandedCamera} label={imageLabel} fallback={unavailable} />
      </>}
    </dialog>
  </section>;
}
