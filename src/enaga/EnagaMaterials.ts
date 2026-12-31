import {
  AdditiveBlending,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  FrontSide,
  type IUniform,
  type Material,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  OneFactor,
  RGBADepthPacking,
  RGBAFormat,
  Vector2,
  Vector3,
  ZeroFactor,
} from 'three'
import { MM, REGIONS, SIZE } from './EnagaConfig.ts'
import type { FeatherAtlas } from './EnagaFeatherAtlas.ts'
import { CARD } from './EnagaFeathers.ts'

/**
 * Thickness the air layer gains when the feathers are raised (units). Same region order as REGIONS.
 * Head, neck, breast and belly gain about the same, so that a fluffed bird is one round ball with no step between them.
 */
const DEPTH = [7, 7.6, 6.4, 7.8, 6.4, 7.8, 4.4, 2.2]

/** Colors by feather row: P, S, tertials; primary, greater, median and lesser coverts; alula, scapulars, tail feathers */
export const ROW_COLORS = ['#2f6fb0', '#2b9a8c', '#a07a1f', '#86b4e0', '#58b26a', '#e6b52e', '#c8502f', '#b0386c', '#7d5bb0', '#2f7d4f']
const REGION_COLORS = ['#c9c4bd', '#d9d5ce', '#a9a49c', '#dedad3', '#c4bfb6', '#e6e3dd', '#b5b0a7', '#aaa59c']

/** Feather state, shared by all feather materials */
export interface FeatherUniforms {
  [name: string]: IUniform
  uFluff: { value: Float32Array }
  uDepth: { value: Float32Array }
  uRuffle: { value: number }
  uWet: { value: number }
  uHunch: { value: number }
  /** Middle of the soft shade on the lower breast, and the direction down the body there (group space, m) */
  uShadeAt: { value: Vector3 }
  uShadeDown: { value: Vector3 }
  uTuck: { value: number }
  /** Fold of the left and right wings */
  uFold: { value: Vector2 }
  uTime: { value: number }
  uFlutter: { value: number }
  uLag: { value: Vector3 }
  uFeather: { value: DataTexture }
  uShowRows: { value: number }
  uAtlasSize: { value: number }
  uCards: { value: DataTexture | null }
  uCardVertices: { value: number }
}

