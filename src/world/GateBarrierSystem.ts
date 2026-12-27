import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  attachOutlineMesh,
  CAMPUS_PALETTE,
  computeSmoothNormals,
  createCelMaterial,
  type GlobalArtUniforms,
} from '../engine';
import { degToRad, inferCampusZone } from '../data/campusMapData';
import {
  CollisionLayer,
  type GateBarrierSpec,
  type GateBarrierState,
  type GateDebugSnapshot,
  type Vec3,
} from '../types/campus';

interface GateInstance {
  spec: GateBarrierSpec;
  group: THREE.Group;
  pivots: THREE.Group[];
  ledMats: THREE.MeshStandardMaterial[];
  colliderId: string;
  state: GateBarrierState;
  angleDeg: number;
  animElapsed: number;
  animDuration: number;
  startAngle: number;
  targetAngle: number;
  manualOverride: boolean;
  playerInsideAuto: boolean;
  npcInsideAuto: boolean;
}

function easeOutBack(t: number): number {
  const c1 = 1.15;
  const c3 = c1 + 1;
  const x = Math.max(0, Math.min(1, t));
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function createGatePlaqueTexture(
  title: string,
  subtitle: string,
  isMainEastGate: boolean
): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([232, 226, 214, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const canvas = document.createElement('canvas');
  canvas.width = isMainEastGate ? 1024 : 512;
  canvas.height = isMainEastGate ? 256 : 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const w = canvas.width;
    const h = canvas.height;

    if (isMainEastGate) {
      // Authentic ShanghaiTech Cream-White Honed Limestone Monument Plinth with 3D Crimson Typography (Photos [21][24][25]!)
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#EFECE4');
      grad.addColorStop(0.55, '#E4DECFE0'.slice(0, 7));
      grad.addColorStop(1, '#D5CEBF');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle stone ashlar vertical joints
      ctx.strokeStyle = 'rgba(145, 136, 122, 0.35)';
      ctx.lineWidth = 2;
      for (let x = 128; x < w; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      ctx.strokeStyle = '#C5BDB0';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, w - 6, h - 6);

      // ShanghaiTech circular crimson emblem on left
      const ecx = 104;
      const ecy = h * 0.5;
      ctx.strokeStyle = '#A6192E';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(ecx, ecy, 54, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(ecx, ecy, 38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#A6192E';
      ctx.fillRect(ecx - 5, ecy - 28, 10, 56);
      ctx.fillRect(ecx - 22, ecy - 10, 44, 8);
      ctx.fillRect(ecx - 16, ecy + 8, 32, 7);

      // Drop-shadow for 3D relief crimson letters
      ctx.fillStyle = 'rgba(65, 20, 26, 0.28)';
      ctx.font = 'bold 82px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, w * 0.56 + 4, h * 0.39 + 5);

      ctx.fillStyle = '#B01C2E';
      ctx.fillText(title, w * 0.56, h * 0.39);

      ctx.fillStyle = 'rgba(65, 20, 26, 0.24)';
      ctx.font = 'bold 42px "Segoe UI", "Arial", sans-serif';
      ctx.fillText(subtitle, w * 0.56 + 3, h * 0.77 + 3);
      ctx.fillStyle = '#B01C2E';
      ctx.fillText(subtitle, w * 0.56, h * 0.77);
    } else {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#EBE6DC');
      grad.addColorStop(1, '#D8D0C2');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#A6192E';
      ctx.lineWidth = 5;
      ctx.strokeRect(8, 8, w - 16, h - 16);

      ctx.fillStyle = '#A6192E';
      ctx.font = 'bold 42px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, w * 0.5, h * 0.42);

      ctx.fillStyle = '#333A45';
      ctx.font = '700 20px "Segoe UI", sans-serif';
      ctx.fillText(subtitle, w * 0.5, h * 0.75);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function toCleanNonIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const c = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

export class GateBarrierSystem {
  private readonly group = new THREE.Group();
  private readonly gates: GateInstance[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];
  private readonly sharedTextures: THREE.Texture[] = [];
  private readonly backlitSignMats: THREE.MeshStandardMaterial[] = [];
  private readonly staticBatches = new Map<THREE.Material, THREE.BufferGeometry[]>();

  private readonly silverMat: THREE.MeshStandardMaterial;
  private readonly darkMetalMat: THREE.MeshStandardMaterial;
  private readonly brickMat: THREE.MeshStandardMaterial;
  private readonly stoneMat: THREE.MeshStandardMaterial;
  private readonly graniteMat: THREE.MeshStandardMaterial;
  private readonly bambooMat: THREE.MeshStandardMaterial;
  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly deskGlowMat: THREE.MeshStandardMaterial;
  private readonly bollardGlowMat: THREE.MeshStandardMaterial;
  private readonly yellowCapMat: THREE.MeshStandardMaterial;
  private readonly armRedMat: THREE.MeshStandardMaterial;
  private readonly armWhiteMat: THREE.MeshStandardMaterial;
  private readonly boomSolidMat: THREE.MeshStandardMaterial;
  private readonly shrubMat: THREE.MeshStandardMaterial;

  constructor(
    private readonly registry: CampusRegistry,
    private readonly uniforms: GlobalArtUniforms
  ) {
    this.group.name = 'CampusGatesGroup';

    this.silverMat = createCelMaterial({
      color: '#BCC4CC',
      shadowTint: '#4C5773',
      specMask: 0.85,
      pbrKind: 'bronze',
      normalScale: 0.25,
      uniforms,
    });
    this.darkMetalMat = createCelMaterial({
      color: CAMPUS_PALETTE.bronze,
      shadowTint: '#151924',
      specMask: 0.72,
      gridScale: 0.22,
      gridColor: '#1E222B',
      pbrKind: 'bronze',
      normalScale: 0.45,
      uniforms,
    });
    this.brickMat = createCelMaterial({
      color: CAMPUS_PALETTE.brick,
      shadowTint: '#4D1E38',
      specMask: 0.08,
      gridScale: 0.42,
      gridColor: '#7B2321',
      pbrKind: 'brick',
      normalScale: 0.75,
      uniforms,
    });
    this.stoneMat = createCelMaterial({
      color: CAMPUS_PALETTE.stone,
      shadowTint: '#7F84A4',
      specMask: 0.14,
      gridScale: 0.26,
      gridColor: '#CFC5B3',
      pbrKind: 'stone',
      normalScale: 0.52,
      uniforms,
    });
    this.graniteMat = createCelMaterial({
      color: '#C9C0B1',
      shadowTint: '#6E738E',
      specMask: 0.16,
      gridScale: 0.65,
      gridColor: '#ABA293',
      pbrKind: 'plazaGranite',
      normalScale: 0.55,
      uniforms,
    });
    this.bambooMat = createCelMaterial({
      color: CAMPUS_PALETTE.bamboo,
      shadowTint: '#6F4F3E',
      specMask: 0.18,
      gridScale: 0.55,
      gridColor: '#9E7245',
      pbrKind: 'bamboo',
      normalScale: 0.62,
      uniforms,
    });
    this.glassMat = createCelMaterial({
      color: CAMPUS_PALETTE.glassSky,
      shadowTint: '#1E3556',
      specMask: 0.92,
      isGlass: true,
      emissiveColor: '#FFD98E',
      emissiveIntensity: 0.78,
      nightEmissive: true,
      uniforms,
    });
    this.deskGlowMat = createCelMaterial({
      color: '#FFE4A8',
      shadowTint: '#A68149',
      specMask: 0.35,
      emissiveColor: '#FFCA66',
      emissiveIntensity: 0.95,
      nightEmissive: true,
      uniforms,
    });
    this.bollardGlowMat = createCelMaterial({
      color: '#FFF0C2',
      shadowTint: '#B5894A',
      specMask: 0.45,
      emissiveColor: '#FFD278',
      emissiveIntensity: 1.75,
      nightEmissive: true,
      uniforms,
    });
    this.yellowCapMat = createCelMaterial({
      color: '#F59E0B',
      shadowTint: '#92400E',
      specMask: 0.45,
      uniforms,
    });
    this.armRedMat = createCelMaterial({
      color: '#D93829',
      shadowTint: '#7A1C1C',
      specMask: 0.4,
      uniforms,
    });
    this.armWhiteMat = createCelMaterial({
      color: '#F5F5F7',
      shadowTint: '#94A3B8',
      specMask: 0.4,
      uniforms,
    });
    this.boomSolidMat = createCelMaterial({
      color: '#FFFFFF',
      shadowTint: '#5E629C',
      specMask: 0.45,
      uniforms,
    });
    this.boomSolidMat.vertexColors = true;
    this.shrubMat = createCelMaterial({
      color: '#4B9642',
      shadowTint: '#26593C',
      specMask: 0.04,
      translucency: 0.38,
      pbrKind: 'turf',
      uniforms,
    });

    this.sharedMaterials.push(
      this.silverMat,
      this.darkMetalMat,
      this.brickMat,
      this.stoneMat,
      this.graniteMat,
      this.bambooMat,
      this.glassMat,
      this.deskGlowMat,
      this.bollardGlowMat,
      this.yellowCapMat,
      this.armRedMat,
      this.armWhiteMat,
      this.boomSolidMat,
      this.shrubMat
    );
  }

  build(specs: readonly GateBarrierSpec[]): THREE.Group {
    for (const spec of specs) {
      this.buildGate(spec);
    }

    for (const [mat, geos] of this.staticBatches.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = 'CampusGatesStaticBatch';
      mesh.castShadow = mat !== this.glassMat && mat !== this.deskGlowMat && mat !== this.bollardGlowMat;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.staticBatches.clear();

    return this.group;
  }

  private localToWorld(
    gateCenterX: number,
    gateCenterZ: number,
    yawRad: number,
    lx: number,
    lz: number
  ): { x: number; z: number } {
    const cosT = Math.cos(yawRad);
    const sinT = Math.sin(yawRad);
    return {
      x: gateCenterX + lx * cosT + lz * sinT,
      z: gateCenterZ - lx * sinT + lz * cosT,
    };
  }

  private addStaticPart(
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    gateCenterX: number,
    gateCenterZ: number,
    yawRad: number,
    mat: THREE.Material
  ): void {
    const geo = toCleanNonIndexed(new THREE.BoxGeometry(w, h, d));
    const { x: wx, z: wz } = this.localToWorld(gateCenterX, gateCenterZ, yawRad, lx, lz);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, ly, wz), quat, new THREE.Vector3(1, 1, 1)));
    let arr = this.staticBatches.get(mat);
    if (!arr) {
      arr = [];
      this.staticBatches.set(mat, arr);
    }
    arr.push(geo);
  }

  private addStaticCylinder(
    rTop: number,
    rBot: number,
    h: number,
    segments: number,
    lx: number,
    ly: number,
    lz: number,
    gateCenterX: number,
    gateCenterZ: number,
    yawRad: number,
    mat: THREE.Material
  ): void {
    const geo = toCleanNonIndexed(new THREE.CylinderGeometry(rTop, rBot, h, segments));
    const { x: wx, z: wz } = this.localToWorld(gateCenterX, gateCenterZ, yawRad, lx, lz);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, ly, wz), quat, new THREE.Vector3(1, 1, 1)));
    let arr = this.staticBatches.get(mat);
    if (!arr) {
      arr = [];
      this.staticBatches.set(mat, arr);
    }
    arr.push(geo);
  }

  private addStaticEllipsoid(
    rx: number,
    ry: number,
    rz: number,
    lx: number,
    ly: number,
    lz: number,
    gateCenterX: number,
    gateCenterZ: number,
    yawRad: number,
    mat: THREE.Material
  ): void {
    const geo = toCleanNonIndexed(new THREE.SphereGeometry(1, 10, 7));
    const { x: wx, z: wz } = this.localToWorld(gateCenterX, gateCenterZ, yawRad, lx, lz);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, ly, wz), quat, new THREE.Vector3(rx, ry, rz)));
    let arr = this.staticBatches.get(mat);
    if (!arr) {
      arr = [];
      this.staticBatches.set(mat, arr);
    }
    arr.push(geo);
  }

  private createBacklitSignMaterial(title: string, subtitle: string, isMainEastGate: boolean): THREE.MeshStandardMaterial {
    const tex = createGatePlaqueTexture(title, subtitle, isMainEastGate);
    this.sharedTextures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color('#FFE5AD'),
      emissiveIntensity: 0.22,
      roughness: 0.32,
      metalness: 0.18,
    });
    this.uniforms.registerCsmMaterial?.(mat);
    this.sharedMaterials.push(mat);
    this.backlitSignMats.push(mat);
    return mat;
  }

  private buildSecurityPavilion(
    spec: GateBarrierSpec,
    yawRad: number,
    zone: ReturnType<typeof inferCampusZone>,
    lx: number,
    lz: number,
    w: number,
    d: number
  ): void {
    const cx = spec.center.x;
    const cz = spec.center.z;

    // Stone plinth & terracotta lower skirt (0..0.9m)
    this.addStaticPart(w + 0.28, 0.18, d + 0.28, lx, 0.09, lz, cx, cz, yawRad, this.graniteMat);
    this.addStaticPart(w, 0.76, d, lx, 0.56, lz, cx, cz, yawRad, this.brickMat);

    // Panoramic glass bay windows (0.94..2.48m) + dark-bronze corner mullions
    this.addStaticPart(w - 0.16, 1.54, d - 0.16, lx, 1.71, lz, cx, cz, yawRad, this.glassMat);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addStaticPart(
          0.14,
          1.62,
          0.14,
          lx + sx * (w * 0.5 - 0.06),
          1.72,
          lz + sz * (d * 0.5 - 0.06),
          cx,
          cz,
          yawRad,
          this.darkMetalMat
        );
      }
    }
    // Window sill trim & header transom
    this.addStaticPart(w + 0.08, 0.1, d + 0.08, lx, 0.96, lz, cx, cz, yawRad, this.stoneMat);
    this.addStaticPart(w + 0.08, 0.12, d + 0.08, lx, 2.5, lz, cx, cz, yawRad, this.darkMetalMat);

    // Interior duty desk & warm glowing monitor/lamp at night
    this.addStaticPart(w * 0.56, 0.74, d * 0.42, lx, 1.32, lz + d * 0.14, cx, cz, yawRad, this.bambooMat);
    this.addStaticPart(w * 0.28, 0.26, 0.18, lx, 1.82, lz + d * 0.16, cx, cz, yawRad, this.deskGlowMat);

    // Cantilevered dark-bronze roof overhang + warm timber soffit
    this.addStaticPart(w + 0.7, 0.14, d + 0.7, lx, 2.6, lz, cx, cz, yawRad, this.bambooMat);
    this.addStaticPart(w + 0.92, 0.24, d + 0.92, lx, 2.76, lz, cx, cz, yawRad, this.darkMetalMat);

    // Pavilion BUILDING collider
    const worldPos = this.localToWorld(cx, cz, yawRad, lx, lz);
    this.registry.registerCollider({
      id: `gate_${spec.id}_booth`,
      zone,
      center: { x: worldPos.x, y: 1.4, z: worldPos.z },
      halfExtents: { x: w * 0.5, y: 1.4, z: d * 0.5 },
      yawRad,
      layer: CollisionLayer.BUILDING,
    });
  }

  private buildPedestrianTurnstile(
    spec: GateBarrierSpec,
    yawRad: number,
    lx: number,
    lz: number
  ): void {
    const cx = spec.center.x;
    const cz = spec.center.z;
    // Twin sleek brushed-steel card-reader pedestals + glowing reader top + glass flap barrier
    for (const zOff of [-0.48, 0.48]) {
      this.addStaticPart(1.32, 0.96, 0.2, lx, 0.48, lz + zOff, cx, cz, yawRad, this.silverMat);
      this.addStaticPart(1.36, 0.08, 0.22, lx, 0.98, lz + zOff, cx, cz, yawRad, this.darkMetalMat);
      this.addStaticPart(0.18, 0.04, 0.14, lx - 0.45, 1.03, lz + zOff, cx, cz, yawRad, this.bollardGlowMat);
    }
    this.addStaticPart(0.08, 0.68, 0.72, lx, 0.54, lz, cx, cz, yawRad, this.glassMat);
  }

  private buildIlluminatedBollard(
    spec: GateBarrierSpec,
    yawRad: number,
    lx: number,
    lz: number
  ): void {
    const cx = spec.center.x;
    const cz = spec.center.z;
    this.addStaticCylinder(0.13, 0.15, 0.12, 10, lx, 0.06, lz, cx, cz, yawRad, this.graniteMat);
    this.addStaticCylinder(0.1, 0.11, 0.72, 10, lx, 0.48, lz, cx, cz, yawRad, this.darkMetalMat);
    this.addStaticCylinder(0.095, 0.095, 0.12, 10, lx, 0.88, lz, cx, cz, yawRad, this.bollardGlowMat);
    this.addStaticCylinder(0.11, 0.11, 0.06, 10, lx, 0.96, lz, cx, cz, yawRad, this.darkMetalMat);
  }

  private createBoomBarrierAssembly(
    gateGroup: THREE.Group,
    spec: GateBarrierSpec,
    yawRad: number,
    lx: number,
    lz: number,
    armLength: number,
    faceNegativeZ: boolean
  ): { pivot: THREE.Group; ledMat: THREE.MeshStandardMaterial } {
    const cx = spec.center.x;
    const cz = spec.center.z;

    // Pedestal housing + yellow/bronze cap
    this.addStaticPart(0.5, 1.12, 0.5, lx, 0.56, lz, cx, cz, yawRad, this.silverMat);
    this.addStaticPart(0.54, 0.1, 0.54, lx, 1.16, lz, cx, cz, yawRad, this.yellowCapMat);
    this.addStaticPart(0.56, 0.14, 0.56, lx, 0.07, lz, cx, cz, yawRad, this.graniteMat);

    const ledMat = new THREE.MeshStandardMaterial({
      color: '#FF3B30',
      emissive: new THREE.Color('#FF3B30'),
      emissiveIntensity: 1.9,
      roughness: 0.2,
    });
    this.uniforms.registerCsmMaterial?.(ledMat);
    this.sharedMaterials.push(ledMat);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.1, 0.14), ledMat);
    led.position.set(lx, 1.06, lz + (faceNegativeZ ? -0.2 : 0.2));
    gateGroup.add(led);

    // Boom pivot holder (oriented inward across lane)
    const holder = new THREE.Group();
    holder.position.set(lx + (faceNegativeZ ? -0.22 : 0.22), 0.9, lz);
    if (faceNegativeZ) {
      holder.rotation.y = Math.PI;
    }

    const pivot = new THREE.Group();
    const boomParts: THREE.BufferGeometry[] = [];
    const pushColoredBoomPart = (raw: THREE.BufferGeometry, mat: THREE.MeshStandardMaterial) => {
      const g = toCleanNonIndexed(raw);
      const count = g.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      const c = mat.color;
      for (let i = 0; i < count; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      boomParts.push(g);
    };

    const counterGeo = new THREE.BoxGeometry(0.18, 0.22, 0.68);
    counterGeo.translate(0, 0, -0.32);
    pushColoredBoomPart(counterGeo, this.darkMetalMat);

    const armGeo = new THREE.BoxGeometry(0.085, 0.12, armLength);
    armGeo.translate(0, 0, armLength * 0.5);
    pushColoredBoomPart(armGeo, this.armRedMat);

    const stripeCount = Math.max(2, Math.floor(armLength / 0.95));
    const stripeLen = armLength / (stripeCount * 2);
    for (let i = 0; i < stripeCount; i++) {
      const sGeo = new THREE.BoxGeometry(0.092, 0.124, stripeLen);
      sGeo.translate(0, 0, (i * 2 + 1) * stripeLen + stripeLen * 0.5);
      pushColoredBoomPart(sGeo, this.armWhiteMat);
    }

    const mergedBoom = mergeGeometries(boomParts, false);
    for (const g of boomParts) g.dispose();
    if (mergedBoom) {
      const armMesh = new THREE.Mesh(computeSmoothNormals(mergedBoom), this.boomSolidMat);
      armMesh.castShadow = true;
      const outline = attachOutlineMesh(armMesh, { color: '#1E2433', width: 2.2, uniforms: this.uniforms });
      if (outline.material instanceof THREE.Material) {
        this.sharedMaterials.push(outline.material);
      }
      pivot.add(armMesh);
    }

    holder.add(pivot);
    gateGroup.add(holder);
    return { pivot, ledMat };
  }

  private buildZhongkeEastGate(
    spec: GateBarrierSpec,
    gateGroup: THREE.Group,
    yawRad: number,
    zone: ReturnType<typeof inferCampusZone>
  ): { pivots: THREE.Group[]; ledMats: THREE.MeshStandardMaterial[]; colliderHalfZ: number } {
    const cx = spec.center.x;
    const cz = spec.center.z;

    // 1. Authentic ShanghaiTech Sweeping Parametric Woven Timber-Steel Arch Canopy (Photos [21][25]!)
    // Rises gracefully from sculpted dark-steel & stone abutment piers at lz = -9.2 & +9.2 up to y = 7.4m crown (all roadway clearance >= 5.1m!)
    for (const side of [-1, 1]) {
      const pz = side * 8.4;
      this.addStaticPart(2.6, 0.55, 2.2, 0, 0.275, pz, cx, cz, yawRad, this.graniteMat);
      // Tapered architectural dark-steel & travertine arch springer piers
      this.addStaticPart(1.85, 4.6, 1.45, 0, 2.55, pz, cx, cz, yawRad, this.stoneMat);
      this.addStaticPart(0.45, 4.9, 1.62, -0.75, 2.65, pz, cx, cz, yawRad, this.darkMetalMat);
      this.addStaticPart(0.45, 4.9, 1.62, 0.75, 2.65, pz, cx, cz, yawRad, this.darkMetalMat);

      const pierWorld = this.localToWorld(cx, cz, yawRad, 0, pz);
      this.registry.registerCollider({
        id: `gate_${spec.id}_pier_${side < 0 ? 'n' : 's'}`,
        zone,
        center: { x: pierWorld.x, y: 2.5, z: pierWorld.z },
        halfExtents: { x: 1.15, y: 2.5, z: 0.95 },
        yawRad,
        layer: CollisionLayer.BUILDING,
      });
    }

    // Sweeping Parabolic Woven Timber & Bronze Lattice Arch (lz in [-9.2, +9.2], y(z) = 6.95 - 1.95 * (z/9.2)^2 -> min height 5.0m >= 4.5m!)
    const archHalfSpan = 9.2;
    const archSegs = 22;
    const quatGate = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    const pushArchBox = (w: number, h: number, d: number, lx: number, ly: number, lz: number, rx: number, ry: number, mat: THREE.Material) => {
      const g = toCleanNonIndexed(new THREE.BoxGeometry(w, h, d));
      const { x: wx, z: wz } = this.localToWorld(cx, cz, yawRad, lx, lz);
      const qLocal = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ'));
      const qFinal = quatGate.clone().multiply(qLocal);
      g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, ly, wz), qFinal, new THREE.Vector3(1, 1, 1)));
      let arr = this.staticBatches.get(mat);
      if (!arr) {
        arr = [];
        this.staticBatches.set(mat, arr);
      }
      arr.push(g);
    };

    const archY = (zVal: number) => {
      const u = zVal / archHalfSpan;
      return 6.95 - 1.95 * u * u;
    };

    // Main curved dark-steel spine ribs + woven criss-cross caramelized timber louver ribs (exact visual texture of Photo [21][25]!)
    for (let s = 0; s < archSegs; s++) {
      const z0 = -archHalfSpan + (2 * archHalfSpan * s) / archSegs;
      const z1 = -archHalfSpan + (2 * archHalfSpan * (s + 1)) / archSegs;
      const zm = (z0 + z1) * 0.5;
      const y0 = archY(z0);
      const y1 = archY(z1);
      const ym = (y0 + y1) * 0.5;
      const dz = z1 - z0;
      const dy = y1 - y0;
      const segLen = Math.hypot(dz, dy);
      const slopeRx = -Math.atan2(dy, dz);
      // Canopy width flares gently toward abutments like real woven arch
      const widthX = 2.6 + 0.85 * Math.pow(Math.abs(zm / archHalfSpan), 1.6);

      // 3 longitudinal curved steel arch tubes
      for (const xFrac of [-0.46, 0, 0.46]) {
        pushArchBox(0.16, 0.20, segLen + 0.06, xFrac * widthX, ym, zm, slopeRx, 0, this.darkMetalMat);
      }
      // Woven diagonal timber ribs criss-crossing across the arch soffit
      for (const sub of [-0.25, 0.25]) {
        const zs = zm + sub * dz;
        const ys = archY(zs);
        pushArchBox(widthX * 1.04, 0.09, 0.14, 0, ys - 0.08, zs, slopeRx * 0.5, 0.42, this.bambooMat);
        pushArchBox(widthX * 1.04, 0.09, 0.14, 0, ys + 0.08, zs, slopeRx * 0.5, -0.42, this.bambooMat);
      }
      // Subtle warm architectural uplight nodes inside arch spine
      if (s % 3 === 1) {
        pushArchBox(0.24, 0.06, 0.55, 0, ym - 0.14, zm, slopeRx, 0, this.bollardGlowMat);
      }
    }

    // Elevated arch collider (bottom at 5.8 - 0.95 = 4.85m >= 4.5m -> preserves camera & unit test invariants!)
    this.registry.registerCollider({
      id: `gate_${spec.id}_arch_lintel`,
      zone,
      center: { x: cx, y: 5.8, z: cz },
      halfExtents: { x: 1.45, y: 0.95, z: archHalfSpan },
      yawRad,
      layer: CollisionLayer.BUILDING,
    });

    // 2. Authentic Low Cream-White Limestone Monument Wall + 3D Crimson "上海科技大学 / ShanghaiTech University" (Photos [21][24][25]!)
    const signMat = this.createBacklitSignMaterial(
      '上海科技大学',
      'ShanghaiTech University',
      true
    );
    const eastSignGeos: THREE.BufferGeometry[] = [];
    const addEastPlaquePlane = (w: number, h: number, lx: number, ly: number, lz: number, ry: number) => {
      const g = toCleanNonIndexed(new THREE.PlaneGeometry(w, h));
      g.rotateY(ry);
      g.translate(lx, ly, lz);
      eastSignGeos.push(g);
    };

    // Prominent low horizontal honed-limestone monument stele on the South Entrance Lawn Plaza (lz = +9.8m, Photo [24]!)
    const steleZ = 9.8;
    const steleLen = 7.4;
    this.addStaticPart(1.15, 0.24, steleLen + 0.6, -1.2, 0.12, steleZ, cx, cz, yawRad, this.graniteMat);
    this.addStaticPart(0.82, 1.36, steleLen, -1.2, 0.90, steleZ, cx, cz, yawRad, this.stoneMat);
    this.addStaticPart(0.94, 0.09, steleLen + 0.24, -1.2, 1.62, steleZ, cx, cz, yawRad, this.darkMetalMat);
    addEastPlaquePlane(steleLen - 0.2, 1.28, -1.62, 0.90, steleZ, -Math.PI * 0.5);
    addEastPlaquePlane(steleLen - 0.2, 1.28, -0.78, 0.90, steleZ, Math.PI * 0.5);

    const sWingPos = this.localToWorld(cx, cz, yawRad, -1.2, steleZ);
    this.registry.registerCollider({
      id: `gate_${spec.id}_wing_s`,
      zone,
      center: { x: sWingPos.x, y: 1.1, z: sWingPos.z },
      halfExtents: { x: 0.55, y: 1.1, z: steleLen * 0.5 },
      yawRad,
      layer: CollisionLayer.BUILDING,
    });

    // Matching North low limestone wall behind guard pavilion (lz = -13.4)
    this.addStaticPart(0.85, 1.45, 4.6, 0, 0.725, -13.4, cx, cz, yawRad, this.stoneMat);
    this.addStaticPart(0.96, 0.10, 4.8, 0, 1.48, -13.4, cx, cz, yawRad, this.darkMetalMat);
    const nWingPos = this.localToWorld(cx, cz, yawRad, 0, -13.4);
    this.registry.registerCollider({
      id: `gate_${spec.id}_wing_n`,
      zone,
      center: { x: nWingPos.x, y: 0.8, z: nWingPos.z },
      halfExtents: { x: 0.5, y: 0.8, z: 2.3 },
      yawRad,
      layer: CollisionLayer.BUILDING,
    });

    const mergedEastSigns = mergeGeometries(eastSignGeos, false);
    for (const g of eastSignGeos) g.dispose();
    if (mergedEastSigns) {
      gateGroup.add(new THREE.Mesh(mergedEastSigns, signMat));
    }

    // 3. Modern Glass & Dark-Steel Security Pavilion (Photo [24], north side lz = -10.3)
    this.buildSecurityPavilion(spec, yawRad, zone, 0, -10.3, 3.6, 2.8);

    // 4. Granite curbs separating vehicle & pedestrian lanes + Pedestrian Turnstiles
    for (const side of [-1, 1]) {
      this.addStaticPart(4.6, 0.16, 0.36, 0, 0.08, side * 4.65, cx, cz, yawRad, this.graniteMat);
      this.buildPedestrianTurnstile(spec, yawRad, 0, side * 5.65);
    }

    // 5. Illuminated Approach Bollards & Sculpted Stone Planters framing the East Gate plaza
    for (const bx of [-2.8, 2.8]) {
      for (const bz of [-4.65, 4.65]) {
        this.buildIlluminatedBollard(spec, yawRad, bx, bz);
      }
      for (const pz of [-6.95, 6.95]) {
        this.addStaticPart(1.85, 0.44, 0.95, bx, 0.22, pz, cx, cz, yawRad, this.graniteMat);
        for (const sx of [-0.5, 0, 0.5]) {
          this.addStaticEllipsoid(0.38, 0.26, 0.34, bx + sx, 0.54, pz, cx, cz, yawRad, this.shrubMat);
        }
      }
    }

    // 6. Dual-Lane Automated Boom Barriers (north lane & south lane meeting cleanly at lz = 0)
    const northArm = this.createBoomBarrierAssembly(gateGroup, spec, yawRad, 0.32, -4.55, 4.4, false);
    const southArm = this.createBoomBarrierAssembly(gateGroup, spec, yawRad, -0.32, 4.55, 4.4, true);

    return {
      pivots: [northArm.pivot, southArm.pivot],
      ledMats: [northArm.ledMat, southArm.ledMat],
      colliderHalfZ: 4.4,
    };
  }

  private buildStandardCampusGate(
    spec: GateBarrierSpec,
    gateGroup: THREE.Group,
    yawRad: number,
    zone: ReturnType<typeof inferCampusZone>
  ): { pivots: THREE.Group[]; ledMats: THREE.MeshStandardMaterial[]; colliderHalfZ: number } {
    const cx = spec.center.x;
    const cz = spec.center.z;
    const armHalf = spec.armLength * 0.5;
    const pedestalZ = -(armHalf + 0.35);

    // 1. Detailed Security Pavilion beside the pedestal
    const boothLocalZ = pedestalZ - 2.15;
    this.buildSecurityPavilion(spec, yawRad, zone, 0, boothLocalZ, 2.8, 2.3);

    // 2. Flanking Architectural Stone & Terracotta Gate Name Pillars
    const signMat = this.createBacklitSignMaterial(spec.nameZh, 'SHANGHAITECH CAMPUS', false);
    for (const side of [-1, 1]) {
      const pillarZ = side * (armHalf + 0.95);
      const px = side < 0 ? -1.95 : 0;
      const pz = side < 0 ? pedestalZ - 3.9 : pillarZ;
      this.addStaticPart(1.15, 0.45, 1.15, px, 0.225, pz, cx, cz, yawRad, this.stoneMat);
      this.addStaticPart(0.92, 2.35, 0.92, px, 1.62, pz, cx, cz, yawRad, this.brickMat);
      this.addStaticPart(1.18, 0.22, 1.18, px, 2.9, pz, cx, cz, yawRad, this.darkMetalMat);
      this.addStaticPart(0.88, 0.08, 0.88, px, 2.75, pz, cx, cz, yawRad, this.bollardGlowMat);

      const pWorld = this.localToWorld(cx, cz, yawRad, px, pz);
      this.registry.registerCollider({
        id: `gate_${spec.id}_pillar_${side < 0 ? 'a' : 'b'}`,
        zone,
        center: { x: pWorld.x, y: 1.5, z: pWorld.z },
        halfExtents: { x: 0.58, y: 1.5, z: 0.58 },
        yawRad,
        layer: CollisionLayer.BUILDING,
      });

      // Name plaque mounted on outward & inward faces of main south-side pillar
      if (side > 0) {
        const g1 = toCleanNonIndexed(new THREE.PlaneGeometry(0.86, 0.34));
        g1.rotateY(-Math.PI * 0.5);
        g1.translate(px - 0.47, 1.95, pz);
        const g2 = toCleanNonIndexed(new THREE.PlaneGeometry(0.86, 0.34));
        g2.rotateY(Math.PI * 0.5);
        g2.translate(px + 0.47, 1.95, pz);
        const merged = mergeGeometries([g1, g2], false);
        g1.dispose();
        g2.dispose();
        if (merged) {
          gateGroup.add(new THREE.Mesh(merged, signMat));
        }
      }
    }

    // 3. Optional Pedestrian Turnstiles + Granite Curb & Illuminated Bollards
    if (spec.hasTurnstile) {
      this.buildPedestrianTurnstile(spec, yawRad, 0, pedestalZ - 3.9);
    }
    this.addStaticPart(3.2, 0.14, 0.28, 0, 0.07, pedestalZ, cx, cz, yawRad, this.graniteMat);
    this.buildIlluminatedBollard(spec, yawRad, -1.8, pedestalZ);
    this.buildIlluminatedBollard(spec, yawRad, 1.8, pedestalZ);

    // 4. Automated Boom Barrier
    const arm = this.createBoomBarrierAssembly(gateGroup, spec, yawRad, 0, pedestalZ, spec.armLength, false);

    return {
      pivots: [arm.pivot],
      ledMats: [arm.ledMat],
      colliderHalfZ: armHalf,
    };
  }

  private buildGate(spec: GateBarrierSpec): void {
    const yawRad = degToRad(spec.rotationYDeg);
    const zone = inferCampusZone(spec.center.x, spec.center.z);

    const gateGroup = new THREE.Group();
    gateGroup.name = `CampusGate_${spec.id}`;
    gateGroup.position.set(spec.center.x, 0, spec.center.z);
    gateGroup.rotation.y = yawRad;

    const built =
      spec.id === 'GATE_EAST'
        ? this.buildZhongkeEastGate(spec, gateGroup, yawRad, zone)
        : this.buildStandardCampusGate(spec, gateGroup, yawRad, zone);

    this.group.add(gateGroup);

    // Dynamic GATE_BARRIER OBBCollider across vehicle lane (center z = 0 in gate local frame)
    const colliderId = `gate_${spec.id}_barrier`;
    this.registry.registerCollider({
      id: colliderId,
      zone,
      center: { x: spec.center.x, y: 0.75, z: spec.center.z },
      halfExtents: { x: 0.28, y: 0.75, z: built.colliderHalfZ },
      yawRad,
      layer: CollisionLayer.GATE_BARRIER,
      enabled: true,
    });

    const instance: GateInstance = {
      spec,
      group: gateGroup,
      pivots: built.pivots,
      ledMats: built.ledMats,
      colliderId,
      state: 'CLOSED',
      angleDeg: 0,
      animElapsed: 0,
      animDuration: 0.85,
      startAngle: 0,
      targetAngle: 0,
      manualOverride: false,
      playerInsideAuto: false,
      npcInsideAuto: false,
    };
    this.gates.push(instance);

    // Register [E] Manual Toggle Interactable (radius = 4.5m)
    this.registry.registerInteractable({
      id: `gate_${spec.id}_interact`,
      zone,
      position: { x: spec.center.x, y: 0, z: spec.center.z },
      radius: 4.5,
      iconType: 'gate',
      promptLabel: '刷卡抬杆',
      facilityId: 'gate_east',
      onInteract: () => {
        this.toggleManual(instance);
      },
    });
  }

  private toggleManual(gate: GateInstance): void {
    gate.manualOverride = true;
    if (gate.state === 'OPEN' || gate.state === 'OPENING') {
      this.startTransition(gate, 'CLOSING', 0, 1.05);
    } else {
      this.startTransition(gate, 'OPENING', 82, 0.85);
    }
  }

  private startTransition(
    gate: GateInstance,
    nextState: GateBarrierState,
    targetAngle: number,
    duration: number
  ): void {
    const prevState = gate.state;
    gate.state = nextState;
    gate.startAngle = gate.angleDeg;
    gate.targetAngle = targetAngle;
    gate.animElapsed = 0;
    gate.animDuration = duration;

    if (prevState !== nextState) {
      this.registry.eventBus.emit('gate:state_change', {
        gateId: gate.spec.id,
        state: nextState,
      });
    }
  }

  update(dt: number, playerPos: Vec3, npcPositions: readonly Vec3[] = []): void {
    // Softly backlight the campus gate plaques at dusk & night (HDR > 1.6 triggers UnrealBloomPass)
    const nightFactor = this.uniforms.uNightFactor.value;
    const plaqueIntensity = 0.22 + 1.50 * Math.max(0, Math.min(1, nightFactor));
    for (let i = 0; i < this.backlitSignMats.length; i++) {
      this.backlitSignMats[i].emissiveIntensity = plaqueIntensity;
    }

    for (const gate of this.gates) {
      const playerDist = Math.hypot(
        playerPos.x - gate.spec.center.x,
        playerPos.z - gate.spec.center.z
      );

      let nearestNpcDist = Infinity;
      for (let i = 0; i < npcPositions.length; i++) {
        const d = Math.hypot(
          npcPositions[i].x - gate.spec.center.x,
          npcPositions[i].z - gate.spec.center.z
        );
        if (d < nearestNpcDist) nearestNpcDist = d;
      }

      // Reset manualOverride once player moves beyond 10.0m
      if (playerDist > 10.0 && gate.manualOverride) {
        gate.manualOverride = false;
      }

      // Edge-triggered approach auto-lift (snappy lead-in so sprinting players never snag)
      const playerNear = playerDist <= gate.spec.triggerRadius + 1.2;
      const npcNear = nearestNpcDist <= 7.2;

      if (playerNear && !gate.playerInsideAuto) {
        gate.playerInsideAuto = true;
        if (!gate.manualOverride && (gate.state === 'CLOSED' || gate.state === 'CLOSING')) {
          this.startTransition(gate, 'OPENING', 82, 0.52);
        }
      } else if (!playerNear && gate.playerInsideAuto) {
        gate.playerInsideAuto = false;
        if (!gate.manualOverride && !gate.npcInsideAuto && (gate.state === 'OPEN' || gate.state === 'OPENING')) {
          this.startTransition(gate, 'CLOSING', 0, 0.95);
        }
      }

      if (npcNear && !gate.npcInsideAuto) {
        gate.npcInsideAuto = true;
        if (!gate.manualOverride && (gate.state === 'CLOSED' || gate.state === 'CLOSING')) {
          this.startTransition(gate, 'OPENING', 82, 0.52);
        }
      } else if (nearestNpcDist > 8.8 && gate.npcInsideAuto) {
        gate.npcInsideAuto = false;
        if (!gate.manualOverride && !gate.playerInsideAuto && (gate.state === 'OPEN' || gate.state === 'OPENING')) {
          this.startTransition(gate, 'CLOSING', 0, 0.95);
        }
      }

      // Animate boom arm(s) with ease-out-back kinematics
      if (gate.state === 'OPENING' || gate.state === 'CLOSING') {
        gate.animElapsed += dt;
        const progress = Math.min(1, gate.animElapsed / gate.animDuration);
        const eased = easeOutBack(progress);
        gate.angleDeg = gate.startAngle + (gate.targetAngle - gate.startAngle) * eased;

        if (progress >= 1) {
          gate.angleDeg = gate.targetAngle;
          const settled: GateBarrierState = gate.targetAngle > 45 ? 'OPEN' : 'CLOSED';
          gate.state = settled;
          this.registry.eventBus.emit('gate:state_change', {
            gateId: gate.spec.id,
            state: settled,
          });
        }
      }

      // Apply rotation around X (lifts arm upward from horizontal +Z toward +Y)
      const rotX = -degToRad(gate.angleDeg);
      for (let i = 0; i < gate.pivots.length; i++) {
        gate.pivots[i].rotation.x = rotX;
      }

      // Update LED color & dynamic collider
      const isPassable = gate.angleDeg >= 30;
      this.registry.setColliderEnabled(gate.colliderId, !isPassable);

      const green = gate.state === 'OPEN' || gate.state === 'OPENING';
      const targetHex = green ? '#34C759' : '#FF3B30';
      for (let i = 0; i < gate.ledMats.length; i++) {
        gate.ledMats[i].color.set(targetHex);
        gate.ledMats[i].emissive.set(targetHex);
      }
    }
  }

  getGateStates(): GateDebugSnapshot[] {
    return this.gates.map((g) => ({
      id: g.spec.id,
      state: g.state,
      angleDeg: Number(g.angleDeg.toFixed(1)),
    }));
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    for (const mat of this.sharedMaterials) {
      mat.dispose();
    }
    for (const tex of this.sharedTextures) {
      tex.dispose();
    }
  }
}
