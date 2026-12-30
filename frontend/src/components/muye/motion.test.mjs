import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Scene, Vector3 } from 'three'
import { catalog, cutters } from './catalog.mjs'
import { makeFoam } from './foam.mjs'
import { pose, stages, stock } from './motion.mjs'
import { buildRig } from './scene.mjs'

const paths = {
  GHL8: 'z', GHH8: 'zzz', 'GV6-GHH8': 'zy',
  GV8: 'y', GV6: 'y', V6: 'y', HV6: 'yz', GH5: 'z',
  H7S: 'z', H6S: 'z', H5S: 'z', LHV4: 'z', LH5: 'z',
}

function near(actual, expected, label) {
  // Mesh vertices are Float32 metres. The tolerance only covers geometry rounding.
  assert.ok(Math.abs(actual - expected) < .0001, label + ': ' + actual + ' ≠ ' + expected)
}

function setup(spec) {
  const rig = buildRig(spec)
  const scene = new Scene()
  scene.add(rig.root)
  const at = t => pose(spec, rig, t)
  const { foam, guides, update } = makeFoam(scene, rig, spec, at(0))
  function seek(t) {
    const state = at(t)
    update(state, t)
    scene.updateMatrixWorld(true)
    return state
  }
  function during(pass, fraction) {
    let a = 0, b = 1
    for (let i = 0; i < 36; i++) {
      const t = (a + b) / 2
      if (at(t).cuts[pass].progress < fraction) a = t
      else b = t
    }
    return seek(b)
  }
  return { rig, foam, guides, at, seek, during }
}

function bladeBounds(rig, axis) {
  const horizontal = axis === 'z'
  const boxes = []
  const mount = horizontal ? rig.head : rig.carriage
  mount.traverse(mesh => {
    if (!mesh.isMesh) return
    const box = new Box3().setFromObject(mesh)
    const size = box.getSize(new Vector3())
    const spansStock = horizontal ? size.y > stock.width : size.z > stock.height
    if (spansStock && size.x < .065 && size[axis] < .04) boxes.push(box)
  })
  assert.equal(boxes.length, 1, '应有一把横跨泡块的活动刀具')
  return boxes[0]
}

// Read the actual cross-section of each rendered solid, independent of its triangle order.
function sections(foam, x) {
  const point = new Vector3()
  return foam.children.map(mesh => {
    const bounds = new Box3()
    const positions = mesh.geometry.attributes.position
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld)
      if (Math.abs(point.x - x) < .0001) bounds.expandByPoint(point)
    }
    assert.ok(!bounds.isEmpty(), '切割位置必须落在泡块截面内')
    return bounds
  })
}

test('目录中的 13 款切割机均有独立演示，其他产品不参与切割', () => {
  assert.deepEqual(cutters.map(s => s.id).sort(), Object.keys(paths).sort())
  assert.equal(new Set(catalog.map(s => s.id)).size, catalog.length)
  for (const spec of catalog) assert.equal(Boolean(spec.duration), Object.hasOwn(paths, spec.id))
})

