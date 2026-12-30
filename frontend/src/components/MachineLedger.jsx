import { useViewState } from '../view-state.js';
import { useState } from 'react';
import { byModel, equipmentModels, illustration } from './muye/catalog.mjs';
import { Button, Modal, Popconfirm, Tag } from '@arco-design/web-react';
import { api, json } from '../api.js';
import { DataTable, Messages } from '../ui.jsx';

export const statuses = { running: '运行中', idle: '空闲', maintenance: '维护中', down: '故障停机' };
export const colors = { running: 'green', idle: 'gray', maintenance: 'orange', down: 'red' };
export const kinds = { GHH: '水平片切', GHL: '立环刀', CK: '立切断泡', VK: '振动横刀',
  HC: '水平轮廓切割', VC: '垂直轮廓切割', WIRE: '线刀切割', LINE: '组合切割线', AGV: '自动搬运',
  HV: '横立刀', GROUP: '多刀切片', XIE: '斜切', WCS: '仓库存储', manual: '人工工位' };

export function catalogModels(models) {
  return [...equipmentModels(models), ...models.filter(spec => spec.model === 'manual-sort')];
}

export function ModelCaption({ spec }) {
  return spec.kind === 'manual'
    ? <><strong>{spec.name}</strong><span>{kinds.manual}</span></>
    : <><strong>{spec.model}</strong><span>{spec.name}</span></>;
}

export function MachineImage({ spec, kind }) {
  const type = spec?.kind || kind;
  const picture = illustration(spec?.model, type);
  const src = picture?.image || spec?.image || (type === 'manual' ? '/machines/manual.svg' : '');
  const label = spec?.name || kinds[type] || '设备';
  const note = picture && picture.id !== spec?.model ? '（采用 ' + picture.id + ' 同类设备示意图）' : '';
  return src ? <img className="machine-picture" alt={label + note} src={src} />
    : <div className="machine-picture">—</div>;
}

export function MachineStatus({ status }) {
  return <Tag color={colors[status]}>{statuses[status]}</Tag>;
}

export function MachineSpec({ spec, values = {}, onChange }) {
  if (!spec) return null;
  const params = values.parameters || {};
  const options = values.options || [];
  const entries = Object.entries(spec.parameters).filter(([key]) =>
    !key.startsWith('Range.US.') || options.includes('下料分料器'));
  return <div className="machine-spec">
    <div className="machine-profile">
      <MachineImage spec={spec} />
      <div>
        <strong>{spec.kind !== 'manual' && spec.model + ' · '}{spec.name}</strong>
        <p>{spec.functions.join(' / ')}</p>
        {spec.family && <span>{spec.family} · {['GHH','GHL'].includes(spec.kind) ? '支持 MYPX' : '仅配置与展示'}</span>}
      </div>
    </div>
    {spec.options.length > 0 && (onChange || options.length > 0) && <div className="equipment-options">
      {onChange ? spec.options.map(item => <label key={item}>
        <input type="checkbox" checked={options.includes(item)} onChange={e => {
          const next = e.target.checked ? [...options, item] : options.filter(o => o !== item);
          const parameters = Object.fromEntries(Object.entries(params).filter(([key]) =>
            !key.startsWith('Range.US.') || next.includes('下料分料器')));
          onChange({ options: next, parameters });
        }} />{item}</label>) : options.join(' · ')}
    </div>}
    {entries.length > 0 && <details open={Boolean(onChange)}>
      <summary>设备参数 · {onChange ? "留空采用 V7 默认值" : "V7"}</summary>
      <div className="machine-params">
        {entries.map(([key, [label, fallback, min, max]]) => {
          const unit = key.startsWith('Speed.') ? (key.startsWith('Speed.G00.C') ? '' : ' mm/min') : /^Range\.(C|A1|A2)\./.test(key) ? '°' : ' mm';
          return <label key={key} title={key + ' · ' + min + ' ~ ' + max}>
            {label}{unit}
            {onChange ? <input type="number" min={min} max={max} step="any" placeholder={String(fallback)}
              value={params[key] ?? ''} onChange={event => {
                const next = { ...params };
                if (event.target.value === '') delete next[key];
                else next[key] = Number(event.target.value);
                onChange({ parameters: next });
              }} /> : <strong>{params[key] ?? fallback}{params[key] == null && ' (默认)'}</strong>}
          </label>;
        })}
      </div>
    </details>}
  </div>;
}

