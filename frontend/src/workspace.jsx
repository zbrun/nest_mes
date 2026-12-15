import { useEffect, useId, useRef, useState } from 'react';
import { FoamDrawing } from './foam-drawing.jsx';
import { RoutingDemo } from './routing-demo.jsx';
import { defaultRoutingDevices, RoutingDevices, RoutingTask } from './routing-task.jsx';
import { buildRoutingPlan } from './routing-plan.js';
import { DataTable, SectionHeader } from './ui.jsx';

const stockTypes = { measured: '实测泡体', long: '长泡', short: '标准短泡' };
const statuses = { queued: '排队中', running: '计算中', done: '计算完成', failed: '计算失败' };
const dimensions = ['length_mm', 'width_mm', 'height_mm'];

async function api(path, options) {
  const response = await fetch('/api' + path, options);
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    throw new Error(typeof data.detail === 'string' ? data.detail : '请检查输入值及其范围');
  }
  return data;
}

function json(method, data) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

function useRecords(path, active = true) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    api(path, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setRecords(data);
      setError('');
      setLoaded(true);
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, [path, active, revision]);
  return [records, error, () => setRevision((value) => value + 1), loaded];
}

function stockSize(item) {
  return dimensions.map((name) => item[name]).join(' × ');
}

function OrderTable({ lines }) {
  return <DataTable headers={['订单号', '材质', '长 × 宽 × 高 (mm)', '件数']} rows={lines.map((line) => [
    line.order_no, line.material, dimensions.map((name) => line[name]).join(' × '), line.quantity,
  ])} />;
}

function Messages({ error, message }) {
  return <>{error && <p className="notice" role="alert">{error}</p>}{message && <p className="success" role="status">{message}</p>}</>;
}

export function OrderImport() {
  const [batches, loadError, refresh] = useRecords('/orders/batches');
  const [batchId, setBatchId] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const batch = batches.find(({ id }) => String(id) === batchId) ?? batches[0];

  async function upload(file, action) {
    const saving = action === 'import';
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api('/orders/' + action, {
        method: 'POST', body: file, headers: { 'Content-Type': 'text/csv' },
      });
      if (saving) {
        setBatchId(String(result.id));
        setPreview(null);
        setMessage('订单批次 #' + result.id + ' 已保存');
        refresh();
      } else {
        setPreview({ file, lines: result });
      }
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="订单导入">
      <div className="actions">
        <a className="button secondary" href="./order-template.csv" download>下载模板</a>
        <label className="button upload">
          选择 CSV
          <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => {
            const [file] = event.target.files;
            event.target.value = '';
            if (file) {
              setPreview(null);
              upload(file, 'preview');
            }
          }} />
        </label>
      </div>
    </SectionHeader>
    <Messages error={error || loadError} message={busy ? '正在处理…' : message} />
    {preview && <>
      <div className="subheading"><h3>导入预览 · {preview.file.name}</h3>
        <button className="button" disabled={busy} onClick={() => upload(preview.file, 'import')}>确认保存</button>
      </div>
      <OrderTable lines={preview.lines} />
    </>}
    <div className="stored">
      {batch ? <>
        <label>订单批次
          <select value={batch.id} onChange={(event) => setBatchId(event.target.value)}>
            {batches.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.lines.length} 行</option>)}
          </select>
        </label>
        <OrderTable lines={batch.lines} />
      </> : <p>暂无订单批次。</p>}
    </div>
  </section>;
}

function NumericField({ name, label, value, min = 1, max = 100000 }) {
  return <label>{label}<input required type="number" name={name} defaultValue={value} min={min} max={max} step="1" /></label>;
}

