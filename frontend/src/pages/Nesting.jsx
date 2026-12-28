import { useEffect, useRef, useState } from 'react';
import { Empty, Tag } from '@arco-design/web-react';
import './offcuts.css';
import './nesting.css';
import { api, json, useRecords } from '../api.js';
import { FoamDrawing } from '../foam-drawing.jsx';
import { BatchMesBanner } from '../components/BatchMesBanner.jsx';
import { ActionButton, DataTable, Messages, NumericField, OrderTable, SectionHeader } from '../ui.jsx';

const statuses = { queued: '排队中', running: '计算中', done: '计算完成', failed: '计算失败' };

export function Nesting({ active, go, handoff }) {
  const [orders, orderError, refreshOrders] = useRecords('/orders', active);
  const orderCode = (id) => orders.find((row) => row.batch_id === id)?.order_code ?? '#' + id;
  const [expanded, setExpanded] = useState(false);
  const [batches, batchesError, refreshBatches] = useRecords('/orders/batches', active);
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
    if (handoff.batchId) setBatchId(String(handoff.batchId));
    refreshBatches();
    refreshOrders();
    setJobId(handoff.jobId ? Number(handoff.jobId) : '');
    setError('');
  }, [handoff]);
  const unplaced = orders.find((row) => row.batch_id === batch?.id)?.unplaced_quantity;
  const [checking, setChecking] = useState(false);
  const [stockSource, setStockSource] = useState('both-prefer');
  const [stockCode, setStockCode] = useState('');
  const [stock, , refreshStock] = useRecords('/stock', active);
  const [offcuts, , refreshOffcuts] = useRecords('/mes/offcuts?status=available', active);
  const sourceSettings = {
    'both-prefer': { stock_source: 'both', prefer_offcut: true },
    'both-best': { stock_source: 'both', prefer_offcut: false },
    offcut: { stock_source: 'offcut', prefer_offcut: true },
    raw: { stock_source: 'raw', prefer_offcut: false },
  }[stockSource];
  const stockKind = { A: 'measured', 'B.1': 'long', 'B.2': 'short' }[mode];
  const rawForMode = stock.filter((item) => item.kind === stockKind);
  const modeAChoices = [
    ...(sourceSettings.stock_source !== 'raw' ? offcuts.filter((item) => item.status === 'available' && item.quantity > 0)
      .map((item) => ({ ...item, source: 'offcut' })) : []),
    ...(sourceSettings.stock_source !== 'offcut' ? rawForMode.map((item) => ({ ...item, source: 'raw' })) : []),
  ];
  const chosenStock = modeAChoices.find((item) => item.code === stockCode) ?? modeAChoices[0];
  const summaryMaterials = mode === 'A' && chosenStock ? [chosenStock.material] : materials;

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
      refreshOffcuts();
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
        ...sourceSettings,
        ...(mode === 'A' ? { stock_code: chosenStock?.code ?? null } : {}),
      }));
      refreshOffcuts();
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
    <BatchMesBanner batchId={batch?.id} go={go} showMissingStockAction onStockAdded={() => { refresh(); refreshOrders(); }} />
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
        <option value="A">单块试排</option>
      </select></label>
      <label>采料来源<select value={stockSource} onChange={(event) => setStockSource(event.target.value)}>
        <option value="both-prefer">余料库 + 原泡库（优先余料）</option>
        <option value="both-best">余料库 + 原泡库（按利用率最优）</option>
        <option value="offcut">仅余料库</option>
        <option value="raw">仅原泡库</option>
      </select></label>
      {mode === 'A' && <label>试排泡体<select value={chosenStock?.code ?? ''} onChange={(event) => setStockCode(event.target.value)}>
        {!modeAChoices.length && <option value="">没有可选的实测泡体或余料</option>}
        {modeAChoices.map((item) => <option key={item.source + item.code} value={item.code}>
          {item.source === 'offcut' ? '[余料]' : '[原泡]'} {item.code} · {item.material} · {item.length_mm} × {item.width_mm} × {item.height_mm}
          {item.source === 'offcut' && item.quantity > 1 ? ' · ' + item.quantity + ' 块' : ''}
        </option>)}
      </select></label>}
      <div className="nest-buttons">
        <ActionButton type="button" className="secondary" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? '收起参数' : '排料参数'}</ActionButton>
        <ActionButton loading={busy} disabled={busy || checking || unplaced === 0 || (mode === 'A' && !chosenStock)}>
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
      {mode === 'B.1' && <label className="check"><input type="checkbox" name="allow_split" />允许立刀断泡和人工分料</label>}
      </div>
      <div className="nest-demand">
        <span className="nest-stock-chip" aria-label="采料库存概况">
          {summaryMaterials.map((material) => <span key={material}><strong>{material}</strong>：原泡 {
            count(stock.filter((item) => item.material === material && item.kind === stockKind)
              .reduce((sum, item) => sum + item.quantity, 0))} 块 · 可用余料 {
            count(offcuts.filter((item) => item.material === material && item.status === 'available')
              .reduce((sum, item) => sum + item.quantity, 0))} 块</span>)}
          {!summaryMaterials.length && <span>暂无材质</span>}
        </span>
        <span>{materials.length} 种材质</span>
        <span>{partCount} 种零件</span>
        <strong>合计 {count(batch.lines.reduce((sum, line) => sum + line.quantity, 0))} 件</strong>
        {unplaced != null && <span>未排 {count(unplaced)} 件</span>}
      </div>
    </form> : <p>请先录入订单和物料</p>}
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
      })}>编排工序</ActionButton>}
      </div>
      {!selectedJob && <Empty description="暂无排料任务" />}
      {job && job.id === selectedJob && <JobResults key={job.id} job={job} go={go} onOffcutsChanged={refreshOffcuts} />}
    </section>
  </section>;
}

