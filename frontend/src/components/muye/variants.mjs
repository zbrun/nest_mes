import { THREE, group, box, cyl, rod, belt, consoleUnit } from './kit.mjs'

const sides = [-1, 1]

// The rotating deck and the travelling support underneath it have separate drives.
function slidingBed(root, id, bed, length, span) {
  const table = group(root, '纵向滑台')
  const turntable = group(table, '回转工作台')
  const conveyor = id === 'H7S'
  const frameColor = conveyor ? 'blue' : 'silver'
  for (const s of sides) {
    const y = s * .86
    box(root, 0, y, .227, length, .099, .108, 'silver')
    box(root, 0, y, .287, length - .06, .054, .016, 'steel')
    box(root, 0, y + s * .05, .225, length, .003, .012, 'steel', 0)
    for (const k of [-.44, -.15, .15, .44]) {
      const x = length * k
      box(root, x, y, .095, .099, .094, .18, frameColor)
      box(root, x, y, .012, .168, .152, .024, 'steel')
      if (s < 0) box(root, x, 0, .138, .063, 1.72, .065, frameColor)
    }
    for (const t of sides) {
      box(root, t * (length / 2 - .031), y, .232, .064, .114, .117, 'light')
      cyl(root, t * (length / 2 - .034), y + s * .06, .226, .018, .018, 'dark', 'y', 6)
      box(table, .738 * t, y, .313, .227, .12, .043, 'dark')
    }
    box(table, 0, y, .372, 1.95, .115, .1, 'blue')
    box(table, .908 * s, 0, .372, .114, 1.717, .1, 'blue')
  }
  cyl(table, 0, 0, .421, .747, .061, 'steel', 'z', 48)
  cyl(table, 0, 0, .454, .721, .02, 'black', 'z', 48)
  cyl(table, .61, -.61, .362, .082, .324, 'steel', 'y')
  box(table, .61, -.34, .372, .18, .212, .145, 0x146d9b)
  if (conveyor) {
    box(turntable, 0, 0, bed - .067, 2.106, 2.15, .134, 'belt', .014)
    for (const s of sides) {
      cyl(turntable, s * 1.051, 0, bed - .067, .067, 2.15, 'belt', 'y')
      cyl(turntable, s * 1.051, 0, bed - .067, .044, 2.262, 'silver', 'y')
      box(turntable, 0, s * 1.1, .511, 2.203, .046, .13, 'blue')
      for (const k of sides) {
        box(turntable, k * 1.013, s * 1.124, .52, .157, .009, .089, 'light')
        cyl(turntable, k * 1.051, s * 1.135, .533, .024, .02, 'steel', 'y', 8)
      }
    }
  } else {
    box(turntable, 0, 0, .508, 2.168, 2.168, .093, 'blue')
    box(turntable, 0, 0, bed - .029, 2.235, span, .056, 'silver')
    box(turntable, 0, 0, bed - .005, 2.218, span - .018, .01, id === 'LH5' ? 0x36525d : 0x187173)
    for (const s of sides) {
      for (let j = -4; j <= 4; ++j) {
        cyl(turntable, j * .246, s * (span / 2 + .002), .568, .009, .009, 'steel', 'y', 8)
        cyl(turntable, s * 1.119, j * .246, .568, .009, .009, 'steel', 'x', 8)
      }
      box(turntable, s * 1.123, 0, .568, .008, .039, .025, 'red', 0)
    }
  }
  return { table, turntable }
}

function monitor(root, x, y, angle) {
  const panel = group(root, '悬挂操作屏')
  panel.position.set(x, y, 1.107)
  panel.rotation.z = angle
  box(panel, 0, .064, .096, .068, .062, .193, 'silver')
  box(panel, 0, .044, .221, .51, .055, .301, 'black', .016)
  box(panel, 0, .013, .221, .481, .01, .274, 'screen')
  box(panel, 0, .007, .334, .473, .004, .035, 0x488ecc, 0)
  for (let i = 0; i < 4; i++) box(panel, -.166, .006, .125 + i * .05, .102, .004, .02, 'light', 0)
  for (let i = 0; i < 3; i++) box(panel, .069, .006, .139 + i * .057, .289, .004, .032, i === 1 ? 'green' : 0x528abd, 0)
  box(panel, 0, -.028, -.015, .542, .256, .033, 'light')
  box(panel, 0, -.08, .008, .308, .104, .02, 'black')
  for (let j = 0; j < 3; j++) box(panel, 0, -.053 - j * .027, .018, .272, .01, .003, 'steel', 0)
  cyl(panel, -.212, -.063, .019, .039, .025, 'yellow')
  cyl(panel, -.212, -.063, .044, .029, .034, 'red')
  cyl(panel, .202, -.068, .017, .026, .034, 'black')
}

