import { Production } from './Production.jsx';
import { useEffect, useState } from 'react';
import { ActionButton, DataTable, SectionHeader } from '../ui.jsx';
import { api, json, useRecords } from '../api.js';
import { stationKinds } from './stationKinds.js';

function blankStation(kind = 'manual') {
  return { code: '', name: '', kind, enabled: true, reverse_feed: false, return_material: false };
}

function LineEditor({ draft, busy, onChange, onSave, onCancel }) {
  function updateStation(index, change) {
    onChange({ ...draft, stations: draft.stations.map((station, i) => i === index ? { ...station, ...change } : station) });
  }

  return <form className="production-editor" onSubmit={onSave}>
    <div className="grid-form">
      <label>产线编号<input required maxLength={100} value={draft.code}
        onChange={(event) => onChange({ ...draft, code: event.target.value })} /></label>
      <label>产线名称<input required maxLength={100} value={draft.name}
        onChange={(event) => onChange({ ...draft, name: event.target.value })} /></label>
    </div>
    {draft.stations.map((station, index) => <fieldset key={index} className="grid-form">
      <legend>工位 {index + 1}</legend>
      <label>工位编号<input required maxLength={100} value={station.code}
        onChange={(event) => updateStation(index, { code: event.target.value })} /></label>
      <label>工位名称<input required maxLength={100} value={station.name}
        onChange={(event) => updateStation(index, { name: event.target.value })} /></label>
      <label>工位类型<select value={station.kind} onChange={(event) => {
        const kind = event.target.value;
        updateStation(index, kind === 'manual' ? { kind, reverse_feed: false, return_material: false } : { kind });
      }}>{Object.entries(stationKinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={station.enabled}
        onChange={(event) => updateStation(index, { enabled: event.target.checked })} />启用</label>
      {station.kind !== 'manual' && <>
        <label className="check"><input type="checkbox" checked={station.reverse_feed}
          onChange={(event) => updateStation(index, { reverse_feed: event.target.checked })} />支持反向上料</label>
        <label className="check"><input type="checkbox" checked={station.return_material}
          onChange={(event) => updateStation(index, { return_material: event.target.checked })} />支持退料</label>
      </>}
      <ActionButton type="button" className="button secondary" disabled={busy || draft.stations.length === 1}
        onClick={() => onChange({ ...draft, stations: draft.stations.filter((_, i) => i !== index) })}>移除工位</ActionButton>
    </fieldset>)}
    <div className="actions">
      <ActionButton type="button" className="button secondary" disabled={busy || draft.stations.length >= 30}
        onClick={() => onChange({ ...draft, stations: [...draft.stations, blankStation()] })}>添加工位</ActionButton>
      <ActionButton className="button" disabled={busy}>{busy ? '保存中…' : '保存产线'}</ActionButton>
      <ActionButton type="button" className="button secondary" disabled={busy} onClick={onCancel}>取消</ActionButton>
    </div>
  </form>;
}

function LineConfiguration({ lines, refresh }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function edit(line) {
    setError('');
    setMessage('');
    setDraft(line);
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(draft.id ? '/production/lines/' + draft.id : '/production/lines', json(draft.id ? 'PUT' : 'POST', draft));
      setDraft(null);
      setMessage('产线配置已保存');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="production-section">
    <div className="foam-toolbar">
      <h2>产线配置</h2>
      <ActionButton type="button" className="button" disabled={busy} onClick={() => edit({
        code: '', name: '', stations: [blankStation('GHH'), blankStation('GHL'), blankStation()],
      })}>新增产线</ActionButton>
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {message && <p className="success" role="status">{message}</p>}
    {draft && <LineEditor draft={draft} busy={busy} onChange={setDraft} onSave={save} onCancel={() => edit(null)} />}
    {!lines.length && !draft && <p className="production-empty">暂无产线，请先新增产线并配置工位。</p>}
    {lines.map((line) => <article key={line.id} className="production-line">
      <div className="foam-toolbar">
        <h3>{line.code} · {line.name}</h3>
        <ActionButton type="button" className="button secondary" disabled={busy} onClick={() => edit(line)}>编辑产线</ActionButton>
      </div>
      <DataTable headers={['工位编号', '工位名称', '类型', '反向上料', '退料', '状态']}
        rows={line.stations.map(({ code, name, kind, reverse_feed, return_material, enabled }) => [
          code, name, stationKinds[kind], kind === 'manual' ? '—' : reverse_feed ? '支持' : '关闭',
          kind === 'manual' ? '—' : return_material ? '支持' : '关闭', enabled ? '启用' : '停用',
        ])} />
    </article>)}
  </div>;
}

function SimulationPanel({ go }) {
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const path = '/production/simulation';
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const data = await api(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setConfig(data);
        timer = setTimeout(poll, data.enabled ? 1000 : 4000);
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      }
    }
    if (!busy) poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [busy, config?.enabled]);

  async function toggle(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const settings = { enabled: !config.enabled, seconds: Number(fields.get('seconds')),
        defect_rate: Number(fields.get('rate')) };
      setConfig(await api(path, json('PUT', settings)));
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="shop-panel">
    {error && <p role="alert">{error}</p>}
    {config && <>
      <div className="shop-queue-heading">
        <strong>模拟产线 · 工序自动执行　{config.enabled ? (config.task ? '运行中' : '等待任务') : '已暂停'}</strong>
        <span>累计合格 {config.good} 件　坏件 {config.defective} 件</span>
      </div>
      <form className="shop-toolbar" onSubmit={toggle}>
        <label>每道任务（秒）<input name="seconds" type="number" required min="1" max="3600"
          readOnly={Boolean(config.enabled)} defaultValue={config.seconds} /></label>
        <label>坏件概率（%）<input name="rate" type="number" required min="0" max="100" step="0.01"
          readOnly={Boolean(config.enabled)} defaultValue={config.defect_rate} /></label>
        <ActionButton loading={busy} disabled={busy}>
          {config.enabled ? '暂停自动执行' : '开启自动执行'}
        </ActionButton>
        {!config.task && <ActionButton type="button" className="secondary" onClick={() => go('schedule', { lineId: config.line_id })}>去排产</ActionButton>}
      </form>
      <p>{config.task
        ? config.task.workpiece + ' · 任务 #' + config.task.id + ' · ' + config.task.action +
          (config.remaining == null ? '' : ' · 剩余 ' + Math.ceil(config.remaining) + ' 秒')
        : '请在订单排产中选择模拟生产线，再将已保存的工序下发到该线。'}</p>
      <small>模拟报工会更新对应订单的合格件数，坏件进入补排。</small>
      {config.error && <p className="notice">{config.error}</p>}
    </>}
  </section>;
}

export function Lines({ active, go }) {
  const [manual, setManual] = useState(false);
  const [lines, error, refresh] = useRecords('/production/lines', active);
  return <section className="report-section shop-page">
    <SectionHeader title="产线">
      <ActionButton type="button" onClick={() => setManual(!manual)}>{manual ? '返回产线配置' : '人工开工与报工'}</ActionButton>
    </SectionHeader>
    {error && <p role="alert" className="notice">{error}</p>}
    {manual ? <Production active={active} manual /> : <>
    {active && <SimulationPanel go={go} />}
    <LineConfiguration lines={lines} refresh={refresh} />
    </>}
  </section>;
}
