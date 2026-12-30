import { useCallback, useEffect, useRef, useState } from 'react';

export async function api(path, options) {
  const response = await fetch('/api' + path, options);
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    throw new Error(typeof data.detail === 'string' ? data.detail : '请检查输入值及其范围');
  }
  return data;
}

export function json(method, data) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

// 上一轮结束后再计时。手动刷新合并为一次后续读取，不打断尚未返回的请求。
export function watchReads(read, accept, fail, { retryMs = 0, pollMs = 0, timeoutMs = 0 } = {}) {
  let stopped = false, queued = false, controller, timer, deadline;
  async function refresh() {
    if (stopped) return;
    if (controller) { queued = true; return; }
    clearTimeout(timer);
    controller = new AbortController();
    let delay = pollMs;
    try {
      const request = read(controller.signal);
      const result = timeoutMs ? await Promise.race([request, new Promise((_, reject) => {
        deadline = setTimeout(() => {
          reject(new Error('读取超时（' + timeoutMs / 1000 + ' 秒）'));
          controller.abort();
        }, timeoutMs);
      })]) : await request;
      if (!stopped) accept(result);
    } catch (issue) {
      delay = retryMs;
      if (!stopped) fail(issue);
    } finally {
      clearTimeout(deadline);
      controller = null;
      if (!stopped && (queued || delay)) timer = setTimeout(refresh, queued ? 0 : delay);
      queued = false;
    }
  }
  refresh();
  return { refresh, stop() {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(deadline);
    controller?.abort();
  } };
}

export function useRecords(path, active = true, retryMs = 0, { timeoutMs, pollMs, validate } = {}) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [readAt, setReadAt] = useState(0);
  const reader = useRef(null);
  const refresh = useCallback(() => { reader.current?.refresh(); }, []);
  useEffect(() => {
    if (!active) return;
    const loop = watchReads(signal => api(path, { signal }), data => {
      if (validate && !validate(data)) throw new Error('接口返回的数据不完整');
      setRecords(data);
      setError('');
      setReadAt(Date.now());
    }, issue => {
      setError(issue instanceof SyntaxError ? '接口未返回有效数据'
        : issue instanceof TypeError ? '无法连接服务器' : issue.message);
    }, { retryMs, pollMs, timeoutMs });
    reader.current = loop;
    return () => { loop.stop(); reader.current = null; };
  }, [path, active, retryMs, timeoutMs, pollMs, validate]);
  return [records, error, refresh, Boolean(readAt), readAt];
}

export function useProductionLines(active, retryMs = 0) {
  const [lines, error, refresh] = useRecords('/production/lines', active, retryMs);
  const simulationCodes = new Set(lines.filter(line => line.simulation).map(line => line.code));
  return [lines.filter(line => !line.simulation), error, refresh, simulationCodes];
}

// 只保留布置和绑定。运行状态、程序、工件、订单、人员和回执不进入本机快照。
export function lineSnapshot(lines, readAt) {
  const layout = lines.filter(l => l.id > 0 && !l.simulation).map(({ id, code, name, revision, stations }) => ({
    id, code, name, revision,
    stations: stations.map(({ code, name, kind, model, machine_code, x, y, outputs, output_ports,
      output_roles, enabled, reverse_feed, return_material }) => ({
      code, name, kind, model, machine_code, x, y, outputs, output_ports, output_roles, enabled, reverse_feed, return_material,
    })),
  }));
  return { lines: layout, readAt };
}

const snapshotKey = source => 'nest-mes:layout:v1:' + source;
const validPort = pair => pair == null || (Array.isArray(pair) && pair.length === 2
  && pair.every(v => ['left', 'right', 'top', 'bottom'].includes(v)));

function validLayout(line) {
  if (!Number.isInteger(line.id) || typeof line.code !== 'string' || typeof line.name !== 'string') return false;
  const codes = new Set(line.stations.map(s => s.code));
  return codes.size === line.stations.length && line.stations.every(s =>
    typeof s.code === 'string' && typeof s.name === 'string' && typeof s.kind === 'string'
    && (s.model == null || typeof s.model === 'string')
    && (s.machine_code == null || typeof s.machine_code === 'string')
    && (s.x == null || Number.isFinite(s.x)) && (s.y == null || Number.isFinite(s.y))
    && (s.outputs == null || (Array.isArray(s.outputs) && s.outputs.every(c => codes.has(c))))
    && (s.output_ports == null || (Array.isArray(s.output_ports) && s.output_ports.every(validPort))));
}

export function saveLineSnapshot(snapshot, source = location.origin) {
  try {
    localStorage.setItem(snapshotKey(source), JSON.stringify(snapshot));
  } catch { /* 存储不可用时仍保留当前页面中的上次结果。 */ }
}

export function readLineSnapshot(source = location.origin) {
  try {
    const saved = JSON.parse(localStorage.getItem(snapshotKey(source)));
    if (!Number.isFinite(saved?.readAt) || saved.readAt <= 0 || !Array.isArray(saved.lines)) return null;
    const snapshot = lineSnapshot(saved.lines, saved.readAt);
    return snapshot.lines.every(validLayout) ? snapshot : null;
  } catch {
    return null;
  }
}
