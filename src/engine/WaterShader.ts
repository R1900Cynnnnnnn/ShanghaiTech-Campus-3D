import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { QualityTier } from '../types/campus';
import type { GlobalArtUniforms } from './CelMaterialFactory';
import { getWaterRippleNormalTexture } from './ProceduralTextures';

export interface CampusWaterMaterialOptions {
  reflectionTexture?: THREE.Texture | null;
  textureMatrix?: THREE.Matrix4;
  hasPlanarReflection?: boolean;
}

export interface CampusWaterReflectorOptions {
  textureWidth?: number;
  textureHeight?: number;
  isSoftwareRenderer?: boolean;
  tier?: QualityTier;
  elevationY?: number;
  scene?: THREE.Scene;
  camera?: THREE.PerspectiveCamera;
}

export interface CampusWaterReflectorHandle {
  mesh: Reflector;
  material: THREE.ShaderMaterial;
  setPlanarEnabled: (enabled: boolean) => void;
  setSize: (width: number, height: number) => void;
  dispose: () => void;
}

const WATER_VERTEX_SHADER = /* glsl */ `
attribute float aBankDist;

uniform mat4 uTextureMatrix;
uniform float uHasPlanarReflection;

varying vec3 vWorldPos;
varying float vBankDist;
varying float vViewDist;
varying vec4 vReflCoord;

void main() {
  vBankDist = aBankDist;

  vec4 localPos = vec4(position, 1.0);
  vec4 worldPos = localPos;
  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
  #endif
  worldPos = modelMatrix * worldPos;

  vWorldPos = worldPos.xyz;
  vViewDist = length(cameraPosition - worldPos.xyz);

  if (uHasPlanarReflection > 0.5) {
    vReflCoord = uTextureMatrix * localPos;
  } else {
    vReflCoord = vec4(0.0, 0.0, 0.0, 1.0);
  }

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uRippleNormalMap;
uniform sampler2D tReflection;
uniform float uHasPlanarReflection;
uniform float uRippleStrength;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizonColor;
uniform float uNightFactor;

varying vec3 vWorldPos;
varying float vBankDist;
varying float vViewDist;
varying vec4 vReflCoord;

void main() {
  // Dual-layer scrolling 256x256 ripple normal map + analytical micro-glint
  vec2 uv1 = vWorldPos.xz * 0.16 + vec2(uTime * 0.036, uTime * 0.021);
  vec2 uv2 = vWorldPos.xz * 0.28 + vec2(-uTime * 0.030, uTime * 0.044);

  vec3 n1 = texture2D(uRippleNormalMap, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uRippleNormalMap, uv2).xyz * 2.0 - 1.0;

  vec2 microWave = vec2(
    sin(vWorldPos.x * 2.6 + uTime * 1.4 + vWorldPos.z * 1.3),
    cos(vWorldPos.z * 2.8 - uTime * 1.3 + vWorldPos.x * 1.1)
  ) * 0.016;

  vec2 rippleXY = (n1.xy + n2.xy) * uRippleStrength + microWave;
  vec3 N = normalize(vec3(rippleXY.x, 1.0, rippleXY.y));
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Subtle organic shoreline stone-contact sheen (eliminates cartoon white stair-step foam bands)
  float safeBankDist = max(vBankDist, 0.0);
  float waveEdge = safeBankDist + (n1.x + n2.y) * 0.12;
  float contactFoam = (1.0 - smoothstep(0.02, 0.16, waveEdge)) * 0.24;
  float rippleRing = smoothstep(0.89, 0.995, sin(waveEdge * 8.5 - uTime * 1.5))
    * (1.0 - smoothstep(0.16, 0.78, safeBankDist)) * 0.16;
  float foamMask = clamp(contactFoam + rippleRing, 0.0, 0.36);

  // Authentic ShanghaiTech jade-emerald to deep sapphire lake water gradient (Photos [01][06][10][32])
  float depthT = smoothstep(0.12, 2.65, safeBankDist);
  vec3 shallowColor = vec3(0.018, 0.185, 0.205);
  vec3 deepColor = vec3(0.006, 0.062, 0.106);
  vec3 baseWater = mix(shallowColor, deepColor, depthT);

  // Subtle shallow-water animated caustic shimmer
  float causticWave = sin(vWorldPos.x * 1.8 + n1.x * 4.0 + uTime * 1.3)
    * cos(vWorldPos.z * 1.8 + n2.y * 4.0 - uTime * 1.2);
  float causticMask = smoothstep(0.58, 0.92, causticWave) * (1.0 - smoothstep(0.15, 2.15, safeBankDist));
  baseWater += vec3(0.045, 0.115, 0.125) * causticMask * (1.0 - 0.70 * uNightFactor);

  vec3 dayMod = mix(uShadowTint * 1.05, uSunColor * 1.02, 0.56);
  vec3 nightMod = vec3(0.20, 0.32, 0.50);
  baseWater *= mix(dayMod, nightMod, uNightFactor * 0.80);

  // Crisp mirror-lake Schlick Fresnel reflection (Photos [10][16][32])
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = clamp(0.20 + pow(1.0 - ndotv, 3.3) * 0.72, 0.0, 0.92);

  // Analytical sky fallback reflection
  vec3 reflectDir = reflect(-V, N);
  float reflY = max(reflectDir.y, 0.0);
  vec3 horizonRefl = mix(uSkyHorizonColor, uSkyTopColor, 0.22);
  vec3 skyRefl = mix(horizonRefl, uSkyTopColor, pow(clamp(reflY, 0.0, 1.0), 0.54));

  float reflSunAz = max(
    dot(
      normalize(vec3(reflectDir.x, 0.0, reflectDir.z) + vec3(1e-5)),
      normalize(vec3(L.x, 0.0, L.z) + vec3(1e-5))
    ),
    0.0
  );
  skyRefl += uSunColor * pow(reflSunAz, 5.0) * (1.0 - smoothstep(0.0, 0.45, reflY)) * 0.32 * (1.0 - 0.5 * uNightFactor);

  vec3 envRefl = skyRefl;
  if (uHasPlanarReflection > 0.5 && vReflCoord.w > 0.0001) {
    vec4 distortedCoord = vReflCoord;
    distortedCoord.xy += rippleXY * 0.045 * distortedCoord.w;
    vec2 projUv = distortedCoord.xy / distortedCoord.w;
    if (projUv.x >= 0.0 && projUv.x <= 1.0 && projUv.y >= 0.0 && projUv.y <= 1.0) {
      vec3 planarSample = texture2DProj(tReflection, distortedCoord).rgb;
      float edgeFade = smoothstep(0.0, 0.045, projUv.x)
        * smoothstep(1.0, 0.955, projUv.x)
        * smoothstep(0.0, 0.045, projUv.y)
        * smoothstep(1.0, 0.955, projUv.y);
      envRefl = mix(skyRefl, planarSample, edgeFade * 0.96);
    }
  } else {
    // Analytical campus skyline & 87.3m OBS_TOWER silhouette when planar RT is bypassed
    float reflAz = atan(reflectDir.z, reflectDir.x);
    float campusBlocks = 0.035 + 0.032 * step(0.35, sin(reflAz * 11.0 + 0.8)) + 0.025 * step(0.5, cos(reflAz * 19.0 - 1.2));
    float towerSpire = 0.115 * exp(-pow((reflAz - 1.15) * 14.0, 2.0));
    float skylineHeight = max(campusBlocks, towerSpire);
    float skylineMask = 1.0 - smoothstep(skylineHeight - 0.015, skylineHeight + 0.025, reflY);
    vec3 skylineTint = mix(uShadowTint * 0.58, vec3(0.14, 0.18, 0.28), 0.45 + 0.35 * uNightFactor);
    envRefl = mix(skyRefl, skylineTint, skylineMask * 0.46);
  }

  // HDR Sun / moon diamond sparkle highlights (> 1.2 triggers UnrealBloomPass selectively)
  vec3 H = normalize(L + V);
  float NdotH = max(dot(N, H), 0.0);
  float diamondCross = abs(n1.x - n2.y);
  float sparkleCore = smoothstep(0.980, 0.992, NdotH);
  float diamondGlint = smoothstep(0.966, 0.984, NdotH) * smoothstep(0.18, 0.55, diamondCross);
  vec3 sparkleColor = mix(uSunColor * 2.25, vec3(0.84, 0.92, 1.0) * 1.45, uNightFactor);
  float sparkle = clamp(sparkleCore + diamondGlint * 0.78, 0.0, 1.35);

  vec3 foamColor = mix(vec3(0.62, 0.72, 0.76), uSkyHorizonColor * 0.55 + vec3(0.18), uNightFactor * 0.65);

  vec3 waterSurface = mix(baseWater, envRefl, fresnel * 0.90) + sparkleColor * sparkle;
  vec3 finalColor = mix(waterSurface, foamColor, foamMask);

  // Distance horizon mist
  float fogFactor = smoothstep(320.0, 1050.0, vViewDist);
  finalColor = mix(finalColor, uSkyHorizonColor, fogFactor * 0.42);

  float alpha = mix(0.92, 0.99, clamp(depthT * 0.55 + fresnel * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(finalColor, alpha);
}
`;