export function Materials({ active }) {
  const [stock, loadError, refresh] = useRecords('/stock', active);
  const [editing, setEditing] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function save(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!editing && stock.some((item) => item.code === data.code.trim())) {
      setError('该编号已存在，请在库存表中选择编辑。');
      return;
    }
    for (const key of [...dimensions, 'quantity']) data[key] = Number(data[key]);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/stock', json('PUT', data));
      setMessage(data.code + ' 已保存');
      setEditing(null);
      setRevision((value) => value + 1);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(item) {
    if (!window.confirm('删除物料 ' + item.code + '？')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/stock/' + encodeURIComponent(item.code), { method: 'DELETE' });
      if (editing?.code === item.code) setEditing(null);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="物料库存" />
    <Messages error={error || loadError} message={message} />
    <form className="grid-form" onSubmit={save} key={editing?.code ?? revision}>
      <label>泡体或规格编号<input name="code" required maxLength="100" defaultValue={editing?.code} readOnly={Boolean(editing)} /></label>
      <label>材质<input name="material" required maxLength="100" defaultValue={editing?.material} /></label>
      <label>类型<select name="kind" defaultValue={editing?.kind}>
        {Object.entries(stockTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {dimensions.map((name, index) => <NumericField key={name} name={name} label={['长 (mm)', '宽 (mm)', '高 (mm)'][index]} value={editing?.[name]} />)}
      <NumericField name="quantity" label="可用块数" value={editing?.quantity ?? 1} max={100} />
      <div className="actions"><button className="button" disabled={busy}>{editing ? '保存修改' : '新增物料'}</button>
        {editing && <button type="button" className="button secondary" onClick={() => setEditing(null)}>取消</button>}
      </div>
    </form>
    {stock.length ? <DataTable headers={['编号', '材质', '类型', '长 × 宽 × 高 (mm)', '块数', '操作']}
      rows={stock.map((item) => [
        item.code, item.material, stockTypes[item.kind], stockSize(item), item.quantity,
        <div className="actions"><button type="button" disabled={busy} onClick={() => setEditing(item)}>编辑</button>
          <button type="button" disabled={busy} onClick={() => remove(item)}>删除</button></div>,
      ])} /> : <p>暂无物料。</p>}
  </section>;
}

export function Routing({ active }) {
  const taskDialog = useRef(null);
  const taskDialogTitle = useId();
  const [jobs, jobsError, refreshJobs, jobsLoaded] = useRecords('/nesting/jobs', active);
  const [saved, savedError, refreshSaved] = useRecords('/routing/plans', active);
  const [jobId, setJobId] = useState('');
  const [foamIndex, setFoamIndex] = useState('');
  const [plan, setPlan] = useState(null);
  const [devices, setDevices] = useState(defaultRoutingDevices);
  const [savedId, setSavedId] = useState('');
  const [stepIndex, setStepIndex] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [message, setMessage] = useState('');
  const [job, jobError, retryJob] = useRecords('/nesting/jobs/' + jobId, active && Boolean(jobId));

  const completed = jobs.filter(({ status }) => status === 'done');
  const result = job.id === Number(jobId) ? job.result : null;
  const foams = result?.flatMap(({ foams }) => foams.filter(({ sections }) => (
    sections.some(({ layers }) => layers.some(({ parts }) => parts.length))
  ))) ?? [];
  const foam = foamIndex === '' ? null : foams[Number(foamIndex)];

  function showTask(index) {
    setStepIndex(index);
    taskDialog.current.showModal();
  }

  function taskButton(index, operation) {
    return <button type="button" className="routing-step" aria-haspopup="dialog"
      aria-label={`查看${operation}的设备任务`} onClick={() => showTask(index)}>查看任务</button>;
  }

  function resetPlan() {
    setPlan(null);
    setSavedId('');
    setStepIndex(null);
    setMessage('');
    setActionError('');
  }

  async function savePlan() {
    if (!plan) return;
    setBusy(true);
    setActionError('');
    setMessage('');
    try {
      const { job_id, foam_index, steps } = plan;
      const revision = await api('/routing/plans', json('POST', { job_id, foam_index, steps, devices }));
      setSavedId(String(revision.id));
      setMessage(`工序 #${revision.id} 已保存`);
      refreshSaved();
    } catch (issue) {
      setActionError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadPlan(id) {
    if (!id) return;
    setBusy(true);
    setActionError('');
    setMessage('');
    try {
      const revision = await api('/routing/plans/' + id);
      setJobId(String(revision.job_id));
      setFoamIndex(String(revision.foam_index));
      setPlan({
        job_id: revision.job_id, foam_index: revision.foam_index, foam: revision.foam, steps: revision.steps,
      });
      setDevices(revision.devices);
      setSavedId(id);
      setStepIndex(null);
      setMessage(`已打开工序 #${id}`);
    } catch (issue) {
      setActionError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="加工工序" />
    <form className="grid-form" onSubmit={(event) => {
      event.preventDefault();
      if (foam && !plan) setPlan({
        job_id: Number(jobId), foam_index: Number(foamIndex), foam, steps: buildRoutingPlan(foam, false),
      });
    }}>
      <label>排料结果<select value={jobId} disabled={busy || !completed.length} onChange={(event) => {
        setJobId(event.target.value);
        setFoamIndex('');
        resetPlan();
      }}>
        <option value="">请选择已完成的排料任务</option>
        {completed.map(({ id, mode, batch_id }) => <option key={id} value={id}>#{id} · {mode} · 订单批次 #{batch_id}</option>)}
      </select></label>
      <label>排料泡体<select value={foamIndex} disabled={busy || !foams.length} onChange={(event) => {
        setFoamIndex(event.target.value);
        resetPlan();
      }}>
        <option value="">请选择泡体</option>
        {foams.map((item, index) => <option key={index} value={index}>
          {item.material} · {item.code} · 第 {item.copy} 块 · {stockSize(item)} mm
        </option>)}
      </select></label>
      <label>已保存工序<select value={savedId} disabled={busy || !(saved.length || savedId)} onChange={(event) => loadPlan(event.target.value)}>
        <option value="">请选择已保存工序</option>
        {savedId && !saved.some(({ id }) => String(id) === savedId) && <option value={savedId}>#{savedId}</option>}
        {saved.map(({ id, stock_code, material, job_id }) => <option key={id} value={id}>#{id} · {stock_code} · {material} · 排料 #{job_id}</option>)}
      </select></label>
      <div className="actions">
        <button className="button" disabled={busy || !foam || Boolean(plan)}>生成加工工序</button>
        {plan && <button type="button" className="button secondary" onClick={savePlan} disabled={busy}>保存工序</button>}
      </div>
    </form>
    {jobsError && <Messages error={'读取排料任务失败：' + jobsError} />}
    {jobsError && <button type="button" className="button secondary" onClick={refreshJobs}>重新读取排料任务</button>}
    {!jobsError && !jobsLoaded && <Messages message="正在读取排料任务…" />}
    {jobsLoaded && !jobsError && !completed.length && <Messages message="暂无已完成的排料任务。" />}
    {jobId && jobError && <>
      <Messages error={'读取排料结果失败：' + jobError} />
      <button type="button" className="button secondary" onClick={retryJob}>重新读取排料结果</button>
    </>}
    {jobId && !jobError && !result && <Messages message="正在读取排料结果…" />}
    {result && !foams.length && <Messages message="所选结果没有排入零件的泡体。" />}
    <Messages error={actionError || savedError} message={message} />
    {plan && <>
      <RoutingDevices devices={devices} onChange={(updated) => {
        setDevices(updated);
        setSavedId('');
        setMessage('');
        setActionError('');
      }} disabled={busy} />
      <RoutingDemo key={`${plan.job_id}:${plan.foam_index}:${savedId}`} active={active} foam={plan.foam} plan={plan.steps}
        selectedStep={stepIndex} />
      <DataTable headers={['工序', '对象', '加工方式', '交接输出', '设备任务']} rows={[
        ['选料', '原泡', '—', <>{plan.foam.code} · {plan.foam.material}<br />{stockSize(plan.foam)} mm</>, taskButton(-1, '选料')],
        ...plan.steps.map(({ operation, target, instructions, lines, output }, index) => [
          operation, target, <>
            {instructions}
            {lines && <details className="routing-cut-lines"><summary>{lines.length} 刀 · 查看位置</summary>
              <ol>{lines.map((line, index) => <li key={index}>{line}</li>)}</ol>
            </details>}
          </>, output, taskButton(index, operation),
        ]),
      ]} />
      <dialog ref={taskDialog} className="foam-dialog routing-task-dialog" aria-labelledby={taskDialogTitle}
        onClose={() => setStepIndex(null)}>
        <div className="foam-toolbar">
          <h3 id={taskDialogTitle}>设备任务</h3>
          <button type="button" onClick={() => taskDialog.current.close()}>关闭</button>
        </div>
        {stepIndex !== null && <RoutingTask key={stepIndex} route={plan} stepIndex={stepIndex} devices={devices} />}
      </dialog>
    </>}
  </section>;
}

export function Nesting({ active }) {
  const [batches, batchesError] = useRecords('/orders/batches', active);
  const [stock, stockError] = useRecords('/stock', active);
  const [jobs, jobsError, refresh] = useRecords('/nesting/jobs', active);
  const [batchId, setBatchId] = useState('');
  const [mode, setMode] = useState('A');
  const [jobId, setJobId] = useState('');
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const batch = batches.find(({ id }) => String(id) === batchId) ?? batches[0];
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
    <Messages error={error || batchesError || stockError || jobsError} />
    {batch ? <form className="grid-form" onSubmit={start}>
      <label>订单批次<select value={batch.id} onChange={(event) => setBatchId(event.target.value)}>
        {batches.map(({ id }) => <option key={id} value={id}>#{id}</option>)}
      </select></label>
      <label>排料模式<select value={mode} onChange={(event) => setMode(event.target.value)}>
        <option value="A">A · 实测单泡</option><option value="B.1">B.1 · 长泡</option><option value="B.2">B.2 · 标准短泡</option>
      </select></label>
      {mode === 'A' ? <label>实测泡体<select key={batch.id} name="stock_code" required>
        <option value="">选择同材质泡体</option>
        {measured.map(({ code, material }) => <option key={code} value={code}>{code} · {material}</option>)}
      </select></label> : <label>材质<select key={batch.id} name="material">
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
      <div className="actions"><button className="button" disabled={busy || (mode === 'A' && !measured.length)}>提交排料</button></div>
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
