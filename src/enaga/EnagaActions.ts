import { Quaternion, Vector3 } from 'three'
import { MM, SIZE } from './EnagaConfig.ts'
import { clamp, frame, lerp, step, wrapAngle } from './math.ts'
import { perchLanding, chooseLanding, groundLanding } from './EnagaPerch.ts'
import { C } from './EnagaPose.ts'
import { body, onFoldedWing, raw } from './EnagaShape.ts'
import type { Side } from './EnagaSkeleton.ts'
import type { Call } from './EnagaVoice.ts'
import type { Enaga } from './Enaga.ts'
import type { Prey } from './EnagaWorld.ts'

/** An action. update is called every step and returns true when done. end is called when the action finishes or is cut short */
export interface Act {
  update(t: number, dt: number): boolean
  end?(): void
}
type Make = (s: Enaga) => Act
export interface ActionSpec {
  label: string
  /** Where the action can start. With 'any', a flying bird lands first */
  where: 'ground' | 'perch' | 'any' | 'air'
  make: Make
}

type Keys = readonly (readonly [number, number])[]
/** Smoothly interpolates a list of time and value pairs */
const env = (t: number, k: Keys): number => {
  if (t <= k[0][0]) return k[0][1]
  for (let i = 1; i < k.length; i++) if (t < k[i][0]) return lerp(k[i - 1][1], k[i][1], step(k[i - 1][0], k[i][0], t))
  return k[k.length - 1][1]
}
/** A curve that rises, holds, and falls back */
const hill = (t: number, up: number, hold: number, down: number) => step(0, up, t) * (1 - step(up + hold, up + hold + down, t))
export const wait = (seconds: number, each?: (t: number, dt: number) => void): Act => ({
  update: (t, dt) => {
    each?.(t, dt)
    return t >= seconds
  },
})
/** Runs actions one after another */
export const chain = (...list: (() => Act)[]): Act => {
  let i = 0,
    cur = list[0](),
    from = 0
  return {
    update(t, dt) {
      if (!cur.update(t - from, dt)) return false
      cur.end?.()
      if (++i >= list.length) return true
      from = t
      cur = list[i]()
      return false
    },
    end: () => cur.end?.(),
  }
}
/**
 * Distance from the midpoint of the feet to the prey when pecking (units / 1000).
 * Any closer, and the prey is under the breast, where the neck can only reach it by hanging straight down
 */
export const REACH = 0.047
const _p = new Vector3(),
  _q = new Vector3(),
  _f = new Quaternion()

/** A point offset horizontally ahead of the body */
const ahead = (s: Enaga, forward: number, side: number, out: Vector3) => {
  const y = s.loco.yaw
  s.loco.middle(out)
  out.x += Math.sin(y) * forward + Math.cos(y) * side
  out.z += Math.cos(y) * forward - Math.sin(y) * side
  return out
}
/** Brings the bill tip to a point */
const aim = (s: Enaga, p: Vector3, amount: number) => {
  const a = s.anim
  a.put('billX', p.x)
  a.put('billY', p.y)
  a.put('billZ', p.z)
  a.put('reach', amount)
}

/** A single hop. forward is the distance covered (m) and turn is the change of heading (rad) */
export function hopBy(s: Enaga, forward: number, turn = 0, o: { rise?: number; crouch?: number; heading?: number } = {}): Act {
  const { loco } = s,
    yaw = loco.yaw + turn,
    dir = o.heading ?? yaw,
    crouch = o.crouch ?? 0.085,
    perch = loco.perch
  let started = false
  s.anim.gaze.timer = Math.max(s.anim.gaze.timer, 0.3)
  return {
    update(t) {
      if (!started) {
        // The head turns toward the destination first, and the knees and ankles bend
        const k = step(0, crouch, t)
        s.anim.set('headYaw', clamp(wrapAngle(dir - loco.yaw), -1.2, 1.2))
        loco.stance.height -= 0.0085 * k
        loco.stance.lead += 0.003 * k * Math.sign(forward || 1)
        s.anim.add('pitch', -0.1 * k)
        if (t < crouch) return false
        started = true
        const m = loco.middle(_p).clone(),
          to = m.clone()
        to.x += Math.sin(dir) * forward
        to.z += Math.cos(dir) * forward
        let along = 0.5
        if (perch) {
          const l = perchLanding(perch, to, m)
          along = l.along
          to.copy(l.point)
          // On a perch, pick one of the two headings perpendicular to it
          const flip = Math.abs(wrapAngle(l.yaw - yaw)) > Math.PI / 2 ? Math.PI : 0
          loco.leap({ to, yaw: l.yaw + flip, perch, along, rise: o.rise ?? 0.0077, crouch })
        } else loco.leap({ to, yaw, perch: null, along, rise: o.rise ?? clamp(0.0056 + forward * 0.16, 0.0063, 0.017), crouch })
        return false
      }
      return loco.mode === 'stand'
    },
  }
}
/** Hops toward a point. Done once the point is just in front of the feet */
export function hopNear(s: Enaga, p: () => Vector3 | null, reach: number): Act {
  let cur: Act | null = null,
    from = 0,
    count = 0,
    // Hops it may take before it gives up. The farther away the point, the more
    limit = 0
  return {
    update(t, dt) {
      if (cur) {
        if (!cur.update(t - from, dt)) return false
        cur = null
        from = t
      }
      const to = p()
      if (!to || (limit && count > limit) || s.loco.perch) return true
      s.loco.middle(_p)
      const dx = to.x - _p.x,
        dz = to.z - _p.z,
        d = Math.hypot(dx, dz),
        turn = wrapAngle(Math.atan2(dx, dz) - s.loco.yaw),
        left = d - reach
      limit ||= 14 + Math.ceil(d / 0.03)
      if (Math.abs(left) < 0.005 && Math.abs(turn) < 0.3) return true
      if (t - from < (count ? 0.07 : 0)) return false
      count++
      from = t
      // If too close, hop back a little. If facing well off target, turn while hopping
      const big = Math.abs(turn) > 0.9
      cur = hopBy(s, big ? 0.0084 : clamp(left, -0.021, 0.045), clamp(turn, -1.1, 1.1), { crouch: 0.07 })
      return false
    },
  }
}

/**
 * Pecks a single prey off the ground. The prey goes between the upper and lower bill the moment the bill touches it.
 * The whole body tips forward over the legs and carries the head down with it. The neck only covers the last stretch
 */
function peck(s: Enaga, prey: Prey | null, o: { look?: boolean } = {}): Act {
  const target = new Vector3(),
    contact = 0.2,
    // With nothing to pick, probe the ground twice. The body stays down in between
    last = prey ? contact : contact + 0.26,
    lean: Keys = [
      [0, 0],
      [0.12, 1],
      [last + 0.03, 1],
      [last + 0.25, 0],
    ],
    between: Keys = [
      [contact + 0.02, 1],
      [contact + 0.13, 0.5],
      [last, 1],
    ],
    dip: Keys = [[0.09, 0], [contact, 1], ...(prey ? [] : between), [last + 0.02, 1], [last + 0.2, 0]]
  let taken = false,
    // How long the bill has stayed down waiting to touch the prey (s)
    late = 0
  const strike: Act = {
    update(t) {
      const a = s.anim
      if (prey && !taken) late = Math.max(0, t - contact - 0.02)
      const u = t - late,
        tip = env(u, lean),
        deep = env(u, dip)
      if (prey && prey.state === 'ground') target.copy(prey.position)
      else if (!prey) {
        ahead(s, REACH * s.loco.scale, 0, target)
        target.y = s.world.height(target.x, target.z) + 0.001
      }
      a.set('pitch', lerp(0.02, -0.86, tip), 52)
      s.loco.stance.height -= 0.0075 * tip
      s.loco.stance.lead += 0.006 * tip
      a.set('tailPitch', lerp(0.16, 0.08, tip), 24)
      a.carryNeck(a.get('pitch'), 60)
      aim(s, target, deep)
      a.set('headYaw', 0)
      a.set('headRoll', 0)
      a.set('headPitch', -1.2 * lerp(tip, deep, 0.3), 60)
      // Open just before contact and close on contact
      const near = !prey && u > contact + 0.13 ? u - last : u - contact
      a.set(
        'jaw',
        env(near, [
          [-0.06, 0],
          [-0.012, 0.26],
          [0.012, 0.26],
          [0.035, prey ? 0.09 : 0],
        ]),
        200,
      )
      if (prey && !taken && t >= contact && s.posture.head.billError < 0.0012 && prey.state === 'ground') {
        taken = true
        s.take(prey)
      }
      if (prey && t > contact + 0.12 && !taken) return true
      return u > last + 0.24
    },
  }
  if (o.look === false) return strike
  // Check the prey with one eye and hold still before striking
  return chain(
    () => {
      if (prey) s.anim.gaze.look(prey.position, 'eye')
      return wait(0.42)
    },
    () => {
      s.anim.gaze.look(null)
      return strike
    },
  )
}

