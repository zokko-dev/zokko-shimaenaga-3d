import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Enaga } from '../src/enaga/Enaga.ts'
import { opening } from '../src/enaga/EnagaActions.ts'
import { EnagaFlock } from '../src/enaga/EnagaFlock.ts'
import { Stage } from '../src/viewer/Stage.ts'

const flock = (n: number, seed = 3) => {
  const world = new Stage(),
    lead = new Enaga({ world, quality: 'low', seed, autonomous: true })
  lead.reset({ perch: world.twigs[0], position: world.twigs[0].a.clone().lerp(world.twigs[0].b, 0.55), along: 0.55 })
  const f = new EnagaFlock(world, lead, { quality: 'low', seed })
  f.resize(n)
  // Only positions and states are checked, so the bones are not solved
  for (const b of f.all) b.visible = false
  const go = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 60; i++) {
      lead.update(1 / 60)
      f.update(1 / 60)
      each?.()
    }
  }
  return { world, lead, f, go }
}

/** Distance between the closest two birds that sit on the same twig (m) */
const nearest = (f: EnagaFlock) => {
  const sitting = f.all.filter((b) => b.loco.mode === 'stand' && b.loco.perch && !b.flight.active)
  let d = 1
  for (const a of sitting)
    for (const b of sitting) if (a !== b && a.loco.perch === b.loco.perch) d = Math.min(d, a.loco.pos.distanceTo(b.loco.pos))
  return d
}

