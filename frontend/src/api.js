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

export function useRecords(path, active = true) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    api(path, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setRecords(data);
      setError('');
      setLoaded(true);
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, [path, active, revision]);
  return [records, error, () => setRevision((value) => value + 1), loaded];
}
