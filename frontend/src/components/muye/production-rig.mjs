import { group, box, cyl, belt, foot, consoleUnit } from './kit.mjs'
import { buildRig, batch } from './scene.mjs'
import { byModel } from './catalog.mjs'
import { pose, stock } from './motion.mjs'

const sides = [-1, 1]
const enamel = 0xeeefe9, base = 0x16475b, trim = 0x27687a, gasket = 0x263b45
const yellow = 0xffb729, steel = 0x7f99a2
// Refinish the production scene only. Keep the catalog's original equipment geometry.
const finishes = new Map([
  [0xe8ebec, enamel], [0xc9d3dc, 0xc6d1d1], [0x273b88, base], [0x234681, base],
  [0x13606e, 0x36636a], [0x225968, 0x3e6570], [0x256274, 0x446d76],
  [0xaab9c3, 0x9eb1b7], [0x667b8d, 0x536d7a], [0x344659, gasket],
])
const ease = t => {
  const u = Math.max(0, Math.min(1, t))
  return u * u * (3 - 2 * u)
}

function beacon(root, x, y, z) {
  cyl(root, x, y, z + .024, .092, .048, gasket)
  cyl(root, x, y, z + .1, .032, .18, 'steel')
  cyl(root, x, y, z + .305, .067, .293, gasket)
  for (const [i, color] of [0x16bd96, yellow, 0xd85140].entries())
    cyl(root, x, y, z + .217 + i * .088, .072, .079, color)
}

function warning(root, x, y, z, dir) {
  const label = group(root, '夹点警示')
  label.position.set(x, y, z)
  label.rotation.z = dir
  box(label, 0, 0, 0, .343, .009, .137, yellow, 0)
  for (const dx of [-.112, 0, .112])
    box(label, dx, 0, 0, .048, .016, .13, gasket, 0).rotation.y = -.41
}

function packedStock(rack, floor) {
  for (const side of sides) {
    const x = side * .744
    box(rack, x, 0, floor + .461, 1.398, 2.056, .914, 0xe6cb9c, .054)
    for (const offset of [-.43, .43]) {
      box(rack, x + offset, 0, floor + .461, .079, 2.073, .922, trim, .009)
    }
    for (const y of sides) {
      box(rack, x, y * 1.031, floor + .55, .502, .014, .308, enamel, 0)
      box(rack, x - .116, y * 1.04, floor + .55, .145, .01, .164, gasket, 0)
      for (const z of [.51, .59]) box(rack, x + .106, y * 1.04, floor + z, .17, .01, .028, steel, 0)
    }
  }
}

function conveyorSkirt(root, x, y, width, bed) {
  const side = Math.sign(y)
  box(root, x, y, bed - .339, width, .113, .333, gasket, .018)
  for (const sign of sides) {
    const center = x + sign * width * .245
    box(root, center, y + side * .04, bed - .338, width * .48, .063, .292, enamel, .014)
    box(root, center - sign * width * .157, y + side * .073, bed - .284, .127, .028, .039, 'dark')
  }
}