function emblem(root, x, z) {
  cyl(root, x, -.53, z, .085, .009, 'blue', 'x', 6)
  const points = [[-.573, -.031], [-.573, .031], [-.53, -.014], [-.487, .031], [-.487, -.031]]
  for (let i = 1; i < points.length; i++) {
    const [y0, z0] = points[i - 1], [y1, z1] = points[i]
    rod(root, [x + .007, y0, z + z0], [x + .007, y1, z + z1], .006, 'white')
  }
}

function rack(root, x, y, z, height) {
  box(root, x, y, z, .036, .053, height, 'black')
  for (const s of sides) {
    const yy = y + s * .126
    box(root, x, yy, z, .026, .034, height - .124, 'silver')
    for (let i = -3; i <= 3; i++) cyl(root, x + .014, yy, z + i * .135 * height, .007, .005, 'dark', 'x', 8)
  }
}

function oscillatingKnife(root, head, bed) {
  const z = bed + .55
  for (const s of sides) {
    const y = s * 1.612
    box(root, -.298, y, 1.19, .395, .586, 2.38, 'white', .018)
    box(root, -.278, y, .014, .686, .59, .027, 'silver')
    box(root, -.291, s * 1.906, 1.2, .355, .014, 2.32, 'light')
    box(root, -.291, s * 1.915, 1.2, .339, .011, 2.298, 'white')
    for (const h of [.744, 1.445]) box(root, -.16, s * 1.932, h, .025, .032, .156, 'black')
    for (let i = 0; i < 7; i++) box(root, -.299, s * 1.924, .298 + i * .025, .265, .006, .009, 'steel', 0)
    const axis = 1.462 * s
    rack(root, -.088, axis, 1.19, 2.139)
    box(head, -.046, axis, z, .069, .437, .423, 'silver', .025)
    box(head, .011, axis, z, .099, .385, .303, 'blue', .018)
    cyl(head, .082, axis, z, .134, .067, 'silver', 'x')
    cyl(head, .126, axis, z, .084, .032, 'dark', 'x')
    box(head, .157, axis, z, .068, .117, .117, 'black').rotation.x = s * .73
    cyl(head, .195, axis, z, .028, .033, 'steel', 'x')
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3
      cyl(head, .118, axis + .108 * Math.cos(a), z + .108 * Math.sin(a), .011, .013, 'steel', 'x', 6)
    }
    cyl(head, 0, s * 1.251, z, .042, .185, 'steel', 'y')
    cyl(head, 0, s * 1.18, z, .025, .113, 'silver', 'y')
    rod(head, [.182, axis, z], [.159, axis - s * .095, z - .174], .012, 'black')
    rod(head, [.159, axis - s * .095, z - .174], [-.04, axis - s * .095, z - .201], .012, 'black')
  }
  box(root, -.298, 0, 2.217, .395, 2.649, .326, 'white')
  box(root, -.308, 0, .116, .276, 2.65, .149, 'white')
  for (let i = -3; i <= 3; ++i) {
    box(root, -.298, i * .474, 2.38, .239, .301, .006, 'steel')
    box(root, -.298, i * .474, 2.382, .212, .271, .006, 'light')
  }
  emblem(root, -.096, 2.215)
  cyl(root, -.272, 0, 2.041, .033, .044, 'orange')
  box(root, -.269, -2.073, 1.02, .084, .365, .071, 'silver')
  cyl(root, -.269, -2.225, 1.044, .065, .103, 'steel')
  rod(root, [-.269, -2.225, 1.043], [.087, -2.235, 1.079], .039, 'light')
  monitor(root, .107, -2.243, .829)
  box(head, 0, 0, z, .018, 2.351, .009, 'steel', 0)
}

