import { Vector3 } from 'three'
import { sidle, type Act } from './EnagaActions.ts'
import { PLUMAGE, STEP, type Quality } from './EnagaConfig.ts'
import { Enaga } from './Enaga.ts'
import { clamp, lerp, Rng, step } from './math.ts'
import { perchLanding, type Landing } from './EnagaPerch.ts'
import type { Perch, EnagaWorld } from './EnagaWorld.ts'

/** Distance kept while feeding, and from middle to middle in a row where the birds press against each other (m) */
const GAP = { feeding: 0.05, touching: 0.031 } as const
/** As close as two birds get while the row is still forming (m) */
const ELBOW = 0.027
/** Small differences in build. Plumage varies between two looks, so that the geometry can be shared */
const BUILD = [1.02, 0.97, 1.04, 0.99, 0.95, 1.01, 1.03, 0.96]
const LOOKS = [PLUMAGE.winter, { ...PLUMAGE.winter, pink: 0.85, white: 0.85, lid: 0.8 }]

export type FlockMode = 'feeding' | 'huddle'

/**
 * A winter flock of Shima-enaga: a handful of birds that know each other and never let each other out of earshot.
 *
 * They work through one tree together, a few cm apart. Then one gives the three-note call and flies to the next tree, and the others
 * follow one after another. For the night, and in hard cold, they line up on one twig, press together into a row of white balls,
 * and the birds at the cold ends keep trying to get back into the middle.
 */
export class EnagaFlock {
  /** The companions */
  readonly birds: Enaga[] = []
  /** Every member, the one in front of the camera first */
  readonly all: Enaga[]
  mode: FlockMode = 'feeding'
  /** Called with each bird that joins or leaves, to add it to the scene or remove it */
  onJoin: (b: Enaga) => void = () => {}
  onLeave: (b: Enaga) => void = () => {}
  private readonly rng: Rng
  private tree: string | undefined
  private clock = 0
  private rest = 0
  /** When the flock moves on to the next tree, and the departures still to come */
  private moveAt = 12
  private readonly leaving: { bird: Enaga; at: number; to: string | undefined }[] = []
  private readonly replies: { bird: Enaga; at: number }[] = []
  private readonly ticks = new Map<Enaga, number>()
  /** The row on the roosting twig, from one end to the other */
  private row: Enaga[] = []
  private roost: Perch | null = null
  private shuffleAt = 0
  /** The bird that is on its way from the end of the row to the middle, and whether it has left the twig yet */
  private mover: { bird: Enaga; gone: boolean } | null = null
  /** When each bird of the row acts next */
  private readonly pending = new Map<Enaga, number>()
  /** Where the birds that are shuffling along the roost right now will end up (m along it) */
  private readonly bound = new Map<Enaga, number>()
  /** Whether the lead acted on its own before the flock gathered */
  wasFree = false
  private leadAway = 0
  private readonly off = new Map<Enaga, () => void>()
  private readonly start: number

  constructor(
    private readonly world: EnagaWorld,
    /** The bird the viewer follows. It belongs to the flock like any other */
    readonly lead: Enaga,
    private readonly o: { quality?: Quality; seed?: number } = {},
  ) {
    this.rng = new Rng((o.seed ?? 5) * 7919)
    this.start = this.rng.state
    this.all = [lead]
    this.adopt(lead)
  }

