import { THREE, group, box, cyl, rod, belt } from './kit.mjs'

// Build flat-shaded facets for the folded steel enclosure.
function panels(parent, name, faces, color, metalness = .12) {
  const xyz = []
  for (const face of faces) {
    for (let i = 2; i < face.length; i++) xyz.push(...face[0], ...face[i - 1], ...face[i])
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color, metalness, roughness: .36, side: THREE.DoubleSide,
  }))
  mesh.name = name
  parent.add(mesh)
}

function housing(root) {
  const g = group(root, '电池与控制柜')
  function ring(x0, x1, width, corner, z0, z1) {
    return [
      [x0, -width + corner, z0], [x0 + corner, -width, z0],
      [x1 - corner, -width, z1], [x1, -width + corner, z1], [x1, width - corner, z1],
      [x1 - corner, width, z1], [x0 + corner, width, z0], [x0, width - corner, z0],
    ]
  }
  const base = ring(-1.45, -.19, .78, .22, .245, .103)
  const rim = ring(-1.4, -.225, .762, .21, .55, .397)
  const shoulder = ring(-1.284, -.369, .655, .16, 1.236, 1.207)
  const roof = ring(-1.253, -.405, .503, .068, 1.47, 1.47)
  const join = (a, b) => a.map((p, i) => [p, a[(i + 1) % 8], b[(i + 1) % 8], b[i]])
  panels(g, '防撞底座', [base.toReversed(), ...join(base, rim)], 0xd3dce2)
  panels(g, '折弯钣金', [...join(rim, shoulder), ...join(shoulder, roof), roof], 0xe8ebec)
  for (let i = 0; i < 8; i++) {
    rod(g, rim[i], rim[(i + 1) % 8], .004, 'steel')
    rod(g, rim[i], shoulder[i], .003, 'silver')
    rod(g, shoulder[i], shoulder[(i + 1) % 8], .003, 'silver')
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 7; i++) box(g, -.93 + i * .046, s * .34, 1.474, .024, .17, .007, 'dark', 0)
    box(g, -.196, s * .711, .23, .56, .16, .31, 'white', .025)
    box(g, -.052, s * .618, .179, .177, .47, .112, 'dark')
    cyl(g, -.055, s * .887, .188, .188, .122, 0xded4b3, 'y', 40)
    cyl(g, -.055, s * .951, .188, .147, .02, 'light', 'y', 32)
    cyl(g, -.055, s * .962, .188, .127, .022, 0xd95021, 'y', 32)
    cyl(g, -.055, s * .978, .188, .054, .027, 'dark', 'y')
    cyl(g, -.055, s * .996, .188, .026, .016, 'silver', 'y', 6)
    for (let j = 0; j < 28; j++) {
      const a = j * Math.PI / 14
      box(g, -.055 + .188 * Math.sin(a), s * .887, .188 + .188 * Math.cos(a),
        .024, .11, .009, 0xcabb9e, 0).rotation.y = a
    }
    cyl(g, -1.336, s * .062, .125, .125, .085, 0xd89035, 'y')
    cyl(g, -1.336, s * .108, .125, .094, .012, 'dark', 'y')
    cyl(g, -1.336, s * .123, .125, .066, .024, 'silver', 'y')
    box(g, -1.337, s * .005, .203, .194, .031, .179, 'black')
  }
  const panel = group(g, '操作面板')
  panel.position.set(-.839, -.58, 1.35)
  panel.rotation.x = -.6
  box(panel, 0, -.009, 0, .27, .022, .143, 'steel')
  box(panel, 0, -.023, 0, .231, .01, .111, 'screen')
  for (const i of [-1, 0, 1]) box(panel, -.038, -.031, i * .028, .112, .004, .009, 0x64b1cd, 0)
  for (const i of [-1, 1]) {
    cyl(panel, i * .216, -.014, .018, .049, .018, 'yellow', 'y')
    cyl(panel, i * .216, -.034, .018, .032, .039, i < 0 ? 'red' : 'green', 'y')
  }
  box(g, -1.422, 0, .367, .07, .312, .13, 'white')
  box(g, -1.46, 0, .367, .02, .28, .074, 'green')
}

