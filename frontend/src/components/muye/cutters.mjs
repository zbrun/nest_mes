import { group, box, cyl, rod, foot } from './kit.mjs'

const sides = [-1, 1]
const enamel = 0x293776
const textile = 0x14515a

// A slotted conveyor lets both the upper and lower blade guides traverse the entire width.
function conveyor(root, bed, length, slot, enclosed) {
  const g = group(root, '输送带与刀槽')
  const end = length / 2
  const frame = enclosed ? 0x302e6c : enamel
  for (const sign of sides) {
    const x = sign * (end - .061)
    cyl(g, x, 0, bed - .061, .061, 2.2, textile, 'y')
    cyl(g, x, 0, bed - .061, .038, 2.36, 'silver', 'y')
    const gap = slot == null ? 0 : .034
    const edge = (slot ?? 0) + sign * gap
    box(g, (x + edge) / 2, 0, bed - .061, Math.abs(x - edge), 2.2, .122, textile, 0)
    if (slot != null) {
      box(g, slot + sign * .022, 0, bed - .012, .024, 2.21, .025, 'silver', 0)
    }
    const y = sign * 1.139
    box(g, 0, y, bed - .099, length, .078, .178, frame, .013)
    box(g, 0, y, bed - .01, length - .035, .075, .013, 'steel', .002)
    const leg = sign * (end - .35)
    box(g, leg, 0, .144, .065, 2.25, .053, frame)
    for (const dir of sides) {
      const side = dir * 1.108
      foot(g, leg, side, .061)
      box(g, leg, side, bed / 2 - .03, .062, .067, bed - .155, frame)
      box(g, x - sign * .052, dir * 1.181, bed - .094, .191, .011, .112, 'silver')
      for (const dx of [-.063, .065]) {
        cyl(g, x - sign * .052 + dx, dir * 1.191, bed - .094, .014, .018, 'dark', 'y', 6)
      }
    }
    if (enclosed) {
      box(g, leg / 2, 0, bed / 2 - .022, Math.abs(leg), 2.21, bed - .267, frame, .014)
      box(g, leg / 2, 0, bed - .201, Math.abs(leg), 2.232, .025, 'dark', 0)
    }
  }
}

// H5S has a rail-guided carriage and a separate square rotating work surface.
function rotaryBed(root, bed) {
  const table = group(root, 'table')
  const turntable = group(table, 'turntable')
  for (const sign of sides) {
    const y = sign * .93
    box(root, 0, y, .298, 5, .085, .104, 'silver')
    box(root, 0, y + sign * .043, .298, 5, .004, .022, 'dark', 0)
    box(root, 0, y, .349, 5, .048, .014, 'steel', 0)
    for (const x of [-2.15, -1.06, 0, 1.06, 2.15]) {
      foot(root, x, y, .046)
      box(root, x, y, .158, .069, .072, .236, 'silver')
      box(root, x, y + sign * .037, .154, .012, .004, .207, 'steel', 0)
      if (sign === 1) box(root, x, 0, .108, .053, 1.81, .053, 'silver')
    }
    for (const dir of sides) {
      box(table, dir * .872, y, .362, .257, .108, .043, 'dark')
      box(turntable, sign * .55, dir * .55, bed - .011, 1.096, 1.096, .022, 0x237178, .002)
    }
  }
  box(table, 0, 0, .402, 2.353, 2.251, .052, enamel)
  cyl(table, 0, 0, .446, .69, .036, 'steel', 'z', 48)
  box(turntable, 0, 0, bed - .036, 2.22, 2.22, .033, 'silver')
  return { table, turntable }
}