/** Turns the held insect in the bill, squeezes it, and swallows. Leaves the head direction alone so the bird can look around meanwhile */
function handlePrey(s: Enaga): Act {
  const r = s.rng,
    chew = r.range(0.22, 0.5)
  return {
    update(t) {
      const prey = s.held,
        a = s.anim
      if (!prey && t < chew) return true
      a.add('headPitch', 0.1 * step(0, 0.15, t) * (1 - step(chew, chew + 0.1, t)))
      if (t < chew) {
        // Group the fine jaw movement, 7-9 times/s, into two or three bursts
        const burst = 0.5 + 0.5 * Math.sin(t * 8.6 - 1.2),
          j = Math.max(0, Math.sin(t * 52)) * step(0.25, 0.6, burst)
        a.set('jaw', 0.085 + 0.1 * j, 170)
        a.set('tongue', j)
        s.roll = Math.sin(t * 21) * 0.7 * step(0.3, 0.7, burst)
        return false
      }
      const u = t - chew
      // Raise the head slightly to swallow
      a.add('headPitch', 0.28 * hill(u, 0.07, 0.05, 0.14))
      a.set('throat', hill(u - 0.05, 0.05, 0.02, 0.09))
      a.set('jaw', 0.1 * (1 - step(0, 0.05, u)), 120)
      if (u > 0.05) s.swallow()
      return u > 0.3
    },
    end: () => {
      s.roll = 0
      // Even when cut short, do not leave the held prey hanging in the air
      if (s.held) s.dropPrey()
    },
  }
}

/** Foraging. Finds and pecks insects, looking around while handling them. The number of rounds and the glances vary each time */
function forage(s: Enaga, rounds: number): Act {
  let cur: Act | null = null,
    from = 0,
    left = rounds,
    phase: 'seek' | 'near' | 'peck' | 'handle' | 'scan' = 'seek',
    prey: Prey | null = null
  const next = (p: typeof phase, a: Act, t: number) => {
    phase = p
    cur = a
    from = t
  }
  return {
    update(t, dt) {
      if (cur && !cur.update(t - from, dt)) return false
      cur?.end?.()
      cur = null
      if (phase === 'seek' || phase === 'scan') {
        if (left-- <= 0) return true
        prey = s.nearestPrey(0.7)
        if (!prey) {
          // With no prey in sight, probe the ground and move on a little
          const turn = s.rng.range(-0.7, 0.7)
          next(
            'handle',
            chain(
              () => peck(s, null, { look: false }),
              () => hopBy(s, s.rng.range(0.022, 0.04), turn),
            ),
            t,
          )
          return false
        }
        const p = prey
        next(
          'near',
          hopNear(s, () => (p.state === 'ground' ? p.position : null), REACH * s.loco.scale),
          t,
        )
      } else if (phase === 'near') {
        if (!prey || prey.state !== 'ground') phase = 'seek'
        else next('peck', peck(s, prey, { look: s.rng.next() < 0.55 }), t)
      } else if (phase === 'peck') {
        next('handle', s.held ? handlePrey(s) : wait(0.05), t)
      } else {
        // Sometimes move straight on, sometimes take a long look around
        const calm = s.rng.next() < 0.4 ? 0.05 : s.rng.range(0.3, 1.3)
        next('scan', wait(calm * lerp(1, 1.8, s.anim.mood.alert)), t)
      }
      return false
    },
    end: () => cur?.end?.(),
  }
}

const _n = new Vector3(),
  _j = new Vector3()
/**
 * Points the bill along the line from the relaxed head position to the target. rest is that head position relative to
 * the base of the neck, in axes aligned with the body heading (units)
 */
const faceTo = (s: Enaga, p: Vector3, rest: readonly [number, number, number], k: number, roll = 0): void => {
  const { rig } = s.model,
    k1 = MM * s.loco.scale
  s.posture.at(rig.id('cervical0'), _j)
  _j.addScaledVector(_n.set(rest[0], rest[1], rest[2]).applyQuaternion(s.loco.frame), k1)
  _n.subVectors(p, _j).applyQuaternion(_f.copy(s.loco.frame).invert())
  const a = s.anim
  a.set('headYaw', Math.atan2(_n.x, _n.z) * k, 34)
  a.set('headPitch', Math.atan2(_n.y, Math.hypot(_n.x, _n.z)) * k, 34)
  a.set('headRoll', roll * k, 34)
}

/** Runs the bill along breast or wing feathers from base to tip. Points are in bind pose coordinates of the trunk (units) */
function groom(
  s: Enaga,
  o: {
    path: (stroke: number, u: number, out: Vector3) => Vector3
    rest: readonly [number, number, number]
    roll: number
    /** Head pitch while the neck arches outward and the bill points back at the body (rad). Without it the head simply faces the spot */
    arch?: number
    strokes: number
    time: number
    each?: (k: number, t: number) => void
  },
): Act {
  const total = o.strokes * o.time + 0.7,
    bone = s.model.rig.id('thorax')
  return {
    update(t) {
      const k = hill(t, 0.32, total - 0.66, 0.34),
        i = clamp(Math.floor((t - 0.3) / o.time), 0, o.strokes - 1),
        u = clamp((t - 0.3 - i * o.time) / o.time),
        a = s.anim
      s.posture.carry(bone, o.path(i, u, _q).multiplyScalar(MM), _p)
      faceTo(s, _p, o.rest, k, o.roll + 0.1 * Math.sin(u * Math.PI * 2))
      if (o.arch) {
        a.set('headYaw', clamp(a.target[C.headYaw], -0.6, 0.6) * k, 34)
        a.set('headPitch', o.arch * k, 34)
      }
      aim(s, _p, k)
      // Pinch the feathers lightly, regripping in quick small movements
      a.set('jaw', k * (0.07 + 0.07 * Math.max(0, Math.sin(t * 62))), 180)
      o.each?.(k, t)
      return t > total
    },
  }
}

