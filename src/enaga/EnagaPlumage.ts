import { Vector3 } from 'three'
import { REGION, type Plumage } from './EnagaConfig.ts'
import type { CellName } from './EnagaFeatherAtlas.ts'
import { clamp, gauss, lerp, step } from './math.ts'
import { COM, EYE, WING_AXIS, WRIST } from './EnagaShape.ts'

type Rgb = readonly [number, number, number]
type Line = readonly (readonly [number, number])[]

/** Polyline. Points are in ascending order of x */
const along = (l: Line, x: number) => {
  if (x <= l[0][0]) return l[0][1]
  for (let i = 1; i < l.length; i++) if (x <= l[i][0]) return lerp(l[i - 1][1], l[i][1], (x - l[i - 1][0]) / (l[i][0] - l[i - 1][0]))
  return l[l.length - 1][1]
}
/**
 * The black of the upperparts, as the angle from the midline of the back (φ) that it reaches at each t.
 * It starts abruptly behind the white head as a band across the nape, runs down the sides of the neck toward the bend of the wing,
 * and narrows to a stripe down the middle of the mantle, with the pink scapulars on either side.
 */
const BLACK: Line = [[6.9, 0.8], [7.2, 1.04], [7.5, 1.12], [7.8, 0.94], [8.2, 0.68], [8.7, 0.47], [9.4, 0.35], [10, 0.29], [11.4, 0.27], [12.4, 0.36], [13, 0.44]] // prettier-ignore
/** Front edge of the black. Maps φ to t: a clean line, a little farther back on the sides of the neck */
const NAPE: Line = [[0, 7.0], [0.5, 7.02], [0.9, 7.12], [1.2, 7.4]] // prettier-ignore
/** Fledglings: lower edge of the dark mask. Maps z to y. Below it the cheek is white */
const MASK: Line = [[6, 18], [14, 20], [22, 22.4], [28, 24.6], [34, 26.8], [41, 29.2]] // prettier-ignore
/** Fledglings: lower edge of the white stripe over the crown. Maps z to y */
const CROWN: Line = [[12, 42.6], [18, 41], [24, 40.4], [30, 39.6], [36, 38], [42, 35.4]] // prettier-ignore

/** The feather that grows at a given point on the body surface */
export interface Look {
  /** Tint (linear). For cells with their own pattern it only varies the brightness */
  color: Vector3
  cells: readonly CellName[]
  /** Feather spacing, length, width and tip lift (units) */
  gap: number
  length: number
  width: number
  lift: number
  /** The two body regions that raise this feather, and the ratio between them */
  region: [number, number, number]
  /** How much the feather overlaps the edge of the closed wing, and how much it is pressed down under the wing */
  tuck: number
  press: number
  /** Feathers that are not drawn because of the wing: 1 = under the closed wing, 2 = right below it, while it folds and unfolds */
  hidden: 0 | 1 | 2
  /** How freely the feather rises and sways (0-1). Hardly at all at the bill and around the eyes, so the face never closes up */
  free: number
}
const linear = (c: Rgb): Rgb => c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))) as unknown as Rgb
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

const HAIR: readonly CellName[] = ['HA0', 'HA1', 'HA2', 'HA3', 'HA4', 'HA5', 'HA6', 'HA7']
const CHEEK: readonly CellName[] = ['CH0', 'CH1', 'CH2', 'CH3']
const FACE: readonly CellName[] = ['FA0', 'FA1']
const SOFT: readonly CellName[] = ['BO0', 'BO1', 'BO2', 'BO3', 'BO4', 'BO5', 'BO6', 'BO7']
const MANTLE: readonly CellName[] = ['MA0', 'MA1', 'MA2', 'MA3']
const UNDERTAIL: readonly CellName[] = ['UT0', 'UT1']

/**
 * Where the dark feathers are (0-1). black: nape band and mantle stripe. mask: the brown face of a fledgling, always 0 in adults,
 * because an adult Shima-enaga has a head without a single dark mark.
 */
export function marks(t: number, phi: number, y: number, z: number, juvenile: number, wobble: number): { black: number; mask: number } {
  const front = step(-0.09, 0.09, t - along(NAPE, phi) + wobble * 0.07),
    black = front * step(-0.07, 0.07, along(BLACK, t) - phi + wobble * 0.05) * (1 - step(12.6, 13.3, t + wobble * 0.3))
  if (juvenile < 0.01 || t > 8) return { black, mask: 0 }
  const under = step(-1, 1, y - along(MASK, z) + wobble),
    crown = step(-1, 1, y - along(CROWN, z) + wobble) * step(10, 15, z)
  return { black, mask: juvenile * under * (1 - crown) }
}

