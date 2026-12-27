import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { EventBus } from '../core/EventBus';
import type { GpuInfoSnapshot, QualityTier, TimeOfDayState, Vec3 } from '../types/campus';
import { createGlobalArtUniforms, type GlobalArtUniforms } from './CelMaterialFactory';
import { DayNightLighting, type DayNightLightingFlags } from './DayNightLighting';
import { PerfManager } from './PerfManager';
import { disposeProceduralTextures } from './ProceduralTextures';
import { disposeWaterShaderResources } from './WaterShader';

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizonColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uNightFactor;
uniform float uTime;

varying vec3 vLocalDir;

float starHash(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float cloudHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float cloudNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cloudHash(i), cloudHash(i + vec2(1.0, 0.0)), u.x),
    mix(cloudHash(i + vec2(0.0, 1.0)), cloudHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float cloudFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * cloudNoise(p);
    p = rot * p * 2.02;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vLocalDir);
  float h = clamp(dir.y, 0.0, 1.0);
  vec3 sunD = normalize(uSunDir);
  float sunCos = max(dot(dir, sunD), 0.0);

  // Physical Rayleigh + Mie sky gradient: rich deep cobalt zenith, crisp cerulean mid-sky, warm horizon scatter
  vec3 deepZenith = mix(uSkyTopColor * 0.72, vec3(0.035, 0.145, 0.42), 0.38 * (1.0 - uNightFactor));
  vec3 midSky = uSkyTopColor;
  vec3 skyColor = mix(uSkyHorizonColor, midSky, smoothstep(0.0, 0.24, h));
  skyColor = mix(skyColor, deepZenith, pow(smoothstep(0.14, 0.95, h), 0.75));

  // Directional Mie forward-scattering glow around sun azimuth
  float horizonGlow = exp(-abs(dir.y) * 7.5) * pow(sunCos, 3.2) * (1.0 - 0.70 * uNightFactor);
  skyColor += uSunColor * horizonGlow * 0.38;

  // Crisp HDR sun / moon disc & atmospheric corona
  float halo = pow(sunCos, 16.0) * 0.26 + pow(sunCos, 96.0) * 0.65;
  float disc = smoothstep(0.9987, 0.9994, sunCos);
  vec3 celBodyColor = mix(uSunColor * 1.65, vec3(0.84, 0.91, 1.0) * 1.25, uNightFactor);
  skyColor += celBodyColor * (halo * (1.0 - 0.55 * uNightFactor) + disc * 1.6);

  // Volumetric 2-layer cumulus cloud deck with silver-lined sun rims & cool slate undersides
  if (dir.y > 0.025) {
    vec2 cloudUv = dir.xz / (dir.y + 0.19);
    vec2 drift = vec2(uTime * 0.006, uTime * 0.003);
    float nBase = cloudFbm(cloudUv * 0.48 + drift);
    float nDetail = cloudFbm(cloudUv * 1.35 - drift * 0.6 + vec2(4.1, 2.3));
    float rawDensity = nBase * 0.74 + nDetail * 0.34;
    float density = smoothstep(0.50, 0.74, rawDensity);

    // Sample offset toward sun direction for self-shadowing / silver-lining relief
    vec2 sunStep = normalize(sunD.xz + vec2(1e-4)) * 0.085;
    float nSunSide = cloudFbm((cloudUv + sunStep) * 0.48 + drift) * 0.74
      + cloudFbm((cloudUv + sunStep) * 1.35 - drift * 0.6 + vec2(4.1, 2.3)) * 0.34;
    float selfLit = clamp((nSunSide - rawDensity) * 3.2 + 0.55, 0.0, 1.0);

    float horizonFade = smoothstep(0.025, 0.16, dir.y) * (1.0 - smoothstep(0.72, 0.99, dir.y) * 0.30);
    float cloudMask = density * horizonFade * (1.0 - 0.68 * uNightFactor);

    vec3 cloudBright = mix(vec3(1.0, 0.985, 0.96), uSunColor * 1.18, 0.42);
    vec3 cloudShadow = mix(uSkyTopColor * 0.52, uSkyHorizonColor * 0.68, 0.48);
    float silverRim = pow(sunCos, 4.0) * (1.0 - density * 0.55) * 0.45;
    vec3 cloudCol = mix(cloudShadow, cloudBright, clamp(selfLit * 0.82 + silverRim, 0.0, 1.0));
    cloudCol = mix(cloudCol, vec3(0.14, 0.19, 0.34), uNightFactor * 0.82);
    skyColor = mix(skyColor, cloudCol, cloudMask * 0.82);
  }

  // Pinpoint starfield at dusk/night above horizon
  if (uNightFactor > 0.2 && dir.y > 0.05) {
    vec3 starScaled = dir * 280.0;
    vec3 starGrid = floor(starScaled);
    float s = starHash(starGrid);
    if (s > 0.9955) {
      vec3 starLocal = fract(starScaled) - 0.5;
      float starCore = smoothstep(0.26, 0.04, length(starLocal));
      float twinkle = 0.65 + 0.35 * sin(uTime * 2.4 + s * 120.0);
      float horizonMask = smoothstep(0.05, 0.28, dir.y);
      skyColor += vec3(0.88, 0.93, 1.0) * starCore * twinkle * horizonMask * smoothstep(0.2, 0.85, uNightFactor) * 1.25;
    }
  }

  // Distant 360-degree Zhangjiang Science City & Pudong skyline silhouette (prevents flat horizon void!)
  if (dir.y > -0.06 && dir.y < 0.14) {
    float az = atan(dir.z, dir.x); // 0 = East, PI/2 = South, -PI/2 = North, PI = West
    // Distant Zhangjiang research park blocks
    float cityCell = floor(az * 28.0);
    float blockH = 0.014 + 0.022 * step(0.42, cloudHash(vec2(cityCell, 3.1))) * cloudHash(vec2(cityCell, 9.7));
    float subCell = floor(az * 64.0);
    blockH = max(blockH, 0.010 + 0.016 * step(0.55, cloudHash(vec2(subCell, 5.3))) * cloudHash(vec2(subCell, 1.9)));

    // Iconic 320m Zhangjiang Science Gate Twin Towers (张江科学之门双子塔) on East-Southeast horizon (az ~ 0.24)
    float twinA = abs(az - 0.225);
    float twinB = abs(az - 0.272);
    if (twinA < 0.016) {
      blockH = max(blockH, 0.096 - twinA * 1.4);
    }
    if (twinB < 0.016) {
      blockH = max(blockH, 0.094 - twinB * 1.4);
    }

    // Distant Lujiazuispire cluster hint far to the Northwest (az ~ -2.42)
    float ljz = abs(az + 2.42);
    if (ljz < 0.045) {
      float spireProfile = 0.052 * exp(-pow((az + 2.42) / 0.016, 2.0))
        + 0.038 * exp(-pow((az + 2.39) / 0.012, 2.0));
      blockH = max(blockH, spireProfile);
    }

    // Foreground perimeter Pudong greenbelt forest silhouette
    float treeLineH = 0.013 + 0.006 * sin(az * 37.0) * cos(az * 61.0) + 0.004 * sin(az * 113.0);

    if (dir.y < blockH) {
      vec3 cityBase = mix(vec3(0.24, 0.31, 0.42), uSkyHorizonColor * 0.78, 0.68);
      cityBase = mix(cityBase, vec3(0.05, 0.07, 0.13), uNightFactor * 0.85);
      // Nighttime distant office window grid & twin-tower beacon
      if (uNightFactor > 0.25 && dir.y > treeLineH) {
        vec2 winGrid = vec2(az * 420.0, dir.y * 520.0);
        float wOn = step(0.68, cloudHash(floor(winGrid)));
        vec2 wLocal = fract(winGrid);
        float wMask = step(0.25, wLocal.x) * step(wLocal.x, 0.75) * step(0.25, wLocal.y) * step(wLocal.y, 0.75);
        cityBase += vec3(0.95, 0.78, 0.48) * wOn * wMask * smoothstep(0.25, 0.75, uNightFactor) * 0.42;
      }
      skyColor = mix(skyColor, cityBase, smoothstep(blockH, blockH - 0.003, dir.y) * 0.86);
    }
    if (dir.y < treeLineH) {
      vec3 distantForest = mix(vec3(0.13, 0.25, 0.16), uSkyHorizonColor * 0.62, 0.48);
      distantForest = mix(distantForest, vec3(0.03, 0.05, 0.08), uNightFactor * 0.88);
      skyColor = mix(skyColor, distantForest, smoothstep(treeLineH, treeLineH - 0.003, dir.y) * 0.92);
    }
  }

  // Subtle lower-hemisphere ground bounce below horizon
  if (dir.y < 0.0) {
    vec3 groundHaze = mix(uSkyHorizonColor * 0.55, vec3(0.08, 0.12, 0.10), smoothstep(0.0, -0.18, dir.y));
    skyColor = mix(skyColor, groundHaze, smoothstep(0.0, -0.05, dir.y));
  }

  gl_FragColor = vec4(skyColor, 1.0);
}
`;

export type PreRenderCallback = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera
) => void;

export class CampusEngine {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly uniforms: GlobalArtUniforms;
  readonly dayNight: DayNightLighting;
  readonly perf: PerfManager;

  private readonly container: HTMLElement;
  private readonly skyDome: THREE.Mesh;
  private readonly skyGeometry: THREE.BufferGeometry;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly gpuInfo: GpuInfoSnapshot;

  private readonly composer: EffectComposer;
  private readonly composerTarget: THREE.WebGLRenderTarget;
  private readonly renderPass: RenderPass;
  private readonly gtaoPass: GTAOPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly gtaoHiddenObjects = new Map<THREE.Object3D, boolean>();
  private readonly preRenderHooks = new Set<PreRenderCallback>();

  private lastComposerDpr = 1;
  private contextLost = false;
  private fallbackOverlay: HTMLDivElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly unsubscribeTierChange: () => void;

  private readonly handleResizeBound: () => void;
  private readonly handleContextLostBound: (e: Event) => void;
  private readonly handleContextRestoredBound: () => void;

  constructor(
    container: HTMLElement,
    eventBus: EventBus,
    tier: QualityTier = 'balanced'
  ) {
    this.container = container;
    const width = Math.max(1, container.clientWidth || 1280);
    const height = Math.max(1, container.clientHeight || 720);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, width / height, 0.25, 1400);
    this.camera.layers.enable(1);
    this.camera.position.set(200, 12, 160);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setSize(width, height, false);

    this.gpuInfo = this.queryGpuInfo();

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    this.container.appendChild(canvas);

    this.uniforms = createGlobalArtUniforms();
    this.uniforms.uViewportSize.value.set(width, height);

    // SkyDome (excluded from GTAO)
    this.skyGeometry = new THREE.SphereGeometry(1150, 24, 16);
    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uSkyTopColor: this.uniforms.uSkyTopColor,
        uSkyHorizonColor: this.uniforms.uSkyHorizonColor,
        uSunDir: this.uniforms.uSunDir,
        uSunColor: this.uniforms.uSunColor,
        uNightFactor: this.uniforms.uNightFactor,
        uTime: this.uniforms.uTime,
      },
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.skyDome = new THREE.Mesh(this.skyGeometry, this.skyMaterial);
    this.skyDome.name = 'CampusSkyDome';
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -100;
    this.skyDome.userData.skipGtao = true;
    this.scene.add(this.skyDome);

    this.dayNight = new DayNightLighting(this.scene, this.uniforms, this.camera, tier);
    this.uniforms.registerCsmMaterial = (mat) => this.dayNight.setupMaterialForCSM(mat);

    this.perf = new PerfManager(this.renderer, eventBus, tier);
    this.dayNight.setShadowMapSize(this.perf.getShadowMapSize());
    this.dayNight.initEnvironment(this.renderer);

    // EffectComposer (HalfFloatType MSAA + RenderPass + GTAOPass + UnrealBloomPass + OutputPass)
    const dpr = this.perf.getDpr();
    this.lastComposerDpr = dpr;
    const rtW = Math.max(1, Math.floor(width * dpr));
    const rtH = Math.max(1, Math.floor(height * dpr));

    this.composerTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: THREE.HalfFloatType,
      samples: this.gpuInfo.isSoftwareRenderer ? 0 : 4,
    });
    this.composerTarget.texture.name = 'CampusComposer.HDR';

    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);

    this.renderPass = new RenderPass(this.scene, this.camera);
    const origRenderPass = this.renderPass.render.bind(this.renderPass);
    this.renderPass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      origRenderPass(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      const info = renderer.info?.render;
      if (info) {
        this.perf.setMainPassMetrics(info.calls, info.triangles);
      }
    };
    this.composer.addPass(this.renderPass);

    this.gtaoPass = new GTAOPass(this.scene, this.camera, width, height);
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.76,
      distanceFallOff: 0.88,
      scale: 1.15,
      samples: this.gpuInfo.isDiscreteGpu ? 24 : 16,
    });
    this.gtaoPass.blendIntensity = 0.82;
    this.gtaoPass.enabled = tier !== 'performance' && !this.gpuInfo.isSoftwareRenderer;

    // Critical GTAOPass visibility exclusion: hide sky dome, water, grass, petals, alpha-cards
    const origOverrideVisibility = this.gtaoPass.overrideVisibility.bind(this.gtaoPass);
    const origRestoreVisibility = this.gtaoPass.restoreVisibility.bind(this.gtaoPass);
    this.gtaoPass.overrideVisibility = () => {
      origOverrideVisibility();
      this.camera.layers.disable(1);
      this.gtaoHiddenObjects.clear();
      this.scene.traverse((obj) => {
        if (obj.userData?.skipGtao === true && obj.visible) {
          this.gtaoHiddenObjects.set(obj, true);
          obj.visible = false;
        }
      });
    };
    this.gtaoPass.restoreVisibility = () => {
      for (const [obj] of this.gtaoHiddenObjects) {
        obj.visible = true;
      }
      this.gtaoHiddenObjects.clear();
      this.camera.layers.enable(1);
      origRestoreVisibility();
    };
    this.composer.addPass(this.gtaoPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.20,
      0.38,
      1.32
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Register engine pre-render hook bridge on scene.userData for WaterShader reflectors
    this.scene.userData.registerPreRenderHook = (cb: PreRenderCallback) =>
      this.registerPreRenderHook(cb);

    this.unsubscribeTierChange = eventBus.on('perf:tier_change', (newTier) => {
      this.dayNight.setShadowMapSize(this.perf.getShadowMapSize());
      this.gtaoPass.enabled = newTier !== 'performance' && !this.gpuInfo.isSoftwareRenderer;
      this.syncComposerSize();
    });

    this.handleResizeBound = () => this.resize();
    this.handleContextLostBound = (e: Event) => this.onContextLost(e);
    this.handleContextRestoredBound = () => this.onContextRestored();

    canvas.addEventListener('webglcontextlost', this.handleContextLostBound);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestoredBound);

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleResizeBound);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
  }

  private queryGpuInfo(): GpuInfoSnapshot {
    const gl = this.renderer.getContext();
    let vendor = 'Unknown';
    let rendererStr = 'Unknown';
    let maxTextureSize = 4096;

    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        const v = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
        const r = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        if (typeof v === 'string' && v.length > 0) vendor = v;
        if (typeof r === 'string' && r.length > 0) rendererStr = r;
      }
      if (vendor === 'Unknown') {
        const v = gl.getParameter(gl.VENDOR);
        if (typeof v === 'string' && v.length > 0) vendor = v;
      }
      if (rendererStr === 'Unknown') {
        const r = gl.getParameter(gl.RENDERER);
        if (typeof r === 'string' && r.length > 0) rendererStr = r;
      }
      const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if (typeof maxTex === 'number' && Number.isFinite(maxTex)) {
        maxTextureSize = maxTex;
      }
    }

    const isSoftwareRenderer = /swiftshader|llvmpipe|software|microsoft basic render/i.test(
      rendererStr
    );
    const isDiscreteGpu =
      !isSoftwareRenderer && /nvidia|geforce|rtx|gtx|radeon rx|arc/i.test(rendererStr);

    return {
      vendor,
      renderer: rendererStr,
      isDiscreteGpu,
      isSoftwareRenderer,
      maxTextureSize,
    };
  }

  getGpuInfo(): GpuInfoSnapshot {
    return { ...this.gpuInfo };
  }

  registerPreRenderHook(cb: PreRenderCallback): () => void {
    this.preRenderHooks.add(cb);
    return () => {
      this.preRenderHooks.delete(cb);
    };
  }

  private onContextLost(event: Event): void {
    event.preventDefault();
    this.contextLost = true;
    this.showContextLostNotice();
  }

  private onContextRestored(): void {
    this.contextLost = false;
    this.hideContextLostNotice();
    this.resize();
  }

  private showContextLostNotice(): void {
    if (this.fallbackOverlay || typeof document === 'undefined') {
      return;
    }
    const overlay = document.createElement('div');
    overlay.setAttribute('data-campus-context-lost', 'true');
    overlay.style.position = 'absolute';
    overlay.style.inset = '0';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.background = 'rgba(18, 20, 26, 0.86)';
    overlay.style.color = '#F5F2EB';
    overlay.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    overlay.style.fontSize = '13px';
    overlay.style.zIndex = '50';

    const pill = document.createElement('div');
    pill.style.display = 'flex';
    pill.style.alignItems = 'center';
    pill.style.gap = '8px';
    pill.style.padding = '8px 14px';
    pill.style.background = 'rgba(18, 20, 26, 0.92)';
    pill.style.border = '1px solid rgba(245, 242, 235, 0.16)';
    pill.style.borderRadius = '3px';

    pill.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg><span>WebGL 渲染暂停，等待恢复</span>`;

    overlay.appendChild(pill);
    this.container.appendChild(overlay);
    this.fallbackOverlay = overlay;
  }

  private hideContextLostNotice(): void {
    if (this.fallbackOverlay) {
      this.fallbackOverlay.remove();
      this.fallbackOverlay = null;
    }
  }

  private syncComposerSize(): void {
    const width = Math.max(1, this.container.clientWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || 720);
    const dpr = this.perf.getDpr();
    this.lastComposerDpr = dpr;
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
  }

  updateLighting(timeState: TimeOfDayState, playerPos: Vec3): DayNightLightingFlags {
    this.camera.updateMatrixWorld();
    const flags = this.dayNight.update(timeState, playerPos, this.perf.getQualityTier());
    this.dayNight.updateEnvironment(this.renderer, timeState.minutes);
    return flags;
  }

  render(dt: number): void {
    if (dt > 0 && Number.isFinite(dt)) {
      this.uniforms.uTime.value += dt;
    }
    this.camera.updateMatrixWorld();
    this.skyDome.position.copy(this.camera.position);

    if (this.contextLost) {
      return;
    }

    // Sync composer DPR if PerfManager adapted pixel ratio
    const currentDpr = this.perf.getDpr();
    if (Math.abs(currentDpr - this.lastComposerDpr) > 1e-3) {
      this.syncComposerSize();
    }

    // Run pre-render planar reflection hooks BEFORE renderer.info.reset() & RenderPass
    if (this.preRenderHooks.size > 0) {
      for (const hook of this.preRenderHooks) {
        hook(this.renderer, this.scene, this.camera);
      }
    }

    const prevAutoReset = this.renderer.info.autoReset;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();

    this.composer.render(dt);

    this.renderer.info.autoReset = prevAutoReset;
    this.perf.update(dt);
  }

  setQualityTier(tier: QualityTier): void {
    this.perf.setQualityTier(tier);
    this.dayNight.setShadowMapSize(this.perf.getShadowMapSize());
    this.gtaoPass.enabled = tier !== 'performance' && !this.gpuInfo.isSoftwareRenderer;
    this.syncComposerSize();
  }

  getContextLost(): boolean {
    return this.contextLost;
  }

  resize(): void {
    const width = Math.max(1, this.container.clientWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || 720);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.syncComposerSize();
    this.uniforms.uViewportSize.value.set(width, height);
  }

  dispose(): void {
    this.unsubscribeTierChange();
    this.preRenderHooks.clear();
    delete this.scene.userData.registerPreRenderHook;

    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleResizeBound);
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.handleContextLostBound);
    canvas.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.hideContextLostNotice();

    this.gtaoPass.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.composerTarget.dispose();

    this.scene.remove(this.skyDome);
    this.skyGeometry.dispose();
    this.skyMaterial.dispose();

    this.dayNight.dispose();
    this.perf.dispose();
    disposeProceduralTextures();
    disposeWaterShaderResources();
    this.renderer.dispose();

    if (canvas.parentElement) {
      canvas.parentElement.removeChild(canvas);
    }
  }
}
