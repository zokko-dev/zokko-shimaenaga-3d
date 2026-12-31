import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { SOLE } from '../src/enaga/EnagaPerch.ts'
import { C } from '../src/enaga/EnagaPose.ts'
import { Stage } from '../src/viewer/Stage.ts'
import { Enaga } from '../src/enaga/Enaga.ts'
import { bird, run, world } from './bird.ts'

const perched = (seed: number) => {
  const w = world(),
    s = bird(seed, false, w)
  s.reset({ perch: w.perches[0], position: new Vector3(0, 0.26, 0.6) })
  return s
}

describe('life on the twigs', () => {
  it('lets go for the ground and lives on there, the right way up', () => {
    const s = perched(2)
    s.play('Hang')
    run(s, 2)
    s.flyTo(new Vector3(0, 0, 0))
    run(s, 5)
    expect(s.loco.perch).toBeNull()
    expect(s.loco.wrap).toBe(0)
    expect(s.busy).toBe(false)
  })
  it('does nothing on the bark when no twig can be reached', () => {
    const w = world()
    w.perches = []
    const s = bird(2, false, w)
    s.play('Glean')
    expect(() => run(s, 5)).not.toThrow()
  })
  it('eats the insect it was asked to, not one beside it', () => {
    const w = world(),
      perch = w.perches[0]
    w.prey = [0.5, 0.53].map((along, id) => ({
      id, perch, along, state: 'ground' as const,
      position: new Vector3().lerpVectors(perch.a, perch.b, along).add(new Vector3(0, perch.radius + 0.0004, 0)),
    })) // prettier-ignore
    for (const chosen of [0, 1]) {
      for (const p of w.prey) p.state = 'ground'
      const s = bird(3, false, w)
      s.reset({ perch, position: new Vector3(-0.1, 0.26, 0.6), along: 0.3 })
      s.peck(w.prey[chosen])
      run(s, 5)
      expect(w.prey.map((p) => p.state === 'eaten')).toEqual([chosen === 0, chosen === 1])
    }
  })
  it('hangs below the twig with the belly toward it, holding on all the time, and comes back up', () => {
    for (const seed of [1, 2, 3]) {
      const s = perched(seed),
        axis = new Vector3(0, 0.26, 0.6),
        up = new Vector3()
      let lowest = 1,
        below = 0,
        slip = 0
      s.play('Hang')
      run(s, 9, () => {
        lowest = Math.min(lowest, s.loco.pos.y)
        if (s.loco.wrap > 2) {
          below++
          // The back points at the ground
          up.set(0, 1, 0).applyQuaternion(s.loco.bodyQ)
          expect(up.y).toBeLessThan(0.2)
        }
        // One foot may let go to hold food. The other never does
        const held = [s.loco.feet.L, s.loco.feet.R].filter((f) => f.planted && f.contact > 0.9)
        expect(held.length).toBeGreaterThan(0)
        for (const f of held) slip = Math.max(slip, Math.abs(Math.hypot(f.position.y - axis.y, f.position.z - axis.z) - 0.0035 - SOLE))
      })
      expect(lowest).toBeLessThan(0.26 - 0.02)
      expect(below / 120, 'seconds upside down').toBeGreaterThan(2.5)
      expect(slip, 'distance of the feet from the bark (m)').toBeLessThan(1e-4)
      expect(s.loco.wrap).toBe(0)
      expect(s.loco.pos.y).toBeGreaterThan(0.26 + 0.02)
      expect(s.busy).toBe(false)
    }
  })
  it('swings back up before doing anything else when it is interrupted upside down', () => {
    const s = perched(4)
    s.play('Hang')
    run(s, 2)
    expect(s.loco.wrap).toBeGreaterThan(2)
    s.play('ShortFlight')
    run(s, 0.05)
    expect(s.loco.mode).toBe('stand')
    run(s, 3)
    expect(s.loco.perch?.id).toBe('b')
    expect(s.anim.pose[C.wrap]).toBe(0)
  })
  it('touches the bark with its bill while searching, on top of the twig and below it', () => {
    for (const name of ['Glean', 'Hang'] as const) {
      const s = perched(6),
        tip = new Vector3()
      let near = 1,
        pecks = 0,
        was = false
      s.play(name)
      run(s, name === 'Hang' ? 7 : 1.6, () => {
        if (s.anim.get('reach') < 0.95) return
        tip.copy(s.posture.head.billTip)
        const gap = Math.abs(Math.hypot(tip.y - 0.26, tip.z - 0.6) - 0.0035)
        near = Math.min(near, gap)
        // A peck touches the bark and comes away from it again
        if (!was && gap < 0.0008) {
          pecks++
          was = true
        } else if (gap > 0.003) was = false
      })
      expect(near, `${name}: closest the bill comes to the bark (m)`).toBeLessThan(0.0006)
      expect(pecks, name).toBeGreaterThan(1)
    }
  })
  it('picks an insect off the twig and eats it', () => {
    const s = perched(7),
      p = { id: 99, position: new Vector3(0.018, 0.2636, 0.6), perch: s.world.perches[0], along: 0.536, state: 'ground' as const }
    s.world.prey.push(p)
    s.play('Glean')
    run(s, 2)
    expect(p.state).toBe('eaten')
  })
  it('holds food in one foot, brings it to the bill, and puts the foot back', () => {
    const s = perched(5),
      n = s.world.prey.length
    let near = 1,
      raised = 0
    s.play('Nibble')
    run(s, 4, () => {
      if (!s.grasp || !s.held) return
      raised++
      if (s.anim.get('reach') > 0.95) near = Math.min(near, s.posture.head.billTip.distanceTo(s.held.position))
    })
    expect(raised / 120, 'seconds holding food').toBeGreaterThan(1)
    expect(near, 'bill to food (m)').toBeLessThan(0.006)
    expect(s.held).toBeNull()
    expect(s.world.prey.length).toBe(n)
    for (const f of [s.loco.feet.L, s.loco.feet.R]) expect(f.planted).toBe(true)
  })
  it('sidles along the twig without turning or leaving it', () => {
    const s = perched(8),
      x = s.loco.pos.x,
      yaw = s.loco.yaw
    s.play('Sidle')
    run(s, 2)
    expect(Math.abs(s.loco.pos.x - x)).toBeGreaterThan(0.012)
    expect(s.loco.yaw).toBeCloseTo(yaw, 2)
    expect(s.loco.perch?.id).toBe('a')
  })
  it('hovers with its bill at the tip of the icicle, drinks, and lands on a twig again', () => {
    const w = new Stage(),
      s = new Enaga({ world: w, quality: 'low', seed: 3 })
    s.reset({ perch: w.twigs[4], position: w.twigs[4].a.clone().lerp(w.twigs[4].b, 0.6), along: 0.6 })
    let sips = 0,
      still = 0,
      worst = 0
    s.on((e) => {
      if (e.type !== 'sip') return
      sips++
      worst = Math.max(worst, s.posture.head.billTip.distanceTo(w.drips[0]))
    })
    s.play('SipSap')
    run(s, 9, () => {
      if (s.flight.hover?.near && s.loco.vel.length() < 0.12) still++
    })
    expect(sips).toBeGreaterThan(3)
    expect(still / 120, 'seconds hovering').toBeGreaterThan(1)
    expect(worst, 'bill to drop (m)').toBeLessThan(0.002)
    expect(s.loco.mode).toBe('stand')
    expect(s.loco.perch).not.toBeNull()
  })
})
