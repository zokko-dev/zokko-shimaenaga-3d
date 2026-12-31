/**
 * Real-world dimensions, feather layout, colors and quality settings for the Shima-enaga, the white-headed long-tailed tit of Hokkaido.
 *
 * The body is drawn in drawing units and scaled as a whole by SIZE: 1 unit = SIZE mm on the real bird.
 * Meshes and bones multiply units by MM. Poses, the standing height and other lengths tied to the body are in the same units / 1000.
 * Real lengths below are written in mm and converted with real(). The world itself (perches, food, distances flown) is in m.
 * Axes: +Y up, +Z forward, +X left.
 */
export const MM = 0.001
export const DEG = Math.PI / 180
/** Real mm per drawing unit. A bird a third of a tree sparrow's weight, on a skeleton of nearly the same proportions */
export const SIZE = 0.7
/** Durations of motions driven by gravity shrink with the square root of the size, and so do the speeds (dynamic similarity) */
export const TEMPO = Math.sqrt(SIZE)
/** Converts a real length in mm to drawing units */
export const real = (mm: number) => mm / SIZE

/**
 * Dimensions of the reference bird, in real mm and kg.
 * No table for japonicus alone turned up, so these sit inside the published ranges for Japanese birds:
 * total length 136 (125-145), wing 56-60, tail 72-84, tarsus 16-18.3, exposed culmen 7 (6-8), mass 7.5 g (5.6-9.4 g).
 * The bill of the model is at the short end of that: 6 mm along the ridge, about 4 mm of it clear of the feathers.
 * Sources: Akatsuka 2012 (Bird Research News 9-7), Yamashina 1934 as quoted in a table on the web, Bot et al. 2012 (Dutch Birding 34: 151-159).
 */
export const DIM = {
  total: 138,
  wingspan: 168,
  mass: 0.008,
  wing: 59,
  tail: 76,
  tarsus: 17.5,
} as const

/** Gravitational acceleration (m/s²) and the simulation step */
export const GRAVITY = 9.81
export const STEP = 1 / 120

/** Tilt of the body axis when standing (degrees). The model is built in this pose. */
export const BODY_TILT = 35

/** Bone lengths (units). All but the tarsus are starting values: the legs of a long-tailed tit are long for its body, the arms are not */
export const BONE = {
  femur: 17.5,
  tibia: 33,
  tarsus: real(DIM.tarsus),
  humerus: 17.5,
  ulna: 21.3,
  hand: 11,
  digit: 7,
  /** From the base of the neck to the head joint, fully extended */
  neck: 34,
  neckJoints: 6,
} as const

/** Toe segments (units). The last one is the claw. Listed from toe 1 to toe 4. Slender, with well-curved claws for hanging */
export const TOES: readonly { bones: readonly number[]; yaw: number; radius: number }[] = [
  { bones: [7.6, 6.8], yaw: 176, radius: 0.82 },
  { bones: [4.8, 4.2, 4.6], yaw: -19, radius: 0.68 },
  { bones: [5.4, 4.6, 4.2, 5.2], yaw: 1, radius: 0.72 },
  { bones: [3.6, 3.2, 3.0, 2.9, 4.5], yaw: 21, radius: 0.62 },
]

/**
 * Full lengths of the flight and tail feathers (real mm), including the hidden part at the base.
 * Measured on Featherbase #8955, an adult from Nara, Japan. P3 is missing there and sits between its neighbors.
 * The tail feathers are set to the shape most birds have, with the central pair a little shorter than the next: in five of the seven
 * specimens there that have both, R1 is 6 to 18 mm shorter than R2. The bird from Nara is one of the other two.
 * P counts from the wrist to the wingtip, S from the wrist to the body, and R from the center outward. S7 to S9 are the tertials.
 */
