import { useEffect, useMemo, useRef, useState } from 'react';
import { Foam3D } from './foam-drawing.jsx';
import { placementGroups } from './material-appearance.js';
import { routingFrames, routingPicture } from './routing-preview.js';

export function RoutingDemo({ active, foam, plan, selectedStep }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const cameraControls = useRef(null);
  const frames = useMemo(() => routingFrames(plan), [plan]);
  const last = frames.length - 1;
  const frame = frames[frameIndex];
  const step = plan[frame.stepIndex];
  const groups = useMemo(() => placementGroups(foam), [foam]);
  const picture = useMemo(() => routingPicture(foam, plan, frame, groups), [foam, plan, frame, groups]);
  const preview = step?.previews?.[frame.previewIndex];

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
    setFrameIndex(frames.findIndex((item) => item.stepIndex === selectedStep));
  }, [frames, selectedStep]);

  function seek(stepIndex, previewIndex = 0) {
    setPlaying(false);
    setFrameIndex(frames.findIndex((item) => item.stepIndex === stepIndex && item.previewIndex === previewIndex));
  }

  return <section className="routing-demo" aria-label="3D 加工示意图">
    <div className="routing-demo-header">
      <h2>3D 加工示意图</h2>
      <div className="actions">
        <button type="button" className="button secondary" disabled={frame.stepIndex < 0} onClick={() => seek(frame.stepIndex - 1)}>上一步</button>
        <button type="button" className="button" disabled={!last} onClick={() => {
          if (frameIndex === last) setFrameIndex(0);
          setPlaying(!playing);
        }}>{playing ? '暂停' : frameIndex === last ? '重播' : '播放'}</button>
        <button type="button" className="button secondary" disabled={frame.stepIndex >= plan.length - 1} onClick={() => seek(frame.stepIndex + 1)}>下一步</button>
        <button type="button" className="button secondary" onClick={() => cameraControls.current?.rotateLeft(Math.PI / 2)}>旋转视角</button>
        <button type="button" className="button secondary" onClick={() => cameraControls.current?.reset()}>复位视角</button>
      </div>
    </div>
    <label className="routing-demo-step">演示工序
      <select value={frame.stepIndex} onChange={(event) => seek(Number(event.target.value))}>
        <option value={-1}>1 · 选料</option>
        {plan.map(({ operation, target }, index) => <option value={index} key={index}>
          {index + 2} · {operation} · {target}
        </option>)}
      </select>
    </label>
    {step?.previews?.length > 1 && <label className="routing-demo-step">加工对象
      <select value={frame.previewIndex} onChange={(event) => seek(frame.stepIndex, Number(event.target.value))}>
        {step.previews.map((item, index) => <option key={index} value={index}>{item.target ?? step.target}</option>)}
      </select>
    </label>}
    <Foam3D {...picture} orbit={cameraControls}
      label={step ? `工序爆炸图，${step.operation}，${preview?.target ?? step.target}` : '3D 示意图，待加工原泡'}
      fallback="当前浏览器无法使用 WebGL，可在下方查看工序和切割位置。" />
  </section>;
}