describe('flock', () => {
  it('starts out spread over the same tree, with room between the birds', () => {
    const { f } = flock(5)
    for (const b of f.birds) expect(b.loco.perch?.tree).toBe('birch')
    for (const a of f.all) for (const b of f.all) if (a !== b) expect(a.loco.pos.distanceTo(b.loco.pos)).toBeGreaterThan(0.04)
  })
  it('flees from a noise out of the row, without stretching first', () => {
    const { lead, f, go } = flock(5)
    f.huddle(true)
    go(12)
    f.startled(lead.loco.pos.clone(), 1)
    let up = new Set()
    go(1.5, () => f.birds.forEach((b) => b.loco.mode !== 'stand' && up.add(b)))
    expect(up.size).toBeGreaterThanOrEqual(4)
  })
  it('keeps moving on after a bird that was about to leave has been taken away', () => {
    const { f, go } = flock(5)
    f.moveTo('maple', true)
    go(0.5)
    f.resize(2)
    go(6)
    f.moveTo('willow', true)
    go(9)
    for (const b of f.all) expect(b.loco.perch?.tree ?? b.flight.target?.perch?.tree).toBe('willow')
  })
  it('gives the lead its freedom back when the row breaks up, even if it had left before', () => {
    const { lead, f, go } = flock(4)
    f.huddle(true)
    go(8)
    lead.move(new Vector3(0, 0, 1), 0.5)
    go(1)
    lead.move(new Vector3())
    f.huddle(false)
    expect(lead.behavior.enabled).toBe(true)
  })
  it('gives birds that join later the quality chosen in the meantime', () => {
    const { f } = flock(1)
    f.setQuality('medium')
    f.resize(2)
    for (const b of f.birds) expect(b.model.quality).toBe('medium')
  })
  it('keeps one clock, so that every bird sits on a swaying twig where it is drawn', () => {
    const { lead, f, go } = flock(1)
    go(3)
    f.resize(3)
    for (const b of f.birds) expect(Math.abs(b.loco.time - lead.loco.time)).toBeLessThan(0.02)
    // Moving the lead by hand does not set its clock back
    const perch = lead.loco.perch!
    lead.reset({ perch, position: perch.a.clone().lerp(perch.b, 0.2), along: 0.2, time: lead.loco.time })
    for (const b of f.birds) expect(Math.abs(b.loco.time - lead.loco.time)).toBeLessThan(0.02)
  })
  it('starts the same way after every reset', () => {
    const { lead, f, go } = flock(3)
    const p = lead.loco.perch!
    const places = () => {
      lead.reset({ perch: p, position: p.a.clone().lerp(p.b, 0.55), along: 0.55 })
      f.reset()
      return f.birds.map((b) => b.loco.pos.toArray().map((x) => +x.toFixed(6)))
    }
    lead.behavior.enabled = false
    const first = places()
    go(2)
    expect(places()).toEqual(first)
  })
  it('leaves the icicle to the bird that plays the opening scene, whatever the others feel like', () => {
    for (const seed of [1, 2, 3, 20, 41, 77]) {
      const { lead, f, go } = flock(5, seed)
      let drank = false,
        gathered = false
      lead.behavior.enabled = false
      const gather = () => {
        gathered = true
        f.huddle(true)
      }
      lead.script(() => opening(lead, { viewer: () => new Vector3(0.2, 0.4, 0.5), gather }))
      let closest = 1,
        since = 0,
        overlap = 0
      go(45, () => {
        drank ||= !!lead.flight.hover?.near
        if (!gathered) return
        const d = nearest(f)
        // Later on, a bird from the end squeezes in between two others, and is very close to them for a moment
        if ((since += 1 / 60) < 10) closest = Math.min(closest, d)
        else if (d < 0.02) overlap += 1 / 60
      })
      expect({ seed, drank, gathered }).toEqual({ seed, drank: true, gathered: true })
      expect(closest, `closest pair, seed ${seed} (m)`).toBeGreaterThan(0.022)
      expect(overlap, `two birds in one place, seed ${seed} (s)`).toBeLessThan(0.15)
    }
  })
  it('moves on together: one calls, and the others follow to the next tree within a few seconds', () => {
    const { f, go } = flock(5)
    const calls: string[] = []
    for (const b of f.all) b.on((e) => e.type === 'call' && calls.push(e.call))
    f.moveTo('maple', true)
    go(9)
    const there = f.all.filter((b) => b.loco.perch?.tree === 'maple' || b.flight.target?.perch?.tree === 'maple').length
    expect(there).toBeGreaterThanOrEqual(5)
    expect(calls).toContain('contact')
  })
  it('follows the bird in front when it is steered to another tree', () => {
    const { world, lead, f, go } = flock(4)
    lead.behavior.enabled = false
    lead.stop()
    lead.flyTo(world.twigs[3])
    go(12)
    expect(lead.loco.perch?.tree).toBe('maple')
    expect(f.birds.filter((b) => b.loco.perch?.tree === 'maple').length).toBeGreaterThanOrEqual(3)
  })
  it('huddles in one row, flank to flank, and a bird from the cold end moves to the middle', () => {
    const { f, go } = flock(5)
    f.huddle(true)
    go(9)
    const roost = f.all[0].loco.perch!,
      len = roost.a.distanceTo(roost.b),
      at = (b: Enaga) => ((b.loco.feet.L.anchor.along! + b.loco.feet.R.anchor.along!) / 2) * len,
      row = () => [...f.all].sort((a, b) => at(a) - at(b))
    for (const b of f.all) expect(b.loco.perch).toBe(roost)
    row().forEach((b, i, all) => i && expect(Math.abs(at(b) - at(all[i - 1]) - 0.031), 'gap (m)').toBeLessThan(0.007))
    // The first one to leave sits at an end, and squeezes in between the others
    const before = row()
    let mover: Enaga | null = null
    for (const b of f.all) b.on((e) => e.type === 'takeoff' && (mover ??= b))
    go(17)
    expect([0, before.length - 1]).toContain(before.indexOf(mover!))
    expect(row().indexOf(mover!)).toBeGreaterThan(0)
    expect(row().indexOf(mover!)).toBeLessThan(before.length - 1)
    for (const b of f.all) expect(b.loco.perch).toBe(roost)
    f.huddle(false)
    go(14)
    expect(new Set(f.all.map((b) => b.loco.perch?.id ?? b.loco.mode)).size).toBeGreaterThan(1)
  })
  it('gathers without two birds ever sitting in the same place, whatever they were doing before', () => {
    for (const [n, seed, wait] of [
      [5, 3, 0],
      [5, 8, 2.5],
      [6, 3, 6],
      [6, 21, 11],
      [7, 5, 4],
      [4, 13, 9],
    ]) {
      const { f, go } = flock(n, seed)
      go(wait)
      f.huddle(true)
      let closest = 1
      go(10, () => (closest = Math.min(closest, nearest(f))))
      expect(closest, `closest pair of ${n + 1} birds, seed ${seed} (m)`).toBeGreaterThan(0.022)
      const roost = f.all[0].loco.perch
      for (const b of f.all) expect(b.loco.perch).toBe(roost)
    }
  })
  it('lets the bird in front leave the row when it is steered, and the rest stay', () => {
    const { lead, f, go } = flock(4)
    f.huddle(true)
    go(10)
    const roost = lead.loco.perch
    lead.takeOff(new Vector3(0, 0, 1))
    go(6)
    expect(lead.loco.perch).not.toBe(roost)
    for (const b of f.birds) expect(b.loco.perch).toBe(roost)
  })
  it('takes the bird in front back into the row after a nudge that leaves it on the twig, so that no bird stands idle beside it', () => {
    for (const at of [1.5, 6]) {
      const { lead, f, go } = flock(5)
      lead.behavior.enabled = false
      f.huddle(true)
      go(at)
      lead.move(new Vector3(0, 0, 0.3))
      go(0.25)
      lead.move(new Vector3())
      go(25)
      expect(lead.loco.perch).not.toBeNull()
      for (const b of f.all) {
        expect(b.loco.perch, `steered after ${at} s`).toBe(lead.loco.perch)
        expect(b.busy, `steered after ${at} s`).toBe(true)
      }
    }
  })
  it('forgets a sideways step that another action replaced before it began', () => {
    const { lead, f, go } = flock(5)
    lead.play('Hang')
    f.huddle(true)
    go(0.25)
    lead.play('PreenChest')
    go(30)
    for (const b of f.all) expect(b.busy).toBe(true)
  })
  it('draws the heads in while the birds sit in the row, and lets them out again when it breaks up', () => {
    const { f, go } = flock(4),
      most = new Map(f.all.map((b) => [b, 0]))
    f.huddle(true)
    // A bird that flies over to squeeze in stretches its neck for a moment, so not all are drawn in at the same time
    go(12, () => f.all.forEach((b) => most.set(b, Math.max(most.get(b)!, b.anim.get('hunch')))))
    for (const v of most.values()) expect(v).toBeGreaterThan(0.95)
    f.huddle(false)
    go(6)
    for (const b of f.all) expect(b.anim.get('hunch')).toBeLessThan(0.02)
  })
  it('lives on its own for three minutes: often upside down, rarely on the ground, together in one tree, and never inside each other', () => {
    const { f, go } = flock(4, 9)
    let hang = 0,
      ground = 0,
      together = 0,
      inside = 0,
      frames = 0,
      n = 0
    const visited = new Set<string>()
    const kinds = new Set<string>()
    for (const b of f.all) b.on((e) => e.type === 'action' && kinds.add(e.name))
    go(180, () => {
      const trees = new Set(f.all.map((b) => b.loco.perch?.tree).filter((x) => x !== undefined))
      frames++
      if (trees.size < 2) together++
      trees.forEach((x) => visited.add(x))
      const still = f.all.filter((b) => b.loco.mode === 'stand')
      if (still.some((a, i) => still.slice(i + 1).some((b) => a.loco.pos.distanceTo(b.loco.pos) < 0.018))) inside++
      for (const b of f.all) {
        n++
        if (b.loco.wrap > 1.5) hang++
        if (b.loco.mode === 'stand' && !b.loco.perch) ground++
      }
    })
    expect(hang / n).toBeGreaterThan(0.08)
    expect(ground / n).toBeLessThan(0.12)
    expect(kinds.size).toBeGreaterThan(12)
    expect(together / frames, 'share of the time in one tree').toBeGreaterThan(0.7)
    expect(visited.size, 'trees visited').toBeGreaterThan(1)
    expect(inside / frames, 'share of the time with two birds in one place').toBeLessThan(0.015)
    for (const b of f.all) expect(Number.isFinite(b.loco.pos.length())).toBe(true)
  }, 60000)
})
