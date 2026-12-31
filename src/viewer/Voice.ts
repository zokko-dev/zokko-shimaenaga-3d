import { synthesize, type Call } from '../enaga/EnagaVoice.ts'
import { Rng } from '../enaga/math.ts'

/** Plays the calls. Each one is computed on the spot, so a flock never repeats the same sound. */
export class Voice {
  private context: AudioContext | null = null
  private out: GainNode | null = null
  volume = 0.5
  muted = false
  private readonly rng = new Rng((Math.random() * 2 ** 31) | 0)

  /** The latest call that came before audio was running, and when. The first tap on a phone is often the Call button itself. */
  private missed: { play: () => void; at: number } | null = null

  /** Sets up audio after the first user input, because browsers block autoplay */
  unlock(): void {
    const c = this.context
    if (c) {
      // Safari also has an "interrupted" state, after the screen was locked or another app was used
      if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {})
      return
    }
    try {
      this.context = new AudioContext()
      this.context.onstatechange = () => {
        const m = this.missed
        if (this.context?.state !== 'running' || !m) return
        this.missed = null
        if (performance.now() - m.at < 1000) m.play()
      }
      this.out = this.context.createGain()
      this.out.connect(this.context.destination)
      this.apply()
    } catch {
      // Where audio is not available, carry on without sound
    }
  }
  apply(): void {
    // The calls sit where the ear is keen, so they are kept soft
    if (this.out && this.context) this.out.gain.setTargetAtTime(this.muted ? 0 : this.volume * 0.32, this.context.currentTime, 0.02)
  }
  /** pan runs from -1 (left) to 1 (right). near is 1 for the bird in front of the camera and falls with distance. */
  play(call: Call, pan = 0, near = 1): void {
    const { context: c, out } = this
    if (this.muted) return
    if (!c || !out || c.state !== 'running') {
      this.missed = { play: () => this.play(call, pan, near), at: performance.now() }
      return
    }
    const samples = synthesize(call, this.rng, c.sampleRate),
      buffer = c.createBuffer(1, samples.length, c.sampleRate),
      source = c.createBufferSource(),
      level = c.createGain(),
      place = c.createStereoPanner()
    buffer.copyToChannel(samples, 0)
    source.buffer = buffer
    level.gain.value = near * (0.85 + 0.15 * this.rng.next())
    place.pan.value = Math.max(-0.8, Math.min(0.8, pan))
    source.connect(level).connect(place).connect(out)
    source.start()
  }
  dispose(): void {
    void this.context?.close()
    this.context = this.out = null
  }
}
