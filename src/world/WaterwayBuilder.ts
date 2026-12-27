import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  CAMPUS_PALETTE,
  createCampusWaterReflector,
  createCelMaterial,
  type CampusWaterReflectorHandle,
  type GlobalArtUniforms,
} from '../engine';
import {
  CAMPUS_BRIDGES,
  degToRad,
  inferCampusZone,
} from '../data/campusMapData';
import {
  CollisionLayer,
  type QualityTier,
  type TimeOfDayState,
  type WaterSpec,
} from '../types/campus';

interface SwanAgent {
  group: THREE.Group;
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  speed: number;
  phase: number;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

function minEdgeDist(x: number, z: number, polygon: Array<[number, number]>): number {
  let minD = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, az] = polygon[i];
    const [bx, bz] = polygon[(i + 1) % polygon.length];
    const d = distToSegment(x, z, ax, az, bx, bz);
    if (d < minD) minD = d;
  }
  return minD;
}

function pointInPolygonXZ(x: number, z: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i];
    const [xj, zj] = polygon[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function toNonIndexedClean(geo: THREE.BufferGeometry, keepBankDist = false): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const c = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && (!keepBankDist || name !== 'aBankDist')) {
      g.deleteAttribute(name);
    }
  }
  return g;
}

export interface WaterwayBuildOptions {
  scene?: THREE.Scene;
  tier?: QualityTier;
  isSoftwareRenderer?: boolean;
}

export class WaterwayBuilder {
  private readonly group = new THREE.Group();
  private waterReflector: CampusWaterReflectorHandle | null = null;
  private readonly bedMaterial: THREE.MeshStandardMaterial;
  private readonly curbMaterial: THREE.MeshStandardMaterial;
  private readonly copingMaterial: THREE.MeshStandardMaterial;
  private readonly woodMaterial: THREE.MeshStandardMaterial;
  private readonly swanBodyMaterial: THREE.MeshStandardMaterial;
  private readonly swanBeakMaterial: THREE.MeshStandardMaterial;
  private readonly swans: SwanAgent[] = [];
  private allWaters: readonly WaterSpec[] = [];
  private elapsed = 0;

  constructor(
    private readonly registry: CampusRegistry,
    private readonly uniforms: GlobalArtUniforms
  ) {
    this.group.name = 'CampusWaterwaysGroup';
    this.bedMaterial = createCelMaterial({
      color: '#3F5D5F',
      shadowTint: '#1D3342',
      specMask: 0.04,
      gridScale: 0.35,
      gridColor: '#314A4D',
      uniforms: this.uniforms,
    });
    this.curbMaterial = createCelMaterial({
      color: '#C7C0B4',
      shadowTint: '#6F7791',
      specMask: 0.14,
      gridScale: 0.45,
      gridColor: '#A69E91',
      pbrKind: 'stone',
      normalScale: 0.5,
      uniforms: this.uniforms,
    });
    this.copingMaterial = createCelMaterial({
      color: '#E5DED1',
      shadowTint: '#8087A3',
      specMask: 0.18,
      gridScale: 0.5,
      gridColor: '#CEC5B6',
      pbrKind: 'plazaGranite',
      normalScale: 0.5,
      uniforms: this.uniforms,
    });
    this.woodMaterial = createCelMaterial({
      color: CAMPUS_PALETTE.bamboo,
      shadowTint: '#6E503E',
      specMask: 0.12,
      gridScale: 0.8,
      gridColor: '#9E744B',
      pbrKind: 'bamboo',
      normalScale: 0.58,
      uniforms: this.uniforms,
    });
    this.swanBodyMaterial = createCelMaterial({
      color: '#222630',
      shadowTint: '#111524',
      specMask: 0.3,
      uniforms: this.uniforms,
    });
    this.swanBeakMaterial = createCelMaterial({
      color: '#E8563A',
      shadowTint: '#8F2D22',
      specMask: 0.4,
      uniforms: this.uniforms,
    });
  }

