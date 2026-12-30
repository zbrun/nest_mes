import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFoamTimeline, foamAt, seekCut } from './foam-simulation.js';
import { examplePlan, exampleReport } from './simulation-example.js';

function after(timeline, n) {
  const { index, fraction } = seekCut(timeline, n);
  return foamAt(timeline, index, fraction);
}

test('the stock, sliced layers and four real seats follow their own machine tasks', () => {
  const timeline = buildFoamTimeline(examplePlan, exampleReport.tasks);
  const stock = foamAt(timeline, 2, 1);
  assert.deepEqual(stock.size, [600, 1000, 200]);
  assert.equal(stock.parts.length, 1);
  assert.equal(stock.cutCount, 0);
  assert.equal(stock.lastCut, undefined);
  const slicing = foamAt(timeline, 3, 0.5);
  assert.equal(slicing.parts.length, 1);
  assert.equal(foamAt(timeline, 3, 0.7), slicing);
  assert.deepEqual(slicing.plane, [[0, 0, 100], [600, 0, 100], [600, 1000, 100], [0, 1000, 100]]);
  const sliced = after(timeline, 1);
  assert.equal(sliced.lastCut, slicing.activeCut);
  assert.equal(sliced.activeCut, null);
  assert.deepEqual(sliced.parts.map(p => [p.min[2], p.max[2]]), [[0, 100], [100, 200]]);
  const moving = foamAt(timeline, 6, 0.9);
  assert.equal(foamAt(timeline, 7, 0.5), moving);
  assert.equal(moving.cutCount, 1);
  assert.equal(moving.plane, undefined);
  assert.ok(moving.parts[1].z > moving.parts[0].top);
  const vertical = foamAt(timeline, 8, 0.75);
  assert.ok(vertical.plane.every(([x, y]) => y === 500 && (x === 0 || x === 600)));
  assert.equal(Math.min(...vertical.plane.map(p => p[2])), moving.parts[0].z);
  assert.equal(Math.max(...vertical.plane.map(p => p[2])), moving.parts[1].top);
  const finished = foamAt(timeline, 11, 1);
  assert.equal(finished.lastCut, vertical.activeCut);
  assert.equal(finished.finishedCount, 4);
  assert.equal(finished.scrapCount, 0);
  assert.deepEqual(finished.parts.map(p => p.min), [[0, 0, 0], [0, 500, 0], [0, 0, 100], [0, 500, 100]]);
  assert.ok(finished.parts.every(p => p.l === 600 && p.w === 500 && p.top - p.z === 100));
  assert.deepEqual(after(timeline, 1), sliced);
  assert.deepEqual(after(timeline, 0), stock);
});

test('each preview and each GHL group cuts only its own region; repeated layers share the knife', () => {
  const stock = { min: [0, 0, 0], max: [900, 600, 350] };
  const slab = { ...stock, max: [900, 600, 100] };
  const top = { min: [0, 0, 200], max: [900, 600, 300] };
  const layer = {
    z: 0, repeat: 2, thickness: 100,
    parts: [{ x: 0, y: 0, l: 400, w: 600 }, { x: 400, y: 0, l: 400, w: 600 }],
  };
  const foam = {
    length_mm: 900, width_mm: 600, height_mm: 350, material: '45D',
    sections: [{ x: 0, length: 900, layers: [
      layer, { ...layer, z: 200, repeat: 1, parts: [{ x: 0, y: 0, l: 600, w: 600 }] },
    ] }],
  };
  const steps = [
    { operation: '片切', previews: [{ region: stock, cuts: [100, 200, 300].map(position => ({ ...stock, axis: 2, position })) }] },
    { operation: '立切 · 横切', previews: [
      { region: slab, cuts: [
        { ...slab, axis: 0, position: 800 },
        { min: [0, 0, 0], max: [800, 600, 100], axis: 0, position: 400 },
      ] },
      { region: top, cuts: [{ ...top, axis: 0, position: 600 }] },
    ] },
  ];
  const tasks = [
    { step_index: 0, action: '片切', preview_index: 0, group_index: 0 },
    { step_index: 1, action: '上料' },
    { step_index: 1, action: '立切 · 横切', preview_index: 0, group_index: 0 },
    { step_index: 1, action: '立切 · 横切', preview_index: 0, group_index: 1 },
    { step_index: 1, action: '立切 · 横切', preview_index: 1, group_index: 0 },
  ];
  const timeline = buildFoamTimeline({ foam, steps }, tasks);
  assert.equal(foamAt(timeline, 0, 0.6).cutCount, 1);
  assert.equal(foamAt(timeline, 0, 0.75).cutCount, 2);
  assert.equal(foamAt(timeline, 1, 1).cutCount, 3);
  const samples = [0, 1, 2, 3, 4, 5, 6].map(n => after(timeline, n));
  assert.deepEqual(samples.map(p => p.cutCount), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(samples.map(p => p.parts.length), [1, 2, 3, 4, 6, 8, 9]);
  assert.deepEqual(samples.map(p => p.finishedCount), [0, 0, 0, 0, 0, 4, 5]);
  assert.deepEqual(samples.map(p => p.scrapCount), [0, 0, 0, 1, 3, 3, 4]);
  for (const picture of samples) {
    const volume = picture.parts.reduce((sum, p) => sum + p.l * p.w * (p.top - p.z), 0);
    assert.equal(volume, 900 * 600 * 350);
  }
  assert.deepEqual(after(timeline, 3), samples[3]);
  assert.deepEqual(after(timeline, 6), samples[6]);
});