const POSE_BODY = /* glsl */ `
attribute vec2 aLocal;
// Values shared by a whole feather, looked up by the feather index derived from the vertex index
uniform highp sampler2D uCards; uniform int uCardVertices;
vec3 aRoot, aNormal, aFlow, aTone; vec4 aRegion, aAux;
void readCard() {
  int id = gl_VertexID / uCardVertices;
  ivec2 at = ivec2( ( id % ${CARD.perRow} ) * ${CARD.texels}, id / ${CARD.perRow} );
  vec4 a = texelFetch( uCards, at, 0 ), b = texelFetch( uCards, at + ivec2( 1, 0 ), 0 ), c = texelFetch( uCards, at + ivec2( 2, 0 ), 0 ), d = texelFetch( uCards, at + ivec2( 3, 0 ), 0 );
  aRoot = a.xyz; aNormal = b.xyz; aFlow = c.xyz; aTone = d.rgb; aRegion = vec4( a.w, b.w, c.w, d.w );
  aAux = texelFetch( uCards, at + ivec2( 4, 0 ), 0 );
}
uniform float uFluff[ 8 ]; uniform float uDepth[ 8 ];
uniform float uRuffle, uWet, uTuck, uTime, uFlutter, uHunch; uniform vec3 uShadeAt, uShadeDown; uniform vec3 uLag; uniform vec2 uFold;
varying vec2 vLocal;
vec3 turnAbout( vec3 v, vec3 a, float r ) { float c = cos( r ), s = sin( r ); return v * c + cross( a, v ) * s + a * dot( a, v ) * ( 1. - c ); }
const float HUNCH[ 8 ] = float[ 8 ]( 0., 0.02, 0., 0.19, 0., 0.08, 0., 0. );
// Raise the feathers at the root. The eyes, bill, feet and flight feathers are not touched
void poseFeather( inout vec3 p, inout vec3 n ) {
  readCard();
  int ra = int( aRegion.x + .5 ), rb = int( aRegion.y + .5 );
  float fl = mix( uFluff[ ra ], uFluff[ rb ], aRegion.z );
  float depth = mix( uDepth[ ra ], uDepth[ rb ], aRegion.z );
  // With the head drawn in, breast and belly sit in its shade, so they are made lighter
  aTone *= 1. + uHunch * mix( HUNCH[ ra ], HUNCH[ rb ], aRegion.z ) * smoothstep( 0.1, 0.7, aNormal.z );
  float r = aRegion.w;
  vec3 ax = normalize( cross( aFlow, aNormal ) );
  float up = max( fl, 0. ), down = min( fl, 0. );
  float ang = up * ( 0.28 + 0.08 * r ) * ( 1. - aAux.y * uTuck ) + down * 0.03;
  ang += uRuffle * ( r - 0.42 ) * 0.9 + uWet * ( r - 0.5 ) * 0.30;
  // Feathers that cover the edge of the wing lift only their tips, keeping their roots under the feathers in front
  ang += uTuck * aAux.x * 0.1;
  // The feathers around the eyes and the bill lie flat whatever the rest does
  ang *= mix( 0.06, 1., aAux.z );
  ang += uFlutter * 0.05 * sin( uTime * 90. + r * 40. ) * aAux.z;
  vec3 d = p - aRoot;
  // When wet, the barbs stick together in clumps
  d -= ax * dot( d, ax ) * uWet * ( 0.34 + 0.22 * r );
  d = turnAbout( d, aNormal, uWet * ( fract( r * 7.31 ) - 0.5 ) * 0.7 );
  d = turnAbout( d, ax, ang );
  // Under a closed wing, the body feathers are pressed flat
  d -= aNormal * dot( d, aNormal ) * aAux.y * uTuck * 0.92;
  n = turnAbout( n, ax, ang * 0.7 );
  float under = aAux.y * uTuck;
  // The skin around the eyes and the bill stays put, so the face does not close up when the bird fluffs
  depth *= mix( 0.12, 1., aAux.z ) * ( 1. - step( 0.5, abs( aAux.w ) ) );
  float raise = up * depth * ( 1. - 0.88 * under ) + down * depth * 0.2 + uTuck * ( aAux.x * 0.0046 - aAux.y * 0.0003 );
  p = aRoot + d + aNormal * raise;
  // On a folded wing, the small underwing and leading edge feathers are hidden between the flight feathers and the body.
  // Pull them in to their roots so they do not stick out
  // The same goes for the feathers of the flank right behind the coverts (0.25). They would lie across the primaries in scraps
  float shut = aAux.w > 0.1 ? uFold.x : aAux.w < -0.1 ? uFold.y : 0.;
  // Those just below them (0.4) come into the way only while the wing is still a little open, and are needed again once it is closed
  float gone = abs( aAux.w ) > 0.5 ? smoothstep( 0.6, 0.95, shut ) : smoothstep( 0.35, 0.6, shut );
  if ( abs( aAux.w ) > 0.3 && abs( aAux.w ) < 0.5 ) gone = smoothstep( 0.35, 0.6, shut ) * ( 1. - smoothstep( 0.955, 0.985, shut ) );
  p = mix( p, aRoot, gone );
  p += uLag * ( aAux.z * aLocal.y * aLocal.y * ( 1. + 1.6 * up ) );
}
`
const POSE_HULL = /* glsl */ `
attribute vec4 aRegion; attribute vec4 aAux;
uniform float uFluff[ 8 ]; uniform float uDepth[ 8 ]; uniform float uTuck; uniform vec2 uFold;
varying vec2 vLocal; varying vec2 vFlow; varying float vShut;
void poseFeather( inout vec3 p, inout vec3 n ) {
  vFlow = aAux.xy;
  // Surface of the arm and the propatagium. It is under the coverts when the wing is fully folded, so it is not drawn then
  vShut = aAux.w > 0.5 ? uFold.x : aAux.w < -0.5 ? uFold.y : 0.;
  int ra = int( aRegion.x + .5 ), rb = int( aRegion.y + .5 );
  float fl = mix( uFluff[ ra ], uFluff[ rb ], aRegion.z );
  float depth = mix( uDepth[ ra ], uDepth[ rb ], aRegion.z ) * mix( 0.12, 1., aRegion.w );
  // The wings do not fluff up. Their skin would swell through the coverts
  depth *= 1. - abs( aAux.w );
  p += n * ( max( fl, 0. ) * depth * 0.86 * ( 1. - 0.88 * aAux.z * uTuck ) + min( fl, 0. ) * depth * 0.36 );
  // Under the closed wing it sinks in, clear of the flight feathers
  p -= n * aAux.z * uTuck * ( 0.0006 + 0.0004 * ( 1. - smoothstep( 0.1, 0.4, fl ) ) );
  vLocal = vec2( 0. );
}
`
const POSE_RIG = /* glsl */ `
attribute float aFeather; attribute vec4 aAux; attribute vec2 aLocal;
uniform highp sampler2D uFeather;
varying vec2 vLocal; varying float vPile; varying float vShut; varying float vPaleUnder; varying float vShade; varying float vEdge; varying float vRoot;
void poseFeather( inout vec3 p, inout vec3 n ) {
  vec4 st = texelFetch( uFeather, ivec2( int( aFeather + .5 ), 0 ), 0 );
  float v = aLocal.y, L = aAux.x, s = st.x / L, b = st.y / L;
  float slope = 4. * s * ( 1. - 2. * v ) + 2. * b * v;
  float a = st.z * v * v * aAux.w, c = cos( a ), q = sin( a );
  p.xz = vec2( c * p.x + q * p.z, -q * p.x + c * p.z );
  n.xz = vec2( c * n.x + q * n.z, -q * n.x + c * n.z );
  // Shorten y to match the bend, so the shaft keeps its length
  p.y *= 1. - ( 2.667 * s * s + 0.667 * b * b - 1.333 * s * b );
  p.z += L * ( 4. * s * v * ( 1. - v ) + b * v * v );
  n = normalize( n - vec3( 0., slope * n.z, 0. ) );
  vPile = st.w;
  // Primaries and secondaries of a closed wing
  vShut = aAux.y < 0.5 ? smoothstep( 0.4, 0.98, st.w ) : aAux.y < 1.5 ? smoothstep( 0.86, 0.98, st.w ) : 0.;
  // The white outer edges of the secondaries stay visible, the white inner margins of the primaries do not
  vEdge = aAux.y < 0.5 ? 0. : 1.;
  // The alula is hidden in a closed wing. The roots of the others end under the coverts. On the closed wing they reach a little in front of them and would show when the breast feathers part
  vRoot = ( aAux.y < 2.5 ? 0.14 : aAux.y > 6.5 && aAux.y < 7.5 ? 2. : 0. ) * smoothstep( 0.6, 0.95, st.w );
  // The spread wing is pale from below. The tail is as black there as it is on top
  vPaleUnder = aAux.y > 8.5 ? 0.12 : 1. - vShut;
  // White inner vanes of the spread secondaries and tertials lie in the shade of their neighbors
  vShade = aAux.y > 0.5 && aAux.y < 2.5 ? ( aAux.y < 1.5 ? 0.62 : 0.34 ) * ( 1. - smoothstep( 0.7, 0.98, st.w ) ) : 0.;
}
`
const PARS = /* glsl */ `
varying vec2 vLocal; varying vec3 vRow;
uniform float uAtlasSize, uShowRows, uWet;
#ifdef RIG_FEATHER
varying float vPile; varying float vShaft; varying float vShut; varying float vPaleUnder; varying float vShade; varying float vEdge; varying float vRoot;
#endif
#ifdef HULL
varying vec2 vFlow;
float hh( vec2 p ) { return fract( sin( dot( p, vec2( 41.3, 289.1 ) ) ) * 43758.5453 ); }
float hn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f ); return mix( mix( hh( i ), hh( i + vec2( 1., 0. ) ), f.x ), mix( hh( i + vec2( 0., 1. ) ), hh( i + 1. ), f.x ), f.y ); }
#endif
vec3 toLinear( vec3 c ) { return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) ); }
`
const SAMPLE = /* glsl */ `
#ifdef USE_MAP
  vec4 tx = texture2D( map, vMapUv );
  #ifdef RIG_FEATHER
  tx.a = max( tx.a, vShaft );
  #endif
  vec2 px = vMapUv * uAtlasSize;
  float lod = 0.5 * log2( max( dot( dFdx( px ), dFdx( px ) ), dot( dFdy( px ), dFdy( px ) ) ) + 1e-8 );
  // Keep the feather edges from thinning out when minified, which would make the white edges flicker
  tx.a = clamp( tx.a * ( 1. + max( 0., lod ) * 0.32 ), 0., 1. );
  diffuseColor *= vec4( toLinear( tx.rgb ), tx.a );
#endif
#ifdef RIG_FEATHER
  // The pale vanes show only on the spread wing. Folded away under each other, the feathers are a plain brown-black but for their white edges
  if ( vLocal.y < vRoot ) discard;
  float white = smoothstep( 0.5, 0.72, dot( diffuseColor.rgb, vec3( 0.333 ) ) ), shut = mix( vShut, max( vShut, smoothstep( 0., 0.2, vShut ) ), white * ( 1. - vEdge ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.03, 0.026, 0.026 ) * ( 0.75 + 0.5 * vLocal.y ), 0.9 * shut * ( 1. - vEdge * white ) );
  diffuseColor.rgb *= 1. - vShade * smoothstep( 0.15, 1.1, vLocal.x ) * smoothstep( 0.55, 0.8, dot( diffuseColor.rgb, vec3( 0.333 ) ) );
  // The underside is duller: black turns to a silvery dark grey, white stays white
  if ( ! gl_FrontFacing ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.27, 0.26, 0.26 ), 0.6 * vPaleUnder * ( 1. - smoothstep( 0.1, 0.45, dot( diffuseColor.rgb, vec3( 0.333 ) ) ) ) );
#endif
#ifdef HULL
  {
    // Keep the barb streaks looking continuous when the neck stretches and gaps open between the feathers
    vec2 q = vFlow; q.x += 0.35 * hn( q * vec2( .9, .5 ) );
    float s1 = hn( q * vec2( 9., .55 ) ), s2 = hn( q * vec2( 21., 1.1 ) + 7. ), tip = hn( q * vec2( 1.1, .5 ) + 3. );
    // Under white plumage the streaks are faint, so that a gap between the feathers does not show as a dark speck
    float streak = 0.72 + 0.36 * s1 * s2 + 0.26 * s2 + 0.18 * tip;
    diffuseColor.rgb *= mix( streak, 1., 0.6 * smoothstep( 0.2, 0.6, dot( diffuseColor.rgb, vec3( 0.333 ) ) ) );
  }
#endif
  diffuseColor.rgb *= 1. - 0.5 * uWet;
  diffuseColor.rgb = mix( diffuseColor.rgb, vRow * ( 0.35 + 0.9 * dot( diffuseColor.rgb, vec3( 0.33 ) ) + 0.3 * abs( vLocal.y - 0.5 ) ), uShowRows );
`
/**
 * Transmitted light. Adds light that passes through thin vanes when the source is behind them.
 * The shadow lookup is shifted a few mm deeper, so overlapping feathers are darker.
 */
