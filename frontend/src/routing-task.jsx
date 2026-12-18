import { ActionButton } from './ui.jsx';
import { useEffect, useState } from 'react';
import { groupVerticalCuts } from './routing-flow.js';

const axes = ['X', 'Y', 'Z'];
const family = (step) => step?.operation === '片切' ? 'GHH' : step?.operation.startsWith('立切') ? 'GHL' : null;

export const defaultRoutingDevices = [
  { code: 'GHH', kind: 'GHH', reverse_feed: false, return_material: false },
  { code: 'GHL', kind: 'GHL', reverse_feed: false, return_material: false },
];

const range = ({ min, max }) => min.map((value, dim) => `${axes[dim]} ${value}–${max[dim]}`).join('、') + ' mm';

function separatedParts(region, required) {
  return region.min.flatMap((low, dim) => {
    const sides = [];
    if (low < required.min[dim]) sides.push(`${axes[dim]} ${low}–${required.min[dim]} mm 一侧`);
    if (required.max[dim] < region.max[dim]) sides.push(`${axes[dim]} ${required.max[dim]}–${region.max[dim]} mm 一侧`);
    return sides;
  });
}

function MypxDownload({ route, step, stepIndex, device, previewIndex, groupIndex }) {
  const [download, setDownload] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let url;
    async function generate() {
      try {
        const response = await fetch('/api/routing/mypx', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({
            job_id: route.job_id, foam_index: route.foam_index, step_number: stepIndex + 2,
            step, device, preview_index: previewIndex, group_index: groupIndex,
          }),
        });
        if (!response.ok) {
          const issue = await response.json();
          throw new Error(typeof issue.detail === 'string' ? issue.detail : 'MYPX 生成失败');
        }
        const file = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(file);
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'preview.mypx';
        setDownload({ url, filename, bytes: file.size });
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      }
    }
    generate();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [route, step, stepIndex, device, previewIndex, groupIndex, attempt]);

  if (error) return <>
    <p className="notice" role="alert">{error}</p>
    <ActionButton type="button" className="button secondary" onClick={() => {
      setError('');
      setAttempt((value) => value + 1);
    }}>重新生成 MYPX</ActionButton>
  </>;
  if (!download) return <p role="status">正在计算 MYPX…</p>;
  return <div className="actions"><a className="button" href={download.url} download={download.filename}>下载 MYPX</a>
    <span>{download.filename} · {download.bytes.toLocaleString()} 字节 · 已由牧野库回读</span>
  </div>;
}

export function RoutingTask({ route, stepIndex, devices, initialPreview = 0, initialGroup = 0 }) {
  const [previewIndex, setPreviewIndex] = useState(initialPreview);
  const [groupIndex, setGroupIndex] = useState(initialGroup);
  const step = route.steps[stepIndex];
  const nextStep = route.steps[stepIndex + 1];
  const nextFamily = route.steps.slice(stepIndex + 1).map(family).find(Boolean);
  const kind = family(step);
  const device = devices.find((item) => item.kind === kind);
  const nextDevice = devices.find((item) => item.kind === nextFamily);

  if (stepIndex === -1) return <section className="routing-task">
    <h2>上料</h2>
    <p>{route.foam.code} · {route.foam.material} · 第 {route.foam.copy} 块</p>
    {nextDevice && <p>将原泡正向送入 {nextDevice.code}。{nextDevice.reverse_feed && '设备也支持反向上料。'}</p>}
  </section>;

  const preview = step.previews?.[previewIndex];
  if (!device || !preview?.cuts?.length) return <section className="routing-task"><h2>{step.operation}</h2><p>{step.instructions}</p></section>;
  const groups = kind === 'GHL' ? groupVerticalCuts(preview.cuts) : [];
  const cuts = groups[groupIndex] ?? preview.cuts;
  const required = kind === 'GHL' ? cuts[0] : preview.region;
  const remove = kind === 'GHL' ? separatedParts(preview.region, required) : [];

  return <section className="routing-task">
    <h2>{step.operation} · {device.code}</h2>
    <div className="grid-form">
      <label>加工对象<select value={previewIndex} onChange={(event) => {
        setPreviewIndex(Number(event.target.value));
        setGroupIndex(0);
      }}>
        {step.previews.map((item, index) => <option key={index} value={index}>{item.target ?? step.target}</option>)}
      </select></label>
      {groups.length > 1 && <label>加工范围<select value={groupIndex} onChange={(event) => setGroupIndex(Number(event.target.value))}>
        {groups.map((group, index) => <option key={index} value={index}>{range(group[0])}</option>)}
      </select></label>}
    </div>
    <ol>
      {remove.length > 0 && <li>人工分料。先移开 {remove.join('、')} 已分离的泡块，保留 {range(required)}。</li>}
      <li>{remove.length ? '人工分料后上料' : '上料'}。上料部分为 {range(required)}。{device.reverse_feed ? '设备支持反向上料。' : '使用正向上料。'}</li>
      <li>{kind === 'GHH' ? `分组片切并分料。Z = ${preview.cuts.map((item) => item.position).join('、')} mm。`
        : `立切。排料坐标 ${axes[cuts[0].axis]} = ${[...new Set(cuts.map(({ position }) => position))].join('、')} mm。`}</li>
      <li>{['分段', '分层', '分宽', '人工翻转'].includes(nextStep?.operation)
        ? `下料后交接至「${nextStep.operation}」工序。`
        : nextDevice && nextDevice.kind !== kind ? `不切割下料转送至 ${nextDevice.code}。` : '下料。'}
        {device.return_material && '需要返回进料端时可选择退料。'}</li>
    </ol>
    <MypxDownload key={`${previewIndex}:${groupIndex}:${device.code}:${device.reverse_feed}:${device.return_material}`}
      route={route} step={step} stepIndex={stepIndex} device={device} previewIndex={previewIndex} groupIndex={groupIndex} />
  </section>;
}
