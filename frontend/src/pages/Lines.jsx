import { Tabs } from '@arco-design/web-react';
import { Production } from './Production.jsx';
import { LineTopology } from '../components/LineTopology.jsx';
import { MachineLedger, MachineDialog, ModelLibrary } from '../components/MachineLedger.jsx';
import { useEffect, useState } from 'react';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import { api, json, useRecords } from '../api.js';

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
        <strong>模拟产线 · {config.enabled ? (config.task ? '运行中' : '等待任务') : '已暂停'}</strong>
        <span>合格 {config.good} 件　坏件 {config.defective} 件</span>
      </div>
      <form className="shop-toolbar" onSubmit={toggle}>
        <label>单道用时（秒）<input name="seconds" type="number" required min="1" max="3600"
          readOnly={Boolean(config.enabled)} defaultValue={config.seconds} /></label>
        <label>坏件概率（%）<input name="rate" type="number" required min="0" max="100" step="0.01"
          readOnly={Boolean(config.enabled)} defaultValue={config.defect_rate} /></label>
        <ActionButton loading={busy} disabled={busy}>
          {config.enabled ? '暂停自动执行' : '开启自动执行'}
        </ActionButton>
        {!config.task && <ActionButton type="button" className="secondary" onClick={() => go('schedule', { lineId: config.line_id })}>订单排产</ActionButton>}
      </form>
      {config.task && <p>{config.task.workpiece + ' · 任务 #' + config.task.id + ' · ' + config.task.action +
          (config.remaining == null ? '' : ' · 剩余 ' + Math.ceil(config.remaining) + ' 秒')}</p>}
      <p className="simulation-note">模拟报工会更新订单合格数，坏件进入补排。</p>
      {config.error && <p className="notice">{config.error}</p>}
    </>}
  </section>;
}

export function Lines({ active, go }) {
  const [manual, setManual] = useState(false);
  const [tab, setTab] = useState('lines');
  const [lines, error, refreshLines] = useRecords('/production/lines', active);
  const [machines, machineError, refreshMachines] = useRecords('/mes/machines', active);
  const [models, modelError] = useRecords('/mes/machine-models', active);
  const [dialog, setDialog] = useState(null);
  function refresh() {
    refreshLines();
    refreshMachines();
  }
  function edit(machine, onSave) {
    setDialog({ machine, onSave });
  }
  const resources = { lines, machines, models, refresh, edit };
  return <section className="report-section shop-page">
    <SectionHeader title={manual && tab === 'lines' ? '人工开工与报工' : '产线设备'}>
      {tab === 'lines' && (
        <ActionButton type="button" className="secondary" onClick={() => setManual(!manual)}>{manual ? '返回产线拓扑' : '人工开工与报工'}</ActionButton>
      )}
    </SectionHeader>
    <Messages error={error || machineError || modelError} />
    {dialog && <MachineDialog machine={dialog.machine} lines={lines} models={models}
      close={() => setDialog(null)} saved={item => {
        dialog.onSave?.(item);
        setDialog(null);
        refreshMachines();
      }} />}
    <Tabs activeTab={tab} onChange={setTab} style={{ marginBottom: 12 }}>
      <Tabs.TabPane key="lines" title="产线拓扑">
        <div hidden={manual}><LineTopology {...resources} /></div>
        {manual && <Production active={active && tab === 'lines'} go={go} manual />}
      </Tabs.TabPane>
      <Tabs.TabPane key="machines" title="设备台账">
        <MachineLedger {...resources} />
      </Tabs.TabPane>
      <Tabs.TabPane key="models" title="切割机型">
        <ModelLibrary models={models} edit={edit} />
      </Tabs.TabPane>
      <Tabs.TabPane key="simulation" title="模拟产线">
        {active && tab === 'simulation' && <SimulationPanel go={go} />}
      </Tabs.TabPane>
    </Tabs>
  </section>;
}
