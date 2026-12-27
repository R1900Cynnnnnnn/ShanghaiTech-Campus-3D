import * as THREE from 'three';
import type { Vec3 } from '../types/campus';
import type { GlobalArtUniforms } from './CelMaterialFactory';
import { getProceduralPbrTextures } from './ProceduralTextures';

export type CampusRoadSurfaceKind =
  | 'asphalt'
  | 'pedestrian_stone'
  | 'plaza_granite'
  | 'garage_ramp';

export interface CampusRoadMaterialOptions {
  isCrosswalk?: boolean;
  isGarageFloor?: boolean;
  surfaceKind?: CampusRoadSurfaceKind;
  uniforms: GlobalArtUniforms;
}

const MAX_ROAD_LAMPS = 8;
const MAX_TUNNEL_BOUNDS = 4;

// Shared singleton uniforms referenced by all campus road & garage floor materials
const sharedLampPositions: THREE.Vector3[] = Array.from(
  { length: MAX_ROAD_LAMPS },
  () => new THREE.Vector3(0, -9999, 0)
);
const sharedLampCountUniform: THREE.IUniform<number> = { value: 0 };
const sharedLampPositionsUniform: THREE.IUniform<THREE.Vector3[]> = {
  value: sharedLampPositions,
};

const sharedTunnelBounds: THREE.Vector4[] = Array.from(
  { length: MAX_TUNNEL_BOUNDS },
  () => new THREE.Vector4(0, 0, 0, 0)
);
const sharedTunnelCountUniform: THREE.IUniform<number> = { value: 0 };
const sharedTunnelBoundsUniform: THREE.IUniform<THREE.Vector4[]> = {
  value: sharedTunnelBounds,
};

// Pre-allocated scratch arrays to keep updateRoadLampUniforms zero-allocation
const bestDistSq = new Float64Array(MAX_ROAD_LAMPS);
const bestIndices = new Int32Array(MAX_ROAD_LAMPS);

export function updateRoadLampUniforms(playerPos: Vec3, allLamps: Vec3[]): void {
  const total = allLamps.length;
  const targetCount = Math.min(total, MAX_ROAD_LAMPS);

  for (let k = 0; k < MAX_ROAD_LAMPS; k++) {
    bestDistSq[k] = Infinity;
    bestIndices[k] = -1;
  }

  for (let i = 0; i < total; i++) {
    const lamp = allLamps[i];
    const dx = lamp.x - playerPos.x;
    const dy = lamp.y - playerPos.y;
    const dz = lamp.z - playerPos.z;
    const d2 = dx * dx + dy * dy + dz * dz;

    if (d2 >= bestDistSq[MAX_ROAD_LAMPS - 1]) {
      continue;
    }

    let insertAt = MAX_ROAD_LAMPS - 1;
    while (insertAt > 0 && d2 < bestDistSq[insertAt - 1]) {
      bestDistSq[insertAt] = bestDistSq[insertAt - 1];
      bestIndices[insertAt] = bestIndices[insertAt - 1];
      insertAt--;
    }
    bestDistSq[insertAt] = d2;
    bestIndices[insertAt] = i;
  }

  for (let k = 0; k < targetCount; k++) {
    const idx = bestIndices[k];
    if (idx >= 0) {
      const lamp = allLamps[idx];
      sharedLampPositions[k].set(lamp.x, lamp.y, lamp.z);
    } else {
      sharedLampPositions[k].set(0, -9999, 0);
    }
  }
  for (let k = targetCount; k < MAX_ROAD_LAMPS; k++) {
    sharedLampPositions[k].set(0, -9999, 0);
  }
  sharedLampCountUniform.value = targetCount;
}

export function setRoadTunnelBounds(
  bounds: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>
): void {
  const count = Math.min(bounds.length, MAX_TUNNEL_BOUNDS);
  for (let i = 0; i < count; i++) {
    const b = bounds[i];
    sharedTunnelBounds[i].set(b.minX, b.maxX, b.minZ, b.maxZ);
  }
  for (let i = count; i < MAX_TUNNEL_BOUNDS; i++) {
    sharedTunnelBounds[i].set(0, 0, 0, 0);
  }
  sharedTunnelCountUniform.value = count;
}

function resolveSurfaceKindNumber(opts: CampusRoadMaterialOptions): number {
  if (opts.surfaceKind === 'pedestrian_stone') return 1.0;
  if (opts.surfaceKind === 'plaza_granite') return 2.0;
  if (opts.surfaceKind === 'garage_ramp' || opts.isGarageFloor) return 3.0;
  return 0.0;
}