function preenChest(s: Enaga): Act {
  const side = s.rng.sign()
  return groom(s, {
    strokes: 4,
    time: 0.42,
    rest: [side * 4, 12, 22],
    roll: side * 0.12,
    // The head comes down in front of the breast from outside. Turned in on itself it would sink into the plumage
    arch: -1.25,
    path: (i, u, out) => {
      // Feathers down the breast, a little to one side, from base to tip
      const th = Math.PI - side * (0.32 + i * 0.04)
      // Low enough on the breast that the skin stays with the trunk and is not drawn along by the neck
      body.point(9.3 + i * 0.05 + u * 0.6, th < 0 ? th + 2 * Math.PI : th, out)
      return out.addScaledVector(_n.set(side * 0.25, -0.15, 0.95), 5.6)
    },
    each: (k) => {
      for (const n of ['fluffBreast', 'fluffFlank'] as const) s.anim.add(n, 0.12 * k)
      s.anim.add('fluffHead', -0.3 * k)
    },
  })
}
function preenWing(s: Enaga): Act {
  const side: Side = s.rng.next() < 0.5 ? 'L' : 'R',
    k0 = side === 'L' ? 1 : -1
  return groom(s, {
    strokes: 5,
    time: 0.4,
    rest: [-k0 * 6, 22, 5],
    roll: k0 * 0.3,
    // From the coverts to the flight feathers, one feather at a time, drawing toward the tips
    path: (i, u, out) => {
      onFoldedWing(4 + i * 2.4 + u * 12, 8.5 - i * 1.1, 4.6, out, _n)
      out.x *= k0
      return out
    },
    each: (k, t) => {
      const a = s.anim
      a.set(`elevation${side}`, (0.015 + 0.01 * Math.sin(t * 7)) * k)
      a.add('fluffFlank', 0.3 * k)
      a.add('fluffBack', 0.15 * k)
      a.set('roll', k0 * 0.08 * k)
    },
  })
}

/** Stands on one foot and scratches around the ear coverts with the toes of the other */
function scratchHead(s: Enaga): Act {
  const side: Side = s.rng.next() < 0.5 ? 'L' : 'R',
    k = side === 'L' ? 1 : -1,
    foot = s.loco.feet[side]
  return {
    update(t) {
      const a = s.anim,
        shift = hill(t, 0.22, 1.35, 0.3),
        up = hill(t - 0.2, 0.2, 0.95, 0.24)
      // First shift the center of mass over the supporting foot
      s.loco.stance.side = -k * 0.0062 * shift
      s.loco.stance.height -= 0.0022 * shift
      a.set('roll', k * 0.1 * shift)
      if (t > 0.2 && t < 1.42) {
        if (foot.planted) s.loco.release(side)
        const w = Math.sin(t * 84) * step(0.42, 0.52, t) * (1 - step(1.2, 1.35, t))
        foot.local.lerp(
          raw(k * lerp(9, 17.6 + w * 0.5, up), lerp(-24, 17.5, up) + w * 2.4, lerp(8, 23.5, up) + w * 1.7, _p).multiplyScalar(
            MM * s.loco.scale,
          ),
          0.3,
        )
        // Point the toes toward the ear coverts
        foot.aim.slerp(frame(_p.set(k * 0.72, 0.5, 0.42), _q.set(-k * 0.55, 0.8, -0.15), _f), 0.25 * up)
        foot.curl = 0.35 + 0.18 * w
      } else if (!foot.planted) s.loco.replant(side)
      a.set('headYaw', k * 0.42 * up)
      a.set('headRoll', k * 0.62 * up)
      a.set('headPitch', -0.32 * up)
      a.set('neckY', lerp(a.target[C.neckY], 12.5, up))
      a.set('neckZ', lerp(a.target[C.neckZ], 10, up))
      // Shut the eyes completely. Half closed, the pale lower lid would look like the white of an eye
      a.set('lidLower', up, 24)
      a.set('lidUpper', up, 24)
      a.add('fluffHead', 0.5 * up)
      return t > 2 && foot.planted
    },
    end: () => s.loco.replant(side),
  }
}

/** Stretches one wing and the leg on the same side backward */
function stretch(s: Enaga): Act {
  const side: Side = s.rng.next() < 0.5 ? 'L' : 'R',
    k = side === 'L' ? 1 : -1,
    foot = s.loco.feet[side]
  return {
    update(t) {
      const a = s.anim,
        shift = hill(t, 0.3, 1.9, 0.4),
        out = hill(t - 0.28, 0.55, 0.85, 0.5)
      s.loco.stance.side = -k * 0.0066 * shift
      s.loco.stance.height -= 0.001 * shift
      a.set('roll', -k * 0.12 * shift)
      // On the ground it stays bowed until the wing is fully shut, to keep the tip out of the snow
      a.add('pitch', s.loco.perch ? -0.16 * out : -0.42 * step(0.28, 0.6, t) * (1 - step(2.32, 2.7, t)))
      if (t > 0.28 && t < 2.1) {
        if (foot.planted) s.loco.release(side)
        foot.local.lerp(raw(k * lerp(8, 11, out), lerp(-27, -31, out), lerp(6, -40, out), _p).multiplyScalar(MM * s.loco.scale), 0.16)
        foot.aim.slerp(frame(_p.set(0, 0.85, -0.5), _q.set(0, -0.5, -0.85), _f), 0.2 * out)
        foot.curl = lerp(0.6, 0.02, out)
        foot.spread = out
      } else if (!foot.planted) s.loco.replant(side)
      a.set(`fold${side}`, 1 - 0.74 * out, 12)
      a.set(`elbow${side}`, 0.92 * out, 12)
      a.set(`wrist${side}`, 0.95 * out, 12)
      // On the ground, keep the wing high enough that its tip clears the floor, even while it is still opening
      a.set(`elevation${side}`, s.loco.perch ? -0.34 * out : 0.42 * out + 2.4 * out * (1 - out), 16)
      a.set(`sweep${side}`, -0.85 * out, 12)
      a.set('tailSpread', 0.4 * out, 12)
      a.set('tailYaw', k * 0.22 * out, 12)
      a.set('neckY', lerp(a.target[C.neckY], 15, out))
      a.set('neckZ', lerp(a.target[C.neckZ], 14, out))
      return t > 2.75 && foot.planted
    },
    end: () => s.loco.replant(side),
  }
}

/** Gives the whole body a short shake and resettles the feathers */
function shake(s: Enaga, wet = false): Act {
  const len = wet ? 0.85 : 0.6
  let told = 0
  return {
    update(t) {
      const a = s.anim,
        k = hill(t, 0.12, len - 0.3, 0.2),
        w = t * 2 * Math.PI * 15
      a.set('roll', Math.sin(w) * 0.2 * k, Infinity)
      a.set('headRoll', Math.sin(w + 1.1) * 0.42 * k, Infinity)
      a.set('ruffle', (wet ? 1 : 0.8) * k, 30)
      for (const n of ['fluffNeck', 'fluffBack', 'fluffBreast', 'fluffFlank', 'fluffBelly', 'fluffRump'] as const)
        a.set(n, 0.75 * k + 0.25 * (1 - step(len, len + 0.7, t)), 22)
      a.both('fold', 1 - 0.1 * k)
      a.set('elevationL', (0.16 + 0.12 * Math.sin(w)) * k, 90)
      a.set('elevationR', (0.16 - 0.12 * Math.sin(w)) * k, 90)
      a.set('tailSpread', 0.3 * k)
      a.set('tailYaw', Math.sin(w - 1) * 0.2 * k, Infinity)
      a.set('lidLower', step(0.1, 0.5, k), 40)
      a.set('lidUpper', step(0.1, 0.5, k), 40)
      if (t > told * 0.09 && t < len) {
        told++
        s.emit({ type: 'shake', time: s.time, position: s.loco.pos.clone(), strength: s.anim.wet })
      }
      if (wet) s.anim.wet = Math.max(0, s.anim.wet - 0.0035)
      return t > len + 0.45
    },
  }
}

