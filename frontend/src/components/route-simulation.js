// Trial runs follow the edited outlets only. Production uses /routing/check's equipment-aware route.
export function transportTrial(stations, start, end) {
  const enabled = new Map(stations.filter(s => s.enabled !== false).map(s => [s.code, s]));
  if (!enabled.has(start) || !enabled.has(end)) return { issues: ['请选择两个已启用的工位。'], tasks: [] };
  if (start === end) return { issues: ['起点和终点不能相同。'], tasks: [] };
  const queue = [[start]];
  const seen = new Set([start]);
  for (const path of queue) {
    const code = path.at(-1);
    if (code === end) {
      const tasks = path.map((from, i) => {
        const station = enabled.get(from);
        const destination = path[i + 1];
        return {
          sequence: i + 1, predecessor: i || null, station_code: from, station_name: station.name,
          machine_code: station.machine_code, action: destination ? '输送' : '接料', destination,
          target: '测试泡体', instructions: destination ? from + ' → ' + destination : '抵达终点 ' + end,
        };
      });
      return { tasks, issues: [] };
    }
    for (const next of enabled.get(code).outputs ?? []) {
      if (!enabled.has(next) || seen.has(next)) continue;
      seen.add(next);
      queue.push([...path, next]);
    }
  }
  return { issues: [start + ' 无法送达 ' + end + '，请检查传送带方向和工位启用状态。'], tasks: [] };
}

export function trialEndpoints(stations) {
  const enabled = stations.filter(s => s.enabled !== false);
  const targets = new Set(enabled.flatMap(s => s.outputs ?? []));
  const source = enabled.find(s => !targets.has(s.code) && s.outputs?.length)
    || enabled.find(s => s.outputs?.length) || enabled[0];
  const ends = enabled.filter(s => !s.outputs?.length && targets.has(s.code));
  const end = ends.find(s => transportTrial(stations, source.code, s.code).tasks.length);
  return [source?.code ?? '', end?.code ?? source?.outputs?.[0] ?? enabled.at(-1)?.code ?? ''];
}

export function simulationIssue(stations, tasks) {
  const nodes = new Map(stations.map(n => [n.code, n]));
  let previous;
  for (const task of tasks) {
    const { station_code: code, destination } = task;
    const node = nodes.get(code);
    if (!node || node.enabled === false) return '工位 ' + code + ' 不可用。';
    if (previous && (previous.destination || previous.station_code) !== code)
      return '任务 ' + task.sequence + ' 缺少通往 ' + code + ' 的输送步骤。';
    if (destination && (!node.outputs?.includes(destination) || !nodes.has(destination) || nodes.get(destination).enabled === false))
      return '传送带 ' + code + ' → ' + destination + ' 不可用，请检查方向和工位状态。';
    previous = task;
  }
  return '';
}

// A visual clock, in milliseconds. These durations do not represent machine cycle times.
export function stepDuration(task) {
  if (task.destination) return 2400;
  if (task.action === '片切' || task.action.startsWith('立切')) return 3200;
  return 1600;
}

export const ready = { status: 'ready', index: 0, elapsed: 0 };

export function playback(state, event, tasks) {
  const last = tasks.length - 1;
  switch (event.type) {
    case 'reset': return ready;
    case 'play': return { ...(state.status === 'done' ? ready : state), status: 'playing' };
    case 'pause': return state.status === 'playing' ? { ...state, status: 'paused' } : state;
    case 'seek':
      if (event.index > last) return { status: 'done', index: last, elapsed: stepDuration(tasks[last]) };
      return {
        status: 'paused', index: Math.max(0, event.index),
        elapsed: event.fraction ? event.fraction * stepDuration(tasks[event.index]) : 0,
      };
    case 'tick': {
      if (state.status !== 'playing') return state;
      let { index, elapsed } = state;
      elapsed += event.ms;
      while (elapsed >= stepDuration(tasks[index])) {
        if (index === last) return { status: 'done', index, elapsed: stepDuration(tasks[index]) };
        elapsed -= stepDuration(tasks[index++]);
      }
      return { status: 'playing', index, elapsed };
    }
    default: return state;
  }
}
