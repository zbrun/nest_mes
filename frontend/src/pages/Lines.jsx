import { useViewState } from '../view-state.js';
import { Tabs } from '@arco-design/web-react';
import { LineTopology } from '../components/LineTopology.jsx';
import { MachineLedger, MachineDialog, ModelLibrary } from '../components/MachineLedger.jsx';
import { useState } from 'react';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import { useProductionLines, useRecords } from '../api.js';

function loadMessage(label, error) {
  if (!error) return '';
  return label + (error === 'Not Found' ? '接口不存在，请检查 OST 后端版本和代理地址' : '读取失败，' + error);
}

export function Lines({ active, go }) {
  const [tab, setTab] = useViewState('lineTab', 'lines', ['lines', 'machines', 'models']);
  const [lines, error, refreshLines, simulationCodes] = useProductionLines(active, 5000);
  const [machines, machineError, refreshMachines] = useRecords('/mes/machines', active && tab !== 'models', 5000);
  const [models, modelError, refreshModels] = useRecords('/mes/machine-models', active, 5000);
  const issue = loadMessage('产线', error) || loadMessage('产线设备', modelError)
    || (tab !== 'models' && loadMessage('设备台账', machineError));
  const [dialog, setDialog] = useState(null);
  function refresh() {
    refreshLines();
    refreshModels();
    refreshMachines();
  }
  function edit(machine, onSave) {
    setDialog({ machine, onSave });
  }
  const resources = { lines, machines, models, refresh, edit };
  return <section className="report-section shop-page equipment-page">
    <SectionHeader title="产线设备">
      <ActionButton type="button" className="secondary" onClick={() => go('production')}>生产执行</ActionButton>
    </SectionHeader>
    {dialog && <MachineDialog machine={dialog.machine} lines={lines} models={models}
      close={() => setDialog(null)} saved={item => {
        dialog.onSave?.(item);
        setDialog(null);
        refreshMachines();
      }} />}
    {active && issue && <Messages error={<div className="mes-context-row">
      <span>{issue}</span>
      <ActionButton type="button" className="secondary" size="small" onClick={refresh}>重试</ActionButton>
    </div>} />}
    <Tabs justify activeTab={tab} onChange={setTab}>
      <Tabs.TabPane key="lines" title="产线拓扑">
        <div className="topology-panel"><LineTopology {...resources} /></div>
      </Tabs.TabPane>
      <Tabs.TabPane key="machines" title="设备台账">
        <MachineLedger {...resources} simulationCodes={simulationCodes} />
      </Tabs.TabPane>
      <Tabs.TabPane key="models" title="产线设备">
        <ModelLibrary models={models} edit={edit} />
      </Tabs.TabPane>
    </Tabs>
  </section>;
}