  /** Sets the number of companions */
  resize(n: number): void {
    if (!n) this.huddle(false)
    while (this.birds.length > n) {
      const b = this.birds.pop()!
      this.all.pop()
      this.row = this.row.filter((x) => x !== b)
      this.ticks.delete(b)
      this.pending.delete(b)
      for (let i = this.leaving.length - 1; i >= 0; i--) if (this.leaving[i].bird === b) this.leaving.splice(i, 1)
      this.off.get(b)?.()
      this.off.delete(b)
      this.onLeave(b)
      b.dispose()
    }
    while (this.birds.length < n) {
      const i = this.birds.length,
        b = new Enaga({
          world: this.world,
          quality: this.o.quality ?? 'medium',
          plumage: { ...LOOKS[i % 3 === 1 ? 1 : 0], build: BUILD[i % BUILD.length] },
          seed: 100 + i * 37,
          autonomous: true,
        })
      this.adopt(b)
      this.birds.push(b)
      this.all.push(b)
      this.seat(b)
      this.onJoin(b)
      if (this.mode === 'huddle') this.join(b)
    }
    this.lead.crowd = n > 0
  }
  /** Detail of the companions, now and for those that join later */
  setQuality(q: Quality): void {
    this.o.quality = q
    for (const b of this.birds) b.setQuality(q)
  }
  private adopt(b: Enaga): void {
    b.settle = (l) => this.free(b, l)
    b.others = () => this.all.filter((x) => x !== b)
    this.ticks.set(b, this.rng.range(0.5, 4))
    this.off.set(
      b,
      b.on((e) => {
        // A contact call gets an answer from somewhere in the tree
        if (e.type !== 'call' || e.call !== 'contact' || this.replies.length > 1 || !this.birds.length) return
        this.replies.push({ bird: this.rng.one(b.others()), at: this.clock + this.rng.range(0.35, 1.1) })
      }),
    )
  }
  /** Puts a bird straight onto a twig near the lead, without flying in */
  private seat(b: Enaga): void {
    const home = this.lead.loco.perch?.tree ?? this.tree,
      near = this.world.perches.filter((p) => !home || p.tree === home),
      list = near.length ? near : this.world.perches
    for (let k = 0; k < 12 && list.length; k++) {
      const p = this.rng.one(list),
        at = p.a.clone().lerp(p.b, this.rng.range(0.12, 0.88)),
        l = this.free(b, perchLanding(p, at, at))
      if (!l) continue
      b.reset({
        perch: p,
        position: l.point,
        yaw: l.yaw + (this.rng.next() < 0.5 ? Math.PI : 0),
        along: l.along,
        time: this.lead.loco.time,
      })
      return
    }
    // No room on the twigs: on the ground around the lead
    const { pos } = this.lead.loco,
      a = this.rng.range(0, 2 * Math.PI),
      r = this.rng.range(0.07, 0.2),
      at = new Vector3(pos.x + Math.sin(a) * r, 0, pos.z + Math.cos(a) * r)
    at.y = this.world.height(at.x, at.z)
    b.reset({ position: at, yaw: this.rng.range(-3, 3), time: this.lead.loco.time })
  }

  /** Where the others sit or are about to land on a perch, measured along it (m) */
  private taken(who: Enaga, perch: Perch): number[] {
    const len = perch.b.distanceTo(perch.a),
      out: number[] = []
    for (const b of this.all) {
      if (b === who) continue
      const t = b.flight.target
      if (b.flight.active && t?.perch === perch) out.push(t.along * len)
      else if (b.loco.perch === perch && !b.flight.active) out.push(this.at(b) * len)
    }
    return out
  }
  private at(b: Enaga): number {
    const f = b.loco.feet
    return ((f.L.anchor.along ?? 0.5) + (f.R.anchor.along ?? 0.5)) / 2
  }
  /** Moves a landing sideways to the nearest free stretch of its perch. null if the perch is full */
  private free(who: Enaga, l: Landing): Landing | null {
    if (!l.perch) return l
    const { a, b } = l.perch,
      len = b.distanceTo(a),
      used = this.taken(who, l.perch),
      margin = 0.022
    for (let d = 0; d < len; d += 0.008)
      for (const k of d ? [1, -1] : [1]) {
        const x = l.along * len + d * k
        if (x < margin || x > len - margin || used.some((u) => Math.abs(u - x) < GAP.feeding)) continue
        return this.spot(l, x / len)
      }
    return null
  }
  private spot(l: Landing, along: number): Landing {
    const p = l.perch!,
      point = l.point.clone().lerpVectors(p.a, p.b, along)
    point.y += p.radius
    return { ...l, along, point }
  }

