import { Vector3 } from 'three'
import type { Call } from './EnagaVoice.ts'

/**
 * What the enaga needs to know about its surroundings. The ground, perches, food and obstacles are supplied from outside.
 * Lengths are in m, times in seconds.
 */
export interface Perch {
  id: string
  /** Both ends of the centerline when the perch is not swaying */
  a: Vector3
  b: Vector3
  radius: number
  /** Name of the tree it grows on. A flock works through one tree, then moves to the next together */
  tree?: string
  /** Offset of the centerline due to sway. If it can also be evaluated at future times, it can be used to predict landings */
  offset(time: number, out: Vector3): Vector3
}
/** A morsel: a tiny insect, a spider or an egg on the bark or on the snow */
export interface Prey {
  id: number
  position: Vector3
  /** The perch it sits on, and where along it (0 to 1). Without one it lies on the ground */
  perch?: Perch
  along?: number
  /** A caterpillar, large enough to hold in one foot. The others are specks that go straight down */
  larva?: boolean
  state: 'ground' | 'bill' | 'eaten'
}
export interface Zone {
  kind: 'water'
  center: Vector3
  radius: number
}
export interface Obstacle {
  center: Vector3
  radius: number
  /** Part of a trunk. The way past it is around, not over */
  tall?: boolean
}
export interface EnagaWorld {
  height(x: number, z: number): number
  normal(x: number, z: number, out: Vector3): Vector3
  perches: Perch[]
  prey: Prey[]
  zones: Zone[]
  obstacles: Obstacle[]
  /** Tips of icicles of tree sap. Late in winter long-tailed tits hover at them and drink the drops */
  drips?: Vector3[]
}
/** A world with nothing but flat ground */
export const flatWorld = (): EnagaWorld => ({
  height: () => 0,
  normal: (_x, _z, out) => out.set(0, 1, 0),
  perches: [],
  prey: [],
  zones: [],
  obstacles: [],
})

/** Events reported to the outside. Sounds, particles and logs are made from these */
export type EnagaEvent =
  | { type: 'call'; time: number; call: Call }
  | { type: 'takeoff' | 'touchdown' | 'hop' | 'land'; time: number; speed: number }
  | { type: 'sip'; time: number; position: Vector3 }
  | { type: 'pick' | 'swallow'; time: number; prey: Prey; position: Vector3 }
  | { type: 'splash' | 'shake'; time: number; position: Vector3; strength: number }
  | { type: 'action'; time: number; name: string }
