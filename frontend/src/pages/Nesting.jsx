import { useEffect, useRef, useState } from 'react';
import { api, json, useRecords } from '../api.js';
import { FoamDrawing } from '../foam-drawing.jsx';
import { ActionButton, DataTable, Messages, NumericField, OrderTable, SectionHeader } from '../ui.jsx';

const statuses = { queued: '排队中', running: '计算中', done: '计算完成', failed: '计算失败' };

export function Nesting({ active }) {
  const [batches, batchesError] = useRecords('/orders/batches', active);
  const [stock, stockError] = useRecords('/stock', active);
  const [jobs, jobsError, refresh] = useRecords('/nesting/jobs', active);
  const [plans, plansError] = useRecords('/schedules', active);
  const [workId, setWorkId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [mode, setMode] = useState('A');
  const [jobId, setJobId] = useState('');
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const released = plans.filter(({ state }) => state === 'released').flatMap((plan) =>
    plan.work_orders.map((work) => ({ ...work, scheduleId: plan.id })));
  const work = released.find(({ number }) => number === workId);
  const batch = work ? { id: work.batch_id, lines: work.lines }
    : batches.find(({ id }) => String(id) === batchId) ?? batches[0];
  const materials = [...new Set(batch?.lines.map(({ material }) => material))];
  const measured = stock.filter(({ kind, material }) => kind === 'measured' && materials.includes(material));
  const selectedJob = jobId || jobs[0]?.id;

  useEffect(() => {
    if (!active || !selectedJob) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const result = await api('/nesting/jobs/' + selectedJob, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJob(result);
        if (['queued', 'running'].includes(result.status)) timer = setTimeout(poll, 1200);
        else refreshRef.current();
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      }
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, selectedJob]);

  async function start(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const result = await api('/nesting/jobs', json('POST', {
        ...data, mode, batch_id: batch.id, material: data.material || null, stock_code: data.stock_code || null,
        schedule_id: work?.scheduleId ?? null,
        allow_split: data.allow_split === 'on',
      }));
      setJobId(result.id);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="3D 排料" />
    <Messages error={error || batchesError || stockError || jobsError || plansError} />
    {batch ? <form className="grid-form" onSubmit={start}>
      {released.length > 0 && <label>生产工单<select value={work?.number ?? ''} onChange={(event) => setWorkId(event.target.value)}>
        <option value="">直接按订单批次排料</option>
        {released.map((item) => <option key={item.number} value={item.number}>{item.number} · 批次 #{item.batch_id}</option>)}
      </select></label>}
      <label>订单批次<select value={batch.id} disabled={Boolean(work)} onChange={(event) => setBatchId(event.target.value)}>
        {batches.map(({ id }) => <option key={id} value={id}>#{id}</option>)}
      </select></label>
      <label>排料模式<select value={mode} onChange={(event) => setMode(event.target.value)}>
        <option value="A">A · 实测单泡</option><option value="B.1">B.1 · 长泡</option><option value="B.2">B.2 · 标准短泡</option>
      </select></label>
      {mode === 'A' ? <label>实测泡体<select key={work?.number ?? batch.id} name="stock_code" required>
        <option value="">选择同材质泡体</option>
        {measured.map(({ code, material }) => <option key={code} value={code}>{code} · {material}</option>)}
      </select></label> : <label>材质<select key={work?.number ?? batch.id} name="material">
        <option value="">所有材质，依次排料</option>
        {materials.map((material) => <option key={material}>{material}</option>)}
      </select></label>}
      <NumericField name="min_cut" label="最低切割高度 (mm)" value={1} />
      <NumericField name="min_group" label="最低分组下料高度 (mm)" value={1} />
      <NumericField name="side_skin" label="边皮 (mm)" value={0} min={0} />
      <NumericField name="top_skin" label="顶皮 (mm)" value={0} min={0} />
      <NumericField name="bottom_skin" label="底皮 (mm)" value={0} min={0} />
      <NumericField name="time_limit" label="每种材质限时 (秒)" value={30} max={43200} />
      <label>库存不足时<select name="priority">
        <option value="volume">成品体积优先</option>
        <option value="pieces">排入件数优先</option>
      </select></label>
      {mode === 'B.1' && <label className="check"><input type="checkbox" name="allow_split" />允许立刀断泡＋人工分料</label>}
      <div className="actions"><ActionButton className="button" disabled={busy || (mode === 'A' && !measured.length)}>提交排料</ActionButton></div>
    </form> : <p>请先保存订单批次并登记对应材质的物料。</p>}
    {(jobs.length > 0 || selectedJob) && <div className="stored">
      <label>排料任务<select value={selectedJob} onChange={(event) => setJobId(Number(event.target.value))}>
        {!jobs.some(({ id }) => id === selectedJob) && <option value={selectedJob}>#{selectedJob}</option>}
        {jobs.map(({ id, mode: jobMode, status }) => <option key={id} value={id}>#{id} · {jobMode} · {statuses[status]}</option>)}
      </select></label>
      {job?.id === selectedJob && <>
        <Messages error={job.error} message={statuses[job.status]} />
        {job.status === 'done' && <NestingReport results={job.result} />}
        {job.result.map((result) => <MaterialResult key={job.id + '/' + result.material} result={result} />)}
      </>}
    </div>}
  </section>;
}

function reportRow({ material, foams, remaining }) {
  const row = {
    material, blocks: foams.length, input: 0, output: 0, packed: 0, layers: 0,
    unplaced: remaining.reduce((total, line) => total + line.quantity, 0),
  };
  for (const foam of foams) {
    row.input += foam.length_mm * foam.width_mm * foam.height_mm;
    for (const section of foam.sections) {
      for (const layer of section.layers) {
        row.layers += layer.repeat;
        row.packed += layer.parts.length * layer.repeat;
        for (const part of layer.parts) {
          row.output += part.l * part.w * layer.thickness * layer.repeat;
        }
      }
    }
  }
  return row;
}

const volumeFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });
const countFormat = new Intl.NumberFormat('zh-CN');
const volume = (value) => volumeFormat.format(value / 1e9);
const count = (value) => countFormat.format(value);
const utilization = ({ input, output }) => input ? (100 * output / input).toFixed(2) + '%' : '—';

function NestingReport({ results }) {
  const rows = results.map(reportRow);
  const total = rows.reduce((sum, row) => ({
    blocks: sum.blocks + row.blocks, input: sum.input + row.input, output: sum.output + row.output,
    packed: sum.packed + row.packed, unplaced: sum.unplaced + row.unplaced, layers: sum.layers + row.layers,
  }), { blocks: 0, input: 0, output: 0, packed: 0, unplaced: 0, layers: 0 });
  const cards = [
    ['利用率', utilization(total)],
    ['用泡体积', volume(total.input) + ' m³'],
    ['排入 / 需求', count(total.packed) + ' / ' + count(total.packed + total.unplaced) + ' 件'],
    ['未排入', count(total.unplaced) + ' 件'],
  ];
  return <section className="nesting-report" aria-label="排料报告">
    <div className="subheading"><h3>排料报告</h3><span>用泡 {count(total.blocks)} 块 · 片材 {count(total.layers)} 张</span></div>
    <dl className="report-metrics">
      {cards.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <DataTable headers={['材质', '用泡（块）', '用泡体积 (m³)', '成品体积 (m³)', '未利用体积 (m³)', '利用率', '排入（件）', '未排（件）']}
      rows={[...rows, { ...total, material: '合计' }].map((row) => [
        row.material, count(row.blocks), volume(row.input), volume(row.output), volume(row.input - row.output),
        utilization(row), count(row.packed), count(row.unplaced),
      ])} />
  </section>;
}

function MaterialResult({ result }) {
  const [selected, setSelected] = useState(0);
  const foam = result.foams[selected];
  return <div className="stored">
    <div className="subheading"><h3>{result.material}</h3><span>{result.state} · {result.foams.length} 块</span></div>
    {foam ? <>
      <label>泡体排图<select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
        {result.foams.map((item, index) => <option key={index} value={index}>{item.code} · 第 {item.copy} 块</option>)}
      </select></label>
      <FoamDrawing key={selected} foam={foam} />
    </> : <p>暂无排图</p>}
    {result.remaining.length ? <><h3>未排明细</h3><OrderTable lines={result.remaining} /></> : <p>已排完</p>}
  </div>;
}