/** Water bathing. Crouches low and splashes water up with the head and wings */
function waterBathe(s: Enaga): Act {
  const bouts = 3 + Math.floor(s.rng.next() * 2),
    each = 1.05,
    total = bouts * each
  let told = 0
  return chain(
    () => ({
      update(t) {
        const a = s.anim,
          in_ = hill(t, 0.3, total - 0.5, 0.3),
          u = (t % each) / each,
          dip = hill(u, 0.12, 0.12, 0.18),
          flap = hill(u - 0.3, 0.08, 0.38, 0.16) * in_,
          w = t * 2 * Math.PI * 11.5
        s.loco.stance.height -= (0.0125 + 0.004 * dip) * in_
        a.set('pitch', lerp(0.02, -0.18 - 0.28 * dip, in_), 24)
        a.set('neckY', lerp(a.target[C.neckY], 9 - 6 * dip, in_))
        a.set('neckZ', lerp(a.target[C.neckZ], 12 + 8 * dip, in_))
        a.set('headPitch', (-0.15 - 0.55 * dip) * in_)
        a.set('headRoll', Math.sin(w * 0.5) * 0.3 * dip * in_, 90)
        a.set('roll', Math.sin(w) * 0.09 * flap, Infinity)
        a.both('fold', 1 - 0.42 * flap - 0.06 * in_, 40)
        a.both('elbow', 0.28 * flap, 40)
        a.both('wrist', 0.24 * flap, 40)
        a.set('elevationL', (0.12 + 0.34 * Math.sin(w)) * flap, Infinity)
        a.set('elevationR', (0.12 + 0.34 * Math.sin(w + 0.5)) * flap, Infinity)
        for (const n of ['fluffBack', 'fluffBreast', 'fluffFlank', 'fluffBelly', 'fluffRump'] as const) a.set(n, 0.6 * in_)
        a.set('ruffle', 0.5 * flap)
        a.set('tailSpread', 0.45 * in_)
        a.set('tailPitch', 0.2 * in_)
        a.set('lidLower', dip, 40)
        a.set('lidUpper', dip, 40)
        if (flap + dip > 0.35 && t > told * 0.05) {
          told = Math.floor(t / 0.05) + 1
          s.emit({ type: 'splash', time: s.time, position: s.loco.pos.clone(), strength: Math.max(flap, dip) })
        }
        a.wet = Math.min(1, a.wet + 0.0021 * (flap + dip))
        return t > total + 0.2
      },
    }),
    () => shake(s, true),
  )
}

/** Rubs the two sides of the bill alternately against the perch or ground underfoot */
function wipeBill(s: Enaga): Act {
  const strokes = 5,
    each = 0.19,
    { loco } = s,
    yaw0 = loco.yaw,
    perch = loco.perch,
    axis = new Vector3(Math.cos(yaw0), 0, -Math.sin(yaw0)),
    side = s.rng.sign()
  if (perch) {
    axis.subVectors(perch.b, perch.a).normalize()
    if (Math.cos(yaw0) * axis.x - Math.sin(yaw0) * axis.z < 0) axis.negate()
  }
  return {
    update(t) {
      const total = strokes * each + 0.56,
        k = hill(t, 0.24, total - 0.5, 0.24),
        i = clamp(Math.floor((t - 0.24) / each), 0, strokes - 1),
        u = clamp((t - 0.24 - i * each) / each),
        d = i % 2 ? -1 : 1,
        a = s.anim
      // Keep the feet planted and twist the body toward the wiping side, tilting it low
      loco.stance.yaw = yaw0 + side * 0.62 * k
      loco.stance.height -= 0.0095 * k
      loco.stance.lead -= 0.0015 * k
      loco.stance.side = side * 0.003 * k
      a.set('pitch', lerp(perch ? 0.1 : 0.02, -0.4, k), 26)
      a.set('roll', -side * 0.12 * k)
      loco.middle(_p).addScaledVector(axis, side * 0.019 + d * lerp(-0.0032, 0.0032, u))
      _p.x += Math.sin(yaw0) * (perch ? 0.0014 : 0.0126)
      _p.z += Math.cos(yaw0) * (perch ? 0.0014 : 0.0126)
      _p.y += perch ? 0.0006 : -0.0006
      faceTo(s, _p, [side * 3, 13, 14], k, d * 0.62)
      aim(s, _p, Math.pow(k, 0.9))
      return t > total
    },
    end: () => {
      loco.stance.yaw = yaw0
    },
  }
}

/** Turns the head around, tucks the bill into the back feathers and closes the eyes */
function sleep(s: Enaga): Act {
  const side = s.rng.sign()
  return {
    update(t, dt) {
      const a = s.anim,
        f = step(0, 1.4, t)
      a.state = 'sleepy'
      for (const n of ['fluffNeck', 'fluffBreast', 'fluffFlank', 'fluffBelly', 'fluffBack', 'fluffRump', 'fluffThigh'] as const)
        a.set(n, 0.9 * f, 4)
      a.set('fluffHead', 0.6 * f, 4)
      // If the head is still coming out from the last sleep, it goes back to the same side
      if (!a.tuck) a.tuckSide = side
      if (t > 0.5) a.tuck = Math.min(1, a.tuck + dt / 1.9)
      a.tucking = true
      a.set('lidLower', step(0.4, 1.6, t), 6)
      a.set('lidUpper', step(0.4, 1.6, t), 6)
      s.loco.stance.height -= 0.0035 * f
      a.gaze.hold = true
      return s.wake
    },
    end: () => {
      s.anim.gaze.hold = false
      s.anim.state = 'normal'
      s.wake = false
    },
  }
}
function doze(s: Enaga, seconds: number): Act {
  return {
    update(t) {
      const a = s.anim
      a.state = 'sleepy'
      a.gaze.hold = true
      // Close slowly, opening a slit now and then
      const close = step(0.4, 1.8, t % 3.4) * (1 - step(2.7, 3.0, t % 3.4))
      a.set('lidLower', 0.25 + 0.75 * close, 7)
      a.set('lidUpper', 0.15 + 0.85 * close, 7)
      a.set('headPitch', -0.12 * close, 3)
      a.set('headYaw', a.gaze.yaw * 0.4, 3)
      return t > seconds || s.wake
    },
    end: () => {
      s.anim.gaze.hold = false
      s.anim.state = 'normal'
      s.wake = false
    },
  }
}

/** A flight action lasts as long as the flight code has control of the body */
export const flying = (s: Enaga, start: () => void, each?: (t: number) => void): Act => {
  let begun = false
  return {
    update(t) {
      if (!begun) {
        begun = true
        start()
      }
      each?.(t)
      return t > 0.05 && !s.flight.active && s.loco.mode === 'stand' && s.sinceLand > 0.75
    },
    end: () => s.flight.intent.direction.set(0, 0, 0),
  }
}
/** Takes off, then keeps flying for a set time */
const roam = (s: Enaga, seconds: number, bounding: boolean, each?: (t: number) => void): Act => {
  let t0 = -1
  return flying(
    s,
    () => {
      if (s.loco.mode !== 'flight') s.flight.takeOff(s.loco.perch ? 'perch' : 'ground', null, null)
    },
    (t) => {
      if (s.loco.mode === 'flight' && t0 < 0) {
        t0 = t
        s.flight.roam(seconds, bounding)
      }
      if (t0 >= 0 && t - t0 < seconds && !s.flight.target) each?.(t - t0)
      else s.flight.intent.direction.set(0, 0, 0)
      if (t0 >= 0 && t - t0 >= seconds) s.flight.intent.climb = 0
    },
  )
}
const calling = (s: Enaga, call: Call): Act => {
  s.call(call)
  return wait(call === 'contact' ? 0.7 : 0.34, (t) => {
    s.anim.add('headPitch', 0.1 * hill(t, 0.05, 0.1, 0.12))
    s.anim.add('neckY', 2.4 * hill(t, 0.05, 0.1, 0.15))
  })
}
const alarm = (s: Enaga): Act => {
  const n = 1 + Math.floor(s.rng.next() * 2)
  let k = 0,
    at = 0.12
  s.anim.state = 'alert'
  return {
    update(t) {
      if (k < n && t > at) {
        k++
        at += s.rng.range(1.0, 1.5)
        s.call('alarm')
      }
      s.anim.set('tailPitch', 0.16 + 0.26 * Math.max(0, Math.sin(t * 19)), 40)
      s.anim.set('tailSpread', 0.12 + 0.14 * Math.max(0, Math.sin(t * 19)))
      return t > at + 0.3
    },
    end: () => {
      s.anim.state = 'normal'
    },
  }
}
const _side = new Vector3(),
  _up = new Vector3(),
  _ahead = new Vector3()
