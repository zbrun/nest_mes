import { useEffect, useRef, useState } from 'react';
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
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    api(path, { signal: controller.signal }).then((data) => {
      setRecords(data);
      setError('');
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, [path, active, revision]);
  return [records, error, () => setRevision((value) => value + 1)];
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
    <SectionHeader title="订单明细" description="上传 UTF-8 CSV，按材质和长 × 宽 × 高校验后保存订单批次。">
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
      <h3>已保存的订单批次</h3>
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
    <SectionHeader title="物料库存" description="以材质区分长泡、标准短泡和逐块登记的实测泡体。尺寸单位为 mm。" />
    <Messages error={error || loadError} message={message} />
    <form className="grid-form" onSubmit={save} key={editing?.code ?? revision}>
      <label>泡体或规格编号<input name="code" required maxLength="100" defaultValue={editing?.code} readOnly={Boolean(editing)} /></label>
      <label>材质<input name="material" required maxLength="100" defaultValue={editing?.material} /></label>
      <label>类型<select name="kind" defaultValue={editing?.kind}>
        {Object.entries(stockTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {dimensions.map((name, index) => <NumericField key={name} name={name} label={['长', '宽', '高'][index]} value={editing?.[name]} />)}
      <NumericField name="quantity" label="可用块数" value={editing?.quantity ?? 1} max={100} />
      <div className="actions"><button className="button" disabled={busy}>{editing ? '保存修改' : '新增物料'}</button>
        {editing && <button type="button" className="button secondary" onClick={() => setEditing(null)}>取消</button>}
      </div>
    </form>
    {stock.length ? <DataTable headers={['编号', '材质', '类型', '长 × 宽 × 高 (mm)', '块数', '操作']}
      rows={stock.map((item) => [
        item.code, item.material, stockTypes[item.kind], dimensions.map((name) => item[name]).join(' × '), item.quantity,
        <div className="actions"><button type="button" disabled={busy} onClick={() => setEditing(item)}>编辑</button>
          <button type="button" disabled={busy} onClick={() => remove(item)}>删除</button></div>,
      ])} /> : <p>暂无物料。</p>}
  </section>;
}

function FoamDrawing({ foam }) {
  const [rotation, setRotation] = useState(0);
  const [selection, setSelection] = useState('');
  const layers = foam.sections.flatMap((section) => section.layers);
  const layer = layers[Number(selection)];
  const l = foam.length_mm;
  const w = foam.width_mm;
  const h = foam.height_mm;
  const colors = ['#87cbc0', '#e4cb91', '#a7c8de', '#c8b5dc', '#bace94'];
  const rotated = (x, y) => [[x, y], [y, l - x], [l - x, w - y], [w - y, x]][rotation];
  function project(x, y, z) {
    const [a, b] = rotated(x, y);
    return [a - b, (a + b) * 0.45 - z];
  }
  function polygon(points) {
    return points.map((point) => project(...point).join(',')).join(' ');
  }
  const corners = [[0, 0], [l, 0], [l, w], [0, w]];
  const projected = corners.flatMap(([x, y]) => [project(x, y, 0), project(x, y, h)]);
  const xs = projected.map(([x]) => x);
  const ys = projected.map(([, y]) => y);
  const padding = Math.max(l, w, h) * 0.07;
  const scale = Math.max(l, w, h) / 600;
  const shapes = layers.flatMap((group, index) => group.parts.map((part) => ({
    ...part, z: group.z, top: group.z + group.repeat * group.thickness, fill: colors[index % colors.length],
  }))).sort((a, b) => {
    const depth = (part) => rotated(part.x + part.l / 2, part.y + part.w / 2).reduce((sum, value) => sum + value, 0);
    return depth(a) - depth(b) || a.z - b.z;
  });

  return <div className="drawing">
    <div className="subheading"><h3>泡体 {foam.code} · 第 {foam.copy} 块</h3>
      <span>{l} × {w} × {h} mm · 毛利用率 {(foam.utilization * 100).toFixed(2)}%</span>
    </div>
    <div className="layer-controls">
      <button type="button" onClick={() => setRotation((value) => (value + 1) % 4)}>旋转 90°</button>
      <label>逐层俯视
        <select value={selection} onChange={(event) => setSelection(event.target.value)}>
          {layers.map((group, index) => <option key={index} value={index}>第 {index + 1} 组 · Z {group.z} mm · {group.repeat} 层 × {group.thickness} mm</option>)}
        </select>
      </label>
    </div>
    <div className="nesting-grid">
      <svg role="img" aria-label="泡体等轴排料图" viewBox={[
        Math.min(...xs) - padding, Math.min(...ys) - padding,
        Math.max(...xs) - Math.min(...xs) + padding * 2, Math.max(...ys) - Math.min(...ys) + padding * 2,
      ].join(' ')}>
        {shapes.map((part, index) => {
          const top = [[part.x, part.y], [part.x + part.l, part.y], [part.x + part.l, part.y + part.w], [part.x, part.y + part.w]];
          return <g key={index} stroke="#315968" strokeWidth={scale} fill={part.fill}>
            <title>{part.order_no} · {part.l} × {part.w} mm · Z {part.z}–{part.top} mm</title>
            {top.map(([x, y], side) => {
              const [nextX, nextY] = top[(side + 1) % 4];
              const a = rotated(x, y);
              const b = rotated(nextX, nextY);
              const center = rotated(part.x + part.l / 2, part.y + part.w / 2);
              if ((a[0] + b[0] + a[1] + b[1]) / 2 < center[0] + center[1]) return null;
              return <polygon key={side} points={polygon([[x, y, part.top], [nextX, nextY, part.top],
                [nextX, nextY, part.z], [x, y, part.z]])} fillOpacity={0.65} />;
            })}
            <polygon points={polygon(top.map(([x, y]) => [x, y, part.top]))} />
          </g>;
        })}
        {[0, h].map((z) => <polygon key={z} points={polygon(corners.map(([x, y]) => [x, y, z]))} fill="none" stroke="#315968" strokeWidth={scale} strokeDasharray={scale * 4} />)}
        {corners.map(([x, y]) => <polyline key={x + '/' + y} points={polygon([[x, y, 0], [x, y, h]])} fill="none" stroke="#315968" strokeWidth={scale} strokeDasharray={scale * 4} />)}
      </svg>
      {layer && <svg role="img" aria-label="所选层组的俯视排图" viewBox={[-padding, -padding, l + padding * 2, w + padding * 2].join(' ')}>
        <rect width={l} height={w} fill="#f1f6f7" stroke="#315968" strokeWidth={scale} />
        {layer.parts.map((part, index) => <rect key={index} x={part.x} y={part.y} width={part.l} height={part.w}
          fill={colors[index % colors.length]} stroke="#315968" strokeWidth={scale}>
          <title>{part.order_no} · {part.l} × {part.w} mm · X {part.x} / Y {part.y}</title>
        </rect>)}
      </svg>}
    </div>
    {layer && <p className="caption">所选层组每层 {layer.parts.length} 件，共 {layer.repeat} 层。3D 图中重复层合并显示。</p>}
  </div>;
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
    <SectionHeader title="3D 排料任务" description="按订单材质在后台排料，计算完成后可查看各泡体排图和未排明细。" />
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
        {job.result.map((result) => <MaterialResult key={job.id + '/' + result.material} result={result} />)}
      </>}
    </div>}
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
    </> : <p>该材质没有生成可展示的泡体排图。</p>}
    {result.remaining.length ? <><h3>未排明细</h3><OrderTable lines={result.remaining} /></> : <p>该材质的订单件数已全部排入。</p>}
  </div>;
}
