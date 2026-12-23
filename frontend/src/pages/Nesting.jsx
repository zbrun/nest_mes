import { useEffect, useRef, useState } from 'react';
import { Empty } from '@arco-design/web-react';
import './nesting.css';
import { api, json, useRecords } from '../api.js';
import { FoamDrawing } from '../foam-drawing.jsx';
import { ActionButton, DataTable, Messages, NumericField, OrderTable, SectionHeader } from '../ui.jsx';

const statuses = { queued: '排队中', running: '计算中', done: '计算完成', failed: '计算失败' };

export function Nesting({ active, go, handoff }) {
  const [orders, orderError, refreshOrders] = useRecords('/orders', active);
  const orderCode = (id) => orders.find((row) => row.batch_id === id)?.order_code ?? '#' + id;
  const [expanded, setExpanded] = useState(false);
  const [batches, batchesError] = useRecords('/orders/batches', active);
  const [jobs, jobsError, refresh] = useRecords('/nesting/jobs', active);
  const [plans, plansError] = useRecords('/schedules', active);
  const [workId, setWorkId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [mode, setMode] = useState('B.1');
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
  // 与订单管理一致，旧版订单的零件标号保存在 order_no。
  const partCount = new Set(batch?.lines.map((line) => line.part_no || line.order_no)).size;
  // 切换订单时同步切换结果，避免误核对上一个订单的排图。
  const relatedJobs = jobs.filter((item) => item.batch_id === batch?.id);
  const selectedJob = jobId || relatedJobs[0]?.id;
  useEffect(() => {
    if (handoff?.page !== 'nesting') return;
    setWorkId(handoff.workId ?? '');
    setBatchId(String(handoff.batchId));
    setJobId('');
    setError('');
  }, [handoff]);
  const unplaced = orders.find((row) => row.batch_id === batch?.id)?.unplaced_quantity;
  const [checking, setChecking] = useState(false);

  async function checkResult() {
    setChecking(true);
    setError('');
    try {
      const path = '/nesting/jobs/' + job.id;
      await api(path + '/check', { method: 'POST' });
      const checked = await api(path);
      setJob((current) => current?.id === checked.id ? checked : current);
      refresh();
      refreshOrders();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setChecking(false);
    }
  }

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
        // 由后端按订单或工单明细分材质计算。
        ...data, mode, batch_id: batch.id,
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

  return <section className="report-section nest-page">
    <SectionHeader title="3D 排料" />
    <Messages error={error || orderError || batchesError || jobsError || plansError} />
    {batch ? <form className="nest-panel" onSubmit={start} onInvalid={() => setExpanded(true)}>
      <div className="grid-form">
      {released.length > 0 && <label>生产工单<select value={work?.number ?? ''} onChange={(event) => {
        setWorkId(event.target.value); setJobId(''); setBatchId(String(batch.id));
      }}>
        <option value="">按订单排料</option>
        {released.map((item) => <option key={item.number} value={item.number}>{item.number} · {orderCode(item.batch_id)}</option>)}
      </select></label>}
      <label>订单编号<select value={batch.id} disabled={Boolean(work)} onChange={(event) => {
        setBatchId(event.target.value); setJobId('');
      }}>
        {batches.map(({ id }) => <option key={id} value={id}>{orderCode(id)}</option>)}
      </select></label>
      <label>排料模式<select value={mode} onChange={(event) => setMode(event.target.value)}>
        <option value="B.1">长泡</option>
        <option value="B.2">标准短泡</option>
      </select></label>
      <div className="nest-buttons">
        <ActionButton type="button" className="secondary" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? '收起参数' : '排料参数'}</ActionButton>
        <ActionButton loading={busy} disabled={busy || checking || unplaced === 0}>
          {unplaced == null ? '开始排料' : unplaced ? '补排剩余' : '已排完'}
        </ActionButton>
      </div>
      </div>
      {/* 折叠时保留输入值，提交时一并读取。 */}
      <div className="grid-form nest-options" hidden={!expanded}>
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
      </div>
      <div className="nest-demand">
        <span>{materials.length} 种材质</span>
        <span>{partCount} 种零件</span>
        <strong>合计 {count(batch.lines.reduce((sum, line) => sum + line.quantity, 0))} 件</strong>
        {unplaced != null && <span>未排 {count(unplaced)} 件</span>}
      </div>
    </form> : <p>请先保存订单批次并登记对应材质的物料。</p>}
    <section className="nest-panel nest-results">
      <div className="nest-heading">
      <h2>排料结果</h2>
      {selectedJob && <select aria-label="排料任务" disabled={checking} value={selectedJob} onChange={(event) => setJobId(Number(event.target.value))}>
        {!jobs.some(({ id }) => id === selectedJob) && <option value={selectedJob}>#{selectedJob}</option>}
        {relatedJobs.map((item) => <option key={item.id} value={item.id}>
          #{item.id} · {orderCode(item.batch_id)} · {item.mode} · {item.checked_at ? '已核对' : statuses[item.id === job?.id ? job.status : item.status]}
        </option>)}
      </select>}
      {job?.id === selectedJob && job?.status === 'done' &&
        <ActionButton type="button" loading={checking} onClick={checkResult}
          disabled={checking || Boolean(job.checked_at) || !job.result.some((result) => reportRow(result).packed > 0)}>
          {job.checked_at ? '已核对' : '核对'}
        </ActionButton>}
      {job?.checked_at && job.id === selectedJob && <ActionButton type="button" onClick={() => go('routing', {
        batchId: job.batch_id, jobId: job.id, foamIndex: 0,
      })}>去工序</ActionButton>}
      </div>
      {!selectedJob && <Empty description="暂无排料任务" />}
      {job && job.id === selectedJob && <JobResults key={job.id} job={job} />}
    </section>
  </section>;
}

function JobResults({ job }) {
  const [material, setMaterial] = useState('');
  const selected = job.result.find((item) => item.material === material) ?? job.result[0];
  return <>
    <Messages error={job.error} message={['queued', 'running'].includes(job.status) ? statuses[job.status] : ''} />
    {job.status === 'done' && <NestingReport results={job.result} />}
    {job.result.length > 1 && <div className="nest-materials">
      {job.result.map((item) => <button type="button" key={item.material}
        aria-pressed={selected === item} onClick={() => setMaterial(item.material)}>
        {item.material} · {item.foams.length} 块
      </button>)}
    </div>}
    {selected && <MaterialResult key={selected.material} result={selected} />}
  </>;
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
    <dl className="report-metrics">
      {cards.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <details>
      <summary>排料报告 · 用泡 {count(total.blocks)} 块 · 片材 {count(total.layers)} 张</summary>
    <DataTable headers={['材质', '用泡（块）', '用泡体积 (m³)', '成品体积 (m³)', '未利用体积 (m³)', '利用率', '排入（件）', '未排（件）']}
      rows={[...rows, { ...total, material: '合计' }].map((row) => [
        row.material, count(row.blocks), volume(row.input), volume(row.output), volume(row.input - row.output),
        utilization(row), count(row.packed), count(row.unplaced),
      ])} />
    </details>
  </section>;
}

function MaterialResult({ result }) {
  const [selected, setSelected] = useState(0);
  const foam = result.foams[selected];
  return <div className="stored">
    <div className="nest-heading">
      <h3>{result.material}</h3><span>{result.state} · {result.foams.length} 块</span>
      {foam && <select aria-label="泡体排图" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
        {result.foams.map((item, index) => <option key={index} value={index}>{item.code} · 第 {item.copy} 块</option>)}
      </select>}
    </div>
    {foam ? <>
      <FoamDrawing key={selected} foam={foam} />
    </> : <p>暂无排图</p>}
    {result.remaining.length ? <><h3>未排明细</h3><OrderTable lines={result.remaining} /></> : <p>已排完</p>}
  </div>;
}
