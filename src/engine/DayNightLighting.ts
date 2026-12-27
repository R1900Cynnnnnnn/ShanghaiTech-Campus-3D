import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { QualityTier, TimeOfDayState, Vec3 } from '../types/campus';
import type { GlobalArtUniforms } from './CelMaterialFactory';

export interface DayNightLightingFlags {
  streetlampsOn: boolean;
  courtsFloodOn: boolean;
  libraryGlowOn: boolean;
}

interface LightingKeyframe {
  minutes: number;
  elevationDeg: number;
  azimuthDeg: number;
  sunColor: THREE.Color;
  shadowTint: THREE.Color;
  skyTopColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  nightFactor: number;
  sunIntensity: number;
  hemiIntensity: number;
}

interface CsmMaterialHookRecord {
  origOnBeforeCompile: THREE.Material['onBeforeCompile'];
  origCacheKey: (() => string) | undefined;
  boundCsm: CSM | null;
}

const KEYFRAMES: LightingKeyframe[] = [
  {
    minutes: 5 * 60 + 30, // 05:30 Dawn rose-gold
    elevationDeg: 11,
    azimuthDeg: 74,
    sunColor: new THREE.Color('#FFB076'),
    shadowTint: new THREE.Color('#475585'),
    skyTopColor: new THREE.Color('#275EB5'),
    skyHorizonColor: new THREE.Color('#F7C89C'),
    nightFactor: 0.35,
    sunIntensity: 2.15,
    hemiIntensity: 0.28,
  },
  {
    minutes: 8 * 60 + 30, // 08:30 Crisp golden-morning oblique sun (rich architectural shadows!)
    elevationDeg: 31,
    azimuthDeg: 114,
    sunColor: new THREE.Color('#FFF1D6'),
    shadowTint: new THREE.Color('#445682'),
    skyTopColor: new THREE.Color('#1B62C9'),
    skyHorizonColor: new THREE.Color('#8CC3F6'),
    nightFactor: 0.0,
    sunIntensity: 2.85,
    hemiIntensity: 0.30,
  },
  {
    minutes: 12 * 60, // 12:00 Noon clear deep cerulean
    elevationDeg: 62,
    azimuthDeg: 174,
    sunColor: new THREE.Color('#FFF7E8'),
    shadowTint: new THREE.Color('#41527D'),
    skyTopColor: new THREE.Color('#165AC2'),
    skyHorizonColor: new THREE.Color('#84BEF5'),
    nightFactor: 0.0,
    sunIntensity: 2.95,
    hemiIntensity: 0.32,
  },
  {
    minutes: 17 * 60 + 45, // 17:45 Golden-hour amber sunset
    elevationDeg: 13,
    azimuthDeg: 266,
    sunColor: new THREE.Color('#FF984A'),
    shadowTint: new THREE.Color('#583D6E'),
    skyTopColor: new THREE.Color('#264594'),
    skyHorizonColor: new THREE.Color('#FFA463'),
    nightFactor: 0.25,
    sunIntensity: 2.35,
    hemiIntensity: 0.26,
  },
  {
    minutes: 19 * 60, // 19:00 Dusk twilight violet-coral
    elevationDeg: 18,
    azimuthDeg: 295,
    sunColor: new THREE.Color('#C47498'),
    shadowTint: new THREE.Color('#303661'),
    skyTopColor: new THREE.Color('#172354'),
    skyHorizonColor: new THREE.Color('#BA6272'),
    nightFactor: 0.78,
    sunIntensity: 1.05,
    hemiIntensity: 0.24,
  },
  {
    minutes: 20 * 60 + 15, // 20:15 Astronomical night onset
    elevationDeg: 34,
    azimuthDeg: 245,
    sunColor: new THREE.Color('#92B4E8'),
    shadowTint: new THREE.Color('#1C2344'),
    skyTopColor: new THREE.Color('#0B132E'),
    skyHorizonColor: new THREE.Color('#1B2B4D'),
    nightFactor: 0.96,
    sunIntensity: 0.78,
    hemiIntensity: 0.20,
  },
  {
    minutes: 23 * 60 + 30, // 23:30 Deep starry indigo night
    elevationDeg: 46,
    azimuthDeg: 210,
    sunColor: new THREE.Color('#92B4E8'),
    shadowTint: new THREE.Color('#19203D'),
    skyTopColor: new THREE.Color('#091026'),
    skyHorizonColor: new THREE.Color('#1D2D52'),
    nightFactor: 1.0,
    sunIntensity: 0.74,
    hemiIntensity: 0.18,
  },
];