let sharedDummyReflectionTex: THREE.DataTexture | null = null;

function getDummyReflectionTexture(): THREE.DataTexture {
  if (!sharedDummyReflectionTex) {
    sharedDummyReflectionTex = new THREE.DataTexture(
      new Uint8Array([140, 180, 210, 255]),
      1,
      1,
      THREE.RGBAFormat
    );
    sharedDummyReflectionTex.needsUpdate = true;
  }
  return sharedDummyReflectionTex;
}

export function disposeWaterShaderResources(): void {
  if (sharedDummyReflectionTex) {
    sharedDummyReflectionTex.dispose();
    sharedDummyReflectionTex = null;
  }
}

export function createCampusWaterMaterial(
  uniforms: GlobalArtUniforms,
  opts: CampusWaterMaterialOptions = {}
): THREE.ShaderMaterial {
  const rippleTexture = getWaterRippleNormalTexture();
  const ownDummyTex = opts.reflectionTexture
    ? null
    : new THREE.DataTexture(new Uint8Array([140, 180, 210, 255]), 1, 1, THREE.RGBAFormat);
  if (ownDummyTex) {
    ownDummyTex.needsUpdate = true;
  }

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uRippleNormalMap: { value: rippleTexture },
      tReflection: { value: opts.reflectionTexture ?? ownDummyTex ?? getDummyReflectionTexture() },
      uTextureMatrix: { value: opts.textureMatrix ?? new THREE.Matrix4() },
      uHasPlanarReflection: { value: opts.hasPlanarReflection && opts.reflectionTexture ? 1.0 : 0.0 },
      uRippleStrength: { value: 0.12 },
      uTime: uniforms.uTime,
      uSunDir: uniforms.uSunDir,
      uSunColor: uniforms.uSunColor,
      uShadowTint: uniforms.uShadowTint,
      uSkyTopColor: uniforms.uSkyTopColor,
      uSkyHorizonColor: uniforms.uSkyHorizonColor,
      uNightFactor: uniforms.uNightFactor,
    },
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  material.defaultAttributeValues = {
    color: [1, 1, 1],
    uv: [0, 0],
    uv1: [0, 0],
    aBankDist: [1.5],
  };

  if (ownDummyTex) {
    const baseDispose = material.dispose.bind(material);
    material.dispose = () => {
      ownDummyTex.dispose();
      baseDispose();
    };
  }

  return material;
}

