import { useEffect, useState } from 'react';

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

export function useRecords(path, active = true, retryMs = 0) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let retry;
    const load = () => api(path, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setRecords(data);
      setError('');
      setLoaded(true);
    }).catch((issue) => {
      if (controller.signal.aborted) return;
      setError(issue.message);
      if (retryMs) retry = setTimeout(load, retryMs);
    });
    load();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [path, active, revision, retryMs]);
  return [records, error, () => setRevision((value) => value + 1), loaded];
}

export function useProductionLines(active, retryMs = 0) {
  const [lines, error, refresh] = useRecords('/production/lines', active, retryMs);
  const simulationCodes = new Set(lines.filter(line => line.simulation).map(line => line.code));
  return [lines.filter(line => !line.simulation), error, refresh, simulationCodes];
}
