import * as THREE from 'three'
import type { EnagaEvent, EnagaWorld, Obstacle, Perch, Prey, Zone } from '../enaga/EnagaWorld.ts'
import { clamp, lerp, Rng, step } from '../enaga/math.ts'
import { ICICLE, pineCone, TRUNKS, trunks, Twig, TWIGS, type Vec } from './Trees.ts'
import { backdrop, snowfall, snowMaterial, type Snowfall } from './Winter.ts'

const _v = new THREE.Vector3(),
  _w = new THREE.Vector3()

type Prop = 'forest' | 'snowfall' | 'perches' | 'icicle' | 'step' | 'slope' | 'platform' | 'water' | 'prey' | 'noise'
export const PROPS: Record<Prop, string> = {
  forest: 'Forest behind', snowfall: 'Falling snow', perches: 'Trees and twigs', icicle: 'Sap icicle', prey: 'Insects', water: 'Meltwater pool',
  step: 'Flat stone', slope: 'Snowdrift', platform: 'Tree stump', noise: 'Noise source',
} // prettier-ignore

/** Raised ground (m): a flat stone and a tree stump, both round, and a snowdrift */
const STONE = { x: 0.25, z: 0, r: 0.072, h: 0.0154 },
  STUMP = { x: 0.42, z: -0.22, r: 0.078, h: 0.07 },
  DRIFT = { x: 0.36, z: 0.64, r: 0.19, h: 0.05 },
  WATER = { x: -0.28, z: 0.2, r: 0.078, rim: 0.0094, floor: 0.001, level: 0.0082 }
/** Height of the snowdrift at a distance from its middle */
const drifted = (r: number) => DRIFT.h * Math.max(0, 1 - (r / DRIFT.r) ** 2) ** 2

/** Drops of water and puffs of snow */
class Particles {
  readonly points: THREE.Points
  private readonly pos: Float32Array
  private readonly vel: Float32Array
  private readonly life: Float32Array
  private readonly size: Float32Array
  private readonly color: Float32Array
  /** 1 = falls like a drop, near 0 = drifts down like powder */
  private readonly weight: Float32Array
  private next = 0
  private readonly rng = new Rng(5)
  constructor(private readonly n: number) {
    this.pos = new Float32Array(n * 3).fill(-9)
    this.vel = new Float32Array(n * 3)
    this.life = new Float32Array(n)
    this.size = new Float32Array(n)
    this.weight = new Float32Array(n)
    this.color = new Float32Array(n * 3)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3))
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1))
    g.setAttribute('color', new THREE.BufferAttribute(this.color, 3))
    g.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1))
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uScale: { value: 1000 } },
      vertexShader: `attribute float aSize; attribute float aLife; attribute vec3 color; varying vec4 vC; uniform float uScale;
        void main() { vec4 p = modelViewMatrix * vec4( position, 1. ); gl_Position = projectionMatrix * p; gl_PointSize = max( 1., aSize * uScale / -p.z ); vC = vec4( color, smoothstep( 0., .25, aLife ) ); }`,
      fragmentShader: `varying vec4 vC; void main() { vec2 q = gl_PointCoord * 2. - 1.; float r = dot( q, q ); if ( r > 1. ) discard; float h = sqrt( 1. - r );
        gl_FragColor = vec4( vC.rgb * ( .7 + .3 * h ), vC.a * smoothstep( 1., .5, r ) );
        #include <colorspace_fragment>
      }`,
    })
    this.points = new THREE.Points(g, m)
    this.points.frustumCulled = false
  }
  add(p: THREE.Vector3, spread: number, speed: number, up: number, size: number, color: Vec, count: number, weight = 1): void {
    const r = this.rng
    for (let k = 0; k < count; k++) {
      const i = (this.next = (this.next + 1) % this.n),
        a = r.next() * Math.PI * 2,
        s = speed * r.range(0.3, 1)
      this.pos.set([p.x + Math.cos(a) * spread * r.next(), p.y + r.next() * spread * 0.3, p.z + Math.sin(a) * spread * r.next()], i * 3)
      this.vel.set([Math.cos(a) * s, up * r.range(0.4, 1), Math.sin(a) * s], i * 3)
      this.life[i] = 1
      this.weight[i] = weight * r.range(0.8, 1.2)
      this.size[i] = size * r.range(0.4, 1.2)
      this.color.set(color, i * 3)
    }
  }
  update(dt: number, floor: (x: number, z: number) => number): void {
    let alive = false
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue
      alive = true
      const k = i * 3,
        w = this.weight[i]
      this.vel[k + 1] -= 9.81 * w * dt
      // Powder is slowed by the air at once
      const drag = Math.exp(-dt * lerp(7, 0.4, clamp(w)))
      for (let j = 0; j < 3; j++) {
        this.vel[k + j] *= drag
        this.pos[k + j] += this.vel[k + j] * dt
      }
      const f = floor(this.pos[k], this.pos[k + 2])
      if (this.pos[k + 1] < f) {
        this.pos[k + 1] = f
        this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0
        this.life[i] -= dt * 2.2
      } else this.life[i] -= dt * 0.35
      if (this.life[i] <= 0) this.pos[k + 1] = -9
    }
    this.points.visible = alive
    if (!alive) return
    const g = this.points.geometry
    for (const n of ['position', 'aLife', 'aSize', 'color']) g.getAttribute(n).needsUpdate = true
  }
}