function pendant(root, x, y, z, angle) {
  const g = group(root, '悬臂操作台')
  g.position.set(x, y, z)
  g.rotation.z = angle
  box(g, -.105, 0, -.04, .24, .064, .069, 'steel')
  cyl(g, 0, 0, -.031, .043, .078, 'dark')
  box(g, .102, 0, .005, .347, .489, .026, 'white', .012)
  box(g, .171, .026, .026, .122, .313, .019, 'black')
  for (let i = 0; i < 4; i++) box(g, .134 + i * .026, .026, .037, .01, .285, .004, 'steel', 0)
  box(g, .171, -.177, .034, .072, .044, .028, 'dark', .012)
  box(g, .024, 0, .061, .112, .408, .093, 'light')
  for (const [i, color] of ['red', 'white', 'green', 'black', 'black'].entries()) {
    cyl(g, .084, .157 - i * .075, .071, i ? .015 : .022, .029, color, 'x', 12)
  }
  box(g, -.009, 0, .205, .046, .048, .234, 'steel')
  box(g, .005, 0, .249, .048, .467, .277, 'black')
  box(g, .032, 0, .249, .01, .445, .253, 0xc9e3e9, 0)
  box(g, .039, 0, .355, .005, .445, .031, 'blue', 0)
  for (let i = 0; i < 4; i++) box(g, .039, .15, .168 + i * .044, .005, .094, .018, 'steel', 0)
  for (let i = 0; i < 3; i++) box(g, .039, -.053, .175 + i * .057, .005, .22, .033, i === 1 ? 'green' : 0x4f90b4, 0)
}

function handle(parent, x, y, z) {
  for (const sign of sides) box(parent, x, y, z + sign * .092, .062, .024, .023, 'dark')
  cyl(parent, x + .029, y, z, .014, .206, 'black', 'z', 12)
}

// Raised lettering uses solid geometry so it is also visible in offline exports.
function mark(parent, x, y, z) {
  const lines = [
    [[0, 0], [0, 1], [.38, .36], [.76, 1], [.76, 0]],
    [[1.1, 1], [1.1, .16], [1.28, 0], [1.62, 0], [1.8, .16], [1.8, 1]],
    [[2.08, 1], [2.44, .51], [2.8, 1]], [[2.44, .51], [2.44, 0]],
    [[3.8, 1], [3.1, 1], [3.1, 0], [3.8, 0]], [[3.1, .5], [3.7, .5]],
  ]
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = line[i - 1]
      const [c, d] = line[i]
      box(parent, x, y + (a + c - 3.8) * .05, z + (b + d - 1) * .05,
        .006, Math.hypot(c - a, d - b) * .1 + .01, .014, enamel, 0).rotation.x = Math.atan2(d - b, c - a)
    }
  }
}

function servo(parent, x, y, z, facing, vertical) {
  const g = group(parent, '振动刀齿轮箱')
  g.position.set(x, y, z)
  if (facing === -1) g.rotation.z = Math.PI
  box(g, -.069, 0, 0, .037, .375, .369, 'silver', .014)
  box(g, .001, 0, 0, .123, .286, .269, 0x302d85, .019)
  for (const sign of sides) {
    box(g, -.034, 0, sign * .154, .056, .331, .026, 'light')
    for (const side of sides) cyl(g, -.001, side * .14, sign * .154, .012, .016, 'steel', 'x', 6)
  }
  cyl(g, .076, 0, 0, .104, .044, 'silver', 'x')
  cyl(g, .115, 0, 0, .081, .049, 'steel', 'x')
  cyl(g, .19, 0, 0, .081, .152, 'black', 'x', 8)
  cyl(g, .265, 0, 0, .066, .023, 'dark', 'x', 8)
  cyl(g, .026, .099, .143, .021, .025, 'orange')
  box(g, .17, -.051, -.065, .088, .044, .038, 'dark')
  rod(g, [.181, -.048, -.072], [.089, -.138, -.129], .009, 'black')
  rod(g, [.089, -.138, -.129], [-.054, -.153, -.08], .009, 'black')
  if (!vertical) {
    const inward = -Math.sign(y) * facing
    box(g, .024, .159 * inward, 0, .141, .068, .122, 'light')
    cyl(g, 0, .221 * inward, 0, .037, .092, 'steel', 'y')
    cyl(g, 0, .268 * inward, 0, .027, .042, 'silver', 'y')
    box(g, .096, .158 * inward, 0, .006, .045, .043, 'yellow', 0)
  }
}

