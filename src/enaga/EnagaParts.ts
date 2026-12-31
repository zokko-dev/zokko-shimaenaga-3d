import { BufferAttribute, BufferGeometry, SphereGeometry, Vector3 } from 'three'
import { BONE, MM, TOES, type Plumage, type QualitySpec } from './EnagaConfig.ts'
import { clamp, gauss, lerp, spline, step } from './math.ts'
import { COM, EYE } from './EnagaShape.ts'
import { SIDES, type EnagaSkeleton } from './EnagaSkeleton.ts'

type Rgb = readonly [number, number, number]
const lin = (r: number, g: number, b: number): Rgb =>
  [r, g, b].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))) as unknown as Rgb
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

/** Material kinds, numbered as in keratinHeight in the shader */
const SCALE = 0,
  CLAW = 1,
  BILL = 2,
  SKIN = 3,
  PLUSH = 4

/** Bill, mouth, tongue, eyelids, legs and claws: the parts not covered by feathers, merged into one mesh */
class Solid {
  position: number[] = []
  color: number[] = []
  part: number[] = []
  skinIndex: number[] = []
  skinWeight: number[] = []
  index: number[] = []
  private flat: { from: number; to: number; n: Vector3; k: number }[] = []
  vertex(p: Vector3, c: Rgb, part: readonly [number, number, number], w: readonly (readonly [number, number])[]): number {
    this.position.push(p.x * MM, p.y * MM, p.z * MM)
    this.color.push(...c)
    this.part.push(...part)
    for (let i = 0; i < 4; i++) {
      this.skinIndex.push(w[i]?.[0] ?? 0)
      this.skinWeight.push(w[i]?.[1] ?? 0)
    }
    return this.position.length / 3 - 1
  }
  /** Connects a rows × cols block of vertices with faces */
  grid(start: number, rows: number, cols: number, flip = false): void {
    for (let i = 0; i < rows - 1; i++)
      for (let j = 0; j < cols - 1; j++) {
        const a = start + i * cols + j,
          b = a + 1,
          c = a + cols,
          d = c + 1
        if (flip) this.index.push(a, c, b, b, c, d)
        else this.index.push(a, b, c, b, d, c)
      }
  }
  /** Lights everything from the given vertex on like a surface that faces n, whatever its shape */
  face(from: number, n: Vector3, k = 0.75): void {
    this.flat.push({ from, to: this.position.length / 3, n, k })
  }
  build(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.color), 3))
    g.setAttribute('aPart', new BufferAttribute(new Float32Array(this.part), 3))
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.skinIndex), 4))
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(this.skinWeight), 4))
    g.setIndex(this.index)
    g.computeVertexNormals()
    weldNormals(g)
    const normal = g.getAttribute('normal'),
      v = new Vector3()
    for (const { from, to, n, k } of this.flat)
      for (let i = from; i < to; i++) {
        v.fromBufferAttribute(normal, i).lerp(n, k).normalize()
        normal.setXYZ(i, v.x, v.y, v.z)
      }
    return g
  }
}
/** Averages the normals of vertices at the same position to hide seams. Edges where the normals differ a lot are left alone */
function weldNormals(g: BufferGeometry): void {
  const p = g.getAttribute('position'),
    n = g.getAttribute('normal'),
    map = new Map<string, number[]>()
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 1e7)},${Math.round(p.getY(i) * 1e7)},${Math.round(p.getZ(i) * 1e7)}`
    const l = map.get(k)
    if (l) l.push(i)
    else map.set(k, [i])
  }
  const a = new Vector3(),
    b = new Vector3()
  for (const l of map.values()) {
    if (l.length < 2) continue
    a.set(0, 0, 0)
    for (const i of l) a.add(b.fromBufferAttribute(n, i))
    if (a.length() < l.length * 0.6) continue
    a.normalize()
    for (const i of l) n.setXYZ(i, a.x, a.y, a.z)
  }
}

/**
 * Side view of the bill (drawing coordinates): z values and the y at each one. They are BILL_STEP apart at the base and closer toward the tip.
 * Short, deep and strongly curved. The first third lies under the feathers of the face, so only about 4 mm shows.
 */
const BILL_Z = [42.7, 43.9, 45.0, 46.0, 47.0, 48.0, 49.0, 49.9, 50.4],
  BILL_STEP = 1.2
const CULMEN = [33.4, 33.65, 33.75, 33.65, 33.35, 32.85, 32.15, 31.4, 30.85]
const TOMIUM = [31.2, 31.3, 31.4, 31.4, 31.35, 31.2, 31.05, 30.85, 30.7]
const GONYS = [29.7, 29.6, 29.6, 29.65, 29.75, 29.9, 30.1, 30.35, 30.6]
const HALF = [3.4, 3.3, 3.05, 2.65, 2.2, 1.7, 1.2, 0.68, 0.1]
/** Cross-section of the upper bill: wide at the cutting edge and drawn up to a rounded ridge. a runs from one edge over the ridge to the other */
const ridge = (a: number, half: number): [x: number, rise: number] => {
  const c = Math.cos(a),
    up = Math.sin(a)
  return [Math.sign(c) * Math.pow(Math.abs(c), 0.95) * half * (1 - 0.2 * up), Math.pow(up, 1.22)]
}
/** Outline of the closed bill near its base, where the feathers of the face end, at a given z (drawing coordinates). θ runs as on the body surface: 0 at the top, π/2 on the left, π at the bottom */
export function billSurface(z: number, theta: number, out: Vector3): Vector3 {
  const t = clamp((z - BILL_Z[0]) / BILL_STEP, 0, 5),
    up = Math.cos(theta),
    side = Math.sin(theta),
    w = spline(HALF, t) * (up < 0 ? 0.89 : 1),
    y = lerp(spline(TOMIUM, t), spline(up < 0 ? GONYS : CULMEN, t), Math.pow(Math.abs(up), 0.8))
  return out.set(Math.sign(side) * Math.pow(Math.abs(side), up < 0 ? 0.8 : 0.95) * w, y - COM[1], z - COM[0])
}
/** Middle of the bill where the feathers of the face end (drawing coordinates) */
export const BILL_CORE = 31.8
/** Tip of the bill (bind pose, units). This is the point that reaches the target when pecking */
export const BILL_TIP = new Vector3(0, 30.7 - COM[1], 50.4 - COM[0])
/** Where a morsel is held, between the upper and lower bill */
export const BILL_HOLD = new Vector3(0, 31.0 - COM[1], 49.0 - COM[0])

export function buildParts(rig: EnagaSkeleton, plumage: Plumage, q: QualitySpec): BufferGeometry {
  const s = new Solid()
  bill(s, rig, plumage, q)
  for (const side of SIDES) {
    lids(s, rig, side === 'L' ? 1 : -1, q, plumage)
    leg(s, rig, side, q, plumage)
  }
  return s.build()
}

function bill(s: Solid, rig: EnagaSkeleton, plumage: Plumage, q: QualitySpec): void {
  const upper = rig.id('billUpper'),
    jaw = rig.id('jaw'),
    head = rig.id('head'),
    rows = q.radial >= 12 ? 25 : 11,
    cols = q.radial >= 12 ? 21 : 9,
    p = new Vector3(),
    horn = lin(24, 23, 25),
    pale = mix(lin(52, 50, 54), lin(92, 78, 70), plumage.juvenile * 0.6),
    gape = mix(lin(70, 50, 46), lin(214, 170, 104), plumage.juvenile),
    mouth = lin(176, 104, 62)
  const color = (u: number, lower: boolean, edge: number): Rgb => {
    const c = mix(horn, pale, 0.7 * Math.pow(edge, 5) + (lower ? 0.12 : 0.03))
    return mix(c, gape, (1 - step(0.2, 0.42, u)) * (0.2 + 0.8 * plumage.juvenile) * edge)
  }
  const at = (u: number) => u * (BILL_Z.length - 1)
  // Upper bill
  let start = s.position.length / 3
  for (let i = 0; i < rows; i++) {
    const u = i / (rows - 1),
      t = at(u),
      z = spline(BILL_Z, t),
      top = spline(CULMEN, t),
      tom = spline(TOMIUM, t),
      w = Math.max(0.04, spline(HALF, t))
    for (let j = 0; j < cols; j++) {
      const a = (j / (cols - 1)) * Math.PI,
        [x, rise] = ridge(a, w),
        y = lerp(tom, top, rise)
      p.set(x, y - COM[1], z - COM[0])
      // The nostrils are shallow oval pits on either side of the base
      const d = Math.hypot((z - 45.2) / 0.6, (y - 33.3) / 0.36),
        nostril = Math.exp(-d * d) * (Math.abs(x) > 0.6 ? 1 : 0)
      p.x -= Math.sign(x) * 0.28 * nostril
      const col = mix(color(u, false, 1 - Math.sin(a)), [0.004, 0.003, 0.003], clamp(nostril * 1.4) * 0.95)
      s.vertex(p, col, [(a / Math.PI) * 2 - 1, z - 39, BILL], [[u < 0.08 ? head : upper, 1]])
    }
  }
  s.grid(start, rows, cols)
  // Underside of the upper bill (palate)
  start = s.position.length / 3
  for (let i = 0; i < rows; i++) {
    const u = i / (rows - 1),
      t = at(u),
      z = spline(BILL_Z, t),
      top = spline(CULMEN, t),
      tom = spline(TOMIUM, t),
      w = Math.max(0.03, spline(HALF, t) * 0.97)
    for (let j = 0; j < 9; j++) {
      const a = (j / 8) * Math.PI
      p.set(Math.cos(a) * w, lerp(tom, top, 0.42 * Math.sin(a)) + 0.02 - COM[1], z - COM[0])
      s.vertex(p, mix(mouth, horn, step(0.45, 0.9, u) + 0.4 * Math.abs(Math.cos(a))), [Math.cos(a), z - 39, SKIN], [[upper, 1]])
    }
  }
  s.grid(start, rows, 9, true)
  // Lower bill and its inner surface
  start = s.position.length / 3
  const lowRows = rows
  for (let i = 0; i < lowRows; i++) {
    const u = i / (lowRows - 1),
      t = at(u) * 0.985,
      z = spline(BILL_Z, t) - 0.12,
      bottom = spline(GONYS, t) + 0.04,
      tom = spline(TOMIUM, t) - 0.05,
      w = Math.max(0.03, spline(HALF, t) * 0.89)
    for (let j = 0; j < cols; j++) {
      const a = (j / (cols - 1)) * Math.PI,
        c = Math.cos(a)
      p.set(Math.sign(c) * Math.pow(Math.abs(c), 0.8) * w, lerp(tom, bottom, Math.pow(Math.sin(a), 0.8)) - COM[1], z - COM[0])
      // Leave a thin dark line where the upper and lower bill meet
      const seam = 1 - step(0.02, 0.2, Math.sin(a))
      s.vertex(p, mix(color(u, true, 1 - Math.sin(a)), [0.004, 0.003, 0.003], seam), [(a / Math.PI) * 2 - 1, z - 39, BILL], [[jaw, 1]])
    }
  }
  s.grid(start, lowRows, cols, true)
  start = s.position.length / 3
  for (let i = 0; i < lowRows; i++) {
    const u = i / (lowRows - 1),
      t = at(u) * 0.985,
      z = spline(BILL_Z, t) - 0.12,
      bottom = spline(GONYS, t),
      tom = spline(TOMIUM, t) - 0.06,
      w = Math.max(0.02, spline(HALF, t) * 0.86)
    for (let j = 0; j < 9; j++) {
      const a = (j / 8) * Math.PI
      p.set(Math.cos(a) * w, lerp(tom, bottom, 0.55 * Math.sin(a)) - COM[1], z - COM[0])
      s.vertex(p, mix(mouth, horn, step(0.5, 0.95, u) + 0.35 * Math.abs(Math.cos(a))), [Math.cos(a), z - 39, SKIN], [[jaw, 1]])
    }
  }
  s.grid(start, lowRows, 9)
  // Back of the mouth. Closes it off so the inside of the head does not show when the bill opens
  start = s.position.length / 3
  for (let i = 0; i < 4; i++)
    for (let j = 0; j <= 14; j++) {
      const a = (j / 14) * Math.PI * 2,
        r = 1 - i / 3
      p.set(Math.cos(a) * 2.7 * r, 31.9 + Math.sin(a) * 2.7 * r - COM[1], 43.6 - 1.8 * (1 - r * r) - COM[0])
      s.vertex(p, mix(mouth, [0.02, 0.006, 0.005], 1 - r * 0.7), [0, 0, SKIN], [[head, 0.6], [jaw, 0.4]]) // prettier-ignore
    }
  s.grid(start, 4, 15)
  // Tongue. Thin and small enough to fit inside the closed bill
  const tongue = rig.id('tongue')
  start = s.position.length / 3
  for (let i = 0; i <= 10; i++) {
    const u = i / 10,
      z = lerp(43.1, 48.6, u),
      w = 0.8 * Math.sqrt(Math.max(0.004, 1 - Math.pow(u, 3))) * lerp(1, 0.55, u),
      y = 30.55 + 0.35 * u
    for (let j = 0; j <= 10; j++) {
      const a = (j / 10) * Math.PI * 2
      p.set(Math.cos(a) * w, y + Math.sin(a) * 0.24 * (1 - 0.4 * u) - COM[1], z - COM[0])
      s.vertex(p, mix(lin(196, 132, 74), lin(170, 122, 84), u), [0, z, SKIN], [[tongue, 1]])
    }
  }
  s.grid(start, 11, 11)
}

/** Distance of the rim of the lids from the middle of the eye (units), a runs from the front over the top. The opening is a little longer than high */
export const rimAt = (a: number) => (EYE.open + 0.1) * (1 + 0.08 * Math.cos(a) ** 2)
/**
 * Width of the bare rim around the eye (0 to 1). a runs from the front over the top.
 * It is a crescent, thickest over the middle of the eye, thin at both ends
 */
export const lidRim = (a: number) => step(-0.35, 0.95, Math.sin(a)) ** 2 * (1 - step(1.7, 2.3, a))
/** How far the eyelids have turned from the bind pose when they are closed (rad). See EnagaHead */
export const SHUT = 0.3
/** Rows of the eyelids, from the edge outward (rad). They are close together at the edge, where the color changes */
const LID = [0, 0.06, 0.12, 0.2, 0.32, 0.6, 0.95, 1.4, 1.9]
function lids(s: Solid, rig: EnagaSkeleton, k: number, q: QualitySpec, plumage: Plumage): void {
  const side = k > 0 ? 'L' : 'R',
    n = q.radial >= 12 ? 20 : 10,
    p = new Vector3(),
    eye = rig.id(`eye${side}`),
    put = (x: number, y: number, z: number) =>
      p
        .set(k * x, y, z)
        .applyQuaternion(rig.restQuat[eye])
        .addScaledVector(rig.restPos[eye], 1 / MM),
    // The bare rim is yellow in adults (deeper with age) and red to orange in the first months
    fleshy = mix(mix(lin(236, 206, 122), lin(224, 156, 58), plumage.lid), lin(206, 70, 40), plumage.juvenile),
    skin = mix(lin(224, 218, 206), lin(110, 88, 78), plumage.juvenile),
    rim = lin(34, 28, 25)
  const crescent = (a: number) => lerp(0.05, lerp(0.19, 0.32, plumage.juvenile), lidRim(a))
  // Thin ring around the eye. The upper lid shows more of it
  let start = s.position.length / 3
  const rows = q.radial >= 12 ? 41 : 17
  for (let i = 0; i < rows; i++) {
    const a = (i / (rows - 1)) * Math.PI * 2,
      upper = step(-0.35, 0.95, Math.sin(a)),
      thick = (1 + 0.08 * Math.sin(a * 34) * Math.sin(a * 13)) * crescent(a),
      R = rimAt(a),
      depth = Math.sqrt(EYE.r ** 2 - R ** 2)
    for (let j = 0; j <= 8; j++) {
      const b = (j / 8) * Math.PI * 2,
        r = R + 0.03 + thick * (0.8 + Math.cos(b))
      put(depth + 0.1 + Math.sin(b) * Math.min(thick, 0.26), Math.sin(a) * r, Math.cos(a) * r)
      s.vertex(
        p, // Dark on the side toward the eye, except for the colored crescent on top. A pale edge there would look like a sliver of the white of an eye
        mix(mix(skin, fleshy, lerp(0.25, 1, upper)), rim, Math.cos(b) < lerp(0.4, -0.6, lidRim(a)) ? 0.85 : 0),
        [a, b, SKIN],
        [[eye, 1]],
      )
    }
  }
  s.grid(start, rows, 9, k > 0)
  // Feathered skin from the ring outward over the eyeball. Without it the dark of the eyeball would show beside the ring
  // How wet it is comes from the shader, as for the feathers. Baked in here, it would stay when the plumage changes
  const down = mix(lin(246, 245, 243), lin(80, 62, 54), plumage.juvenile)
  start = s.position.length / 3
  for (let i = 0; i < rows; i++) {
    const a = (i / (rows - 1)) * Math.PI * 2
    for (let j = 0; j <= 4; j++) {
      // From the middle of the rim down to the eyeball, then along it
      const R = rimAt(a),
        out = R + 0.03 + 1.5 * crescent(a),
        r = EYE.r + 0.06,
        w = lerp(Math.asin(Math.min(1, (out + 0.12) / (EYE.r + 0.2))), 1.75, (j - 1) / 3)
      if (j) put(Math.cos(w) * r, Math.sin(a) * Math.sin(w) * r, Math.cos(a) * Math.sin(w) * r)
      else put(Math.sqrt(EYE.r ** 2 - R ** 2) + 0.1, Math.sin(a) * out, Math.cos(a) * out)
      s.vertex(p, down, [a, j, PLUSH], [[eye, 1]])
    }
  }
  s.grid(start, rows, 5, k > 0)
  // Like the fringe of feathers that lies on it. Otherwise it would shine as a white arc when the head is bent down
  const facing = new Vector3(k, 0, 0).applyQuaternion(rig.restQuat[eye])
  s.face(start, facing)
  // Upper and lower eyelids. They turn about the axis through the two corners of the eye, following the curve of the eyeball
  for (const [bone, dir] of [
    [rig.id(`lidUpper${side}`), 1],
    [rig.id(`lidLower${side}`), -1],
  ] as const) {
    start = s.position.length / 3
    for (const w of LID) {
      const // Keep the lids outside the corneal bulge and the nictitating membrane so that no reflection shows when they are closed
        r = EYE.r + 0.42 + 0.1 * gauss(w, 0.1)
      for (let j = 0; j <= n; j++) {
        const z = (j / n) * Math.PI
        put(Math.cos(w) * Math.sin(z) * r, dir * Math.sin(w) * Math.sin(z) * r, Math.cos(z) * r)
        // Only the edge is bare: a fine yellow line above, a pale one below. The rest is covered with tiny feathers
        // in the color of the face, so that a closing eye just gets smaller
        const bare = dir > 0 ? fleshy : mix(down, fleshy, 0.2)
        s.vertex(
          p,
          mix(dir > 0 ? rim : mix(down, rim, 0.3), mix(bare, down, step(0.08, 0.24, w)), step(0.02, 0.1, w)),
          [z, w * 4, w > 0.2 ? PLUSH : SKIN],
          [[bone, 1]],
        )
      }
    }
    s.grid(start, LID.length, n + 1, k * dir < 0)
    // Closed, the lid has turned by this much, and then it has to face the same way as the face around it
    s.face(start, new Vector3(k * Math.cos(SHUT), -Math.sin(SHUT), 0).applyQuaternion(rig.restQuat[eye]), 0.95)
  }
}

/** Nictitating membrane. Hidden at the inner corner of the eye until it sweeps across the cornea. The origin is the eyeball center */
export function buildNictitans(k: number): BufferGeometry {
  const g = new BufferGeometry(),
    pos: number[] = [],
    idx: number[] = [],
    r = (EYE.r + 0.39) * MM
  for (let i = 0; i <= 14; i++)
    for (let j = 0; j <= 12; j++) {
      // The membrane spans 105° around the vertical axis, from the front edge backward
      const w = (i / 14) * 1.85,
        a = (j / 12) * Math.PI
      pos.push(k * Math.sin(w) * Math.sin(a) * r, Math.cos(a) * r, Math.cos(w) * Math.sin(a) * r)
    }
  for (let i = 0; i < 14; i++)
    for (let j = 0; j < 12; j++) {
      const a = i * 13 + j
      if (k > 0) idx.push(a, a + 1, a + 13, a + 1, a + 14, a + 13)
      else idx.push(a, a + 13, a + 1, a + 1, a + 13, a + 14)
    }
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Eyeball and cornea. Shaped around +X as the outward axis, then turned to face left or right */
export function buildEye(k: number, cornea: boolean, q: QualitySpec): BufferGeometry {
  const n = q.radial * 2 + 8,
    g = new SphereGeometry(1, n, Math.round(n * 0.7)),
    p = g.getAttribute('position'),
    eye = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i),
      out = k * x,
      a = Math.acos(clamp(out, -1, 1))
    // The eye bulges, so that it looks round from the side and from the front. The cornea lies over the iris
    const bulge = 1 - step(0.3, 0.95, a),
      r = EYE.r + (cornea ? 0.03 + 0.34 * bulge : 0.1 * bulge)
    p.setXYZ(i, x * r * MM, y * r * MM, z * r * MM)
    eye.set([out, y, z], i * 3)
  }
  g.setAttribute('aEye', new BufferAttribute(eye, 3))
  g.deleteAttribute('uv')
  g.computeVertexNormals()
  weldNormals(g)
  return g
}

interface Ring {
  c: Vector3
  /** Direction of angle 0 around the ring (front or top), and the direction perpendicular to it */
  a: Vector3
  b: Vector3
  /** Front-to-back and side-to-side radii. The rear (or underside) is scaled by back */
  ra: number
  rb: number
  back: number
  y: number
  color: Rgb
  under: Rgb
  kind: number
  w: [number, number][]
}
function tube(s: Solid, rings: Ring[], n: number, flip: boolean): void {
  const start = s.position.length / 3,
    p = new Vector3()
  for (const r of rings)
    for (let j = 0; j <= n; j++) {
      const t = (j / n) * 2 - 1,
        a = t * Math.PI,
        c = Math.cos(a)
      p.copy(r.c)
        .addScaledVector(r.a, c * r.ra * (c < 0 ? r.back : 1))
        .addScaledVector(r.b, Math.sin(a) * r.rb)
      s.vertex(p, mix(r.color, r.under, step(0.2, -0.6, c)), [t, r.y, r.kind], r.w)
    }
  s.grid(start, rings.length, n + 1, flip)
}

/** Scaly leg from the ankle down, with its 4 toes and claws */
function leg(s: Solid, rig: EnagaSkeleton, side: 'L' | 'R', q: QualitySpec, plumage: Plumage): void {
  const tibia = rig.id(`tibia${side}`),
    tarsus = rig.id(`tarsus${side}`),
    n = q.radial,
    rich = q.radial >= 12,
    flesh = mix(lin(33, 27, 25), lin(112, 82, 70), plumage.juvenile * 0.7),
    dusk = mix(lin(36, 29, 27), lin(78, 58, 50), plumage.juvenile * 0.7),
    pad = lin(56, 46, 40),
    horn = lin(34, 29, 28),
    X = (i: number) => new Vector3(1, 0, 0).applyQuaternion(rig.restQuat[i]),
    Y = (i: number) => new Vector3(0, 1, 0).applyQuaternion(rig.restQuat[i]),
    Z = (i: number) => new Vector3(0, 0, 1).applyQuaternion(rig.restQuat[i]),
    at = (i: number) => rig.restPos[i].clone().multiplyScalar(1 / MM)
  const rings: Ring[] = [],
    ankle = at(tarsus),
    dir = Y(tarsus)
  // The part above the ankle that goes under the feathers
  for (const [d, r] of [
    [-4.2, 1.05],
    [-2, 1.12],
    [-0.8, 1.3],
  ] as const)
    // prettier-ignore
    rings.push({ c: ankle.clone().addScaledVector(Y(tibia), d), a: X(tibia), b: Z(tibia), ra: r, rb: r * 0.92, back: 1, y: d, color: flesh, under: dusk, kind: SCALE, w: [[tibia, 1]] })
  const m = rich ? 14 : 5
  for (let i = 0; i <= m; i++) {
    const u = i / m,
      r = spline([1.2, 0.9, 0.76, 0.72, 0.76, 0.9, 1.1], u * 6),
      w = step(-0.05, 0.12, u)
    rings.push({
      c: ankle.clone().addScaledVector(dir, u * (BONE.tarsus - 0.4)), a: X(tarsus), b: Z(tarsus), ra: r, rb: r * 0.74, back: 1.12, y: 0.4 + u * (BONE.tarsus - 0.4),
      color: mix(flesh, dusk, 0.35 * gauss(u, 0.1) + 0.2 * gauss(u - 1, 0.12)), under: mix(dusk, flesh, 0.5), kind: SCALE, w: [[tarsus, w], [tibia, 1 - w]],
    }) // prettier-ignore
  }
  // Round off the end where the toes attach
  const last = rings[rings.length - 1]
  for (const [d, k] of [
    [0.5, 0.86],
    [0.95, 0.5],
    [1.15, 0.05],
  ] as const)
    // prettier-ignore
    rings.push({ ...last, c: last.c.clone().addScaledVector(dir, d), ra: last.ra * k, rb: last.rb * k, y: last.y + d })
  tube(s, rings, n, true)

  TOES.forEach((toe, t) => {
    const ids = toe.bones.map((_, j) => rig.id(`toe${t + 1}${'abcde'[j]}${side}`)),
      out: Ring[] = [],
      seg = rich ? 5 : 2
    let y = 0
    const first = at(ids[0]),
      R = toe.radius
    // Sink the base into the foot
    out.push({
      c: first.clone().addScaledVector(Y(ids[0]), -1.5),
      a: Z(ids[0]),
      b: X(ids[0]),
      ra: 0.05,
      rb: 0.05,
      back: 1,
      y: -1.5,
      color: flesh,
      under: pad,
      kind: SCALE,
      w: [[tarsus, 1]],
    })
    out.push({
      c: first.clone().addScaledVector(Y(ids[0]), -1.2),
      a: Z(ids[0]),
      b: X(ids[0]),
      ra: R * 0.7,
      rb: R * 0.8,
      back: 1,
      y: -1.2,
      color: flesh,
      under: pad,
      kind: SCALE,
      w: [[tarsus, 1]],
    })
    ids.slice(0, -1).forEach((id, j) => {
      const len = toe.bones[j],
        base = at(id),
        taper = lerp(1, 0.8, j / Math.max(1, ids.length - 2))
      for (let i = 0; i <= seg; i++) {
        const u = i / seg
        if (j && !i) continue
        const joint = gauss(u, 0.16) + gauss(u - 1, 0.16),
          r = R * taper * (0.86 + 0.2 * joint),
          prev = j ? ids[j - 1] : tarsus,
          next = j + 1 < ids.length ? ids[j + 1] : id,
          w: [number, number][] =
            u < 0.25 ? [[id, 0.5 + 2 * u], [prev, 0.5 - 2 * u]] : u > 0.75 ? [[id, 0.5 + 2 * (1 - u)], [next, 0.5 - 2 * (1 - u)]] : [[id, 1]] // prettier-ignore
        out.push({
          c: base.clone().addScaledVector(Y(id), u * len), a: Z(id), b: X(id), ra: r * 0.92, rb: r, back: 1 + 0.3 * joint, y: y + u * len,
          color: mix(flesh, dusk, 0.3 * joint), under: pad, kind: SCALE, w: w.filter(([, v]) => v > 0.001),
        }) // prettier-ignore
      }
      y += len
    })
    tube(s, out, n, true)
    // Claw. Rounded on top, curving to a fine point
    const id = ids[ids.length - 1],
      len = toe.bones[toe.bones.length - 1],
      claw: Ring[] = [],
      k = rich ? 9 : 4,
      base = at(id),
      ax = Y(id),
      up = Z(id),
      r0 = R * 0.66
    for (let i = 0; i <= k; i++) {
      const u = i / k,
        bendA = u * (t ? 1.0 : 1.12),
        c = base
          .clone()
          .addScaledVector(ax, Math.sin(bendA) * len * 0.98 - 0.35)
          .addScaledVector(up, -(1 - Math.cos(bendA)) * len * 0.86),
        nrm = up.clone().multiplyScalar(Math.cos(bendA)).addScaledVector(ax, Math.sin(bendA)),
        r = Math.max(0.02, r0 * Math.pow(1 - u, 0.72))
      claw.push({ c, a: nrm, b: X(id), ra: r * 1.05, rb: r * 0.66, back: 0.9, y: u * len, color: mix(mix(horn, flesh, 0.35), horn, step(0, 0.25, u)), under: mix(horn, flesh, 0.2), kind: CLAW, w: [[id, 1]] }) // prettier-ignore
    }
    tube(s, claw, n, true)
  })
}