function bandKnife(root, head, bed) {
  const z = bed + .55
  const press = group(root, '压料辊架')
  const p = bed + .81
  for (const s of sides) {
    const y = s * 1.551
    box(root, -.282, y, 1.191, .408, .406, 2.382, 'white', .019)
    box(root, -.244, y, .019, .589, .477, .038, 'light')
    box(root, -.261, s * 1.762, 1.178, .34, .015, 2.184, 'light')
    for (let i = 0; i < 6; i++) box(root, -.264, s * 1.772, .341 + i * .024, .22, .007, .011, 'steel', 0)
    rack(root, -.062, y, 1.241, 1.984)
    box(root, -.164, s * 1.329, 1.25, .069, .04, 1.97, 'black')
    for (let j = 0; j < 22; j++) cyl(root, -.126, s * 1.329, .358 + j * .086, .009, .011, 'yellow', 'x', 8)
    box(head, .007, s * 2.317, z + .803, .139, .408, 1.769, 'white', .019)
    box(head, .007, s * 1.645, z + .004, .139, .961, .171, 'white')
    box(head, .009, s * 1.436, z + .796, .138, .11, 1.482, 'light')
    box(head, .017, s * 1.555, z + .16, .152, .361, .348, 'light')
    for (const h of [z + .061, z + 1.536]) {
      cyl(head, .082, s * 2.323, h, .076, .018, 'light', 'x')
      cyl(head, .095, s * 2.323, h, .035, .019, 'silver', 'x', 8)
    }
    cyl(head, 0, s * 1.179, z, .049, .184, 'steel', 'y')
    cyl(head, 0, s * 1.112, z, .027, .081, 'silver', 'y')
    cyl(head, .097, s * 2.16, z + .777, .047, .04, 'yellow', 'x')
    cyl(head, .121, s * 2.16, z + .777, .029, .042, 'red', 'x')
    box(press, -.194, s * 1.292, p + .207, .134, .107, .401, 'silver')
    box(press, -.194, s * 1.229, p + .19, .119, .203, .099, 'light')
    box(press, 0, s * 1.147, p + .19, 2.655, .061, .082, 'silver')
    box(press, s * .963, 0, p + .127, .073, 2.344, .079, 'light')
  }
  box(root, -.283, 0, 2.245, .307, 2.738, .204, 'white')
  box(head, .007, 0, z + 1.571, .139, 4.256, .233, 'white')
  emblem(head, .082, z + 1.573)
  box(head, 0, 0, z, .019, 2.188, .009, 'steel', 0)
  for (let i = -5; i <= 5; i++) {
    const y = i * .202
    box(press, 0, y, p + .064, 2.596, .058, .064, 'light')
    for (const s of sides) cyl(press, s * 1.209, y, p + .032, .032, .063, 'dark', 'y', 12)
  }
  consoleUnit(root, .669, -1.955, .816)
  return press
}

function handwheel(root) {
  const g = group(root, '手轮与数控面板')
  g.position.set(.332, -1.684, 1.324)
  box(g, 0, 0, 0, .11, .52, .474, 'silver', .017)
  box(g, .058, 0, 0, .024, .499, .457, 'dark')
  box(g, .072, -.046, .043, .016, .279, .183, 'black')
  box(g, .082, -.047, .043, .008, .242, .144, 0x8ad4e1)
  for (let i = 0; i < 4; ++i) {
    cyl(g, .081, -.187 + i * .044, .188, .014, .022, ['white', 'green', 'red', 'orange'][i], 'x', 12)
    for (let j = 0; j < 5; j++) box(g, .081, -.187 + j * .056, -.08 - i * .036, .016, .027, .019, 'light', 0)
    for (let j = 0; j < 5; j++) box(g, .081, .119 + i * .03, .105 - j * .031, .016, .02, .021, 'silver', 0)
  }
  cyl(g, .082, .173, -.103, .032, .025, 'yellow', 'x')
  cyl(g, .101, .173, -.103, .021, .033, 'red', 'x')
  cyl(g, .083, .174, -.177, .018, .021, 'green', 'x')
  cyl(g, -.009, -.281, 0, .01, .331, 'black')
  for (const s of sides) cyl(g, -.009, -.264, s * .165, .01, .04, 'black', 'y')
  box(g, .015, .275, -.289, .065, .093, .142, 'black')
  cyl(g, .058, .275, -.296, .043, .035, 'steel', 'x')
  cyl(g, .081, .275, -.296, .031, .029, 'black', 'x')
  cable(g, [.018, .28, -.348], [.02, .183, -.23], 'black')
}

