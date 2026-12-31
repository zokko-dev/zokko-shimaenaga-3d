import { Quaternion, Vector3 } from 'three'
import { MM } from './EnagaConfig.ts'
import { BodySpace, bodyQuat, step } from './math.ts'
import { C, FLUFF, wingPose, type Pose } from './EnagaPose.ts'
import { EnagaFootIK, type Support } from './EnagaFootIK.ts'
import { EnagaHead } from './EnagaHead.ts'
import type { EnagaModel } from './EnagaModel.ts'
import { body, surfaceFrame } from './EnagaShape.ts'
import { SIDES, signOf, type Side } from './EnagaSkeleton.ts'
import { restTail } from './EnagaTail.ts'
import { restWing } from './EnagaWingRig.ts'

const X = new Vector3(1, 0, 0),
  Z = new Vector3(0, 0, 1),
  _q = new Quaternion(),
  _v = new Vector3()

/** Lower breast, where the shade of the belly begins, and the way down the body from there (bind pose, m) */
const SHADE = (() => {
  const at = body.point(7.8, Math.PI, new Vector3()),
    down = new Vector3()
  surfaceFrame(body, 7.8, Math.PI, new Vector3(), down)
  return { at: at.multiplyScalar(MM), down }
})()

/** Solves the pose array into bone, feather and material states */
export class EnagaPosture {
  readonly head: EnagaHead
  readonly feet: EnagaFootIK
  readonly wing: Record<Side, ReturnType<typeof restWing>> = { L: restWing(), R: restWing() }
  readonly tailPose = restTail()
  /** Conversion between rig and world coordinates (build) */
  readonly space = new BodySpace()
  private readonly trunk: number[]
  constructor(private readonly model: EnagaModel) {
    const { rig } = model
    this.head = new EnagaHead(rig, this.space)
    this.feet = new EnagaFootIK(rig, this.space)
    this.trunk = [
      'pelvis',
      'thorax',
      'ribcage',
      'sternum',
      'keel',
      ...SIDES.flatMap((s) => [`scapula${s}`, `coracoid${s}`, `furcula${s}`]),
    ].map((n) => rig.id(n))
  }

  /** World position of a point attached to bone i (given in the bind pose, m) */
  carry(i: number, rest: Vector3, out: Vector3): Vector3 {
    return this.space.toWorld(this.model.rig.carry(i, rest, out))
  }
  /** World position of bone i */
  at(i: number, out: Vector3): Vector3 {
    return this.space.toWorld(out.copy(this.model.rig.pos[i]))
  }

  /** Solves only the trunk and head. The simulation uses this to make decisions */
  core(p: Pose): void {
    const { rig, group } = this.model,
      { space } = this
    space.origin.set(p[C.x], p[C.y], p[C.z])
    space.scale = this.model.scale
    group.scale.setScalar(space.scale)
    group.position.copy(space.origin).multiplyScalar(1 - space.scale)
    rig.place(0, _v.copy(space.origin), bodyQuat(p[C.yaw], p[C.pitch] - p[C.wrap], p[C.roll], _q))
    rig.follow(rig.id('synsacrum'))
    const thorax = rig.id('thorax')
    rig.bones[thorax].quaternion.setFromAxisAngle(X, -p[C.chest])
    // On an inhale the sternum moves slightly forward and down, and the ribs slightly outward. The trunk as a whole does not scale
    const sternum = rig.id('sternum'),
      breath = p[C.breath]
    rig.bones[sternum].position
      .copy(rig.restPos[sternum])
      .sub(rig.restPos[thorax])
      .add(_v.set(0, -0.62, 0.36).multiplyScalar(breath * 0.32 * MM))
    const rib = rig.bones[rig.id('ribcage')]
    rib.scale.set(1 + 0.02 * breath, 1 + 0.008 * breath, 1)
    for (const i of this.trunk) rig.follow(i)
    this.head.solve(p)
  }

  solve(p: Pose, support: Record<Side, Support | null>, time: number): void {
    const { rig, wings, tail, materials } = this.model
    this.core(p)
    for (const s of SIDES) {
      wingPose(p, s, this.wing[s])
      // The scapula rotates a little as the wing rises
      const i = rig.id(`scapula${s}`)
      rig.bones[i].quaternion.setFromAxisAngle(Z, signOf(s) * this.wing[s].elevation * 0.12)
      rig.follow(i)
    }
    wings.solve(this.wing, materials.state, Math.max(0, p[C.fluffFlank]) * 5.5)
    const t = this.tailPose
    t.pitch = p[C.tailPitch]
    t.yaw = p[C.tailYaw]
    t.roll = p[C.tailRoll]
    t.spread = p[C.tailSpread]
    t.bendUp = p[C.tailBendUp]
    t.bendSide = p[C.tailBendSide]
    t.length = this.model.plumage.tail
    tail.solve(t, materials.state)
    materials.featherData.needsUpdate = true
    this.feet.solve(p, support)

    const u = materials.uniforms
    // With the head turned over the back, its feathers lie down and slip in under the raised feathers of the nape and back
    // So do those of the crown when the bill points down. Raised, they would bulge out like a balloon over the forehead
    const flat = Math.max(0.9 * step(1.1, 2.2, Math.abs(p[C.headYaw])), 0.8 * step(0.5, 1.4, -p[C.headPitch]))
    FLUFF.forEach((n, i) => (u.uFluff.value[i] = p[C[n]] * (i ? 1 : 1 - flat)))
    u.uRuffle.value = p[C.ruffle]
    u.uWet.value = p[C.wet]
    u.uHunch.value = p[C.hunch]
    const chest = rig.id('thorax')
    rig.carry(chest, SHADE.at, u.uShadeAt.value)
    u.uShadeDown.value.copy(SHADE.down).applyQuaternion(rig.quat[chest])
    u.uFold.value.set(this.wing.L.fold, this.wing.R.fold)
    u.uTuck.value = Math.min(this.wing.L.fold, this.wing.R.fold)
    u.uFlutter.value = p[C.flutter]
    u.uTime.value = time
    u.uLag.value.set(p[C.lagX], p[C.lagY], p[C.lagZ]).multiplyScalar(MM)
    materials.eye.uPupil.value = p[C.pupil]
    for (const n of this.model.nictitans) n.visible = p[C.nict] > 0.02
  }
}