function store(spec, outbound) {
  const root = group(null, spec.id)
  const bed = .679, length = 4.2, span = 2.2
  // Keep one bay of the catalog's short-block rack. The first level becomes the transfer lane.
  const original = buildRig(spec).root.getObjectByName('短泡货架与堆垛机')
  const rack = group(root, outbound ? '成品库收料口' : '原泡库发料口')
  for (const mesh of [...original.children]) {
    const { x, y, z } = mesh.position
    if (Math.abs(x + 7.8) > 1.66 || Math.abs(y + 7.939) > 1.2 || z < 1.55) continue
    if (mesh.geometry.parameters?.width === 2.74) {
      if (outbound) continue
      mesh.material.color.setHex(0xffdfaa)
    }
    mesh.position.x += 7.8
    mesh.position.y += 7.939
    rack.add(mesh)
  }
  for (const level of [1, 2, 3]) {
    const z = .615 + level * 1.354
    if (outbound) packedStock(rack, z + .051)
    for (const s of sides) {
      box(rack, 0, s * 1.186, z - .04, 3.38, .143, .212, base, .014)
      box(rack, 0, s * 1.261, z + .011, 3.19, .012, .035, steel, 0)
      box(rack, -1.13, s * 1.264, z - .06, .44, .013, .09, outbound ? 0x3fbaa7 : yellow, 0)
    }
  }
  belt(root, 0, 0, bed, length, span)
  for (const a of sides) for (const b of sides) {
    box(root, a * 1.655, b * 1.18, 2.454, .152, .151, 4.908, trim)
    box(root, a * 1.655, b * 1.18, .174, .21, .18, .348, yellow)
    box(root, a * 1.655, b * 1.18, .055, .235, .18, .11, gasket)
    box(root, a * 1.655, b * 1.18, 1.02, .145, .15, .19, 'dark')
    cyl(root, a * 1.732, b * 1.18, 1.02, .045, .02, 'green', 'x')
  }
  for (const s of sides) {
    box(root, s * 1.655, 0, 1.768, .19, 2.45, .168, 'light')
    box(root, s * 1.759, 0, 1.765, .025, .78, .103, base)
    box(root, s * 1.773, 0, 1.765, .012, .45, .046, 0x44d0ad, 0)
    box(root, 0, s * 1.13, .371, 3.18, .128, .343, 'white', .016)
  }
  const head = group(root, '出入库检测')
  box(head, 0, 0, bed + .005, .055, 2.15, .009, 'yellow', 0)
  return { root, bed, span, length, head, caption: 'STORE ' + rack.name,
    move(action, t) { head.position.x = /出库|入库|上料/.test(action) ? (ease(t) - .5) * 3.8 : -1.9 } }
}

function ringCutter(model) {
  const root = group(null, model)
  const carriage = group(root, '立环刀滑座')
  const bed = .72, length = 5.8, span = 2.2
  for (const sign of sides) {
    const y = sign * 1.35
    belt(root, sign * 1.47, 0, bed, 2.86, span)
    box(root, 0, y, 1.23, .791, .352, 2.46, enamel, .039)
    box(root, 0, y, .33, .816, .37, .66, base, .022)
    box(root, 0, y, .04, .858, .424, .08, 'steel')
    for (const side of sides) {
      box(root, side * .398, y, 1.463, .018, .224, 1.37, trim)
      box(root, side * .414, y, 1.477, .018, .134, 1.234, base)
      conveyorSkirt(root, side * 1.585, sign * 1.109, 2.228, bed)
      box(root, side * 1.63, sign * 1.129, bed + .034, 2.43, .08, .084, 'silver')
      box(root, side * 2.44, sign * 1.129, bed + .085, .41, .077, .022, yellow)
    }
    box(root, sign * .19, 0, 1.96, .044, 2.38, .064, 'steel')
    cyl(root, sign * .19, 0, 1.921, .016, 2.38, 'silver', 'y')
    box(root, sign * .432, 0, 2.287, .013, 2.45, .12, base, 0)
    box(root, sign * .441, 0, 2.284, .012, .68, .056, 0x55c3b2, 0)
    box(root, 0, sign * 1.255, 2.447, .856, .538, .03, trim, .009)
    warning(root, sign * .42, y, 2.248, sign * Math.PI / 2)
  }
  box(root, 0, 0, 2.234, .755, 2.74, .155, gasket, .022)
  box(root, 0, 0, 2.319, .856, 2.966, .246, enamel, .043)
  box(root, 0, 0, 2.431, .376, 1.922, .046, 'light', .013)
  box(root, 0, 0, 2.453, .208, 1.856, .018, 'steel')
  box(root, 0, 0, .29, .18, 2.42, .11, 'steel')
  for (const z of [.43, 1.99]) {
    box(carriage, 0, 0, z, .285, .23, .18, 'blue', .022)
    cyl(carriage, .146, 0, z, .077, .024, 'silver', 'x')
    cyl(carriage, .162, 0, z, .029, .017, 'dark', 'x', 8)
  }
  cyl(carriage, 0, 0, 1.841, .044, .131, 'steel')
  box(carriage, 0, 0, 1.16, .023, .011, 1.34, 'silver', 0)
  box(root, 0, -1.635, 1.193, .78, .379, 2.21, base, .032)
  box(root, 0, -1.782, 1.282, .744, .12, 1.894, enamel, .021)
  box(root, 0, -1.845, 1.552, .567, .02, .969, gasket, .008)
  box(root, 0, -1.86, 1.552, .481, .012, .868, 0x466575, 0)
  for (const z of [.66, 1.762]) {
    cyl(root, 0, -1.866, z, .18, .024, 'steel', 'y')
    cyl(root, 0, -1.881, z, .128, .014, gasket, 'y')
    cyl(root, 0, -1.89, z, .069, .017, 'silver', 'y', 8)
  }
  warning(root, 0, -1.876, 1.224, 0)
  consoleUnit(root, .76, -1.57, .22)
  beacon(root, 0, -1.35, 2.46)
  return { root, bed, span, length, carriage, schematic: true, caption: model + ' 立环刀示意',
    move(action, t) {
      const travel = /切|分宽|分段/.test(action) ? ease(t / .8) - ease((t - .8) / .2) : 0
      carriage.position.y = .985 - 1.97 * travel
    } }
}