/** A point on the bark, d along the twig from the feet (m, positive = the bird's left), on the side that faces the bird. turn leans it forward */
const onBark = (s: Enaga, d: number, turn: number, out: Vector3): Vector3 => {
  const { loco } = s,
    perch = loco.perch!,
    len = _side.subVectors(perch.b, perch.a).length()
  _side.divideScalar(len)
  if (_side.dot(_up.set(1, 0, 0).applyQuaternion(loco.frame)) < 0) _side.negate()
  _up.set(0, 1, 0).applyQuaternion(loco.frame)
  _ahead.set(0, 0, 1).applyQuaternion(loco.frame)
  // From between the feet to the center line, along the twig, and back out to the surface
  const along = ((loco.feet.L.anchor.along ?? 0.5) + (loco.feet.R.anchor.along ?? 0.5)) / 2
  perch.offset(loco.time, _q)
  return out
    .lerpVectors(perch.a, perch.b, along)
    .add(_q)
    .addScaledVector(_side, d)
    .addScaledVector(_up, Math.cos(turn) * perch.radius)
    .addScaledVector(_ahead, Math.sin(turn) * perch.radius)
}

/** How far the body turns aside to reach the bark while hanging (rad) */
const TWIST = 0.95
/**
 * Searches the bark, the way this bird spends most of the day: leans along the twig, looks closely with one eye,
 * and picks at buds and crevices with a few quick pecks. Works the same on top of the twig and hanging below it.
 */
export function glean(s: Enaga, prey = s.preyOnPerch(0.032)): Act {
  const { loco, rng } = s,
    yaw0 = loco.stance.yaw,
    pecks = 2 + Math.floor(rng.next() * 3),
    each = rng.range(0.15, 0.2),
    look = rng.range(0.26, 0.42) + (loco.wrap < 1 ? 0 : 0.14),
    // Upside down it takes longer to get there and back
    total = look + pecks * each + (loco.wrap < 1 ? 0.24 : 0.5)
  let side = rng.sign(),
    reach = rng.range(0.015, 0.023),
    turn = rng.range(0.1, 0.9),
    taken = false,
    last = -1
  if (prey) {
    onBark(s, 0, 0, _p)
    const d = _q.subVectors(prey.position, _p).dot(_side)
    side = Math.sign(d) || 1
    reach = clamp(Math.abs(d), 0.011, 0.028)
  }
  const spot = new Vector3()
  return {
    update(t) {
      const a = s.anim,
        above = loco.wrap < 1,
        k = above ? hill(t, 0.24, total - 0.46, 0.22) : hill(t, 0.34, total - 0.64, 0.3),
        i = clamp(Math.floor((t - look) / each), 0, pecks - 1),
        u = clamp((t - look - i * each) / each),
        strike = t > look && t < look + pecks * each ? Math.sin(Math.PI * u) ** 1.5 : 0
      // Each peck lands a little farther along
      if (i !== last && !prey) {
        last = i
        if (i) {
          reach = clamp(reach + rng.range(-0.003, 0.004), 0.012, 0.026)
          turn = clamp(turn + rng.range(-0.4, 0.4), -0.1, 1.2)
        }
      }
      if (prey && !taken && prey.state === 'ground') prey.perch!.offset(loco.time, spot).add(prey.position)
      // Upside down it works a little farther along, beside the belly, not under it
      else onBark(s, side * reach * (above ? 1 : 1.35), turn, spot)
      // The feet stay put. The body twists toward the spot, crouches and tips over it
      // Upside down the same turn seen from above goes the other way
      loco.stance.yaw = yaw0 + side * (above ? 0.8 : -TWIST) * k
      loco.stance.height -= 0.0085 * k
      loco.stance.side = side * 0.004 * k
      a.set('pitch', lerp(0.1, -0.42 - 0.1 * strike, k), 30)
      a.set('roll', -side * 0.1 * k)
      a.add('tailPitch', 0.16 * k)
      faceTo(s, spot, [side * 4, 8, 17], k, side * (0.35 - 0.35 * strike))
      if (above) {
        // The neck turns only so far, and the body does the rest. The bill points well down even between pecks,
        // or the chin would hang lower than the bill and dip below the twig
        a.set('headYaw', clamp(a.target[C.headYaw], -1.05, 1.05), 34)
        a.set('headPitch', Math.max(a.target[C.headPitch], -1.12 - 0.4 * strike), 60)
      }
      // Bent over, the throat keeps its fullness
      a.add('fluffBreast', 0.2 * k)
      // The bill stays close to the bark all the time and darts down from there
      const off = (1 - strike) * 0.0085 * loco.scale
      _j.copy(spot)
        .addScaledVector(_up, off)
        .addScaledVector(_ahead, off * 0.7)
      if (!above) {
        // The bill points straight at the bark, whatever the spot. Worked out from the spot, the direction would flip while the body turns
        const bend = k * step(0.4, 0.9, Math.abs(loco.yaw - yaw0) / TWIST)
        a.set('headYaw', side * 0.2 * bend, 34)
        a.set('headPitch', -1.55 * bend, 34)
        // The neck stretches out in front of the breast first. The straight way to the bark would lead through the body
        const out = step(0, 0.5, k)
        a.set('neckY', lerp(a.target[C.neckY], 15, out), 30)
        a.set('neckZ', lerp(a.target[C.neckZ], 25, out), 30)
      }
      // First the head turns, then it reaches for the bark
      // Upside down it waits until the body has turned aside. Before that the spot is still under the belly
      const aside = above ? 1 : step(0.9, 0.985, Math.abs(loco.yaw - yaw0) / TWIST)
      aim(s, _j, Math.min(aside, step(above ? 0.1 : 0.5, 1, k)))
      a.set('jaw', 0.2 * step(0.2, 0.7, u) * (1 - step(0.72, 0.95, u)) * k, 180)
      if (prey && !taken && strike > 0.9 && s.posture.head.billError < 0.0012 && prey.state === 'ground') {
        taken = true
        s.take(prey)
      }
      return t > total
    },
    end() {
      loco.stance.yaw = yaw0
      s.anim.put('reach', s.anim.get('reach'))
      if (taken && s.held) s.swallow()
    },
  }
}