export function MachineDialog({ machine, models, lines, close, saved }) {
  const [form, setForm] = useState({ code: '', name: '', status: 'idle', model: '', last_maintenance: '',
    line_code: '', note: '', ...machine });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const spec = models.find(item => item.model === form.model);
  const choices = equipmentModels(models);
  const compatibility = models.filter(m => !byModel.has(m.model));
  const patch = change => setForm(old => ({ ...old, ...change }));
  const field = key => ({ value: form[key], onChange: e => patch({ [key]: e.target.value }) });
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = { ...form, name: form.name.trim(), code: form.code.trim() };
      const item = await api(machine?.id ? '/mes/machines/' + encodeURIComponent(machine.code) : '/mes/machines',
        json(machine?.id ? 'PUT' : 'POST', payload));
      saved(item);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <Modal visible title={machine?.id ? '编辑设备' : '新增设备'} style={{ width: 'min(720px, 94vw)' }}
    footer={null} onCancel={() => !busy && close()}>
    <form onSubmit={save} className="machine-form">
      <div className="mes-form-grid">
        <label className="mes-form-field">设备编码<input required pattern=".*\S.*" maxLength={60} disabled={!!machine?.id} {...field('code')} /></label>
        <label className="mes-form-field">设备名称<input required pattern=".*\S.*" maxLength={120} {...field('name')} /></label>
        <label className="mes-form-field">机型<select value={form.model} disabled={!!machine?.station_code}
          required={!machine?.id || !!machine.model} onChange={event => {
            const m = models.find(item => item.model === event.target.value);
            patch({ model: m.model, station_kind: m.kind, options: [], parameters: {} });
          }}>
          <option disabled value="">{machine?.id ? kinds[form.station_kind] + ' · 型号待确认' : '选择机型'}</option>
          <optgroup label="产线设备">{choices.map(m => <option key={m.model} value={m.model}>{m.model} · {m.name}</option>)}</optgroup>
          <optgroup label="人工与兼容工位">{compatibility.map(m => <option key={m.model} value={m.model}>
            {m.kind === 'manual' ? m.name : m.model + ' · ' + m.name}</option>)}</optgroup>
        </select></label>
        <label className="mes-form-field">所属产线<select {...field('line_code')} disabled={!!machine?.station_code}>
          <option value="">未分配</option>
          {form.line_code && !lines.some(l => l.code === form.line_code) && <option>{form.line_code}</option>}
          {lines.map(l => <option key={l.id} value={l.code}>{l.code} · {l.name}</option>)}
        </select></label>
        <label className="mes-form-field">状态<select {...field('status')}>
          {Object.entries(statuses).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>
        <label className="mes-form-field">最近维护<input type="date" {...field('last_maintenance')} /></label>
      </div>
      {!spec && form.station_kind && <MachineImage kind={form.station_kind} />}
      <MachineSpec spec={spec} values={form} onChange={patch} />
      <label className="mes-form-field">备注<input maxLength={500} {...field('note')} /></label>
      <Messages error={error} />
      <div className="actions">
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button htmlType="submit" loading={busy} type="primary">保存设备</Button>
      </div>
    </form>
  </Modal>;
}

export function MachineLedger({ machines, lines, models, refresh, edit, simulationCodes, showDemo }) {
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useViewState('ledgerLine', '');
  const lineNames = new Map(lines.map(line => [line.code, line.name]));
  const codes = new Set(lineNames.keys());
  for (const m of machines) {
    if (m.line_code && !simulationCodes.has(m.line_code)) codes.add(m.line_code);
  }
  const selectedCode = filter.startsWith('line:') ? filter.slice(5) : '';
  const current = selectedCode && !codes.has(selectedCode) ? '' : filter;
  const keyword = query.trim().toLowerCase();
  const filtered = machines.filter(m => {
    if (current === 'none' && m.line_code) return false;
    if (current.startsWith('line:') && m.line_code !== selectedCode) return false;
    return [m.code, m.name, m.model, models.find(spec => spec.model === m.model)?.name, m.line_code, lineNames.get(m.line_code), m.station_code]
      .join(' ').toLowerCase().includes(keyword);
  });
  async function remove(code) {
    setError('');
    try {
      await api('/mes/machines/' + encodeURIComponent(code), { method: 'DELETE' });
      refresh();
    } catch (err) { setError(err.message); }
  }
  return <>
    <div className="mes-toolbar">
      <div className="mes-toolbar-group ledger-filters">
        <label>产线<select value={current} onChange={e => setFilter(e.target.value)}>
          <option value="">全部</option>
          {Array.from(codes, code => <option value={'line:' + code} key={code}>
            {lineNames.has(code) ? code + ' · ' + lineNames.get(code) : code}
          </option>)}
          <option value="none">未分配</option>
        </select></label>
        <input className="machine-search" placeholder="搜索设备、机型、产线或工位" value={query}
          onChange={e => setQuery(e.target.value)} aria-label="搜索设备" />
      </div>
      <div className="actions">
        <Button onClick={refresh}>刷新</Button>
        <Button type="primary" onClick={() => edit({ line_code: current.startsWith('line:') ? selectedCode : '' })}>新增设备</Button>
      </div>
    </div>
    <Messages error={error} />
    <DataTable headers={['设备', '设备编码', '设备名称', '机型', '所属产线 / 工位', '状态', '最近维护', '备注', '操作']}
      rows={filtered.map(m => {
        const spec = models.find(i => i.model === m.model);
        const image = <MachineImage spec={spec} kind={m.station_kind} />;
        const demo = byModel.get(m.model);
        return [demo ? <button className="ledger-demo" type="button" aria-label={'查看 ' + m.model + ' 3D 演示'}
          onClick={() => showDemo(demo)}>{image}</button> : image, m.code, m.name,
          m.station_kind === 'manual' ? spec?.name || kinds.manual : spec ? spec.model + ' · ' + spec.name : kinds[m.station_kind] + ' · 型号待确认',
          [lineNames.get(m.line_code) || m.line_code, m.station_code].filter(Boolean).join(' / ') || '—',
          <MachineStatus status={m.status} />, m.last_maintenance || '—', m.note || '—',
          <div className="actions">
            <Button size="mini" onClick={() => edit(m)}>编辑</Button>
            <Popconfirm title={'删除设备 ' + m.code + '？'} onOk={() => remove(m.code)}>
              <Button size="mini" type="text" status="danger" disabled={!!m.station_code}>删除</Button>
            </Popconfirm>
          </div>];
      })} />
  </>;
}

export function ModelLibrary({ models, edit, showDemo, selected, select }) {
  const entries = equipmentModels(models);
  const item = entries.find(m => m.model === selected) || entries[0];
  return <div className="model-library">
    <div className="model-list">
      {entries.map(m =>
        <button key={m.model} type="button" aria-pressed={item?.model === m.model} aria-haspopup="dialog" title={m.model + ' · 查看 3D 演示'}
          onClick={() => { select(m.model); showDemo(byModel.get(m.model)); }}>
          <MachineImage spec={m} />
          <ModelCaption spec={m} />
        </button>)}
    </div>
    {item && <aside key={item.model}>
      <MachineSpec spec={item} />
      <Button onClick={() => showDemo(byModel.get(item.model))}>查看 3D 演示</Button>
      {item.options.length > 0 && <p>选配 · {item.options.join('、')}</p>}
      <Button type="primary" onClick={() => edit({ model: item.model, station_kind: item.kind, name: item.name })}>登记设备</Button>
    </aside>}
  </div>;
}
