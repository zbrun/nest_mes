import { useEffect, useMemo, useRef, useState } from 'react';
import { Foam3D } from './foam-drawing.jsx';
import { routingFrames, routingPicture } from './routing-preview.js';

export function RoutingDemo({ active, foam, plan }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const cameraControls = useRef(null);
  const frames = useMemo(() => routingFrames(plan), [plan]);
  const last = frames.length - 1;
  const frame = frames[frameIndex];
  const step = plan[frame.stepIndex];
  const picture = useMemo(() => routingPicture(foam, plan, frame), [foam, plan, frame]);
  const preview = step?.previews?.[frame.previewIndex];
  const cuts = preview?.cuts;

  useEffect(() => {
    if (!active || !playing || frameIndex >= last) return;
    const timer = setTimeout(() => {
      setFrameIndex(frameIndex + 1);
      if (frameIndex + 1 === last) setPlaying(false);
    }, cuts ? 650 : 1050);
    return () => clearTimeout(timer);
  }, [active, playing, frameIndex, last, cuts]);

  function seek(index) {
    setPlaying(false);
    setFrameIndex(index);
  }

  return <section className="routing-demo" aria-label="3D 加工示意图">
    <div className="routing-demo-header">
      <h2>3D 加工示意图</h2>
      <div className="actions">
        <button type="button" className="button secondary" disabled={frameIndex === 0} onClick={() => seek(frameIndex - 1)}>上一个动作</button>
        <button type="button" className="button" disabled={!last} onClick={() => {
          if (frameIndex === last) setFrameIndex(0);
          setPlaying(!playing);
        }}>{playing ? '暂停' : frameIndex === last ? '重播' : '播放'}</button>
        <button type="button" className="button secondary" disabled={frameIndex === last} onClick={() => seek(frameIndex + 1)}>下一个动作</button>
        <button type="button" className="button secondary" onClick={() => cameraControls.current?.rotateLeft(Math.PI / 2)}>旋转视角</button>
        <button type="button" className="button secondary" onClick={() => cameraControls.current?.reset()}>复位视角</button>
      </div>
    </div>
    <label className="routing-demo-step">演示工序
      <select value={frame.stepIndex} onChange={(event) => {
        const index = Number(event.target.value);
        seek(frames.findIndex(({ stepIndex }) => stepIndex === index));
      }}>
        <option value={-1}>1 · 选料</option>
        {plan.map(({ operation, target }, index) => <option value={index} key={index}>
          {index + 2} · {operation} · {target}
        </option>)}
      </select>
    </label>
    <Foam3D {...picture} orbit={cameraControls}
      label={step ? `3D 示意图，${step.operation}，${preview?.target ?? step.target}` : '3D 示意图，待加工原泡'}
      fallback="当前浏览器无法使用 WebGL，可在下方查看工序和切割位置。" />
  </section>;
}