function cable(root, from, to, color) {
  const [x, y, z] = from
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(...from), new THREE.Vector3(x, y, z - .264),
    new THREE.Vector3(x, (y + to[1]) * .5, z - .329),
    new THREE.Vector3(to[0], to[1], z - .269), new THREE.Vector3(...to),
  ])
  const cord = new THREE.Mesh(new THREE.TubeGeometry(path, 36, .009, 6), new THREE.MeshStandardMaterial({ color: color === 'black' ? 0x151f2b : 0xdf3728 }))
  root.add(cord)
}

function wireKnife(root, head, bed, line) {
  const height = line ? 2.518 : 2.382
  const side = line ? 2.17 : 1.986
  const end = line ? .311 : .263
  const opening = line ? 1.374 : 1.334
  const depth = end * 2
  for (const s of sides) {
    const y = s * (opening + side) / 2, width = side - opening
    box(root, 0, y, height / 2, depth, width, height, 'white', .017)
    box(root, 0, y, .014, depth + .097, width + .047, .027, 'steel')
    box(root, end, y, height / 2, .012, width - .03, height - .073, 'silver')
    box(root, end + .007, y, height / 2, .013, width - .042, height - .086, 'white')
    box(root, end + .023, s * (opening + .073), 1.286, .031, .021, .152, 'black')
    box(root, 0, s * (side + .001), height / 2, depth - .034, .012, height - .102, 'light')
    box(root, 0, s * (side + .007), height / 2, depth - .045, .011, height - .116, 'white')
    for (const h of [.392, 1.916]) box(root, end - .034, s * (side + .018), h, .027, .028, .131, 'silver')
    for (let i = 0; i < 6; i++) box(root, 0, s * (side + .016), .269 + i * .031, depth * .595, .009, .012, 'steel', 0)
    box(root, 0, s * (opening - .006), 1.343, .066, .02, 1.737, 'dark')
    box(head, 0, s * (opening - .044), bed + .55, .155, .104, .157, 'light')
    cyl(head, 0, s * (opening - .116), bed + .55, .048, .095, 'steel', 'y')
    cyl(head, 0, s * (opening - .158), bed + .55, .028, .067, 'dark', 'y')
  }
  box(root, 0, 0, height - .194, depth, opening * 2 + .006, .388, 'white', .014)
  box(root, 0, 0, height - .39, depth - .042, opening * 2, .023, 'silver')
  if (line) {
    emblem(root, end + .007, height - .184)
    box(root, 0, 0, .21, .483, opening * 2, .417, 'light')
    box(root, -.189, 0, height + .011, .037, 4.093, .029, 'black')
    for (const s of sides) box(root, -.189, 2.018 * s, height + .045, .115, .085, .098, 'dark')
    rod(root, [0, -2.159, 1.05], [.179, -2.432, 1.083], .033, 'silver')
    monitor(root, .182, -2.441, .592)
    cable(root, [.194, -2.443, 1.058], [.145, -2.257, .997], 'red')
    rod(root, [.145, -2.257, .997], [.145, -2.151, .997], .013, 'red')
  } else {
    box(root, end + .016, 0, height - .344, .042, .34, .025, 'black')
    cyl(root, 0, -1.857, height + .013, .064, .028, 'black')
    cyl(root, 0, -1.857, height + .067, .045, .09, 'orange')
    handwheel(root)
  }
  cyl(head, 0, 0, bed + .55, .005, opening * 2 - .31, 'steel', 'y', 10)
}

export function variants(id) {
  const root = group(null, id)
  const head = group(root, '水平刀架')
  if (id === 'LHV4') {
    const bed = .659, span = 2.2, length = 6.644
    for (const s of sides) belt(root, s * 1.673, 0, bed, 3.298, span)
    wireKnife(root, head, bed, true)
    return { root, head, bed, span, length }
  }

  const bed = .6, span = id === 'H7S' ? 2.246 : 2.2
  const length = id === 'GH5' ? 5.22 : 5.08
  const { table, turntable } = slidingBed(root, id, bed, length, span)
  let press
  if (id === 'GH5') press = bandKnife(root, head, bed)
  else if (id === 'H7S') oscillatingKnife(root, head, bed)
  else if (id === 'LH5') wireKnife(root, head, bed, false)
  else throw new RangeError('未知的切割设备型号 ' + id)
  return { root, head, bed, span, length, table, turntable, press }
}