  build(waters: readonly WaterSpec[], opts: WaterwayBuildOptions = {}): THREE.Group {
    this.allWaters = waters;
    const waterGeos: THREE.BufferGeometry[] = [];
    const bedGeos: THREE.BufferGeometry[] = [];
    const curbGeos: THREE.BufferGeometry[] = [];
    const copingGeos: THREE.BufferGeometry[] = [];
    const woodGeos: THREE.BufferGeometry[] = [];

    const baseElevation = -1.2;
    for (const spec of waters) {
      if (spec.polyline && spec.polyline.length >= 2) {
        const halfW = (spec.width ?? 10) * 0.5;
        waterGeos.push(this.buildCanalRibbon(spec.polyline, halfW, spec.elevationY - baseElevation));
        // Sculpted canal bed beneath semi-transparent water (y = -1.65m)
        const bedGeo = this.buildCanalRibbon(spec.polyline, halfW + 0.75, -1.65);
        bedGeo.deleteAttribute('aBankDist');
        bedGeos.push(bedGeo);

        // Stone embankment curbs down to y = -1.75m & WATER_BANK colliders
        this.buildCanalCurbsAndColliders(spec, spec.polyline, halfW, curbGeos, copingGeos);
      } else if (spec.polygon && spec.polygon.length >= 3) {
        waterGeos.push(this.buildLakePolygon(spec.polygon, spec.elevationY - baseElevation));
        // Sculpted lakebed beneath semi-transparent water (y = -1.65m)
        const bedGeo = this.buildLakePolygon(spec.polygon, -1.65);
        bedGeo.deleteAttribute('aBankDist');
        bedGeos.push(bedGeo);

        this.buildLakeCurbsAndColliders(spec, spec.polygon, curbGeos, copingGeos);
      }
    }

    // Lakeside wooden boardwalks & stepped granite amphitheater viewing terraces (Photos [18][32])
    this.buildBoardwalks(woodGeos, copingGeos);

    if (bedGeos.length > 0) {
      const mergedBed = mergeGeometries(bedGeos, false);
      for (const g of bedGeos) g.dispose();
      if (mergedBed) {
        const bedMesh = new THREE.Mesh(mergedBed, this.bedMaterial);
        bedMesh.name = 'CampusWaterBed';
        bedMesh.receiveShadow = true;
        this.group.add(bedMesh);
      }
    }

    if (waterGeos.length > 0) {
      const mergedWater = mergeGeometries(waterGeos, false);
      for (const g of waterGeos) g.dispose();
      if (mergedWater) {
        // Orient vertices into local XY (x, -z, 0) for Reflector rotation.x = -Math.PI/2 at y = -1.2m
        mergedWater.rotateX(Math.PI / 2);
        mergedWater.computeBoundingBox();
        mergedWater.computeBoundingSphere();
        this.waterReflector = createCampusWaterReflector(mergedWater, this.uniforms, {
          elevationY: baseElevation,
          scene: opts.scene,
          tier: opts.tier ?? 'balanced',
          isSoftwareRenderer: opts.isSoftwareRenderer ?? false,
        });
        this.group.add(this.waterReflector.mesh);
      }
    }

    if (curbGeos.length > 0) {
      const mergedCurb = mergeGeometries(curbGeos, false);
      for (const g of curbGeos) g.dispose();
      if (mergedCurb) {
        const curbMesh = new THREE.Mesh(mergedCurb, this.curbMaterial);
        curbMesh.name = 'CampusWaterCurbs';
        curbMesh.receiveShadow = true;
        curbMesh.castShadow = true;
        this.group.add(curbMesh);
      }
    }

    if (copingGeos.length > 0) {
      const mergedCoping = mergeGeometries(copingGeos, false);
      for (const g of copingGeos) g.dispose();
      if (mergedCoping) {
        const copingMesh = new THREE.Mesh(mergedCoping, this.copingMaterial);
        copingMesh.name = 'CampusWaterCopings';
        copingMesh.receiveShadow = true;
        this.group.add(copingMesh);
      }
    }

    if (woodGeos.length > 0) {
      const mergedWood = mergeGeometries(woodGeos, false);
      for (const g of woodGeos) g.dispose();
      if (mergedWood) {
        const woodMesh = new THREE.Mesh(mergedWood, this.woodMaterial);
        woodMesh.name = 'CampusLakesideBoardwalks';
        woodMesh.receiveShadow = true;
        woodMesh.castShadow = true;
        this.group.add(woodMesh);
      }
    }

    // Spawn Black Swans on Life River & Artificial Lake
    this.spawnBlackSwans();

    return this.group;
  }

