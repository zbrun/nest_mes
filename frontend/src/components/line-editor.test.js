import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignStation, draftHistory, positionFrame, removeStation, wheelScale, zoomFrame } from './line-editor.js';
import { editEdge } from './line-edges.js';

const nodes = [
  { code: 'A', x: 24, y: 26, outputs: [1, 2] },
  { code: 'B', x: 250, y: 26, outputs: [2] },
  { code: 'C', x: 24, y: 218, outputs: [] },
];
const start = { draft: { stations: nodes }, past: [] };

test('Delete removes a station and its links, undo restores both directions and the selection', () => {
  const stations = removeStation(nodes, 1);
  assert.deepEqual(stations.map(n => n.outputs), [[1], []]);
  const state = draftHistory(start, { type: 'edit', index: 1, patch: { stations } });
  assert.equal(state.past.at(-1).index, 1);
  assert.deepEqual(draftHistory(state, { type: 'undo' }), start);
  assert.deepEqual(removeStation(nodes.map(n => ({ ...n, outputs: null })), 1).map(n => n.outputs), [null, null]);
});

test('edge deletion is independent, text changes group together and opening a new draft clears undo', () => {
  const edge = { from: 0, to: 1 };
  const deleted = draftHistory(start, { type: 'edit', edge, patch: { stations: editEdge(nodes, edge, null) } });
  assert.deepEqual(deleted.draft.stations[0].outputs, [2]);
  assert.equal(deleted.past[0].edge, edge);
  const group = Symbol();
  const typed = ['a', 'ab', 'abc'].reduce((state, name) =>
    draftHistory(state, { type: 'edit', patch: { name }, group }), deleted);
  assert.equal(typed.past.length, 2);
  const first = draftHistory(typed, { type: 'undo' });
  assert.equal(first.draft, deleted.draft);
  assert.deepEqual(draftHistory(first, { type: 'undo' }), start);
  assert.deepEqual(draftHistory(typed, { type: 'open', draft: start.draft }), start);
});

test('moving and dropping snap to both axes within seven screen pixels, Alt bypasses guides', () => {
  const raw = { x: 255, y: 213 };
  const snapped = alignStation(nodes, -1, raw, 1);
  assert.deepEqual(snapped.point, { x: 250, y: 218 });
  assert.equal(snapped.guides.length, 2);
  assert.deepEqual(alignStation(nodes, -1, raw, 2), { point: raw, guides: [] });
  assert.deepEqual(alignStation(nodes, -1, raw, 1, true), { point: raw, guides: [] });
  assert.deepEqual(alignStation(nodes, 1, { x: 253, y: 31 }, 1).point, { x: 253, y: 26 });
  assert.deepEqual(alignStation(nodes, -1, { x: 24, y: 26 }, 1).guides, []);
});

test('wheel keeps the same point under the cursor after panning on either side of the origin', () => {
  for (const offset of [-350, 200]) {
    const size = { clientWidth: 800, clientHeight: 500 };
    const frame = positionFrame(size, offset, offset);
    for (const ratio of [1.25, 0.5]) {
      const zoom = zoomFrame({ ...size, ...frame }, frame, ratio, 400, 380);
      assert.equal(zoom.scrollLeft + 400 - zoom.left, (offset + 400) * ratio);
      assert.equal(zoom.scrollTop + 380 - zoom.top, (offset + 380) * ratio);
    }
  }
  assert.equal(wheelScale(2, -120, 0), 2);
  assert.equal(wheelScale(0.25, 1, 1), 0.25);
  assert.ok(wheelScale(1, -1, 2) > 1);
});
