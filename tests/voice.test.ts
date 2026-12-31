import { describe, expect, it } from 'vitest'
import { synthesize, type Call } from '../src/enaga/EnagaVoice.ts'
import { Rng } from '../src/enaga/math.ts'

const RATE = 44100
/** Pitch (Hz) of a short stretch, from the spacing of its zero crossings. null where it is silent */
const pitch = (x: Float32Array, at: number, span = 0.006): number | null => {
  const from = Math.floor(at * RATE),
    to = Math.min(x.length, from + Math.floor(span * RATE))
  let first = -1,
    last = -1,
    n = 0,
    loud = 0
  for (let i = from + 1; i < to; i++) {
    loud = Math.max(loud, Math.abs(x[i]))
    if (x[i - 1] < 0 && x[i] >= 0) {
      const t = i - 1 + x[i - 1] / (x[i - 1] - x[i])
      if (first < 0) first = t
      last = t
      n++
    }
  }
  return loud < 0.05 || n < 3 ? null : ((n - 1) * RATE) / (last - first)
}
const make = (c: Call, seed = 1) => synthesize(c, new Rng(seed), RATE)

describe('calls', () => {
  it('stay within range and end in silence', () => {
    for (const c of ['contact', 'churr', 'tick', 'alarm'] as const)
      for (let seed = 1; seed < 9; seed++) {
        const x = make(c, seed)
        for (const v of x) if (!(Math.abs(v) <= 1)) throw new Error(`${c}: ${v}`)
        expect(Math.abs(x[x.length - 1])).toBeLessThan(0.01)
      }
  })
  it('the contact call is mostly three syllables of about 0.15 s that sink from about 7.3 to 6.5 kHz', () => {
    const counts: number[] = []
    for (let seed = 1; seed < 30; seed++) {
      const x = make('contact', seed)
      let n = 0,
        on = false,
        since = 0
      const lengths: number[] = []
      const all: number[] = []
      for (let t = 0; t < x.length / RATE; t += 0.004) {
        const p = pitch(x, t)
        if (p && !on) {
          n++
          since = t
        } else if (!p && on) lengths.push(t - since)
        on = !!p
        if (p) all.push(p)
      }
      counts.push(n)
      for (const l of lengths) {
        expect(l, 'length of a syllable (s)').toBeGreaterThan(0.1)
        expect(l, 'length of a syllable (s)').toBeLessThan(0.18)
      }
      expect(Math.max(...all)).toBeGreaterThan(7000)
      expect(Math.max(...all)).toBeLessThan(7800)
      const end = all.slice(-6).reduce((a, b) => a + b, 0) / 6
      expect(end).toBeGreaterThan(6200)
      expect(end).toBeLessThan(6900)
    }
    expect(counts.filter((n) => n === 3).length / counts.length).toBeGreaterThan(0.5)
  })
  it('the alarm is a long trill that starts high and drops toward the end', () => {
    for (let seed = 1; seed < 9; seed++) {
      const x = make('alarm', seed),
        all: number[] = []
      for (let t = 0; t < x.length / RATE; t += 0.004) {
        const p = pitch(x, t, 0.004)
        if (p) all.push(p)
      }
      const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
      expect(x.length / RATE).toBeGreaterThan(0.7)
      expect(x.length / RATE).toBeLessThan(1.15)
      expect(all[0]).toBeGreaterThan(7000)
      expect(mean(all.slice(-8))).toBeLessThan(mean(all.slice(0, 8)) - 300)
    }
  })
  it('the churr lasts about 0.23 s, starts near 8.3 kHz and falls', () => {
    for (let seed = 1; seed < 9; seed++) {
      const x = make('churr', seed)
      expect(x.length / RATE).toBeGreaterThan(0.18)
      expect(x.length / RATE).toBeLessThan(0.28)
      expect(pitch(x, 0.001, 0.003)!).toBeGreaterThan(7200)
      const late: number[] = []
      for (let t = 0.12; t < 0.2; t += 0.004) {
        const p = pitch(x, t, 0.004)
        if (p) late.push(p)
      }
      expect(Math.max(...late)).toBeLessThan(8000)
    }
  })
})