  /** Advances the whole flock. The lead is updated by the viewer */
  update(dt: number): void {
    for (const b of this.birds) b.update(dt)
    this.rest += clamp(dt, 0, 0.1)
    while (this.rest >= STEP * 4 - 1e-9) {
      this.rest -= STEP * 4
      this.think(STEP * 4)
    }
  }
  private think(dt: number): void {
    this.clock += dt
    const now = this.clock
    // The soft ticking that never stops
    for (const b of this.all) {
      const at = this.ticks.get(b)! - dt * (this.mode === 'huddle' ? 0.35 : 1)
      this.ticks.set(b, at > 0 ? at : this.rng.range(1.2, 6))
      if (at <= 0 && this.birds.length && !b.anim.singing) b.call('tick')
    }
    for (let i = this.replies.length - 1; i >= 0; i--) {
      if (this.replies[i].at > now) continue
      const { bird } = this.replies.splice(i, 1)[0]
      if (this.all.includes(bird)) bird.call(this.rng.next() < 0.7 ? 'churr' : 'contact')
    }
    if (!this.birds.length) return
    if (this.mode === 'huddle') this.cuddle()
    else this.travel(dt)
  }

  // ---- From tree to tree ----
  private travel(dt: number): void {
    const { lead, rng } = this,
      now = this.clock,
      here = lead.loco.perch?.tree
    for (let i = this.leaving.length - 1; i >= 0; i--) {
      const { bird, at, to } = this.leaving[i]
      if (at > now || bird.loco.mode !== 'stand') continue
      this.leaving.splice(i, 1)
      this.send(bird, to)
      if (rng.next() < 0.45) bird.call('churr')
    }
    this.tree ??= here
    // The others never let the bird in front of the camera go off alone
    this.leadAway = here && here !== this.tree && !this.leaving.length ? this.leadAway + dt : 0
    if (this.leadAway > 0.8) this.moveTo(here!, false)
    else if (now > this.moveAt && !this.leaving.length) {
      const trees = [...new Set(this.world.perches.map((p) => p.tree))].filter((t): t is string => !!t && t !== this.tree && t !== 'far')
      if (lead.behavior.enabled && trees.length) this.moveTo(rng.one(trees), true)
      else this.moveAt = now + 10
    }
    // Stragglers catch up
    if (!this.leaving.length && rng.next() < dt * 0.4)
      for (const b of this.birds)
        if (b.loco.mode === 'stand' && !b.busy && b.loco.perch?.tree !== this.tree)
          this.leaving.push({ bird: b, at: now + rng.range(0, 0.8), to: this.tree })
  }
  /** The first bird calls and goes, and the rest string out behind it */
  moveTo(tree: string, withLead: boolean): void {
    const { rng } = this,
      list = this.birds
        .map((b) => ({ b, k: rng.next() }))
        .sort((p, q) => p.k - q.k)
        .map((x) => x.b)
    if (withLead) list.splice(1 + Math.floor(rng.next() * 2), 0, this.lead)
    this.leaving.length = 0
    this.tree = tree
    this.moveAt = this.clock + rng.range(22, 40)
    list[0]?.call('contact')
    let at = this.clock + 0.55
    for (const bird of list) {
      this.leaving.push({ bird, at, to: tree })
      at += rng.range(0.12, 0.75)
    }
  }
  private send(b: Enaga, tree: string | undefined): void {
    const options = this.world.perches.filter((p) => (!tree || p.tree === tree) && p !== b.loco.perch),
      { rng } = this
    for (let k = 0; k < 8 && options.length; k++) {
      const p = rng.one(options),
        at = p.a.clone().lerp(p.b, rng.range(0.1, 0.9)),
        l = this.free(b, perchLanding(p, at, b.loco.pos))
      if (!l) continue
      b.flyOnto(() => this.free(b, l) ?? l)
      return
    }
  }

