export const taskLabels = {
  pending: '待开工', running: '执行中', paused: '已暂停', blocked: '设备阻塞',
  failed: '任务异常', completed: '已完成',
};

export const taskColors = {
  pending: 'gray', running: 'blue', paused: 'orange', blocked: 'red', failed: 'red', completed: 'green',
};

export function actionLabel(from, to) {
  if (to === 'running') return from === 'paused' ? '复工' : '开工';
  if (to === 'paused') return from === 'failed' ? '处理异常' : '暂停';
  return { failed: '上报异常', completed: '完工' }[to];
}

export function groupWorkpieces({ plans = [], tasks = [] }) {
  const runs = new Map();
  for (const task of tasks) {
    const { run_id, plan_id, line_id, workpiece, batch_id, execution_mode, station } = task;
    if (!runs.has(run_id)) {
      runs.set(run_id, { id: plan_id, runId: run_id, line_id, workpiece, batch_id, mode: execution_mode, tasks: [] });
    }
    runs.get(run_id).tasks.push({
      ...task, station_code: station.code, station_name: station.name,
      machine_code: station.machine_code, destination: station.destination,
    });
  }
  const items = [...runs.values()].map(run => {
    const current = run.tasks.find(t => t.status !== 'completed');
    const position = current?.queue_position;
    const label = position > 1 ? '排队 ' + (position - 1) : taskLabels[current?.status || 'completed'];
    const rank = position || Infinity;
    return { ...run, current, label, rank };
  });
  return [...items, ...plans.map(plan => ({ ...plan, label: '待下发', rank: Number.MAX_SAFE_INTEGER }))]
    .sort((a, b) => a.rank - b.rank || Number(a.current?.status === 'pending') - Number(b.current?.status === 'pending'));
}

// 旧版顺序线没有 outputs，显式的空数组则表示末站。
export function nextStations(stations, index) {
  return stations[index].outputs ?? (stations[index + 1] ? [stations[index + 1].code] : []);
}

export function workOnLine(items, line) {
  if (!line?.stations?.length) return [];
  const stations = new Map(line.stations.map((s, i) => [s.code, { ...s, next: nextStations(line.stations, i) }]));
  const latest = new Map();
  for (const item of items) {
    if (item.line_id !== line.id || !item.tasks.length || (!item.runId && item.revision !== line.revision)) continue;
    // 任务保留的是下发时的设备快照。工位改绑后，旧任务不能挂到新设备上。
    const matches = item.tasks.every(t => {
      const from = stations.get(t.station_code);
      if (!from || !from.machine_code || from.machine_code !== t.machine_code) return false;
      if (!t.destination) return true;
      const to = stations.get(t.destination);
      return to?.machine_code && from.next.includes(t.destination)
        && (!t.station?.destination_machine || to.machine_code === t.station.destination_machine);
    });
    if (!matches) continue;
    const saved = latest.get(item.workpiece);
    if (!saved || (!saved.runId && (item.runId || item.id > saved.id))) latest.set(item.workpiece, item);
  }
  return items.filter(item => latest.get(item.workpiece) === item);
}

export function workSteps(works, stationCode) {
  return works.flatMap(work => work.tasks
    .filter(t => !stationCode || t.station_code === stationCode || t.destination === stationCode)
    .map(task => ({ task, work })));
}

export function selectWorkpiece(lines, items, selection) {
  const { lineId, runId, planId, batchId, overview } = selection || {};
  const requested = runId ? items.find(item => item.runId === Number(runId))
    : planId ? items.find(item => item.id === Number(planId))
      : batchId ? items.find(item => item.batch_id === Number(batchId)) : null;
  const id = (overview && Number(lineId)) || requested?.line_id || Number(lineId) || items[0]?.line_id;
  const line = lines.find(item => item.id === id) || lines[0];
  const options = items.filter(item => item.line_id === line?.id);
  const work = overview || (requested && requested.line_id !== line?.id)
    ? null : requested || (batchId || planId || runId ? null : options[0]);
  return { line, options, work };
}

export function dispatchIssue(work, line, machines, order) {
  if (!work || work.runId) return '';
  if (work.revision !== line?.revision) return '产线已变更，请重新生成工序';
  if (!order?.schedule) return '请先完成订单排产';
  if (line.id !== order.schedule.lineId) return '与排产产线不一致';
  if (order.excess_quantity) return '请先处理超排';
  for (const step of work.tasks) {
    const m = machines[step.machine_code];
    if (!m) return step.machine_code + ' 未绑定';
    if (m.status === 'down' || m.status === 'maintenance') return m.code + ' 不可用';
  }
  return '';
}