const THROUGH = /* glsl */ `
#include <lights_fragment_end>
{
  float thin = 0.0;
  #ifdef USE_MAP
    thin = texture2D( normalMap, vNormalMapUv ).b;
  #endif
  // Light bounces around inside white plumage, so the shade between its feathers is faint. Black plumage swallows it
  float glow = smoothstep( 0.05, 0.6, dot( diffuseColor.rgb, vec3( 0.333 ) ) );
  float ao = mix( mix( 0.55, 0.98, glow ), 1., smoothstep( 0., 0.6, vLocal.y ) );
  #ifdef RIG_FEATHER
    thin *= ( 1. - 0.72 * vPile ) * ( 1. - vShaft ) * 0.85;
    ao = mix( 1., mix( 0.62, 1., smoothstep( 0., 0.5, vLocal.y ) ), 0.4 + 0.6 * vPile );
  #elif defined( BODY_FEATHER )
    thin *= 0.36 * smoothstep( 0.2, 0.9, vLocal.y );
  #else
    // White down passes on the light like the feathers above it. Otherwise it would show as dark grains between the short feathers of the face
    thin = 0.26 * glow; ao = mix( 0.66, 1., glow );
  #endif
  vec3 through = pow( max( diffuseColor.rgb, vec3( 0. ) ), vec3( 0.75 ) );
  #if NUM_DIR_LIGHTS > 0
    DirectionalLight tl; float ts;
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
      tl = directionalLights[ i ]; ts = 1.;
      #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
        ts = receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowIntensity, directionalLightShadows[ i ].shadowBias - 0.0024, 2.5, vDirectionalShadowCoord[ i ] ) : 1.;
      #endif
      reflectedLight.directDiffuse += thin * ts * tl.color * through * ( 0.15 + 0.85 * saturate( dot( - geometryNormal, tl.direction ) ) ) * RECIPROCAL_PI * step( dot( geometryNormal, tl.direction ), 0.15 );
    }
    #pragma unroll_loop_end
  #endif
  #ifdef USE_ENVMAP
    reflectedLight.indirectDiffuse += thin * 0.35 * through * getIBLIrradiance( - geometryNormal ) * RECIPROCAL_PI;
  #endif
  reflectedLight.indirectDiffuse *= ao;
  reflectedLight.indirectSpecular *= ao * ao;
  reflectedLight.directDiffuse *= mix( 1., ao, 0.55 );
  reflectedLight.directSpecular *= ao;
  #ifdef RIG_FEATHER
    reflectedLight.directSpecular *= 1. - 0.9 * vShaft;
    reflectedLight.indirectSpecular *= 1. - 0.9 * vShaft;
  #endif
}
`
type Kind = 'body' | 'rig' | 'hull'
const POSE: Record<Kind, string> = { body: POSE_BODY, rig: POSE_RIG, hull: POSE_HULL }

