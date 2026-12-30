import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectFoam } from './foam-isometric.js';
import { examplePlan } from './simulation-example.js';
import { routingPicture } from '../routing-preview.js';

const points = polygon => polygon.split(' ').map(point => point.split(',').map(Number));

test('the moving preview reflects the original block, separated sheets and finished seat pieces', () => {
  const frame = step => projectFoam(routingPicture(examplePlan.foam, examplePlan.steps, step));
  const raw = frame(-1), sliced = frame(0), finished = frame(2);
  assert.equal(raw.blocks.length, 1);
  assert.equal(sliced.blocks.length, 2);
  assert.equal(finished.blocks.length, 4);
  assert.notEqual(raw.blocks[0].fill, finished.blocks[0].fill);
  assert.equal(new Set(finished.blocks.map(b => b.roof)).size, 4);
  const [x, y, width, height] = finished.viewBox.split(' ').map(Number);
  for (const block of finished.blocks) {
    for (const face of [block.front, block.roof, block.side]) {
      for (const [u,v] of points(face)) assert.ok(u > x && u < x + width && v > y && v < y + height);
    }
  }
});

test('uneven slices keep their thickness and share the cut face with the indicated blade', () => {
  const part = { x: 0, y: 0, l: 600, w: 500, fill: '#608bd3' };
  const parts = [{ ...part, z: 40, top: 140 }, { ...part, z: 0, top: 40 }];
  const plane = [[0,0,40], [600,0,40], [600,500,40], [0,500,40]];
  const flat = projectFoam({ parts, plane });
  const thickness = b => {
    const corners = points(b.front);
    return corners[0][1] - corners[3][1];
  };
  assert.ok(Math.abs(thickness(flat.blocks[0]) / thickness(flat.blocks[1]) - 0.4) < 1e-8);
  assert.equal(flat.blocks[0].roof, flat.blade);
  const upright = projectFoam({ parts, plane, rotation: -Math.PI / 2 });
  assert.equal(upright.blocks[0].roof, upright.blade);
  assert.notDeepEqual(upright.viewBox, flat.viewBox);
});