function turningDeck(root, bed) {
  box(root, 0, 0, bed - .07, 1.73, 1.954, .136, base, .018)
  cyl(root, 0, 0, bed - .017, .795, .034, trim, 'z', 48)
  cyl(root, 0, 0, bed - .004, .66, .014, 'steel', 'z', 48)
  cyl(root, 0, 0, bed, .61, .014, base, 'z', 48)
  for (let i = 0; i < 6; i++) {
    const phi = Math.PI * i / 3
    cyl(root, .515 * Math.cos(phi), .515 * Math.sin(phi), bed + .008, .038, .009, 'silver', 'z', 8)
  }
  for (const side of sides) {
    for (const y of [-.818, .818]) {
      box(root, side * .937, y, bed - .051, .136, .284, .106, yellow)
    }
    box(root, side * 1.349, 0, .296, .809, 1.976, .442, base, .024)
    box(root, side * 1.35, -1.005, .344, .646, .058, .243, 'light')
  }
}

function workbench(sorting) {
  const root = group(null, sorting ? '分拣台' : '翻转台')
  const bed = .72, length = 3.8, span = 2.2
  for (const sign of sides) {
    const y = sign * 1.03
    box(root, 0, y, .18, 3.54, .08, .092, 'blue')
    box(root, 0, y, bed - .11, length, .13, .165, 'blue')
    for (const x of [-1.73, 0, 1.73]) {
      foot(root, x, y, .11)
      box(root, x, y, .369, .092, .096, .55, 'steel')
      box(root, x, y, .57, .15, .105, .105, 'light')
    }
    box(root, 0, y, bed - .01, length, .133, .02, 'silver')
  }
  for (let i = -12; i <= 12; i++) {
    if (!sorting && Math.abs(i) <= 6) continue
    cyl(root, i * .152, 0, bed - .07, .07, 1.95, Math.abs(i) === 11 ? trim : 'silver', 'y', 16)
  }
  for (const sign of sides) {
    box(root, sign * 1.732, 0, .18, .09, 2.01, .08, 'blue')
    box(root, sign * 1.73, -1.1, .594, .26, .055, .166, 'white')
    for (const i of [-1, 0, 1]) cyl(root, sign * 1.73 + .071 * i, -1.138, .594,
      .025, .03, ['green', 'dark', 'red'][i + 1], 'y', 10)
  }
  if (sorting) {
    for (const side of sides) {
      conveyorSkirt(root, 0, side * 1.036, 3.389, bed)
      box(root, 0, side * .958, bed - .011, 3.78, .091, .019, trim)
      box(root, side * 1.74, 0, bed - .064, .286, 1.816, .128, base)
      box(root, side * 1.74, 0, bed + .007, .13, .586, .012, yellow)
    }
    consoleUnit(root, 1.67, -1.46, .24)
    const head = group(root, '分拣扫码架')
    for (const y of [-.965, .965]) {
      box(head, 0, y, 1.18, .154, .111, 1.005, enamel, .014)
      box(head, 0, y, .79, .245, .157, .18, base)
      box(head, 0, y, 1.526, .176, .126, .175, trim)
    }
    box(head, 0, 0, 1.644, .255, 2.059, .165, base, .023)
    box(head, 0, 0, 1.615, .355, .586, .225, enamel, .019)
    box(head, 0, 0, 1.505, .271, .508, .077, 'dark')
    box(head, 0, 0, 1.464, .054, .425, .017, 0x40d0ae, 0)
    for (const y of [-.66, .66]) box(head, 0, y, 1.726, .124, .379, .017, 0x67ddbe)
    return { root, bed, span, length, head, schematic: true, caption: '人工分拣台示意',
      move(action, t) {
        head.position.x = -1.47 + (/分拣|交接|打包/.test(action) ? 2.94 * Math.sin(Math.PI * t) ** 2 : 0)
      } }
  }
  turningDeck(root, bed)
  const table = group(root, '翻转升降架')
  const turntable = group(table, '翻转夹板')
  const press = group(root, '升降导杆')
  press.position.z = .26
  for (const sign of sides) {
    const x = sign * .952
    box(root, x, 0, .18, .133, 2.05, .092, 'blue')
    cyl(root, x, 0, .29, .071, .16, 'dark')
    cyl(press, x, 0, .5, .035, 1, 'silver')
    box(table, x, 0, -.136, .085, .11, .33, 'steel')
    cyl(table, x, 0, 0, .087, .1, 'blue', 'x')
    box(turntable, sign * .94, 0, 0, .03, .58, .172, 'yellow', .012)
    for (const y of [-.207, .207]) box(turntable, sign * .922, y, 0, .016, .135, .145, 'dark')
  }
  return { root, bed, span, length, table, turntable, press, schematic: true, caption: '人工翻转台示意',
    move(action, t) {
      const p = /翻转/.test(action) ? t : 0
      const engagement = ease(p / .16) - ease((p - .84) / .16)
      const roll = Math.PI * ease((p - .16) / .68)
      // Half extents of the moving 1.36 × 0.62 m cross-section, projected on Z.
      const lift = Math.max(0, .68 * Math.sin(roll) + .31 * Math.abs(Math.cos(roll)) - .31 + .035 * engagement)
      turntable.rotation.x = roll
      table.position.z = bed - .16 + .47 * engagement + lift
      press.scale.z = table.position.z - press.position.z
      return { roll, lift }
    } }
}