function patch(m: Material, kind: Kind, uniforms: FeatherUniforms, depth: boolean): void {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader.replace(
      '#include <common>',
      `#include <common>\n${POSE[kind]}\n${depth ? '' : `varying vec3 vRow; uniform vec3 uRowColor[ 18 ]; ${kind === 'rig' ? 'varying float vShaft;' : ''}`}`,
    )
    if (kind === 'hull')
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vShut;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif ( vShut > 0.9 ) discard;')
    if (depth)
      s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position; { vec3 nn = normal; poseFeather( transformed, nn ); }') // prettier-ignore
    else {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `vec3 objectNormal = normal; vec3 posed = position; poseFeather( posed, objectNormal );
          ${kind === 'hull' ? '' : 'vLocal = aLocal;'}
          ${kind === 'body' ? '// The velvety face shows no shade at the base of each feather\nvLocal.y = mix( 1., vLocal.y, aAux.z );' : ''}
          ${kind === 'body' ? 'vColor = vec4( aTone, 1. );' : ''}
          vRow = uRowColor[ ${kind === 'rig' ? 'int( aAux.y + .5 )' : '10 + int( aRegion.x + .5 )'} ];
          ${kind === 'rig' ? 'vShaft = aAux.z;' : ''}`,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = posed;')
      // The plumage of the head and neck hangs over the breast. Toward its lower edge it gets darker, down to the tone of the belly below.
      // The shade lies on the bird, not on single feathers. Tinted one by one, those that overlap would stand out.
      // With the head drawn in (uHunch) there is no such shade
      if (kind === 'body')
        s.vertexShader = s.vertexShader.replace(
          '#include <skinning_vertex>',
          `#include <skinning_vertex>
          float along = dot( transformed - uShadeAt, uShadeDown ), hangs = mix( step( aRegion.x, 1.5 ), step( aRegion.y, 1.5 ), aRegion.z );
          along /= along < 0. ? ${(MM * 12).toFixed(5)} : ${(MM * 6).toFixed(5)};
          vColor.rgb *= 1. - 0.24 * ( 1. - uHunch ) * hangs * exp( - along * along ) * smoothstep( 0.1, 0.7, aNormal.z );`,
        )
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <map_fragment>', SAMPLE)
        .replace('#include <lights_fragment_end>', THROUGH)
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>\n${kind === 'rig' ? 'roughnessFactor = mix( roughnessFactor, 0.95, vShaft );' : ''}\n// The water film on wet feathers gives sharper reflections\nroughnessFactor = mix( roughnessFactor, 0.34, uWet * 0.75 );`,
        )
      // The barbs of fluff fade out instead of ending at a sharp edge. That looks softer, and a tip that crosses a pixel changes it only a little
      if (kind === 'body')
        s.fragmentShader = s.fragmentShader.replace(
          '#include <alphatest_fragment>',
          'float soft = max( 0.38, 0.5 * fwidth( diffuseColor.a ) );\ndiffuseColor.a = smoothstep( alphaTest - soft, alphaTest + soft, diffuseColor.a );\nif ( diffuseColor.a < 0.06 ) discard;',
        )
      // Body feathers are thin, so they are lit with the normal of the body surface even when seen from behind
      if (kind === 'body')
        s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nmat3 tbn = getTangentFrame( - vViewPosition, normal, vNormalMapUv );\nvec3 nonPerturbedNormal = normal;') // prettier-ignore
    }
  }
  m.customProgramCacheKey = () => `enaga-${kind}-${depth}`
}

