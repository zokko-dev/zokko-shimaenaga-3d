/** A simple world and one bird, shared by the motion tests */
import { Vector3 } from 'three'
import { STEP } from '../src/enaga/EnagaConfig.ts'
import { Enaga } from '../src/enaga/Enaga.ts'
import { flatWorld, type Perch, type EnagaWorld } from '../src/enaga/EnagaWorld.ts'

export const branch = (id: string, a: [number, number, number], b: [number, number, number], radius: number): Perch => ({
  id, a: new Vector3(...a), b: new Vector3(...b), radius, offset: (_t, out) => out.set(0, 0, 0),
}) // prettier-ignore
export function world(): EnagaWorld {
  const w = flatWorld()
  w.perches = [branch('a', [-0.25, 0.26, 0.6], [0.25, 0.26, 0.6], 0.0035), branch('b', [0.2, 0.2, -0.7], [0.5, 0.2, -0.8], 0.006)]
  w.prey = [0.104, 0.17, -0.14].map((z, id) => ({ id, position: new Vector3(id * 0.02, 0.0006, z), state: 'ground' as const }))
  w.zones = [{ kind: 'water', center: new Vector3(-0.4, 0, 0.2), radius: 0.075 }] // prettier-ignore
  w.drips = [new Vector3(0.1, 0.5, 0.35)]
  return w
}
export const bird = (seed = 1, autonomous = false, w = world()) => new Enaga({ world: w, quality: 'low', seed, autonomous })
export const run = (s: Enaga, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    s.update(STEP)
    each?.()
  }
}