function slicerPanels({ root, bed, head, press }) {
  const bridge = bed + .55
  for (const sign of sides) {
    const y = sign * 1.505
    box(root, sign * 2.584, 0, bed - .01, .032, 2.2, .02, 'silver', 0)
    box(head, 0, y, bridge + .758, .649, .289, 1.62, enamel, .034)
    box(head, 0, y, bridge + .067, .663, .321, .281, base, .015)
    box(head, 0, y, bridge + 1.394, .666, .321, .314, trim, .02)
    box(head, 0, sign * 1.657, bridge + .732, .449, .029, .77, 'light', .011)
    box(head, 0, sign * 1.68, bridge + .887, .318, .018, .206, gasket)
    box(head, 0, sign * 1.691, bridge + .892, .231, .013, .087, 0x67ddbe, 0)
    warning(head, 0, sign * 1.688, bridge + .53, 0)
    for (const end of sides) {
      const x = end * 2.514
      conveyorSkirt(root, end * 1.509, sign * 1.21, 1.906, bed)
      box(root, x, sign * 1.18, bed + .116, .152, .141, .316, base)
      box(root, x, sign * 1.18, 2.372, .156, .137, .173, trim)
      box(press, x, sign * 1.186, bed + .857, .17, .167, .165, base)
      box(press, x, sign * 1.186, bed + .899, .171, .17, .046, yellow)
    }
  }
  box(head, 0, 0, bridge + 1.466, .636, 2.899, .235, enamel, .023)
  box(head, 0, 0, bridge + 1.582, .303, 1.894, .029, base)
  box(head, 0, 0, bridge + 1.6, .117, .744, .011, trim, 0)
  beacon(root, -.58, 1.94, 2.14)
}