  private buildCanalRibbon(
    polyline: Array<[number, number]>,
    halfW: number,
    elevationY: number
  ): THREE.BufferGeometry {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < polyline.length - 1; i++) {
      const [ax, az] = polyline[i];
      const [bx, bz] = polyline[i + 1];
      const segLen = Math.hypot(bx - ax, bz - az);
      const sub = Math.max(1, Math.ceil(segLen / 14));
      for (let s = 0; s < sub; s++) {
        const t = s / sub;
        pts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
      }
    }
    pts.push(polyline[polyline.length - 1]);

    const crossOffsets = [-1, -0.5, 0, 0.5, 1];
    const bankDists = [0, halfW * 0.5, halfW, halfW * 0.5, 0];

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const aBankDist: number[] = [];

    const ringVerts: Array<Array<{ x: number; z: number; u: number; v: number; bd: number }>> = [];
    let accumLen = 0;

    for (let i = 0; i < pts.length; i++) {
      const [px, pz] = pts[i];
      if (i > 0) {
        accumLen += Math.hypot(px - pts[i - 1][0], pz - pts[i - 1][1]);
      }
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;
      const nx = -tz;
      const nz = tx;

      const ring: Array<{ x: number; z: number; u: number; v: number; bd: number }> = [];
      for (let c = 0; c < crossOffsets.length; c++) {
        const lat = crossOffsets[c] * halfW;
        ring.push({
          x: px + nx * lat,
          z: pz + nz * lat,
          u: c / (crossOffsets.length - 1),
          v: accumLen * 0.05,
          bd: bankDists[c],
        });
      }
      ringVerts.push(ring);
    }

    const pushTri = (
      a: { x: number; z: number; u: number; v: number; bd: number },
      b: { x: number; z: number; u: number; v: number; bd: number },
      c: { x: number; z: number; u: number; v: number; bd: number }
    ) => {
      positions.push(a.x, elevationY, a.z, b.x, elevationY, b.z, c.x, elevationY, c.z);
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      uvs.push(a.u, a.v, b.u, b.v, c.u, c.v);
      aBankDist.push(a.bd, b.bd, c.bd);
    };

