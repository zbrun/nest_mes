import { useEffect, useMemo, useState } from 'react';
import { Input, InputNumber, Modal, Pagination, Popconfirm, Select, Table, Tag } from '@arco-design/web-react';
import { IconPlus, IconSearch } from '@arco-design/web-react/icon';
import { api, json, useRecords } from '../api.js';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import './order-list.css';
import './offcuts.css';

const count = new Intl.NumberFormat('zh-CN');
const volumeFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });
const statusLabels = { available: '可用', used: '已使用', scrapped: '已报废' };
const statusColors = { available: 'green', used: 'gray', scrapped: 'red' };
const normalize = (value) => String(value ?? '').normalize('NFKC').toLowerCase();
const volumeOf = (item) => item.length_mm * item.width_mm * item.height_mm * item.quantity / 1e9;
const sizeText = (item) => item.length_mm + ' × ' + item.width_mm + ' × ' + item.height_mm;

const emptyForm = { code: '', material: '', length_mm: 1000, width_mm: 1000, height_mm: 300, quantity: 1, note: '' };

function OffcutEditor({ visible, editing, onClose, onSaved }) {
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setError('');
    setForm(editing ? {
      code: editing.code, material: editing.material, length_mm: editing.length_mm, width_mm: editing.width_mm,
      height_mm: editing.height_mm, quantity: editing.quantity, note: editing.note || '',
    } : emptyForm);
  }, [visible, editing]);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));

  async function save() {
    if (!form.material.trim()) { setError('请填写材质'); return; }
    if (![form.length_mm, form.width_mm, form.height_mm].every((value) => Number(value) > 0)) {
      setError('长、宽、高必须大于 0'); return;
    }
    setBusy(true);
    setError('');
    const payload = {
      material: form.material.trim(), length_mm: Number(form.length_mm), width_mm: Number(form.width_mm),
      height_mm: Number(form.height_mm), quantity: Number(form.quantity) || 1, note: form.note.trim(),
    };
    try {
      if (editing) {
        await api('/mes/offcuts/' + editing.id, json('PUT', { ...payload, ...(form.code.trim() ? { code: form.code.trim() } : {}) }));
        onSaved(form.code.trim() || editing.code, '已保存修改');
      } else {
        const created = await api('/mes/offcuts', json('POST', { ...payload, code: form.code.trim() || null }));
        onSaved(created.code, '已登记入库');
      }
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={editing ? '编辑余料 ' + editing.code : '手动登记余料'} visible={visible} unmountOnExit
    style={{ width: 'min(640px, calc(100vw - 24px))' }} onCancel={() => { if (!busy) onClose(); }}
    onOk={save} confirmLoading={busy} okText={editing ? '保存修改' : '登记入库'} cancelText="取消">
    <Messages error={error} />
    <div className="offcut-form-grid">
      <label>余料编号<Input value={form.code} maxLength={100} placeholder="留空自动生成，如 REM-20261224-001"
        onChange={set('code')} /></label>
      <label>材质<Input value={form.material} maxLength={100} placeholder="例如 45D" onChange={set('material')} /></label>
      <label>长 (mm)<InputNumber value={form.length_mm} min={1} max={100000} precision={0} onChange={set('length_mm')} /></label>
      <label>宽 (mm)<InputNumber value={form.width_mm} min={1} max={100000} precision={0} onChange={set('width_mm')} /></label>
      <label>高 (mm)<InputNumber value={form.height_mm} min={1} max={100000} precision={0} onChange={set('height_mm')} /></label>
      <label>块数<InputNumber value={form.quantity} min={editing ? 0 : 1} max={10000} precision={0} onChange={set('quantity')} /></label>
      <label className="offcut-form-wide">备注<Input value={form.note} maxLength={1000} onChange={set('note')} /></label>
    </div>
  </Modal>;
}

function CollectModal({ visible, onClose, onCollected, go }) {
  const [jobs, setJobs] = useState([]);
  const [jobId, setJobId] = useState();
  const [foamIndex, setFoamIndex] = useState();
  const [minDim, setMinDim] = useState(150);
  const [preview, setPreview] = useState(null);
  const [foamOptions, setFoamOptions] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setError('');
    setPreview(null);
    setFoamIndex(undefined);
    api('/nesting/jobs').then((rows) => {
      const done = rows.filter((row) => row.status === 'done');
      setJobs(done);
      setJobId((current) => (done.some((row) => row.id === current) ? current : done[0]?.id));
    }).catch((issue) => setError(issue.message));
  }, [visible]);

  useEffect(() => {
    if (!visible || !jobId) { setPreview(null); setFoamOptions([]); return; }
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({ job_id: String(jobId), min_dim: String(minDim || 150) });
    const timer = setTimeout(() => {
      api('/mes/offcuts/preview?' + params, { signal: controller.signal }).then((data) => {
        if (!controller.signal.aborted) { setPreview(data); setFoamOptions(data.foams); setError(''); }
      }).catch((issue) => {
        if (!controller.signal.aborted) { setPreview(null); setError(issue.message); }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [visible, jobId, foamIndex, minDim]);

  const shownFoams = (preview?.foams ?? []).filter((foam) => foamIndex == null || foam.foam_index === foamIndex);
  const rows = shownFoams.flatMap((foam) => {
    const list = foam.already_collected ? foam.collected_offcuts.map((item) => ({ ...item, collected: true })) : foam.offcuts;
    if (!list.length) return [{ key: 'f' + foam.foam_index, foam, empty: true }];
    return list.map((item, index) => ({ key: foam.foam_index + '-' + index, foam, item }));
  });
  const pending = shownFoams.filter((foam) => !foam.already_collected);
  const pendingCount = pending.reduce((sum, foam) => sum + foam.offcuts.reduce((n, item) => n + item.quantity, 0), 0);

  async function collect() {
    setBusy(true);
    setError('');
    try {
      const result = await api('/mes/offcuts/collect', json('POST', {
        job_id: jobId, foam_index: foamIndex ?? null, min_dim: minDim || 150,
      }));
      onCollected(result);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="收集排料余料" visible={visible} unmountOnExit
    style={{ width: 'min(860px, calc(100vw - 24px))' }} onCancel={() => { if (!busy) onClose(); }}
    footer={<>
      <ActionButton type="button" className="secondary" disabled={busy} onClick={onClose}>取消</ActionButton>
      <ActionButton type="button" loading={busy} disabled={busy || !preview || !pending.length || !pendingCount}
        onClick={collect}>确认收集入库{pendingCount ? '（' + pendingCount + ' 块）' : ''}</ActionButton>
    </>}>
    <Messages error={error} />
    <div className="offcut-form-grid offcut-collect-controls">
      <label>排料任务<Select value={jobId} placeholder={jobs.length ? '选择已完成的排料任务' : '暂无已完成的排料任务'}
        onChange={(value) => { setJobId(value); setFoamIndex(undefined); }} showSearch>
        {jobs.map((job) => <Select.Option key={job.id} value={job.id}>
          排料 #{job.id} · 批次 #{job.batch_id} · {job.mode}{job.checked_at ? ' · 已核对' : ''}
        </Select.Option>)}
      </Select></label>
      <label>泡体<Select value={foamIndex ?? 'all'} onChange={(value) => setFoamIndex(value === 'all' ? undefined : value)}>
        <Select.Option value="all">全部泡体</Select.Option>
        {foamOptions.map((foam) => <Select.Option key={foam.foam_index} value={foam.foam_index}>
          第 {foam.foam_index + 1} 块 · {foam.stock_code}
        </Select.Option>)}
      </Select></label>
      <label>最小余料尺寸 (mm)<InputNumber value={minDim} min={1} max={100000} precision={0}
        onChange={(value) => setMinDim(value || 150)} /></label>
    </div>
    <p className="offcut-hint">余料长、宽、高均须达到最小尺寸，每块泡体只能收集一次。</p>
    {shownFoams.length > 0 && shownFoams.every((foam) => foam.already_collected) && <Messages message="该排料任务的余料已收集入库，不会重复登记。" />}
    <Table rowKey="key" size="small" pagination={false} loading={loading} data={rows} scroll={{ x: 640 }}
      noDataElement={<span>暂无可预览的泡体</span>}
      columns={[
        { title: '泡体', width: 170, render: (_, row) => <>第 {row.foam.foam_index + 1} 块 · {row.foam.stock_code}
          <Tag size="small" color={row.foam.stock_source === 'offcut' ? 'orange' : 'arcoblue'} style={{ marginInlineStart: 6 }}>
            {row.foam.stock_source === 'offcut' ? '余料库' : '原泡库'}</Tag></> },
        { title: '材质', width: 80, render: (_, row) => row.item?.material ?? row.foam.material },
        { title: '余料尺寸 (mm)', width: 170, render: (_, row) => row.empty ? '—' : sizeText(row.item) },
        { title: '块数', width: 70, align: 'right', render: (_, row) => row.empty ? '—' : row.item.quantity },
        { title: '类型 / 编号', render: (_, row) => row.empty
          ? (row.foam.already_collected ? '已收集，无可入库余料' : '没有达到最小尺寸的余料')
          : row.item.collected ? row.item.code : (row.item.kind_labels || []).join('、') },
        { title: '状态', width: 90, render: (_, row) => row.foam.already_collected
          ? <Tag color="gray">已收集</Tag> : <Tag color="green">待收集</Tag> },
      ]} />
  </Modal>;
}

export function Offcuts({ active, go, handoff }) {
  const [offcuts, loadError, refresh, loaded] = useRecords('/mes/offcuts', active);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [material, setMaterial] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [collectOpen, setCollectOpen] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (handoff?.page !== 'offcuts') return;
    refresh();
    if (handoff.jobId) setQuery('#' + handoff.jobId);
  }, [handoff]);

  const materials = useMemo(() => [...new Set(offcuts.map((item) => item.material))].sort(), [offcuts]);
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const filtered = offcuts.filter((item) => {
    if (status !== 'all' && item.status !== status) return false;
    if (material !== 'all' && item.material !== material) return false;
    const text = normalize([item.code, item.material, item.note, item.source_stock_code,
      item.source_job_id ? '排料 #' + item.source_job_id + ' #' + item.source_job_id : ''].join(' '));
    return terms.every((term) => text.includes(term));
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const available = offcuts.filter((item) => item.status === 'available');
  const kpis = [
    ['可用余料块数', count.format(available.reduce((sum, item) => sum + item.quantity, 0)), available.length + ' 条余料记录'],
    ['可用总体积', volumeFormat.format(available.reduce((sum, item) => sum + volumeOf(item), 0)) + ' m³'],
    ['已复用块数', count.format(offcuts.filter((item) => item.status === 'used' || item.used_job_id).length)],
    ['覆盖材质数', count.format(new Set(available.map((item) => item.material)).size)],
  ];

  async function update(item, patch, text) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/mes/offcuts/' + item.id, json('PUT', patch));
      setMessage(item.code + ' ' + text);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(item) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/mes/offcuts/' + item.id, { method: 'DELETE' });
      setMessage(item.code + ' 已删除');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section order-list-page offcuts-page">
    <SectionHeader title="余料管理">
      <div className="offcut-header-actions">
        <ActionButton type="button" className="secondary" onClick={() => { setError(''); setCollectOpen(true); }}>从排料任务收集余料</ActionButton>
        <ActionButton type="button" icon={<IconPlus />} onClick={() => { setEditing(null); setEditorOpen(true); }}>手动登记余料</ActionButton>
      </div>
    </SectionHeader>
    <Messages error={loadError || error} message={message} />
    <div className="mes-kpi-grid offcut-kpis">
      {kpis.map(([label, value, sub]) => <div className="mes-kpi-card" key={label}>
        <span className="mes-kpi-label">{label}</span>
        <span className="mes-kpi-value">{loaded ? value : '-'}</span>
        {sub && <span className="mes-kpi-sub">{sub}</span>}
      </div>)}
    </div>
    <div className="order-grid">
      <div className="order-grid-toolbar">
        <Input aria-label="搜索余料" placeholder="搜索余料编号、材质或来源排料" prefix={<IconSearch />}
          allowClear value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
        <Select aria-label="状态筛选" value={status} style={{ width: 130 }} onChange={(value) => { setStatus(value); setPage(1); }}>
          <Select.Option value="all">全部状态</Select.Option>
          {Object.entries(statusLabels).map(([key, label]) => <Select.Option key={key} value={key}>{label}</Select.Option>)}
        </Select>
        <Select aria-label="材质筛选" value={material} style={{ width: 140 }} onChange={(value) => { setMaterial(value); setPage(1); }}>
          <Select.Option value="all">全部材质</Select.Option>
          {materials.map((item) => <Select.Option key={item} value={item}>{item}</Select.Option>)}
        </Select>
        <ActionButton type="button" className="secondary" size="small" onClick={() => {
          setQuery(''); setStatus('all'); setMaterial('all'); setPage(1);
        }}>重置</ActionButton>
      </div>
      <Table className="order-list-table" rowKey="id" data={filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)}
        loading={!loaded && !loadError} pagination={false} size="small" bordered={false} scroll={{ x: 1100 }}
        rowClassName={() => 'order-batch-row'} noDataElement={<span>{loaded ? '暂无余料' : '正在读取余料…'}</span>}
        columns={[
          { title: '余料编号', dataIndex: 'code', width: 170, render: (value) => <strong className="order-batch-label">{value}</strong> },
          { title: '材质', dataIndex: 'material', width: 90 },
          { title: '长 × 宽 × 高 (mm)', width: 170, render: (_, item) => sizeText(item) },
          { title: '块数', dataIndex: 'quantity', align: 'right', width: 70, render: (value) => count.format(value) },
          { title: '体积 (m³)', align: 'right', width: 100, render: (_, item) => volumeFormat.format(volumeOf(item)) },
          { title: '状态', dataIndex: 'status', width: 90, render: (value) => <Tag color={statusColors[value]}>{statusLabels[value] ?? value}</Tag> },
          { title: '来源', width: 190, render: (_, item) => item.source_job_id
            ? <button type="button" className="routing-step" onClick={() => go?.('nesting', { batchId: item.source_batch_id, jobId: item.source_job_id })}>
              排料 #{item.source_job_id} · 第 {(item.source_foam_index ?? 0) + 1} 块{item.source_stock_code ? ' · ' + item.source_stock_code : ''}
            </button>
            : <span>手动登记</span> },
          { title: '使用情况', width: 110, render: (_, item) => item.used_job_id ? '排料 #' + item.used_job_id : '—' },
          { title: '备注', dataIndex: 'note', width: 200, render: (value) => value || '—' },
          { title: '操作', width: 210, fixed: 'right', render: (_, item) => <div className="actions offcut-row-actions">
            <ActionButton type="button" className="secondary" size="mini" disabled={busy}
              onClick={() => { setEditing(item); setEditorOpen(true); }}>编辑</ActionButton>
            {item.status === 'scrapped'
              ? <ActionButton type="button" className="secondary" size="mini" disabled={busy}
                onClick={() => update(item, { status: 'available' }, '已恢复可用')}>恢复可用</ActionButton>
              : <ActionButton type="button" className="secondary" size="mini" disabled={busy || item.status === 'used'}
                onClick={() => update(item, { status: 'scrapped' }, '已标记报废')}>标记报废</ActionButton>}
            <Popconfirm title={'删除余料 ' + item.code + '？'} onOk={() => remove(item)} okText="删除" cancelText="取消">
              <ActionButton type="button" className="secondary" size="mini" disabled={busy}>删除</ActionButton>
            </Popconfirm>
          </div> },
        ]} />
      <footer className="order-grid-footer" aria-label="余料管理分页">
        <Pagination total={filtered.length} pageSize={pageSize} current={currentPage}
          size="small" sizeCanChange pageSizeChangeResetCurrent sizeOptions={[10, 20, 50]} showJumper
          showTotal={(total) => '共 ' + count.format(total) + ' 条'}
          onChange={(next, size) => { setPage(next); if (size && size !== pageSize) setPageSize(size); }} />
      </footer>
    </div>
    <OffcutEditor visible={editorOpen} editing={editing} onClose={() => setEditorOpen(false)}
      onSaved={(code, text) => { setEditorOpen(false); setMessage(code + ' ' + text); refresh(); }} />
    <CollectModal visible={collectOpen} go={go} onClose={() => setCollectOpen(false)} onCollected={(result) => {
      setCollectOpen(false);
      setMessage(result.already_collected ? '该排料任务的余料此前已收集入库'
        : '已收集 ' + result.created_count + ' 块余料入库');
      refresh();
    }} />
  </section>;
}