for (const spec of cutters) {
  const { id } = spec
  test(id + ' 每次进刀的前、中、后段，实体刀、指示线与成形面均对齐', () => {
    const { rig, foam, guides, during } = setup(spec)
    for (const [index, axis] of [...paths[id]].entries()) {
      for (const fraction of [.25, .5, .75]) {
        const state = during(index, fraction)
        assert.equal(state.cutting, true)
        assert.equal(state.cuts[index].axis, axis)
        assert.equal(state.vertical, axis === 'y')
        assert.equal(state.horizontal, axis === 'z')
        const knife = bladeBounds(rig, axis)
        const center = knife.getCenter(new Vector3())
        const reverse = id === 'GHH8' && index === 1
        near(center.x, state.x + (reverse ? -1 : 1) * (.5 - fraction) * stock.length, '刀具相对进料位置')
        near(center.x, guides.position.x, '刀口标记所在工位')
        near(center[axis], guides.position[axis], '刀口标记横向或高度位置')
        const faces = sections(foam, center.x)
        const above = faces.map(b => b.min[axis]).filter(v => Math.abs(v - center[axis]) < .0001)
        const below = faces.map(b => b.max[axis]).filter(v => Math.abs(v - center[axis]) < .0001)
        assert.ok(above.length && below.length, '第 ' + (index + 1) + ' 刀 ' + fraction * 100 + '% 处必须有两个相接的切面')
      }
    }
  })

  test(id + ' 进度可回放，整料切成独立成品后再分离', () => {
    const { rig, foam, at, seek } = setup(spec)
    const timeline = stages(spec).map(([t]) => t)
    assert.equal(timeline[0], 0)
    assert.deepEqual(timeline, [...new Set(timeline)].sort((a, b) => a - b))
    const frames = Array.from({ length: 201 }, (_, i) => at(i / 200))
    assert.ok(frames[0].cuts.every(c => c.progress === 0))
    assert.ok(frames.at(-1).cuts.every(c => c.progress === 1))
    for (const [i, state] of frames.entries()) {
      for (const [j, cut] of state.cuts.entries()) {
        assert.ok(cut.progress >= 0 && cut.progress <= 1)
        if (i) assert.ok(cut.progress >= frames[i - 1].cuts[j].progress, '已切开的部分不能回退')
      }
      if (state.release > 0) assert.ok(state.cuts.every(c => c.progress === 1), '全部切完才允许分离')
    }
    const middle = seek(.613)
    const sample = sections(foam, middle.x)
    const done = seek(1)
    assert.equal(done.release, 1)
    const pieces = sections(foam, done.x)
    assert.equal(pieces.length, paths[id].length === 1 ? 2 : 4)
    for (const [i, part] of pieces.entries()) {
      assert.ok(part.max.z > part.min.z && part.max.y > part.min.y)
      for (const other of pieces.slice(0, i)) {
        assert.ok(part.max.y < other.min.y || other.max.y < part.min.y ||
          part.max.z < other.min.z || other.max.z < part.min.z, '分料后的各截面之间须留有间隙')
      }
    }
    seek(0)
    const raw = new Box3().setFromObject(foam, true)
    near(raw.max.z - raw.min.z, stock.height, '原泡高度')
    near(raw.min.z, rig.bed, '原泡底面')
    assert.deepEqual(seek(.613), middle)
    assert.deepEqual(sections(foam, middle.x), sample)
  })
}

test('H5S、GH5、H7S、LH5 工作台与泡块同步回转 90°，完成定位后再进刀', () => {
  for (const id of ['H5S', 'GH5', 'H7S', 'LH5']) {
    const { rig, foam, seek, during } = setup(cutters.find(s => s.id === id))
    const start = seek(0)
    near(Math.abs(start.rotation), Math.PI / 2, '原始角度')
    for (const t of [.05, .1, .15]) {
      const state = seek(t)
      assert.ok(Math.abs(state.rotation) > 0 && Math.abs(state.rotation) < Math.PI / 2)
      near(rig.turntable.rotation.z, foam.rotation.z, '回转角同步')
      near(state.x, start.x, '定位时滑台停止')
      assert.equal(state.cutting, false)
    }
    during(0, .25)
    near(rig.turntable.rotation.z, 0, '进刀角度')
    near(rig.table.position.x, foam.position.x, '滑台同步')
  }
})

test('HV6 先立切，避让并退回后再横切', () => {
  const { rig, during, seek } = setup(cutters.find(s => s.id === 'HV6'))
  const first = during(0, .75)
  assert.ok(first.z > stock.height && first.cuts[1].progress === 0)
  const change = seek(.48)
  assert.ok(change.y > stock.width / 2 && change.z > stock.height)
  assert.equal(change.cutting, false)
  const second = during(1, .25)
  assert.ok(second.x < first.x && second.y > stock.width / 2)
  assert.notEqual(rig.hx, rig.vx)
})

test('GHH8 三刀在原泡外换高，往返后得到四层等厚片材', () => {
  const { rig, during, seek } = setup(cutters.find(s => s.id === 'GHH8'))
  for (const t of [.34, .58]) {
    const state = seek(t)
    assert.equal(state.cutting, false)
    assert.ok(Math.abs(state.x - state.station) > stock.length / 2)
  }
  for (const i of [0, 1, 2]) {
    const state = during(i, .5)
    near(state.z, stock.height * (i + 1) / 4, '第 ' + (i + 1) + ' 层高度')
    near(bladeBounds(rig, 'z').getCenter(new Vector3()).z, rig.bed + state.z, '实际分层高度')
  }
})

test('GV6-GHH8 先水平切片，再跨工位输送，最后垂直裁切', () => {
  const { rig, during, seek } = setup(cutters.find(s => s.id === 'GV6-GHH8'))
  const first = during(0, .5)
  near(first.x, rig.hx, '水平工位')
  assert.equal(first.cuts[1].progress, 0)
  const between = seek(.475)
  assert.ok(between.x - stock.length / 2 > rig.hx && between.x + stock.length / 2 < rig.vx)
  assert.equal(between.cutting, false)
  const second = during(1, .5)
  near(second.x, rig.vx, '垂直工位')
  assert.equal(second.cuts[0].progress, 1)
})