    for (let i = 0; i < ringVerts.length - 1; i++) {
      const r0 = ringVerts[i];
      const r1 = ringVerts[i + 1];
      for (let c = 0; c < crossOffsets.length - 1; c++) {
        pushTri(r0[c], r1[c], r1[c + 1]);
        pushTri(r0[c], r1[c + 1], r0[c + 1]);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aBankDist', new THREE.Float32BufferAttribute(aBankDist, 1));
    return geo;
  }

  private buildLakePolygon(polygon: Array<[number, number]>, elevationY: number): THREE.BufferGeometry {
    const contour = polygon.map(([x, z]) => new THREE.Vector2(x, -z));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);

    interface Tri {
      ax: number; az: number;
      bx: number; bz: number;
      cx: number; cz: number;
    }

    let tris: Tri[] = faces.map(([i0, i1, i2]) => ({
      ax: polygon[i0][0], az: polygon[i0][1],
      bx: polygon[i1][0], bz: polygon[i1][1],
      cx: polygon[i2][0], cz: polygon[i2][1],
    }));

    for (let pass = 0; pass < 2; pass++) {
      const nextTris: Tri[] = [];
      for (const t of tris) {
        const area = 0.5 * Math.abs(
          (t.bx - t.ax) * (t.cz - t.az) - (t.cx - t.ax) * (t.bz - t.az)
        );
        if (area < 40) {
          nextTris.push(t);
          continue;
        }
        const abx = (t.ax + t.bx) * 0.5;
        const abz = (t.az + t.bz) * 0.5;
        const bcx = (t.bx + t.cx) * 0.5;
        const bcz = (t.bz + t.cz) * 0.5;
        const cax = (t.cx + t.ax) * 0.5;
        const caz = (t.cz + t.az) * 0.5;
        nextTris.push(
          { ax: t.ax, az: t.az, bx: abx, bz: abz, cx: cax, cz: caz },
          { ax: abx, az: abz, bx: t.bx, bz: t.bz, cx: bcx, cz: bcz },
          { ax: cax, az: caz, bx: bcx, bz: bcz, cx: t.cx, cz: t.cz },
          { ax: abx, az: abz, bx: bcx, bz: bcz, cx: cax, cz: caz }
        );
      }
      tris = nextTris;
    }

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const aBankDist: number[] = [];

    for (const t of tris) {
      const pts: Array<[number, number]> = [
        [t.ax, t.az],
        [t.bx, t.bz],
        [t.cx, t.cz],
      ];
      for (const [vx, vz] of pts) {
        positions.push(vx, elevationY, vz);
        normals.push(0, 1, 0);
        uvs.push(vx * 0.05, vz * 0.05);
        aBankDist.push(minEdgeDist(vx, vz, polygon));
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aBankDist', new THREE.Float32BufferAttribute(aBankDist, 1));
    return geo;
  }

  private isPointOnAnyCrossing(
    px: number,
    pz: number,
    extraHalfLen = 2.6,
    extraHalfW = 0.65
  ): boolean {
    for (let b = 0; b < CAMPUS_BRIDGES.length; b++) {
      const br = CAMPUS_BRIDGES[b];
      const bYaw = degToRad(br.rotationYDeg);
      const cosB = Math.cos(bYaw);
      const sinB = Math.sin(bYaw);
      const bdx = px - br.center.x;
      const bdz = pz - br.center.z;
      const blx = bdx * cosB - bdz * sinB;
      const blz = bdx * sinB + bdz * cosB;
      if (
        Math.abs(blx) <= br.length * 0.5 + extraHalfLen &&
        Math.abs(blz) <= br.width * 0.5 + extraHalfW
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns true if (px, pz) falls inside the open water channel/basin of a *different* WaterSpec,
   * preventing stone embankment walls from jutting out across river confluences (e.g. [155.6, 193.2]).
   */
  private isInsideOtherWater(px: number, pz: number, selfId: string): boolean {
    for (let w = 0; w < this.allWaters.length; w++) {
      const other = this.allWaters[w];
      if (other.id === selfId) continue;
      if (other.polyline && other.polyline.length >= 2) {
        const otherHalfW = (other.width ?? 10) * 0.5;
        for (let i = 0; i < other.polyline.length - 1; i++) {
          const [ax, az] = other.polyline[i];
          const [bx, bz] = other.polyline[i + 1];
          if (distToSegment(px, pz, ax, az, bx, bz) < otherHalfW + 0.65) {
            return true;
          }
        }
      } else if (other.polygon && other.polygon.length >= 3) {
        if (pointInPolygonXZ(px, pz, other.polygon) && minEdgeDist(px, pz, other.polygon) > 0.25) {
          return true;
        }
      }
    }
    return false;
  }

  private buildCanalCurbsAndColliders(
    spec: WaterSpec,
    polyline: Array<[number, number]>,
    halfW: number,
    curbGeos: THREE.BufferGeometry[],
    copingGeos: THREE.BufferGeometry[]
  ): void {
    for (let i = 0; i < polyline.length - 1; i++) {
      const [ax, az] = polyline[i];
      const [bx, bz] = polyline[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const yawRad = Math.atan2(-dz, dx);
      const nx = -dz / len;
      const nz = dx / len;
      const ux = dx / len;
      const uz = dz / len;

      // Stone embankment curb walls extending down to y = -1.75m, sliced cleanly around all bridges & road crossings
      const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
      const step = 0.5;

      for (const side of [-1, 1]) {
        let curbStart: number | null = null;
        const emitCurbSegment = (s0: number, s1: number) => {
          const segLen = s1 - s0;
          if (segLen < 0.6) return;
          const sm = (s0 + s1) * 0.5;
          const cx = ax + ux * sm + nx * side * (halfW + 0.35);
          const cz = az + uz * sm + nz * side * (halfW + 0.35);
          const box = toNonIndexedClean(new THREE.BoxGeometry(segLen + 0.35, 1.76, 0.85));
          box.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, -0.895, cz), quat, new THREE.Vector3(1, 1, 1)));
          curbGeos.push(box);

          const cap = toNonIndexedClean(new THREE.BoxGeometry(segLen + 0.45, 0.06, 1.05));
          cap.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, -0.026, cz), quat, new THREE.Vector3(1, 1, 1)));
          copingGeos.push(cap);
        };

        for (let s = 0; s <= len; s += step) {
          const clampedS = Math.min(len, s);
          const px = ax + ux * clampedS + nx * side * (halfW + 0.35);
          const pz = az + uz * clampedS + nz * side * (halfW + 0.35);
          const crossed =
            this.isPointOnAnyCrossing(px, pz, 1.15, 0.08) ||
            this.isInsideOtherWater(px, pz, spec.id);
          if (!crossed && curbStart === null) {
            curbStart = clampedS;
          } else if (crossed && curbStart !== null) {
            emitCurbSegment(curbStart, Math.max(curbStart, clampedS - step));
            curbStart = null;
          }
        }
        if (curbStart !== null) {
          emitCurbSegment(curbStart, len);
        }
      }

      const obbHalfZ = Math.max(1.0, halfW - 0.3);
      let runStart: number | null = null;
      let subIdx = 0;

      const emitSubCollider = (s0: number, s1: number) => {
        const subLen = s1 - s0;
        if (subLen < 0.8) return;
        const sm = (s0 + s1) * 0.5;
        const sx = ax + ux * sm;
        const sz = az + uz * sm;
        this.registry.registerCollider({
          id: `water_bank_${spec.id}_${i}_${subIdx++}`,
          zone: inferCampusZone(sx, sz),
          center: { x: sx, y: -0.35, z: sz },
          halfExtents: { x: subLen * 0.5, y: 0.95, z: obbHalfZ },
          yawRad,
          layer: CollisionLayer.WATER_BANK,
        });
      };

      for (let s = 0; s <= len; s += step) {
        const clampedS = Math.min(len, s);
        const cxS = ax + ux * clampedS;
        const czS = az + uz * clampedS;
        const blocked =
          this.isPointOnAnyCrossing(cxS, czS) ||
          this.isPointOnAnyCrossing(cxS + nx * obbHalfZ, czS + nz * obbHalfZ) ||
          this.isPointOnAnyCrossing(cxS - nx * obbHalfZ, czS - nz * obbHalfZ);

        if (!blocked && runStart === null) {
          runStart = clampedS;
        } else if (blocked && runStart !== null) {
          emitSubCollider(runStart, Math.max(runStart, clampedS - step));
          runStart = null;
        }
      }
      if (runStart !== null) {
        emitSubCollider(runStart, len);
      }
    }
  }