function catalogCutter(spec) {
  const rig = buildRig(spec)
  if (spec.id === 'GV6-GHH8') {
    const parent = group(null, spec.id)
    // Actual upstream bed begins at -9.455 m, downstream lift ends at +12.118 m.
    rig.root.position.x = -(12.118 - 9.455) / 2
    parent.add(rig.root)
    rig.root = parent
    rig.length = 12.118 + 9.455
  }
  if (spec.id === 'GV8') rig.length = 6.53
  if (spec.id === 'GHH8') slicerPanels(rig)
  if (rig.turntable) {
    // The existing sliding decks end before their guide rails. Add aligned roller transfers.
    rig.span = spec.id === 'H7S' ? 2.15 : 2.2
    for (const sign of sides) {
      const width = rig.length / 2 - 1.13
      for (let i = 0; i < 10; i++)
        cyl(rig.root, sign * (1.13 + width * (i + .5) / 10), 0, rig.bed - width / 20,
          width / 20, rig.span, 'silver', 'y', 12)
      for (const side of sides)
        box(rig.root, sign * (1.13 + width / 2), side * (rig.span / 2 + .025),
          rig.bed - .085, width, .048, .117, 'blue')
    }
  }
  rig.caption = spec.id + ' ' + spec.title
  rig.move = (action, t) => {
    const cutting = /切|裁|分宽|分段/.test(action)
    const state = pose(spec, rig, cutting ? t : 0)
    const weight = cutting ? ease(t / .1) - ease((t - .87) / .13) : 0
    const cutHeight = spec.mode === 'slice' ? state.z * .62 / stock.height : state.z
    if (rig.head) rig.head.position.z = .4 + weight * (cutHeight - .95)
    if (rig.press) rig.press.position.z = state.pressLift - (stock.height - .62) * (1 - state.pressLift / .242)
    if (rig.carriage) rig.carriage.position.y = .99 + weight * (state.y - .99)
  }
  return rig
}

function transfer(node, spec) {
  const root = group(null, node.model || node.kind)
  const bed = .72, span = 2.2, length = 3.8
  belt(root, 0, 0, bed, length, span)
  if (spec?.id === 'AGV') {
    const table = buildRig(spec).root
    root.add(table)
    table.rotation.z = Math.PI / 2
    return { root, bed, length, span, table, caption: 'AGV 海绵抱夹机器人',
      move(action, t) { table.position.y = -2.83 + (/搬运|接料/.test(action) ? 1.67 * Math.sin(Math.PI * t) ** 2 : 0) } }
  }
  return { root, bed, length, span, schematic: true, caption: (node.model || node.name || '工位') + ' 输送台示意' }
}

export function productionRig(node) {
  const spec = byModel.get(node.model)
  const rig = spec?.duration ? catalogCutter(spec)
    : spec?.id === 'STORE' ? store(spec, node.outputs?.length === 0 || /成品入库/.test(node.name))
    : node.kind === 'manual' ? workbench(node.model === 'manual-sort' || /分拣|包装/.test(node.name))
    : node.kind === 'GHL' ? ringCutter(node.model || '立切')
    : transfer(node, spec)
  rig.root.traverse(part => {
    const color = part.material?.color
    const tone = color && finishes.get(color.getHex())
    if (tone != null) color.setHex(tone)
  })
  batch(rig)
  const { root, bed, length, span, schematic = false, caption } = rig
  function update(action, progress = 0) {
    return rig.move?.(action || '', Math.max(0, Math.min(1, progress)))
  }
  update(null, 0)
  return { root, bed, length, span, schematic, caption, update }
}
