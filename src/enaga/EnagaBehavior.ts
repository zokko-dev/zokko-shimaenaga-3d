import { Vector3 } from 'three'
import type { ActionName } from './EnagaActions.ts'
import { clamp } from './math.ts'
import type { Enaga } from './Enaga.ts'

/** What the bird wants to do next. Values run from 0 to 1 and change over time */
export interface Needs {
  hunger: number
  sleep: number
  itch: number
  restless: number
}
/** Cooldown before the same action can repeat (seconds) */
const COOL: Partial<Record<ActionName, number>> = {
  WaterBathe: 60, StretchWingLeg: 28, ScratchHead: 16, PreenChest: 9, PreenWing: 14, ShakeBody: 14, Ruffle: 10, WipeBill: 9, Hang: 7, Nibble: 11, SipSap: 26,
  Churr: 5, ContactCall: 14, Doze: 40, ShortFlight: 3, LandGround: 40, FanTail: 14, FoldWings: 9, LookUp: 7, TiltHead: 4, FlickTail: 2.5, Glean: 0.2,
} // prettier-ignore

const _v = new Vector3()

/**
 * Picks the next possible action based on support, distance to food, alertness, sleepiness, wetness and the previous action.
 * Tuned to the restlessness of a winter flock: a second or two in each place, much of it upside down.
 */
export class EnagaBehavior {
  enabled = true
  readonly needs: Needs = { hunger: 0.6, sleep: 0.05, itch: 0.2, restless: 0.3 }
  private readonly last = new Map<ActionName, number>()
  private pause = 1.2
  private previous: ActionName | null = null
  /** Fear left over from a noise. Closer noises raise it more, and it takes a while to fade */
  fear = 0
  private flee = -1
  constructor(private readonly s: Enaga) {}

  /** Called when the bird hears a noise. It flies off if the noise is close, or stops to check if it is far */
  hear(point: Vector3, loud = 1): void {
    const { s } = this,
      d = _v.subVectors(point, s.loco.pos).length(),
      level = clamp((loud * 0.7) / Math.max(0.25, d))
    this.fear = Math.max(this.fear, level)
    if (level < 0.12) {
      s.anim.gaze.look(point, 'eye')
      this.pause = Math.max(this.pause, 0.8)
      return
    }
    // Interrupt foraging or whatever it is doing, straighten up and freeze
    if (s.loco.mode !== 'flight' && !s.flight.active) s.stop()
    s.anim.state = 'alert'
    s.anim.gaze.look(point, 'eye')
    this.pause = 1.1 + 1.4 * level
    if (level > 0.62 && s.loco.mode !== 'flight') this.flee = s.rng.range(0.1, 0.32)
  }

  update(dt: number): void {
    const { s, needs } = this
    this.fear *= Math.exp(-dt / 5)
    if (this.flee >= 0 && (this.flee -= dt) < 0) {
      s.play('EscapeFlight')
      return
    }
    const busy = s.busy
    // Eight grams burn fast. A long-tailed tit in winter eats nearly without a break
    needs.hunger = clamp(needs.hunger + dt * 0.022)
    needs.sleep = clamp(needs.sleep + dt * (this.fear > 0.2 ? -0.02 : 0.0016))
    needs.itch = clamp(needs.itch + dt * (0.009 + 0.05 * s.anim.wet))
    needs.restless = clamp(needs.restless + dt * 0.07)
    if (busy || !this.enabled) return
    this.pause -= dt * (0.5 + 0.8 * s.anim.mood.alert)
    if (this.pause > 0) return
    if (s.anim.state === 'alert' && this.fear < 0.15) {
      s.anim.state = 'normal'
      s.anim.gaze.look(null)
    }
    const next = this.choose()
    if (next) {
      this.last.set(next, s.time)
      this.previous = next
      s.play(next)
    }
    // Hardly ever still
    this.pause = s.rng.next() < 0.62 ? s.rng.range(0.03, 0.22) : s.rng.range(0.25, 1.4)
  }