/** Hanging by one foot, holds a morsel in the other and picks it apart. Few small birds do this, and long-tailed tits do it all winter */
function nibble(s: Enaga): Act {
  const { loco, rng } = s,
    side: Side = rng.next() < 0.5 ? 'L' : 'R',
    k = side === 'L' ? 1 : -1,
    foot = loco.feet[side],
    seconds = rng.range(1.5, 2.8)
  return {
    update(t) {
      const a = s.anim,
        up = hill(t, 0.3, seconds - 0.4, 0.3),
        bite = 0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 3.6)
      loco.stance.side = -k * 0.0058 * up
      a.set('roll', k * 0.12 * up)
      if (t > 0.08 && t < seconds) {
        if (foot.planted) {
          loco.release(side)
          if (!s.held) s.give()
          s.grasp = side
        }
        foot.local.lerp(raw(k * 4, lerp(-14, 10, up), lerp(10, 35, up), _p).multiplyScalar(MM * loco.scale), 0.22)
        foot.aim.slerp(frame(_p.set(-k * 0.35, 0.72, -0.6), _q.set(0, 0.62, 0.78), _f), 0.2 * up)
        foot.curl = lerp(0.3, 0.95, up)
      } else if (!foot.planted) {
        s.swallow()
        s.grasp = null
        loco.replant(side)
      }
      // The bill comes down to the toes, bite after bite
      _p.set(-k * 0.2, 0.4, 1)
        .normalize()
        .multiplyScalar(0.0052)
        .applyQuaternion(loco.bodyQ)
        .add(foot.position)
      faceTo(s, _p, [k * 2, 15, 13], up, k * 0.2)
      aim(s, _p, up * lerp(0.72, 1, bite))
      a.set('jaw', 0.16 * up * (1 - bite), 170)
      a.set('tongue', bite * up)
      return t > seconds + 0.35 && foot.planted
    },
    end() {
      if (s.grasp) s.swallow()
      s.grasp = null
      loco.replant(side)
    },
  }
}

/**
 * Hangs below the twig by its feet. It lets itself drop forward around the twig, swings to rest belly up with the long tail as a
 * counterweight, works over the underside, and flips back up with a flutter.
 */
function hang(s: Enaga): Act {
  const { loco, rng } = s,
    depth = rng.range(2.3, 2.95),
    seconds = rng.range(3.6, 7)
  let work: Act | null = null,
    from = 0,
    pause = 0.62,
    found = false
  return {
    update(t, dt) {
      const a = s.anim,
        back = t > seconds,
        flick = Math.max(hill(t, 0.06, 0.12, 0.22), hill(t - seconds, 0.05, 0.3, 0.2)),
        below = clamp(loco.wrap / 2)
      loco.wrapGoal = back ? 0 : depth
      // Quick half-beats of the wings keep the balance on the way down and give lift on the way up
      a.both('fold', 1 - 0.55 * flick, 40)
      a.both('elbow', 0.5 * flick, 40)
      a.both('wrist', 0.55 * flick, 40)
      a.both('elevation', (0.2 + 0.4 * Math.sin(t * 2 * Math.PI * 17)) * flick, Infinity)
      a.set('tailSpread', 0.04 + 0.3 * flick)
      a.add('tailPitch', below * (-0.1 + 0.1 * Math.sin(t * 2.7)))
      a.set('tailYaw', 0.12 * below * Math.sin(t * 1.9 + 1))
      // The legs stretch under the weight, and the toes hold on
      loco.stance.height += 0.0035 * below
      // It holds on well back, which leaves room for the head between the breast and the bark
      loco.stance.lead += 0.006 * below
      for (const side of ['L', 'R'] as const) loco.feet[side].grip = lerp(0.5, 1, below)
      a.add('pitch', 0.1 * below)
      // The head bends back up toward the twig, looking around at the world the wrong way up.
      // The neck stays drawn in, the head level with the breast and the plumage of the throat smooth, so that head and belly make one ball
      a.set('neckY', lerp(a.target[C.neckY], 13, below))
      a.set('neckZ', lerp(a.target[C.neckZ], 21, below))
      a.set('fluffNeck', lerp(a.target[C.fluffNeck], 0.2, below))
      a.set('fluffBreast', lerp(a.target[C.fluffBreast], -0.45, below))
      a.add('headPitch', -0.55 * below)
      if (!work && !back && t > pause && loco.wrap > depth - 0.4) {
        // Now and then it takes what it found into one foot
        work = found && rng.next() < 0.45 ? nibble(s) : glean(s)
        found = true
        from = t
      }
      if (work?.update(t - from, dt) || (work && back)) {
        work!.end?.()
        work = null
        pause = t + rng.range(0.1, 0.7)
      }
      return back && loco.wrap < 0.1
    },
    end() {
      work?.end?.()
      loco.wrapGoal = 0
      for (const side of ['L', 'R'] as const) loco.feet[side].grip = 0.5
    },
  }
}

/** Moves sideways along the twig in short two-footed hops. distance in m, positive = toward the bird's left */
export function sidle(s: Enaga, distance: number): Act {
  const { loco } = s,
    n = Math.max(1, Math.ceil(Math.abs(distance) / 0.016))
  return chain(
    ...Array.from({ length: n }, () => () => {
      const perch = loco.perch
      if (!perch) return wait(0)
      _side.subVectors(perch.b, perch.a).setY(0)
      if (Math.cos(loco.yaw) * _side.x - Math.sin(loco.yaw) * _side.z < 0) _side.negate()
      if (distance < 0) _side.negate()
      return hopBy(s, Math.abs(distance) / n, 0, { heading: Math.atan2(_side.x, _side.z), rise: 0.0032, crouch: 0.045 })
    }),
  )
}
const wander = (s: Enaga): Act => {
  let d = s.rng.sign() * s.rng.range(0.018, 0.05)
  const { perch } = s.loco
  // Turn back at the end of the twig
  if (perch) {
    const at = s.loco.feet.L.anchor.along ?? 0.5,
      left = at > 0.5 ? -1 : 1,
      len = perch.b.distanceTo(perch.a)
    _side.subVectors(perch.b, perch.a)
    const sign = Math.cos(s.loco.yaw) * _side.x - Math.sin(s.loco.yaw) * _side.z < 0 ? -1 : 1
    if (Math.min(at, 1 - at) * len < 0.07) d = Math.abs(d) * left * sign
    // Only as far as a neighbor leaves room
    const middle = (b: Enaga) => ((b.loco.feet.L.anchor.along ?? 0.5) + (b.loco.feet.R.anchor.along ?? 0.5)) / 2,
      way = Math.sign(d)
    let room = Math.abs(d)
    for (const b of s.others()) {
      const gap = b.loco.perch === perch && !b.flight.active ? (middle(b) - middle(s)) * len * sign * way : 0
      if (gap > 0) room = Math.min(room, gap - 0.045)
    }
    if (room < 0.006) return wait(0)
    d = way * room
  }
  return sidle(s, d)
}

/** Bill tip relative to the center of mass while hovering with the head at ease (m): up and forward */
export const SIP = { up: 0.0262, forward: 0.0305 } as const
/** Flies up to an icicle of maple sap, hovers with the bill at its tip, drinks a few drops, and returns to a twig */
function sipSap(s: Enaga): Act {
  const tip = s.nearestDrip(),
    home = s.loco.perch,
    from = s.loco.pos.clone()
  if (!tip) return wait(0)
  const yaw = Math.atan2(tip.x - from.x, tip.z - from.z),
    seconds = s.rng.range(1.5, 2.6)
  let told = 0,
    since = 0
  return flying(
    s,
    () => {
      if (s.loco.mode !== 'flight') s.flight.takeOff(home ? 'perch' : 'ground', null, _p.subVectors(tip, from).clone())
      const at = tip.clone()
      at.x -= Math.sin(yaw) * SIP.forward
      at.z -= Math.cos(yaw) * SIP.forward
      at.y -= SIP.up
      s.flight.hover = { at, yaw, left: seconds, near: false }
    },
    () => {
      const h = s.flight.hover,
        a = s.anim
      if (!h?.near) {
        if (!h && s.loco.mode === 'flight' && !s.flight.target && home) {
          const l = s.settle(perchLanding(home, from, s.loco.pos))
          if (l) s.flight.landAt(l)
        }
        return
      }
      // Dabs at the drop: the bill stays close and the tongue flicks out about four times a second
      since += 1 / 120
      const lick = 0.5 + 0.5 * Math.sin(since * 2 * Math.PI * 4)
      // The drop has to be in front of the breast and within reach of the neck
      _n.subVectors(tip, s.loco.pos).applyQuaternion(_f.copy(s.loco.frame).invert())
      const ahead = step(0.6, 0.85, _n.z / Math.hypot(_n.x, _n.z)) * (1 - step(0.046, 0.056, _n.length()))
      aim(s, tip, ahead * step(0, 0.2, since) * step(0, 0.15, h.left) * lerp(0.86, 1, lick))
      // Bill only a little up. Thrown farther back, the head would lie on the nape with a flat top
      a.set('headPitch', 0.1, 30)
      a.set('headYaw', 0)
      a.set('jaw', 0.1 + 0.08 * lick, 160)
      a.set('tongue', lick)
      if (since > told * 0.25) {
        told++
        if (s.anim.get('reach') > 0.82) s.emit({ type: 'sip', time: s.time, position: tip })
      }
    },
  )
}