export const FLIGHT_MM = {
  P: [47.5, 49, 51.5, 53.5, 54.5, 54.5, 53, 49, 39.5, 16.5],
  S: [46, 46, 45.5, 44, 42, 39, 35, 27, 19.5],
  R: [73, 79, 77, 71, 62, 43],
} as const
/** The same in drawing units */
export const FLIGHT = { P: FLIGHT_MM.P.map(real), S: FLIGHT_MM.S.map(real), R: FLIGHT_MM.R.map(real) }

export type Quality = 'ultra' | 'high' | 'medium' | 'low'
export interface QualitySpec {
  /** Multiplier for the number of body feathers. 1 = all of them */
  body: number
  /** Segments along and across each body feather */
  bodySeg: [number, number]
  /** Segments along and across each flight or tail feather */
  flightSeg: [number, number]
  /** Whether the shafts are modeled as solid geometry */
  rachis: boolean
  atlas: number
  /** Segments around toes, eyes and other round parts */
  radial: number
  /** Number of steps between updates of the secondary feather motion */
  dynamicsEvery: number
}
export const QUALITY: Record<Quality, QualitySpec> = {
  ultra: { body: 1, bodySeg: [6, 2], flightSeg: [16, 6], rachis: true, atlas: 4096, radial: 16, dynamicsEvery: 1 },
  high: { body: 0.72, bodySeg: [4, 2], flightSeg: [10, 4], rachis: true, atlas: 2048, radial: 12, dynamicsEvery: 1 },
  medium: { body: 0.36, bodySeg: [3, 2], flightSeg: [6, 2], rachis: false, atlas: 1024, radial: 8, dynamicsEvery: 2 },
  low: { body: 0.13, bodySeg: [2, 1], flightSeg: [3, 1], rachis: false, atlas: 512, radial: 5, dynamicsEvery: 4 },
}

export type PlumageName = 'winter' | 'snowball' | 'fresh' | 'spring' | 'juvenile' | 'wet'
/** Age, season and so on are independent values. A preset is a named combination of them. */
export interface Plumage {
  /** 0 = adult, 1 = just fledged: a dark brown mask and nape, no pink, and red eyelids */
  juvenile: number
  /** Strength of the vinous pink on the scapulars, flanks and vent */
  pink: number
  /** Share of white in the tertials and outer scapulars. Varies a lot between birds */
  white: number
  /** Wear of the feather edges. 0 = just molted, 1 = worn */
  wear: number
  /** Yellow of the eyelid rim. Pale yellow to orange-yellow in adults */
  lid: number
  /** Body size factor */
  build: number
  /** Relative tail length. Below 1 in fledglings that are still growing */
  tail: number
  /** Baseline for how fluffed the feathers are at rest */
  fluff: number
  wet: number
}
const adult: Plumage = { juvenile: 0, pink: 0.55, white: 0.6, wear: 0.15, lid: 0.6, build: 1, tail: 1, fluff: 0.66, wet: 0 }
export const PLUMAGE: Record<PlumageName, Plumage> = {
  winter: adult,
  snowball: { ...adult, fluff: 1 },
  fresh: { ...adult, wear: 0, pink: 0.85, white: 0.75, fluff: 0.34 },
  spring: { ...adult, wear: 0.85, pink: 0.35, lid: 0.9, fluff: 0.16 },
  juvenile: { ...adult, juvenile: 1, pink: 0, white: 0.4, wear: 0.05, lid: 0.2, tail: 0.66, build: 0.96, fluff: 0.4 },
  wet: { ...adult, wet: 1, fluff: 0.3 },
}

/** Body regions whose feathers can be raised separately: neck, back, breast, flank, belly and so on. */
export const REGIONS = ['head', 'neck', 'back', 'breast', 'flank', 'belly', 'rump', 'thigh'] as const
export type Region = (typeof REGIONS)[number]
export const REGION: Record<Region, number> = { head: 0, neck: 1, back: 2, breast: 3, flank: 4, belly: 5, rump: 6, thigh: 7 }
