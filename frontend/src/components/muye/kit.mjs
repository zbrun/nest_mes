import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export { THREE }

// All equipment uses metres. Feed is +X, cross travel is Y, height is Z.
const palette = {
  white: 0xe8ebec, light: 0xc9d3dc, silver: 0xaab9c3, steel: 0x667b8d,
  black: 0x1b2732, dark: 0x344659, red: 0xe2352d, blue: 0x273b88,
  green: 0x0fa77f, yellow: 0xffbc33, belt: 0x13606e, screen: 0x143452, orange: 0xff7825,
}

export function group(parent, name = '') {
  const g = new THREE.Group()
  g.name = name
  parent?.add(g)
  return g
}

function part(parent, geometry, color, x, y, z) {
  const metal = color === 'silver' || color === 'steel'
  const material = color?.isMaterial ? color : new THREE.MeshStandardMaterial({
    color: palette[color] ?? color, metalness: metal ? .44 : .08, roughness: metal ? .33 : .62,
  })
  const obj = new THREE.Mesh(geometry, material)
  obj.position.set(x, y, z)
  parent.add(obj)
  return obj
}

export function box(parent, x, y, z, sx, sy, sz, color, radius = .008) {
  const r = Math.min(radius, sx * .38, sy * .38, sz * .38)
  const geo = r < .003 ? new THREE.BoxGeometry(sx, sy, sz) : new RoundedBoxGeometry(sx, sy, sz, 1, r)
  return part(parent, geo, color, x, y, z)
}

export function cyl(parent, x, y, z, r, length, color, axis = 'z', segments = 24) {
  const obj = part(parent, new THREE.CylinderGeometry(r, r, length, segments), color, x, y, z)
  if (axis === 'z') obj.rotation.x = Math.PI / 2
  if (axis === 'x') obj.rotation.z = -Math.PI / 2
  return obj
}

export function rod(parent, a, b, r, color) {
  const start = new THREE.Vector3(...a)
  const end = new THREE.Vector3(...b)
  const middle = start.clone().lerp(end, .5)
  const obj = cyl(parent, ...middle.toArray(), r, start.distanceTo(end), color, 'y', 12)
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize())
  return obj
}

export function ball(parent, x, y, z, r, color) {
  return part(parent, new THREE.SphereGeometry(r, 16, 12), color, x, y, z)
}

export function foot(parent, x, y, h = .12) {
  cyl(parent, x, y, .016, .08, .032, 'black')
  cyl(parent, x, y, h / 2, .025, h, 'silver')
  cyl(parent, x, y, h - .012, .04, .024, 'steel', 'z', 6)
}

export function belt(parent, x, y, bed, length, span, color = 'belt') {
  const g = group(parent, '输送平台')
  g.position.set(x, y, 0)
  box(g, 0, 0, bed - .066, length - .125, span, .13, color, .012)
  for (const sign of [-1, 1]) {
    const end = sign * (length / 2 - .065)
    cyl(g, end, 0, bed - .066, .065, span, color, 'y')
    cyl(g, end, 0, bed - .066, .047, span + .15, 'silver', 'y')
    const side = sign * (span / 2 + .033)
    box(g, 0, side, bed - .104, length - .03, .064, .151, 'blue')
    box(g, 0, side, bed - .04, length - .04, .066, .012, 'steel')
    for (const direction of [-1, 1]) {
      const leg = direction * (length / 2 - .21)
      foot(g, leg, side, .09)
      box(g, leg, side, (bed - .055) / 2, .094, .08, bed - .205, 'blue')
      box(g, leg, side, bed - .15, .18, .086, .06, 'dark')
      box(g, direction * (length / 2 - .144), side + sign * .035, bed - .089, .251, .012, .112, 'light')
      for (const offset of [-.087, .077]) {
        cyl(g, direction * (length / 2 - .144 + offset), side + sign * .046, bed - .089, .014, .015, 'steel', 'y', 6)
      }
    }
    box(g, end * .88, 0, .18, .06, span + .06, .072, 'blue')
  }
  return g
}

export function consoleUnit(parent, x, y, rotationZ = 0) {
  const g = group(parent, '操作台')
  g.position.set(x, y, 0)
  g.rotation.z = rotationZ
  box(g, 0, 0, .04, .51, .43, .066, 'light', .025)
  box(g, 0, .05, .54, .093, .092, 1, 'silver')
  box(g, 0, -.029, 1.03, .56, .36, .096, 'white', .024)
  box(g, 0, -.068, 1.087, .32, .145, .023, 'dark')
  for (let i = 0; i < 5; i++) box(g, 0, -.114 + .023 * i, 1.102, .285, .009, .007, 'silver', 0)
  cyl(g, -.22, -.07, 1.11, .032, .052, 'red')
  cyl(g, -.22, -.07, 1.086, .046, .012, 'yellow')
  for (const i of [-1, 0, 1]) cyl(g, .215, i * .066 - .035, 1.091, .022, .02, ['green', 'black', 'red'][i + 1])
  box(g, 0, .058, 1.29, .52, .075, .337, 'black', .016)
  box(g, 0, .018, 1.29, .48, .009, .292, 'screen')
  box(g, 0, .012, 1.406, .465, .003, .036, 0x5caff2)
  for (let i = 0; i < 5; i++) box(g, -.15, .012, 1.18 + i * .042, .112, .004, .011, 'silver', 0)
  for (let i = 0; i < 3; i++) box(g, .078, .012, 1.195 + i * .066, .25, .004, .038, i === 1 ? 'green' : 0x3988d3, 0)
  return g
}
