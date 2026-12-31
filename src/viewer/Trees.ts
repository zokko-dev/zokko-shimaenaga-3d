import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Perch } from '../enaga/EnagaWorld.ts'
import { clamp, lerp, Rng, step } from '../enaga/math.ts'
import { barkMaterial, snowMaterial, type Bark } from './Winter.ts'

export type Vec = readonly [number, number, number]
const v3 = (p: Vec) => new THREE.Vector3(...p),
  up = (h: number) => new THREE.Vector3(0, h, 0)
/** One value for the whole length, or one for each point along it */
type Along = number | readonly number[]
const at = (v: Along, i: number) => (typeof v === 'number' ? v : v[i])

/** Points along a smooth curve through the given knots */
const curve = (knots: THREE.Vector3[], n: number) => new THREE.CatmullRomCurve3(knots, false, 'centripetal').getPoints(n)

/** Rows of vertices joined into a surface. aBark holds the distance around and along the wood, aHold how far a point follows the sway */
function surface(rows: number, cols: number, pos: number[], hold: number[], bark?: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(),
    index: number[] = []
  for (let i = 0; i < rows - 1; i++)
    for (let k = 0; k < cols - 1; k++) {
      const a = i * cols + k,
        b = a + cols
      index.push(a, b, a + 1, a + 1, b, b + 1)
    }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('aHold', new THREE.Float32BufferAttribute(hold, 1))
  if (bark) g.setAttribute('aBark', new THREE.Float32BufferAttribute(bark, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** Wood along a path. bump is the height of its lumps as a share of the radius */
function limb(path: THREE.Vector3[], radius: Along, hold: Along, around: number, bump = 0, seed = 1): THREE.BufferGeometry {
  const pos: number[] = [],
    bark: number[] = [],
    held: number[] = [],
    rng = new Rng(seed),
    [p1, p2] = [rng.next() * 6, rng.next() * 6],
    side = new THREE.Vector3(),
    top = new THREE.Vector3(),
    d = new THREE.Vector3(),
    ref = new THREE.Vector3(0.31, 0.2, 0.93).normalize()
  let run = 0
  path.forEach((p, i) => {
    d.subVectors(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)]).normalize()
    side.crossVectors(d, ref).normalize()
    top.crossVectors(side, d)
    if (i) run += p.distanceTo(path[i - 1])
    for (let k = 0; k <= around; k++) {
      const a = (k / around) * Math.PI * 2,
        r = at(radius, i) * (1 + bump * (Math.sin(a * 3 + run * 31 + p1) * 0.6 + Math.sin(a * 5 - run * 57 + p2) * 0.4)),
        [c, s] = [Math.cos(a) * r, Math.sin(a) * r]
      pos.push(p.x + side.x * c + top.x * s, p.y + side.y * c + top.y * s, p.z + side.z * c + top.z * s)
      bark.push(a * at(radius, i), run)
      held.push(at(hold, i))
    }
  })
  return surface(path.length, around + 1, pos, held, bark)
}

/** Snow lying on the upper side of a limb, up to `thick` m deep. It slides off steep wood */
function snowOn(path: THREE.Vector3[], radius: Along, hold: Along, thick: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [],
    held: number[] = [],
    rng = new Rng(seed),
    [p1, p2, p3] = [rng.next() * 9, rng.next() * 9, rng.next() * 9],
    d = new THREE.Vector3(),
    last = path.length - 1,
    around = 12
  let run = 0
  path.forEach((p, i) => {
    d.subVectors(path[Math.min(last, i + 1)], path[Math.max(0, i - 1)]).normalize()
    const flat = Math.hypot(d.x, d.z)
    if (i) run += p.distanceTo(path[i - 1])
    const lump = 0.62 + 0.24 * Math.sin(run * 90 + p1) + 0.2 * Math.sin(run * 210 + p2) + 0.1 * Math.sin(run * 420 + p3),
      h = thick * Math.max(0, lump) * Math.min(1, i / 3, (last - i) / 3) * step(0.35, 0.8, flat),
      r = at(radius, i),
      w = (r * 0.94 + h * 0.25) / Math.max(flat, 1e-4)
    for (let k = around; k >= 0; k--) {
      const a = (k / around) * Math.PI
      pos.push(p.x + d.z * Math.cos(a) * w, p.y + r * 0.35 + Math.pow(Math.sin(a), 0.7) * (r * 0.6 + h), p.z - d.x * Math.cos(a) * w)
      held.push(at(hold, i))
    }
  })
  return surface(path.length, around + 1, pos, held)
}

/** A pointed bud */
function bud(from: THREE.Vector3, dir: THREE.Vector3, size: number, hold: number): THREE.BufferGeometry {
  const l = clamp(size * 1.5, 0.0022, 0.0058),
    path = Array.from({ length: 7 }, (_, i) => from.clone().addScaledVector(dir, (l * i) / 6)),
    r = path.map((_, i) => l * 0.3 * Math.sin(Math.PI * clamp(0.16 + 0.82 * (i / 6))) + 0.00004)
  return limb(path, r, hold, 7)
}

/** Merges pieces of one material into a single mesh, so that a branch with all its buds costs one draw call */
function join(pieces: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(mergeGeometries(pieces), material)
  for (const g of pieces) g.dispose()
  m.castShadow = m.receiveShadow = true
  return m
}

/**
 * A branch with a straight stretch, from a to b, that birds can sit on. It dips when one lands or leaves and swings until it damps out.
 * The rest of the branch, from the trunk to the tip, is for the eye only.
 */
export class Twig implements Perch {
  readonly a: THREE.Vector3
  readonly b: THREE.Vector3
  /** Steady sway in the wind (0 to 1) */
  sway = 0
  readonly group = new THREE.Group()
  private readonly shift = { value: new THREE.Vector3() }
  private readonly hits: { t: number; amount: number }[] = []
  constructor(
    readonly id: string,
    readonly label: string,
    readonly tree: string,
    root: Vec,
    a: Vec,
    b: Vec,
    readonly radius: number,
    kind: Bark,
  ) {
    this.a = v3(a)
    this.b = v3(b)
    const seed = [...id].reduce((s, c) => s * 31 + c.charCodeAt(0), 7),
      rng = new Rng(seed),
      from = v3(root),
      dir = this.b.clone().sub(this.a),
      len = dir.length(),
      unit = dir.clone().normalize(),
      across = new THREE.Vector3(unit.z, 0, -unit.x).normalize(),
      LEAD = 20,
      TIP = 10,
      n = Math.ceil(len / 0.008),
      tipLen = 0.07 + 0.05 * rng.next(),
      // From the trunk to the perch, the straight stretch, and the tip, which bends up toward the light
      lead = curve([from, from.clone().lerp(this.a, 0.45).add(up(0.022)), this.a.clone().addScaledVector(unit, -0.03), this.a], LEAD),
      straight = Array.from({ length: n }, (_, i) => this.a.clone().addScaledVector(dir, (i + 1) / n)),
      end = this.b
        .clone()
        .addScaledVector(unit, tipLen)
        .add(up(tipLen * 0.28)),
      tip = curve([this.b, this.b.clone().addScaledVector(unit, tipLen * 0.4), end], TIP).slice(1),
      path = [...lead, ...straight, ...tip],
      r = path.map((_, i) =>
        i <= LEAD
          ? lerp(radius * 1.9, radius, step(0, LEAD, i))
          : i <= LEAD + n
            ? radius
            : lerp(radius, radius * 0.32, (i - LEAD - n) / TIP),
      ),
      hold = path.map((_, i) => (i <= LEAD ? (i / LEAD) ** 1.6 : 1)),
      // Toe placement assumes a cylinder, so the lumps on the bark stay below 0.2 mm
      wood = [limb(path, r, hold, 14, 0.035, seed)],
      // Snow lies on the inner part and on the tip. The birds have knocked it off the stretch where they sit
      snow = [
        snowOn(lead.slice(2, 18), r.slice(2, 18), hold.slice(2, 18), 0.0045, seed + 50),
        snowOn(tip, r.slice(-TIP), 1, 0.0022, seed + 51),
      ]
    // Side shoots leave to the left and right in turn: two before the perch and one or two beyond it
    for (let i = 0, count = 3 + Math.floor(rng.next() * 2); i < count; i++) {
      const side = i % 2 ? 1 : -1,
        inner = i < 2,
        k = 8 + i * 6,
        start = inner ? lead[k] : this.b.clone().addScaledVector(unit, 0.012 + (i - 2) * 0.03),
        l = 0.05 + 0.06 * rng.next(),
        out = unit
          .clone()
          .multiplyScalar(0.72)
          .addScaledVector(across, side * 0.62)
          .add(up(0.22 + 0.3 * rng.next()))
          .normalize(),
        stop = start
          .clone()
          .addScaledVector(out, l)
          .add(up(l * 0.15)),
        line = curve([start, start.clone().addScaledVector(out, l * 0.5), stop], 9),
        thin = line.map((_, j) => lerp(radius * 0.55, radius * 0.24, j / 9)),
        h = inner ? hold[k] : 1
      wood.push(
        limb(line, thin, h, 8, 0.05, seed + i),
        bud(stop, out, radius, h),
        bud(line[5], out.clone().addScaledVector(across, -side * 0.8).normalize(), radius * 0.7, h), // prettier-ignore
      )
      snow.push(snowOn(line, thin, h, 0.0016, seed + i))
    }
    wood.push(bud(end, unit.clone().add(up(0.5)).normalize(), radius * 1.1, 1))
    // Buds along the perch, low on its sides, where the birds search
    const buds = Math.floor(len / 0.045)
    for (let i = 0; i < buds; i++) {
      const out = across
          .clone()
          .multiplyScalar(i % 2 ? 1 : -1)
          .add(up(-0.45))
          .normalize(),
        from = this.a
          .clone()
          .addScaledVector(dir, (i + 0.3 + 0.4 * rng.next()) / buds)
          .addScaledVector(out, radius * 0.85)
      wood.push(bud(from, out.multiplyScalar(0.5).addScaledVector(unit, 0.8).normalize(), Math.min(radius, 0.003) * 0.8, 1))
    }
    const mesh = join(wood, barkMaterial(kind, this.shift))
    mesh.userData.perch = this
    this.group.add(mesh, join(snow, snowMaterial(this.shift)))
  }

  hit(t: number, amount: number): void {
    this.hits.push({ t, amount })
    if (this.hits.length > 6) this.hits.shift()
  }
  offset(time: number, out: THREE.Vector3): THREE.Vector3 {
    let y = 0
    // Thinner twigs dip farther and more slowly. The bird weighs only 8 g
    const soft = clamp(0.0042 / this.radius, 0.3, 2),
      w = 34 / Math.sqrt(soft)
    for (const h of this.hits) {
      const t = time - h.t
      if (t > 0 && t < 3) y -= h.amount * 0.0022 * soft * Math.exp(-t / 0.36) * Math.sin(w * t)
    }
    const s = this.sway
    return out.set(s * 0.004 * Math.sin(time * 2.1), y + s * 0.007 * Math.sin(time * 2.9 + 0.6), s * 0.005 * Math.sin(time * 1.7 + 1.1))
  }
  forget(): void {
    this.hits.length = 0
  }
  update(time: number): void {
    this.offset(time, this.shift.value)
  }
}

/** Trunks: where they stand, how thick and tall they are, and their bark */
export const TRUNKS: readonly { tree: string; foot: Vec; top: Vec; r: [number, number]; bark: Bark }[] = [
  { tree: 'birch', foot: [-0.37, -0.02, -0.13], top: [-0.33, 1.7, -0.17], r: [0.034, 0.021], bark: 'birch' },
  { tree: 'maple', foot: [0.6, -0.02, 0.16], top: [0.57, 1.8, 0.1], r: [0.052, 0.034], bark: 'maple' },
  { tree: 'willow', foot: [0.02, -0.02, -1.08], top: [0.07, 1.7, -1.12], r: [0.036, 0.022], bark: 'willow' },
  { tree: 'far', foot: [0.05, -0.02, 5.4], top: [0, 1.9, 5.4], r: [0.05, 0.03], bark: 'birch' },
]
/** id, label, tree, where it leaves the trunk, both ends of the perch, radius and bark (m) */
export const TWIGS: readonly ConstructorParameters<typeof Twig>[] = [
  ['birch1', 'Birch, 7 mm', 'birch', [-0.36, 0.3, -0.12], [-0.24, 0.335, 0], [0.16, 0.325, 0.1], 0.0035, 'twig'],
  ['birch2', 'Birch, 6 mm', 'birch', [-0.355, 0.47, -0.14], [-0.27, 0.52, -0.23], [0.06, 0.56, -0.37], 0.003, 'twig'],
  ['birch3', 'Birch, steep', 'birch', [-0.35, 0.58, -0.15], [-0.36, 0.63, -0.25], [-0.26, 0.82, -0.47], 0.003, 'twig'],
  ['maple1', 'Maple, 9 mm', 'maple', [0.59, 0.44, 0.17], [0.47, 0.47, 0.27], [0.18, 0.45, 0.47], 0.0045, 'branch'],
  ['maple2', 'Maple, 8 mm', 'maple', [0.59, 0.58, 0.14], [0.49, 0.62, 0.05], [0.21, 0.64, -0.13], 0.004, 'branch'],
  ['maple3', 'Maple, 5 mm', 'maple', [0.6, 0.42, 0.19], [0.62, 0.43, 0.3], [0.7, 0.36, 0.62], 0.0025, 'twig'],
  ['willow1', 'Willow, 10 mm', 'willow', [0.03, 0.46, -1.08], [-0.27, 0.5, -0.88], [0.3, 0.49, -0.81], 0.005, 'branch'],
  ['willow2', 'Willow, 6 mm', 'willow', [0.03, 0.62, -1.09], [-0.09, 0.66, -1.02], [-0.42, 0.72, -0.87], 0.003, 'twig'],
  ['willow3', 'Willow, slanted', 'willow', [0.04, 0.64, -1.09], [0.15, 0.7, -1.0], [0.45, 0.81, -0.82], 0.003, 'twig'],
  ['far', 'Distant branch', 'far', [0.04, 0.5, 5.38], [-0.3, 0.55, 5.1], [0.3, 0.55, 5.15], 0.006, 'branch'],
] // prettier-ignore

/** Icicle of maple sap: where it hangs from, and its length (m) */
export const ICICLE = { x: 0.405, y: 0.8, z: 0.1, length: 0.078 } as const

/** Trunks with snow drifted against them, and the broken stub on the maple that the sap runs from */
export function trunks(): THREE.Mesh[] {
  const wood = new Map<Bark, THREE.BufferGeometry[]>(),
    snow: THREE.BufferGeometry[] = [],
    add = (kind: Bark, g: THREE.BufferGeometry) => wood.set(kind, [...(wood.get(kind) ?? []), g])
  TRUNKS.forEach((t, i) => {
    const [foot, top] = [v3(t.foot), v3(t.top)],
      along = (u: number, x: number, z: number) =>
        foot
          .clone()
          .lerp(top, u)
          .add(new THREE.Vector3(x, 0, z)),
      line = curve([foot, along(0.35, 0.012, 0.01), along(0.7, -0.01, 0.006), top], 70),
      // The foot flares out a little
      r = line.map((_, k) => lerp(t.r[0], t.r[1], k / 70) * (1 + 0.5 * Math.exp(-k / 2.2)))
    add(t.bark, limb(line, r, 0, 40, 0.022, 90 + i))
    const drift = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI / 2)
      .scale(t.r[0] * 2.6, t.r[0] * 0.75, t.r[0] * 2.3)
      .translate(foot.x + 0.008, -0.001, foot.z + 0.006)
    drift.deleteAttribute('uv')
    drift.setAttribute('aHold', new THREE.Float32BufferAttribute(new Float32Array(drift.getAttribute('position').count), 1))
    snow.push(drift)
  })
  const stub = curve([v3([0.575, 0.79, 0.125]), v3([0.5, 0.812, 0.112]), v3([ICICLE.x - 0.012, 0.806, ICICLE.z])], 16),
    r = stub.map((_, k) => lerp(0.0085, 0.0056, k / 16))
  add('maple', limb(stub, r, 0, 14, 0.05, 31))
  snow.push(snowOn(stub.slice(1, -1), r.slice(1, -1), 0, 0.005, 12))
  return [...[...wood].map(([kind, list]) => join(list, barkMaterial(kind))), join(snow, snowMaterial())]
}

/** A small pine cone on its side, about 22 mm long: scales set along a spiral, each a golden angle after the last */
export function pineCone(): THREE.Mesh {
  const n = 74,
    pieces = Array.from({ length: n }, (_, i) => {
      const u = i / (n - 1),
        a = i * 2.39996,
        r = 0.0062 * Math.pow(Math.sin(Math.PI * (0.1 + 0.86 * u)), 0.75),
        open = lerp(0.25, 0.9, u)
      return new THREE.SphereGeometry(1, 8, 6)
        .scale(0.0019, 0.00055, 0.0026)
        .rotateX(-open)
        .translate(0, lerp(-0.01, 0.01, u), r)
        .rotateY(a)
    }),
    m = join(pieces, new THREE.MeshStandardMaterial({ color: 0x5a4433, roughness: 0.85 }))
  m.rotation.set(0.12, 0.7, 1.35)
  return m
}
