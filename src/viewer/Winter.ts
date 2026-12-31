import * as THREE from 'three'
import { Rng } from '../enaga/math.ts'

/** Materials and air of a winter wood. Everything is computed in shaders, there are no image files */

const NOISE = /* glsl */ `
float wh( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float wn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f ); return mix( mix( wh( i ), wh( i + vec2( 1, 0 ) ), f.x ), mix( wh( i + vec2( 0, 1 ) ), wh( i + 1. ), f.x ), f.y ); }
`
type Shift = { value: THREE.Vector3 }
const REST: Shift = { value: new THREE.Vector3() }

/** Moves a branch with its sway: not at all at the trunk, fully from the start of the perch outward */
const swaying = (s: { uniforms: Record<string, THREE.IUniform>; vertexShader: string }, shift: Shift, more = '', set = '') => {
  s.uniforms.uShift = shift
  s.vertexShader = s.vertexShader
    .replace('#include <common>', `#include <common>\nattribute float aHold; uniform vec3 uShift; ${more}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed += uShift * aHold; ${set}`)
}

export type Bark = 'birch' | 'maple' | 'willow' | 'branch' | 'twig'
const BARK: Record<Bark, { color: number; look: string; bump: number }> = {
  // White paper bark with dark, level lenticels and a few black scars
  birch: {
    color: 0xe4dfd6,
    bump: 0.0004,
    look: `float line = wn( vec2( vB.x * 46., vB.y * 900. ) ), gate = wn( vec2( vB.x * 60. + 7., vB.y * 130. ) );
      float lent = smoothstep( .70, .80, line ) * smoothstep( .52, .66, gate );
      float scar = smoothstep( .74, .84, wn( vec2( vB.x * 30. + 3., vB.y * 21. ) ) ) * smoothstep( .35, .7, wn( vB * vec2( 160., 300. ) ) );
      float peel = wn( vB * vec2( 34., 120. ) );
      diffuseColor.rgb *= mix( vec3( .86, .82, .77 ), vec3( 1.04 ), peel ) * ( 1. - .74 * lent ) * ( 1. - .86 * scar ); float h = peel * .4 - lent * .5 - scar;`,
  },
  // Grey, with long shallow furrows and pale lichen
  maple: {
    color: 0x857a6e,
    bump: 0.0009,
    look: `float f1 = wn( vec2( vB.x * 420., vB.y * 38. ) ), f2 = wn( vec2( vB.x * 1100., vB.y * 120. ) );
      float lichen = smoothstep( .62, .74, wn( vB * 95. + 4. ) ) * smoothstep( .3, .6, wn( vB * 620. ) );
      diffuseColor.rgb *= mix( .5, 1.16, .65 * f1 + .35 * f2 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .46, .5, .42 ), .7 * lichen ); float h = .65 * f1 + .35 * f2 + .3 * lichen;`,
  },
  willow: {
    color: 0x7d7364,
    bump: 0.0011,
    look: `float f1 = wn( vec2( vB.x * 260. + 2.4 * wn( vB * 40. ), vB.y * 26. ) ), f2 = wn( vec2( vB.x * 800., vB.y * 110. ) );
      diffuseColor.rgb *= mix( .4, 1.15, .65 * f1 + .35 * f2 ); float h = .7 * f1 + .3 * f2;`,
  },
  // Limbs a few years old: grey-brown, finely wrinkled
  branch: {
    color: 0x73675c,
    bump: 0.0003,
    look: `float f1 = wn( vec2( vB.x * 700., vB.y * 60. ) ), f2 = wn( vec2( vB.x * 260., vB.y * 420. ) ), spot = smoothstep( .72, .82, wn( vB * 240. + 9. ) );
      diffuseColor.rgb *= mix( .56, 1.12, .55 * f1 + .45 * f2 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .40, .42, .37 ), .4 * spot ); float h = .5 * f1 + .5 * f2;`,
  },
  // Young shoots: smooth red-brown with small pale dots
  twig: {
    color: 0x5d453b,
    bump: 0.00016,
    look: `float f1 = wn( vec2( vB.x * 900., vB.y * 90. ) ), dots = smoothstep( .90, .95, wn( vB * vec2( 1500., 900. ) ) );
      diffuseColor.rgb *= mix( .66, 1.14, f1 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .42, .33, .26 ), .7 * dots ); float h = f1 * .6 + dots;`,
  },
}
/** Bark that sways with shift. Only surfaces made with aBark and aHold attributes can use it */
export function barkMaterial(kind: Bark, shift: Shift = REST): THREE.MeshStandardMaterial {
  const { color, look, bump } = BARK[kind],
    m = new THREE.MeshStandardMaterial({ color, roughness: kind === 'twig' ? 0.6 : 0.92 })
  m.onBeforeCompile = (s) => {
    swaying(s, shift, 'attribute vec2 aBark; varying vec2 vB;', 'vB = aBark;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vB;${NOISE}`)
      .replace('#include <map_fragment>', look)
      .replace(
        '#include <normal_fragment_maps>',
        `{ float hh = h * ${bump}; vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition ), r1 = cross( py, normal ), r2 = cross( normal, px ); float det = dot( px, r1 );
          normal = normalize( abs( det ) * normal - sign( det ) * ( dFdx( hh ) * r1 + dFdy( hh ) * r2 ) ); }`,
      )
  }
  m.customProgramCacheKey = () => `bark-${kind}`
  return m
}

/** Snow: bright, a little blue where the light comes only from the sky, with single crystals that glint */
export function snowMaterial(shift?: Shift, fade?: { uBack: THREE.IUniform; uLight: THREE.IUniform }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: fade ? 0xccd5e0 : 0xd9e1ea, roughness: 0.88 })
  m.onBeforeCompile = (s) => {
    if (shift) swaying(s, shift)
    if (fade) Object.assign(s.uniforms, fade)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vG;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvG = ( modelMatrix * vec4( transformed, 1. ) ).xyz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vG; ${fade ? 'uniform vec3 uBack; uniform vec2 uLight;' : ''}${NOISE}`)
      .replace(
        '#include <map_fragment>',
        `float near = 1. - smoothstep( .0002, .0014, fwidth( vG.x ) + fwidth( vG.z ) );
        ${
          fade
            ? `{ // Long blue shadows of the trunks around the clearing, softer the farther away the trunk is
          float across = dot( vG.xz, vec2( uLight.y, - uLight.x ) ), away = dot( vG.xz, uLight );
          float s = smoothstep( .50, .66, wn( vec2( across * 3.4, away * .16 ) ) ) * .7 + smoothstep( .54, .72, wn( vec2( across * 8. + 5., away * .3 + 2. ) ) ) * .45;
          diffuseColor.rgb *= mix( vec3( 1. ), vec3( .58, .645, .74 ), min( 1., s ) ); }`
            : ''
        }
        diffuseColor.rgb *= .93 + .05 * wn( vG.xz * 7. ) + near * .05 * ( wn( vG.xz * 1400. + vG.y * 900. ) - .5 );`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{ // Wind-packed hollows and grain
          float h = .006 * wn( vG.xz * 5.5 ) + .0018 * wn( vG.xz * 19. ) + near * .00022 * wn( vG.xz * 700. + vG.y * 500. );
          vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition ), r1 = cross( py, normal ), r2 = cross( normal, px ); float det = dot( px, r1 );
          normal = normalize( abs( det ) * normal - sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 ) ); }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{ // Crystals that happen to face the eye
          vec2 c = floor( vG.xz * 1500. ); float r = wh( c ); vec3 e = normalize( vViewPosition );
          float glint = step( .9965, r ) * pow( max( 0., sin( 40. * wh( c + 3. ) + 26. * e.x + 19. * e.y ) ), 14. ) * near;
          outgoingLight += vec3( .9, .95, 1. ) * glint * .8; }
        #include <opaque_fragment>
        ${fade ? 'gl_FragColor.rgb = mix( gl_FragColor.rgb, uBack, smoothstep( 1.2, 9., length( vG.xz - cameraPosition.xz ) - 0.6 * cameraPosition.y ) );' : ''}`,
      )
  }
  m.customProgramCacheKey = () => `snow-${!!shift}-${!!fade}`
  return m
}