function getShadowHalfExtentForTier(tier: QualityTier): number {
  if (tier === 'performance') return 40;
  if (tier === 'high') return 82;
  return 60;
}

function getCascadesForTier(tier: QualityTier): number {
  if (tier === 'performance') return 2;
  if (tier === 'high') return 4;
  return 3;
}

function getShadowMapSizeForTier(tier: QualityTier): number {
  if (tier === 'performance') return 1024;
  if (tier === 'high') return 4096;
  return 2048;
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export class DayNightLighting {
  private readonly scene: THREE.Scene;
  private readonly uniforms: GlobalArtUniforms;
  private readonly camera: THREE.PerspectiveCamera | null;

  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly ambientLight: THREE.AmbientLight;

  private csm: CSM | null = null;
  private csmCascades = 3;
  private csmShadowSize = 2048;
  private lastCameraFov = 52;
  private readonly csmMaterials = new Set<THREE.Material>();
  private readonly csmHookRecords = new WeakMap<THREE.Material, CsmMaterialHookRecord>();

  private readonly skyScene: THREE.Scene;
  private readonly sky: Sky;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private lastEnvBakeMinutes = -999;

  private currentHalfExtent = 50;
  private flags: DayNightLightingFlags = {
    streetlampsOn: false,
    courtsFloodOn: false,
    libraryGlowOn: false,
  };

  // Pre-allocated scratch vectors for zero-allocation light-space texel grid snapping
  private readonly scratchForward = new THREE.Vector3();
  private readonly scratchUpRef = new THREE.Vector3(0, 1, 0);
  private readonly scratchRight = new THREE.Vector3();
  private readonly scratchUp = new THREE.Vector3();
  private readonly scratchCenter = new THREE.Vector3();
  private readonly scratchSkySunPos = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    uniforms: GlobalArtUniforms,
    camera?: THREE.PerspectiveCamera,
    initialTier: QualityTier = 'balanced'
  ) {
    this.scene = scene;
    this.uniforms = uniforms;
    this.camera = camera ?? null;

    this.sunLight = new THREE.DirectionalLight('#FFF8EB', 2.0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.00018;
    this.sunLight.shadow.normalBias = 0.08;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 420;
    this.sunLight.shadow.camera.left = -50;
    this.sunLight.shadow.camera.right = 50;
    this.sunLight.shadow.camera.top = 50;
    this.sunLight.shadow.camera.bottom = -50;

    this.hemiLight = new THREE.HemisphereLight('#1B62C9', '#41527D', 0.30);
    this.ambientLight = new THREE.AmbientLight('#7E8BB0', 0.08);

    if (this.camera) {
      this.lastCameraFov = this.camera.fov;
      this.initCsm(initialTier);
    } else {
      // Camera-less unit-test fallback: single DirectionalLight
      this.scene.add(this.sunLight);
      this.scene.add(this.sunLight.target);
    }

    this.scene.add(this.hemiLight);
    this.scene.add(this.ambientLight);

    // Dedicated Sky scene for PMREM IBL baking
    this.skyScene = new THREE.Scene();
    this.sky = new Sky();
    this.sky.scale.setScalar(450000);
    this.sky.userData.skipGtao = true;
    const skyUniforms = this.sky.material.uniforms;
    skyUniforms.turbidity.value = 4.5;
    skyUniforms.rayleigh.value = 1.8;
    skyUniforms.mieCoefficient.value = 0.005;
    skyUniforms.mieDirectionalG.value = 0.82;
    skyUniforms.sunPosition.value.set(0.45, 0.78, 0.43).multiplyScalar(400000);
    this.skyScene.add(this.sky);
  }

  private initCsm(tier: QualityTier): void {
    if (!this.camera) return;
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
    }

    this.csmCascades = getCascadesForTier(tier);
    this.csmShadowSize = getShadowMapSizeForTier(tier);

    const lightDir = this.uniforms.uSunDir.value.clone().negate().normalize();
    const maxFar = tier === 'high' ? 285 : tier === 'performance' ? 160 : 235;
    this.csm = new CSM({
      camera: this.camera,
      parent: this.scene,
      cascades: this.csmCascades,
      maxFar,
      mode: 'practical',
      shadowMapSize: this.csmShadowSize,
      shadowBias: -0.00014,
      lightDirection: lightDir,
      lightIntensity: 2.85,
      lightNear: 6,
      lightFar: 380,
      lightMargin: 95,
    });

    for (const light of this.csm.lights) {
      light.shadow.normalBias = 0.045;
    }

    // Re-bind all tracked materials cleanly onto the new CSM instance
    for (const mat of this.csmMaterials) {
      this.applyCsmToMaterial(mat);
    }
  }

  private applyCsmToMaterial(mat: THREE.Material): void {
    if (!this.csm) return;

    let rec = this.csmHookRecords.get(mat);
    if (!rec) {
      const hasOwnCacheKey = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey');
      rec = {
        origOnBeforeCompile: mat.onBeforeCompile,
        origCacheKey: hasOwnCacheKey ? mat.customProgramCacheKey : undefined,
        boundCsm: null,
      };
      this.csmHookRecords.set(mat, rec);
    }

    if (rec.boundCsm === this.csm) {
      return;
    }

    // Restore original hooks before calling csm.setupMaterial so wrappers never stack or wipe custom shaders
    mat.onBeforeCompile = rec.origOnBeforeCompile;
    if (rec.origCacheKey) {
      mat.customProgramCacheKey = rec.origCacheKey;
    } else {
      delete (mat as { customProgramCacheKey?: () => string }).customProgramCacheKey;
    }
    this.csm.setupMaterial(mat);

    const csmCompile = mat.onBeforeCompile;
    const origCompile = rec.origOnBeforeCompile;
    const origCacheKey = rec.origCacheKey;
    const cascadeCount = this.csmCascades;

    mat.onBeforeCompile = function (shader, renderer) {
      if (csmCompile) {
        csmCompile.call(this, shader, renderer);
      }
      if (origCompile && origCompile !== csmCompile) {
        origCompile.call(this, shader, renderer);
      }
    };

    mat.customProgramCacheKey = function () {
      const base = origCacheKey ? origCacheKey.call(this) : '';
      return `csm${cascadeCount}_${base}`;
    };

    rec.boundCsm = this.csm;
    mat.needsUpdate = true;
  }

  setupMaterialForCSM(mat: THREE.Material): void {
    this.csmMaterials.add(mat);
    if (!this.csm) {
      return;
    }
    this.applyCsmToMaterial(mat);
  }

  initEnvironment(renderer: THREE.WebGLRenderer): void {
    if (!this.pmremGenerator) {
      this.pmremGenerator = new THREE.PMREMGenerator(renderer);
      this.pmremGenerator.compileEquirectangularShader();
    }
    this.updateEnvironment(renderer, this.lastEnvBakeMinutes < 0 ? 510 : this.lastEnvBakeMinutes, true);
  }

  updateEnvironment(
    renderer: THREE.WebGLRenderer,
    timeMinutes: number,
    force = false
  ): void {
    if (!this.pmremGenerator) {
      this.pmremGenerator = new THREE.PMREMGenerator(renderer);
      this.pmremGenerator.compileEquirectangularShader();
    }

    const normMin = ((timeMinutes % 1440) + 1440) % 1440;
    const diff = Math.abs(normMin - this.lastEnvBakeMinutes);
    const wrappedDiff = Math.min(diff, 1440 - diff);
    if (!force && wrappedDiff < 10) {
      return;
    }

    this.lastEnvBakeMinutes = normMin;

    const sunDir = this.uniforms.uSunDir.value;
    const night = this.uniforms.uNightFactor.value;
    const skyUniforms = this.sky.material.uniforms;

    // Clamp sunPosition.y >= -0.02 to avoid Preetham scattering singularities at night
    this.scratchSkySunPos
      .set(sunDir.x, Math.max(-0.02, sunDir.y), sunDir.z)
      .normalize()
      .multiplyScalar(400000);
    skyUniforms.sunPosition.value.copy(this.scratchSkySunPos);

    const lowSun = 1.0 - Math.min(1, Math.max(0, sunDir.y / 0.35));
    skyUniforms.turbidity.value = 4.2 + lowSun * 4.8;
    skyUniforms.rayleigh.value = 1.6 + lowSun * 1.4 - night * 0.6;
    skyUniforms.mieCoefficient.value = 0.0045 + lowSun * 0.004;

    const nextEnvRT = this.pmremGenerator.fromScene(this.skyScene, 0.03);
    const prevEnvRT = this.envRenderTarget;
    this.envRenderTarget = nextEnvRT;
    this.scene.environment = nextEnvRT.texture;
    if (prevEnvRT) {
      prevEnvRT.dispose();
    }
  }

  setShadowMapSize(size: number): void {
    if (this.sunLight.shadow.mapSize.x !== size || this.sunLight.shadow.mapSize.y !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    if (this.csm && this.csmShadowSize !== size) {
      const tier: QualityTier =
        size <= 1024 ? 'performance' : this.csmCascades >= 4 ? 'high' : 'balanced';
      this.initCsm(tier);
    }
  }

  update(
    timeState: TimeOfDayState,
    playerPos: Vec3,
    tier: QualityTier = 'balanced'
  ): DayNightLightingFlags {
    const minutes = ((timeState.minutes % 1440) + 1440) % 1440;

    // Locate surrounding keyframes in circular 24h cycle
    let prevIdx = KEYFRAMES.length - 1;
    let nextIdx = 0;
    for (let i = 0; i < KEYFRAMES.length; i++) {
      if (minutes >= KEYFRAMES[i].minutes) {
        prevIdx = i;
        nextIdx = (i + 1) % KEYFRAMES.length;
      }
    }

    const k0 = KEYFRAMES[prevIdx];
    const k1 = KEYFRAMES[nextIdx];
    const span =
      k1.minutes > k0.minutes ? k1.minutes - k0.minutes : 1440 - k0.minutes + k1.minutes;
    const elapsed =
      minutes >= k0.minutes ? minutes - k0.minutes : 1440 - k0.minutes + minutes;
    const t = smoothstep01(span > 0 ? elapsed / span : 0);

    // Interpolate sun direction via spherical coordinates
    const elevDeg = k0.elevationDeg + (k1.elevationDeg - k0.elevationDeg) * t;
    let dAz = k1.azimuthDeg - k0.azimuthDeg;
    if (dAz > 180) dAz -= 360;
    if (dAz < -180) dAz += 360;
    const azDeg = k0.azimuthDeg + dAz * t;

    const elevRad = THREE.MathUtils.degToRad(Math.max(5, elevDeg));
    const azRad = THREE.MathUtils.degToRad(azDeg);
    const cosE = Math.cos(elevRad);

    const sunDir = this.uniforms.uSunDir.value;
    sunDir.set(
      cosE * Math.sin(azRad),
      Math.sin(elevRad),
      cosE * Math.cos(azRad)
    ).normalize();

    this.uniforms.uSunColor.value.copy(k0.sunColor).lerp(k1.sunColor, t);
    this.uniforms.uShadowTint.value.copy(k0.shadowTint).lerp(k1.shadowTint, t);
    this.uniforms.uSkyTopColor.value.copy(k0.skyTopColor).lerp(k1.skyTopColor, t);
    this.uniforms.uSkyHorizonColor.value.copy(k0.skyHorizonColor).lerp(k1.skyHorizonColor, t);
    const nightFactor = k0.nightFactor + (k1.nightFactor - k0.nightFactor) * t;
    this.uniforms.uNightFactor.value = nightFactor;

    const sunIntensity = k0.sunIntensity + (k1.sunIntensity - k0.sunIntensity) * t;
    const hemiIntensity = k0.hemiIntensity + (k1.hemiIntensity - k0.hemiIntensity) * t;

    this.hemiLight.color.copy(this.uniforms.uSkyTopColor.value);
    this.hemiLight.groundColor.copy(this.uniforms.uShadowTint.value);
    this.hemiLight.intensity = hemiIntensity;
    this.ambientLight.intensity = 0.08 * (1 - nightFactor * 0.35);

    // Crisp outdoor IBL balance (0.38 day -> 0.24 night -> 0.12 underground) so cast shadows retain deep architectural contrast
    const isUnderground =
      playerPos.y < -1.2 || (this.camera !== null && this.camera.position.y < -1.2);
    this.scene.environmentIntensity = isUnderground
      ? 0.12
      : THREE.MathUtils.lerp(0.38, 0.24, nightFactor);

    if (this.csm && this.camera) {
      const targetCascades = getCascadesForTier(tier);
      const targetMapSize = getShadowMapSizeForTier(tier);
      if (targetCascades !== this.csmCascades || targetMapSize !== this.csmShadowSize) {
        this.initCsm(tier);
      }

      if (Math.abs(this.camera.fov - this.lastCameraFov) > 0.05) {
        this.lastCameraFov = this.camera.fov;
        this.csm.updateFrustums();
      }

      this.csm.lightDirection.copy(sunDir).negate().normalize();
      for (const light of this.csm.lights) {
        light.color.copy(this.uniforms.uSunColor.value);
        light.intensity = sunIntensity;
      }
      this.csm.update();
    } else {
      // Camera-less unit-test fallback: single DirectionalLight
      this.sunLight.color.copy(this.uniforms.uSunColor.value);
      this.sunLight.intensity = sunIntensity;

      const halfExtent = getShadowHalfExtentForTier(tier);
      if (this.currentHalfExtent !== halfExtent) {
        this.currentHalfExtent = halfExtent;
        this.sunLight.shadow.camera.left = -halfExtent;
        this.sunLight.shadow.camera.right = halfExtent;
        this.sunLight.shadow.camera.top = halfExtent;
        this.sunLight.shadow.camera.bottom = -halfExtent;
        this.sunLight.shadow.camera.near = 10;
        this.sunLight.shadow.camera.far = 360;
        this.sunLight.shadow.camera.updateProjectionMatrix();
      }

      const mapSize = Math.max(1, this.sunLight.shadow.mapSize.x);
      const texelSize = (2 * halfExtent) / mapSize;

      this.scratchForward.copy(sunDir).negate().normalize();
      this.scratchUpRef.set(0, 1, 0);
      if (Math.abs(this.scratchForward.dot(this.scratchUpRef)) > 0.98) {
        this.scratchUpRef.set(0, 0, 1);
      }
      this.scratchRight.crossVectors(this.scratchUpRef, this.scratchForward).normalize();
      this.scratchUp.crossVectors(this.scratchForward, this.scratchRight).normalize();

      this.scratchCenter.set(playerPos.x, playerPos.y, playerPos.z);
      const projR = Math.round(this.scratchCenter.dot(this.scratchRight) / texelSize) * texelSize;
      const projU = Math.round(this.scratchCenter.dot(this.scratchUp) / texelSize) * texelSize;
      const projF = this.scratchCenter.dot(this.scratchForward);

      this.sunLight.target.position
        .set(0, 0, 0)
        .addScaledVector(this.scratchRight, projR)
        .addScaledVector(this.scratchUp, projU)
        .addScaledVector(this.scratchForward, projF);
      this.sunLight.target.updateMatrixWorld();

      const lightDist = 175;
      this.sunLight.position
        .copy(this.sunLight.target.position)
        .addScaledVector(sunDir, lightDist);
    }

    // Evaluate campus lighting schedules
    this.flags = {
      streetlampsOn: minutes >= 17 * 60 + 45 || minutes < 6 * 60 + 15,
      courtsFloodOn: minutes >= 17 * 60 + 45 && minutes < 22 * 60,
      libraryGlowOn: minutes >= 17 * 60 + 45 && minutes < 23 * 60,
    };

    return { ...this.flags };
  }

  getFlags(): DayNightLightingFlags {
    return { ...this.flags };
  }

  dispose(): void {
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
    }
    this.csmMaterials.clear();

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    if (this.pmremGenerator) {
      this.pmremGenerator.dispose();
      this.pmremGenerator = null;
    }
    this.skyScene.remove(this.sky);
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    this.scene.environment = null;

    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.hemiLight);
    this.scene.remove(this.ambientLight);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunLight.dispose();
    this.hemiLight.dispose();
    this.ambientLight.dispose();
  }
}
