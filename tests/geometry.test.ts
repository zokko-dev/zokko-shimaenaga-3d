import { Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BONE, DIM, FLIGHT, PLUMAGE, QUALITY, SIZE, TOES } from '../src/enaga/EnagaConfig.ts'
import { EnagaModel } from '../src/enaga/EnagaModel.ts'
import { EnagaPosture } from '../src/enaga/EnagaPosture.ts'
import { C, makePose, type Channel, type Pose } from '../src/enaga/EnagaPose.ts'
import { lookAt, marks } from '../src/enaga/EnagaPlumage.ts'
import { body, EYE, fromSide } from '../src/enaga/EnagaShape.ts'
import { BILL_TIP, buildParts } from '../src/enaga/EnagaParts.ts'

const model = new EnagaModel('low'),
  posture = new EnagaPosture(model),
  { rig } = model,
  ground = { distance: (p: Vector3) => p.y }

function stand(o: Partial<Record<Channel, number>> = {}): Pose {
  const p = makePose()
  p[C.y] = 0.0394 * SIZE
  for (const s of ['L', 'R'] as const) {
    p[C[`footX${s}`]] = (s === 'L' ? 1 : -1) * 0.0088 * SIZE
    p[C[`footY${s}`]] = 0.0019 * SIZE
    p[C[`footZ${s}`]] = 0.0048 * SIZE
  }
  for (const [k, v] of Object.entries(o)) p[C[k as Channel]] = v
  return p
}
const spread = (o: Partial<Record<Channel, number>> = {}) => stand({ foldL: 0, foldR: 0, elbowL: 1, elbowR: 1, wristL: 1, wristR: 1, ...o })
const solve = (p: Pose) => {
  posture.solve(p, { L: ground, R: ground }, 0)
  model.group.updateMatrixWorld(true)
}
const at = (name: string) => rig.bones[rig.id(name)].getWorldPosition(new Vector3()).multiplyScalar(1000)
/** Feather tip position (real mm), measured along a straight shaft without the curvature */
const tip = (name: string) => {
  const f = model.feathers.find((x) => x.name === name)!,
    b = rig.bones[f.bone]
  return new Vector3(0, f.length * SIZE, 0).applyQuaternion(b.getWorldQuaternion(new Quaternion())).add(at(name))
}
const dist = (a: string, b: string) => at(a).distanceTo(at(b))

/** Poses used to check that the bones keep their lengths */
const POSES: Record<string, Pose> = {
  standing: stand(),
  fluffed: stand({ y: 0.034 * SIZE, neckY: 11, neckZ: 4.5, fluffBreast: 1, fluffBelly: 1 }),
  alert: stand({ y: 0.045 * SIZE, pitch: 0.3, neckY: 28, neckZ: 5 }),
  pecking: stand({ pitch: -0.86, y: 0.031 * SIZE, headPitch: -1.2, reach: 1, billY: 0.0007, billZ: 0.0329 }),
  'wings fully spread': spread(),
  upstroke: stand({ flap: 1, phase: 0.75, stroke: 2.5, power: 1, flex: 1 }),
  downstroke: stand({ flap: 1, phase: 0.25, stroke: 2.5, power: 1, flex: 1 }),
  'face tucked into the back': stand({ headYaw: 2.5, headPitch: -0.3 }),
}

