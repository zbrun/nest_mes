import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { DataTable, Messages, SectionHeader } from '../ui.jsx';
import { scheduleRange } from './scheduling.js';

const COLUMNS = [
  { key: 'entered', label: '已建单', color: 'gray' },
  { key: 'allocated', label: '已配料', color: 'arcoblue' },
  { key: 'issued', label: '已发料', color: 'cyan' },
  { key: 'in_progress', label: '生产中', color: 'orange' },
  { key: 'qa', label: '待质检', color: 'purple' },
  { key: 'complete', label: '已完成', color: 'green' },
];

const STATUS_MAP = Object.fromEntries(COLUMNS.map((c) => [c.key, c]));

export function WorkOrders({ active, go, handoff }) {
  const [workOrders, loadError, refresh] = useRecords('/mes/work-orders', active);
  const [products] = useRecords('/mes/products', active);
  const [viewMode, setViewMode] = useState('kanban');
  const [batchFilter, setBatchFilter] = useState(null);
  const visibleOrders = batchFilter ? workOrders.filter(wo => wo.batch_id === batchFilter) : workOrders;
  const [selectedId, setSelectedId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [editMeta, setEditMeta] = useState({ technician: '', workstation: '', due_date: '' });
  const [forceSkip, setForceSkip] = useState(false);
  const [showForceBox, setShowForceBox] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ product_code: '', quantity: 4, technician: '', workstation: '', due_date: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function loadDetail(id) {
    if (!id) {
      setSelectedDetail(null);
      return;
    }
    try {
      const data = await api('/mes/work-orders/' + id);
      setSelectedDetail(data);
      setEditMeta({
        technician: data.technician || '',
        workstation: data.workstation || '',
        due_date: data.due_date || '',
      });
    } catch (issue) {
      setError(issue.message);
    }
  }

  useEffect(() => {
    if (handoff?.page === 'workorders') {
      setBatchFilter(handoff.batchId || null);
      if (handoff.batchId) {
        setSelectedId(null);
        setSelectedDetail(null);
      }
    }
    if (handoff?.page === 'workorders' && handoff.workOrderId) {
      setSelectedId(handoff.workOrderId);
      loadDetail(handoff.workOrderId);
      refresh();
    }
  }, [handoff]);

  useEffect(() => {
    if (active && selectedId) {
      loadDetail(selectedId);
    }
  }, [active, selectedId]);

  function selectWo(wo) {
    setSelectedId(wo.id);
    setForceSkip(false);
    setShowForceBox(false);
    setError('');
    setMessage('');
    loadDetail(wo.id);
  }

  async function pushToNesting(wo) {
    setBusy('push');
    setError('');
    setMessage('');
    try {
      const res = await api('/mes/work-orders/' + wo.id + '/push-nesting', { method: 'POST' });
      setMessage('工单 ' + wo.number + ' 已推送到 3D 排料（批次 #' + res.batch_id + '）');
      setSelectedDetail(res.work_order);
      refresh();
      go('nesting', { batchId: res.batch_id });
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy('');
    }
  }

  async function quickAddMissingStock(material) {
    setBusy('stock-' + material);
    setError('');
    try {
      const safeCode = 'AUTO-' + material.replace(/[^A-Za-z0-9_-]/g, '') + '-L1';
      await api('/stock', json('PUT', {
        code: safeCode,
        material,
        kind: 'long',
        length_mm: 2000,
        width_mm: 1500,
        height_mm: 1000,
        quantity: 5,
      }));
      setMessage('已补充 ' + material + ' 标准长泡 5 块（2000×1500×1000 mm）');
      await loadDetail(selectedId);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy('');
    }
  }

  async function saveMeta() {
    if (!selectedDetail) return;
    setBusy('meta');
    setError('');
    setMessage('');
    try {
      const updated = await api('/mes/work-orders/' + selectedDetail.id, json('PATCH', editMeta));
      setSelectedDetail(updated);
      setMessage('已保存工单负责人与排期信息');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy('');
    }
  }

  async function transitionStatus(nextStatus) {
    if (!selectedDetail) return;
    setBusy('status-' + nextStatus);
    setError('');
    setMessage('');
    try {
      const updated = await api('/mes/work-orders/' + selectedDetail.id, json('PATCH', {
        status: nextStatus,
        force_skip_foam: forceSkip,
      }));
      setSelectedDetail(updated);
      setForceSkip(false);
      setMessage('工单状态已更新为「' + (STATUS_MAP[nextStatus]?.label || nextStatus) + '」');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy('');
    }
  }

  async function submitNewWo() {
    setBusy('create');
    setError('');
    setMessage('');
    try {
      const wo = await api('/mes/work-orders', json('POST', {
        ...createForm,
        quantity: Number(createForm.quantity) || 1,
      }));
      setCreateOpen(false);
      setMessage('已新建工单 ' + wo.number);
      refresh();
      selectWo(wo);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy('');
    }
  }

  function renderWizard(wo) {
    const prog = wo.progress;
    const hasBatch = Boolean(wo.batch_id);
    const scheduleOrder = !hasBatch && wo.customer_order_id;
    const prepare = () => scheduleOrder ? go('schedule', { orderId: wo.customer_order_id }) : pushToNesting(wo);
    const missing = prog?.missing_materials || [];
    const job = prog?.latest_job;
    const nestDone = Boolean(job?.checked);
    const routeDone = (prog?.routing_plan_count || 0) > 0;
    const tasks = prog?.tasks || { total: 0, completed: 0, running: 0 };
    const prodDone = prog?.production_complete;
    const qaDone = wo.status === 'complete';

    const created = { title: '创建工单', desc: wo.number, done: true };
    const batch = wo.schedule ? {
      title: '订单排产',
      desc: wo.schedule.lineName + (wo.schedule.days ? ' · ' + wo.schedule.days + ' 天' : ''),
      done: true,
      onClick: () => go('schedule', { batchId: wo.batch_id }),
    } : {
      title: wo.customer_orders?.length ? '生产批次' : '推送排料',
      desc: hasBatch ? '批次 #' + wo.batch_id : scheduleOrder ? '待排产' : '待推送',
      done: hasBatch,
      active: !hasBatch,
      onClick: hasBatch ? () => go('nesting', { batchId: wo.batch_id }) : prepare,
    };
    const steps = [
      { num: 1, ...(wo.schedule ? batch : created) },
      { num: 2, ...(wo.schedule ? created : batch) },
      {
        num: 3,
        title: '3D 排料确认',
        desc: nestDone
          ? '利用率 ' + Math.round((job.utilization || 0) * 1000) / 10 + '%'
          : missing.length
            ? '缺原泡：' + missing.join('、')
            : job
              ? '待核对'
              : '待计算排料',
        done: nestDone,
        active: hasBatch && !nestDone,
        onClick: hasBatch ? () => go('nesting', { batchId: wo.batch_id }) : null,
      },
      {
        num: 4,
        title: '静态任务',
        desc: routeDone ? '工序版本 ' + prog.routing_plan_count : '待编排',
        done: routeDone,
        active: nestDone && !routeDone,
        onClick: hasBatch ? () => go('routing', { batchId: wo.batch_id, jobId: job?.job_id, foamIndex: 0, lineView: true }) : null,
      },
      {
        num: 5,
        title: '生产执行',
        desc: !tasks.total ? '待下发' : tasks.pending === tasks.total ? '已下达 · 待开工' :
          '合格 ' + tasks.good_qty + '/' + prog.total_demand_qty + ' 件',
        done: prodDone,
        active: routeDone && !prodDone,
        onClick: hasBatch ? () => go('production', { batchId: wo.batch_id }) : null,
      },
      {
        num: 6,
        title: '质检完工',
        desc: qaDone ? '已完工入库' : wo.status === 'qa' ? '待确认' : '待质检',
        done: qaDone,
        active: prodDone && !qaDone,
        onClick: () => go('quality', { workOrderId: wo.id }),
      },
    ];

    let primaryBtn = null;
    if (!hasBatch) {
      primaryBtn = (
        <Button type="primary" loading={busy === 'push'} onClick={prepare}>
          {scheduleOrder ? '排产' : '推送排料'}
        </Button>
      );
    } else if (missing.length > 0) {
      primaryBtn = (
        <Button
          type="primary"
          loading={busy === 'stock-' + missing[0]}
          onClick={() => quickAddMissingStock(missing[0])}
        >
          补充 {missing[0]} 标准长泡
        </Button>
      );
    } else if (!nestDone) {
      primaryBtn = (
        <Button type="primary" onClick={() => go('nesting', { batchId: wo.batch_id })}>
          排料与核对
        </Button>
      );
    } else if (!routeDone) {
      primaryBtn = (
        <Button type="primary" onClick={() => go('routing', { batchId: wo.batch_id, jobId: job?.job_id, foamIndex: 0, lineView: true })}>
          生成静态任务
        </Button>
      );
    } else if (!prodDone) {
      primaryBtn = (
        <Button type="primary" onClick={() => go('production', { batchId: wo.batch_id })}>
          生产执行
        </Button>
      );
    } else if (!qaDone) {
      primaryBtn = (
        <Button type="primary" loading={busy === 'status-complete'} onClick={() => transitionStatus('complete')}>
          确认质检合格并完工
        </Button>
      );
    }

    return (
      <div className="mes-wizard-box">
        <div className="mes-wizard-top">
          <div className="mes-toolbar-group">
            <h2 className="mes-card-title">工单 {wo.number}</h2>
            <Tag color={STATUS_MAP[wo.status]?.color || 'gray'}>{STATUS_MAP[wo.status]?.label || wo.status}</Tag>
            {wo.schedule && <Tag>{scheduleRange(wo.schedule)}</Tag>}
            {wo.product && (
              <Tag color="teal">
                {wo.product.code} {wo.product.name} · {wo.product.foam_material} {wo.product.length_mm}×{wo.product.width_mm}×{wo.product.height_mm} mm × {wo.quantity}
              </Tag>
            )}
          </div>
          <div className="mes-toolbar-group">
            {primaryBtn}
            <Button type="secondary" size="small" onClick={() => loadDetail(wo.id)}>同步状态</Button>
            <Button type="text" size="small" onClick={() => { setSelectedId(null); setSelectedDetail(null); }}>关闭详情</Button>
          </div>
        </div>

        <div className="mes-wizard-steps">
          {steps.map((s) => {
            const Step = s.onClick ? 'button' : 'div';
            return <Step key={s.num} type={s.onClick ? 'button' : undefined}
              className={'mes-wizard-step' + (s.done ? ' done' : '') + (s.active ? ' active' : '')}
              aria-current={s.active ? 'step' : undefined} onClick={s.onClick}>
              <span className="mes-wizard-step-num">{s.done ? '✓' : s.num}</span>
              <span className="mes-wizard-step-title">{s.title}</span>
              <span className="mes-wizard-step-desc">{s.desc}</span>
            </Step>;
          })}
        </div>

        {missing.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <Alert
              type="warning"
              content={
                <span>
                  批次 #{wo.batch_id} 缺少原泡 <strong>{missing.join('、')}</strong>
                </span>
              }
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="report-section">
      <SectionHeader title="生产工单">
        <div className="mes-toolbar-group">
          {batchFilter && <Button size="small" onClick={() => setBatchFilter(null)}>批次 #{batchFilter} · 查看全部</Button>}
          <Button type={viewMode === 'kanban' ? 'primary' : 'secondary'} size="small" onClick={() => setViewMode('kanban')}>
            看板
          </Button>
          <Button type={viewMode === 'list' ? 'primary' : 'secondary'} size="small" onClick={() => setViewMode('list')}>
            列表
          </Button>
          <Button
            type="primary"
            onClick={() => {
              const fp = products.find((p) => p.kind === 'finished') || products[0];
              setCreateForm({ product_code: fp?.code || '', quantity: 4, technician: '', workstation: '', due_date: '' });
              setCreateOpen(true);
            }}
          >
            新建独立工单
          </Button>
          <Button type="secondary" onClick={refresh}>刷新</Button>
        </div>
      </SectionHeader>

      <Messages error={error || loadError} message={message} />

      {selectedDetail && (
        <>
          {selectedDetail.is_foam ? (
            renderWizard(selectedDetail)
          ) : (
            <div className="mes-card">
              <div className="mes-card-header">
                <div className="mes-toolbar-group">
                  <h2 className="mes-card-title">工单详情 · {selectedDetail.number}</h2>
                  <Tag color={STATUS_MAP[selectedDetail.status]?.color}>{STATUS_MAP[selectedDetail.status]?.label}</Tag>
                </div>
                <Button type="text" size="small" onClick={() => { setSelectedId(null); setSelectedDetail(null); }}>关闭详情</Button>
              </div>
            </div>
          )}

          <div className="mes-card">
            <div className="mes-card-header">
              <h3 className="mes-card-title">工单执行</h3>
              <div className="mes-toolbar-group">
                {selectedDetail.customer_orders?.map((order) => (
                  <Button key={order.id} type="secondary" size="mini"
                    onClick={() => go('orders', { orderId: order.id, orderNumber: order.number })}>
                    {order.number} · {order.customer} × {order.quantity}
                  </Button>
                ))}
                <Button type="secondary" size="mini" onClick={() => go('quality', { workOrderId: selectedDetail.id })}>
                  录入质检 ({selectedDetail.quality_records?.length || 0})
                </Button>
                <Button type="secondary" size="mini" onClick={() => go('traceability', { query: selectedDetail.number })}>
                  全链路追溯
                </Button>
              </div>
            </div>

            <div className="mes-form-grid" style={{ marginBottom: 12 }}>
              <div className="mes-form-field">
                <label>操作员 / 负责人</label>
                <input
                  value={editMeta.technician}
                  onChange={(e) => setEditMeta({ ...editMeta, technician: e.target.value })}
                  placeholder="如 张师傅"
                />
              </div>
              <div className="mes-form-field">
                <label>指定工位 / 产线</label>
                <input
                  value={editMeta.workstation}
                  onChange={(e) => setEditMeta({ ...editMeta, workstation: e.target.value })}
                  placeholder="如 LINE-1"
                />
              </div>
              <div className="mes-form-field">
                <label>计划交期</label>
                <input
                  type="date"
                  value={editMeta.due_date}
                  onChange={(e) => setEditMeta({ ...editMeta, due_date: e.target.value })}
                />
              </div>
              <div className="mes-form-field" style={{ justifyContent: 'flex-end' }}>
                <Button type="secondary" loading={busy === 'meta'} onClick={saveMeta}>保存修改</Button>
              </div>
            </div>

            <div className="mes-toolbar" style={{ marginBottom: 0 }}>
              <div className="mes-toolbar-group">
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>手动切换状态：</span>
                {COLUMNS.map((col) => (
                  <Button
                    key={col.key}
                    size="mini"
                    type={selectedDetail.status === col.key ? 'primary' : 'secondary'}
                    disabled={selectedDetail.status === col.key}
                    loading={busy === 'status-' + col.key}
                    onClick={() => transitionStatus(col.key)}
                  >
                    {col.label}
                  </Button>
                ))}
              </div>
              {selectedDetail.is_foam && (
                <div>
                  <Button type="text" size="mini" onClick={() => setShowForceBox((v) => !v)}>
                    {showForceBox ? '收起应急选项' : '人工强制跳过排料（应急）'}
                  </Button>
                  {showForceBox && (
                    <label style={{ marginLeft: 8, fontSize: 12, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={forceSkip}
                        onChange={(e) => setForceSkip(e.target.checked)}
                        style={{ marginRight: 4 }}
                      />
                      允许跳过海绵切割校验进入待质检/完工
                    </label>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {viewMode === 'kanban' ? (
        <div className="mes-kanban">
          {COLUMNS.map((col) => {
            const list = visibleOrders.filter((w) => w.status === col.key);
            return (
              <div key={col.key} className="mes-kanban-col">
                <div className="mes-kanban-col-head">
                  <span>{col.label}</span>
                  <Tag size="small" color={col.color}>{list.length}</Tag>
                </div>
                {list.map((wo) => (
                  <div
                    key={wo.id}
                    className={'mes-wo-card' + (selectedId === wo.id ? ' selected' : '')}
                    role="button" tabIndex={0} aria-pressed={selectedId === wo.id}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        selectWo(wo);
                      }
                    }}
                    onClick={() => selectWo(wo)}
                  >
                    <div className="mes-wo-card-num">{wo.number}</div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {wo.product_code} · {wo.product?.name || ''}
                    </div>
                    {wo.product?.foam_material && (
                      <div className="mes-wo-card-meta">
                        {wo.product.foam_material} · {wo.product.length_mm}×{wo.product.width_mm}×{wo.product.height_mm} mm
                      </div>
                    )}
                    <div className="mes-wo-card-meta">
                      {wo.quantity} 件{wo.schedule?.days && ' · 工期 ' + wo.schedule.days + ' 天'}{wo.due_date && ' · 交期 ' + wo.due_date}
                    </div>
                    <div className="mes-toolbar-group" style={{ marginTop: 2 }}>
                      {wo.batch_id ? <Tag size="small" color="teal">批次 #{wo.batch_id}</Tag> : <Tag size="small">未排料</Tag>}
                      {!!wo.customer_orders?.length && <Tag size="small">{wo.customer_orders.length === 1
                        ? wo.customer_orders[0].number : wo.customer_orders.length + ' 张客户订单'}</Tag>}
                    </div>
                  </div>
                ))}
                {list.length === 0 && (
                  <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center', padding: '18px 0' }}>暂无</div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <DataTable
          headers={['工单号', '关联客户订单', '产品与规格', '数量', '工期', '状态', '排料批次', '负责人', '交期', '操作']}
          rows={visibleOrders.map((wo) => {
            const st = STATUS_MAP[wo.status] || { label: wo.status, color: 'gray' };
            return [
              wo.number,
              wo.customer_orders?.map((o) => o.number + ' × ' + o.quantity).join('、') || '-',
              wo.product_code + (wo.product?.foam_material ? ' (' + wo.product.foam_material + ')' : ''),
              wo.quantity,
              wo.schedule?.days ? <span title={scheduleRange(wo.schedule)}>{wo.schedule.days} 天</span> : '—',
              <Tag color={st.color}>{st.label}</Tag>,
              wo.batch_id ? <Tag color="teal">#{wo.batch_id}</Tag> : '-',
              wo.technician || '-',
              wo.due_date || '-',
              <Button type="secondary" size="mini" onClick={() => selectWo(wo)}>打开向导</Button>,
            ];
          })}
        />
      )}

      <Modal
        title="新建独立工单"
        visible={createOpen}
        onOk={submitNewWo}
        confirmLoading={busy === 'create'}
        onCancel={() => setCreateOpen(false)}
      >
        <div className="mes-form-grid">
          <div className="mes-form-field">
            <label>产品 *</label>
            <select
              value={createForm.product_code}
              onChange={(e) => setCreateForm({ ...createForm, product_code: e.target.value })}
            >
              <option value="">请选择产品…</option>
              {products.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.code} · {p.name} {p.foam_material ? '(' + p.foam_material + ')' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="mes-form-field">
            <label>生产数量 *</label>
            <input
              type="number"
              min="1"
              value={createForm.quantity}
              onChange={(e) => setCreateForm({ ...createForm, quantity: e.target.value })}
            />
          </div>
          <div className="mes-form-field">
            <label>负责人</label>
            <input
              value={createForm.technician}
              onChange={(e) => setCreateForm({ ...createForm, technician: e.target.value })}
              placeholder="可选"
            />
          </div>
          <div className="mes-form-field">
            <label>计划交期</label>
            <input
              type="date"
              value={createForm.due_date}
              onChange={(e) => setCreateForm({ ...createForm, due_date: e.target.value })}
            />
          </div>
        </div>
      </Modal>
    </section>
  );
}