function JobResults({ job, go, onOffcutsChanged }) {
  const [material, setMaterial] = useState('');
  const selected = job.result.find((item) => item.material === material) ?? job.result[0];
  return <>
    <Messages error={job.error} />
    {['queued', 'running'].includes(job.status) && <p role="status" className="production-empty">{statuses[job.status]}</p>}
    {job.status === 'done' && <NestingReport results={job.result} />}
    {job.result.length > 1 && <div className="nest-materials">
      {job.result.map((item) => <button type="button" key={item.material}
        aria-pressed={selected === item} onClick={() => setMaterial(item.material)}>
        {item.material} · {item.foams.length} 块
      </button>)}
    </div>}
    {job.status === 'done' && job.result.some((item) => item.foams.length > 0) &&
      <OffcutCollectBar job={job} go={go} onChanged={onOffcutsChanged} />}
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

function OffcutCollectBar({ job, go, onChanged }) {
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api('/mes/offcuts/preview?job_id=' + job.id, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setPreview(data); })
      .catch((issue) => { if (!controller.signal.aborted) setError(issue.message); });
    return () => controller.abort();
  }, [job.id, job.checked_at, revision]);
  async function collect() {
    setBusy(true);
    setError('');
    try {
      const result = await api('/mes/offcuts/collect', json('POST', { job_id: job.id }));
      setMessage(result.already_collected
        ? '该排料任务的余料此前已收集入库'
        : '已收集 ' + result.created_count + ' 块余料入余料管理');
      setRevision((value) => value + 1);
      onChanged?.();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }
  const foams = preview?.foams ?? [];
  const pending = foams.filter((foam) => !foam.already_collected);
  const pendingCount = pending.reduce((sum, foam) => sum + foam.offcuts.reduce((n, item) => n + item.quantity, 0), 0);
  const collectedCount = foams.reduce((sum, foam) => sum + foam.collected_offcuts.reduce((n, item) => n + item.quantity, 0), 0);
  const allFoams = job.result.flatMap((item) => item.foams);
  const offcutUsed = allFoams.filter((foam) => foamSource(foam) === 'offcut').length;
  return <div className="nest-offcut-actions">
    <span>本次用泡：余料库 {offcutUsed} 块 · 原泡库 {allFoams.length - offcutUsed} 块</span>
    {preview && (foams.length > 0 && !pending.length
      ? <Tag color="gray">余料已收集{collectedCount ? ' · ' + collectedCount + ' 块' : ''}</Tag>
      : <Tag color={pendingCount ? 'orange' : 'gray'}>可收集余料 {pendingCount} 块（≥150 mm）</Tag>)}
    <ActionButton type="button" loading={busy} disabled={busy || !pending.length || !pendingCount} onClick={collect}>收集余料入库</ActionButton>
    {(message || collectedCount > 0) && go && <ActionButton type="button" className="secondary"
      onClick={() => go('offcuts', { jobId: job.id })}>查看余料</ActionButton>}
    <Messages error={error} message={message} />
  </div>;
}

function foamSource(foam) {
  return foam.stock_source || foam.source || 'raw';
}

function MaterialResult({ result }) {
  const [selected, setSelected] = useState(0);
  const foam = result.foams[selected];
  return <div className="stored">
    <div className="nest-heading">
      <h3>{result.material}</h3><span>{result.state} · {result.foams.length} 块</span>
      {foam && <select aria-label="泡体排图" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
        {result.foams.map((item, index) => <option key={index} value={index}>
          {foamSource(item) === 'offcut' ? '[余料库] ' : '[原泡库] '}{item.code} · 第 {item.copy} 块
        </option>)}
      </select>}
    </div>
    {foam ? <>
      <div className="nest-offcut-actions">
        <Tag color={foamSource(foam) === 'offcut' ? 'orange' : 'arcoblue'}>
          {foamSource(foam) === 'offcut' ? '余料库' : '原泡库'}</Tag>
        <span>{foam.code} · {foam.length_mm} × {foam.width_mm} × {foam.height_mm} mm · 利用率 {(foam.utilization * 100).toFixed(2)}%</span>
      </div>
      <FoamDrawing key={selected} foam={foam} />
    </> : <p>暂无排图</p>}
    {result.remaining.length ? <><h3>未排明细</h3><OrderTable lines={result.remaining} /></> : null}
  </div>;
}
