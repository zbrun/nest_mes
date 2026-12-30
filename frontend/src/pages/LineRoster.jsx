import { useState } from 'react';
import { Button, Modal } from '@arco-design/web-react';
import { statuses } from '../components/MachineLedger.jsx';
import { TaskStatus } from './ExecutionDialogs.jsx';
import { workSteps } from './execution.js';
import './line-roster.css';

const duties = {
  仓管员: '出入库与交接核对', 搬运员: '物料转运与接收确认', 断泡操作员: '原泡定长与断泡',
  片切操作员: '片切与分层核对', 立切操作员: '立切与分料核对', 切割操作员: '上料、切割与下料',
  辅工: '翻转、分料与交接', 分拣员: '分拣与数量核对', 质检员: '检验与不良记录',
  包装员: '包装与标签核对', 维修员: '设备检查与异常处理', 班组长: '现场协调与异常升级',
};

function suggestedRole(s) {
  if (s.model === 'manual-sort' || s.name.includes('分拣')) return '分拣员';
  if (s.name.includes('包装')) return '包装员';
  if (s.name.includes('质检')) return '质检员';
  return { WCS: '仓管员', AGV: '搬运员', GHH: '片切操作员', GHL: '立切操作员',
    CK: '断泡操作员', manual: '辅工' }[s.kind] || '切割操作员';
}

function readRoster(key, stations) {
  let raw = null, saved, issue = '';
  try {
    raw = localStorage.getItem(key);
    saved = raw && JSON.parse(raw);
    if (raw !== null && !Array.isArray(saved?.rows)) throw new Error();
  } catch {
    issue = '本机分工读取失败。请检查浏览器存储权限，暂不覆盖原记录。';
  }
  const rows = stations.map(s => {
    const entry = !issue && s.machine_code && saved?.rows.find(r => r?.code === s.code && r.machine === s.machine_code);
    return { code: s.code, machine: s.machine_code, name: typeof entry?.name === 'string' ? entry.name : '',
      role: typeof entry?.role === 'string' && Object.hasOwn(duties, entry.role) ? entry.role : suggestedRole(s) };
  });
  return { raw, rows, issue, savedAt: typeof saved?.savedAt === 'string' ? saved.savedAt : '' };
}

