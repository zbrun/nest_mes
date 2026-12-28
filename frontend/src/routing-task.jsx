import { ActionButton } from './ui.jsx';
import { useEffect, useState } from 'react';
import { groupVerticalCuts } from './routing-flow.js';

const axes = ['X', 'Y', 'Z'];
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
    <span>{download.filename} · 回读通过</span>
  </div>;
}

export function RoutingTask({ route, stepIndex, report, line, historical, initialPreview = 0, initialGroup = 0 }) {
  const [previewIndex, setPreviewIndex] = useState(initialPreview);
  const [groupIndex, setGroupIndex] = useState(initialGroup);
  const step = route.steps[stepIndex];
  const tasks = (report?.tasks || []).filter(t => t.step_index === stepIndex);
  const program = tasks.find(t => t.preview_index === previewIndex && t.group_index === groupIndex);
  const device = line?.stations.find(s => s.code === program?.station_code);
  const preview = step?.previews?.[previewIndex];
  const groups = step?.operation.startsWith('立切') && preview?.cuts?.length ? groupVerticalCuts(preview.cuts) : [];
  const cuts = groups[groupIndex] || preview?.cuts;
  const required = groups[groupIndex]?.[0] || preview?.region;
  const remove = groups.length ? separatedParts(preview.region, required) : [];

  return <section className="routing-task">
    <h2>{step?.operation || '选料'}{program && ' · ' + program.machine_code}</h2>
    {!step && <p>{route.foam.code} · {route.foam.material} · 第 {route.foam.copy} 块</p>}
    {step && <p>{step.instructions}</p>}
    {report?.issues.length > 0 && <p role="alert">{report.issues.join('；')}</p>}
    {preview && <div className="grid-form">
      <label>加工对象<select value={previewIndex} onChange={event => {
        setPreviewIndex(Number(event.target.value));
        setGroupIndex(0);
      }}>
        {step.previews.map((item, index) => <option key={index} value={index}>{item.target ?? step.target}</option>)}
      </select></label>
      {groups.length > 1 && <label>加工范围<select value={groupIndex} onChange={event => setGroupIndex(Number(event.target.value))}>
        {groups.map((group, index) => <option key={index} value={index}>{range(group[0])}</option>)}
      </select></label>}
    </div>}
    {remove.length > 0 && <p>人工分料。先移开 {remove.join('、')} 已分离的泡块，保留 {range(required)}。</p>}
    {required && <p>加工范围 {range(required)}</p>}
    {!line && !!cuts?.length && <p>刀位 {axes[cuts[0].axis]} = {cuts.map(c => c.position).join('、')} mm</p>}
    {!line && step && <p>交接输出 {step.output}</p>}
    {!!tasks.length && <ol>{tasks.filter(t => t.preview_index == null || t === program).map(t =>
      <li key={t.sequence}>{t.station_code} · {t.action} · {t.instructions}</li>)}</ol>}
    {program && device && !historical && <MypxDownload key={program.sequence}
      route={route} step={step} stepIndex={stepIndex} device={device} previewIndex={previewIndex} groupIndex={groupIndex} />}
  </section>;
}
