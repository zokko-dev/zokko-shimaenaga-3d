import { Vector3 } from 'three'
import { clamp, gauss, spline, step } from './math.ts'

/**
 * Outer shape of the plumage. Cross sections join the upper and lower contours, read from profile photos,
 * into one surface from the forehead to the base of the tail.
 * Coordinates are in drawing units (see EnagaConfig.ts), written as (z, y) in the side view and shifted so that the center of mass is at the origin.
 */
export const COM: readonly [number, number] = [6, -3]
/** Converts drawing coordinates (x, y, z) to units with the center of mass at the origin */
export const raw = (x: number, y: number, z: number, out = new Vector3()) => out.set(x, y - COM[1], z - COM[0])

/**
 * Cross sections. [upper z, upper y, lower z, lower y, half width, vertical offset of the widest point, side fullness]
 * A big round head runs into a round body with no neck. The crown is a dome, highest in the middle. The face is narrow at the eyes
 * and widens behind them, so that both eyes show from the front. The body is slimmer where the wings lie on it, so that they end up flush.
 */
const RIBS: readonly (readonly number[])[] = [
  [45.2, 34.0, 44.7, 29.0, 3.2, 0, 2], // 0 base of the bill
  [44.0, 37.2, 44.2, 25.2, 5.4, -0.46, 2.05],
  [41.0, 40.9, 42.9, 20.4, 7.3, -0.49, 2.1], // 2 lores
  [36.8, 44.0, 41.4, 15.4, 10.3, -0.46, 2.2], // 3 eye
  [31.4, 46.2, 39.8, 10.2, 16.4, -0.2, 2.2], // 4 crown and cheek
  [24.8, 46.4, 38.4, 4.8, 21.2, -0.04, 2.24],
  [17.2, 44.0, 36.8, -0.6, 21.8, 0, 2.24], // 6 nape
  [10.0, 39.6, 34.8, -7.0, 21.0, -0.02, 2.25],
  [3.8, 34.6, 31.4, -13.6, 24.4, -0.08, 2.1], // 8 shoulder
  [-2.2, 28.9, 25.4, -19.8, 27.8, -0.16, 2.1],
  [-8.6, 22.0, 17.4, -25.2, 28.6, -0.2, 2.12], // 10 belly
  [-15.2, 15.2, 7.4, -28.8, 27.2, -0.2, 2.12],
  [-21.8, 8.4, -3.6, -30.0, 23.4, -0.14, 2.1], // 12 thigh
  [-27.8, 1.8, -13.6, -28.8, 17.0, -0.03, 2.05],
  [-33.0, -4.0, -22.6, -26.4, 11.4, 0, 2], // 14 tail coverts
  [-37.6, -9.2, -30.4, -24.8, 7.6, 0, 2],
  [-42.0, -14.0, -37.6, -25.2, 5.4, 0, 2],
  [-46.4, -18.6, -44.4, -26.4, 3.6, 0, 2], // 17 end hidden among the tail feathers
]
const column = RIBS[0].map((_, i) => RIBS.map((r) => r[i]))
export const T_MAX = RIBS.length - 1

/** Center (drawing coordinates) and radius (units) of the eyeball */
export const EYE = { y: 33.0, z: 37.3, r: 2.75, open: 2.3 } as const

/** How far the face is drawn in at the eyes (units) */
const TEMPLE = 2.7
/** Where the eyes look: sideways, about 40° forward and 10° up. From the side the eye is close to a circle */
const GAZE = new Vector3(0.76, 0.17, 0.63).normalize()
/** Eye position and direction (left side). The eyeball sits as deep as the surrounding face, so that the eyelid ring is flush with the feathers */
export function eyeFrame(): { center: Vector3; axis: Vector3 } {
  dip = false
  const p = Array.from({ length: 4 }, (_, i) => {
      const a = (i * Math.PI) / 2,
        [t, th] = fromSide(EYE.z + Math.cos(a) * 2.5, EYE.y + Math.sin(a) * 2.5)
      return body.point(t, th, new Vector3())
    }),
    center = p.reduce((s, v) => s.add(v), new Vector3()).multiplyScalar(0.25)
  dip = true
  return { center: center.addScaledVector(GAZE, -1.35), axis: GAZE.clone() }
}

