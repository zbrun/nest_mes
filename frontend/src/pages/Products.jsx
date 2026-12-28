import { useState } from 'react';
import { Button, Input, Modal, Popconfirm, Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { DataTable, Messages, SectionHeader } from '../ui.jsx';

const KIND_LABELS = {
  finished: { text: '成品', color: 'green' },
  assembly: { text: '半成品/组件', color: 'arcoblue' },
  component: { text: '原料/原泡', color: 'orange' },
};

const EMPTY_FORM = {
  code: '',
  name: '',
  kind: 'finished',
  foam_material: '45D',
  length_mm: 600,
  width_mm: 500,
  height_mm: 100,
  unit_cost: 0,
  rrp: 0,
  free_stock: 0,
  bom: [],
};

export function Products({ active }) {
  const [products, loadError, refresh] = useRecords('/mes/products', active);
  const [kindFilter, setKindFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCode, setEditingCode] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const filtered = products.filter((p) => {
    if (kindFilter !== 'all' && p.kind !== kindFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.code.toLowerCase().includes(q) ||
      p.name.toLowerCase().includes(q) ||
      (p.foam_material || '').toLowerCase().includes(q)
    );
  });

  function openCreate() {
    setEditingCode(null);
    setForm({ ...EMPTY_FORM, bom: [] });
    setError('');
    setModalOpen(true);
  }

  function openEdit(prod) {
    setEditingCode(prod.code);
    setForm({
      code: prod.code,
      name: prod.name,
      kind: prod.kind,
      foam_material: prod.foam_material || '',
      length_mm: prod.length_mm || 0,
      width_mm: prod.width_mm || 0,
      height_mm: prod.height_mm || 0,
      unit_cost: prod.unit_cost || 0,
      rrp: prod.rrp || 0,
      free_stock: prod.free_stock || 0,
      bom: (prod.bom || []).map((b) => ({ ...b })),
    });
    setError('');
    setModalOpen(true);
  }

  async function saveProduct() {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = {
        ...form,
        length_mm: Number(form.length_mm) || 0,
        width_mm: Number(form.width_mm) || 0,
        height_mm: Number(form.height_mm) || 0,
        unit_cost: Number(form.unit_cost) || 0,
        rrp: Number(form.rrp) || 0,
        free_stock: Number(form.free_stock) || 0,
        bom: form.bom
          .filter((b) => b.code && b.code.trim())
          .map((b) => ({ code: b.code.trim(), name: (b.name || '').trim(), qty: Number(b.qty) || 1 })),
      };
      if (editingCode) {
        const { code, ...rest } = payload;
        await api('/mes/products/' + encodeURIComponent(editingCode), json('PUT', rest));
        setMessage('已更新产品 ' + editingCode);
      } else {
        await api('/mes/products', json('POST', payload));
        setMessage('已新建产品 ' + payload.code);
      }
      setModalOpen(false);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setSaving(false);
    }
  }

  async function removeProduct(code) {
    setError('');
    setMessage('');
    try {
      await api('/mes/products/' + encodeURIComponent(code), { method: 'DELETE' });
      setMessage('已删除产品 ' + code);
      refresh();
    } catch (issue) {
      setError(issue.message);
    }
  }

  function addBomRow() {
    setForm((cur) => ({ ...cur, bom: [...cur.bom, { code: '', name: '', qty: 1 }] }));
  }

  function updateBomRow(idx, key, value) {
    setForm((cur) => ({
      ...cur,
      bom: cur.bom.map((row, i) => (i === idx ? { ...row, [key]: value } : row)),
    }));
  }

  function removeBomRow(idx) {
    setForm((cur) => ({ ...cur, bom: cur.bom.filter((_, i) => i !== idx) }));
  }

  return (
    <section className="report-section">
      <SectionHeader title="产品目录">
        <Button type="primary" onClick={openCreate}>新建产品</Button>
      </SectionHeader>

      <Messages error={error || loadError} message={message} />

      <div className="mes-toolbar">
        <div className="mes-toolbar-group">
          {[['all', '全部'], ['finished', '成品'], ['assembly', '组件'], ['component', '原料/原泡']].map(([k, label]) => (
            <Button
              key={k}
              type={kindFilter === k ? 'primary' : 'secondary'}
              size="small"
              onClick={() => setKindFilter(k)}
            >
              {label}
            </Button>
          ))}
        </div>
        <Input
          style={{ width: 260 }}
          allowClear
          placeholder="搜索编码、名称或材质"
          value={search}
          onChange={setSearch}
        />
      </div>

      <DataTable
        headers={['产品编码', '产品名称', '类型', '海绵材质', '长 × 宽 × 高 (mm)', '参考成本 / 售价', '可用库存', 'BOM', '操作']}
        rows={filtered.map((p) => {
          const kindInfo = KIND_LABELS[p.kind] || { text: p.kind, color: 'gray' };
          const hasDims = p.length_mm > 0 && p.width_mm > 0 && p.height_mm > 0;
          return [
            p.code,
            p.name,
            <Tag color={kindInfo.color}>{kindInfo.text}</Tag>,
            p.foam_material ? p.foam_material : '-',
            hasDims ? p.length_mm + ' × ' + p.width_mm + ' × ' + p.height_mm : '-',
            '¥' + Number(p.unit_cost || 0).toFixed(2) + ' / ¥' + Number(p.rrp || 0).toFixed(2),
            p.free_stock,
            p.bom?.length ? p.bom.map((b) => b.code + '×' + b.qty).join('、') : '-',
            <div className="mes-toolbar-group">
              <Button type="secondary" size="mini" onClick={() => openEdit(p)}>编辑</Button>
              <Popconfirm title={'确认删除产品 ' + p.code + '？'} onOk={() => removeProduct(p.code)}>
                <Button status="danger" type="text" size="mini">删除</Button>
              </Popconfirm>
            </div>,
          ];
        })}
      />

      <Modal
        title={editingCode ? '编辑产品 · ' + editingCode : '新建海绵产品'}
        visible={modalOpen}
        onOk={saveProduct}
        confirmLoading={saving}
        onCancel={() => setModalOpen(false)}
        style={{ width: 640, maxWidth: '94vw' }}
      >
        <div className="mes-form-grid">
          <div className="mes-form-field">
            <label>产品编码 *</label>
            <input
              value={form.code}
              disabled={Boolean(editingCode)}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="如 FG2003"
            />
          </div>
          <div className="mes-form-field">
            <label>产品名称 *</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="如 高回弹海绵靠垫"
            />
          </div>
          <div className="mes-form-field">
            <label>产品类型</label>
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="finished">成品</option>
              <option value="assembly">半成品/组件</option>
              <option value="component">原料/原泡</option>
            </select>
          </div>
          <div className="mes-form-field">
            <label>海绵材质（如 45D / 50D）</label>
            <input
              value={form.foam_material}
              onChange={(e) => setForm({ ...form, foam_material: e.target.value })}
              placeholder="留空表示非海绵件"
            />
          </div>
          <div className="mes-form-field">
            <label>长 (mm)</label>
            <input type="number" min="0" value={form.length_mm} onChange={(e) => setForm({ ...form, length_mm: e.target.value })} />
          </div>
          <div className="mes-form-field">
            <label>宽 (mm)</label>
            <input type="number" min="0" value={form.width_mm} onChange={(e) => setForm({ ...form, width_mm: e.target.value })} />
          </div>
          <div className="mes-form-field">
            <label>高 (mm)</label>
            <input type="number" min="0" value={form.height_mm} onChange={(e) => setForm({ ...form, height_mm: e.target.value })} />
          </div>
          <div className="mes-form-field">
            <label>参考成本 (¥)</label>
            <input type="number" min="0" step="0.01" value={form.unit_cost} onChange={(e) => setForm({ ...form, unit_cost: e.target.value })} />
          </div>
          <div className="mes-form-field">
            <label>参考售价 (¥)</label>
            <input type="number" min="0" step="0.01" value={form.rrp} onChange={(e) => setForm({ ...form, rrp: e.target.value })} />
          </div>
          <div className="mes-form-field">
            <label>可用库存</label>
            <input type="number" min="0" value={form.free_stock} onChange={(e) => setForm({ ...form, free_stock: e.target.value })} />
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <div className="mes-card-header" style={{ marginBottom: 8 }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>BOM 物料清单</span>
            <Button type="secondary" size="mini" onClick={addBomRow}>+ 添加子件</Button>
          </div>
          {form.bom.map((row, idx) => (
            <div key={idx} className="mes-toolbar-group" style={{ marginBottom: 6 }}>
              <input
                style={{ width: 130, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--line)' }}
                placeholder="子件编码"
                value={row.code}
                onChange={(e) => updateBomRow(idx, 'code', e.target.value)}
              />
              <input
                style={{ flex: 1, minWidth: 140, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--line)' }}
                placeholder="子件名称"
                value={row.name}
                onChange={(e) => updateBomRow(idx, 'name', e.target.value)}
              />
              <input
                type="number"
                min="0.1"
                step="0.1"
                style={{ width: 80, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--line)' }}
                value={row.qty}
                onChange={(e) => updateBomRow(idx, 'qty', e.target.value)}
              />
              <Button status="danger" type="text" size="mini" onClick={() => removeBomRow(idx)}>移除</Button>
            </div>
          ))}
        </div>
      </Modal>
    </section>
  );
}