/**
 * Creates a half-res real-time planar Reflector water mesh oriented with
 * `rotation.x = -Math.PI / 2` at `y = elevationY` (default `-1.2m`).
 * Caller geometry vertices must be in local XY `(x, -z, 0)` with `aBankDist` attribute.
 */
export function createCampusWaterReflector(
  geometry: THREE.BufferGeometry,
  uniforms: GlobalArtUniforms,
  opts: CampusWaterReflectorOptions = {}
): CampusWaterReflectorHandle {
  const isSoftware = opts.isSoftwareRenderer ?? false;
  const tier = opts.tier ?? 'balanced';
  let planarEnabled = !isSoftware && tier !== 'performance';

  const texW = Math.max(256, opts.textureWidth ?? 960);
  const texH = Math.max(144, opts.textureHeight ?? 540);

  const reflector = new Reflector(geometry, {
    color: 0x2994a8,
    textureWidth: texW,
    textureHeight: texH,
    clipBias: 0.003,
    multisample: isSoftware ? 0 : 4,
  });
  reflector.name = 'CampusWaterSurface';
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(0, opts.elevationY ?? -1.2, 0);
  reflector.receiveShadow = true;
  reflector.userData.skipGtao = true;

  // Exclude grass blades & drifting petals (layer 1) from planar reflection pass
  reflector.camera.layers.disable(1);

  const defaultReflectorMat = reflector.material as THREE.ShaderMaterial;
  const textureMatrix = defaultReflectorMat.uniforms.textureMatrix.value as THREE.Matrix4;
  const renderTarget = reflector.getRenderTarget();

  const waterMaterial = createCampusWaterMaterial(uniforms, {
    reflectionTexture: renderTarget.texture,
    textureMatrix,
    hasPlanarReflection: planarEnabled,
  });
  reflector.material = waterMaterial;
  defaultReflectorMat.dispose();

  const origOnBeforeRender = reflector.onBeforeRender;
  let renderedInPrePass = false;

  // Critical guard: skip recursive Reflector render during GTAOPass normal override
  reflector.onBeforeRender = function (renderer, scene, camera, geo, mat, group) {
    if (scene.overrideMaterial !== null) return;
    if (!planarEnabled || renderedInPrePass) return;
    origOnBeforeRender.call(this, renderer, scene, camera, geo, mat, group);
  };

  reflector.onAfterRender = () => {
    renderedInPrePass = false;
  };

  let unregisterPreHook: (() => void) | null = null;
  const registerHook = opts.scene?.userData?.registerPreRenderHook as
    | ((
        cb: (
          renderer: THREE.WebGLRenderer,
          scene: THREE.Scene,
          camera: THREE.PerspectiveCamera
        ) => void
      ) => () => void)
    | undefined;

  if (typeof registerHook === 'function') {
    unregisterPreHook = registerHook((renderer, scene, camera) => {
      if (!planarEnabled || !reflector.visible || scene.overrideMaterial !== null) {
        renderedInPrePass = false;
        return;
      }
      reflector.updateMatrixWorld();
      origOnBeforeRender.call(
        reflector,
        renderer,
        scene,
        camera,
        reflector.geometry,
        waterMaterial,
        null as unknown as THREE.Group
      );
      renderedInPrePass = true;
    });
  }

  const setPlanarEnabled = (enabled: boolean): void => {
    planarEnabled = enabled && !isSoftware;
    waterMaterial.uniforms.uHasPlanarReflection.value = planarEnabled ? 1.0 : 0.0;
  };

  const setSize = (width: number, height: number): void => {
    const halfW = Math.max(256, Math.floor(width * 0.65));
    const halfH = Math.max(144, Math.floor(height * 0.65));
    renderTarget.setSize(halfW, halfH);
  };

  const dispose = (): void => {
    if (unregisterPreHook) {
      unregisterPreHook();
      unregisterPreHook = null;
    }
    reflector.dispose();
    waterMaterial.dispose();
    disposeWaterShaderResources();
  };

  return {
    mesh: reflector,
    material: waterMaterial,
    setPlanarEnabled,
    setSize,
    dispose,
  };
}