describe('real-world dimensions', () => {
  it('wingspan and natural wing length match the reference values', () => {
    solve(spread())
    const span = Math.max(...FLIGHT.P.map((_, i) => tip(`P${i + 1}L`).x)) * 2
    expect(Math.abs(span - DIM.wingspan)).toBeLessThan(6)
    solve(stand())
    const wrist = at('handL'),
      wing = Math.max(...FLIGHT.P.map((_, i) => tip(`P${i + 1}L`).distanceTo(wrist)))
    expect(Math.abs(wing - DIM.wing)).toBeLessThan(2)
  })
  it('the tarsus is 17.5 mm long', () => {
    solve(stand())
    const foot = new Vector3(8.8, 1.9, 4.8).multiplyScalar(SIZE)
    expect(at('tarsusL').distanceTo(foot)).toBeCloseTo(DIM.tarsus, 1)
  })
  it('P5 and P6 form the wingtip, P10 is under a third of them, and only S7 to S9 are tertials', () => {
    expect(FLIGHT.P[9] / FLIGHT.P[5]).toBeLessThan(1 / 3)
    expect(Math.max(...FLIGHT.P)).toBe(FLIGHT.P[5])
    expect(FLIGHT.P[4]).toBe(FLIGHT.P[5])
    const names = model.feathers.map((f) => f.name)
    expect(new Set(names).size).toBe(names.length)
    expect(model.feathers.filter((f) => f.side === 'L' && f.row === 'P')).toHaveLength(10)
    expect(model.feathers.filter((f) => f.side === 'L' && f.row === 'S')).toHaveLength(6)
    expect(model.feathers.filter((f) => f.side === 'L' && f.row === 'T')).toHaveLength(3)
    expect(model.feathers.filter((f) => f.row === 'R')).toHaveLength(12)
  })
  it('total length is close to 138 mm, more than half of it tail, in a measuring pose with a straight body axis and an unstretched neck', () => {
    // Level the body axis, align the head and tail with it, and measure from bill tip to tail tip
    solve(stand({ pitch: (-35 * Math.PI) / 180, headPitch: 0, neckY: 8, neckZ: 6.5, tailPitch: -0.04 }))
    const r = Math.max(...[1, 2, 3, 4, 5, 6].map((k) => posture.head.billTip.z * 1000 - tip(`R${k}L`).z))
    expect(Math.abs(r - DIM.total), `${r.toFixed(1)} mm`).toBeLessThan(5)
    expect(DIM.tail / r).toBeGreaterThan(0.52)
  })
})

describe('bone lengths', () => {
  for (const [name, pose] of Object.entries(POSES))
    it(`${name}: the neck, wings, legs and toes do not stretch or shrink`, () => {
      solve(pose)
      for (let i = 1; i < BONE.neckJoints; i++)
        expect(dist(`cervical${i - 1}`, `cervical${i}`)).toBeCloseTo((BONE.neck / BONE.neckJoints) * SIZE, 1)
      for (const s of ['L', 'R']) {
        expect(dist(`humerus${s}`, `ulna${s}`)).toBeCloseTo(BONE.humerus * SIZE, 2)
        expect(dist(`ulna${s}`, `hand${s}`)).toBeCloseTo(BONE.ulna * SIZE, 2)
        expect(dist(`femur${s}`, `tibia${s}`)).toBeCloseTo(BONE.femur * SIZE, 2)
        expect(dist(`tibia${s}`, `tarsus${s}`)).toBeCloseTo(BONE.tibia * SIZE, 1)
        TOES.forEach((t, i) =>
          t.bones
            .slice(0, -1)
            .forEach((len, j) =>
              expect(dist(`toe${i + 1}${'abcde'[j]}${s}`, `toe${i + 1}${'abcde'[j + 1]}${s}`)).toBeCloseTo(len * SIZE, 2),
            ),
        )
      }
      // The pelvis and the synsacrum do not move relative to each other
      expect(dist('synsacrum', 'pelvis')).toBeCloseTo(3.35 * SIZE, 1)
    })
  it('left and right mirror each other', () => {
    solve(spread({ elevationL: 0.4, elevationR: 0.4 }))
    for (const n of ['hand', 'P7', 'S3', 'S8', 'GC4', 'R5', 'femur']) {
      const a = at(`${n}L`),
        b = at(`${n}R`)
      expect(a.x).toBeCloseTo(-b.x, 3)
      expect(a.y).toBeCloseTo(b.y, 3)
      expect(a.z).toBeCloseTo(b.z, 3)
    }
  })
})