/** The long tail dips and lifts again, as it does all day to keep the balance */
const flickTail = (s: Enaga): Act =>
  wait(0.62, (t) => {
    const k = Math.sin(Math.min(1, t / 0.5) * Math.PI * 2) * (1 - step(0.35, 0.6, t))
    s.anim.add('tailPitch', 0.32 * k)
    s.anim.add('pitch', -0.04 * k)
  })

const mood = (state: 'alert' | 'curious' | 'rest', seconds: number, each?: (s: Enaga, t: number) => void): Make => {
  return (s) => {
    s.anim.state = state
    return {
      update: (t) => {
        each?.(s, t)
        return t > seconds
      },
      end: () => {
        s.anim.state = 'normal'
      },
    }
  }
}
/** A gaze that changes direction several times in a row */
const glance = (s: Enaga, list: readonly (readonly [number, number, number, number])[]): Act => {
  let i = 0,
    next = 0
  s.anim.gaze.look(null)
  s.anim.gaze.hold = true
  return {
    update(t) {
      if (t >= next) {
        if (i >= list.length) return true
        const [yaw, pitch, roll, stay] = list[i++]
        if (s.anim.gaze.to(yaw, pitch, roll)) s.anim.wink()
        next = t + stay
      }
      return false
    },
    end: () => {
      s.anim.gaze.hold = false
    },
  }
}
const stepTo = (s: Enaga, up: boolean): Act => {
  // Hop up or down a step within reach, checking straight ahead first
  const { loco, world } = s,
    here = loco.middle(new Vector3()),
    best = { d: 0, dir: loco.yaw, ok: false }
  for (let d = 0.021; d <= 0.077 && !best.ok; d += 0.0042)
    for (let k = 0; k < 24; k++) {
      const dir = loco.yaw + ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 12,
        h = world.height(here.x + Math.sin(dir) * d, here.z + Math.cos(dir) * d) - here.y
      if (up ? h > 0.0056 && h < 0.049 : h < -0.007) {
        // Go a little farther in so the feet do not catch on the edge
        best.d = d + 0.0126
        best.dir = dir
        best.ok = true
        break
      }
    }
  if (!best.ok) return hopBy(s, 0.032)
  return chain(
    () => hopBy(s, 0.0056, wrapAngle(best.dir - loco.yaw), { rise: 0.0063 }),
    () => hopBy(s, best.d, 0, { rise: up ? 0.0098 : 0.0056, crouch: up ? 0.12 : 0.09 }),
  )
}
const near = (s: Enaga) =>
  // Another twig of the same tree if there is one, or any other within reach
  chooseLanding(s.world, s.loco.pos, s.loco.yaw, s.loco.perch, s.settle, s.loco.perch?.tree) ??
  chooseLanding(s.world, s.loco.pos, s.loco.yaw, s.loco.perch, s.settle)
const toPerch = (s: Enaga, kind?: 'startle') =>
  flying(s, () => {
    const l =
      near(s) ?? groundLanding(s.world, s.loco.pos.x + Math.sin(s.loco.yaw) * 0.8, s.loco.pos.z + Math.cos(s.loco.yaw) * 0.8, s.loco.yaw)
    if (s.loco.mode === 'flight') s.flight.landAt(l)
    else s.flight.takeOff(kind ?? (s.loco.perch ? (l.point.y < s.loco.pos.y - 0.15 ? 'drop' : 'perch') : 'ground'), l, null)
  })
const steerBy = (s: Enaga, rate: number) => {
  const y = s.loco.yaw + rate
  s.flight.intent.direction.set(Math.sin(y), 0, Math.cos(y))
}
const bank =
  (dir: number): Make =>
  (s) =>
    roam(s, 2.6, false, (t) => (t > 0.5 ? steerBy(s, dir * 1.15) : steerBy(s, 0)))

