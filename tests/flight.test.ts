import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { DIM, GRAVITY, STEP } from '../src/enaga/EnagaConfig.ts'
import { SOLE } from '../src/enaga/EnagaPerch.ts'
import { C } from '../src/enaga/EnagaPose.ts'
import type { EnagaEvent } from '../src/enaga/EnagaWorld.ts'
import { Stage } from '../src/viewer/Stage.ts'
import { bird as make, branch, run, world } from './bird.ts'

/** Only position and state are checked, so the bones are not solved */
const bird = (...a: Parameters<typeof make>) => Object.assign(make(...a), { visible: false })

describe('flight', () => {
  it('goes around the trunks, not through them', () => {
    const w = new Stage(),
      twig = (id: string) => w.twigs.find((x) => x.id === id)!
    // Straight paths between these cross a trunk
    for (const [from, to] of [
      ['maple3', 'willow1'],
      ['maple3', 'willow3'],
      ['willow1', 'maple3'],
      ['willow3', 'maple3'],
    ] as const) {
      // prettier-ignore
      const s = bird(7, false, w),
        start = twig(from)
      s.reset({ perch: start, position: start.a.clone().lerp(start.b, 0.5), along: 0.5 })
      s.flyTo(twig(to))
      let closest = 1
      run(s, 5, () => {
        for (const o of w.obstacles ?? [])
          if (o.tall && s.loco.mode === 'flight')
            closest = Math.min(closest, Math.hypot(s.loco.pos.x - o.center.x, s.loco.pos.z - o.center.z) - o.radius)
      })
      expect(closest, `${from} to ${to}: distance from the bark (m)`).toBeGreaterThan(0)
      expect(closest).toBeLessThan(1)
      expect(s.loco.perch?.id).toBe(to)
    }
  })
  it('lands when it is steered down, instead of flying into the ground', () => {
    const s = bird(4)
    s.play('ClimbFlight')
    run(s, 1)
    let low = 1
    s.move(new Vector3(0, 0, -1), 0.67, -1)
    run(s, 6, () => (low = Math.min(low, s.loco.pos.y)))
    expect(low).toBeGreaterThan(0)
    expect(s.loco.mode).not.toBe('flight')
  })
  it('can be steered away from the icicle while it hovers', () => {
    const s = bird(4)
    s.play('SipSap')
    run(s, 1.2)
    expect(s.flight.hover).not.toBeNull()
    s.move(new Vector3(0, 0, -1), 0.67, 1)
    run(s, 0.1)
    expect(s.flight.hover).toBeNull()
  })
  it('swoops up to a higher twig without hanging in the air on the way', () => {
    const w = world()
    w.perches = [branch('low', [-0.3, 0.3, 0], [0.3, 0.3, 0], 0.004), branch('high', [-0.3, 0.58, 0.4], [0.3, 0.58, 0.4], 0.004)]
    const s = Object.assign(make(5, false, w), { visible: false })
    s.reset({ perch: w.perches[0] })
    s.flyTo(w.perches[1])
    let air = 0
    run(s, 2.5, () => (air += s.loco.mode === 'flight' ? STEP : 0))
    expect(s.loco.perch?.id).toBe('high')
    expect(air).toBeLessThan(0.9)
  })
  it('flies to a perch, slows down before touching it, and never teleports', () => {
    const s = bird(3),
      events: EnagaEvent[] = []
    s.on((e) => events.push(e))
    s.flyTo(s.world.perches[0])
    const last = s.loco.pos.clone()
    let jump = 0,
      top = 0,
      acc = 0,
      spread = 0
    run(s, 2.2, () => {
      jump = Math.max(jump, s.loco.pos.distanceTo(last) - (s.loco.vel.length() + 0.4) * STEP)
      last.copy(s.loco.pos)
      top = Math.max(top, s.loco.vel.length())
      if (s.loco.mode === 'flight') acc = Math.max(acc, s.flight.force.length() / (DIM.mass * GRAVITY))
      if (s.flight.remaining < 0.05) spread = Math.max(spread, s.anim.pose[C.tailSpread])
    })
    const land = events.find((e) => e.type === 'land') as { speed: number } | undefined
    expect(s.loco.perch?.id).toBe('a')
    expect(land).toBeDefined()
    expect(land!.speed).toBeLessThan(0.65)
    expect(top).toBeGreaterThan(1)
    expect(jump).toBeLessThan(1e-4)
    expect(acc).toBeLessThan(5)
    // Before contact, the tail is spread
    expect(spread).toBeGreaterThan(0.6)
    // After the bird stops, its feet are on the perch
    for (const f of [s.loco.feet.L, s.loco.feet.R])
      expect(Math.hypot(f.position.y - 0.26, f.position.z - 0.6)).toBeCloseTo(0.0035 + SOLE, 4)
  })
  it('keeps its velocity continuous through liftoff', () => {
    const s = bird(4)
    s.flyTo(s.world.perches[0])
    let last = 0,
      step = 0
    run(s, 0.6, () => {
      const v = s.loco.vel.length()
      if (s.loco.mode === 'flight') step = Math.max(step, Math.abs(v - last))
      last = v
    })
    expect(step).toBeLessThan(0.45)
  })
  it('in bounding flight, height follows gravity while the wings are closed', () => {
    const s = bird(5)
    s.play('BoundFlight')
    const closed: number[] = []
    let bouts = 0,
      was = ''
    run(s, 5, () => {
      if (s.flight.phase === 'bound') {
        closed.push(s.loco.acc.y)
        if (was !== 'bound') bouts++
      }
      was = s.flight.phase
    })
    expect(bouts).toBeGreaterThanOrEqual(3)
    for (const a of closed) {
      expect(a).toBeLessThan(-7)
      expect(a).toBeGreaterThan(-11)
    }
  })
  it('keeps its speed when the input stops, then comes down on its own', () => {
    const s = bird(6)
    s.takeOff(new Vector3(0, 0, 1))
    run(s, 0.9)
    s.move(new Vector3(0, 0, 1), 0.35)
    run(s, 0.6)
    const v = s.loco.vel.length()
    s.move(new Vector3(0, 0, 0))
    run(s, 0.05)
    expect(s.loco.vel.length()).toBeGreaterThan(v * 0.9)
    run(s, 9)
    expect(s.loco.mode).toBe('stand')
  })
  it('picks another support if the perch disappears during the approach', () => {
    const w = world(),
      s = bird(7, false, w)
    s.flyTo(w.perches[0])
    run(s, 0.45)
    expect(s.loco.mode).toBe('flight')
    w.perches.splice(0, 1)
    run(s, 8)
    expect(s.loco.mode).toBe('stand')
    expect(s.loco.perch?.id).not.toBe('a')
  })
})