describe('wing shape', () => {
  it('when folded, the elbow is at the back, the wrist is at the front, and the flight feathers point backward', () => {
    solve(stand())
    expect(at('ulnaL').z).toBeLessThan(at('humerusL').z)
    expect(at('handL').z).toBeGreaterThan(at('humerusL').z)
    expect(tip('P7L').z).toBeLessThan(at('ulnaL').z - 30 * SIZE)
  })
  it('the flight feathers stay in order whether the wing opens or closes', () => {
    // Seen from the body, the direction must turn steadily from P9 to S9, measured as angles in the plane of the wing
    const names = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((k) => `P${k}L`).concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => `S${k}L`))
    for (const e of [1, 0.75, 0.5]) {
      solve(spread({ elbowL: e, elbowR: e, wristL: e, wristR: e }))
      const q = rig.quat[rig.id('thorax')].clone().invert(),
        angle = names.map((n) => {
          const d = tip(n).sub(at(n)).applyQuaternion(q)
          return Math.atan2(d.z, d.x)
        })
      for (let i = 1; i < angle.length; i++) expect(angle[i], `${names[i]} (extension ${e})`).toBeLessThan(angle[i - 1] + 0.05)
    }
  })
  it('the wingtip takes different paths on the downstroke and the upstroke', () => {
    const path = (ph: number) => {
      solve(stand({ flap: 1, phase: ph, stroke: 2.4, power: 0.9, flex: 1, y: 0.2 }))
      return tip('P8L')
    }
    // At two phases that pass through the same height, the positions must differ
    const down = path(0.27),
      up = [0.7, 0.73, 0.76, 0.79, 0.82].map(path).reduce((a, b) => (Math.abs(a.y - down.y) < Math.abs(b.y - down.y) ? a : b))
    expect(Math.hypot(down.x - up.x, down.z - up.z)).toBeGreaterThan(12)
  })
  it('the tail opens and closes without changing direction and keeps its feathers in order', () => {
    for (const t of [0, 0.5, 1]) {
      solve(stand({ tailSpread: t }))
      // The tail is graduated, so compare the feathers at the same distance from the base
      const at40 = (k: number) =>
        at(`R${k}L`).add(new Vector3(0, 40, 0).applyQuaternion(rig.bones[rig.id(`R${k}L`)].getWorldQuaternion(new Quaternion())))
      for (let k = 2; k <= 6; k++) expect(at40(k).x).toBeGreaterThan(at40(k - 1).x)
    }
    solve(stand({ tailSpread: 0 }))
    const a = rig.quat[rig.id('pygostyle')].clone()
    solve(stand({ tailSpread: 1 }))
    expect(rig.quat[rig.id('pygostyle')].angleTo(a)).toBeLessThan(1e-6)
  })
})

describe('feet and bill', () => {
  it('the knee bends forward and the ankle bends backward', () => {
    solve(stand())
    const hip = at('femurL'),
      knee = at('tibiaL'),
      ankle = at('tarsusL')
    expect(knee.z).toBeGreaterThan(hip.z + 5 * SIZE)
    expect(knee.z).toBeGreaterThan(ankle.z + 5 * SIZE)
    expect(ankle.z).toBeLessThan(-0.2 * SIZE)
  })
  it('toes wrap further around a thinner perch, each joint bends by a different angle, and the claws stay out of its core', () => {
    const wrap = (radius: number) => {
      const c = new Vector3(0, -radius, 0.0048 * SIZE),
        branch = { distance: (p: Vector3) => Math.hypot(p.y - c.y, p.z - c.z) - radius },
        p = stand({ gripL: 0.6, gripR: 0.6 })
      posture.solve(p, { L: branch, R: branch }, 0)
      // How far the middle front toe has bent between its base and the claw
      const q = rig.quat[rig.id('toe3aL')],
        angles = ['b', 'c'].map((j) => rig.quat[rig.id(`toe3${j}L`)].angleTo(q))
      for (const claw of posture.feet.claws.L) expect(Math.hypot(claw.y - c.y, claw.z - c.z)).toBeGreaterThan(radius * 0.55)
      return { bend: angles[1], angles, touch: posture.feet.touching.L.filter(Boolean).length }
    }
    const [a, b, c] = [0.0021, 0.0042, 0.0084].map(wrap)
    expect(a.bend).toBeGreaterThan(b.bend)
    expect(b.bend).toBeGreaterThan(c.bend)
    expect(b.angles[0]).not.toBeCloseTo(b.angles[1], 1)
    for (const t of [a, b, c]) expect(t.touch).toBeGreaterThanOrEqual(3)
    // The first toe, at the back, grips the perch against the three front toes
    const hallux = rig.pos[rig.id('toe1bL')],
      middle = rig.pos[rig.id('toe3bL')]
    expect(hallux.z).toBeLessThan(0.0048)
    expect(middle.z).toBeGreaterThan(0.0048)
  })
  it('the bill tip meets a point within reach, and the neck does not stretch toward one that is too far away', () => {
    solve(stand({ pitch: -0.86, y: 0.031 * SIZE, headPitch: -1.2, reach: 1, billY: 0.0007, billZ: 0.0329 }))
    expect(posture.head.billError).toBeLessThan(1e-5)
    solve(stand({ reach: 1, billY: 0.001, billZ: 0.2 }))
    expect(posture.head.billError).toBeGreaterThan(0.08)
    expect(at('cervical0').distanceTo(at('head'))).toBeLessThanOrEqual(BONE.neck * SIZE)
  })
  it('fluffing up does not change how the eyes, head and bill are placed relative to each other', () => {
    const size = () => [
      dist('eyeL', 'eyeR'),
      dist('head', 'billUpper'),
      at('head').distanceTo(posture.head.billTip.clone().multiplyScalar(1000)),
    ]
    solve(stand())
    const a = size()
    solve(stand({ fluffHead: 1, fluffNeck: 1, fluffBreast: 1, fluffBelly: 1 }))
    size().forEach((v, i) => expect(v).toBeCloseTo(a[i], 5))
    expect(BILL_TIP.z).toBeGreaterThan(0)
  })
})