export const ACTIONS = {
  IdleGround: { label: 'Idle on the ground', where: 'ground', make: () => wait(3) },
  IdlePerch: { label: 'Idle on a perch', where: 'perch', make: () => wait(3) },
  LookAround: { label: 'Look around', where: 'any', make: (s) => { const k = s.rng.sign(); return glance(s, [[k * 1.05, 0.02, 0, 0.55], [-k * 0.7, -0.05, 0.08, 0.7], [-k * 1.25, 0.06, 0, 0.4], [k * 0.2, 0, 0, 0.5]]) } },
  TiltHead: { label: 'Tilt head', where: 'any', make: (s) => { const k = s.rng.sign(); return glance(s, [[k * 0.62, -0.12, -k * 0.62, 1.0], [k * 0.42, -0.05, k * 0.38, 0.6], [0, 0, 0, 0.3]]) } },
  LookUp: { label: 'Look up', where: 'any', make: (s) => { const k = s.rng.sign(), a = glance(s, [[k * 0.75, 0.18, k * 0.76, 1.1], [k * 0.3, 0.05, 0, 0.3]]); return { ...a, update: (t, dt) => { s.anim.add('fluffNeck', 0.35); return a.update(t, dt) } } } },
  Hop: { label: 'Hop', where: 'any', make: (s) => hopBy(s, 0.04) },
  HopSeries: { label: 'Hop series', where: 'ground', make: (s) => chain(...Array.from({ length: 5 }, (_, i) => () => hopBy(s, s.rng.range(0.038, 0.052), s.rng.range(-0.14, 0.14), { crouch: i ? 0.045 : 0.08 }))) },
  TurnHopLeft: { label: 'Turn left with a hop', where: 'any', make: (s) => hopBy(s, 0.015, 0.95) },
  TurnHopRight: { label: 'Turn right with a hop', where: 'any', make: (s) => hopBy(s, 0.015, -0.95) },
  HopUp: { label: 'Hop up', where: 'ground', make: (s) => stepTo(s, true) },
  HopDown: { label: 'Hop down', where: 'ground', make: (s) => stepTo(s, false) },
  Peck: { label: 'Peck', where: 'ground', make: (s) => { const prey = s.nearestPrey(0.7); return prey ? chain(() => hopNear(s, () => (prey.state === 'ground' ? prey.position : null), REACH * s.loco.scale), () => peck(s, prey), () => (s.held ? handlePrey(s) : wait(0.1))) : peck(s, null) } },
  HandlePrey: { label: 'Handle an insect', where: 'any', make: (s) => { if (!s.held) s.give(); return handlePrey(s) } },
  Forage: { label: 'Forage', where: 'ground', make: (s) => forage(s, 3 + Math.floor(s.rng.next() * 3)) },
  Glean: { label: 'Search the bark', where: 'perch', make: (s) => glean(s) },
  Hang: { label: 'Hang upside down', where: 'perch', make: hang },
  Nibble: { label: 'Hold food in one foot', where: 'perch', make: nibble },
  Sidle: { label: 'Sidle along the twig', where: 'perch', make: wander },
  SipSap: { label: 'Drink sap at the icicle', where: 'any', make: sipSap },
  FlickTail: { label: 'Flick tail', where: 'any', make: flickTail },
  WipeBill: { label: 'Wipe bill', where: 'any', make: wipeBill },
  Churr: { label: 'Churr', where: 'any', make: (s) => calling(s, 'churr') },
  ContactCall: { label: 'Contact call', where: 'any', make: (s) => calling(s, 'contact') },
  AlarmCall: { label: 'Alarm call', where: 'any', make: alarm },
  Alert: { label: 'Alert', where: 'any', make: mood('alert', 2.6) },
  Freeze: { label: 'Freeze', where: 'any', make: (s) => { s.anim.state = 'alert'; s.anim.gaze.hold = true; return { update: (t) => t > 2.2, end: () => { s.anim.state = 'normal'; s.anim.gaze.hold = false } } } },
  TakeOffGround: { label: 'Take off from the ground', where: 'ground', make: (s) => toPerch(s) },
  TakeOffPerch: { label: 'Take off from a perch', where: 'perch', make: (s) => toPerch(s) },
  EscapeFlight: { label: 'Startled escape', where: 'any', make: (s) => toPerch(s, 'startle') },
  ShortFlight: { label: 'Short flight', where: 'any', make: (s) => toPerch(s) },
  ClimbFlight: { label: 'Climb', where: 'any', make: (s) => roam(s, 1.7, false, () => { steerBy(s, 0.12); s.flight.intent.climb = 1 }) },
  FlapFlight: { label: 'Flapping flight', where: 'any', make: (s) => roam(s, 3, false, () => steerBy(s, 0.42)) },
  BoundFlight: { label: 'Bounding flight', where: 'any', make: (s) => roam(s, 4.4, true, (t) => steerBy(s, t > 2.3 ? 0.36 : 0)) },
  BankLeft: { label: 'Bank left', where: 'any', make: bank(1) },
  BankRight: { label: 'Bank right', where: 'any', make: bank(-1) },
  Approach: { label: 'Approach', where: 'any', make: (s) => toPerch(s) },
  Flare: { label: 'Flare', where: 'any', make: (s) => toPerch(s) },
  LandGround: { label: 'Land on the ground', where: 'any', make: (s) => flying(s, () => {
    const y = s.loco.yaw, l = groundLanding(s.world, s.loco.pos.x + Math.sin(y) * 0.85, s.loco.pos.z + Math.cos(y) * 0.85, y)
    if (s.loco.mode === 'flight') s.flight.landAt(l)
    else s.flight.takeOff(s.loco.perch ? 'drop' : 'ground', l, null)
  }) },
  LandPerch: { label: 'Land on a perch', where: 'any', make: (s) => toPerch(s) },
  Regrip: { label: 'Regrip', where: 'any', make: (s) => { const f = s.loco.feet; return { update: (t) => {
    const side: Side = t < 0.42 ? 'L' : 'R', k = side === 'L' ? 1 : -1, u = t % 0.42, foot = f[side]
    s.loco.stance.side = -k * 0.004 * hill(u, 0.12, 0.16, 0.12)
    if (u > 0.11 && u < 0.24) { if (foot.planted) s.loco.release(side); foot.local.y += 0.00045 * SIZE; foot.spread = 0.8; foot.curl = 0.1 } else { s.loco.replant('L'); s.loco.replant('R') }
    foot.grip = 0.3 + 0.7 * step(0.26, 0.4, u)
    return t > 0.84
  }, end: () => { s.loco.replant('L'); s.loco.replant('R') } } } },
  FoldWings: { label: 'Refold wings', where: 'any', make: (s) => wait(1.1, (t) => { const twig = s.loco.perch, k = hill(t, 0.16, 0.05, 0.5) * (twig ? 1 : 0.2); s.anim.both('fold', 1 - 0.42 * k, 18); s.anim.both('elbow', 0.4 * k, 18); s.anim.both('wrist', 0.42 * k, 18); s.anim.both('elevation', (twig ? 0.3 : 1) * hill(t, 0.2, 0.1, 0.35), 18); s.anim.add('fluffBack', 0.25 * hill(t - 0.5, 0.15, 0.1, 0.3)) }) },
  FanTail: { label: 'Fan tail', where: 'any', make: (s) => wait(1.3, (t) => { s.anim.set('tailSpread', hill(t, 0.22, 0.45, 0.45), 26); s.anim.add('tailPitch', 0.1 * hill(t, 0.22, 0.4, 0.4)) }) },
  Ruffle: { label: 'Ruffle', where: 'any', make: (s) => wait(1.5, (t) => { const k = hill(t, 0.35, 0.3, 0.7); for (const n of ['fluffNeck', 'fluffBack', 'fluffBreast', 'fluffFlank', 'fluffBelly', 'fluffRump', 'fluffHead'] as const) s.anim.set(n, 0.85 * k, 9); s.anim.set('ruffle', 0.55 * hill(t - 0.3, 0.12, 0.2, 0.3)); s.anim.both('elevation', 0.08 * k) }) },
  FluffUp: { label: 'Fluff up', where: 'any', make: (s) => { s.setFluff(0.95); return wait(2.2) } },
  SleekDown: { label: 'Sleek down', where: 'any', make: (s) => { s.setFluff(-0.6); return wait(1.4) } },
  PreenChest: { label: 'Preen chest', where: 'any', make: preenChest },
  PreenWing: { label: 'Preen wing', where: 'any', make: preenWing },
  ScratchHead: { label: 'Scratch head', where: 'any', make: scratchHead },
  StretchWingLeg: { label: 'Stretch wing and leg', where: 'any', make: stretch },
  ShakeBody: { label: 'Shake body', where: 'any', make: (s) => shake(s) },
  WaterBathe: { label: 'Water bath', where: 'ground', make: waterBathe },
  Doze: { label: 'Doze', where: 'any', make: (s) => doze(s, 7) },
  Sleep: { label: 'Sleep', where: 'any', make: sleep },
  WakeUp: { label: 'Wake up', where: 'any', make: (s) => { s.wake = false; s.setFluff(null); return chain(() => ({ update: (t) => t >= 0.5 && !s.anim.tuck }), () => shake(s), () => glance(s, [[0.6, 0, 0, 0.4], [-0.5, 0, 0, 0.4]])) } },
} satisfies Record<string, ActionSpec> // prettier-ignore
export type ActionName = keyof typeof ACTIONS
export const ACTION_NAMES = Object.keys(ACTIONS) as ActionName[]

/**
 * The opening sequence: a glance at the viewer, a search of the bark, a while upside down, a call to the others,
 * a drink at the icicle, and then the flock gathers into a row
 */
export function opening(s: Enaga, o: { viewer: () => Vector3; gather: () => void }): Act {
  let done = false
  return chain(
    () => wait(0.4),
    () => {
      s.anim.state = 'curious'
      s.anim.gaze.look(o.viewer(), 'bill')
      return {
        ...wait(1.5, (t) => s.anim.set('headRoll', 0.34 * hill(t - 0.3, 0.12, 0.7, 0.16))),
        end: () => {
          s.anim.gaze.look(null)
          s.anim.state = 'normal'
        },
      }
    },
    () => flickTail(s),
    () => glean(s),
    () => sidle(s, 0.03),
    () => hang(s),
    () => wait(0.4),
    () => calling(s, 'contact'),
    () => (s.nearestDrip() ? sipSap(s) : wait(0)),
    () => wait(0.5),
    () =>
      wait(0.05, () => {
        if (!done) o.gather()
        done = true
      }),
  )
}