  // ---- The row of white balls ----
  /** Calls everyone together on one twig, or lets them go again */
  huddle(on: boolean): void {
    this.leaving.length = 0
    this.bound.clear()
    this.mover = null
    if (!on) {
      if (this.mode === 'feeding') return
      this.mode = 'feeding'
      this.tree = this.roost?.tree
      this.moveAt = this.clock + 9
      for (const b of this.row) {
        b.behavior.enabled = b !== this.lead || this.wasFree
        b.setFluff(null)
        b.play(this.rng.next() < 0.5 ? 'StretchWingLeg' : 'ShakeBody')
      }
      this.row = []
      return
    }
    const level = (p: Perch) => Math.abs(p.a.y - p.b.y) / p.a.distanceTo(p.b),
      long = this.world.perches.filter((p) => p.tree !== 'far' && p.a.distanceTo(p.b) > this.all.length * GAP.touching + 0.06)
    // A level twig with room for everyone, the closest to the lead
    this.roost = long.sort((p, q) => this.away(p) + level(p) * 3 - this.away(q) - level(q) * 3)[0] ?? null
    if (!this.roost) return
    if (this.mode !== 'huddle') this.wasFree = this.lead.behavior.enabled
    this.mode = 'huddle'
    // Birds already on the twig, or about to land on it, keep their order
    const len = this.roost.b.distanceTo(this.roost.a),
      there = (b: Enaga) => this.place(b) !== null
    this.row = this.all.filter(there)
    for (const b of this.all) if (!there(b)) this.row.splice(Math.floor(this.rng.next() * (this.row.length + 1)), 0, b)
    this.sort()
    this.row.forEach((b, i) => {
      b.behavior.enabled = false
      if (b.loco.perch === this.roost && !b.flight.active && Math.abs(this.at(b) - this.slot(i)) * len < 0.02)
        b.script(() => this.nestle(b))
      // Those already there make room at once. The others arrive one by one
      this.pending.set(b, this.clock + (there(b) ? 0 : this.rng.range(0, 1.4) + 0.3 * i))
    })
    this.shuffleAt = this.clock + 11
    this.lead.call('contact')
  }
  /** Takes a bird that arrives late into the row */
  private join(b: Enaga): void {
    b.behavior.enabled = false
    this.row.push(b)
    this.pending.set(b, this.clock)
  }
  private away(p: Perch): number {
    return p.a.clone().lerp(p.b, 0.5).distanceTo(this.lead.loco.pos)
  }
  /** Place of the i-th bird in the row (0 to 1 along the roost) */
  private slot(i: number): number {
    const len = this.roost!.b.distanceTo(this.roost!.a)
    return 0.5 + ((i - (this.row.length - 1) / 2) * GAP.touching) / len
  }
  private cuddle(): void {
    const { roost, rng } = this
    if (!roost) return
    // Steered by hand, the bird in front is free to go. The others stay together
    const { lead } = this
    const to = lead.flight.target,
      elsewhere = lead.loco.perch === roost && to && to.perch !== roost
    if (this.row.includes(lead) && (lead.steered || (lead.flight.active && (lead.current === 'script' || elsewhere)))) {
      this.row = this.row.filter((b) => b !== lead)
      lead.behavior.enabled = this.wasFree
    } else if (!this.row.includes(lead) && !lead.busy && !lead.steered && lead.loco.perch === roost) {
      // Still on the twig once the keys are let go, it takes its place again
      this.join(lead)
    }
    const { row } = this,
      len = roost.b.distanceTo(roost.a),
      now = this.clock
    // Another action may have taken the place of a shuffle before it began
    for (const b of this.bound.keys()) if (!b.busy) this.bound.delete(b)
    const { mover } = this
    if (mover) {
      const { mode } = mover.bird.loco
      if (mode === 'flight') mover.gone = true
      else if ((mover.gone && mode === 'stand') || !this.row.includes(mover.bird)) this.mover = null
    }
    this.sort()
    let settled = 0
    // Birds on the roost shuffle up first. Those that move left start from the left end and those that move right from the right end,
    // so that each finds its neighbor already on the move
    const order = row.map((_, i) => i)
    for (const [k, i] of [...order, ...order.reverse()].entries()) {
      const b = row[i]
      if (b.loco.perch !== roost || b.loco.mode !== 'stand' || b.flight.active || this.bound.has(b)) continue
      const off = this.slot(i) * len - this.at(b) * len
      if (Math.abs(off) > 0.005 && off > 0 === k >= row.length) {
        const due = this.pending.get(b)
        if (due === undefined || now > due) this.shuffle(b, off)
      }
    }
    row.forEach((b, i) => {
      if (b.loco.mode !== 'stand' || b.flight.active) return
      const to = this.slot(i)
      if (b.loco.perch === roost) {
        if (Math.abs(to - this.at(b)) * len > 0.005 || this.bound.has(b)) return
        if (!b.busy) b.script(() => this.nestle(b))
        else settled++
        return
      }
      const due = this.pending.get(b)
      if ((due !== undefined && now < due) || b.current === 'ShortFlight' || !this.clear(i)) return
      // Each lands right at its place in the row
      const l = perchLanding(roost, roost.a.clone().lerp(roost.b, to), b.loco.pos)
      b.flyOnto(() => this.spot(l, to))
      this.pending.set(b, now + 4)
    })
    // A bird at the cold end of the row leaves it and squeezes back in at the middle
    if (now > this.shuffleAt && settled === row.length && row.length > 3) {
      this.shuffleAt = now + rng.range(9, 17)
      const end = rng.next() < 0.5 ? 0 : row.length - 1,
        b = row.splice(end, 1)[0],
        middle = Math.floor(row.length / 2)
      row.splice(middle, 0, b)
      this.mover = { bird: b, gone: false }
      this.pending.delete(b)
      // The others move up together while it is in the air
      for (const x of row) if (x !== b) this.pending.set(x, now)
      const l = perchLanding(roost, roost.a.clone().lerp(roost.b, this.slot(middle)), b.loco.pos.clone())
      b.flyOnto(() => this.spot(l, this.slot(middle)))
      b.call('churr')
    }
  }
  /** Where a bird sits on the roost or will come to sit (m along it). null if it is somewhere else */
  private place(b: Enaga): number | null {
    const { roost } = this,
      len = roost!.b.distanceTo(roost!.a),
      { active, target } = b.flight
    if (active) return target?.perch === roost ? target!.along * len : null
    return b.loco.perch === roost ? (this.bound.get(b) ?? this.at(b) * len) : null
  }
  /** Puts the birds on the roost in the order in which they really sit there. None of them can walk past another */
  private sort(): void {
    const { row } = this,
      // The one that squeezes in has its place already, though it may still sit at the end
      on = row.map((_, i) => i).filter((i) => row[i] !== this.mover?.bird && this.place(row[i]) !== null),
      birds = on.map((i) => row[i]).sort((a, b) => this.place(a)! - this.place(b)!)
    on.forEach((i, k) => (row[i] = birds[k]))
  }
  /** Moves a bird sideways toward its place, as far as its neighbor leaves room */
  private shuffle(b: Enaga, off: number): void {
    const { roost } = this,
      way = Math.sign(off),
      len = roost!.b.distanceTo(roost!.a),
      here = this.at(b) * len
    let room = Math.abs(off)
    // Whoever sits there, a member of the row or the bird in front that is steered by hand
    for (const x of this.all) {
      // The bird that squeezes in is heading for the very spot that this one is about to leave
      const at = x === b || (x === this.mover?.bird && x.flight.active) ? null : this.place(x)
      if (at !== null && (at - here) * way > 0) room = Math.min(room, (at - here) * way - ELBOW)
    }
    if (room < 0.004) return
    this.bound.set(b, here + way * room)
    this.pending.set(b, this.clock + 0.1)
    const flip = Math.cos(b.loco.yaw) * (roost!.b.x - roost!.a.x) - Math.sin(b.loco.yaw) * (roost!.b.z - roost!.a.z) < 0 ? -1 : 1
    b.script(() => {
      const steps = sidle(b, way * room * flip)
      return {
        update: (t, dt) => steps.update(t, dt),
        end: () => {
          steps.end?.()
          this.bound.delete(b)
        },
      }
    })
  }
  /** Whether the place of the i-th bird is free, with everyone already on the roost on the right side of it */
  private clear(i: number): boolean {
    const { roost, row } = this,
      len = roost!.b.distanceTo(roost!.a),
      mine = this.slot(i) * len
    return this.all.every((b) => {
      const k = row.indexOf(b)
      if (k === i || b.loco.perch !== roost || b.flight.active) return true
      const from = this.at(b) * len - mine
      return (k < 0 ? Math.abs(from) : from * Math.sign(k - i)) > ELBOW - 0.003
    })
  }
  /** Sits fluffed up with the feet hidden, half asleep, shifting a little now and then */
  private nestle(b: Enaga): Act {
    const { rng } = this,
      seed = rng.range(0, 20),
      deep = rng.next() < 0.5,
      lean = rng.range(-0.05, 0.05)
    return {
      update: (t) => {
        const a = b.anim,
          k = step(0, 1.2, t),
          nod = step(3, 7, t) * (0.6 + 0.4 * Math.sin((t + seed) * 0.35))
        // The throat less than the rest. Its tips would lie on the breast like the hem of a hood
        // It lies flat until the neck has drawn in
        a.set('fluffNeck', lerp(0.25, 0.55, step(0.9, 2.2, t)), t < 1 ? 14 : 4)
        // The head comes down faster than the plumage rises
        a.set('hunch', step(20.5, 16.5, a.get('neckY')), 30)
        for (const n of ['fluffBreast', 'fluffBelly', 'fluffBack', 'fluffRump', 'fluffThigh'] as const) a.set(n, lerp(0.4, 1, k), 4)
        // Squeezed between its neighbors, the plumage of the flanks lies flatter, and the wings are pressed to the body, out of their breasts
        a.set('fluffFlank', lerp(0.4, 0.5, k), 4)
        a.both('elevation', -1.5 * step(0, 0.2, t), 20)
        a.set('fluffHead', 0.8 * k, 4)
        // Low enough to cover the feet, but resting on the twig, not sunk into it
        b.loco.stance.height -= 0.002 * k
        a.set('roll', lean + 0.03 * Math.sin((t + seed) * 1.1), 6)
        a.set('tailPitch', 0.02)
        const shut = deep ? nod : 0.35 * nod
        a.set('lidLower', shut, 5)
        a.set('lidUpper', shut * 0.8, 5)
        a.set('headPitch', -0.1 - 0.12 * nod, 4)
        a.set('neckY', lerp(16, 14.5, nod), 6)
        a.gaze.hold = nod > 0.7
        return this.mode !== 'huddle' || b.steered
      },
      end: () => {
        b.anim.gaze.hold = false
      },
    }
  }