const REGION_T = (t: number, phi: number): [number, number, number] => {
  const w = new Array<number>(8).fill(0)
  // The white of the crown belongs to the head as far as the black of the nape
  const back = 1 - step(0.9, 1.5, phi),
    head = 1 - step(lerp(4.6, 6.2, back), lerp(6.4, 7.0, back), t),
    neck = (1 - head) * (1 - step(7, 8.8, t)),
    tail = step(12.8, 14.4, t),
    trunk = Math.max(0, 1 - head - neck - tail),
    top = 1 - step(0.9, 1.5, phi),
    under = step(2.05, 2.55, phi),
    side = Math.max(0, 1 - top - under),
    front = 1 - step(9.4, 11.4, t)
  w[REGION.head] = head
  w[REGION.neck] = neck
  w[REGION.back] = trunk * top
  w[REGION.breast] = trunk * (1 - top) * front
  w[REGION.flank] = trunk * side * (1 - front)
  w[REGION.belly] = trunk * under * (1 - front)
  w[REGION.rump] = tail
  let a = 0,
    b = 1
  for (let i = 0; i < 8; i++) if (w[i] > w[a]) a = i
  if (a === 1) b = 0
  for (let i = 0; i < 8; i++) if (i !== a && w[i] > w[b]) b = i
  return [a, b, w[b] / Math.max(1e-6, w[a] + w[b])]
}

/** Base colors for each plumage (linear). Called tens of thousands of times, so the last result is reused */
const palette = (() => {
  let key = '',
    last: Record<'white' | 'belly' | 'cream' | 'black' | 'mask' | 'scapular' | 'rump' | 'flank' | 'vent', Rgb>
  return ({ juvenile: j, pink, wear }: Plumage) => {
    const k = `${j},${pink},${wear}`
    if (k !== key) {
      key = k
      const none: Rgb = [92, 74, 66]
      last = {
        // Not pure white. In full sun that would lose the soft shading that makes the bird look round
        white: linear(mix([238, 237, 235], [231, 228, 221], wear * 0.6)),
        belly: linear(mix(mix([252, 251, 249], [238, 232, 224], wear * 0.6), [236, 229, 222], j)),
        cream: linear(mix(mix([238, 236, 233], [226, 220, 211], wear * 0.6), [226, 219, 212], j)),
        black: linear(mix([25, 23, 25], [62, 49, 43], Math.max(j * 0.75, wear * 0.3))),
        mask: linear([80, 62, 54]),
        scapular: linear(mix(mix([216, 184, 170], [178, 126, 111], pink), none, j)),
        rump: linear(mix(mix([224, 200, 192], [200, 148, 136], pink), [150, 132, 122], j)),
        flank: linear(mix(mix([246, 238, 233], [226, 190, 178], pink), [214, 203, 194], j)),
        vent: linear(mix(mix([234, 210, 202], [208, 156, 144], pink), [232, 224, 214], j)),
      }
    }
    return last
  }
})()