const KERATIN = /* glsl */ `
#include <normal_fragment_maps>
{
  float h = keratinHeight( vPart ) * ${SIZE.toFixed(2)};
  vec3 dpx = dFdx( - vViewPosition ), dpy = dFdy( - vViewPosition );
  float hx = dFdx( h ), hy = dFdy( h );
  vec3 r1 = cross( dpy, normal ), r2 = cross( normal, dpx );
  float det = dot( dpx, r1 );
  vec3 g = sign( det ) * ( hx * r1 + hy * r2 );
  normal = normalize( abs( det ) * normal - g );
  roughnessFactor = clamp( roughnessFactor + ( vPart.z > 1.5 ? 0. : 0.12 ) * keratinRough( vPart ), 0.05, 1. );
  // Bare skin is dull, unlike horn
  if ( vPart.z > 2.5 ) roughnessFactor = 0.95;
}
`
/** Materials for the feathers, bill, legs and eyes */
export class EnagaMaterials {
  readonly uniforms: FeatherUniforms
  readonly body: MeshPhysicalMaterial
  readonly rig: MeshPhysicalMaterial
  readonly hull: MeshPhysicalMaterial
  readonly bodyDepth: MeshDepthMaterial
  readonly rigDepth: MeshDepthMaterial
  readonly hullDepth: MeshDepthMaterial
  /** Draws only the depth of the down layer, pushed back slightly so it does not hide the color drawn later at the same depth */
  readonly cover: MeshDepthMaterial
  /** Bill, legs, claws, eyelids and the inside of the mouth */
  readonly keratin: MeshPhysicalMaterial
  readonly iris: MeshPhysicalMaterial
  readonly cornea: MeshPhysicalMaterial
  readonly eye = { uPupil: { value: 0.5 }, uIris: { value: new Color().setRGB(0.0042, 0.0021, 0.0014) } }
  readonly featherData: DataTexture
  readonly state: Float32Array

