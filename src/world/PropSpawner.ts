import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  attachOutlineMesh,
  computeSmoothNormals,
  createCelMaterial,
  type GlobalArtUniforms,
} from '../engine';
import {
  CollisionLayer,
  type StrikePropArchetype,
  type StrikeablePropSpec,
} from '../types/campus';

interface DebrisChunk {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  life: number;
}

interface PropRuntime {
  spec: StrikeablePropSpec;
  root: THREE.Group;
  visualPivot: THREE.Group;
  colliderId: string;
  meshes: THREE.Mesh[];
  originalMats: THREE.Material[];
  flashRemaining: number;
  wobbleAmp: number;
  wobblePhase: number;
  broken: boolean;
  respawnRemaining: number;
  hitCount: number;
  debris: DebrisChunk[];
}

function createNoticePosterTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([245, 240, 230, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Clean dark-ink header + warm ivory poster body
    ctx.fillStyle = '#F5F0E6';
    ctx.fillRect(0, 0, 256, 384);

    // Header band (ShanghaiTech Crimson)
    ctx.fillStyle = '#9E2F2C';
    ctx.fillRect(0, 0, 256, 78);
    ctx.fillStyle = '#D4AF6A';
    ctx.fillRect(0, 74, 256, 5);

    ctx.fillStyle = '#F7F3EA';
    ctx.font = 'bold 28px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('上科大 · 校园公告', 128, 38);

    // Stylized sakura & campus tower poster graphic
    ctx.fillStyle = '#24354A';
    ctx.fillRect(20, 96, 216, 140);

    // Stylized tower silhouette & sakura canopy
    ctx.fillStyle = '#D4AF6A';
    ctx.fillRect(116, 120, 24, 108);
    ctx.fillStyle = '#F28FB0';
    ctx.beginPath();
    ctx.arc(72, 180, 32, 0, Math.PI * 2);
    ctx.arc(184, 188, 26, 0, Math.PI * 2);
    ctx.fill();

    // Crisp poster typography bars
    ctx.fillStyle = '#1E232B';
    ctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('科苑大道樱花季', 128, 268);

    ctx.fillStyle = '#5B6270';
    ctx.font = '600 17px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('12:00 / 18:00 校园钟声', 128, 304);
    ctx.fillText('LIBRARY 07:30 - 23:00', 128, 332);

    ctx.strokeStyle = '#9E2F2C';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 240, 368);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class PropSpawner {
  private readonly group = new THREE.Group();
  private readonly propsById = new Map<string, PropRuntime>();
  private readonly propsList: PropRuntime[] = [];
  private readonly spawnedIds = new Set<string>();

  private readonly propSolidMat: THREE.MeshStandardMaterial;
  private readonly woodMat: THREE.MeshStandardMaterial;
  private readonly crateTrimMat: THREE.MeshStandardMaterial;
  private readonly ironStrapMat: THREE.MeshStandardMaterial;
  private readonly leafMat: THREE.MeshStandardMaterial;
  private readonly petalLightMat: THREE.MeshStandardMaterial;
  private readonly dummyMat: THREE.MeshStandardMaterial;
  private readonly dummyBandMat: THREE.MeshStandardMaterial;
  private readonly bellMat: THREE.MeshStandardMaterial;
  private readonly lanternGlowMat: THREE.MeshStandardMaterial;
  private readonly tasselMat: THREE.MeshStandardMaterial;
  private readonly bollardMat: THREE.MeshStandardMaterial;
  private readonly stoneBaseMat: THREE.MeshStandardMaterial;
  private readonly noticeMat: THREE.MeshStandardMaterial;
  private readonly noticePosterMat: THREE.MeshStandardMaterial;
  private readonly flashMat: THREE.MeshBasicMaterial;
  private readonly sharedMats: THREE.Material[] = [];
  private readonly sharedTextures: THREE.Texture[] = [];

  constructor(
    private readonly registry: CampusRegistry,
    private readonly uniforms: GlobalArtUniforms
  ) {
    this.group.name = 'CampusPropsGroup';

    this.propSolidMat = createCelMaterial({
      color: '#FFFFFF',
      shadowTint: '#5E629C',
      specMask: 0.24,
      uniforms,
    });
    this.propSolidMat.vertexColors = true;

    this.woodMat = createCelMaterial({
      color: '#C28A52',
      shadowTint: '#6B4736',
      specMask: 0.12,
      gridScale: 1.5,
      gridColor: '#8C5E34',
      pbrKind: 'bark',
      normalScale: 0.45,
      uniforms,
    });
    this.crateTrimMat = createCelMaterial({
      color: '#7A5130',
      shadowTint: '#4A2F23',
      specMask: 0.1,
      pbrKind: 'bark',
      normalScale: 0.55,
      uniforms,
    });
    this.ironStrapMat = createCelMaterial({
      color: '#2D3440',
      shadowTint: '#161B26',
      specMask: 0.72,
      pbrKind: 'bronze',
      uniforms,
    });
    this.leafMat = createCelMaterial({
      color: '#EC86A8',
      shadowTint: '#A34A74',
      specMask: 0.08,
      translucency: 0.42,
      uniforms,
    });
    this.petalLightMat = createCelMaterial({
      color: '#FFD4E4',
      shadowTint: '#C4688E',
      specMask: 0.08,
      translucency: 0.48,
      uniforms,
    });
    this.dummyMat = createCelMaterial({
      color: '#D8B47E',
      shadowTint: '#7A5B47',
      specMask: 0.15,
      uniforms,
    });
    this.dummyBandMat = createCelMaterial({
      color: '#9E2F2C',
      shadowTint: '#4D1E38',
      specMask: 0.12,
      pbrKind: 'brick',
      uniforms,
    });
    this.bellMat = createCelMaterial({
      color: '#E6B84C',
      shadowTint: '#8C5E23',
      specMask: 0.8,
      emissiveColor: '#FFD670',
      emissiveIntensity: 1.45,
      nightEmissive: true,
      pbrKind: 'bronze',
      uniforms,
    });
    this.lanternGlowMat = createCelMaterial({
      color: '#FFE9AF',
      shadowTint: '#C4944E',
      specMask: 0.35,
      emissiveColor: '#FFCA66',
      emissiveIntensity: 1.85,
      nightEmissive: true,
      uniforms,
    });
    this.tasselMat = createCelMaterial({
      color: '#B8292F',
      shadowTint: '#591623',
      specMask: 0.15,
      uniforms,
    });
    this.bollardMat = createCelMaterial({
      color: '#C74632',
      shadowTint: '#6B2424',
      specMask: 0.35,
      pbrKind: 'bronze',
      uniforms,
    });
    this.stoneBaseMat = createCelMaterial({
      color: '#D9D1C3',
      shadowTint: '#7A7E96',
      specMask: 0.14,
      pbrKind: 'plazaGranite',
      uniforms,
    });
    this.noticeMat = createCelMaterial({
      color: '#2E3540',
      shadowTint: '#171B26',
      specMask: 0.58,
      pbrKind: 'bronze',
      uniforms,
    });

    const posterTex = createNoticePosterTexture();
    this.sharedTextures.push(posterTex);
    this.noticePosterMat = createCelMaterial({
      color: '#FFFFFF',
      shadowTint: '#7A8099',
      specMask: 0.25,
      emissiveColor: '#3B2F1D',
      emissiveIntensity: 1.25,
      nightEmissive: true,
      map: posterTex,
      uniforms,
    });

    this.flashMat = new THREE.MeshBasicMaterial({ color: '#FFF8E0' });

    this.sharedMats.push(
      this.propSolidMat,
      this.woodMat,
      this.crateTrimMat,
      this.ironStrapMat,
      this.leafMat,
      this.petalLightMat,
      this.dummyMat,
      this.dummyBandMat,
      this.bellMat,
      this.lanternGlowMat,
      this.tasselMat,
      this.bollardMat,
      this.stoneBaseMat,
      this.noticeMat,
      this.noticePosterMat,
      this.flashMat
    );
  }

  build(specs: readonly StrikeablePropSpec[]): THREE.Group {
    for (const spec of specs) {
      this.addProp(spec);
    }
    return this.group;
  }

  addProp(spec: StrikeablePropSpec): void {
    if (this.spawnedIds.has(spec.id)) return;
    this.spawnedIds.add(spec.id);

    const root = new THREE.Group();
    root.name = `Prop_${spec.id}`;
    root.position.set(spec.position.x, spec.position.y, spec.position.z);
    root.rotation.y = spec.yawRad;

    const visualPivot = new THREE.Group();
    root.add(visualPivot);

    const meshes: THREE.Mesh[] = [];
    const originalMats: THREE.Material[] = [];

    this.buildArchetypeMesh(spec.archetype, spec.radius, spec.height, visualPivot, meshes, originalMats);
    this.group.add(root);

    const colliderId = spec.id;
    this.registry.registerCollider({
      id: colliderId,
      zone: spec.zone,
      center: {
        x: spec.position.x,
        y: spec.position.y + spec.height * 0.5,
        z: spec.position.z,
      },
      halfExtents: {
        x: spec.radius,
        y: spec.height * 0.5,
        z: spec.radius,
      },
      yawRad: spec.yawRad,
      layer: CollisionLayer.STRIKEABLE_PROP,
      enabled: true,
    });

    const runtime: PropRuntime = {
      spec,
      root,
      visualPivot,
      colliderId,
      meshes,
      originalMats,
      flashRemaining: 0,
      wobbleAmp: 0,
      wobblePhase: 0,
      broken: false,
      respawnRemaining: 0,
      hitCount: 0,
      debris: [],
    };
    this.propsById.set(spec.id, runtime);
    this.propsList.push(runtime);

    // Register [E] interactables for notice pillars & lantern bells
    if (spec.archetype === 'notice_pillar') {
      this.registry.registerInteractable({
        id: `interact_${spec.id}`,
        zone: spec.zone,
        position: { ...spec.position },
        radius: 2.8,
        iconType: 'notice',
        promptLabel: '校园公告栏',
        onInteract: () => {
          this.registry.eventBus.emit('inspect:open', {
            title: '校园公告 · Campus Notice',
            iconId: 'building',
            lines: [
              '樱花季摄影征集进行中 · 每日 12:00 / 18:00 欢迎聆听 VOT 校园广播。',
            ],
          });
        },
      });
    } else if (spec.archetype === 'lantern_bell') {
      this.registry.registerInteractable({
        id: `interact_${spec.id}`,
        zone: spec.zone,
        position: { ...spec.position },
        radius: 2.8,
        iconType: 'plaque',
        promptLabel: '景观风铃柱',
        onInteract: () => {
          this.triggerHit(spec.id);
          this.registry.eventBus.emit('inspect:open', {
            title: '连廊风铃灯柱',
            iconId: 'tree',
            lines: [
              '轻敲发出五声音阶清音，夜间自动亮起暖黄氛围灯。',
            ],
          });
        },
      });
    }
  }

  private buildArchetypeMesh(
    archetype: StrikePropArchetype,
    radius: number,
    height: number,
    parent: THREE.Group,
    meshes: THREE.Mesh[],
    originalMats: THREE.Material[]
  ): void {
    const solidGeos: THREE.BufferGeometry[] = [];
    let solidOutline = false;
    const extraBatches = new Map<
      THREE.Material,
      { geos: THREE.BufferGeometry[]; withOutline: boolean }
    >();

    const addPart = (
      rawGeo: THREE.BufferGeometry,
      mat: THREE.Material,
      y: number,
      x = 0,
      z = 0,
      withOutline = false,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      if (!geo.getAttribute('uv')) {
        const c = geo.getAttribute('position').count;
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c * 2), 2));
      }
      for (const name of Object.keys(geo.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') {
          geo.deleteAttribute(name);
        }
      }
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ));
      geo.applyMatrix4(
        new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), quat, new THREE.Vector3(1, 1, 1))
      );

      // Merge all non-emissive, non-textured solid parts into 1 vertex-colored cel mesh per prop (1-2 draw calls total!)
      if (mat !== this.lanternGlowMat && mat !== this.noticePosterMat && mat instanceof THREE.MeshStandardMaterial) {
        const count = geo.getAttribute('position').count;
        const colors = new Float32Array(count * 3);
        const col = mat.color;
        for (let i = 0; i < count; i++) {
          colors[i * 3] = col.r;
          colors[i * 3 + 1] = col.g;
          colors[i * 3 + 2] = col.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        solidGeos.push(geo);
        if (withOutline) solidOutline = true;
        return;
      }

      let entry = extraBatches.get(mat);
      if (!entry) {
        entry = { geos: [], withOutline };
        extraBatches.set(mat, entry);
      } else if (withOutline) {
        entry.withOutline = true;
      }
      entry.geos.push(geo);
    };

    const emitBatchedMesh = (
      geos: THREE.BufferGeometry[],
      mat: THREE.Material,
      withOutline: boolean
    ) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) return;
      const mesh = new THREE.Mesh(
        withOutline ? computeSmoothNormals(merged) : merged,
        mat
      );
      mesh.castShadow = mat !== this.lanternGlowMat && mat !== this.noticePosterMat;
      mesh.receiveShadow = true;
      if (withOutline) {
        const outline = attachOutlineMesh(mesh, {
          color: '#2B2226',
          width: 2.4,
          uniforms: this.uniforms,
        });
        if (outline.material instanceof THREE.Material) {
          this.sharedMats.push(outline.material);
        }
      }
      parent.add(mesh);
      meshes.push(mesh);
      originalMats.push(mat);
    };

    const flushParts = () => {
      emitBatchedMesh(solidGeos, this.propSolidMat, solidOutline);
      for (const [mat, entry] of extraBatches.entries()) {
        emitBatchedMesh(entry.geos, mat, entry.withOutline);
      }
    };

    switch (archetype) {
      case 'crate': {
        const s = Math.min(height, radius * 1.55);
        addPart(new THREE.BoxGeometry(s, s, s), this.woodMat, s * 0.5, 0, 0, true);
        // Bottom & top reinforced timber bands
        addPart(new THREE.BoxGeometry(s + 0.08, 0.12, s + 0.08), this.crateTrimMat, 0.07);
        addPart(new THREE.BoxGeometry(s + 0.08, 0.12, s + 0.08), this.crateTrimMat, s - 0.07);
        // Vertical corner posts & diagonal strapping
        const cOff = s * 0.48;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addPart(new THREE.BoxGeometry(0.11, s + 0.02, 0.11), this.crateTrimMat, s * 0.5, sx * cOff, sz * cOff);
          }
        }
        // Dark iron corner braces & diagonal plank strap
        addPart(new THREE.BoxGeometry(s * 0.92, 0.08, s + 0.05), this.ironStrapMat, s * 0.5, 0, 0, false, 0, 0, Math.PI * 0.25);
        addPart(new THREE.BoxGeometry(s + 0.05, 0.08, s * 0.92), this.ironStrapMat, s * 0.5, 0, 0, false, Math.PI * 0.25, 0, 0);
        break;
      }
      case 'branch_pile': {
        // Fallen sakura blossom bough pile: curved TubeGeometry branches + sculpted blossom tufts
        const branchCurveA = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-radius * 0.65, 0.06, -0.14),
          new THREE.Vector3(-0.1, 0.16, 0.06),
          new THREE.Vector3(radius * 0.62, 0.24, 0.12),
        ]);
        const branchCurveB = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.22, 0.08, radius * 0.52),
          new THREE.Vector3(0.05, 0.20, 0.02),
          new THREE.Vector3(0.32, 0.34, -radius * 0.48),
        ]);
        addPart(new THREE.TubeGeometry(branchCurveA, 8, 0.065, 6, false), this.crateTrimMat, 0.0, 0, 0, true);
        addPart(new THREE.TubeGeometry(branchCurveB, 8, 0.05, 6, false), this.crateTrimMat, 0.0, 0, 0, false);

        // Layered smooth blossom tufts along the fallen branches
        const puffOffsets: Array<[number, number, number, number, THREE.MeshStandardMaterial]> = [
          [-0.22, height * 0.46, 0.06, 0.34, this.leafMat],
          [0.14, height * 0.62, -0.06, 0.30, this.petalLightMat],
          [0.24, height * 0.40, 0.18, 0.26, this.leafMat],
          [-0.04, height * 0.72, 0.12, 0.24, this.petalLightMat],
          [0.02, height * 0.36, -0.20, 0.25, this.leafMat],
        ];
        for (const [px, py, pz, pr, pmat] of puffOffsets) {
          addPart(new THREE.SphereGeometry(radius * pr, 9, 7), pmat, py, px, pz, true);
        }
        break;
      }
      case 'training_dummy': {
        addPart(new THREE.CylinderGeometry(0.24, 0.32, 0.14, 10), this.stoneBaseMat, 0.07);
        addPart(new THREE.CylinderGeometry(0.11, 0.15, height * 0.84, 8), this.dummyMat, height * 0.44, 0, 0, true);
        // Crimson target chest band + shoulders + crossbar arms + head
        addPart(new THREE.CylinderGeometry(0.145, 0.145, 0.22, 10), this.dummyBandMat, height * 0.56);
        addPart(new THREE.BoxGeometry(0.84, 0.14, 0.14), this.woodMat, height * 0.66);
        addPart(new THREE.BoxGeometry(0.2, 0.2, 0.2), this.ironStrapMat, height * 0.66, 0, 0);
        addPart(new THREE.SphereGeometry(0.18, 10, 8), this.dummyMat, height * 0.88, 0, 0, true);
        break;
      }
      case 'lantern_bell': {
        // Granite plinth + dark bronze column + bracket + glowing lantern core + brass bell + crimson tassel
        addPart(new THREE.CylinderGeometry(0.16, 0.2, 0.18, 8), this.stoneBaseMat, 0.09);
        addPart(new THREE.CylinderGeometry(0.065, 0.095, height - 0.14, 8), this.noticeMat, height * 0.5 + 0.04);
        addPart(new THREE.BoxGeometry(0.48, 0.09, 0.12), this.noticeMat, height - 0.12, 0.2, 0);
        addPart(new THREE.BoxGeometry(0.12, 0.12, 0.14), this.bellMat, height - 0.12, 0.42, 0);
        // Sculpted brass bell + glowing warm amber lantern chamber + crimson hanging tassel
        addPart(new THREE.ConeGeometry(0.19, 0.34, 10), this.bellMat, height - 0.38, 0.36, 0, true);
        addPart(new THREE.CylinderGeometry(0.11, 0.11, 0.16, 8), this.lanternGlowMat, height - 0.58, 0.36, 0);
        addPart(new THREE.ConeGeometry(0.045, 0.2, 6), this.tasselMat, height - 0.78, 0.36, 0);
        break;
      }
      case 'bollard': {
        addPart(new THREE.CylinderGeometry(0.16, 0.18, 0.12, 10), this.stoneBaseMat, 0.06);
        addPart(new THREE.CylinderGeometry(0.11, 0.135, height - 0.16, 10), this.bollardMat, height * 0.5 + 0.04, 0, 0, true);
        addPart(new THREE.CylinderGeometry(0.118, 0.118, 0.12, 10), this.lanternGlowMat, height - 0.16);
        addPart(new THREE.CylinderGeometry(0.125, 0.125, 0.07, 10), this.ironStrapMat, height - 0.04);
        break;
      }
      case 'notice_pillar': {
        // Granite base + twin dark-bronze side posts + CanvasTexture poster board + pitched roof cap
        addPart(new THREE.BoxGeometry(0.98, 0.22, 0.46), this.stoneBaseMat, 0.11);
        addPart(new THREE.BoxGeometry(0.1, height * 0.84, 0.16), this.noticeMat, height * 0.48, -0.4, 0);
        addPart(new THREE.BoxGeometry(0.1, height * 0.84, 0.16), this.noticeMat, height * 0.48, 0.4, 0);
        addPart(new THREE.BoxGeometry(0.76, height * 0.62, 0.14), this.noticeMat, height * 0.58, 0, 0, true);
        // Front & back CanvasTexture poster faces
        addPart(new THREE.PlaneGeometry(0.68, height * 0.54), this.noticePosterMat, height * 0.58, 0, 0.078);
        addPart(new THREE.PlaneGeometry(0.68, height * 0.54), this.noticePosterMat, height * 0.58, 0, -0.078, false, 0, Math.PI, 0);
        // Pitched dark-bronze rain canopy + warm amber header strip
        addPart(new THREE.BoxGeometry(1.06, 0.1, 0.48), this.noticeMat, height * 0.94, 0, 0);
        addPart(new THREE.BoxGeometry(0.84, 0.05, 0.24), this.lanternGlowMat, height * 0.89, 0, 0);
        break;
      }
    }
    flushParts();
  }

  triggerHit(propId: string): boolean {
    const prop = this.propsById.get(propId) ?? this.propsById.get(propId.replace(/^prop_/, ''));
    if (!prop || prop.broken) return false;

    prop.hitCount += 1;
    prop.flashRemaining = 0.12;
    for (const m of prop.meshes) {
      m.material = this.flashMat;
    }

    const arch = prop.spec.archetype;
    if (arch === 'crate' || arch === 'branch_pile') {
      // Shatter into debris chunks & schedule respawn
      prop.broken = true;
      prop.respawnRemaining = prop.spec.respawnSeconds ?? (arch === 'crate' ? 10.0 : 12.0);
      prop.visualPivot.visible = false;
      this.registry.setColliderEnabled(prop.colliderId, false);
      this.spawnDebris(prop, arch === 'crate' ? this.woodMat : this.leafMat);
    } else {
      // Elastic spring wobble
      prop.wobbleAmp = arch === 'training_dummy' ? 0.48 : 0.32;
      prop.wobblePhase = 0;
    }
    return true;
  }

  getPropHitState(propId: string): { hitCount: number; broken: boolean; cooldownRemaining: number } | undefined {
    const prop = this.propsById.get(propId);
    if (!prop) return undefined;
    return {
      hitCount: prop.hitCount,
      broken: prop.broken,
      cooldownRemaining: Math.max(0, Number(prop.respawnRemaining.toFixed(2))),
    };
  }

  private spawnDebris(prop: PropRuntime, mat: THREE.Material): void {
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.BoxGeometry(0.22, 0.18, 0.22);
      const mesh = new THREE.Mesh(geo, mat);
      const angle = (i / 6) * Math.PI * 2;
      mesh.position.set(Math.cos(angle) * 0.2, 0.5, Math.sin(angle) * 0.2);
      prop.root.add(mesh);
      prop.debris.push({
        mesh,
        vx: Math.cos(angle) * (1.8 + (i % 3) * 0.6),
        vy: 2.8 + (i % 2) * 1.1,
        vz: Math.sin(angle) * (1.8 + (i % 3) * 0.6),
        rx: (i + 1) * 3.1,
        ry: (i + 2) * 2.4,
        life: 0.9,
      });
    }
  }

  update(dt: number): void {
    for (const prop of this.propsList) {
      // Hit-flash recovery
      if (prop.flashRemaining > 0) {
        prop.flashRemaining -= dt;
        if (prop.flashRemaining <= 0) {
          prop.meshes.forEach((m, idx) => {
            m.material = prop.originalMats[idx];
          });
        }
      }

      // Elastic wobble decay
      if (prop.wobbleAmp > 0.005) {
        prop.wobblePhase += dt * 16.0;
        prop.wobbleAmp *= Math.exp(-dt * 4.5);
        prop.visualPivot.rotation.z = Math.sin(prop.wobblePhase) * prop.wobbleAmp;
      } else if (prop.visualPivot.rotation.z !== 0) {
        prop.visualPivot.rotation.z = 0;
      }

      // Debris simulation
      for (let i = prop.debris.length - 1; i >= 0; i--) {
        const d = prop.debris[i];
        d.life -= dt;
        d.vy -= 14.0 * dt;
        d.mesh.position.x += d.vx * dt;
        d.mesh.position.y = Math.max(0.08, d.mesh.position.y + d.vy * dt);
        d.mesh.position.z += d.vz * dt;
        d.mesh.rotation.x += d.rx * dt;
        d.mesh.rotation.y += d.ry * dt;
        const s = Math.max(0.01, d.life / 0.9);
        d.mesh.scale.setScalar(s);
        if (d.life <= 0) {
          prop.root.remove(d.mesh);
          d.mesh.geometry.dispose();
          prop.debris.splice(i, 1);
        }
      }

      // Respawn timer
      if (prop.broken) {
        prop.respawnRemaining -= dt;
        if (prop.respawnRemaining <= 0) {
          prop.broken = false;
          prop.respawnRemaining = 0;
          prop.visualPivot.visible = true;
          prop.visualPivot.scale.setScalar(1);
          this.registry.setColliderEnabled(prop.colliderId, true);
        }
      }
    }
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    for (const mat of this.sharedMats) {
      mat.dispose();
    }
    for (const tex of this.sharedTextures) {
      tex.dispose();
    }
  }
}