/** Decides how a point on the surface looks. p is in units with the center of mass at the origin, and wobble is a variation from -1 to 1 */
export function lookAt(t: number, theta: number, p: Vector3, plumage: Plumage, wobble: number, tone: number): Look {
  const x = p.x,
    y = p.y + COM[1],
    z = p.z + COM[0],
    phi = Math.abs(theta > Math.PI ? theta - 2 * Math.PI : theta),
    m = marks(t, phi, y, z, plumage.juvenile, wobble),
    out: Look = {
      color: new Vector3(),
      cells: SOFT,
      gap: 1.8,
      length: 11,
      width: 4.6,
      lift: 0.8,
      region: REGION_T(t, phi),
      tuck: 0,
      press: 0,
      hidden: 0,
      free: 1,
    },
    { white, belly, cream, black, mask, scapular, rump, flank, vent } = palette(plumage)
  // Each feather gets a single color, so the feather layout itself makes the borders soft or ragged
  let c: Rgb = white
  if (m.black > 0.5) c = black
  else if (m.mask > 0.5) c = mask
  else if (t > 6.6) {
    // Breast white, with the faintest cream. Pink builds up over the flanks and is strongest under the tail
    // Pink begins behind the neckband, never between it and the white of the head
    const back = (1 - step(1.0, 1.3, phi + wobble * 0.08)) * step(0.3, 0.7, t - along(NAPE, phi)),
      rear = step(9.5, 13.2, t),
      side = step(1.25, 1.7, phi) * (1 - step(1.95, 2.45, phi))
    c = mix(white, cream, step(7, 11, t))
    // The belly faces away from the light. A slightly purer white keeps it as bright as the breast
    c = mix(c, belly, step(7.5, 11, t) * step(1.7, 2.3, phi))
    c = mix(c, flank, clamp(side * (0.25 + 0.75 * rear) + 0.55 * step(11, 13.4, t) + wobble * 0.18 * rear))
    c = mix(c, vent, step(13, 14.4, t) * step(1.5, 2.0, phi) * (0.85 + 0.15 * wobble))
    // Beside the mantle stripe, under the scapulars, then the rump: pink with long white tips showing here and there
    if (t < 13) c = mix(c, scapular, back)
    else c = mix(c, mix(rump, white, step(0.1, 0.6, wobble) * 0.75), back * (1 - step(14.2, 14.8, t)))
    // The uppertail coverts are black again
    if (t > 14.1 && phi < 1.25 && t + wobble * 0.12 > 14.3) c = black
  }
  // How far the feather belongs to the lores, between the bill and the eye, or to the brow (0 to 1)
  let lore = 0
  if (t < 6.3) {
    // Head. Tiny at the bill and around the eyes, then quickly long and hair-like
    const near = Math.min(1, Math.max(0, t - 0.1) / 2.6),
      eye = step(3.6, 15, Math.hypot(z - EYE.z, y - EYE.y)),
      s = Math.min(near, 0.06 + 0.94 * eye),
      // The plumage thickens only gradually away from the bill and the eye, so the outline has no notch below the cheek
      brow = step(3.4, 17, Math.hypot(z - EYE.z, y - EYE.y)),
      cheek = y < EYE.y
    // Around the bill and the eyes the plumage looks as smooth as velvet, so single feathers must not stand out there
    out.cells = s < 0.45 ? FACE : cheek ? CHEEK : HAIR
    out.gap = lerp(0.5, 0.9, s)
    out.length = lerp(1.7, cheek ? 8.4 : 7.4, s)
    out.width = lerp(0.95, 2.5, s)
    // Under the chin the plumage thickens even more slowly, or it would stick out below the bill like a beard
    out.free = Math.min(step(0.2, lerp(3.6, 6.2, step(1.8, 2.5, phi)), t), brow)
    // Between the bill and the eye it never rises, or a bird that fluffs up would get feathers in its eyes
    lore = gauss(Math.hypot((z - EYE.z - 3) * 0.7, y - EYE.y - 0.5), 4.5)
    // The same goes for the brow. Seen from above, or when the bird bends down, feathers across the top of the eye would make it scowl
    lore = Math.max(lore, gauss(Math.hypot(z - EYE.z, (y - EYE.y - 4.5) * 0.8), 3.4))
    out.free *= 1 - lore
    // The upper corners of the head rise less than the middle, so that it stays round when it is fluffed up
    out.free *= 1 - 0.18 * gauss(phi - 0.85, 0.35) * step(3.5, 5, t)
    // The feathers of the lores and the brow are also the shortest of all, so that seen past the bill the far eye has a clean edge
    out.length *= 1 - 0.4 * lore
    out.width *= 1 - 0.25 * lore
    if (t > 5) {
      const k = step(5, 6.3, t)
      out.gap = lerp(out.gap, 1.2, k)
      out.length = lerp(out.length, 8.6, k)
      out.width = lerp(out.width, 3.2, k)
    }
  } else if (t > 13.1 && phi > 1.5) {
    out.cells = UNDERTAIL
    out.gap = 1.9
    out.length = lerp(13, 21, step(13.1, 15.2, t))
    out.width = 5.6
  } else if (t > 14 && phi < 1.3) {
    out.cells = MANTLE
    out.gap = 1.8
    out.length = lerp(13, 18, step(14, 15.6, t))
    out.width = 5.4
  } else {
    const k = step(6.3, 9.5, t)
    out.gap = lerp(1.2, 1.78, k)
    out.length = lerp(8.6, 13.5, k)
    out.width = lerp(3.2, 4.7, k)
    if (m.black > 0.5) out.cells = MANTLE
    if (phi > 1.2 && phi < 2.4 && t > 9.5) out.length += 2.6
    // At the base of the thigh the feathers hang long and cover the top of the lower leg
    const leg = 1 - step(5, 12, Math.hypot((Math.abs(x) - 9) * 0.8, y + 25, z + 3))
    out.length += 3.5 * leg
  }
  // The last pink feathers of the rump end before the black coverts do. Longer ones would lie on the tail as pink scraps
  if (t > 12.6 && phi < 1.5 && c !== black) out.length *= 1 - 0.5 * step(12.6, 13.8, t)
  // Those on the sides of the vent end below the tail. Longer ones would come out beside it
  if (phi > 1.2 && phi < 2.3) out.length *= 1 - 0.5 * step(12.8, 13.8, t)
  // Right under the root of the tail they are short, or they would stick out between the tail feathers
  if (phi > 1) out.length *= 1 - 0.7 * step(14.9, 15.3, t)
  // The neck stretches a lot. Give it enough feathers to overlap deeply when retracted and still hide the down layer when extended
  if (t > 4 && t < 10.4) {
    const k = step(4, 5.4, t) * (1 - step(9.2, 10.4, t))
    out.gap = lerp(out.gap, 0.95, k)
    out.length *= 1 + 0.3 * k
  }
  // Flank and breast feathers that cover the lower edge and the wrist of the closed wing. In this fluffy bird they hide the whole bend
  const dz = z - WRIST.z,
    dy = y - WRIST.y,
    a = WING_AXIS.z * dz + WING_AXIS.y * dy,
    b = WING_AXIS.y * dz - WING_AXIS.z * dy
  if (phi > 0.6 && t > 6.5) {
    const edge = gauss(b + 9.4, 1.9) * step(-6, 0, a) * (1 - step(8, 17, a)),
      wrist = gauss(a + 6.2, 2.4) * gauss(b - 2.5, 7)
    out.tuck = clamp(Math.max(edge * 0.42, wrist))
    // The feathers in front of the wrist end at the leading edge of the wing. Longer ones would poke in and out of the black coverts
    // with every breath, and flicker
    out.length *= 1 - 0.55 * wrist
    // Behind the coverts and under the wing. The flank feathers below its lower edge stay
    out.hidden = a > -3 && a < 40 && b > (a > 9 ? -8 : -8.6) && b < 13 ? 1 : a > 9 && a < 40 && b > -11.5 && b <= -8 ? 2 : 0
    out.press = step(-9, -6, b) * step(-4.2, -1.2, a) * (1 - step(54, 66, a)) * (1 - out.tuck)
  }
  // Short, fine feathers where white meets black. The edge of a neckband is clean, not a row of long points
  const border = phi < 1.35 ? gauss(t - along(NAPE, phi) + 0.25, 0.5) : 0
  out.length *= 1 - (0.42 + 0.3 * wobble) * border
  out.width *= 1 - 0.45 * border
  out.gap *= 1 - 0.25 * border
  // Tip lift is proportional to length and gets gradually shallower from head to tail.
  // A sudden change would push the bases of the rear feathers above the feathers in front
  out.lift = (1 - lore) * out.length * lerp(lerp(0.15, 0.11, step(2.5, 8, t)), 0.056, step(9, 15, t))
  // Flat around the eyes, so that they are clear from every side
  if (t < 6.3) out.lift *= lerp(0.06, 1, step(3, 8, Math.hypot(z - EYE.z, y - EYE.y)))
  // The short plumage of the face lies close, so that its outline is smooth
  out.lift *= lerp(0.45, 1, step(2.5, 6.5, t))
  // The throat lies smooth. Raised like the rest it would hang like a beard whenever the neck draws in
  out.lift *= 1 - 0.7 * step(1.7, 2.4, phi) * step(0.4, 2, t) * (1 - step(9.5, 11, t))
  const k = tone * (1 - 0.08 * plumage.wear)
  out.color.set(c[0] * k, c[1] * k, c[2] * k)
  return out
}

/** Colors of feathers outside the body surface, such as the lower leg and the underwing (linear) */
export const TONE = {
  shank: linear([232, 222, 214]),
  underwing: linear([240, 234, 230]),
  marginalUnder: linear([222, 208, 202]),
  marginal: linear([34, 30, 31]),
} as const
