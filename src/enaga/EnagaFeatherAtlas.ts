import {
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'
import { FLIGHT, type Plumage } from './EnagaConfig.ts'
import { lerp } from './math.ts'

type Rgb = readonly [number, number, number]
/** How one feather is drawn. Lengths are in units, colors in sRGB 0-255 */
interface CellStyle {
  size: [number, number]
  /** Shaft position at the base and at the tip. 0 = edge of the outer vane, 1 = edge of the inner vane */
  shaft: [number, number]
  /** Where the vane starts, where it reaches full width, where the tip starts to taper (0-1), and how round the tip is */
  shape: [number, number, number, number]
  /** How much the outer vane narrows (the emargination near the tip of the primaries) */
  notch?: number
  /** Edge fraying, extent of separated barbs, and extent of down at the base */
  fray: number
  loose: number
  down: number
  barb: number
  /** How far the barbs lean. Higher values lay them along the shaft and make them look like hair */
  lean?: number
  main: Rgb
  outer?: Rgb
  edge?: Rgb
  tip?: Rgb
  base?: Rgb
  shaftColor?: Rgb
  /** Edge width on the outer vane, and tip width */
  widths?: [number, number]
  /** Edge width on the inner vane, relative to the outer one */
  inner?: number
  /** Colorless cell that is tinted per feather, as for body feathers */
  neutral?: boolean
  /** Where the outer vane turns white (0 = all of it), how far a white wedge runs up the inner vane from the tip, and the white margin inside */
  white?: { outer?: number; wedge?: number; inner?: number }
  /** Half the width of a dark streak along the shaft of an otherwise white feather */
  streak?: number
  /** How far the inner vane fades to a pale, translucent grey away from the shaft (0-1) */
  pale?: number
}

const LONG = 16
/** Cells for long feathers. Each is 1/16 of the atlas wide and 1/2 high */
export const LONG_CELLS = [
  'P9', 'P678', 'P15', 'S13', 'S4', 'S56', 'S78', 'S9', 'R1', 'R23', 'R4', 'R5', 'R6', 'GCO', 'GCI', 'PC',
] as const // prettier-ignore
/** Cells for short feathers. Each is 1/16 wide and 1/8 high */
export const SHORT_CELLS = [
  'MC0', 'MC1', 'LC0', 'LC1', 'SC0', 'SC1', 'SC2', 'SC3', 'MA0', 'MA1', 'MA2', 'MA3', 'P10', 'AL', 'UT0', 'UT1',
  'BO0', 'BO1', 'BO2', 'BO3', 'BO4', 'BO5', 'BO6', 'BO7', 'HA0', 'HA1', 'HA2', 'HA3', 'HA4', 'HA5', 'HA6', 'HA7',
  'UW0', 'UW1', 'CH0', 'CH1', 'CH2', 'CH3', 'BR0', 'BR1', 'DN0', 'DN1', 'TH0', 'TH1', 'FA0', 'FA1',
] as const // prettier-ignore
export type CellName = (typeof LONG_CELLS)[number] | (typeof SHORT_CELLS)[number]

/** Empty margin around each feather, as a share of its cell. Without it the black of the next cell would bleed into white feathers seen from afar */
const GUTTER = 0.035
/** Lower left corner and size of the feather within its cell (0-1) */
export function featherRect(name: CellName): [number, number, number, number] {
  const [x, y, w, h] = cellRect(name)
  return [x + w * GUTTER, y + h * GUTTER, w * (1 - 2 * GUTTER), h * (1 - 2 * GUTTER)]
}
function cellRect(name: CellName): [number, number, number, number] {
  const l = (LONG_CELLS as readonly string[]).indexOf(name)
  if (l >= 0) return [l / LONG, 0, 1 / LONG, 0.5]
  const s = (SHORT_CELLS as readonly string[]).indexOf(name)
  return [(s % LONG) / LONG, 0.5 + Math.floor(s / LONG) / 8, 1 / LONG, 1 / 8]
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

function styles(p: Plumage): Record<CellName, CellStyle> {
  // Fresh feathers have clean, wide white edges. Wear narrows the edges and turns the black brown. Fledglings are brown-black
  const w = lerp(1.15, 0.5, p.wear),
    brown = clamp01(p.wear * 0.3 + p.juvenile * 0.55),
    dark = (c: Rgb) => mixRgb(c, [84, 68, 60], brown),
    fray = 0.05 + p.wear * 0.09
  const ink = dark([27, 25, 28]),
    quill = dark([58, 52, 51]),
    white = mixRgb([250, 248, 246], [226, 216, 202], p.wear * 0.5),
    grey = mixRgb([196, 192, 190], [170, 156, 144], p.wear * 0.5),
    none: Rgb = [96, 78, 69],
    pink = mixRgb(mixRgb([216, 184, 170], [178, 126, 111], p.pink), none, p.juvenile),
    blush = mixRgb(mixRgb([236, 214, 206], [212, 172, 160], p.pink), none, p.juvenile),
    shaftDark: Rgb = [24, 20, 20]
  const flight = (o: Partial<CellStyle>): CellStyle => ({
    size: [11, 78],
    shaft: [0.34, 0.4],
    shape: [0.08, 0.2, 0.8, 2.1],
    fray,
    loose: 0.06,
    down: 0.13,
    barb: 0.4,
    main: quill,
    outer: mixRgb(quill, ink, 0.35),
    edge: grey,
    widths: [0.3 * w, 0.2 * w],
    shaftColor: shaftDark,
    base: [150, 146, 144],
    white: { inner: 1.7 },
    pale: 0.92,
    ...o,
  })
  // On the closed wing each feather shows little more than the edge of its outer vane, so the width of the white decides the pattern:
  // thin white lines on the dark secondaries, then white stripes with thin dark lines between them on the tertials
  const wide = lerp(0.6, 1, p.white) * lerp(1, 0.75, p.wear)
  const tertial = (o: Partial<CellStyle>) =>
    flight({
      size: [11.4, 50],
      shaft: [0.22, 0.24],
      shape: [0.08, 0.3, 0.6, 1.7],
      main: ink,
      outer: ink,
      edge: white,
      streak: 0.55 / wide,
      white: {},
      pale: 0,
      ...o,
    })
  // The larger coverts shade into the brown-black of the flight feathers they lie on
  const large = mixRgb(ink, quill, 0.55)
  const covert = (o: Partial<CellStyle>): CellStyle => ({
    size: [9.2, 23],
    shaft: [0.45, 0.5],
    shape: [0.08, 0.4, 0.7, 2.1],
    fray: fray + 0.2,
    loose: 0.3,
    down: 0.3,
    barb: 0.34,
    main: ink,
    outer: ink,
    edge: mixRgb(ink, grey, 0.2),
    widths: [0.4 * w, 0.4 * w],
    shaftColor: shaftDark,
    base: [96, 92, 92],
    ...o,
  })
  const back = (o: Partial<CellStyle>): CellStyle => ({
    size: [8, 18],
    shaft: [0.5, 0.5],
    shape: [0.04, 0.38, 0.42, 1.3],
    // Closed like a soft pad. Only the tips are loose, or the background would show through on the shoulders
    fray: 0.75,
    loose: 0.6,
    down: 0.3,
    barb: 0.85,
    lean: 3.4,
    main: pink,
    edge: blush,
    widths: [0.8, 0.7],
    base: [120, 112, 110],
    ...o,
  })
  const plain = (o: Partial<CellStyle>): CellStyle => ({
    size: [6, 14],
    shaft: [0.5, 0.5],
    shape: [0.02, 0.4, 0.42, 1.6],
    fray: 0.8,
    loose: 0.8,
    lean: 3.6,
    down: 0.45,
    barb: 0.85,
    main: [230, 230, 230],
    edge: [248, 248, 248],
    base: [230, 230, 231],
    widths: [0.8, 0.8],
    neutral: true,
    ...o,
  })
  const hair = (o: Partial<CellStyle> = {}) =>
    plain({
      size: [2.8, 7.4],
      barb: 1.7,
      lean: 6,
      loose: 0.9,
      fray: 0.8,
      shape: [0.0, 0.26, 0.3, 1.3],
      main: [226, 226, 226],
      base: [228, 228, 229],
      ...o,
    })
  const R = FLIGHT.R,
    rectrix = (i: number, o: Partial<CellStyle>) =>
      flight({
        size: [10, R[i]],
        shape: [0.05, 0.16, 0.9, 2.3],
        main: ink,
        outer: ink,
        edge: mixRgb(ink, grey, 0.12),
        widths: [0.3, 0.2],
        white: {},
        pale: 0,
        ...o,
      })
  const cells = {
    P9: flight({ size: [8.6, FLIGHT.P[8]], shaft: [0.22, 0.2], shape: [0.08, 0.18, 0.62, 1.7], notch: 0.22, white: {} }),
    P678: flight({ size: [9.4, FLIGHT.P[6]], shaft: [0.2, 0.2], shape: [0.08, 0.18, 0.68, 1.75], notch: 0.36, white: { inner: 0.9 } }),
    P15: flight({ size: [10.2, FLIGHT.P[2]], shaft: [0.24, 0.25], shape: [0.08, 0.2, 0.76, 1.95], notch: 0.08, widths: [0.24 * w, 0.2], white: { inner: 1.4 } }),
    P10: flight({ size: [3.6, FLIGHT.P[9]], shaft: [0.35, 0.4], shape: [0.1, 0.4, 0.5, 1.6], white: {} }),
    S13: flight({ size: [11.6, FLIGHT.S[1]], shape: [0.08, 0.24, 0.86, 2.6], main: mixRgb(quill, ink, 0.5), outer: mixRgb(quill, ink, 0.25), edge: white, widths: [0.36 * w, 0.4], white: { inner: 2.4 } }),
    S4: flight({ size: [11.8, FLIGHT.S[4]], shape: [0.08, 0.26, 0.85, 2.6], main: mixRgb(quill, ink, 0.6), outer: mixRgb(quill, ink, 0.25), edge: white, widths: [0.75 * w, 0.8], inner: 1.3 }),
    S56: tertial({ size: [11.8, FLIGHT.S[4]], shaft: [0.25, 0.27], shape: [0.08, 0.26, 0.85, 2.6], streak: 0.8 / wide }),
    S78: tertial({ size: [11.4, FLIGHT.S[6]] }),
    S9: tertial({ size: [9.6, FLIGHT.S[8]] }),
    // The three inner pairs are black. From R4 outward the outer vane is white, and a wedge of white runs up from the tip
    R1: rectrix(0, { shaft: [0.47, 0.49] }),
    R23: rectrix(1, { shaft: [0.4, 0.42] }),
    R4: rectrix(3, { shaft: [0.32, 0.34], white: { outer: 0.62, wedge: 9 } }),
    R5: rectrix(4, { shaft: [0.3, 0.32], white: { outer: 0.16, wedge: 26 } }),
    R6: rectrix(5, { shaft: [0.3, 0.34], white: { outer: 0, wedge: 32 } }),
    GCO: covert({ size: [9.2, 23], main: large, outer: mixRgb(ink, large, 0.6) }),
    GCI: covert({ size: [9.8, 22], main: large, outer: mixRgb(ink, large, 0.6), edge: mixRgb(grey, white, 0.4), tip: mixRgb(grey, white, 0.4), widths: [0.9 * w, 0.8 * w] }),
    PC: covert({ size: [5.8, 18], main: large, outer: mixRgb(ink, large, 0.6), shape: [0.08, 0.35, 0.72, 1.9] }),
    AL: covert({ size: [5, 15], shape: [0.08, 0.3, 0.68, 1.8] }),
  } as Record<CellName, CellStyle> // prettier-ignore
  const many = (name: string, n: number, make: (i: number) => CellStyle) => {
    for (let i = 0; i < n; i++) cells[`${name}${i}` as CellName] = make(i)
  }
  many('MC', 2, () => covert({ size: [8, 13], fray: fray + 0.1, loose: 0.3, shape: [0.05, 0.42, 0.7, 2.2] }))
  many('LC', 2, () => covert({ size: [6, 11], fray: 0.3, loose: 0.6, lean: 2.2, shape: [0.04, 0.42, 0.55, 1.7] }))
  // Scapulars, from the lowest row upward: white with a pink base, pink with a white tip, and two rows of plain pink
  many('SC', 4, (i) =>
    [
      () => back({ main: mixRgb(pink, white, 0.25), edge: white, tip: white, widths: [1.6, lerp(6, 11, p.white)] }),
      () => back({ edge: mixRgb(blush, white, 0.5), tip: white, widths: [1.1, lerp(1.6, 4.4, p.white)] }),
      () => back({}),
      () => back({ edge: pink }),
    ][i](),
  )
  many('MA', 4, (i) =>
    plain({
      size: [6.4, 14],
      loose: 0.8,
      lean: 2.8,
      barb: 0.7,
      fray: 0.45,
      main: [232, 232, 232],
      base: [255, 255, 255],
      down: 0.3,
      shape: [0.02, 0.42, 0.5 + 0.02 * i, 1.7],
    }),
  )
  many('UT', 2, (i) => plain({ size: [7, 18], barb: 0.8, loose: 0.9, lean: 2.8, shape: [0.02, 0.4, 0.44 + 0.05 * i, 1.6] }))
  many('BO', 8, (i) =>
    plain({
      size: [5.8 + (i % 3) * 0.5, 13 + (i % 4) * 0.7],
      // Strands of different lengths, but set close together. With gaps between them the tips would sparkle whenever the bird breathes
      loose: 0.6 + (i % 4) * 0.05,
      lean: 3.2 + (i % 3) * 0.6,
      shape: [0.02, 0.36 + (i % 3) * 0.05, 0.4 + (i % 2) * 0.06, 1.5 + (i % 3) * 0.2],
    }),
  )
  many('HA', 8, (i) => hair({ size: [2.6 + (i % 3) * 0.3, 7 + (i % 2) * 0.8] }))
  many('CH', 4, (i) => hair({ size: [2.7 + (i % 2) * 0.4, 8], barb: 1.9, lean: 6.6 }))
  many('FA', 2, () => hair({ size: [2, 3.6], barb: 0.9, down: 0.2, main: [232, 232, 232], base: [230, 230, 230] }))
  many('BR', 2, () => hair({ size: [1.2, 3.4], barb: 0.6, lean: 7, fray: 0.7 }))
  // Single long hairs that stand out from the plumage and blur its outline
  many('DN', 2, (i) =>
    plain({
      size: [2.6, 16],
      loose: 1,
      lean: 8 + i,
      fray: 0.95,
      down: 0.1,
      barb: 2,
      shape: [0, 0.3, 0.34, 1.3],
      main: [246, 246, 246],
      base: [232, 232, 232],
    }),
  )
  many('TH', 2, () => plain({ size: [2.6, 6.4], barb: 0.3, lean: 3.6, loose: 0.9 }))
  many('UW', 2, () => plain({ size: [6.6, 16], loose: 0.4, lean: 1.4, fray: 0.18, down: 0.3, shape: [0.04, 0.4, 0.6, 2] }))
  return cells
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

const FRAGMENT = /* glsl */ `
varying vec2 vP;
uniform float uLean, uMode, uSeed, uNotch, uFray, uLoose, uDown, uBarb, uInner, uPale, uStreak, uTexel;
uniform vec2 uSize, uShaft, uWidths;
uniform vec4 uShape;
uniform vec3 uWhite, cWhite; // outer vane white from here on, wedge from the tip, white inner margin
uniform vec3 cMain, cOuter, cEdge, cTip, cBase, cShaft, cPale;
uniform vec2 uHas; // tip color, neutral
float h1( float n ) { return fract( sin( n * 91.345 + uSeed * 17.17 ) * 47453.5453 ); }
float noise( float x ) { float i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f ); return mix( h1( i ), h1( i + 1. ), f ); }
struct Cell { float alpha, x, w, outer, yo, id, fr, vane, shaft; };
float envelope( float v, float outer ) {
  float a = smoothstep( uShape.x, uShape.y, v );
  float b = clamp( ( v - uShape.z ) / ( 1. - uShape.z ), 0., 1. );
  float t = pow( max( 1. - pow( b, uShape.w ), 0. ), 1. / uShape.w );
  float n = 1. - uNotch * outer * smoothstep( 0.52, 0.66, v );
  return pow( a, 0.75 ) * t * n;
}
Cell cellAt( vec2 p ) {
  Cell c;
  float shaft = mix( uShaft.x, uShaft.y, p.y );
  // Gentle bend in the shaft
  shaft += 0.012 * sin( p.y * 5. + uSeed );
  float dx = ( p.x - shaft ) * uSize.x;
  c.outer = step( dx, 0. );
  c.x = abs( dx );
  float full = ( c.outer > .5 ? shaft : 1. - shaft ) * uSize.x * 0.95;
  float y = p.y * uSize.y;
  // Barbs slant from the shaft toward the tip, and lean further toward the tip as they go outward
  float k = ( c.outer > .5 ? 1.3 : 1. ) * uLean;
  float lean = k * c.x + 0.045 * k * c.x * c.x;
  c.yo = y - lean;
  c.id = floor( c.yo / uBarb );
  c.fr = c.yo / uBarb - c.id;
  float r = h1( c.id + 200. * c.outer );
  float clump = noise( c.id * 0.16 + 60. * c.outer );
  c.w = full * envelope( p.y, c.outer );
  // Loose plumage ends in single hairs of very different lengths, so no feather has an outline of its own
  float reach = c.w * ( 1. - uFray * mix( 0.55 * r + 0.9 * clump * clump, 0.15 + 0.85 * r * r + 0.3 * clump, step( 0.7, uFray ) ) );
  float inside = 1. - smoothstep( reach - 0.05, reach + 0.03, c.x );
  // Toward the edge the barbs separate and show one by one
  float edge = clamp( c.x / max( c.w, 1e-3 ), 0., 1. );
  float open = uLoose * smoothstep( 1. - uLoose, 1., max( edge, smoothstep( 1. - uLoose * 0.6, 1.02, p.y ) ) );
  open = max( open, ( 1. - smoothstep( uDown * 0.5, uDown, p.y ) ) * 0.72 * step( 0.001, uDown ) );
  float half_ = mix( 0.62, 0.16, open );
  float strand = 1. - smoothstep( half_, half_ + 0.16, abs( c.fr - 0.5 ) );
  // Occasionally a bundle of barbs splits apart
  float g = c.yo / ( uBarb * 13. );
  float split = step( 0.80 + 0.2 * step( 1.6, uLean ), h1( floor( g ) + 500. + 77. * c.outer ) ) * ( 1. - uLoose );
  float cut = 1. - split * ( 1. - smoothstep( 0.0, 0.05 + 0.10 * edge, abs( fract( g ) - 0.5 ) ) ) * smoothstep( 0.45, 0.9, edge );
  c.vane = inside * strand * cut;
  float width = mix( uSize.x * 0.055, 0.05, pow( p.y, 0.7 ) ) * ( uHas.y > .5 ? 0.55 : 1. );
  c.shaft = 1. - smoothstep( width * 0.5 - uTexel * 0.5, width * 0.5 + uTexel * 0.6, c.x );
  c.shaft *= step( p.y, 0.985 );
  c.alpha = max( c.vane, c.shaft * ( uHas.y > .5 ? 0.7 : 1. ) );
  // The bases of coverts and scapulars are hidden under the feathers in front, so they are not drawn
  if ( uDown > 0.25 && uHas.y < .5 ) c.alpha *= smoothstep( 0.14, 0.30, p.y );
  return c;
}
float height( vec2 p ) {
  Cell c = cellAt( p );
  float b = 1. - pow( abs( c.fr - 0.5 ) * 2., 2. );
  float w = mix( uSize.x * 0.055, 0.05, pow( p.y, 0.7 ) );
  float s = sqrt( max( 0., 1. - pow( c.x / max( w * 0.55, 1e-3 ), 2. ) ) ) * w * 0.55;
  return b * uBarb * 0.15 / max( 1., uLean * 0.6 ) + s;
}
void main() {
  // The margin repeats the colors at the edge of the feather and stays transparent
  vec2 q = ( vP - 0.5 ) * ${(1 / (1 - 2 * GUTTER)).toFixed(4)} + 0.5, p = clamp( q, 0., 1. );
  Cell c = cellAt( p );
  c.alpha *= step( abs( q.x - 0.5 ), 0.5 ) * step( abs( q.y - 0.5 ), 0.5 );
  if ( uMode > 0.5 ) {
    vec2 e = vec2( 0.05 ) / uSize;
    float hx = height( p + vec2( e.x, 0. ) ) - height( p - vec2( e.x, 0. ) );
    float hy = height( p + vec2( 0., e.y ) ) - height( p - vec2( 0., e.y ) );
    vec3 n = normalize( vec3( -hx / 0.1, -hy / 0.1, 1. ) );
    // Light transmission. The shaft blocks light, and the inner vane is thin
    float t = ( 1. - c.shaft ) * mix( 1., 0.72, c.outer );
    float ao = mix( 0.72, 1., 1. - pow( abs( c.fr - 0.5 ) * 2., 2. ) );
    gl_FragColor = vec4( n.xy * .5 + .5, t, ao );
    return;
  }
  float r = h1( c.id + 200. * c.outer );
  float jitter = ( r - 0.5 ) * 0.5 + ( noise( c.id * 0.21 + 9. ) - 0.5 ) * 0.7;
  float v = p.y;
  vec3 col = mix( cMain, cOuter, c.outer );
  // Of a flight feather only the shaft and the narrow outer vane are dark. The inner vane is a translucent grey.
  // The tips, all that shows of the primaries on the closed wing, are dark again
  if ( c.outer < .5 ) {
    float away = smoothstep( 0.05, 0.34, c.x / max( c.w, 1e-3 ) + jitter * 0.04 );
    col = mix( col, cPale, uPale * away * ( 1. - 0.72 * smoothstep( 0.6, 0.86, v ) ) );
  }
  float toEdge = c.w - c.x;
  float side = c.outer > .5 ? 1. : uInner;
  // A crisp border, however wide the edge is
  float ew = uWidths.x * side, soft = min( ew * 0.35, 0.45 ), ragged = min( uWidths.x * 0.5, 0.7 );
  float edge = 1. - smoothstep( ew - soft, ew + soft, toEdge + jitter * ragged );
  if ( uStreak > 0. ) {
    // White from edge to edge, but for a dark streak along the shaft that narrows toward the tip
    float half_ = uStreak * mix( 1., 0.35, smoothstep( 0.5, 0.95, v ) );
    edge = smoothstep( half_ * 0.75, half_ * 1.25, c.x + jitter * 0.08 );
  }
  col = mix( col, cEdge, edge * smoothstep( uShape.x, uShape.x + 0.15, v ) );
  // White margin inside the inner vane, sharply set off, fading out toward the tip
  if ( uWhite.z > 0. && c.outer < .5 )
    col = mix( col, cWhite, ( 1. - smoothstep( uWhite.z * 0.8, uWhite.z * 1.1, toEdge + jitter * 0.4 ) ) * ( 1. - smoothstep( 0.62, 0.8, v ) ) * 0.9 );
  if ( uWhite.x < 1. && c.outer > .5 ) col = mix( col, cWhite, smoothstep( uWhite.x - 0.02, uWhite.x + 0.05, v + jitter * 0.02 + 0.05 * c.x / max( c.w, 1e-3 ) ) );
  if ( uWhite.y > 0. ) {
    // The wedge is longest along the shaft and shortest at the inner edge
    float d = ( 1. - v ) * uSize.y, reachW = uWhite.y * ( c.outer > .5 ? 1. : 1. - 0.78 * c.x / max( c.w, 1e-3 ) );
    col = mix( col, cWhite, 1. - smoothstep( reachW - 0.8, reachW + 0.8, d + jitter * 1.4 ) );
  }
  if ( uHas.x > .5 ) {
    // In loose feathers the two colors interlock strand by strand
    float d = ( 1. - v ) * uSize.y - 0.22 * c.x + jitter * ( uFray > 0.7 ? 5. : 0.8 );
    // The dark color cuts slightly into the white tip along the shaft
    float t = 1. - smoothstep( uWidths.y * 0.8, uWidths.y * 1.15, d + 0.55 * ( 1. - smoothstep( 0.05, 0.45, c.x ) ) );
    col = mix( col, cTip, t );
  }
  float down = 1. - smoothstep( uDown * 0.55, uDown * 1.1, v );
  col = mix( col, cBase, down * ( uHas.y > .5 ? 0.6 : 0.8 ) );
  float barb = 1. - pow( abs( c.fr - 0.5 ) * 2., 2. );
  col *= uHas.y > .5 ? mix( 0.97, 1.015, barb ) * ( 0.98 + 0.035 * r ) : mix( 0.80, 1.07, barb ) * ( 0.92 + 0.16 * r );
  // Where the vane is white, so is the shaft, except near its base
  float pale = smoothstep( 0.45, 0.75, dot( col, vec3( 0.333 ) ) );
  col = mix( col, uHas.y > .5 ? col * 0.93 : mix( cShaft, col * 0.9, pale * smoothstep( 0.3, 0.6, v ) ), c.shaft );
  gl_FragColor = vec4( clamp( col, 0., 1. ), c.alpha );
}
`

const v3 = (c: Rgb | undefined) => (c ? new Vector3(c[0] / 255, c[1] / 255, c[2] / 255) : new Vector3())

/** What draws the cells: one square and its shader */
function makeBrush() {
  const uniforms = {
      uMode: { value: 0 },
      uSeed: { value: 0 },
      uTexel: { value: 0 },
      uNotch: { value: 0 },
      uFray: { value: 0 },
      uLoose: { value: 0 },
      uDown: { value: 0 },
      uBarb: { value: 0 },
      uInner: { value: 0 },
      uPale: { value: 0 },
      uStreak: { value: 0 },
      cPale: { value: new Vector3() },
      uLean: { value: 1.15 },
      uWhite: { value: new Vector3() },
      cWhite: { value: new Vector3() },
      uSize: { value: new Vector2() },
      uShaft: { value: new Vector2() },
      uShape: { value: new Vector4() },
      uWidths: { value: new Vector2() },
      uHas: { value: new Vector2() },
      cMain: { value: new Vector3() },
      cOuter: { value: new Vector3() },
      cEdge: { value: new Vector3() },
      cTip: { value: new Vector3() },
      cBase: { value: new Vector3() },
      cShaft: { value: new Vector3() },
    },
    material = new ShaderMaterial({
      uniforms,
      vertexShader: 'varying vec2 vP; void main() { vP = uv; gl_Position = vec4( position.xy, 0., 1. ); }',
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
    }),
    quad = new Mesh(new PlaneGeometry(2, 2), material),
    scene = new Scene()
  quad.frustumCulled = false
  scene.add(quad)
  return { scene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), uniforms }
}
/** One brush for each renderer, kept for as long as the renderer. The shader need not be compiled again for every change of plumage */
const brushes = new WeakMap<WebGLRenderer, ReturnType<typeof makeBrush>>()

/** Atlas of feather color and surface detail. Redrawn when the plumage settings change. */
export class FeatherAtlas {
  /** RGB = color (left in sRGB), A = coverage */
  readonly color: WebGLRenderTarget
  /** RG = normal, B = light transmission, A = shade between barbs */
  readonly detail: WebGLRenderTarget
  readonly size: number
  /** Whether the atlas has been drawn. When birds share one, only the first bird draws it */
  baked = false

  constructor(size: number) {
    this.size = size
    const make = () => {
      const t = new WebGLRenderTarget(size, size, {
        format: RGBAFormat,
        type: UnsignedByteType,
        colorSpace: NoColorSpace,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
        magFilter: LinearFilter,
      })
      t.texture.anisotropy = 8
      return t
    }
    this.color = make()
    this.detail = make()
  }

  bake(renderer: WebGLRenderer, plumage: Plumage): void {
    this.baked = true
    let brush = brushes.get(renderer)
    if (!brush) brushes.set(renderer, (brush = makeBrush()))
    const { scene, camera, uniforms } = brush,
      all = styles(plumage)
    const target = renderer.getRenderTarget(),
      auto = renderer.autoClear
    renderer.autoClear = false
    for (const [mode, rt] of [this.color, this.detail].entries()) {
      uniforms.uMode.value = mode
      // Generate the mipmaps only once, when the last cell is drawn
      rt.texture.generateMipmaps = false
      const names = [...LONG_CELLS, ...SHORT_CELLS]
      names.forEach((name, i) => {
        const c = all[name],
          [x, y, w, h] = cellRect(name),
          s = this.size
        uniforms.uSeed.value = i * 1.37 + 0.5
        uniforms.uTexel.value = c.size[0] / (w * s)
        uniforms.uNotch.value = c.notch ?? 0
        uniforms.uFray.value = c.fray
        uniforms.uLoose.value = c.loose
        uniforms.uDown.value = c.down
        uniforms.uBarb.value = c.barb
        uniforms.uInner.value = c.inner ?? 0.55
        uniforms.uPale.value = c.pale ?? 0
        uniforms.uStreak.value = c.streak ?? 0
        uniforms.cPale.value.copy(v3(mixRgb([172, 170, 171], [150, 139, 132], plumage.wear * 0.5 + plumage.juvenile * 0.4)))
        uniforms.uLean.value = c.lean ?? 1.15
        uniforms.uWhite.value.set(c.white?.outer ?? 1, c.white?.wedge ?? 0, c.white?.inner ?? 0)
        uniforms.cWhite.value.copy(v3([247, 245, 243]))
        uniforms.uSize.value.set(...c.size)
        uniforms.uShaft.value.set(...c.shaft)
        uniforms.uShape.value.set(...c.shape)
        uniforms.uWidths.value.set(...(c.widths ?? [0, 0]))
        uniforms.uHas.value.set(c.tip ? 1 : 0, c.neutral ? 1 : 0)
        uniforms.cMain.value.copy(v3(c.main))
        uniforms.cOuter.value.copy(v3(c.outer ?? c.main))
        uniforms.cEdge.value.copy(v3(c.edge ?? c.main))
        uniforms.cTip.value.copy(v3(c.tip))
        uniforms.cBase.value.copy(v3(c.base ?? c.main))
        uniforms.cShaft.value.copy(v3(c.shaftColor ?? c.main))
        rt.viewport.set(x * s, y * s, w * s, h * s)
        rt.scissor.copy(rt.viewport)
        rt.scissorTest = true
        if (i === names.length - 1) rt.texture.generateMipmaps = true
        renderer.setRenderTarget(rt)
        renderer.render(scene, camera)
      })
    }
    renderer.setRenderTarget(target)
    renderer.autoClear = auto
  }

  dispose(): void {
    this.color.dispose()
    this.detail.dispose()
  }
}