/**
 * The wood behind the clearing, far out of focus: bare trunks and a haze of twigs against a pale sky, above a white floor.
 * Darker than the plumage, so that a white bird stands out.
 */
export function backdrop(): { mesh: THREE.Mesh; tint: THREE.Color; horizon: THREE.Color; follow: (c?: THREE.Camera) => void } {
  const tint = new THREE.Color(1, 1, 1),
    horizon = new THREE.Color(0.56, 0.6, 0.67),
    mesh = new THREE.Mesh(
      new THREE.SphereGeometry(28, 64, 40),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uTint: { value: tint }, uHorizon: { value: horizon } },
        vertexShader:
          'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }',
        fragmentShader: `varying vec3 vD; uniform vec3 uTint, uHorizon; ${NOISE}
          // One row of trunks. n is how many fit around the horizon, soft how far out of focus they are
          float row( float a, float e, float n, float wide, float soft, float seed ) {
            float x = a * n + .35 * sin( e * 2.1 + seed ), sum = 0.;
            for ( float k = -1.; k <= 1.; k ++ ) {
              float i = floor( x ) + k, id = mod( i, n ), r = wh( vec2( id, seed ) ), w = wide * ( .35 + r );
              float c = i + .5 + .7 * ( wh( vec2( id, seed + 1. ) ) - .5 );
              sum = max( sum, step( .22, r ) * ( 1. - smoothstep( w, w + soft, abs( x - c ) ) ) );
            }
            return sum;
          }
          void main() {
            vec3 d = normalize( vD ); float e = d.y, a = atan( d.x, d.z ) / 6.2831853 + .5;
            vec3 sky = mix( vec3( .58, .63, .70 ), vec3( .33, .46, .66 ), smoothstep( 0., .75, e ) );
            // Twigs: a brown-grey haze that thins out upward
            float haze = wn( vec2( a * 46., e * 9. ) ) * .6 + wn( vec2( a * 120., e * 24. ) ) * .4;
            vec3 c = mix( sky, vec3( .32, .28, .27 ), .62 * smoothstep( .85, .02, e ) * ( .55 + .6 * haze ) );
            c = mix( c, vec3( .34, .32, .35 ), .55 * row( a, e, 92., .13, .22, 3. ) * smoothstep( 1., .5, e ) );
            c = mix( c, vec3( .235, .195, .175 ), .8 * row( a, e, 41., .10, .13, 11. ) );
            c = mix( c, vec3( .62, .62, .63 ), .5 * row( a, e, 17., .05, .06, 23. ) );
            // Soft bright discs where sun catches the snow on distant twigs
            for ( float k = 0.; k < 2.; k ++ ) {
              vec2 g = vec2( a * ( 70. + 38. * k ), e * ( 13. + 7. * k ) ), i = floor( g ), f = fract( g ) - .5; float r = wh( i + 31. * k );
              c += vec3( .36, .32, .25 ) * step( .86, r ) * ( 1. - smoothstep( .20, .30, length( f * vec2( 1., 1. ) ) ) ) * smoothstep( .02, .1, e ) * smoothstep( .7, .3, e ) * .5;
            }
            // Snow lies between the trunks. It reaches a little above the horizon, where the ground rises
            float bank = .012 + .02 * wn( vec2( a * 14., 3. ) );
            c = mix( c, uHorizon, smoothstep( bank + .035, bank - .02, e ) );
            gl_FragColor = vec4( c * uTint, 1. );
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    )
  // Drawn after everything solid, so that only the part of it that shows is computed. Clicks go through it
  mesh.renderOrder = 1
  mesh.raycast = () => {}
  mesh.frustumCulled = false
  return {
    mesh,
    tint,
    horizon,
    follow: (c) => {
      if (c) mesh.position.set(c.position.x, 0, c.position.z)
    },
  }
}

export interface Snowfall {
  points: THREE.Points
  update(time: number, camera?: THREE.Camera): void
  scale(v: number): void
}
/** Light snow in still air. The flakes fill a box that moves with the camera, and each one drifts on its own path */
export function snowfall(n: number): Snowfall {
  const g = new THREE.BufferGeometry(),
    rng = new Rng(9),
    pos = Float32Array.from({ length: n * 3 }, () => rng.next()),
    kind = Float32Array.from({ length: n * 2 }, () => rng.next())
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('aKind', new THREE.BufferAttribute(kind, 2))
  const uniforms = { uTime: { value: 0 }, uScale: { value: 1000 }, uEye: { value: new THREE.Vector3() } },
    points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms,
        vertexShader: `attribute vec2 aKind; uniform float uTime, uScale; uniform vec3 uEye; varying float vA;
          void main() {
            vec3 box = vec3( 2.2, 1.3, 2.2 ), p = position * box;
            p.y -= uTime * mix( .10, .22, aKind.x );
            p.x += .05 * sin( uTime * mix( .5, 1.1, aKind.y ) + aKind.x * 40. ) + uTime * .012;
            p.z += .05 * cos( uTime * mix( .4, .9, aKind.x ) + aKind.y * 40. );
            // Wrap around the eye
            vec3 low = uEye - box * .5; low.y = max( -.02, uEye.y - .6 );
            p = low + mod( p - low, box );
            vec4 v = modelViewMatrix * vec4( p, 1. ); gl_Position = projectionMatrix * v;
            float size = mix( .0010, .0026, aKind.y * aKind.y );
            gl_PointSize = clamp( size * uScale / - v.z, 1., 26. );
            // Flakes close to the lens are out of focus
            vA = mix( .28, .85, smoothstep( .10, .45, - v.z ) ) * smoothstep( .05, .12, - v.z ) * smoothstep( 1.6, .8, - v.z );
          }`,
        fragmentShader: `varying float vA; void main() { vec2 q = gl_PointCoord * 2. - 1.; float r = dot( q, q ); if ( r > 1. ) discard;
          gl_FragColor = vec4( vec3( .93, .96, 1. ), vA * smoothstep( 1., .1, r ) );
          #include <colorspace_fragment>
        }`,
      }),
    )
  points.frustumCulled = false
  points.renderOrder = 4
  return {
    points,
    update(time, camera) {
      uniforms.uTime.value = time
      if (camera) uniforms.uEye.value.copy(camera.position)
    },
    scale: (v) => (uniforms.uScale.value = v),
  }
}
