import * as THREE from 'three';
import {
  getProceduralPbrTextures,
  type PbrSurfaceMaterialKind,
} from './ProceduralTextures';

export interface GlobalArtUniforms {
  uTime: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uShadowTint: THREE.IUniform<THREE.Color>;
  uSkyTopColor: THREE.IUniform<THREE.Color>;
  uSkyHorizonColor: THREE.IUniform<THREE.Color>;
  uNightFactor: THREE.IUniform<number>;
  uWindDir: THREE.IUniform<THREE.Vector2>;
  uWindStrength: THREE.IUniform<number>;
  uViewportSize: THREE.IUniform<THREE.Vector2>;
  registerCsmMaterial?: (mat: THREE.Material) => void;
}

export const CAMPUS_PALETTE = {
  brick: '#9E2F2C',
  stone: '#E8E0D1',
  bronze: '#2A2F38',
  glassDark: '#234F69',
  glassSky: '#4A8BAE',
  libraryGrc: '#F0ECE3',
  bamboo: '#C5935D',
  willowDark: '#3D8A46',
  willowTip: '#9EE052',
  sakuraLight: '#FFD6E5',
  sakuraMid: '#E8769C',
  sakuraShadow: '#B8507E',
  asphalt: '#323842',
  lawn: '#56A343',
  lawnAccent: '#69B84F',
} as const;

export interface CelMaterialOptions {
  color: string;
  shadowTint?: string;
  specMask?: number;
  translucency?: number;
  gridScale?: number;
  gridColor?: string;
  emissiveColor?: string;
  emissiveIntensity?: number;
  nightEmissive?: boolean;
  uniforms: GlobalArtUniforms;
  doubleSided?: boolean;
  map?: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  normalScale?: number;
  roughness?: number;
  metalness?: number;
  triplanarScale?: number;
  microDetail?: number;
  useUvGrid?: boolean;
  interiorDepth?: number;
  isGlass?: boolean;
  transparent?: boolean;
  opacity?: number;
  pbrKind?: PbrSurfaceMaterialKind;
}

export function createGlobalArtUniforms(): GlobalArtUniforms {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.43).normalize() },
    uSunColor: { value: new THREE.Color('#FFF8EB') },
    uShadowTint: { value: new THREE.Color('#5E629C') },
    uSkyTopColor: { value: new THREE.Color('#2E7BE0') },
    uSkyHorizonColor: { value: new THREE.Color('#B5E0FF') },
    uNightFactor: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0.85, 0.52).normalize() },
    uWindStrength: { value: 1.0 },
    uViewportSize: { value: new THREE.Vector2(1280, 720) },
  };
}

/**
 * Helper to bind shared GlobalArtUniforms onto a cloned UniformsLib.lights object
 * without breaking singleton IUniform references.
 */
export function attachGlobalUniformsWithLights(
  uniforms: GlobalArtUniforms,
  extraUniforms: Record<string, THREE.IUniform>
): Record<string, THREE.IUniform> {
  const merged = THREE.UniformsUtils.clone(THREE.UniformsLib.lights) as Record<
    string,
    THREE.IUniform
  >;
  merged.uTime = uniforms.uTime;
  merged.uSunDir = uniforms.uSunDir;
  merged.uSunColor = uniforms.uSunColor;
  merged.uShadowTint = uniforms.uShadowTint;
  merged.uSkyTopColor = uniforms.uSkyTopColor;
  merged.uSkyHorizonColor = uniforms.uSkyHorizonColor;
  merged.uNightFactor = uniforms.uNightFactor;
  merged.uWindDir = uniforms.uWindDir;
  merged.uWindStrength = uniforms.uWindStrength;
  merged.uViewportSize = uniforms.uViewportSize;

  for (const key of Object.keys(extraUniforms)) {
    merged[key] = extraUniforms[key];
  }
  return merged;
}