// Motors are mounted on opposite faces in the dual-knife HV6.
function portal(root, center, height, horizontal, vertical, id) {
  const front = center + .15
  const rear = center - .15
  const shell = id === 'H5S' ? 0xc7d9dc : 'white'
  for (const sign of sides) {
    const y = 1.575 * sign
    box(root, center, y, height / 2, .3, .66, height, shell, .018)
    box(root, center, y, .015, .675, .664, .029, 'silver')
    const side = sign * 1.907
    box(root, center, side, height / 2, .273, .008, height - .084, 'steel', 0)
    box(root, center, side + sign * .007, height / 2, .262, .01, height - .096, shell, 0)
    for (const h of [.352, height - .283]) {
      for (let i = 0; i < 7; i++) box(root, center, side + sign * .015, h + i * .02, .185, .007, .009, 'steel', 0)
    }
    box(root, center + .105, side + .017 * sign, 1.182, .023, .029, .174, 'black')
    box(root, center, 1.229 * sign, 1.136, .069, .03, 1.827, 'steel')
    box(root, center, 1.209 * sign, 1.112, .036, .017, 1.74, 'black', 0)
    if (horizontal) {
      box(root, front + .012, sign * 1.51, 1.18, .029, .065, 2.115, 'dark')
      for (const offset of [-.121, .121]) {
        const guide = sign * 1.51 + offset
        box(root, front + .01, guide, 1.184, .031, .031, 1.992, 'silver', .004)
        for (const h of [.208, .815, 1.55, 2.153]) cyl(root, front + .03, guide, h, .01, .016, 'dark', 'x', 6)
      }
    }
  }
  box(root, center, 0, height - .171, .3, 2.517, .342, shell)
  box(root, center, 0, .195, .3, 2.496, .361, shell)
  for (const dir of sides) {
    box(root, center + dir * .138, 0, height + .004, .028, 3.75, .023, 'silver')
    cyl(root, center, dir * 1.543, height + .01, .094, .017, 'steel')
    cyl(root, center, dir * 1.543, height + .023, .064, .009, 'silver')
  }
  for (const y of [-.846, -.282, .282, .846]) box(root, center, y, height + .005, .146, .331, .012, 'steel', .006)
  if (horizontal) mark(root, front + .004, 0, height - .175)
  if (vertical) {
    const direction = horizontal ? -1 : 1
    const face = horizontal ? rear : front
    for (const z of [.201, height - .175]) {
      box(root, face + direction * .01, 0, z, .03, 3.113, .073, 'dark')
      for (const dz of [-.108, .108]) {
        box(root, face + direction * .018, 0, z + dz, .034, 3.121, .022, 'silver', .003)
        for (const y of [-1.481, -.74, 0, .74, 1.481]) cyl(root, face + direction * .038, y, z + dz, .01, .009, 'steel', 'x', 6)
      }
    }
  }
  const pendantSide = id === 'V6' ? -1 : 1
  box(root, center, pendantSide * 2.033, 1.012, .07, .299, .061, 'steel')
  rod(root, [center, pendantSide * 2.15, 1.012], [center + .186, pendantSide * 2.157, 1.012], .033, 'silver')
  pendant(root, center + .312, pendantSide * 2.124, 1.053, -.25 * pendantSide)
}

function reciprocatingKnife(root, bed) {
  const head = group(root, 'head')
  const z = bed + .55
  for (const sign of sides) servo(head, 0, sign * 1.51, z, 1, false)
  const hBlade = box(head, 0, 0, z, .021, 2.473, .009, 'steel', 0)
  return { head, hBlade }
}

function verticalKnife(root, bed, height, dual) {
  const carriage = group(root, 'carriage')
  const vx = dual ? -.47 : 0
  const dir = dual ? -1 : 1
  const low = .201
  const high = height - .175
  for (const z of [low, high]) servo(carriage, vx, 0, z, dir, true)
  for (const sign of sides) {
    const z = sign > 0 ? high - .174 : low + .174
    cyl(carriage, vx, 0, z, .034, .092, 'silver')
    box(root, vx + dir * .018, sign * 1.185, bed + .989, .347, .087, .099, 'light')
    box(root, vx - dir * .107, sign * 1.181, bed + .802, .045, .059, .318, 'dark')
    for (let i = 0; i < 7; i++) cyl(root, vx - dir * .079, sign * 1.181, bed + .678 + i * .041, .009, .015, 'yellow', 'x', 8)
  }
  for (const offset of [-.103, -.044, .046, .106]) cyl(root, vx + offset, 0, bed + .989, .024, 2.381, 'silver', 'y')
  const blade = box(carriage, vx, 0, (high + low) / 2, .019, .009, high - low - .33, 'steel', 0)
  return { carriage, blade, vx }
}