function RosterDialog({ line, works, machines, onLocate, close }) {
  const key = 'nest-mes-roster-v1:' + line.id;
  const [initial] = useState(() => readRoster(key, line.stations));
  const [rows, setRows] = useState(initial.rows);
  const [person, setPerson] = useState('');
  const [error, setError] = useState('');
  const dirty = rows !== initial.rows;
  const names = [...new Set(rows.map(r => r.name.trim()).filter(Boolean))];
  const assigned = rows.filter(r => person ? r.name.trim() === person : true);
  const codes = new Set(assigned.map(r => r.code));
  const steps = workSteps(works.filter(w => w.runId)).filter(({ task }) =>
    task.status && task.status !== 'completed' && (codes.has(task.station_code) || codes.has(task.destination)));
  const waiting = steps.filter(r => r.task.status === 'pending').length;
  function edit(code, patch) {
    setRows(rows.map(row => row.code === code ? { ...row, ...patch } : row));
  }
  function finish(code) {
    if (dirty) {
      try {
        if (localStorage.getItem(key) !== initial.raw) {
          setError('其他窗口已更新分工，请关闭后重新打开核对。');
          return;
        }
        const saved = rows.filter(r => r.machine).map(r => ({ ...r, name: r.name.trim() }));
        localStorage.setItem(key, JSON.stringify({ savedAt: new Date().toLocaleString('zh-CN'), rows: saved }));
      } catch {
        setError('本机保存失败，请检查浏览器存储权限或可用空间。');
        return;
      }
    }
    close();
    if (code) onLocate(code);
  }
  return <Modal visible className="line-roster" style={{ width: 'min(930px, 96vw)' }}
    title={line.code + ' · 当班人员分工'} maskClosable={false} onCancel={close}
    onOk={() => finish()} okText="保存分工" okButtonProps={{ disabled: !dirty }} cancelText={dirty ? '取消' : '关闭'}>
    <div className="line-roster-toolbar">
      <label>按人查看<select aria-label="按人查看" value={person} onChange={e => setPerson(e.target.value)}>
        <option value="">全线安排</option>
        {names.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
      <span>{person ? assigned.length + ' 个责任工位' : '已安排 ' + rows.filter(r => r.name.trim()).length + ' / ' + rows.length + ' 个工位'}</span>
      <span>在制 {steps.length - waiting} 项　待办 {waiting} 项</span>
    </div>
    <div className="line-roster-scroll">
      <table aria-label="工位人员安排">
        <thead><tr><th>工位 / 绑定设备</th><th>当班角色</th><th>主责人</th><th>工位职责</th><th>操作</th></tr></thead>
        <tbody>{assigned.map(r => {
          const s = line.stations.find(node => node.code === r.code);
          const device = machines[r.machine];
          const locked = Boolean(initial.issue || !r.machine);
          return <tr key={r.code}>
            <td><b>{s.code} · {s.name}</b><small>{r.machine || '未绑定设备'}　{s.enabled === false ? '停用' : statuses[device?.status]}</small></td>
            <td>{person ? r.role : <select aria-label={r.code + ' 当班角色'} value={r.role} disabled={locked}
              onChange={e => edit(r.code, { role: e.target.value })}>
              {Object.keys(duties).map(role => <option key={role}>{role}</option>)}
            </select>}</td>
            <td>{person || <input aria-label={r.code + ' 主责人'} placeholder="未安排" maxLength={40} disabled={locked}
              value={r.name} onChange={e => edit(r.code, { name: e.target.value })} />}</td>
            <td>{duties[r.role]}</td>
            <td><Button type="text" size="small" onClick={() => finish(r.code)}>{dirty ? '保存并定位' : '定位'}</Button></td>
          </tr>;
        })}</tbody>
      </table>
      {person && !!steps.length && <table aria-label="个人在制与待办">
        <thead><tr><th>工件 / 步骤</th><th>工位</th><th>工序</th><th>状态</th><th>最近回执人</th></tr></thead>
        <tbody>{steps.map(({ task: t, work }) => {
          const from = codes.has(t.station_code);
          return <tr key={work.id + '-' + t.sequence}>
            <td>{work.workpiece}<small>工序 #{work.id} / 第 {t.sequence} 步</small></td>
            <td><Button type="text" size="small" onClick={() => finish(from ? t.station_code : t.destination)}>
              {t.station_code}{t.destination && ' → ' + t.destination}</Button>{!from && <small>接料协作</small>}</td>
            <td>{t.action}</td><td><TaskStatus task={t} /></td><td>{t.receipt_operator || '—'}</td>
          </tr>;
        })}</tbody>
      </table>}
    </div>
    <div className="line-roster-notes">
      {!steps.length && <p>当前没有已下发的在制或待办工序。</p>}
      <p>分工仅保存在本机浏览器，换班请重新核对。同名人员请附工号。主责人不会写入报工回执。</p>
      {initial.savedAt && <p>上次保存　{initial.savedAt}</p>}
      {(initial.issue || error) && <p role="alert">{initial.issue || error}</p>}
    </div>
  </Modal>;
}

export function LineRoster({ line, works = [], machines = {}, onLocate }) {
  const [open, setOpen] = useState(false);
  const ready = Boolean(line?.id && line.stations?.length);
  return <>
    <Button type="secondary" disabled={!ready} onClick={() => setOpen(true)}>人员分工</Button>
    {ready && open && <RosterDialog key={JSON.stringify([line.id, line.stations.map(s => [s.code, s.machine_code])])}
      line={line} works={works} machines={machines} onLocate={onLocate} close={() => setOpen(false)} />}
  </>;
}