export function updateGlobalArtUniforms(
  uniforms: GlobalArtUniforms,
  patch: Partial<{
    time: number;
    sunDir: THREE.Vector3;
    sunColor: THREE.ColorRepresentation;
    shadowTint: THREE.ColorRepresentation;
    skyTopColor: THREE.ColorRepresentation;
    skyHorizonColor: THREE.ColorRepresentation;
    nightFactor: number;
    windDir: THREE.Vector2;
    windStrength: number;
    viewportWidth: number;
    viewportHeight: number;
  }>
): void {
  if (patch.time !== undefined) uniforms.uTime.value = patch.time;
  if (patch.sunDir) uniforms.uSunDir.value.copy(patch.sunDir).normalize();
  if (patch.sunColor !== undefined) uniforms.uSunColor.value.set(patch.sunColor);
  if (patch.shadowTint !== undefined) uniforms.uShadowTint.value.set(patch.shadowTint);
  if (patch.skyTopColor !== undefined) uniforms.uSkyTopColor.value.set(patch.skyTopColor);
  if (patch.skyHorizonColor !== undefined) uniforms.uSkyHorizonColor.value.set(patch.skyHorizonColor);
  if (patch.nightFactor !== undefined) uniforms.uNightFactor.value = patch.nightFactor;
  if (patch.windDir) uniforms.uWindDir.value.copy(patch.windDir).normalize();
  if (patch.windStrength !== undefined) uniforms.uWindStrength.value = patch.windStrength;
  if (patch.viewportWidth !== undefined && patch.viewportHeight !== undefined) {
    uniforms.uViewportSize.value.set(patch.viewportWidth, patch.viewportHeight);
  }
}

const METRIC_TILE_METERS: Partial<Record<PbrSurfaceMaterialKind, number>> = {
  brick: 2.2,
  stone: 3.2,
  libraryGrc: 3.6,
  bronze: 2.0,
  plazaGranite: 2.2,
  bamboo: 1.8,
  asphalt: 3.8,
  turf: 4.8,
  track: 2.0,
};

const CANONICAL_PBR_ALBEDO: Partial<Record<PbrSurfaceMaterialKind, string>> = {
  brick: '#9E2F2C',
  stone: '#E8E0D1',
  libraryGrc: '#F0ECE3',
  plazaGranite: '#D6CEC0',
  bamboo: '#C5935D',
  turf: '#54A141',
  track: '#B83B2E',
};

