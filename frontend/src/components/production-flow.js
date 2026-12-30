const MAX_ROUTES = 4;
const TRANSFER = 16; // 试运时钟按十分之一秒调度，输出换算成秒。

function findRoutes(stations, available) {
  // 先按原拓扑认定出入口，避免设备停机后把断开的中段误当作一条完整产线。
  const incoming = new Set(stations.flatMap(s => s.outputs ?? []));
  const queue = [];
  const visits = new Map();
  const routes = [];
  function enqueue(code, path) {
    const count = visits.get(code) ?? 0;
    if (count >= MAX_ROUTES || !available.has(code) || path.includes(code)) return;
    visits.set(code, count + 1);
    queue.push([...path, code]);
  }
  for (const s of stations) {
    if (s.outputs?.length && !incoming.has(s.code)) enqueue(s.code, []);
  }
  // 每站最多扩展四条不同前缀，双向带和密集分支都不会导致无限枚举。
  for (const path of queue) {
    const { outputs } = available.get(path.at(-1));
    if (!outputs.length) {
      routes.push(path);
      if (routes.length === MAX_ROUTES) break;
    } else {
      for (const next of new Set(outputs)) enqueue(next, path);
    }
  }
  return routes;
}

function operation(station, first, last) {
  const { kind, model, name } = station;
  if (kind === 'WCS') return [first ? '出库' : last ? '入库' : '中转', 12];
  if (kind === 'AGV') return ['搬运', 14];
  if (kind === 'GHH' || kind === 'GROUP') return ['片切', 19, 1];
  if (kind === 'GHL' || kind === 'CK' || kind === 'VC') return ['立切', 20, 2];
  if (kind === 'LINE' || kind === 'HV') return ['组合切割', 20, 2];
  if (['HC', 'VK', 'WIRE', 'XIE'].includes(kind)) return ['轮廓切割', 18, 2];
  if (model === 'manual-sort' || /分拣|打包|包装/.test(name)) return ['分拣', 16, 3];
  if (kind === 'manual') return [/翻转/.test(name) ? '翻转' : '分料', 14];
  return [name || '接料', 12];
}

export function buildTrial(line, machines = {}) {
  const stations = line?.stations ?? [];
  const available = new Map();
  for (const s of stations) {
    const machine = s.machine_code && machines[s.machine_code];
    if (s.enabled !== false && Array.isArray(s.outputs) && machine &&
        machine.status !== 'down' && machine.status !== 'maintenance') {
      available.set(s.code, s);
    }
  }
  const routes = findRoutes(stations, available);
  if (!routes.length) {
    return { routes, frames: [], duration: 0,
      issue: '没有从入口到出口的可用路线。请在产线设备中检查传送带方向、设备绑定及运行状态。' };
  }

  const frames = [];
  const freeAt = new Map();
  let start = 0;
  let duration = 0;
  for (let i = 0; i < routes.length * 2; i++) {
    const route = i % routes.length;
    const path = routes[route];
    const segments = [];
    let stage = 0;
    let time = 0;
    function add(from, to, action, ticks) {
      segments.push({ start: time, end: time + ticks, from, to, action, stage });
      time += ticks;
    }
    for (const [j, code] of path.entries()) {
      const next = path[j + 1];
      const [action, ticks, result = stage] = operation(available.get(code), j === 0, !next);
      add(code, code, action, ticks);
      stage = Math.max(stage, result);
      if (next) add(code, next, '转送', TRANSFER);
    }
    // 转送同时占用两端。若合流口仍忙，顺延整块的投料时间，途中无需虚构缓存工位。
    for (const s of segments) {
      start = Math.max(start, (freeAt.get(s.from) ?? 0) - s.start, (freeAt.get(s.to) ?? 0) - s.start);
    }
    for (const s of segments) {
      freeAt.set(s.from, start + s.end);
      freeAt.set(s.to, start + s.end);
      s.start = (start + s.start) / 10;
      s.end = (start + s.end) / 10;
    }
    frames.push({ id: String(i + 1).padStart(2, '0'), route, segments });
    duration = Math.max(duration, segments.at(-1).end);
    start += TRANSFER;
  }
  return { routes, frames, duration, issue: '' };
}
