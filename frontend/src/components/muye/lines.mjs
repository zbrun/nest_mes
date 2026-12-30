import { group, box, cyl, rod, belt, consoleUnit, foot } from './kit.mjs'

function cabinet(parent, x, y, height) {
  box(parent, x, y, height / 2, .58, .85, height, 'white', .035)
  box(parent, x, y, .06, .6, .86, .119, 'dark')
  box(parent, x + .29, y, height / 2 + .03, .015, .778, height - .29, 'silver')
  box(parent, x + .301, y, height / 2 + .03, .015, .759, height - .311, 'white')
  box(parent, x + .324, y - .295, height * .5, .04, .032, .21, 'black')
  for (let i = 0; i < 7; i++) box(parent, x + .312, y, .35 + i * .031, .008, .51, .014, 'steel', 0)
  for (const offset of [-.25, .25]) {
    cyl(parent, x + .329, y + offset, height - .27, .026, .024, offset < 0 ? 'green' : 'red', 'x')
  }
}

function lift(parent, x, bed) {
  const g = belt(parent, x, 0, bed, 3.24, 2.21)
  for (const y of [-.94, .94]) {
    for (const sign of [-1, 1]) {
      rod(g, [-1.31 * sign, y, .084], [1.31 * sign, y, bed - .165], .059, 'blue')
    }
    cyl(g, 0, y, bed * .5 - .04, .095, .18, 'silver', 'y')
  }
}

// The clamping frame travels independently of the horizontal band.
function horizontal(root, bed, line) {
  const head = group(root, '水平刀架')
  const press = group(root, '压架')
  const center = 0
  const height = bed + .55
  const length = 5.2
  const span = 2.2
  box(root, 0, 0, bed * .43, length, span + .14, bed * .65, 'blue', .036)
  for (const sign of [-1, 1]) {
    const y = sign * 1.18
    box(root, 0, y, bed - .215, length, .098, .23, 'blue')
    box(root, 0, y * 1.044, bed - .22, length, .035, .035, 'silver')
    for (let i = -2; i <= 2; i += 1) foot(root, i * 1.18, y, .14)
    for (const s of [-1, 1]) {
      const x = s * 2.514
      box(root, x, y, 1.288, .092, .092, 2.32, 'light')
      box(root, x, y + sign * .048, 1.32, .026, .012, 2.22, 'steel')
      box(root, x, 0, 2.416, .09, 2.44, .088, 'light')
      box(root, x, 0, bed - .14, .12, 2.35, .13, 'blue')
      cyl(root, x, y, 2.185, .065, .14, 'black', 'y')
      box(press, x, y, bed + .86, .142, .128, .147, 'silver')
      box(press, x, 0, bed + .852, .095, 2.4, .087, 'light')
    }
    box(press, 0, y, bed + .851, 5.02, .075, .094, 'light')
    box(root, center, sign * 1.36, 1.022, .289, .185, 2.017, 'light', .017)
    box(root, center + .149, sign * 1.36, 1.137, .035, .084, 1.82, 'steel')
    box(head, center, sign * 1.487, height + .765, .59, .262, 1.616, 'white', .044)
    box(head, center, sign * 1.627, height + .765, .482, .014, 1.461, 0xd3dce1)
    for (const z of [height + .125, height + 1.386]) {
      cyl(head, 0, sign * 1.644, z, .118, .044, 'silver', 'y')
      cyl(head, 0, sign * 1.67, z, .058, .025, 'steel', 'y', 8)
    }
    box(head, 0, sign * 1.307, height, .208, .352, .158, 'light')
    cyl(head, 0, sign * 1.132, height, .053, .133, 'steel', 'y')
    for (let i = -3; i <= 3; i++) box(head, i * .045, sign * 1.642, height + .49, .025, .018, .134, 'steel')
  }
  for (let i = 0; i < 10; i++) {
    const y = (i - 4.5) * .219
    box(root, 0, y, bed - .056, 5.155, .218, .11, i % 2 ? 0x256274 : 0x225968)
    box(press, 0, y, bed + .839, 5, .04, .046, 'silver')
    box(press, 0, y, bed + .811, 5, .026, .014, 'belt', 0)
  }
  for (const x of [-2.19, -1.23, 1.23, 2.19]) box(press, x, 0, bed + .886, .076, 2.36, .064, 'white')
  box(head, 0, 0, height + 1.447, .435, 2.946, .255, 'white', .03)
  box(head, 0, 0, height, .021, 2.304, .009, 'steel', .002)
  // Return bend of the cable chain
  for (let i = 0; i <= 11; i++) {
    const a = i * Math.PI / 11
    const x = .148 * Math.cos(a)
    const z = height + 1.56 + .148 * Math.sin(a)
    box(head, x, 1.248, z, .061, .107, .041, 'black').rotation.y = -a
    cyl(head, x, 1.19, z, .012, .012, 'yellow', 'y', 8)
  }
  cabinet(root, -.58, 1.94, 2.14)
  consoleUnit(root, 1.045, -1.72, .46)
  if (line) {
    for (const s of [-1, 1]) belt(root, s * 4.255, 0, bed, 3.29, 2.2)
  }
  return { head, press, bed, span, length: line ? 11.8 : length }
}