export function createCelMaterial(opts: CelMaterialOptions): THREE.MeshStandardMaterial {
  const rawBaseColor = new THREE.Color(opts.color);
  const customShadow = opts.shadowTint ? new THREE.Color(opts.shadowTint) : new THREE.Color('#5E629C');
  const gridColor = opts.gridColor
    ? new THREE.Color(opts.gridColor)
    : rawBaseColor.clone().multiplyScalar(0.55);
  const emissiveColor = opts.emissiveColor
    ? new THREE.Color(opts.emissiveColor)
    : new THREE.Color('#000000');

  const specMask = opts.specMask ?? 0.08;
  const isGlass = Boolean(opts.isGlass || specMask >= 0.78);
  const pbrSet = opts.pbrKind ? getProceduralPbrTextures(opts.pbrKind) : undefined;

  const hasCalibratedAlbedo =
    opts.pbrKind === 'brick' ||
    opts.pbrKind === 'stone' ||
    opts.pbrKind === 'libraryGrc' ||
    opts.pbrKind === 'plazaGranite' ||
    opts.pbrKind === 'bamboo' ||
    opts.pbrKind === 'turf' ||
    opts.pbrKind === 'track' ||
    opts.pbrKind === 'bark';

  const map = opts.map ?? (hasCalibratedAlbedo ? pbrSet?.map : undefined);
  const normalMap = opts.normalMap ?? pbrSet?.normalMap;
  const roughnessMap = opts.roughnessMap ?? pbrSet?.roughnessMap;

  const baseColor = rawBaseColor.clone();
  if (!opts.map && opts.pbrKind && CANONICAL_PBR_ALBEDO[opts.pbrKind]) {
    const ref = new THREE.Color(CANONICAL_PBR_ALBEDO[opts.pbrKind]!);
    baseColor.setRGB(
      Math.min(1.32, Math.max(0.45, rawBaseColor.r / Math.max(0.04, ref.r))),
      Math.min(1.32, Math.max(0.45, rawBaseColor.g / Math.max(0.04, ref.g))),
      Math.min(1.32, Math.max(0.45, rawBaseColor.b / Math.max(0.04, ref.b)))
    );
  }

  const metricTile =
    !opts.map && !opts.useUvGrid && opts.pbrKind && METRIC_TILE_METERS[opts.pbrKind]
      ? METRIC_TILE_METERS[opts.pbrKind]!
      : 0.0;

  const isTurf = opts.pbrKind === 'turf';
  const roughness =
    opts.roughness ??
    (isTurf
      ? 0.95
      : isGlass
        ? 0.08
        : specMask > 0.6
          ? 0.34
          : specMask > 0.3
            ? 0.56
            : 0.82);
  const metalness =
    opts.metalness ??
    (isTurf ? 0.0 : isGlass ? 0.12 : specMask > 0.62 ? 0.72 : specMask > 0.35 ? 0.25 : 0.02);

  const emissiveIntensity =
    opts.emissiveIntensity ??
    (opts.nightEmissive && opts.emissiveColor ? 1.85 : opts.emissiveColor ? 1.25 : 0.0);

  const commonParams: THREE.MeshStandardMaterialParameters = {
    color: baseColor,
    roughness,
    metalness,
    emissive: emissiveColor,
    emissiveIntensity: opts.nightEmissive ? 0.0 : emissiveIntensity,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1.0,
    envMapIntensity: isTurf ? 0.14 : isGlass ? 1.35 : 0.65,
  };

  if (map) {
    commonParams.map = map;
  }
  if (normalMap) {
    commonParams.normalMap = normalMap;
    const ns = opts.normalScale ?? (opts.pbrKind === 'brick' ? 1.05 : opts.pbrKind === 'plazaGranite' ? 0.85 : 0.72);
    commonParams.normalScale = new THREE.Vector2(ns, ns);
  }
  if (roughnessMap) {
    commonParams.roughnessMap = roughnessMap;
  }

  const material: THREE.MeshStandardMaterial = isGlass
    ? new THREE.MeshPhysicalMaterial({
        ...commonParams,
        clearcoat: 0.85,
        clearcoatRoughness: 0.08,
        ior: 1.52,
        reflectivity: 0.9,
      })
    : new THREE.MeshStandardMaterial(commonParams);

  // Suppress old wireframe grid whenever a real 2K metric PBR albedo texture is active
  const gridScale = metricTile > 0.001 && map ? 0.0 : (opts.gridScale ?? 0.0);
  const microDetail = opts.microDetail ?? (metricTile > 0.001 ? 0.08 : gridScale > 0.001 ? 0.14 : 0.06);
  const triplanarScale = opts.triplanarScale ?? (gridScale > 0.001 ? Math.max(0.5, gridScale) : 1.0);
  const interiorDepth = opts.interiorDepth ?? (isGlass && opts.nightEmissive ? 1.0 : 0.0);

  const celUniforms = {
    uTime: opts.uniforms.uTime,
    uSunDir: opts.uniforms.uSunDir,
    uSunColor: opts.uniforms.uSunColor,
    uShadowTint: opts.uniforms.uShadowTint,
    uSkyTopColor: opts.uniforms.uSkyTopColor,
    uSkyHorizonColor: opts.uniforms.uSkyHorizonColor,
    uNightFactor: opts.uniforms.uNightFactor,
    uMaterialShadowTint: { value: customShadow },
    uHasCustomShadowTint: { value: opts.shadowTint ? 1.0 : 0.0 },
    uSpecMask: { value: specMask },
    uTranslucency: { value: opts.translucency ?? 0.0 },
    uGridScale: { value: gridScale },
    uGridColor: { value: gridColor },
    uEmissiveColor: { value: emissiveColor },
    uEmissiveIntensity: { value: emissiveIntensity },
    uNightEmissive: { value: opts.nightEmissive ? 1.0 : 0.0 },
    uTriplanarScale: { value: triplanarScale },
    uMicroDetail: { value: microDetail },
    uUseUvGrid: { value: opts.useUvGrid ? 1.0 : 0.0 },
    uInteriorDepth: { value: interiorDepth },
    uMetricTile: { value: metricTile },
  };

  material.customProgramCacheKey = () =>
    `cel_pbr_v4_${metricTile > 0 ? 1 : 0}_${gridScale > 0 ? 1 : 0}_${interiorDepth > 0 ? 1 : 0}_${opts.nightEmissive ? 1 : 0}_${isGlass ? 1 : 0}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, celUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCelWorldPos;
varying vec3 vCelWorldNormal;
varying vec2 vCelUv;
varying float vCelViewDist;
varying vec3 vCelViewX;
varying vec3 vCelViewY;
varying vec3 vCelViewZ;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 celWorldPos = vec4( transformed, 1.0 );
vec3 celWorldNormal = objectNormal;
#ifdef USE_INSTANCING
  celWorldPos = instanceMatrix * celWorldPos;
  mat3 celInstMat3 = mat3( instanceMatrix );
  celWorldNormal /= vec3(
    max( dot( celInstMat3[0], celInstMat3[0] ), 1e-6 ),
    max( dot( celInstMat3[1], celInstMat3[1] ), 1e-6 ),
    max( dot( celInstMat3[2], celInstMat3[2] ), 1e-6 )
  );
  celWorldNormal = celInstMat3 * celWorldNormal;
#endif
celWorldPos = modelMatrix * celWorldPos;
celWorldNormal = normalize( mat3( modelMatrix ) * celWorldNormal );
vCelWorldPos = celWorldPos.xyz;
vCelWorldNormal = celWorldNormal;
vCelViewX = ( viewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz;
vCelViewY = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
vCelViewZ = ( viewMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xyz;
#ifdef USE_UV
  vCelUv = uv;
#else
  vCelUv = celWorldPos.xz * 0.1;
#endif
vCelViewDist = length( cameraPosition - celWorldPos.xyz );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizonColor;
uniform float uNightFactor;
uniform vec3 uMaterialShadowTint;
uniform float uHasCustomShadowTint;
uniform float uSpecMask;
uniform float uTranslucency;
uniform float uGridScale;
uniform vec3 uGridColor;
uniform vec3 uEmissiveColor;
uniform float uEmissiveIntensity;
uniform float uNightEmissive;
uniform float uTriplanarScale;
uniform float uMicroDetail;
uniform float uUseUvGrid;
uniform float uInteriorDepth;
uniform float uMetricTile;

varying vec3 vCelWorldPos;
varying vec3 vCelWorldNormal;
varying vec2 vCelUv;
varying float vCelViewDist;
varying vec3 vCelViewX;
varying vec3 vCelViewY;
varying vec3 vCelViewZ;

float celHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float celValueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( celHash21( i ), celHash21( i + vec2( 1.0, 0.0 ) ), u.x ),
    mix( celHash21( i + vec2( 0.0, 1.0 ) ), celHash21( i + vec2( 1.0, 1.0 ) ), u.x ),
    u.y
  );
}

void celComputeMetricBasis(
  out vec3 geoN,
  out vec3 tangU,
  out vec3 tangV,
  out vec2 metricUv,
  out vec2 dUvDx,
  out vec2 dUvDy
) {
  geoN = normalize( vCelWorldNormal );
  if ( !gl_FrontFacing ) geoN = -geoN;
  if ( abs( geoN.y ) > 0.72 ) {
    tangU = vec3( 1.0, 0.0, 0.0 );
    tangV = vec3( 0.0, 0.0, 1.0 );
  } else {
    tangU = normalize( vec3( -geoN.z, 0.0, geoN.x ) + vec3( 1e-6, 0.0, 0.0 ) );
    tangV = normalize( cross( geoN, tangU ) );
    if ( tangV.y < 0.0 ) tangV = -tangV;
  }
  float invTile = 1.0 / max( uMetricTile, 0.05 );
  metricUv = vec2( dot( vCelWorldPos, tangU ), dot( vCelWorldPos, tangV ) ) * invTile;
  vec3 dPdx = dFdx( vCelWorldPos );
  vec3 dPdy = dFdy( vCelWorldPos );
  dUvDx = clamp( vec2( dot( dPdx, tangU ), dot( dPdx, tangV ) ) * invTile, vec2( -0.25 ), vec2( 0.25 ) );
  dUvDy = clamp( vec2( dot( dPdy, tangU ), dot( dPdy, tangV ) ) * invTile, vec2( -0.25 ), vec2( 0.25 ) );
}`
      )
      .replace(
        '#include <map_fragment>',
        `vec3 celGeoN_m;
vec3 celTangU_m;
vec3 celTangV_m;
vec2 celMetricUv_m;
vec2 celDUvDx_m;
vec2 celDUvDy_m;
celComputeMetricBasis( celGeoN_m, celTangU_m, celTangV_m, celMetricUv_m, celDUvDx_m, celDUvDy_m );

#ifdef USE_MAP
  if ( uMetricTile > 0.001 ) {
    diffuseColor *= textureGrad( map, celMetricUv_m, celDUvDx_m, celDUvDy_m );
  } else {
    diffuseColor *= texture2D( map, vMapUv );
  }
#endif

vec3 celAbsN = abs( celGeoN_m );
bool celIsVertical = celAbsN.y < 0.72;
vec2 celWallAlong = vec2( dot( vCelWorldPos, celTangU_m ), vCelWorldPos.y );
vec2 celTriBase = celIsVertical ? celWallAlong : vCelWorldPos.xz;
if ( uUseUvGrid > 0.5 ) {
  celTriBase = vCelUv * max( uTriplanarScale, 1.0 );
}

if ( uMicroDetail > 0.001 ) {
  vec2 detailCoord = celTriBase * ( uTriplanarScale > 0.001 ? uTriplanarScale : 1.1 );
  float cellTone = ( celHash21( floor( detailCoord * 0.45 ) ) - 0.5 ) * 0.07;
  float macroA = celValueNoise( celTriBase * 0.075 ) - 0.5;
  float macroB = celValueNoise( celTriBase * 0.022 + vec2( 11.7, 5.3 ) ) - 0.5;
  float microFade = 1.0 - smoothstep( 120.0, 320.0, vCelViewDist );
  diffuseColor.rgb *= 1.0 + ( cellTone * uMicroDetail + ( macroA * 0.10 + macroB * 0.08 ) ) * microFade;
}

// Physical architectural ground-contact AO & rain-splash weathering along building bases & floor ledges
if ( uInteriorDepth < 0.001 && vCelWorldPos.y >= -0.05 ) {
  if ( celIsVertical ) {
    float groundContactAo = 0.80 + 0.20 * smoothstep( 0.0, 1.35, vCelWorldPos.y );
    float rainStreak = 0.96 + 0.04 * celValueNoise( vec2( celWallAlong.x * 1.35, vCelWorldPos.y * 0.18 ) );
    diffuseColor.rgb *= groundContactAo * rainStreak;
  }
}

if ( uGridScale > 0.001 ) {
  vec2 gridCoord = celTriBase * uGridScale;
  if ( celIsVertical && uUseUvGrid < 0.5 ) {
    float rowIdx = floor( gridCoord.y );
    gridCoord.x += mod( rowIdx, 2.0 ) * 0.5;
  }
  vec2 deriv = max( fwidth( gridCoord ), vec2( 0.0001 ) );
  vec2 grid = abs( fract( gridCoord - 0.5 ) - 0.5 ) / deriv;
  float line = 1.0 - min( min( grid.x, grid.y ), 1.0 );
  float distFade = 1.0 - smoothstep( 95.0, 250.0, vCelViewDist );
  diffuseColor.rgb = mix( diffuseColor.rgb, uGridColor, line * 0.28 * distFade );
}

// True 3D Tangent-Space Ray-Box Interior Mapping for Campus Curtain-Glass Windows
vec3 celInteriorGlow = vec3( 0.0 );
if ( uInteriorDepth > 0.001 && celIsVertical ) {
  vec3 viewDirW = normalize( vCelWorldPos - cameraPosition );
  vec3 roomRight = celTangU_m;
  vec3 roomUp = vec3( 0.0, 1.0, 0.0 );
  vec3 roomIn = -normalize( vec3( celGeoN_m.x, 0.0, celGeoN_m.z ) + vec3( 1e-6, 0.0, 0.0 ) );

  // Virtual 3.6m wide x 4.0m high x 4.2m deep ShanghaiTech labs, classrooms & offices
  vec2 roomGrid = vec2( celWallAlong.x / 3.6, max( 0.0, vCelWorldPos.y - 0.85 ) / 4.0 );
  vec2 roomCell = floor( roomGrid );
  vec2 roomUv = fract( roomGrid );
  float roomSeed = celHash21( roomCell );
  float roomSeed2 = celHash21( roomCell + vec2( 17.3, 9.1 ) );

  // Aluminum sub-mullion grid (3 panes per 3.6m room = 1.2m glass panes + upper transom bar + outer casement reveal)
  float subX = fract( roomUv.x * 3.0 );
  float frameX = smoothstep( 0.030, 0.052, subX ) * ( 1.0 - smoothstep( 0.948, 0.970, subX ) );
  float transomD = abs( roomUv.y - 0.74 );
  float frameY = smoothstep( 0.028, 0.052, roomUv.y )
    * ( 1.0 - smoothstep( 0.948, 0.972, roomUv.y ) )
    * smoothstep( 0.016, 0.032, transomD );
  float glassPaneMask = frameX * frameY;
  // Crisp 3D mullion bevel highlight & rubber gasket reveal groove right at glass-frame boundary
  float gasketAo = 1.0 - 0.42 * smoothstep( 0.0, 0.35, glassPaneMask ) * ( 1.0 - smoothstep( 0.65, 1.0, glassPaneMask ) );
  float mullionBevelX = smoothstep( 0.012, 0.034, subX ) * ( 1.0 - smoothstep( 0.034, 0.055, subX ) );
  float mullionBevelY = smoothstep( 0.010, 0.024, transomD ) * ( 1.0 - smoothstep( 0.024, 0.040, transomD ) );

  // Virtual 0.45m recessed window-reveal sun shadow cast onto the glass pane!
  vec3 sunW = normalize( uSunDir );
  float sunAlong = dot( sunW, roomRight );
  float sunElev = max( 0.12, sunW.y );
  float topShadowDepth = clamp( 0.16 * sunElev, 0.05, 0.18 );
  float topRevealShadow = smoothstep( 1.0 - topShadowDepth - 0.05, 1.0 - topShadowDepth + 0.02, roomUv.y );
  float sideShadowU = sunAlong >= 0.0 ? ( 1.0 - subX ) : subX;
  float sideRevealShadow = smoothstep( 0.88 - abs( sunAlong ) * 0.10, 0.96, sideShadowU );
  float revealOcclusion = 1.0 - clamp( max( topRevealShadow, sideRevealShadow * 0.75 ), 0.0, 1.0 ) * ( 0.52 * ( 1.0 - uNightFactor ) );

  // Ray-box intersection inside unit room [0..1]^3
  vec3 rd = vec3(
    dot( viewDirW, roomRight ) / 3.6,
    dot( viewDirW, roomUp ) / 4.0,
    max( 0.06, dot( viewDirW, roomIn ) / ( 4.2 * max( 0.5, uInteriorDepth ) ) )
  );
  vec3 ro = vec3( roomUv.x, roomUv.y, 0.0 );

  float tx = rd.x > 0.0 ? ( 1.0 - ro.x ) / max( rd.x, 1e-4 ) : -ro.x / min( rd.x, -1e-4 );
  float ty = rd.y > 0.0 ? ( 1.0 - ro.y ) / max( rd.y, 1e-4 ) : -ro.y / min( rd.y, -1e-4 );
  float tz = 1.0 / rd.z;
  float tHit = min( min( tx, ty ), tz );
  vec3 hitP = clamp( ro + rd * tHit, 0.0, 1.0 );

  bool hitCeiling = ( ty <= tx && ty <= tz && rd.y > 0.0 );
  bool hitFloor = ( ty <= tx && ty <= tz && rd.y <= 0.0 );
  bool hitBack = ( tz <= tx && tz <= ty );

  vec3 roomColor = vec3( 0.24, 0.26, 0.30 );
  float ceilingLed = 0.0;
  if ( hitCeiling ) {
    vec2 cGrid = fract( hitP.xz * vec2( 2.0, 2.0 ) );
    float ledPanel = step( 0.24, cGrid.x ) * step( cGrid.x, 0.76 ) * step( 0.22, cGrid.y ) * step( cGrid.y, 0.78 );
    ceilingLed = ledPanel;
    roomColor = mix( vec3( 0.34, 0.36, 0.40 ), vec3( 0.96, 0.93, 0.86 ), ledPanel * 0.85 );
  } else if ( hitFloor ) {
    float deskBand = step( 0.28, fract( hitP.z * 2.0 ) ) * step( fract( hitP.z * 2.0 ), 0.68 );
    roomColor = mix( vec3( 0.20, 0.19, 0.18 ), vec3( 0.42, 0.33, 0.23 ), deskBand * 0.65 );
  } else if ( hitBack ) {
    float shelfRows = step( 0.18, fract( hitP.y * 4.0 ) );
    float cabinet = step( hitP.y, 0.42 );
    float whiteboard = step( 0.44, hitP.y ) * step( hitP.y, 0.82 ) * step( 0.18, hitP.x ) * step( hitP.x, 0.82 );
    roomColor = mix( vec3( 0.28, 0.30, 0.34 ), vec3( 0.36, 0.27, 0.20 ) * ( 0.65 + 0.35 * shelfRows ), cabinet );
    roomColor = mix( roomColor, vec3( 0.74, 0.77, 0.80 ), whiteboard * ( roomSeed > 0.45 ? 0.75 : 0.0 ) );
  } else {
    roomColor = vec3( 0.26, 0.28, 0.32 ) * ( 1.05 - 0.38 * hitP.z );
  }

  // Partial roller blinds in ~22% of rooms
  float hasBlind = step( 0.78, roomSeed2 );
  float blindDrop = 0.52 + 0.34 * fract( roomSeed2 * 13.7 );
  float blindMask = hasBlind * step( blindDrop, roomUv.y );
  float blindSlat = 0.86 + 0.14 * sin( roomUv.y * 95.0 );
  roomColor = mix( roomColor, vec3( 0.76, 0.74, 0.69 ) * blindSlat, blindMask * 0.88 );

  float dayLit = 0.48 + 0.46 * step( 0.36, roomSeed );
  float nightOccupied = step( 0.26, roomSeed );
  vec3 lightTint = mix( vec3( 1.0, 0.84, 0.60 ), vec3( 0.88, 0.95, 1.0 ), step( 0.66, roomSeed2 ) );
  float depthAtten = 1.0 - 0.32 * hitP.z;

  float ndotv = clamp( dot( celGeoN_m, -viewDirW ), 0.0, 1.0 );
  float fresnel = 0.18 + 0.68 * pow( 1.0 - ndotv, 3.1 );
  vec3 reflDir = reflect( viewDirW, celGeoN_m );
  float skyGrad = clamp( reflDir.y * 1.38 + 0.28, 0.0, 1.0 );
  vec3 glassSkyRefl = mix( uSkyHorizonColor * 0.94, uSkyTopColor * 1.12, skyGrad );
  vec3 groundBounce = mix( vec3( 0.13, 0.17, 0.17 ), vec3( 0.21, 0.27, 0.24 ), smoothstep( -0.42, -0.02, reflDir.y ) );
  float horizonGlint = exp( -abs( reflDir.y - 0.03 ) * 13.0 ) * 0.20 * ( 1.0 - 0.65 * uNightFactor );
  glassSkyRefl = mix( groundBounce, glassSkyRefl, smoothstep( -0.12, 0.14, reflDir.y ) ) + uSkyHorizonColor * horizonGlint;

  vec3 interiorDay = roomColor * depthAtten * ( dayLit * 0.82 + ceilingLed * 0.42 );
  vec3 paneComposite = mix( interiorDay, glassSkyRefl, clamp( fresnel + 0.22 * ( 1.0 - uNightFactor ), 0.20, 0.88 ) ) * revealOcclusion * gasketAo;
  vec3 mullionDark = vec3( 0.072, 0.084, 0.105 ) + vec3( 0.12, 0.13, 0.15 ) * max( mullionBevelX, mullionBevelY ) * ( 1.0 - 0.6 * uNightFactor );

  diffuseColor.rgb = mix( mullionDark, paneComposite, glassPaneMask );
  celInteriorGlow = lightTint * roomColor * ( 0.65 + 0.85 * ceilingLed + 0.45 * ( 1.0 - hitP.z ) )
    * nightOccupied * ( 1.0 - blindMask * 0.55 ) * glassPaneMask;
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  if ( uMetricTile > 0.001 ) {
    roughnessFactor *= textureGrad( roughnessMap, celMetricUv_m, celDUvDx_m, celDUvDy_m ).g;
  } else {
    roughnessFactor *= texture2D( roughnessMap, vRoughnessMapUv ).g;
  }
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  if ( uMetricTile > 0.001 ) {
    vec3 mapN = textureGrad( normalMap, celMetricUv_m, celDUvDx_m, celDUvDy_m ).xyz * 2.0 - 1.0;
    mapN.xy *= normalScale;
    vec3 worldPerturbed = normalize( celTangU_m * mapN.x + celTangV_m * mapN.y + celGeoN_m * mapN.z );
    mat3 worldToViewMat = mat3( vCelViewX, vCelViewY, vCelViewZ );
    normal = normalize( worldToViewMat * worldPerturbed );
  } else {
    vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
    mapN.xy *= normalScale;
    normal = normalize( tbn * mapN );
  }
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if ( uNightEmissive > 0.5 ) {
  float nightOn = smoothstep( 0.22, 0.70, uNightFactor );
  if ( uInteriorDepth > 0.001 && celIsVertical ) {
    totalEmissiveRadiance = max( totalEmissiveRadiance, celInteriorGlow * nightOn * uEmissiveIntensity * 1.18 );
  } else {
    float winMod = 1.0;
    if ( uSpecMask > 0.72 ) {
      vec2 wCell = floor( celTriBase * vec2( 0.36, 0.30 ) );
      float wRnd = celHash21( wCell );
      winMod = mix( 0.18, 1.25, step( 0.30, wRnd ) * ( 0.55 + 0.45 * celHash21( wCell + 7.3 ) ) );
    }
    totalEmissiveRadiance = max( totalEmissiveRadiance, uEmissiveColor * uEmissiveIntensity * nightOn * winMod );
  }
}`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 celN = normalize( vCelWorldNormal );
  if ( !gl_FrontFacing ) celN = -celN;
  vec3 celV = normalize( cameraPosition - vCelWorldPos );
  vec3 celL = normalize( uSunDir );

  vec3 celAlbedo = max( diffuseColor.rgb, vec3( 0.002 ) );
  vec3 directRatio = reflectedLight.directDiffuse / celAlbedo;
  float directLum = dot( directRatio, vec3( 0.299, 0.587, 0.114 ) );

  float celBandMid = smoothstep( 0.06, 0.18, directLum );
  float celBandLit = smoothstep( 0.30, 0.48, directLum );

  vec3 activeShadowTint = mix( uShadowTint, uMaterialShadowTint, uHasCustomShadowTint );
  activeShadowTint = mix( activeShadowTint, uShadowTint, uNightFactor * 0.65 );

  vec3 celShadowCol = diffuseColor.rgb * activeShadowTint * 0.15;
  vec3 celMidCol = diffuseColor.rgb * mix( activeShadowTint, uSunColor, 0.58 ) * 0.56;
  vec3 celLitCol = reflectedLight.directDiffuse * 1.04 + diffuseColor.rgb * uSunColor * 0.02;

  vec3 celRamp = mix( celShadowCol, celMidCol, celBandMid );
  celRamp = mix( celRamp, celLitCol, celBandLit );

  // Preserve crisp 2K normal-map micro-relief & physical directional shadows (95% physically normal-mapped PBR at eye level!)
  float toonMix = uMetricTile > 0.001 ? 0.05 : 0.24;
  reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, celRamp, toonMix );

  // Subtle architectural horizon sky/ground Fresnel reflection on glass curtain walls, drums & skylights
  if ( uSpecMask >= 0.78 ) {
    vec3 gRefl = reflect( -celV, celN );
    float gFresnel = 0.06 + 0.34 * pow( 1.0 - max( dot( celN, celV ), 0.0 ), 3.4 );
    vec3 gSky = mix( uSkyHorizonColor * 0.88, uSkyTopColor * 1.05, clamp( gRefl.y * 1.3 + 0.25, 0.0, 1.0 ) );
    vec3 gEnv = mix( vec3( 0.12, 0.16, 0.16 ), gSky, smoothstep( -0.14, 0.14, gRefl.y ) );
    reflectedLight.indirectSpecular += gEnv * gFresnel * ( 0.38 - 0.22 * uNightFactor );
  }

  // Subtle hemisphere sky bounce without washing out shadow contrast
  float hemiW = celN.y * 0.5 + 0.5;
  vec3 skyFill = mix( activeShadowTint * 0.26, mix( uSkyHorizonColor, uSkyTopColor, 0.48 ), hemiW );
  reflectedLight.indirectDiffuse += diffuseColor.rgb * skyFill * 0.045;

  // Stylized directional Fresnel rim light (strictly suppressed on horizontal ground/lawn planes so grazing angles never bleach!)
  float celNdotL = dot( celN, celL );
  float rimDot = 1.0 - max( dot( celN, celV ), 0.0 );
  float nonGroundMask = 1.0 - smoothstep( 0.42, 0.78, abs( celN.y ) );
  float specRimGate = smoothstep( 0.03, 0.24, uSpecMask );
  float rimMask = smoothstep( 0.68, 0.92, rimDot ) * smoothstep( -0.2, 0.55, celNdotL ) * nonGroundMask * specRimGate;
  vec3 rimCol = mix( uSunColor, vec3( 1.0, 0.92, 0.78 ), 0.35 );
  reflectedLight.indirectSpecular += rimCol * rimMask * ( 0.18 + 0.16 * uSpecMask ) * ( 1.0 - 0.55 * uNightFactor );

  // Backlit subsurface translucency
  if ( uTranslucency > 0.001 ) {
    float sss = pow( max( dot( celV, -celL ), 0.0 ), 3.0 ) * uTranslucency;
    reflectedLight.indirectDiffuse += sss * diffuseColor.rgb * uSunColor * 0.58;
  }
}`
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
float celHaze = smoothstep( 300.0, 1020.0, vCelViewDist );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uSkyHorizonColor, celHaze * 0.46 );`
      );
  };

  opts.uniforms.registerCsmMaterial?.(material);

  return material;
}
