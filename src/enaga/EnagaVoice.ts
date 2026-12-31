import { clamp, lerp, step, type Rng } from './math.ts'

/**
 * The calls of a long-tailed tit, computed sample by sample. There are no recordings.
 * The first two follow published measurements, the other two written descriptions.
 *
 * contact: "tsirr-tsirr-tsirr" (シー・シー・シー). Usually three syllables of about 0.15 s. Each jumps to 7.3 kHz and sinks, the last one to 6.5 kHz.
 *          Carries far. Keeps a moving flock together, and is what a lost bird gives.
 * churr:   "tserrr" (ジュリリ). About 0.23 s, starting at 8.3 kHz and falling, broken into a fast rattle.
 * tick:    "tsup" (チュッ). The soft, short note that foraging birds give all the time.
 * alarm:   "tsiririri" (チリリリ). A long rapid trill that drops in pitch toward the end.
 *
 * Bot et al. 2012, Dutch Birding 34: 151-159 (lengths and pitches of the first two), Akatsuka 2012, Bird Research News 9-7 (the others).
 */
export type Call = 'contact' | 'churr' | 'tick' | 'alarm'

/** One continuous note: pitch in Hz and loudness as functions of the time since it began */
interface Note {
  at: number
  length: number
  pitch: (t: number) => number
  level: (t: number) => number
}
const swell = (t: number, length: number, up: number, down: number) => step(0, up, t) * (1 - step(length - down, length, t))

function notes(call: Call, rng: Rng): Note[] {
  const bird = rng.range(0.98, 1.02)
  if (call === 'contact') {
    const n = rng.pick([
        [2, 0.12],
        [3, 0.74],
        [4, 0.14],
      ])!,
      list: Note[] = []
    let at = 0
    for (let i = 0; i < n; i++) {
      const length = 0.15 * rng.range(0.94, 1.08),
        top = 7300 * bird * rng.range(0.99, 1.01),
        end = lerp(6850, 6500, n > 1 ? i / (n - 1) : 1) * bird,
        wave = rng.range(38, 46)
      list.push({
        at,
        length,
        // A sharp rise, then a slow sink with a fine tremble
        pitch: (t) =>
          lerp(5900 * bird, lerp(top, end, Math.pow(clamp((t - 0.012) / (length - 0.012)), 1.2)), step(0, 0.014, t)) +
          130 * Math.sin(2 * Math.PI * wave * t),
        level: (t) =>
          swell(t, length, 0.012, 0.05) * lerp(0.72, 1, i / Math.max(1, n - 1)) * (0.86 + 0.14 * Math.sin(2 * Math.PI * wave * t)),
      })
      at += length + rng.range(0.025, 0.05)
    }
    return list
  }
  if (call === 'tick') {
    const length = rng.range(0.022, 0.034)
    return [{ at: 0, length, pitch: (t) => bird * lerp(7000, 4600, t / length), level: (t) => 0.5 * swell(t, length, 0.003, 0.018) }]
  }
  // Rattles: a row of quick downward strokes, each a few hundredths of a second long
  const alarm = call === 'alarm',
    total = alarm ? rng.range(0.75, 1.1) : 0.23 * rng.range(0.92, 1.1),
    beat = alarm ? rng.range(23, 26) : rng.range(29, 33),
    n = Math.round(total * beat),
    length = 0.86 / beat
  return Array.from({ length: n }, (_, i) => {
    const u = i / Math.max(1, n - 1),
      top = (alarm ? lerp(8000, 6700, Math.pow(u, 2.2)) : lerp(8300, 6700, u)) * bird,
      depth = alarm ? 1300 : lerp(3300, 3600, u)
    return {
      at: i / beat,
      length,
      pitch: (t: number) => top - depth * Math.pow(t / length, 0.8),
      level: (t: number) => swell(t, length, 0.003, length * 0.55) * (alarm ? step(-0.1, 0.12, u) * (1 - 0.5 * u) : lerp(1, 0.6, u)),
    }
  })
}

/** Renders a call as mono samples between -1 and 1. No two calls are quite the same */
export function synthesize(call: Call, rng: Rng, rate = 44100): Float32Array<ArrayBuffer> {
  const list = notes(call, rng),
    out = new Float32Array(Math.ceil((Math.max(...list.map((n) => n.at + n.length)) + 0.01) * rate))
  for (const n of list) {
    let phase = 0
    for (let i = 0; i < n.length * rate; i++) {
      const t = i / rate,
        k = Math.floor(n.at * rate) + i
      phase += (2 * Math.PI * n.pitch(t)) / rate
      if (k < out.length) out[k] += n.level(t) * (0.82 * Math.sin(phase) + 0.07 * Math.sin(2 * phase + 0.4))
    }
  }
  return out
}
