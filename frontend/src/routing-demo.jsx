import { useEffect, useMemo, useRef, useState } from 'react';
import { Foam3D } from './foam-drawing.jsx';
import { explosionPicture, explosionPieces, routingFrames, routingPicture } from './routing-preview.js';

export function RoutingDemo({ active, foam, plan }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exploded, setExploded] = useState(false);
  const [progress, setProgress] = useState(0);
  const cameraControls = useRef(null);
  const frames = useMemo(() => routingFrames(plan), [plan]);
  const last = frames.length - 1;
  const frame = frames[frameIndex];
  const step = plan[frame.stepIndex];
  const pieces = useMemo(() => exploded ? explosionPieces(foam) : [], [exploded, foam]);
  const picture = useMemo(() => exploded
    ? explosionPicture([foam.length_mm, foam.width_mm, foam.height_mm], pieces, progress)
    : routingPicture(foam, plan, frame), [exploded, foam, pieces, plan, frame, progress]);
  const preview = step?.previews?.[frame.previewIndex];
  const cuts = preview?.cuts;

  useEffect(() => {
    if (!active || !playing || exploded || frameIndex >= last) return;
    const timer = setTimeout(() => {
      setFrameIndex(frameIndex + 1);
      if (frameIndex + 1 === last) setPlaying(false);
    }, cuts ? 650 : 1050);
    return () => clearTimeout(timer);
  }, [active, playing, exploded, frameIndex, last, cuts]);

  useEffect(() => {
    if (!active || !playing || !exploded) return;
    const timer = setInterval(() => {
      setProgress((value) => Math.min(1, value + 0.025));
    }, 35);
    return () => clearInterval(timer);
  }, [active, playing, exploded]);

  useEffect(() => {
    if (exploded && progress >= 1) setPlaying(false);
  }, [exploded, progress]);

  function seek(index) {
    setPlaying(false);
    setFrameIndex(index);
  }

  return <section className="routing-demo" aria-label="3D 加工示意图">
    <div className="routing-demo-header">
      <h2>3D 加工示意图</h2>
      <div className="actions">
        {!exploded && <button type="button" className="button secondary" disabled={frameIndex === 0} onClick={() => seek(frameIndex - 1)}>上一个动作</button>}
        <button type="button" className="button" disabled={!exploded && !last} onClick={() => {
          if (exploded && progress >= 1) setProgress(0);
          if (!exploded && frameIndex === last) setFrameIndex(0);
          setPlaying(!playing);
        }}>{playing ? '暂停' : (exploded ? progress >= 1 : frameIndex === last) ? '重播' : '播放'}</button>
        {!exploded && <button type="button" className="button secondary" disabled={frameIndex === last} onClick={() => seek(frameIndex + 1)}>下一个动作</button>}
        <button type="button" className="button secondary" onClick={() => cameraControls.current?.rotateLeft(Math.PI / 2)}>旋转视角</button>
        <button type="button" className="button secondary" onClick={() => cameraControls.current?.reset()}>复位视角</button>
      </div>
    </div>
    <label className="routing-demo-step">演示工序
      <select value={exploded ? 'exploded' : frame.stepIndex} onChange={(event) => {
        const value = event.target.value;
        if (value === 'exploded') {
          setPlaying(false);
          setProgress(0);
          setExploded(true);
          return;
        }
        setExploded(false);
        const index = Number(value);
        seek(frames.findIndex(({ stepIndex }) => stepIndex === index));
      }}>
        <option value={-1}>1 · 选料</option>
        {plan.map(({ operation, target }, index) => <option value={index} key={index}>
          {index + 2} · {operation} · {target}
        </option>)}
        <option value="exploded">爆炸图 · 原泡 → 零件</option>
      </select>
    </label>
    {exploded && <label className="routing-demo-step">
      展开程度 · {Math.round(progress * 100)}% · {pieces.length} 件
      <input type="range" aria-label="展开程度" min="0" max="100" value={Math.round(progress * 100)}
        onChange={(event) => { setPlaying(false); setProgress(Number(event.target.value) / 100); }} />
    </label>}
    <Foam3D {...picture} orbit={cameraControls}
      label={exploded ? '原泡零件爆炸图' : step ? `3D 示意图，${step.operation}，${preview?.target ?? step.target}` : '3D 示意图，待加工原泡'}
      fallback="当前浏览器无法使用 WebGL，可在下方查看工序和切割位置。" />
  </section>;
}