  private buildLakeCurbsAndColliders(
    spec: WaterSpec,
    polygon: Array<[number, number]>,
    curbGeos: THREE.BufferGeometry[],
    copingGeos: THREE.BufferGeometry[]
  ): void {
    // Compute polygon signed area in XZ so water-inward normal is exact
    let area2 = 0;
    for (let i = 0; i < polygon.length; i++) {
      const [x0, z0] = polygon[i];
      const [x1, z1] = polygon[(i + 1) % polygon.length];
      area2 += x0 * z1 - x1 * z0;
    }
    // Outward normal of edge (dx, dz) is (dz * sign, -dx * sign); inward is opposite
    const outSign = area2 >= 0 ? 1 : -1;

    for (let i = 0; i < polygon.length; i++) {
      const [ax, az] = polygon[i];
      const [bx, bz] = polygon[(i + 1) % polygon.length];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const yawRad = Math.atan2(-dz, dx);
      const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);

      const box = toNonIndexedClean(new THREE.BoxGeometry(len + 0.5, 1.76, 0.8));
      box.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(mx, -0.895, mz), quat, new THREE.Vector3(1, 1, 1)));
      curbGeos.push(box);

      const cap = toNonIndexedClean(new THREE.BoxGeometry(len + 0.6, 0.06, 1.0));
      cap.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(mx, -0.026, mz), quat, new THREE.Vector3(1, 1, 1)));
      copingGeos.push(cap);

      // Exact shoreline-following WATER_BANK edge collider inset 0.85m into the water
      const inNx = (-dz / len) * outSign;
      const inNz = (dx / len) * outSign;
      const ux = dx / len;
      const uz = dz / len;
      const step = 1.0;
      let runStart: number | null = null;
      let subIdx = 0;
      const emitShoreWall = (s0: number, s1: number) => {
        const subLen = s1 - s0;
        if (subLen < 0.8) return;
        const sm = (s0 + s1) * 0.5;
        const sx = ax + ux * sm + inNx * 0.85;
        const sz = az + uz * sm + inNz * 0.85;
        this.registry.registerCollider({
          id: `water_bank_${spec.id}_edge_${i}_${subIdx++}`,
          zone: inferCampusZone(sx, sz),
          center: { x: sx, y: -0.35, z: sz },
          halfExtents: { x: subLen * 0.5, y: 0.95, z: 0.75 },
          yawRad,
          layer: CollisionLayer.WATER_BANK,
        });
      };

      for (let s = 0; s <= len; s += step) {
        const clampedS = Math.min(len, s);
        const px = ax + ux * clampedS;
        const pz = az + uz * clampedS;
        const crossed = this.isPointOnAnyCrossing(px, pz);
        if (!crossed && runStart === null) {
          runStart = clampedS;
        } else if (crossed && runStart !== null) {
          emitShoreWall(runStart, Math.max(runStart, clampedS - step));
          runStart = null;
        }
      }
      if (runStart !== null) {
        emitShoreWall(runStart, len);
      }
    }
  }

  private buildBoardwalks(woodGeos: THREE.BufferGeometry[], copingGeos: THREE.BufferGeometry[]): void {
    // Stepped Granite Waterside Amphitheater Viewing Terraces (Photos [18][32] — 0 extra draw calls!)
    const graniteTerraces = [
      // Fountain-Plaza East Lakeside Viewing Steps facing Library Conical Scoops & 87.3m Tower
      { x: 194.2, z: 200.0, len: 22.0, rotDeg: 90.0, dirX: 1, dirZ: 0 },
      // South Creek North Bank Amphitheater Steps facing Great Lawn & Crescent Teaching Center
      { x: 86.0, z: 170.2, len: 24.0, rotDeg: 3.5, dirX: 0, dirZ: 1 },
    ];
    for (const gt of graniteTerraces) {
      const yaw = (gt.rotDeg * Math.PI) / 180;
      const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (let s = 0; s < 3; s++) {
        const stepY = -0.14 - s * 0.28;
        const stepOff = 0.55 + s * 0.68;
        const stepSlab = toNonIndexedClean(new THREE.BoxGeometry(gt.len - s * 1.6, 0.26, 0.78));
        stepSlab.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(gt.x + gt.dirX * stepOff, stepY, gt.z + gt.dirZ * stepOff),
            quat,
            new THREE.Vector3(1, 1, 1)
          )
        );
        copingGeos.push(stepSlab);
      }
    }

    const boardwalks = [
      { id: 'boardwalk_river_e', x: 244.0, z: -20.0, w: 3.2, d: 28.0, rotDeg: -18.0 },
      { id: 'boardwalk_lake_w', x: 196.2, z: 200.0, w: 3.0, d: 24.0, rotDeg: 0.0 },
    ];
    for (const bw of boardwalks) {
      const yaw = (bw.rotDeg * Math.PI) / 180;
      const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const deck = toNonIndexedClean(new THREE.BoxGeometry(bw.w, 0.18, bw.d));
      deck.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(bw.x, -0.6, bw.z), quat, new THREE.Vector3(1, 1, 1)));
      woodGeos.push(deck);

      // Timber support pilings extending into lakebed
      for (const zOff of [-bw.d * 0.42, 0, bw.d * 0.42]) {
        for (const xOff of [-bw.w * 0.38, bw.w * 0.38]) {
          const post = toNonIndexedClean(new THREE.CylinderGeometry(0.11, 0.11, 1.1, 6));
          const pLocal = new THREE.Vector3(xOff, -1.15, zOff).applyQuaternion(quat).add(new THREE.Vector3(bw.x, 0, bw.z));
          post.translate(pLocal.x, pLocal.y, pLocal.z);
          woodGeos.push(post);
        }
      }

      this.registry.registerCollider({
        id: `col_${bw.id}`,
        zone: inferCampusZone(bw.x, bw.z),
        center: { x: bw.x, y: -0.7, z: bw.z },
        halfExtents: { x: bw.w * 0.5, y: 0.1, z: bw.d * 0.5 },
        yawRad: yaw,
        layer: CollisionLayer.GROUND,
      });
    }
  }

  private spawnBlackSwans(): void {
    const routes = [
      { cx: 254.0, cz: -75.0, rx: 3.2, rz: 14.0, speed: 0.22, phase: 0.0 },
      { cx: 212.0, cz: 55.0, rx: 2.8, rz: 11.0, speed: 0.19, phase: 1.8 },
      { cx: 218.0, cz: 218.0, rx: 7.5, rz: 6.5, speed: 0.16, phase: 3.1 },
      { cx: 236.0, cz: 266.0, rx: 9.0, rz: 8.5, speed: 0.14, phase: 4.5 },
    ];

    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      const swanGroup = new THREE.Group();
      swanGroup.name = `BlackSwan_${i}`;

      const bodyGeo = toNonIndexedClean(new THREE.SphereGeometry(0.38, 10, 8));
      bodyGeo.scale(0.85, 0.65, 1.45);
      bodyGeo.translate(0, 0.14, 0);

      const neckGeo = toNonIndexedClean(new THREE.CylinderGeometry(0.06, 0.09, 0.42, 8));
      neckGeo.rotateX(0.25);
      neckGeo.translate(0, 0.42, 0.36);

      const headGeo = toNonIndexedClean(new THREE.SphereGeometry(0.09, 8, 8));
      headGeo.translate(0, 0.62, 0.42);

      const mergedBody = mergeGeometries([bodyGeo, neckGeo, headGeo], false);
      bodyGeo.dispose();
      neckGeo.dispose();
      headGeo.dispose();
      if (mergedBody) {
        swanGroup.add(new THREE.Mesh(mergedBody, this.swanBodyMaterial));
      }

      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 6), this.swanBeakMaterial);
      beak.rotation.x = Math.PI * 0.5;
      beak.position.set(0, 0.60, 0.52);
      swanGroup.add(beak);

      swanGroup.position.set(r.cx, -1.18, r.cz);
      this.group.add(swanGroup);

      this.swans.push({
        group: swanGroup,
        centerX: r.cx,
        centerZ: r.cz,
        radiusX: r.rx,
        radiusZ: r.rz,
        speed: r.speed,
        phase: r.phase,
      });
    }
  }

  update(dt: number, _timeState: TimeOfDayState): void {
    this.elapsed += dt;
    for (const s of this.swans) {
      const t = this.elapsed * s.speed + s.phase;
      const nx = s.centerX + Math.cos(t) * s.radiusX;
      const nz = s.centerZ + Math.sin(t) * s.radiusZ;
      const vx = -Math.sin(t) * s.radiusX;
      const vz = Math.cos(t) * s.radiusZ;
      s.group.position.set(
        nx,
        -1.18 + Math.sin(this.elapsed * 2.2 + s.phase) * 0.035,
        nz
      );
      s.group.rotation.y = Math.atan2(vx, vz);
    }
  }

  setQualityState(tier: QualityTier, isSoftwareRenderer: boolean): void {
    this.waterReflector?.setPlanarEnabled(!isSoftwareRenderer && tier !== 'performance');
  }

  setSize(width: number, height: number): void {
    this.waterReflector?.setSize(width, height);
  }

  dispose(): void {
    if (this.waterReflector) {
      this.waterReflector.dispose();
      this.waterReflector = null;
    }
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    this.bedMaterial.dispose();
    this.curbMaterial.dispose();
    this.copingMaterial.dispose();
    this.woodMaterial.dispose();
    this.swanBodyMaterial.dispose();
    this.swanBeakMaterial.dispose();
  }
}