  constructor(count: number) {
    this.state = new Float32Array(count * 4)
    this.featherData = new DataTexture(this.state, count, 1, RGBAFormat, FloatType)
    this.featherData.needsUpdate = true
    this.uniforms = {
      uFluff: { value: new Float32Array(REGIONS.length) },
      uDepth: { value: new Float32Array(DEPTH.map((d) => d * MM)) },
      uRuffle: { value: 0 },
      uWet: { value: 0 },
      uHunch: { value: 0 },
      uShadeAt: { value: new Vector3() },
      uShadeDown: { value: new Vector3(0, -1, 0) },
      uTuck: { value: 1 },
      uFold: { value: new Vector2(1, 1) },
      uTime: { value: 0 },
      uFlutter: { value: 0 },
      uLag: { value: new Vector3() },
      uFeather: { value: this.featherData },
      uShowRows: { value: 0 },
      uAtlasSize: { value: 2048 },
      uCards: { value: null },
      uCardVertices: { value: 1 },
      uRowColor: { value: [...ROW_COLORS, ...REGION_COLORS].map((c) => new Color(c)) },
    }
    const feather = (kind: 'body' | 'rig') =>
      new MeshPhysicalMaterial({
        name: kind === 'body' ? 'body feathers' : 'flight feathers',
        vertexColors: true,
        roughness: kind === 'body' ? 0.9 : 0.68,
        specularIntensity: kind === 'body' ? 0.18 : 0.45,
        side: DoubleSide,
        alphaTest: 0.42,
        alphaToCoverage: true,
        // Edge alpha only decides how many samples are covered. It is not written to the render target, so the background does not glow through
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: ZeroFactor,
        blendSrcAlpha: ZeroFactor,
        blendDstAlpha: OneFactor,
        // White fluff scatters the light, so single barbs hardly show. Flight feathers are crisp
        normalScale: new Vector2(kind === 'body' ? 0.2 : 0.55, kind === 'body' ? 0.2 : 0.55),
        // A weak gloss that stretches along the barbs
        ...(kind === 'body'
          ? { sheen: 0.2, sheenRoughness: 0.6, sheenColor: new Color(0.66, 0.66, 0.68) }
          : { anisotropy: 0.55, anisotropyRotation: 0.75 }),
      })
    this.body = feather('body')
    this.rig = feather('rig')
    Object.assign((this.body.defines ??= {}), { BODY_FEATHER: '', USE_PACKED_NORMALMAP: '' })
    Object.assign((this.rig.defines ??= {}), { RIG_FEATHER: '', USE_PACKED_NORMALMAP: '' })
    this.hull = new MeshPhysicalMaterial({ name: 'down', vertexColors: true, roughness: 1, specularIntensity: 0.1, side: FrontSide })
    Object.assign((this.hull.defines ??= {}), { HULL: '' })
    patch(this.body, 'body', this.uniforms, false)
    patch(this.rig, 'rig', this.uniforms, false)
    patch(this.hull, 'hull', this.uniforms, false)
    const depth = (kind: Kind) => {
      const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide })
      patch(m, kind, this.uniforms, true)
      return m
    }
    this.bodyDepth = depth('body')
    this.rigDepth = depth('rig')
    this.hullDepth = depth('hull')
    this.cover = new MeshDepthMaterial({
      side: FrontSide,
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 4,
    })
    patch(this.cover, 'hull', this.uniforms, true)

    this.keratin = new MeshPhysicalMaterial({
      name: 'keratin',
      vertexColors: true,
      roughness: 0.5,
      specularIntensity: 0.7,
      clearcoat: 0.18,
      clearcoatRoughness: 0.35,
    })
    this.keratin.onBeforeCompile = (s) => {
      s.uniforms.uWet = this.uniforms.uWet
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aPart; varying vec3 vPart;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart;')
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
uniform float uWet;
varying vec3 vPart; // angle around the part (-1 to 1, 0 = front or top), units along its length, kind
float kh( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
float kn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f ); return mix( mix( kh( i ), kh( i + vec2( 1., 0. ) ), f.x ), mix( kh( i + vec2( 0., 1. ) ), kh( i + vec2( 1. ) ), f.x ), f.y ); }
// Kind 0 = tarsus and toes (large scutes in front, fine grain behind), 1 = claws, 2 = bill, 3 = skin and the inside of the mouth, 4 = feathered skin around the eye
float keratinHeight( vec3 p ) {
  if ( p.z < 0.5 ) {
    float front = 1. - smoothstep( 0.42, 0.62, abs( p.x ) );
    float y = p.y / 1.55 + 0.05 * sin( p.x * 5. );
    float f = fract( y );
    float scute = smoothstep( 0., 0.10, f ) * ( 0.55 + 0.45 * ( 1. - f ) );
    vec2 q = vec2( p.x * 9., p.y * 2.4 ); q.x += 0.5 * mod( floor( q.y ), 2. );
    vec2 c = abs( fract( q ) - 0.5 );
    float grain = 1. - smoothstep( 0.28, 0.5, max( c.x, c.y ) );
    return mix( grain * 0.00006, scute * 0.00011, front ) + 0.00002 * kn( p.xy * vec2( 30., 9. ) );
  }
  if ( p.z < 1.5 ) return 0.000012 * kn( vec2( p.x * 14., p.y * 1.2 ) );
  if ( p.z < 2.5 ) return 0.00003 * kn( vec2( p.x * 26., p.y * 0.55 ) ) + 0.000012 * kn( vec2( p.x * 70., p.y * 3. ) );
  if ( p.z > 3.5 ) return 0.;
  return 0.00004 * kn( vec2( p.x * 20., p.y * 6. ) );
}
float keratinRough( vec3 p ) { return kn( vec2( p.x * 8., p.y * 2. ) ); }`,
        )
        .replace('#include <normal_fragment_maps>', KERATIN)
        // The feathered lids get as dark as the wet face around them. White ones would look like the whites of eyes
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\nif ( vPart.z > 2.5 ) diffuseColor.rgb *= 1. - 0.52 * uWet;\nif ( vPart.z > 3.5 ) diffuseColor.rgb *= 0.93 + 0.1 * kn( vec2( vPart.x * 16., vPart.y * 1.4 ) );',
        )
        // They get a touch more light from the sky, to match the white feathers around them
        .replace(
          '#include <lights_fragment_end>',
          '#include <lights_fragment_end>\nif ( vPart.z > 2.5 ) reflectedLight.indirectDiffuse *= 1.04;',
        )
    }
    this.keratin.customProgramCacheKey = () => 'enaga-keratin'

    // Iris and pupil. They sit behind the cornea, so they shift slightly with the viewing angle
    this.iris = new MeshPhysicalMaterial({ name: 'iris', roughness: 0.6, specularIntensity: 0.1 })
    this.iris.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.eye)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aEye; varying vec3 vEye;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEye = aEye;')
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vEye; uniform float uPupil; uniform vec3 uIris;')
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
{
  vec3 e = normalize( vEye );
  float a = acos( clamp( e.x, -1., 1. ) ), th = atan( e.y, e.z );
  float edge = 0.80, pupil = mix( 0.48, 0.66, uPupil );
  float fiber = 0.75 + 0.25 * sin( th * 46. + 3. * sin( th * 7. ) ) * sin( th * 19. );
  float ring = smoothstep( pupil, pupil + 0.05, a );
  vec3 c = uIris * fiber * mix( 1.9, 0.75, smoothstep( pupil, edge, a ) );
  c = mix( vec3( 0.0015 ), c, ring );
  c *= 1. - smoothstep( edge - 0.06, edge + 0.03, a ) * 0.94;
  diffuseColor.rgb = c;
}`,
        )
    }
    this.iris.customProgramCacheKey = () => 'enaga-iris'
    // At a grazing angle the wet surface would mirror the sky as a white line along the eyelid, so that part is toned down
    this.cornea = new MeshPhysicalMaterial({
      name: 'cornea',
      color: 0x000000,
      roughness: 0.035,
      ior: 1.376,
      specularIntensity: 1,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    })
    this.cornea.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\nmaterial.specularF90 = 0.2;',
      )
    }
    this.cornea.customProgramCacheKey = () => 'enaga-cornea'
  }

  /** When the body feather geometry is swapped, swap the texture that holds its per-feather values too */
  setCards(t: DataTexture): void {
    this.uniforms.uCards.value = t
    this.uniforms.uCardVertices.value = t.userData.vertices as number
  }
  setAtlas(a: FeatherAtlas): void {
    for (const m of [this.body, this.rig]) {
      m.map = a.color.texture
      m.normalMap = a.detail.texture
      m.needsUpdate = true
    }
    for (const m of [this.bodyDepth, this.rigDepth]) {
      m.map = a.color.texture
      m.alphaTest = 0.4
      m.needsUpdate = true
    }
    this.uniforms.uAtlasSize.value = a.size
  }

  dispose(): void {
    for (const m of [
      this.body,
      this.rig,
      this.hull,
      this.bodyDepth,
      this.rigDepth,
      this.hullDepth,
      this.cover,
      this.keratin,
      this.iris,
      this.cornea,
    ])
      m.dispose()
    this.featherData.dispose()
  }
}
