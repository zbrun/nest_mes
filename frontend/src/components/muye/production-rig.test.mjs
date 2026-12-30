import test from 'node:test'
import assert from 'node:assert/strict'
import { Raycaster, Vector3 } from 'three'
import { catalog } from './catalog.mjs'
import { productionRig } from './production-rig.mjs'

function distance(rig, origin, direction) {
  rig.root.updateMatrixWorld(true)
  const ray = new Raycaster(new Vector3(...origin), new Vector3(...direction))
  return ray.intersectObject(rig.root, true)[0]?.distance ?? Infinity
}

test('catalog machines and the trial line have belts or rollers at both ports and a clear idle feed path', () => {
  const stations = [...catalog.map(s => ({ kind: s.kind, model: s.id })),
    { kind: 'GHL', model: 'GHL4' }, { kind: 'manual', model: 'manual' }, { kind: 'manual', model: 'manual-sort' }]
  for (const node of stations) {
    const rig = productionRig(node)
    const { root, length, span, bed } = rig
    assert.ok(root.isGroup && root.scale.equals(new Vector3(1, 1, 1)))
    assert.ok(span >= 1.36 && length >= 1.85 && bed > 0)
    rig.update(null, 0)
    for (const side of [-1, 1]) {
      for (const y of [-.64, .07, .64]) {
        const d = distance(rig, [side * (length / 2 - .072), y, bed + .64], [0, 0, -1])
        assert.ok(Math.abs(d - .64) < .01, node.model + ' port at ' + side + ' has no support near deck height')
        for (const height of [.06, .32, .61]) {
          const front = distance(rig, [-length / 2 - .1, y, bed + height], [1, 0, 0])
          assert.ok(front > length, node.model + ' obstructs a travelling block')
          if (node.kind === 'manual') {
            const across = distance(rig, [side * .9, -span / 2 - .1, bed + height], [0, 1, 0])
            assert.ok(across > span, 'workbench blocks side loading')
          }
        }
      }
    }
  }
})

test('blade movement is repeatable at an absolute time and clears the product when stopped', () => {
  for (const [model, kind, action, t, height] of [['GHL4', 'GHL', '立切', .4, .32], ['GHH8', 'GHH', '片切', .23, .155]]) {
    const rig = productionRig({ model, kind })
    assert.equal(rig.schematic, model === 'GHL4')
    assert.ok(rig.caption.includes(model))
    assert.ok(!rig.caption.includes('GV6'))
    const blade = () => distance(rig, [-2, 0, rig.bed + height], [1, 0, 0])
    rig.update(action, t)
    const first = blade()
    assert.ok(Math.abs(first - 2) < .025)
    rig.update(null, 0)
    assert.equal(blade(), Infinity)
    rig.update(action, t)
    assert.equal(blade(), first)
  }
})

test('a 1.36 × 0.62 m cross-section stays above the roller table for the whole turnover', () => {
  const rig = productionRig({ kind: 'manual', model: 'manual' })
  let previous = 0
  for (let step = 0; step <= 100; step++) {
    const { roll, lift } = rig.update('翻转', step / 100)
    assert.ok(roll >= previous)
    previous = roll
    for (const y of [-.68, .68]) for (const z of [-.31, .31]) {
      const corner = new Vector3(0, y, z).applyAxisAngle(new Vector3(1, 0, 0), roll)
      assert.ok(corner.z + .31 + lift >= -1e-9)
    }
  }
  assert.equal(previous, Math.PI)
  assert.deepEqual(rig.update(null, 0), { roll: 0, lift: 0 })
})

test('the infeed bay holds full-width foam, the outfeed bay holds separate packs above the same open dock', () => {
  const input = productionRig({ kind: 'WCS', model: 'STORE', outputs: ['AH', 'BH'] })
  const output = productionRig({ kind: 'WCS', model: 'STORE', outputs: [] })
  assert.match(input.caption, /原泡/)
  assert.match(output.caption, /成品/)
  for (const rig of [input, output]) {
    assert.ok(distance(rig, [-2.2, 0, rig.bed + .62], [1, 0, 0]) > rig.length)
    for (const x of [-.7, .7]) assert.ok(distance(rig, [x, -2, 2.47], [0, 1, 0]) < 1.1)
  }
  assert.ok(distance(input, [0, -2, 2.47], [0, 1, 0]) < 1.1)
  assert.equal(distance(output, [0, -2, 2.47], [0, 1, 0]), Infinity)
})