/** Surface with a direction. t runs along the feather flow; θ is 0 at the top, π/2 on the left and π at the bottom. */
export interface Surface {
  tMax: number
  point(t: number, theta: number, out: Vector3): Vector3
}
const power = (x: number, e: number) => Math.sign(x) * Math.pow(Math.abs(x), e)

function basePoint(t: number, theta: number, out: Vector3): Vector3 {
  const uz = spline(column[0], t),
    uy = spline(column[1], t),
    lz = spline(column[2], t),
    ly = spline(column[3], t),
    w = spline(column[4], t),
    skew = spline(column[5], t),
    e = 2 / spline(column[6], t),
    c = power(Math.cos(theta), e),
    v = c + skew * (1 - c * c)
  return out.set(w * power(Math.sin(theta), e), (uy + ly) / 2 + ((uy - ly) / 2) * v, (uz + lz) / 2 + ((uz - lz) / 2) * v)
}

/** Off while the eyeball is placed: the dip behind the eye must not pull the eye in with it */
let dip = true
export const body: Surface = {
  tMax: T_MAX,
  point(t, theta, out) {
    basePoint(t, theta, out)
    if (t < 7.5) {
      const s = Math.sign(out.x),
        ax = Math.abs(out.x),
        dz = out.z - EYE.z,
        dy = out.y - EYE.y,
        side = step(2, 5, ax),
        d = Math.hypot(dz, dy)
      // The face narrows toward the bill, but the skin around the eye faces more sideways than the rest of it.
      // Without that, both eyes would stare straight ahead
      let k = (0.05 * clamp(dz, -5, 5) + 0.3 * clamp(dy, -5, 5)) * gauss(d, 3.6) * side
      // The face is drawn in at the eyes, so that both sit close together above a full, rounded chin.
      // It fades out softly toward the middle and the brow. An edge there would show as a ridge down the forehead
      k -= TEMPLE * gauss(Math.hypot(dz + 0.5, dy > -1 ? (dy + 1) * 1.15 : (dy + 1) * 0.5), 6) * step(0, 9, ax)
      // Shallow hollow of the eye socket, and full cheeks behind and below it
      k -= 0.5 * gauss(d, 2.4) * side
      // Lower behind and below the eye, so that from the side it is round to the bottom
      if (dip) k -= 1.4 * gauss(Math.hypot(dz + 2.8, dy + 1.8), 2) * side
      k += 0.25 * gauss(Math.hypot(dz + 9, dy + 7), 5) * side
      out.x += s * k
    } else {
      // Fullness on both sides of the breast, and the shallow groove along the breastbone
      const front = gauss(t - 9.2, 1.7) * step(1.75, 2.5, Math.abs(theta > Math.PI ? theta - 2 * Math.PI : theta))
      out.y += 0.5 * front * gauss(out.x, 1.7)
    }
    return raw(out.x, out.y, out.z, out)
  },
}

const _a = new Vector3(),
  _b = new Vector3(),
  _c = new Vector3(),
  _d = new Vector3()
/** Computes the outward surface normal and the direction of feather flow (increasing t) */
export function surfaceFrame(s: Surface, t: number, theta: number, normal: Vector3, flow: Vector3): void {
  const h = 0.04,
    t0 = Math.max(0, t - h),
    t1 = Math.min(s.tMax, t + h)
  s.point(t0, theta, _a)
  s.point(t1, theta, _b)
  s.point(t, theta - h, _c)
  s.point(t, theta + h, _d)
  flow.subVectors(_b, _a).normalize()
  _d.sub(_c)
  normal.crossVectors(_d, flow).normalize()
}