function agv(root) {
  housing(root)
  const mast = group(root, '升降门架')
  const fork = group(root, '抱夹总成')
  const yellow = 0xffbc1f
  for (const z of [.18, 1.74, 2.478, 2.848]) box(mast, -.056, 0, z, .18, .986, .104, 'black', .014)
  box(fork, .17, 0, .94, .21, 1.884, .206, 'white', .015)
  box(fork, .18, 0, 1.053, .121, 1.6, .043, 'black')
  box(fork, .039, 0, .925, .166, 1.04, .373, 'black')
  for (let i = -15; i <= 15; i++) box(fork, .188, i * .05, 1.08, .123, .039, .025, 'steel', 0)
  for (const s of [-1, 1]) {
    box(mast, -.067, s * .422, 1.369, .132, .126, 2.576, 'black')
    box(mast, .006, s * .422, 1.374, .022, .057, 2.48, 'steel')
    box(mast, -.021, s * .326, 1.679, .089, .08, 2.435, 'dark')
    cyl(mast, .023, s * .325, 1.806, .019, 2.072, 'silver')
    cyl(mast, -.045, s * .22, 2.772, .078, .056, 'blue', 'y')
    cyl(mast, -.045, s * .219, 1.514, .014, 2.449, 'black')
    cyl(mast, -.031, s * .115, .951, .046, 1.57, 'black')
    cyl(mast, -.031, s * .115, 2.237, .029, 1.063, 'silver')
    const arm = group(fork, s < 0 ? '右夹臂' : '左夹臂')
    box(arm, .17, s * .981, .94, .174, .25, .161, 'silver')
    box(arm, .632, s * 1.098, .94, 1.062, .142, .215, 'white', .021)
    cyl(arm, 1.153, s * 1.099, .94, .106, .146, 'light', 'y')
    cyl(arm, 1.153, s * 1.126, .94, .076, .108, 'steel', 'y')
    cyl(arm, 1.153, s * 1.143, .94, .036, .08, 'silver', 'y', 6)
    cyl(arm, .512, s * 1.095, 1.074, .028, .492, 'dark', 'x')
    rod(arm, [.756, s * 1.095, 1.074], [1.059, s * 1.095, 1.032], .016, 'silver')
    const jawY = s * .999
    box(arm, 1.153, jawY, 1.155, .065, .031, 1.723, yellow)
    for (const dx of [-.236, .236]) cyl(arm, 1.153 + dx, jawY, 1.155, .025, 1.73, yellow)
    for (const z of [.29, 2.02]) cyl(arm, 1.153, jawY, z, .029, .592, yellow, 'x')
    for (const z of [.66, .961, 1.269, 1.62]) box(arm, 1.153, jawY, z, .473, .024, .019, yellow)
    for (let i = 0; i < 13; i++) cyl(arm, 1.153, jawY, .371 + i * .132, .014, .033, 0x966910, 'y', 12)
  }
}

