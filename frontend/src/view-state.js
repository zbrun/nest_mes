import { useLayoutEffect, useState } from 'react';

const key = 'nest-mes-view';
function previousView() {
  try {
    const saved = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (saved && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
      return JSON.parse(saved) || {};
    }
  } catch { /* Storage may be unavailable. */ }
  return {};
}

export const restored = previousView();
const view = {};

export function useViewState(name, initial, options) {
  const [value, setValue] = useState(() => {
    const saved = restored[name];
    return typeof saved === typeof initial && (!options || options.includes(saved)) ? saved : initial;
  });
  useLayoutEffect(() => { view[name] = value; }, [name, value]);
  return [value, setValue];
}

const regions = {
  nav: '.navigation',
  main: '.module-area',
  equipment: '.equipment-page .arco-tabs-content-item-active',
  map: '.line-viewport',
  properties: '.line-properties',
};

export function usePagePosition(active) {
  useLayoutEffect(() => {
    function save() {
      const positions = {};
      for (const [name, selector] of Object.entries(regions)) {
        const el = document.querySelector(selector);
        if (el?.clientHeight) positions[name] = [el.scrollLeft, el.scrollTop];
      }
      try { sessionStorage.setItem(key, JSON.stringify({ ...view, positions })); } catch {}
    }
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, []);

  useLayoutEffect(() => {
    const pending = restored.positions;
    delete restored.positions;
    if (!pending || restored.module !== active) return;
    // Tables and the topology canvas get their final dimensions after API requests.
    function apply() {
      for (const [name, selector] of Object.entries(regions)) {
        if (!pending[name]) continue;
        const [x, y] = pending[name];
        if (!x && !y) { delete pending[name]; continue; }
        const el = document.querySelector(selector);
        if (!el?.clientHeight) continue;
        el.scrollLeft = x;
        el.scrollTop = y;
        if (Math.abs(el.scrollTop - y) < 1 && Math.abs(el.scrollLeft - x) < 1) delete pending[name];
      }
      if (!Object.keys(pending).length) stop();
    }
    const observer = new MutationObserver(apply);
    const events = ['pointerdown', 'wheel', 'keydown', 'touchstart'];
    const timeout = setTimeout(stop, 10000);
    function stop() {
      observer.disconnect();
      clearTimeout(timeout);
      for (const type of events) window.removeEventListener(type, stop, true);
    }
    for (const type of events) window.addEventListener(type, stop, true);
    observer.observe(document.querySelector('.workspace'), { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    apply();
    return stop;
  }, [active]);
}