// The GV6 loop runs through the full-height side enclosure instead of exposed oscillator boxes.
function continuousKnife(root, bed, height) {
  const carriage = group(root, 'carriage')
  const mid = -1.19
  const g = group(root, '环刀主机')
  box(g, -.074, mid, .026, 1.012, 5.248, .052, 'silver')
  box(g, -.074, 1.322, height / 2, .893, .224, height, 'white', .023)
  box(g, -.074, 0, height - .332, .892, 2.434, .664, 'white', .023)
  box(g, -.074, -2.512, height / 2, .891, 2.604, height, 'white', .03)
  for (const dir of sides) {
    const face = -.074 + dir * .448
    for (const y of [-1.674, -3.259]) {
      box(g, face, y, 1.584, .021, .819, 2.985, 'steel')
      box(g, face + dir * .016, y, 1.584, .024, .792, 2.962, 0xd5dcde)
      const low = y < -2
      const h = low ? .818 : 1.659
      const depth = low ? .397 : 1.144
      box(g, face + dir * .031, y, h, .013, .64, depth, 'dark', .006)
      box(g, face + dir * .041, y, h, .009, .579, depth - .068, 0x5e8191)
      box(g, face + dir * .048, y, h - depth * .249, .006, .575, .042, 0x789aa7, 0)
    }
    box(g, face + dir * .055, -2.463, height / 2, .117, .743, height, 'white', .019)
    box(g, face + dir * .025, 1.311, 1.617, .047, .109, 3.111, 'light')
  }
  handle(g, .424, -3.574, 1.335)
  mark(g, .493, -2.459, 2.573)
  for (const y of [-3.55, -2.776, -2.087, -1.26, -.451, .633, 1.292]) box(g, -.07, y, height, .818, .012, .008, 'silver', 0)
  for (const sign of sides) {
    const y = sign * 1.183
    box(g, -.087, y, 1.718, .737, .061, 1.631, 'light')
    box(g, -.139, y - sign * .039, 1.714, .067, .032, 1.616, 'steel')
    box(g, -.062, y - sign * .061, 2.114, .452, .068, .204, 'silver')
    cyl(g, .263 * sign, 0, 1.966, .042, 2.331, 'silver', 'y')
  }
  box(g, -.119, 0, 2.133, .134, 2.369, .151, 'silver')
  for (const z of [2.08, 2.186]) box(g, -.046, 0, z, .014, 2.369, .022, 'dark', 0)
  box(g, -.123, 0, 2.261, .078, 2.353, .069, 'black')
  for (let i = -9; i <= 9; i++) cyl(g, -.079, i * .116, 2.261, .012, .009, 'yellow', 'x', 8)
  box(carriage, .018, -.06, 2.142, .159, .288, .229, 'light', .014)
  for (const y of [-.122, .009]) {
    cyl(carriage, .01, y, 2.331, .051, .163, 'black', 'z', 12)
    cyl(carriage, .01, y, 2.409, .04, .026, 'dark')
  }
  cyl(carriage, .01, -.122, 2.009, .037, .069, 'orange')
  cyl(carriage, 0, 0, 1.964, .039, .142, 'steel')
  const blade = box(carriage, 0, 0, (bed + 1.874) / 2, .021, .01, 1.934 - bed, 'steel', 0)
  pendant(g, .634, -1.596, 1.279, .097)
  return { carriage, blade, vx: 0 }
}

export function cutters(id) {
  const root = group(null, id)
  const rotary = id === 'H5S'
  const dual = id === 'HV6'
  const continuous = id === 'GV6'
  const horizontal = rotary || dual || id === 'H6S'
  const vertical = dual || id === 'V6'
  const bed = continuous ? 1 : rotary ? .515 : vertical ? .6 : .52
  const length = continuous ? 6.02 : rotary ? 5 : vertical ? 5.548 : 6.185
  const height = continuous ? 3.18 : vertical ? 2.42 : 2.376
  const machine = { root, bed, span: 2.2, length, hx: 0 }
  if (continuous) {
    Object.assign(machine, continuousKnife(root, bed, height))
  } else {
    portal(root, -.235, height, horizontal, vertical, id)
    if (horizontal) Object.assign(machine, reciprocatingKnife(root, bed))
    if (vertical) Object.assign(machine, verticalKnife(root, bed, height, dual))
  }
  if (rotary) Object.assign(machine, rotaryBed(root, bed))
  else conveyor(root, bed, length, machine.vx, continuous)
  return machine
}