const beam = 0x234681
const foamColors = [0xffedc9, 0xe4f0f4, 0xaedcd2, 0xf4ceba]
function warehouse(root) {
  // Separate the long-block lanes from the two short-block picking aisles.
  const racks = group(root, '长泡熟化仓')
  const transfer = group(root, '长泡搬运桁架')
  const short = group(root, '短泡货架与堆垛机')
  const stock = group(root, '储罐与发泡输送')
  for (let row = 0; row < 4; row++) {
    const y = 1.7 + row * 2.55
    for (let level = 0; level < 4; level++) {
      const z = .615 + level * 1.46
      box(racks, -4.4, y, z, 10, 2.32, .116, 0x24868b, 0)
      for (const s of [-1, 1]) box(racks, -4.4, y + s * 1.178, z, 10.2, .068, .17, beam, 0)
      if ((row + 2 * level) % 5) box(racks, -4.4, y, z + .58, 9.81, 2.11, 1.03,
        foamColors[(level + row * 3) % 4], .04)
    }
  }
  for (let row = 0; row <= 4; row++) {
    for (let i = 0; i <= 4; i++) box(racks, -9.45 + i * 2.525, .43 + row * 2.55, 2.6, .113, .113, 5.2, beam, 0)
  }
  for (const x of [-9.85, 1.09]) {
    box(transfer, x, 4.897, .054, .12, 13.566, .11, 'steel', 0)
    box(transfer, x, -.91, .19, .46, 2.87, .28, beam, 0)
    for (const y of [-2.072, .252]) box(transfer, x, y, 2.745, .163, .16, 5.39, beam, 0)
    for (let i = 0; i < 4; i++) {
      const front = i % 2 ? .252 : -2.072
      rod(transfer, [x, front, .29 + 1.27 * i], [x, -1.82 - front, 1.56 + 1.27 * i], .05, beam)
    }
    box(transfer, x, -.91, 5.42, .216, 2.5, .227, beam, 0)
    box(transfer, x, -1.79, .65, .49, .526, .893, 'yellow')
  }
  for (const y of [-2.072, .252]) {
    box(transfer, -4.38, y, 5.42, 11.07, .16, .28, beam, 0)
    for (let i = 0; i <= 2; i++) box(transfer, -7.1 + 2.72 * i, y, 2.95, .11, .108, 4.92, beam, 0)
  }
  box(transfer, -4.38, -.91, .62, 10.84, 2.28, .21, 0x1a5964, 0)
  box(transfer, -4.38, -.91, 1.245, 9.96, 2.04, 1.04, 0xffedc9, .04)

  for (let row = 0; row < 2; row++) {
    const y = -7.939 + row * 3.314
    for (let bay = 0; bay < 3; bay++) {
      const x = -7.8 + bay * 3.31
      for (let level = 0; level < 4; level++) {
        const z = .615 + level * 1.354
        box(short, x, y, z, 3.2, 2.335, .102, 'light', 0)
        for (const s of [-1, 1]) box(short, x, y + s * 1.177, z - .074, 3.29, .089, .154, beam, 0)
        if ((bay + level * 3 + row) % 4) box(short, x, y, z + .512, 2.74, 2.08, .922,
          foamColors[(row * 3 + level + bay) % 4], .043)
      }
    }
    for (let i = 0; i <= 3; i++) {
      const x = -9.455 + 3.31 * i
      for (const s of [-1, 1]) box(short, x, y + s * 1.18, 2.43, .11, .112, 4.86, beam, 0)
      for (let j = 0; j < 3; j++) {
        const a = j % 2 ? 1.18 : -1.18
        rod(short, [x, y + a, .59 + j * 1.354], [x, y - a, 1.944 + j * 1.354], .038, beam)
      }
    }
    const cutting = group(root, '切割出库线')
    for (const x of [2.386, 6.164, 9.942]) belt(cutting, x, y, .679, 3.756, 2.23)
    for (const x of [3.768, 8.052]) {
      for (const s of [-1, 1]) {
        box(cutting, x, y + s * 1.325, 1.302, .585, .294, 2.604, 'white', .024)
        box(cutting, x, y + s * 1.325, .29, .616, .307, .578, beam)
      }
      box(cutting, x, y, 2.547, .59, 2.95, .38, 'white', .02)
      box(cutting, x + .3, y - 1.269, 2.354, .033, .282, .126, 'blue')
      cyl(cutting, x, y, 1.88, .05, 2.424, 'steel', 'y')
    }
    box(cutting, row ? 5.912 : 2.045, y, 1.152, 2.74, 2.065, .944, foamColors[1 + row], .033)
    for (let i = 0; i < 4; i++) box(cutting, 10.11, y, .776 + i * .207, 2.63, 2.042, .193, foamColors[1 + row])
  }
  box(short, -4.49, -6.28, .056, 10.173, .133, .108, 'steel', 0)
  box(short, -3.13, -6.28, 2.533, .202, .290, 5.066, 'white')
  box(short, -3.13, -6.28, .648, .66, .65, 1.175, 'light')
  for (const x of [4.63, 6.541, 8.452, 10.363]) {
    for (const y of [6.4, 8.39, 10.38]) {
      cyl(stock, x, y, 1.273, .819, 2.419, 'steel')
      cyl(stock, x, y, 2.503, .839, .078, 'silver')
      cyl(stock, x, y, 2.58, .223, .115, 'dark')
      cyl(stock, x, y, .133, .844, .139, 'dark')
    }
  }
  for (const y of [.737, 3.523]) {
    belt(stock, 6.234, y, .682, 10.959, 2.226)
    box(stock, 5.63, y, 1.19, 9.327, 2.012, 1.014, 0xffedc9, .023)
    box(stock, 10.205, y, 1.16, 3.084, 2.579, 2.32, 'white', .045)
    box(stock, 10.216, y, .457, 3.142, 2.607, .411, 'blue')
  }
}

export function accessories(id) {
  const root = group(null, id)
  if (id === 'AGV') agv(root)
  else if (id === 'STORE') warehouse(root)
  else throw new RangeError('未知配套设备 ' + id)
  return { root }
}