/** Finds the (t, θ) on the left side that lines up with the point (z, y) seen from the left. Outside the outline, returns the nearest edge. */
export function fromSide(z: number, y: number): [number, number] {
  let best = 0,
    param = 0,
    last = 0,
    found = false
  const at = (t: number): [number, number] => {
    const uz = spline(column[0], t),
      uy = spline(column[1], t),
      lz = spline(column[2], t),
      ly = spline(column[3], t),
      dz = uz - lz,
      dy = uy - ly,
      l2 = dz * dz + dy * dy
    return [((z - lz) * dy - (y - ly) * dz) / Math.sqrt(l2), ((z - lz) * dz + (y - ly) * dy) / l2]
  }
  let prev = at(0)
  for (let t = 0.1; t <= T_MAX; t += 0.1) {
    const cur = at(t)
    if (prev[0] >= 0 !== cur[0] >= 0) {
      const f = prev[0] / (prev[0] - cur[0])
      const k = prev[1] + (cur[1] - prev[1]) * f
      if (!found || Math.abs(k - 0.5) < Math.abs(param - 0.5)) {
        best = t - 0.1 + 0.1 * f
        param = k
        found = true
      }
    }
    prev = cur
    last = cur[1]
  }
  if (!found) {
    best = z > 0 ? 0 : T_MAX
    param = last
  }
  const v = clamp(param * 2 - 1, -1, 1),
    skew = spline(column[5], best)
  // Solve v = c + skew (1 - c²) for c
  let c = v
  for (let i = 0; i < 6; i++) c = v - skew * (1 - c * c)
  return [best, Math.acos(power(clamp(c, -1, 1), spline(column[6], best) / 2))]
}

/**
 * Surface that the folded wing lies on. a is the distance (units) from the wrist toward the wingtip,
 * and b is the distance perpendicular to it, toward the back.
 * The a line is projected onto the side of the body and b is measured as arc length along the cross section,
 * so the upper feathers wrap around onto the back.
 */
export const WRIST = { y: 3.6, z: 15.4 } as const
const _e = new Vector3()
/** Direction in which the folded wing runs back from the wrist, seen from the side */
export const WING_AXIS = { z: -0.929, y: -0.37 } as const
const A_END = 42
export function onFoldedWing(a: number, b: number, lift: number, out: Vector3, normal: Vector3): Vector3 {
  if (a > A_END) {
    // The body tapers beyond this point, so leave the surface and continue to the wingtip at the slope just before it
    onFoldedWing(A_END - 5, b, lift, _e, normal)
    onFoldedWing(A_END, b, lift, out, normal)
    out.addScaledVector(_e.subVectors(out, _e), (a - A_END) / 5)
    // The wingtips lie on either side of the tail and do not cross to the other side
    return out.setX(Math.max(out.x, 2))
  }
  // Cross sections are not perpendicular to the wing axis, so moving along one by b also shifts a. Take that shift back out of a
  const a1 = a - b * 0.16,
    at = fromSide(WRIST.z + WING_AXIS.z * a1, WRIST.y + WING_AXIS.y * a1),
    t = at[0]
  let th = at[1]
  body.point(t, th, out)
  const n = Math.max(1, Math.ceil(Math.abs(b) / 0.7)),
    ds = b / n
  for (let i = 0; i < n; i++) {
    body.point(t, th - 0.02, _a)
    th = clamp(th - ds / Math.max(_a.distanceTo(out) / 0.02, 1.5), -0.35, 3)
    body.point(t, th, out)
  }
  surfaceFrame(body, t, th, normal, _b)
  return out.addScaledVector(normal, lift)
}

/** Feathers of the lower leg, from below the knee to the ankle. Coordinates are local to the bone, with +Y toward the ankle. */
export const shank: Surface = {
  tMax: 6,
  point(t, theta, out) {
    const u = t / 6,
      r = spline([2.8, 3.9, 3.9, 3.2, 2.4, 1.7, 1.15], t),
      len = 33
    // Fill out the rear (gastrocnemius) slightly
    const back = 1 + 0.18 * (1 - u) * Math.max(0, Math.cos(theta))
    return out.set(-Math.sin(theta) * r * 0.86, 10.5 + u * (len - 11.4), -Math.cos(theta) * r * back)
  },
}
