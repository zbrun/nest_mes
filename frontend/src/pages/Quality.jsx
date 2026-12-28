import { useViewState } from '../view-state.js';
import { useEffect, useState } from 'react';
import { Button, Tabs, Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { DataTable, Messages, SectionHeader } from '../ui.jsx';

const QA_RESULT = {
  pass: { text: '合格', color: 'green' },
  rework: { text: '返工', color: 'orange' },
  scrap: { text: '报废', color: 'red' },
};

export function Quality({ active, go, handoff }) {
  const [data, loadError, refresh] = useRecords('/mes/quality', active);
  const [workOrders] = useRecords('/mes/work-orders', active);
  const [tab, setTab] = useViewState('qualityTab', 'qa', ['qa', 'st']);
  const [form, setForm] = useState({
    work_order_id: '',
    serial_no: '',
    result: 'pass',
    reason: '',
    inspector: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (handoff?.page === 'quality' && handoff.workOrderId) {
      setForm((cur) => ({ ...cur, work_order_id: String(handoff.workOrderId) }));
    }
  }, [handoff]);

  async function submitRecord(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      if (!form.work_order_id) throw new Error('请选择关联生产工单');
      await api('/mes/quality', json('POST', {
        work_order_id: Number(form.work_order_id),
        serial_no: form.serial_no,
        result: form.result,
        reason: form.reason,
        inspector: form.inspector,
      }));
      setMessage('已录入质检记录');
      setForm((cur) => ({ ...cur, serial_no: '', reason: '' }));
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setSaving(false);
    }
  }

  const summary = data?.summary || {
    qa_pass: 0, qa_rework: 0, qa_scrap: 0, st_good: 0, st_defect: 0,
    total_pass: 0, total_defect: 0, yield_rate: 1,
  };
  const yieldPct = Math.round((summary.yield_rate || 0) * 1000) / 10;

  return (
    <section className="report-section">
      <SectionHeader title="质量管控">
        <Button type="secondary" onClick={refresh}>刷新</Button>
      </SectionHeader>

      <Messages error={error || loadError} message={message} />

      <div className="mes-kpi-grid">
        <div className="mes-kpi-card">
          <span className="mes-kpi-label">综合合格率</span>
          <span className="mes-kpi-value">{yieldPct}%</span>
        </div>
        <div className="mes-kpi-card">
          <span className="mes-kpi-label">合格件数</span>
          <span className="mes-kpi-value">{summary.total_pass}</span>
          <span className="mes-kpi-sub">质检合格 {summary.qa_pass} · 产线合格 {summary.st_good}</span>
        </div>
        <div className="mes-kpi-card">
          <span className="mes-kpi-label">不良 / 异常件数</span>
          <span className="mes-kpi-value">{summary.total_defect}</span>
          <span className="mes-kpi-sub">返工 {summary.qa_rework} · 报废 {summary.qa_scrap} · 产线不良 {summary.st_defect}</span>
        </div>
      </div>

      <form className="mes-card" onSubmit={submitRecord}>
        <div className="mes-card-header">
          <h2 className="mes-card-title">工单质检</h2>
          <Button type="primary" htmlType="submit" loading={saving}>提交质检</Button>
        </div>
        <div className="mes-form-grid">
          <div className="mes-form-field">
            <label>生产工单 *</label>
            <select
              value={form.work_order_id}
              onChange={(e) => setForm({ ...form, work_order_id: e.target.value })}
            >
              <option value="">请选择工单…</option>
              {workOrders.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.number} · {w.product_code} × {w.quantity}
                </option>
              ))}
            </select>
          </div>
          <div className="mes-form-field">
            <label>序列号 / 批次号</label>
            <input
              value={form.serial_no}
              onChange={(e) => setForm({ ...form, serial_no: e.target.value })}
              placeholder="如 SN-20261224-01"
            />
          </div>
          <div className="mes-form-field">
            <label>检验结果 *</label>
            <select value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })}>
              <option value="pass">合格</option>
              <option value="rework">返工</option>
              <option value="scrap">报废</option>
            </select>
          </div>
          <div className="mes-form-field">
            <label>质检员</label>
            <input
              value={form.inspector}
              onChange={(e) => setForm({ ...form, inspector: e.target.value })}
              placeholder="如 王工"
            />
          </div>
          <div className="mes-form-field" style={{ gridColumn: '1 / -1' }}>
            <label>不良原因 / 备注（返工或报废必填）</label>
            <input
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="如 尺寸偏差 +3mm、边缘毛刺等"
            />
          </div>
        </div>
      </form>

      <Tabs activeTab={tab} onChange={setTab}>
        <Tabs.TabPane key="qa" title={'人工质检记录 (' + (data?.qa_records?.length || 0) + ')'}>
          <DataTable
            headers={['工单号', '产品', '序列号', '结果', '原因 / 备注', '质检员', '时间', '操作']}
            rows={(data?.qa_records || []).map((r) => {
              const info = QA_RESULT[r.result] || { text: r.result, color: 'gray' };
              return [
                r.work_order_number,
                r.product_code,
                r.serial_no || '-',
                <Tag color={info.color}>{info.text}</Tag>,
                r.reason || '-',
                r.inspector || '-',
                r.created_at,
                <Button type="secondary" size="mini" onClick={() => go('workorders', { workOrderId: r.work_order_id })}>
                  查看工单
                </Button>,
              ];
            })}
          />
        </Tabs.TabPane>

        <Tabs.TabPane key="st" title={'产线切割报工明细 (' + (data?.production_events?.length || 0) + ')'}>
          <DataTable
            headers={['批次', '工件号', '产线', '工序', '状态', '合格数', '不良数', '操作员', '备注', '时间']}
            rows={(data?.production_events || []).map((ev) => [
              <Tag color="teal">#{ev.batch_id}</Tag>,
              ev.workpiece,
              ev.line_name,
              ev.action + ' · ' + ev.target,
              <Tag color={ev.status === 'completed' ? 'green' : 'red'}>{ev.status === 'completed' ? '完工' : '异常'}</Tag>,
              ev.good_qty ?? '-',
              ev.defect_qty > 0 ? <Tag color="red">{ev.defect_qty}</Tag> : 0,
              ev.operator,
              ev.note || '-',
              ev.created,
            ])}
          />
        </Tabs.TabPane>
      </Tabs>
    </section>
  );
}