export function createCampusRoadMaterial(
  opts: CampusRoadMaterialOptions
): THREE.MeshStandardMaterial {
  const kindNum = resolveSurfaceKindNumber(opts);
  const pbrKind =
    kindNum > 1.5 && kindNum < 2.5
      ? 'plazaGranite'
      : kindNum > 0.5 && kindNum < 1.5
        ? 'stone'
        : 'asphalt';
  const pbrSet = getProceduralPbrTextures(pbrKind);

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    normalMap: pbrSet.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: pbrSet.roughnessMap,
    roughness: kindNum > 0.5 && kindNum < 2.5 ? 0.56 : 0.68,
    metalness: 0.06,
    envMapIntensity: 1.05,
    side: THREE.FrontSide,
  });

  const roadUniforms = {
    uIsCrosswalk: { value: opts.isCrosswalk ? 1.0 : 0.0 },
    uIsGarageFloor: { value: opts.isGarageFloor ? 1.0 : 0.0 },
    uSurfaceKind: { value: kindNum },
    uLampPositions: sharedLampPositionsUniform,
    uLampCount: sharedLampCountUniform,
    uTunnelBounds: sharedTunnelBoundsUniform,
    uTunnelBoundCount: sharedTunnelCountUniform,
    uTime: opts.uniforms.uTime,
    uSunDir: opts.uniforms.uSunDir,
    uSunColor: opts.uniforms.uSunColor,
    uShadowTint: opts.uniforms.uShadowTint,
    uSkyTopColor: opts.uniforms.uSkyTopColor,
    uSkyHorizonColor: opts.uniforms.uSkyHorizonColor,
    uNightFactor: opts.uniforms.uNightFactor,
  };

  material.customProgramCacheKey = () =>
    `campus_road_v2_${kindNum}_${opts.isCrosswalk ? 1 : 0}_${opts.isGarageFloor ? 1 : 0}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, roadUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRoadWorldPos;
varying vec3 vRoadWorldNormal;
varying vec2 vRoadUv;
varying float vRoadViewDist;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 rWorldPos = vec4( transformed, 1.0 );
vec3 rWorldNorm = objectNormal;
#ifdef USE_INSTANCING
  rWorldPos = instanceMatrix * rWorldPos;
  rWorldNorm = mat3( instanceMatrix ) * rWorldNorm;
#endif
rWorldPos = modelMatrix * rWorldPos;
rWorldNorm = normalize( mat3( modelMatrix ) * rWorldNorm );
vRoadWorldPos = rWorldPos.xyz;
vRoadWorldNormal = rWorldNorm;
#ifdef USE_UV
  vRoadUv = uv;
#else
  vRoadUv = rWorldPos.xz * 0.1;
#endif
vRoadViewDist = length( cameraPosition - rWorldPos.xyz );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uIsCrosswalk;
uniform float uIsGarageFloor;
uniform float uSurfaceKind;
uniform vec3 uLampPositions[8];
uniform int uLampCount;
uniform vec4 uTunnelBounds[4];
uniform int uTunnelBoundCount;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizonColor;
uniform float uNightFactor;

varying vec3 vRoadWorldPos;
varying vec3 vRoadWorldNormal;
varying vec2 vRoadUv;
varying float vRoadViewDist;

float roadAaLine( float coord, float center, float halfWidth ) {
  float d = abs( coord - center );
  float w = max( fwidth( coord ), 0.0005 );
  return 1.0 - smoothstep( halfWidth - w, halfWidth + w, d );
}

float roadTileHash( vec2 p ) {
  p = fract( p * vec2( 127.1, 311.7 ) );
  p += dot( p, p + 34.23 );
  return fract( p.x * p.y );
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float roadSunExposure = 1.0;
for ( int i = 0; i < 4; i ++ ) {
  if ( i < uTunnelBoundCount ) {
    vec4 b = uTunnelBounds[i];
    float dxIn = min( vRoadWorldPos.x - b.x, b.y - vRoadWorldPos.x );
    float dzIn = min( vRoadWorldPos.z - b.z, b.w - vRoadWorldPos.z );
    float minIn = min( dxIn, dzIn );
    if ( minIn > 0.0 ) {
      roadSunExposure *= ( 1.0 - smoothstep( 0.0, 6.0, minIn ) );
    }
  }
}
if ( vRoadWorldPos.y < -0.35 ) {
  roadSunExposure *= ( 1.0 - smoothstep( -0.35, -1.8, vRoadWorldPos.y ) );
}

vec3 roadAlbedo = vec3( 0.196, 0.220, 0.259 );
float roadWetMask = 0.65;
vec3 roadExtraGlow = vec3( 0.0 );

// Subtle world-space puddle mask for PMREM sky & streetlamp reflections
float puddleField = sin( vRoadWorldPos.x * 0.18 + 0.7 ) * cos( vRoadWorldPos.z * 0.21 - 0.4 )
  + 0.5 * sin( ( vRoadWorldPos.x + vRoadWorldPos.z ) * 0.43 );
float puddleMask = smoothstep( 0.45, 0.92, puddleField );

if ( uSurfaceKind > 0.5 && uSurfaceKind < 2.5 ) {
  // Authentic Zhangjiang campus running-bond 60x30cm bush-hammered granite pavers + dark basalt border curbs
  vec2 tileScale = vec2( 0.62, 0.31 );
  float rowIdx = floor( vRoadWorldPos.z / tileScale.y );
  vec2 tileCoord = vec2( vRoadWorldPos.x / tileScale.x + mod( rowIdx, 2.0 ) * 0.5, vRoadWorldPos.z / tileScale.y );
  vec2 tileId = floor( tileCoord );
  vec2 tileLocal = fract( tileCoord );
  vec2 tileDeriv = max( fwidth( tileCoord ), vec2( 0.0005 ) );
  vec2 gridDist = min( tileLocal, 1.0 - tileLocal ) / tileDeriv;
  float joint = 1.0 - clamp( min( gridDist.x, gridDist.y ) * 0.85, 0.0, 1.0 );
  float distFade = 1.0 - smoothstep( 55.0, 155.0, vRoadViewDist );

  float rnd = roadTileHash( tileId );
  float crystalSpeck = roadTileHash( floor( vRoadWorldPos.xz * 28.0 ) ) - 0.5;
  float macroWeather = sin( vRoadWorldPos.x * 0.09 + 0.4 ) * cos( vRoadWorldPos.z * 0.08 - 0.3 ) * 0.045;

  // Dark grey basalt border strip along outer walkway edges
  float borderBand = 1.0 - smoothstep( 0.09, 0.115, min( vRoadUv.x, 1.0 - vRoadUv.x ) );
  vec3 warmGranite = uSurfaceKind > 1.5
    ? vec3( 0.755, 0.728, 0.678 )
    : vec3( 0.705, 0.642, 0.578 );
  vec3 basaltTrim = vec3( 0.365, 0.382, 0.405 );
  vec3 baseStone = mix( warmGranite, basaltTrim, borderBand * 0.85 );

  vec3 tileShade = baseStone * ( 0.955 + rnd * 0.085 + crystalSpeck * 0.045 * distFade + macroWeather );
  vec3 jointColor = baseStone * 0.78;
  roadAlbedo = mix( tileShade, jointColor, joint * 0.48 * distFade );
  roadWetMask = 0.34;
  roughnessFactor = mix( 0.58, 0.20, puddleMask * 0.45 );
} else if ( uSurfaceKind > 2.5 || uIsGarageFloor > 0.5 ) {
  float grain = sin( vRoadWorldPos.x * 7.5 ) * cos( vRoadWorldPos.z * 7.5 ) * 0.012;
  vec3 epoxyBase = vec3( 0.325, 0.361, 0.400 ) + vec3( grain );

  if ( uIsGarageFloor > 0.5 ) {
    float stallX = abs( fract( vRoadWorldPos.x * 0.35 ) - 0.5 );
    float sw = max( fwidth( vRoadWorldPos.x * 0.35 ), 0.002 );
    float stallLine = ( 1.0 - smoothstep( 0.02 - sw, 0.02 + sw, stallX ) ) * 0.62;
    roadAlbedo = mix( epoxyBase, vec3( 0.90, 0.92, 0.95 ), stallLine );
    roadWetMask = 0.55;
    roughnessFactor = mix( 0.38, 0.24, stallLine );
  } else {
    float grooveCoord = vRoadUv.y * 2.8;
    float groovePhase = abs( fract( grooveCoord ) - 0.5 );
    float gw = max( fwidth( grooveCoord ), 0.002 );
    float groove = 1.0 - smoothstep( 0.18 - gw, 0.18 + gw, groovePhase );
    vec3 concreteRamp = vec3( 0.388, 0.416, 0.451 ) - vec3( 0.055 ) * groove;

    float edgeStrip = clamp( roadAaLine( vRoadUv.x, 0.09, 0.022 ) + roadAaLine( vRoadUv.x, 0.91, 0.022 ), 0.0, 1.0 );
    float hazardPhase = step( 0.5, fract( vRoadUv.y * 1.4 ) );
    vec3 hazardCol = mix( vec3( 0.16, 0.18, 0.21 ), vec3( 0.92, 0.72, 0.16 ), hazardPhase );
    roadAlbedo = mix( concreteRamp, hazardCol, edgeStrip * 0.88 );

    float chevX = abs( vRoadUv.x - 0.5 );
    float chevY = fract( vRoadUv.y * 0.32 - chevX * 1.5 );
    float chevMask = smoothstep( 0.08, 0.14, chevX ) * ( 1.0 - smoothstep( 0.24, 0.30, chevX ) );
    float chevStripe = ( 1.0 - smoothstep( 0.04, 0.08, abs( chevY - 0.45 ) ) ) * chevMask;
    roadAlbedo = mix( roadAlbedo, vec3( 0.86, 0.95, 1.0 ), chevStripe * 0.65 );
    roadExtraGlow += vec3( 0.45, 0.85, 1.05 ) * chevStripe * 0.65;
    roadWetMask = 0.36;
    roughnessFactor = 0.62;
  }
} else {
  float grain1 = sin( vRoadWorldPos.x * 3.1 ) * cos( vRoadWorldPos.z * 3.1 );
  float grain2 = sin( vRoadWorldPos.x * 11.7 + vRoadWorldPos.z * 9.3 );
  float aggHash = ( roadTileHash( floor( vRoadWorldPos.xz * 22.0 ) ) - 0.5 ) * 0.045;
  float microShade = ( grain1 * 0.5 + grain2 * 0.5 ) * 0.016 + aggHash;
  // Realistic dual wheel-track wear sheen in each traffic lane
  float wheelWear = exp( -pow( ( vRoadUv.x - 0.22 ) * 16.0, 2.0 ) )
    + exp( -pow( ( vRoadUv.x - 0.36 ) * 16.0, 2.0 ) )
    + exp( -pow( ( vRoadUv.x - 0.64 ) * 16.0, 2.0 ) )
    + exp( -pow( ( vRoadUv.x - 0.78 ) * 16.0, 2.0 ) );
  // Concrete gutter apron & cast-iron storm drain grates every 14m along outer road curbs
  float gutterMask = 1.0 - smoothstep( 0.055, 0.068, min( vRoadUv.x, 1.0 - vRoadUv.x ) );
  vec3 asphaltBase = ( vec3( 0.165, 0.182, 0.212 ) + vec3( microShade ) ) * ( 1.0 - puddleMask * 0.20 - wheelWear * 0.08 );
  asphaltBase = mix( asphaltBase, vec3( 0.42, 0.43, 0.44 ), gutterMask * 0.72 );

  float yellowL = roadAaLine( vRoadUv.x, 0.486, 0.007 );
  float yellowR = roadAaLine( vRoadUv.x, 0.514, 0.007 );
  float doubleYellow = clamp( yellowL + yellowR, 0.0, 1.0 );

  float edgeL = roadAaLine( vRoadUv.x, 0.08, 0.008 );
  float edgeR = roadAaLine( vRoadUv.x, 0.92, 0.008 );
  float edgeWhite = clamp( edgeL + edgeR, 0.0, 1.0 );

  float dashPhase = fract( vRoadUv.y * 0.25 );
  float dashMask = 1.0 - smoothstep( 0.42, 0.46, dashPhase );
  float laneDashes = clamp( roadAaLine( vRoadUv.x, 0.28, 0.006 ) + roadAaLine( vRoadUv.x, 0.72, 0.006 ), 0.0, 1.0 ) * dashMask;
  float whiteMark = clamp( edgeWhite + laneDashes, 0.0, 1.0 );

  if ( uIsCrosswalk > 0.5 ) {
    float zebraCoord = vRoadUv.x * 10.0;
    float zebraBand = abs( fract( zebraCoord ) - 0.5 );
    float zw = max( fwidth( zebraCoord ), 0.002 );
    float zebra = 1.0 - smoothstep( 0.24 - zw, 0.24 + zw, zebraBand );
    float edgeTrim = smoothstep( 0.06, 0.10, vRoadUv.x ) * ( 1.0 - smoothstep( 0.90, 0.94, vRoadUv.x ) );
    whiteMark = max( whiteMark, zebra * edgeTrim );
    doubleYellow *= 0.15;
  }

  vec3 yellowCol = vec3( 0.910, 0.722, 0.220 );
  float distFade = 1.0 - smoothstep( 110.0, 260.0, vRoadViewDist );
  float markingMask = clamp( doubleYellow + whiteMark, 0.0, 1.0 ) * distFade;
  vec3 markingColor = mix(
    vec3( 0.929, 0.949, 0.969 ),
    yellowCol,
    doubleYellow / max( doubleYellow + whiteMark, 0.001 )
  );

  roadAlbedo = mix( asphaltBase, markingColor, markingMask );
  roadWetMask = mix( mix( 0.68, 0.95, puddleMask ), 0.24, markingMask );
  roughnessFactor = mix( mix( 0.72, 0.14, puddleMask ), 0.52, markingMask );
}

diffuseColor.rgb = roadAlbedo;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 rN = normalize( vRoadWorldNormal );
  vec3 rV = normalize( cameraPosition - vRoadWorldPos );

  reflectedLight.directDiffuse *= roadSunExposure;
  reflectedLight.directSpecular *= roadSunExposure;

  vec3 safeRoadAlb = max( diffuseColor.rgb, vec3( 0.002 ) );
  float dLum = dot( reflectedLight.directDiffuse / safeRoadAlb, vec3( 0.299, 0.587, 0.114 ) );
  float rBand1 = smoothstep( 0.06, 0.16, dLum );
  float rBand2 = smoothstep( 0.30, 0.44, dLum );

  vec3 coolShadow = diffuseColor.rgb * mix( vec3( 0.115, 0.138, 0.195 ), uShadowTint, 0.55 ) * 0.16;
  vec3 midTone = diffuseColor.rgb * mix( uShadowTint, uSunColor, 0.55 ) * 0.54;
  vec3 litTone = reflectedLight.directDiffuse * 1.04 + diffuseColor.rgb * uSunColor * 0.02;
  vec3 roadCel = mix( coolShadow, midTone, rBand1 );
  roadCel = mix( roadCel, litTone, rBand2 );
  reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, roadCel, 0.16 );

  // Nearest 8 streetlamp anisotropic pools at dusk/night
  float lampActivity = smoothstep( 0.18, 0.62, uNightFactor );
  if ( lampActivity > 0.01 ) {
    vec2 viewDirXZ = normalize( rV.xz + vec2( 1e-5 ) );
    for ( int i = 0; i < 8; i ++ ) {
      if ( i < uLampCount ) {
        vec3 lampPos = uLampPositions[i];
        vec2 delta = vRoadWorldPos.xz - lampPos.xz;
        float along = dot( delta, viewDirXZ );
        vec2 perpVec = delta - viewDirXZ * along;
        float perp = length( perpVec );
        float anisoDist2 = ( along * along ) * 0.20 + ( perp * perp ) * 1.35;
        float pool = exp( -anisoDist2 * 0.055 );
        float corePool = exp( -dot( delta, delta ) * 0.045 );
        float intensity = ( pool * 0.68 * roadWetMask + corePool * 0.45 ) * lampActivity;
        reflectedLight.indirectSpecular += vec3( 1.0, 0.82, 0.54 ) * intensity * 0.65;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3( 1.0, 0.82, 0.54 ) * intensity * 0.45;
      }
    }
  }

  // Analytic overhead LED pools inside underground garage floor & ramp
  if ( uSurfaceKind > 2.5 || uIsGarageFloor > 0.5 ) {
    vec2 cell = fract( vRoadWorldPos.xz * vec2( 0.14, 0.14 ) ) - 0.5;
    float d2 = dot( cell * vec2( 1.0, 1.8 ), cell * vec2( 1.0, 1.8 ) );
    float ledPool = exp( -d2 * 14.0 ) * ( 1.0 - roadSunExposure * 0.65 );
    reflectedLight.indirectDiffuse += vec3( 0.82, 0.94, 1.0 ) * ledPool * 0.55;
  }

  totalEmissiveRadiance += roadExtraGlow;
}`
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
float roadFog = smoothstep( 290.0, 990.0, vRoadViewDist );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uSkyHorizonColor, roadFog * 0.46 * roadSunExposure );`
      );
  };

  opts.uniforms.registerCsmMaterial?.(material);

  return material;
}