function vertical(root, bed) {
  const carriage = group(root, '立刀滑座')
  const span = 2.2
  const length = 6.55
  for (const s of [-1, 1]) {
    belt(root, s * 1.645, 0, bed, 3.24, span)
    box(root, s * 1.64, 0, bed * .47, 2.94, 2.13, bed - .27, 'blue', .023)
    box(root, 0, s * 1.406, 1.51, .784, .376, 3.02, 'white', .028)
    box(root, 0, s * 1.213, 1.52, .542, .034, 2.934, 'silver')
    for (const z of [bed + 1.47, bed + 1.66]) cyl(root, s * .148, 0, z, .034, 2.47, 'steel', 'y')
  }
  box(root, 0, -.74, 2.812, .782, 4.63, .575, 'white', .03)
  box(root, .391, .078, 2.541, .023, 2.502, .047, 'steel')
  box(root, 0, -2.221, 1.507, .8, 1.555, 3.012, 'white', .027)
  cabinet(root, .124, -2.554, 3.086)
  box(root, .41, -1.727, 1.515, .027, .584, 2.946, 0xd5dde2)
  box(root, .425, -1.72, 2.384, .03, .328, .077, 'blue')
  for (let i = 0; i < 10; i++) box(root, .425, -1.717, .35 + i * .043, .025, .351, .014, 'steel', 0)
  box(carriage, 0, 0, bed + 1.538, .419, .331, .371, 'silver')
  box(carriage, .218, 0, bed + 1.53, .032, .214, .205, 'blue')
  cyl(carriage, 0, 0, bed + 1.219, .066, .445, 'steel')
  cyl(carriage, 0, 0, bed + 1.048, .097, .128, 'white')
  const blade = box(carriage, 0, 0, bed + .497, .021, .008, 1.04, 'steel')
  consoleUnit(root, 1.039, -1.641, .65)
  return { carriage, blade, bed, length, span }
}

export function lines(id) {
  const root = group(null, id)
  if (id === 'GV8') return { root, ...vertical(root, .72) }
  if (id !== 'GV6-GHH8') return { root, ...horizontal(root, .61, id === 'GHL8') }
  // Manufacturer's layout: slice first, lift conveyor, then vertical contouring.
  const h = group(root, 'GHH8')
  const v = group(root, 'GV6')
  const bed = .65
  const hx = -3.58, vx = 5.58
  h.position.x = hx
  v.position.x = vx
  const { head, press } = horizontal(h, bed, false)
  const { carriage, blade } = vertical(v, bed)
  lift(root, .66, bed)
  belt(root, -7.83, 0, bed, 3.25, 2.2)
  lift(root, 10.498, bed)
  for (const sign of [-1, 1]) {
    const y = sign * (sign > 0 ? 2.94 : 3.39)
    for (let i = 0; i <= 11; i++) {
      const x = i * 1.675 - 8.15
      box(root, x, y, .577, .045, .045, 1.15, 'yellow')
      box(root, x, y, .049, .145, .145, .087, 'dark')
    }
    for (const z of [.29, 1.122]) rod(root, [-8.15, y, z], [10.275, y, z], .025, 'yellow')
  }
  return { root, head, press, carriage, blade, bed, hx, vx, length: 21.65, span: 2.2 }
}