describe('tail', () => {
  it('is graduated, with a shallow notch: R2 is the longest, the feathers get shorter outward, and the outermost is about half as long', () => {
    for (let i = 2; i < 6; i++) expect(FLIGHT.R[i]).toBeLessThan(FLIGHT.R[i - 1])
    expect(FLIGHT.R[0]).toBeLessThan(FLIGHT.R[1])
    expect(FLIGHT.R[5] / FLIGHT.R[1]).toBeCloseTo(0.54, 1)
  })
})

describe('plumage', () => {
  const p = new Vector3(),
    look = (t: number, theta: number, plumage = PLUMAGE.winter) => lookAt(t, theta, body.point(t, theta, p), plumage, 0, 1).color,
    light = (c: Vector3) => (c.x + c.y + c.z) / 3
  it('the head of an adult is white all over, without a trace of an eyebrow', () => {
    for (let t = 0.2; t <= 5.4; t += 0.1)
      for (let th = 0; th < Math.PI * 2; th += 0.15) expect(light(look(t, th)), `t ${t}, angle ${th}`).toBeGreaterThan(0.8)
  })
  it('the white ends at a sharp edge against the black nape', () => {
    let edge = 0,
      last = 1
    for (let t = 5; t < 8; t += 0.02) {
      const now = light(look(t, 0.05))
      if (last > 0.8 && now < 0.1) edge++
      last = now
    }
    expect(edge).toBe(1)
  })
  it('the breast has no dark band, the vent is the pinkest part of the underside', () => {
    for (let t = 6.5; t < 13; t += 0.25) expect(light(look(t, Math.PI)), `t ${t}`).toBeGreaterThan(0.6)
    const pink = (c: Vector3) => c.x / c.z
    expect(pink(look(14.8, Math.PI))).toBeGreaterThan(pink(look(12, Math.PI)))
    expect(pink(look(12, Math.PI))).toBeGreaterThan(pink(look(8, Math.PI)))
  })
  it('a black stripe runs down the back between the scapulars, and the rump is not black', () => {
    expect(marks(6.7, 0.05, 30, 0, 0, 0).black).toBeLessThan(0.1)
    for (const t of [7.3, 8, 9, 10, 11, 12]) expect(marks(t, 0.05, 30, 0, 0, 0).black, `t ${t}`).toBeGreaterThan(0.9)
    expect(marks(10, 0.9, 30, 0, 0, 0).black).toBeLessThan(0.1)
    expect(light(look(13.7, 0.3))).toBeGreaterThan(0.2)
    expect(light(look(15.5, 0.2))).toBeLessThan(0.05)
  })
  it('a fledgling has a dark mask that leaves the crown and the throat white, and no pink', () => {
    const young = PLUMAGE.juvenile,
      // Just behind the eye, on top of the crown, and on the throat
      [cheek, crown, throat] = [
        look(...fromSide(EYE.z - 6, EYE.y), young).clone(),
        look(4, 0, young).clone(),
        look(4, Math.PI, young).clone(),
      ]
    expect(light(cheek)).toBeLessThan(0.15)
    expect(light(crown)).toBeGreaterThan(0.8)
    expect(light(throat)).toBeGreaterThan(0.8)
    // Dusky shoulders, where an adult is pink
    expect(light(look(10, 0.9, young))).toBeLessThan(0.15)
  })
  it('leaves wetness to the shader, so that eyelids built while the bird was wet do not stay grey on a dry one', () => {
    const color = (wet: number) => buildParts(rig, { ...PLUMAGE.winter, wet }, QUALITY.low).getAttribute('color').array
    expect(color(1)).toEqual(color(0))
  })
})