  /** A sudden noise. One bird gives the long trill, and everyone freezes or dives for another twig */
  startled(point: Vector3, loud = 1): void {
    if (this.mode === 'huddle') {
      this.huddle(false)
      // No stretching first
      for (const b of this.all) b.stop()
    }
    for (const b of this.birds) b.startled(point, loud)
    const near = this.birds.filter((b) => b.loco.pos.distanceTo(point) < 2)
    if (near.length) this.rng.one(near).call('alarm')
  }
  reset(): void {
    this.huddle(false)
    this.rng.state = this.start
    this.leaving.length = this.replies.length = 0
    this.pending.clear()
    this.row = []
    this.tree = this.lead.loco.perch?.tree
    this.clock = this.rest = this.leadAway = 0
    this.moveAt = 12
    // Seat them one after another, as when they joined. Where the others were before does not matter
    for (const b of this.all) this.ticks.set(b, this.rng.range(0.5, 4))
    this.all.length = 1
    for (const b of this.birds) {
      b.setFluff(null)
      b.behavior.enabled = true
      this.seat(b)
      this.all.push(b)
    }
  }
  dispose(): void {
    this.huddle(false)
    this.lead.crowd = false
    for (const f of this.off.values()) f()
    for (const b of this.birds) {
      this.onLeave(b)
      b.dispose()
    }
    this.birds.length = 0
    this.all.length = 1
  }
}