  /** Lists the possible actions with their weights */
  candidates(): [ActionName, number][] {
    const { s, needs } = this,
      ground = !s.loco.perch,
      calm = 1 - this.fear,
      wet = s.anim.wet,
      prey = ground ? s.nearestPrey(0.7) : null,
      out: [ActionName, number][] = [],
      add = (n: ActionName, w: number) => {
        if (w <= 0) return
        const since = s.time - (this.last.get(n) ?? -1e9),
          cool = COOL[n] ?? 2
        // Make the previous action less likely, and leave out actions still in cooldown
        if (since < cool) return
        out.push([n, w * (n === this.previous ? 0.3 : 1)])
      }
    add('LookAround', 0.4 + this.fear)
    add('TiltHead', 0.35)
    add('LookUp', 0.18)
    add('Churr', 0.35 * calm)
    add('ContactCall', 0.16 * calm)
    add('FlickTail', 0.4)
    add('Alert', this.fear * 1.6)
    if (ground) {
      // Down on the snow only for a moment, to pick something up or to bathe
      add('Forage', (prey ? 1.2 : 0.2) * (0.3 + needs.hunger) * calm)
      add('Peck', prey ? 0.8 * needs.hunger * calm : 0)
      add('Hop', 0.6)
      add('HopSeries', 0.3)
      add('TurnHopLeft', 0.24)
      add('TurnHopRight', 0.24)
      add('WaterBathe', s.zoneNear('water', 0.9) ? 0.4 * calm * (wet < 0.2 ? 1 : 0) : 0)
    } else {
      // Always working over the twigs: bark, buds, and again and again the underside
      add('Glean', (1.6 + 2.6 * needs.hunger) * calm)
      add('Hang', (0.7 + 1.1 * needs.hunger) * calm)
      add('Nibble', 0.3 * calm)
      add('Sidle', 1.0)
      add('WipeBill', 0.3)
      add('SipSap', s.nearestDrip(1.3) ? 0.9 * calm : 0)
      add('LandGround', s.crowd ? 0.05 : 0.1 * needs.hunger + 0.1 * needs.restless)
      add('Regrip', 0.2)
    }
    add('ShortFlight', s.world.perches.length ? 1.5 + 3.2 * needs.restless + (ground ? 1.2 : 0) + this.fear * 0.8 : 0)
    add('PreenChest', (0.12 + 0.8 * needs.itch + wet) * calm)
    add('PreenWing', (0.1 + 0.7 * needs.itch + wet) * calm)
    add('ScratchHead', 0.45 * needs.itch * calm)
    add('ShakeBody', 0.14 + wet * 1.6)
    add('Ruffle', 0.26)
    add('FoldWings', 0.14)
    add('FanTail', 0.08)
    add('StretchWingLeg', (0.12 + 0.4 * needs.sleep) * calm)
    add('Doze', needs.sleep > 0.4 && calm > 0.8 && !s.crowd ? needs.sleep * (ground ? 0 : 0.6) : 0)
    return out
  }
  private choose(): ActionName | undefined {
    const { needs } = this,
      n = this.s.rng.pick(this.candidates())
    if (n === 'Forage' || n === 'Peck' || n === 'Glean' || n === 'SipSap') needs.hunger = Math.max(0, needs.hunger - 0.08)
    if (n === 'PreenChest' || n === 'PreenWing' || n === 'ScratchHead') needs.itch = Math.max(0, needs.itch - 0.4)
    if (n === 'ShortFlight' || n === 'LandGround') needs.restless = 0
    if (n === 'Doze') needs.sleep = Math.max(0, needs.sleep - 0.3)
    return n
  }
  reset(): void {
    Object.assign(this.needs, { hunger: 0.6, sleep: 0.05, itch: 0.2, restless: 0.3 })
    this.last.clear()
    this.pause = 1.2
    this.previous = null
    this.fear = 0
    this.flee = -1
  }
}