/** Stage for the viewer: a clearing in a Hokkaido wood in February. Holds the world given to the birds and its visuals. */
export class Stage implements EnagaWorld {
  readonly group = new THREE.Group()
  readonly twigs: Twig[]
  perches: Perch[] = []
  prey: Prey[] = []
  zones: Zone[] = []
  obstacles: Obstacle[] = []
  drips: THREE.Vector3[] = []
  readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>
  /** A pine cone lying in the snow. Touching it makes a noise */
  readonly noise = pineCone()
  readonly marker = new THREE.Mesh(
    new THREE.RingGeometry(0.0066, 0.0082, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x9c3d2c, transparent: true, opacity: 0.85, depthTest: false }),
  )
  private readonly shown: Record<Prop, boolean> = {
    forest: true,
    snowfall: true,
    perches: true,
    icicle: true,
    prey: true,
    water: true,
    step: true,
    slope: true,
    platform: true,
    noise: true,
  }
  private readonly parts = {} as Record<Prop, THREE.Object3D>
  private readonly insects: THREE.InstancedMesh
  private readonly particles = new Particles(900)
  readonly fade = { uBack: { value: new THREE.Color(0xb9c0c9) }, uLight: { value: new THREE.Vector2(0, 1) } }
  readonly forest: ReturnType<typeof backdrop>
  private readonly flakes: Snowfall
  private readonly water: THREE.Mesh
  private readonly drop: THREE.Mesh
  /** The drop of sap growing at the tip of the icicle (0 to 1) */
  private swell = 0.5
  private readonly rng = new Rng(77)
  private readonly gone = new Map<Prey, number>()
  private clock = 0

  constructor() {
    const g = this.group,
      add = (n: Prop, o: THREE.Object3D) => {
        this.parts[n] = o
        g.add(o)
      },
      snow = snowMaterial()
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), snowMaterial(undefined, this.fade))
    this.ground.receiveShadow = true
    g.add(this.ground)
    this.forest = backdrop()
    add('forest', this.forest.mesh)
    this.flakes = snowfall(520)
    add('snowfall', this.flakes.points)

    this.twigs = TWIGS.map((t) => new Twig(...t))
    const trees = new THREE.Group()
    trees.add(...this.twigs.map((t) => t.group), ...trunks())
    add('perches', trees)

    // Icicle of frozen sap: rippled, faintly amber, with a drop at its tip
    const ice = new THREE.Group(),
      outline = Array.from({ length: 34 }, (_, i) => {
        const u = i / 33
        return new THREE.Vector2(
          Math.max(0.0002, 0.0052 * Math.pow(1 - u, 0.72) * (1 + 0.09 * Math.sin(u * 44)) + 0.0005 * (1 - u)),
          -u * ICICLE.length,
        )
      }),
      clear = new THREE.MeshPhysicalMaterial({
        color: 0xe9dcc0,
        roughness: 0.08,
        transparent: true,
        opacity: 0.46,
        ior: 1.31,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    const cone = new THREE.Mesh(new THREE.LatheGeometry(outline.reverse(), 28), clear)
    cone.castShadow = true
    this.drop = new THREE.Mesh(new THREE.SphereGeometry(0.0013, 18, 14), clear)
    this.drop.position.y = -ICICLE.length - 0.0004
    cone.renderOrder = this.drop.renderOrder = 2
    ice.add(cone, this.drop)
    ice.position.set(ICICLE.x, ICICLE.y, ICICLE.z)
    add('icicle', ice)

    // Everything round is turned on a lathe. The outline runs from the middle of the top down to the ground
    const turned = (outline: readonly (readonly [number, number])[], x: number, z: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r, y)).reverse(), 56), m)
      mesh.position.set(x, 0, z)
      mesh.castShadow = mesh.receiveShadow = true
      return mesh
    }
    const rounded = (r: number, h: number, edge: number): [number, number][] =>
      [[0, h], ...Array.from({ length: 7 }, (_, i): [number, number] => [r - edge + edge * Math.sin((i / 6) * (Math.PI / 2)), h - edge + edge * Math.cos((i / 6) * (Math.PI / 2))])] // prettier-ignore
    add('step', turned([...rounded(STONE.r, STONE.h, 0.006), [STONE.r + 0.002, 0]], STONE.x, STONE.z, snow))
    const stump = new THREE.Group(),
      wood = new THREE.MeshStandardMaterial({ color: 0x6b5c4e, roughness: 0.95 })
    stump.add(
      turned([[STUMP.r - 0.004, STUMP.h - 0.012], [STUMP.r - 0.003, 0.02], [STUMP.r + 0.012, 0]], STUMP.x, STUMP.z, wood), // prettier-ignore
      turned([...rounded(STUMP.r, STUMP.h, 0.009), [STUMP.r - 0.004, STUMP.h - 0.018]], STUMP.x, STUMP.z, snow),
    )
    add('platform', stump)
    add('slope', turned(Array.from({ length: 25 }, (_, i) => [(i / 24) * DRIFT.r, drifted((i / 24) * DRIFT.r)] as const), DRIFT.x, DRIFT.z, snow)) // prettier-ignore

    // A pool of meltwater with an icy rim
    const pool = new THREE.Group(),
      profile = [[0, WATER.floor], [WATER.r - 0.01, WATER.floor], [WATER.r - 0.002, WATER.rim - 0.002], [WATER.r + 0.002, WATER.rim], [WATER.r + 0.012, WATER.rim * 0.6], [WATER.r + 0.026, -0.0005]].map(([x, y]) => new THREE.Vector2(x, y)) // prettier-ignore
    const rim = new THREE.Mesh(new THREE.LatheGeometry(profile, 72), snow)
    rim.receiveShadow = true
    this.water = new THREE.Mesh(
      new THREE.CircleGeometry(WATER.r - 0.003, 64).rotateX(-Math.PI / 2),
      new THREE.MeshPhysicalMaterial({ color: 0x2f4650, roughness: 0.05, transparent: true, opacity: 0.62, ior: 1.33, depthWrite: false }),
    )
    this.water.position.y = WATER.level
    this.water.renderOrder = 1
    this.ripple(this.water.material as THREE.MeshPhysicalMaterial)
    pool.add(rim, this.water)
    pool.position.set(WATER.x, 0, WATER.z)
    add('water', pool)

    // Insects: a dark body about 1.6 mm long
    const bug = new THREE.SphereGeometry(1, 12, 8).scale(0.0004, 0.00036, 0.0008)
    this.insects = new THREE.InstancedMesh(bug, new THREE.MeshStandardMaterial({ roughness: 0.42 }), 96)
    for (let i = 0; i < 96; i++) this.insects.setColorAt(i, BUG)
    this.insects.castShadow = this.insects.receiveShadow = true
    this.insects.frustumCulled = false
    add('prey', this.insects)
    this.noise.position.set(-0.42, 0.008, 0.46)
    this.noise.userData.noise = true
    add('noise', this.noise)
    this.marker.visible = false
    this.marker.renderOrder = 9
    g.add(this.marker, this.particles.points)
    this.scatter()
    this.refresh()
  }

  /** Lays out the insects again. The first one goes where two hops reach it. */
  scatter(seed = 11): void {
    const r = new Rng(seed)
    this.gone.clear()
    this.prey = [{ id: 0, position: new THREE.Vector3(0.003, 0.0006, 0.104), state: 'ground' }]
    for (let i = 1; i < 9; i++) {
      const a = r.next() * Math.PI * 2,
        d = r.range(0.08, 0.25),
        x = Math.sin(a) * d,
        z = Math.cos(a) * d + 0.04
      this.prey.push({ id: i, position: new THREE.Vector3(x, this.height(x, z) + 0.0006, z), state: 'ground' })
    }
    for (const t of this.twigs)
      for (let k = 0; k < 4; k++) {
        const p: Prey = { id: this.prey.length, position: new THREE.Vector3(), perch: t, along: r.range(0.06, 0.94), state: 'ground' }
        this.settle(p, r)
        this.prey.push(p)
      }
    for (const t of this.twigs) t.forget()
  }
  /** Sets an insect somewhere on the bark of its twig */
  private settle(p: Prey, r: Rng): void {
    const t = p.perch as Twig,
      d = _v.subVectors(t.b, t.a).normalize(),
      side = new THREE.Vector3(d.z, 0, -d.x).normalize(),
      up = new THREE.Vector3().crossVectors(side, d),
      // Mostly on the sides and the underside, where birds that cannot hang do not get at them
      a = r.range(-2.4, 2.4)
    if (up.y < 0) up.negate()
    p.along = r.range(0.06, 0.94)
    p.position
      .lerpVectors(t.a, t.b, p.along)
      .addScaledVector(up, Math.cos(a) * (t.radius + 0.0002))
      .addScaledVector(side, Math.sin(a) * (t.radius + 0.0002))
  }
  show(p: Prop, on: boolean): void {
    this.shown[p] = on
    this.refresh()
  }
  isShown(p: Prop): boolean {
    return this.shown[p]
  }
  private refresh(): void {
    for (const [n, o] of Object.entries(this.parts)) o.visible = this.shown[n as Prop]
    this.perches = this.shown.perches ? this.twigs : []
    this.zones = []
    if (this.shown.water) this.zones.push({ kind: 'water', center: new THREE.Vector3(WATER.x, 0, WATER.z), radius: WATER.r })
    this.drips = this.shown.icicle ? [new THREE.Vector3(ICICLE.x, ICICLE.y - ICICLE.length - 0.0012, ICICLE.z)] : []
    this.obstacles = this.shown.platform ? [{ center: new THREE.Vector3(STUMP.x, 0.02, STUMP.z), radius: STUMP.r }] : []
    if (this.shown.perches)
      for (const t of TRUNKS)
        for (let y = 0.05; y < 1; y += 0.09)
          this.obstacles.push({
            center: new THREE.Vector3(lerp(t.foot[0], t.top[0], y / 1.7), y, lerp(t.foot[2], t.top[2], y / 1.7)),
            radius: t.r[0],
            tall: true,
          })
  }

  height(x: number, z: number): number {
    const s = this.shown,
      from = (o: { x: number; z: number }) => Math.hypot(x - o.x, z - o.z)
    let h = 0
    if (s.step && from(STONE) < STONE.r) h = STONE.h
    if (s.platform && from(STUMP) < STUMP.r) h = STUMP.h
    if (s.slope) h = Math.max(h, drifted(from(DRIFT)))
    // Away from the pool the height does not change, so there is no need to compute the distance
    if (s.water && Math.abs(x - WATER.x) < WATER.r + 0.026 && Math.abs(z - WATER.z) < WATER.r + 0.026) {
      const r = Math.hypot(x - WATER.x, z - WATER.z)
      if (r < WATER.r - 0.01) h = Math.max(h, WATER.floor)
      else if (r < WATER.r + 0.002) h = Math.max(h, WATER.floor + (WATER.rim - WATER.floor) * step(WATER.r - 0.01, WATER.r, r))
      else if (r < WATER.r + 0.026) h = Math.max(h, WATER.rim * (1 - step(WATER.r + 0.002, WATER.r + 0.026, r)))
    }
    return h
  }
  normal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.shown.slope || Math.hypot(x - DRIFT.x, z - DRIFT.z) > DRIFT.r) return out.set(0, 1, 0)
    const e = 0.003
    return out.set(this.height(x - e, z) - this.height(x + e, z), 2 * e, this.height(x, z - e) - this.height(x, z + e)).normalize()
  }

  /** Sways the twigs, shakes snow loose and splashes water in response to what the birds do */
  hear(e: EnagaEvent, perch: Perch | null, at: THREE.Vector3): void {
    if (e.type === 'touchdown' && perch) {
      const t = perch as Twig,
        hard = clamp(e.speed * 1.9, 0.2, 1.4)
      t.hit(e.time, hard)
      // Powder comes down from the inner part of the branch
      this.particles.add(_w.lerpVectors(t.a, at, 0.2 * this.rng.next()), 0.03, 0.06, 0.02, 0.0011, SNOW, Math.round(10 * hard), 0.06)
      this.particles.add(_w.copy(at).setY(at.y - 0.026), 0.012, 0.05, 0.01, 0.0009, SNOW, 4, 0.08)
    } else if (e.type === 'touchdown' || e.type === 'hop') {
      if (at.y < 0.12 && !perch)
        this.particles.add(_w.set(at.x, this.height(at.x, at.z) + 0.001, at.z), 0.012, 0.16, 0.16, 0.0009, SNOW, 6, 0.3)
    } else if (e.type === 'splash')
      this.particles.add(_v.copy(e.position).setY(WATER.level), 0.022, 0.34 * e.strength, 0.8 * e.strength, 0.0016, DROP, 9)
    else if (e.type === 'shake' && e.strength > 0.1)
      this.particles.add(e.position, 0.015, 0.65, 0.4, 0.0013, DROP, Math.round(14 * e.strength))
    else if (e.type === 'sip') this.swell = 0.12
  }
  leave(perch: Perch | null, time: number, at?: THREE.Vector3): void {
    if (!perch) return
    ;(perch as Twig).hit(time, 0.8)
    if (at) this.particles.add(_w.copy(at).setY(at.y - 0.028), 0.014, 0.08, 0.02, 0.001, SNOW, 7, 0.07)
  }

  private readonly m = new THREE.Matrix4()
  private readonly q = new THREE.Quaternion()
  private readonly one = new THREE.Vector3(1, 1, 1)
  update(dt: number, time: number, headQuat: THREE.Quaternion, camera?: THREE.Camera): void {
    this.clock += dt
    for (const t of this.twigs) t.update(time)
    this.prey.forEach((s, i) => {
      if (i >= 96) return
      // A while after one is eaten, another crawls out of a crevice
      if (s.state === 'eaten' && dt > 0) {
        const at = this.gone.get(s)
        if (at === undefined) this.gone.set(s, this.clock + this.rng.range(18, 45))
        else if (this.clock > at && s.perch) {
          this.gone.delete(s)
          this.settle(s, this.rng)
          s.state = 'ground'
        }
      }
      if (s.perch && s.state === 'ground') this.q.setFromUnitVectors(_v.set(0, 0, 1), _w.subVectors(s.perch.b, s.perch.a).normalize())
      else this.q.setFromAxisAngle(_v.set(0, 1, 0), i * 2.4)
      if (s.state === 'bill') this.q.copy(headQuat).multiply(_turn)
      _v.copy(s.position)
      if (s.perch && s.state === 'ground') _v.add(s.perch.offset(time, _w))
      this.m.compose(
        _v,
        this.q,
        s.state === 'eaten' || (s.perch && s.state === 'ground' && !this.shown.perches) ? _none : s.larva ? _long : this.one,
      )
      this.insects.setMatrixAt(i, this.m)
      // Only what the bird is given is a caterpillar, and that comes last in the list
      if (s.larva) this.insects.setColorAt(i, LARVA)
    })
    this.insects.count = Math.min(96, this.prey.length)
    this.insects.instanceMatrix.needsUpdate = true
    if (this.prey.some((s) => s.larva)) this.insects.instanceColor!.needsUpdate = true
    this.swell = Math.min(1, this.swell + dt * 0.35)
    this.drop.scale.setScalar(0.35 + 0.65 * this.swell)
    if (dt > 0) this.particles.update(Math.min(dt, 0.05), (x, z) => this.height(x, z))
    this.time.value = time
    this.flakes.update(this.clock, camera)
    this.forest.follow(camera)
  }
  setPixelScale(v: number): void {
    ;(this.particles.points.material as THREE.ShaderMaterial).uniforms.uScale.value = v
    this.flakes.scale(v)
  }

  private readonly time = { value: 0 }
  private ripple(m: THREE.MeshPhysicalMaterial): void {
    m.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.time
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position.xz;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vW; uniform float uTime;').replace(
        '#include <normal_fragment_maps>',
        `vec2 w = vW * 200.; float t = uTime;
          vec2 d = vec2( cos( w.x + w.y * .6 + t * 5. ) + .6 * cos( w.x * 2.3 - t * 7. ), cos( w.y * 1.1 - w.x * .4 + t * 4.3 ) + .5 * sin( w.y * 2.1 + t * 6. ) ) * .018;
          normal = normalize( normal + ( viewMatrix * vec4( d.x, 0., d.y, 0. ) ).xyz );`,
      )
    }
  }
}
const SNOW: Vec = [0.86, 0.9, 0.96],
  DROP: Vec = [0.72, 0.8, 0.83],
  _turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.2),
  _none = new THREE.Vector3(1e-6, 1e-6, 1e-6),
  // A caterpillar about 4.5 mm long, drawn with the same mesh as the insects
  _long = new THREE.Vector3(1.7, 1.8, 2.8),
  BUG = new THREE.Color(0x4a3a2c),
  LARVA = new THREE.Color(0xa8ad62)
export type { Prop }
