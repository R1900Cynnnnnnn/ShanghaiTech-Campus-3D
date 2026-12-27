import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  createCampusRoadMaterial,
  createCelMaterial,
  getProceduralPbrTextures,
  setRoadTunnelBounds,
  updateRoadLampUniforms,
  type GlobalArtUniforms,
} from '../engine';
import {
  CAMPUS_BRIDGES,
  CAMPUS_ROADS,
  CAMPUS_WATERS,
  COURTS_SPEC,
  degToRad,
  inferCampusZone,
  STREET_LAMP_POSITIONS,
  TRACK_FIELD_SPEC,
  type BridgeSpec,
} from '../data/campusMapData';
import {
  CollisionLayer,
  type GarageRampSpec,
  type RoadSpec,
  type TimeOfDayState,
  type Vec3,
  type WaterSpec,
} from '../types/campus';

interface TunnelBound {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
}

interface GarageLightAnchor {
  x: number;
  y: number;
  z: number;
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

function distToSegXZ(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

function pointInPolyXZ(x: number, z: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function signedDistToPolyXZ(x: number, z: number, poly: Array<[number, number]>): number {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const d = distToSegXZ(x, z, ax, az, bx, bz);
    if (d < minD) minD = d;
  }
  return pointInPolyXZ(x, z, poly) ? -minD : minD;
}

/**
 * Marching-Squares water-network hole extractor (Fix C1):
 * Extracts guaranteed disjoint, non-self-intersecting closed loops for ALL lakes, ponds & canals
 * so `CampusGroundDatum` (`ShapeGeometry`) never buries any water body or swan.
 */
function extractWaterHoleContours(waters: readonly WaterSpec[]): Array<Array<[number, number]>> {
  interface WaterPrecomp {
    spec: WaterSpec;
    halfW: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  }

  const items: WaterPrecomp[] = [];
  for (const w of waters) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const halfW = (w.width ?? 10) * 0.5 + 0.28;
    const pts = w.polyline ?? w.polygon ?? [];
    for (const [px, pz] of pts) {
      minX = Math.min(minX, px - halfW - 4);
      maxX = Math.max(maxX, px + halfW + 4);
      minZ = Math.min(minZ, pz - halfW - 4);
      maxZ = Math.max(maxZ, pz + halfW + 4);
    }
    if (pts.length >= 2) {
      items.push({ spec: w, halfW, minX, maxX, minZ, maxZ });
    }
  }

  const cell = 3.0;
  const x0 = -570;
  const z0 = -530;
  const cols = Math.ceil((715 - x0) / cell);
  const rows = Math.ceil((520 - z0) / cell);

  const evalWaterSD = (x: number, z: number): number => {
    let best = Infinity;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (x < it.minX || x > it.maxX || z < it.minZ || z > it.maxZ) continue;
      if (it.spec.polyline && it.spec.polyline.length >= 2) {
        const pl = it.spec.polyline;
        for (let s = 0; s < pl.length - 1; s++) {
          const d = distToSegXZ(x, z, pl[s][0], pl[s][1], pl[s + 1][0], pl[s + 1][1]) - it.halfW;
          if (d < best) best = d;
        }
      } else if (it.spec.polygon && it.spec.polygon.length >= 3) {
        const d = signedDistToPolyXZ(x, z, it.spec.polygon) - 0.28;
        if (d < best) best = d;
      }
    }
    return best;
  };

  // Coarse block pre-filter so we only evaluate cells near water
  const blockSize = 6;
  const bCols = Math.ceil(cols / blockSize);
  const bRows = Math.ceil(rows / blockSize);
  const activeBlock = new Uint8Array(bCols * bRows);
  const blockMargin = blockSize * cell * 0.8 + 4;

  for (let br = 0; br < bRows; br++) {
    const cz = z0 + (br + 0.5) * blockSize * cell;
    for (let bc = 0; bc < bCols; bc++) {
      const cx = x0 + (bc + 0.5) * blockSize * cell;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (
          cx >= it.minX - blockMargin &&
          cx <= it.maxX + blockMargin &&
          cz >= it.minZ - blockMargin &&
          cz <= it.maxZ + blockMargin
        ) {
          activeBlock[br * bCols + bc] = 1;
          break;
        }
      }
    }
  }

  const stride = cols + 1;
  const field = new Float32Array((rows + 1) * stride);
  field.fill(99);

  for (let br = 0; br < bRows; br++) {
    for (let bc = 0; bc < bCols; bc++) {
      if (!activeBlock[br * bCols + bc]) continue;
      const rStart = br * blockSize;
      const rEnd = Math.min(rows, rStart + blockSize);
      const cStart = bc * blockSize;
      const cEnd = Math.min(cols, cStart + blockSize);
      for (let r = rStart; r <= rEnd; r++) {
        const z = z0 + r * cell;
        for (let c = cStart; c <= cEnd; c++) {
          const idx = r * stride + c;
          if (field[idx] === 99) {
            field[idx] = evalWaterSD(x0 + c * cell, z);
          }
        }
      }
    }
  }

  // Marching squares segment extraction (inside = sd < 0)
  // Edge IDs per cell (r, c): 0=top (r,c)-(r,c+1), 1=right (r,c+1)-(r+1,c+1), 2=bottom (r+1,c)-(r+1,c+1), 3=left (r,c)-(r+1,c)
  interface Seg {
    ax: number;
    az: number;
    bx: number;
    bz: number;
    k0: string;
    k1: string;
  }

  const segs: Seg[] = [];
  const interp = (v0: number, v1: number): number => {
    const d = v0 - v1;
    if (Math.abs(d) < 1e-6) return 0.5;
    return Math.max(0.02, Math.min(0.98, v0 / d));
  };

  for (let r = 0; r < rows; r++) {
    const br = Math.floor(r / blockSize);
    for (let c = 0; c < cols; c++) {
      const bc = Math.floor(c / blockSize);
      if (!activeBlock[br * bCols + bc]) continue;

      const v0 = field[r * stride + c]; // TL
      const v1 = field[r * stride + c + 1]; // TR
      const v2 = field[(r + 1) * stride + c + 1]; // BR
      const v3 = field[(r + 1) * stride + c]; // BL

      const mask =
        (v0 < 0 ? 1 : 0) |
        (v1 < 0 ? 2 : 0) |
        (v2 < 0 ? 4 : 0) |
        (v3 < 0 ? 8 : 0);
      if (mask === 0 || mask === 15) continue;

      const px = x0 + c * cell;
      const pz = z0 + r * cell;

      const getEdgePt = (e: number): { x: number; z: number; key: string } => {
        if (e === 0) {
          const t = interp(v0, v1);
          return { x: px + t * cell, z: pz, key: `H:${r}:${c}` };
        }
        if (e === 1) {
          const t = interp(v1, v2);
          return { x: px + cell, z: pz + t * cell, key: `V:${r}:${c + 1}` };
        }
        if (e === 2) {
          const t = interp(v3, v2);
          return { x: px + t * cell, z: pz + cell, key: `H:${r + 1}:${c}` };
        }
        const t = interp(v0, v3);
        return { x: px, z: pz + t * cell, key: `V:${r}:${c}` };
      };

      const pairs: Array<[number, number]> = [];
      switch (mask) {
        case 1: case 14: pairs.push([3, 0]); break;
        case 2: case 13: pairs.push([0, 1]); break;
        case 3: case 12: pairs.push([3, 1]); break;
        case 4: case 11: pairs.push([1, 2]); break;
        case 6: case 9:  pairs.push([0, 2]); break;
        case 7: case 8:  pairs.push([3, 2]); break;
        case 5: {
          const center = (v0 + v1 + v2 + v3) * 0.25;
          if (center < 0) {
            pairs.push([3, 0], [1, 2]);
          } else {
            pairs.push([0, 1], [3, 2]);
          }
          break;
        }
        case 10: {
          const center = (v0 + v1 + v2 + v3) * 0.25;
          if (center < 0) {
            pairs.push([0, 1], [3, 2]);
          } else {
            pairs.push([3, 0], [1, 2]);
          }
          break;
        }
      }

      for (const [eA, eB] of pairs) {
        const pA = getEdgePt(eA);
        const pB = getEdgePt(eB);
        segs.push({ ax: pA.x, az: pA.z, bx: pB.x, bz: pB.z, k0: pA.key, k1: pB.key });
      }
    }
  }

  // Chain segments into closed loops
  const adj = new Map<string, number[]>();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    let a = adj.get(s.k0);
    if (!a) { a = []; adj.set(s.k0, a); }
    a.push(i);
    let b = adj.get(s.k1);
    if (!b) { b = []; adj.set(s.k1, b); }
    b.push(i);
  }

  const used = new Uint8Array(segs.length);
  const loops: Array<Array<[number, number]>> = [];

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const first = segs[i];
    const poly: Array<[number, number]> = [[first.ax, first.az], [first.bx, first.bz]];
    const startKey = first.k0;
    let curKey = first.k1;

    let guard = 0;
    while (curKey !== startKey && guard++ < 50000) {
      const neighbors = adj.get(curKey);
      if (!neighbors) break;
      let nextSegIdx = -1;
      for (const ni of neighbors) {
        if (!used[ni]) {
          nextSegIdx = ni;
          break;
        }
      }
      if (nextSegIdx === -1) break;
      used[nextSegIdx] = 1;
      const ns = segs[nextSegIdx];
      if (ns.k0 === curKey) {
        poly.push([ns.bx, ns.bz]);
        curKey = ns.k1;
      } else {
        poly.push([ns.ax, ns.az]);
        curKey = ns.k0;
      }
    }

    if (curKey === startKey && poly.length >= 4) {
      poly.pop(); // remove duplicate end vertex
      const simplified = simplifyClosedLoopRDP(poly, 0.30, 8);
      if (simplified.length >= 8 || poly.length < 8) {
        if (simplified.length >= 3) {
          loops.push(simplified);
        }
      } else {
        loops.push(poly);
      }
    }
  }

  return loops;
}

function rdpOpen(pts: Array<[number, number]>, epsilon: number): Array<[number, number]> {
  if (pts.length <= 2) return pts.slice();
  const [ax, az] = pts[0];
  const [bx, bz] = pts[pts.length - 1];
  let maxDist = -1;
  let splitIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSegXZ(pts[i][0], pts[i][1], ax, az, bx, bz);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpOpen(pts.slice(0, splitIdx + 1), epsilon);
    const right = rdpOpen(pts.slice(splitIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

function simplifyClosedLoopRDP(
  poly: Array<[number, number]>,
  epsilon: number,
  minVertices: number
): Array<[number, number]> {
  if (poly.length <= minVertices) return poly.slice();
  // Split closed loop at vertex farthest from poly[0] so both halves simplify cleanly
  let farIdx = 1;
  let maxD2 = -1;
  for (let i = 1; i < poly.length; i++) {
    const dx = poly[i][0] - poly[0][0];
    const dz = poly[i][1] - poly[0][1];
    const d2 = dx * dx + dz * dz;
    if (d2 > maxD2) {
      maxD2 = d2;
      farIdx = i;
    }
  }
  const halfA = rdpOpen(poly.slice(0, farIdx + 1), epsilon);
  const halfB = rdpOpen(poly.slice(farIdx).concat([poly[0]]), epsilon);
  const out = halfA.slice(0, -1).concat(halfB.slice(0, -1));
  if (out.length < minVertices) {
    // Retry with tighter epsilon or return original loop so curved canals never collapse
    const tighter = epsilon * 0.4;
    const hA2 = rdpOpen(poly.slice(0, farIdx + 1), tighter);
    const hB2 = rdpOpen(poly.slice(farIdx).concat([poly[0]]), tighter);
    const out2 = hA2.slice(0, -1).concat(hB2.slice(0, -1));
    return out2.length >= minVertices ? out2 : poly.slice();
  }
  return out;
}

function createGarageTotemTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([31, 86, 150, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1E242E';
    ctx.fillRect(0, 0, 256, 512);

    ctx.fillStyle = '#1F5696';
    ctx.beginPath();
    ctx.roundRect(28, 32, 200, 200, 20);
    ctx.fill();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 8;
    ctx.strokeRect(36, 40, 184, 184);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 148px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', 128, 136);

    ctx.fillStyle = '#F5F2EB';
    ctx.font = 'bold 40px "Microsoft YaHei", sans-serif';
    ctx.fillText('地下车库', 128, 305);

    ctx.fillStyle = '#D4AF6A';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('GARAGE  ↓', 128, 368);
    ctx.fillText('限高 2.2m', 128, 430);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createClearanceBarTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([229, 178, 23, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#E5B217';
    ctx.fillRect(0, 0, 512, 96);
    ctx.fillStyle = '#1C2026';
    for (let x = -64; x < 512; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 96);
      ctx.lineTo(x + 28, 96);
      ctx.lineTo(x + 60, 0);
      ctx.lineTo(x + 32, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#181C24';
    ctx.fillRect(136, 12, 240, 72);
    ctx.fillStyle = '#F5F2EB';
    ctx.font = 'bold 36px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('限高 2.2m', 256, 48);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class RoadGarageBuilder {
  private readonly group = new THREE.Group();
  private readonly roadMaterial: THREE.MeshStandardMaterial;
  private readonly crosswalkRoadMaterial: THREE.MeshStandardMaterial;
  private readonly garageFloorMaterial: THREE.MeshStandardMaterial;
  private readonly pedMaterial: THREE.MeshStandardMaterial;
  private readonly groundMaterial: THREE.MeshStandardMaterial;
  private readonly bridgeDeckMaterial: THREE.MeshStandardMaterial;
  private readonly concreteWallMaterial: THREE.MeshStandardMaterial;
  private readonly bronzeFrameMaterial: THREE.MeshStandardMaterial;
  private readonly hazardMaterial: THREE.MeshStandardMaterial;
  private readonly arrowPaintMaterial: THREE.MeshStandardMaterial;
  private readonly trackMaterial: THREE.MeshStandardMaterial;
  private readonly pitchMaterial: THREE.MeshStandardMaterial;
  private readonly courtMaterial: THREE.MeshStandardMaterial;
  private readonly poleMaterial: THREE.MeshStandardMaterial;
  private readonly bulbMaterial: THREE.MeshStandardMaterial;
  private readonly ledTubeMaterial: THREE.MeshStandardMaterial;
  private readonly totemSignMaterial: THREE.MeshStandardMaterial;
  private readonly clearanceBarMaterial: THREE.MeshStandardMaterial;
  private readonly canopyGlassMaterial: THREE.MeshStandardMaterial;

  private readonly tunnelBounds: TunnelBound[] = [];
  private readonly garageLightAnchors: GarageLightAnchor[] = [];
  private readonly lightPool: THREE.PointLight[] = [];
  private readonly allMaterials: THREE.Material[] = [];
  private readonly allTextures: THREE.Texture[] = [];

  private readonly activeTunnelBoundsScratch: Array<{
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  }> = [
    { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
  ];
  private readonly topTunnelIndices = new Int32Array(4);
  private readonly topTunnelDists = new Float64Array(4);
  private readonly topLightIndices = new Int32Array(4);
  private readonly topLightDists = new Float64Array(4);

  private bridgeCount = 0;
  private garageRampCount = 0;

  constructor(
    private readonly registry: CampusRegistry,
    uniforms: GlobalArtUniforms
  ) {
    this.group.name = 'CampusRoadsGaragesGroup';

    this.roadMaterial = createCampusRoadMaterial({ isCrosswalk: false, isGarageFloor: false, surfaceKind: 'asphalt', uniforms });
    this.crosswalkRoadMaterial = createCampusRoadMaterial({ isCrosswalk: true, isGarageFloor: false, surfaceKind: 'asphalt', uniforms });
    this.garageFloorMaterial = createCampusRoadMaterial({ isCrosswalk: false, isGarageFloor: true, surfaceKind: 'garage_ramp', uniforms });

    // Calibrated deep botanical campus emerald ground datum (matches 2K turf PBR map seamlessly)
    this.groundMaterial = createCelMaterial({
      color: '#54A141',
      shadowTint: '#254D38',
      specMask: 0.02,
      translucency: 0.28,
      pbrKind: 'turf',
      normalScale: 0.68,
      uniforms,
    });
    this.pedMaterial = createCelMaterial({
      color: '#D6CEC0',
      shadowTint: '#59617A',
      specMask: 0.14,
      pbrKind: 'plazaGranite',
      normalScale: 0.72,
      uniforms,
    });
    this.bridgeDeckMaterial = createCelMaterial({
      color: '#DFD8CC',
      shadowTint: '#7F849F',
      specMask: 0.14,
      gridScale: 0.45,
      gridColor: '#C4BCB0',
      pbrKind: 'plazaGranite',
      normalScale: 0.5,
      uniforms,
    });
    this.concreteWallMaterial = createCelMaterial({
      color: '#8C9299',
      shadowTint: '#485066',
      specMask: 0.15,
      pbrKind: 'stone',
      normalScale: 0.38,
      uniforms,
    });
    this.bronzeFrameMaterial = createCelMaterial({
      color: '#2B313B',
      shadowTint: '#141824',
      specMask: 0.72,
      pbrKind: 'bronze',
      normalScale: 0.4,
      uniforms,
    });
    this.hazardMaterial = createCelMaterial({
      color: '#E5B217',
      shadowTint: '#805A14',
      specMask: 0.25,
      gridScale: 1.2,
      gridColor: '#23262B',
      uniforms,
    });
    this.arrowPaintMaterial = createCelMaterial({
      color: '#F1F5F9',
      shadowTint: '#94A3B8',
      specMask: 0.2,
      emissiveColor: '#CBD5E1',
      emissiveIntensity: 1.45,
      nightEmissive: true,
      uniforms,
    });
    this.trackMaterial = createCelMaterial({
      color: '#B83B2E',
      shadowTint: '#6B2F45',
      specMask: 0.10,
      pbrKind: 'track',
      normalScale: 0.55,
      uniforms,
    });
    this.pitchMaterial = createCelMaterial({
      color: '#4F9E4A',
      shadowTint: '#2B6148',
      specMask: 0.04,
      gridScale: 0.08,
      gridColor: '#69B55E',
      pbrKind: 'turf',
      uniforms,
    });
    const epdmSet = getProceduralPbrTextures('track');
    this.courtMaterial = createCelMaterial({
      color: '#286E56',
      shadowTint: '#153C40',
      specMask: 0.04,
      roughness: 0.89,
      normalMap: epdmSet.normalMap,
      roughnessMap: epdmSet.roughnessMap,
      normalScale: 0.08,
      triplanarScale: 1.85,
      uniforms,
    });
    this.poleMaterial = createCelMaterial({
      color: '#2D3440',
      shadowTint: '#161B26',
      specMask: 0.75,
      pbrKind: 'bronze',
      uniforms,
    });
    this.bulbMaterial = new THREE.MeshStandardMaterial({
      color: '#FFF4D6',
      emissive: new THREE.Color('#FFD27D'),
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });
    uniforms.registerCsmMaterial?.(this.bulbMaterial);

    this.ledTubeMaterial = new THREE.MeshStandardMaterial({
      color: '#E4F6FF',
      emissive: new THREE.Color('#C8F0FF'),
      emissiveIntensity: 2.4,
      roughness: 0.1,
    });
    uniforms.registerCsmMaterial?.(this.ledTubeMaterial);

    const totemTex = createGarageTotemTexture();
    const clearanceTex = createClearanceBarTexture();
    this.allTextures.push(totemTex, clearanceTex);

    this.totemSignMaterial = new THREE.MeshStandardMaterial({
      map: totemTex,
      emissiveMap: totemTex,
      emissive: new THREE.Color('#FFFFFF'),
      emissiveIntensity: 0.65,
      roughness: 0.25,
    });
    uniforms.registerCsmMaterial?.(this.totemSignMaterial);

    this.clearanceBarMaterial = new THREE.MeshStandardMaterial({
      map: clearanceTex,
      emissiveMap: clearanceTex,
      emissive: new THREE.Color('#FFF3CC'),
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });
    uniforms.registerCsmMaterial?.(this.clearanceBarMaterial);

    this.canopyGlassMaterial = new THREE.MeshStandardMaterial({
      color: '#93CBE8',
      transparent: true,
      opacity: 0.38,
      roughness: 0.15,
      depthWrite: false,
    });
    uniforms.registerCsmMaterial?.(this.canopyGlassMaterial);

    this.allMaterials.push(
      this.roadMaterial,
      this.crosswalkRoadMaterial,
      this.garageFloorMaterial,
      this.groundMaterial,
      this.pedMaterial,
      this.bridgeDeckMaterial,
      this.concreteWallMaterial,
      this.bronzeFrameMaterial,
      this.hazardMaterial,
      this.arrowPaintMaterial,
      this.trackMaterial,
      this.pitchMaterial,
      this.courtMaterial,
      this.poleMaterial,
      this.bulbMaterial,
      this.ledTubeMaterial,
      this.totemSignMaterial,
      this.clearanceBarMaterial,
      this.canopyGlassMaterial
    );
  }

  build(
    roads: readonly RoadSpec[],
    ramps: readonly GarageRampSpec[],
    lamps: readonly Vec3[] = STREET_LAMP_POSITIONS
  ): THREE.Group {
    // 1. Campus Ground Datum Plane (y = -0.02) with carved holes for ALL waterways + garage/tunnel ramps (C1)
    const groundShape = new THREE.Shape();
    groundShape.moveTo(55 - 750, -(0 + 650));
    groundShape.lineTo(55 + 750, -(0 + 650));
    groundShape.lineTo(55 + 750, -(0 - 650));
    groundShape.lineTo(55 - 750, -(0 - 650));
    groundShape.closePath();

    const addGroundHole = (cx: number, cz: number, len: number, width: number, yawRad: number) => {
      const hl = len * 0.5;
      const hw = width * 0.5;
      const cosT = Math.cos(yawRad);
      const sinT = Math.sin(yawRad);
      const corners: Array<[number, number]> = [
        [-hl, -hw],
        [-hl, hw],
        [hl, hw],
        [hl, -hw],
      ];
      const hole = new THREE.Path();
      corners.forEach(([lx, lz], idx) => {
        const wx = cx + lx * cosT + lz * sinT;
        const wz = cz - lx * sinT + lz * cosT;
        if (idx === 0) hole.moveTo(wx, -wz);
        else hole.lineTo(wx, -wz);
      });
      hole.closePath();
      groundShape.holes.push(hole);
    };

    // Carve garage & tunnel ramp openings
    for (const ramp of ramps) {
      const dx = ramp.endBottom.x - ramp.startTop.x;
      const dz = ramp.endBottom.z - ramp.startTop.z;
      const len = Math.hypot(dx, dz);
      const yawRad = Math.atan2(-dz, dx);
      if (ramp.isTunnel) {
        const rampLen = 14.0;
        const sFrac = (rampLen * 0.5) / len;
        const eFrac = 1.0 - (rampLen * 0.5) / len;
        addGroundHole(ramp.startTop.x + dx * sFrac, ramp.startTop.z + dz * sFrac, rampLen, ramp.width + 0.6, yawRad);
        addGroundHole(ramp.startTop.x + dx * eFrac, ramp.startTop.z + dz * eFrac, rampLen, ramp.width + 0.6, yawRad);
      } else {
        const cx = (ramp.startTop.x + ramp.endBottom.x) * 0.5;
        const cz = (ramp.startTop.z + ramp.endBottom.z) * 0.5;
        addGroundHole(cx, cz, len, ramp.width + 0.6, yawRad);
      }
    }

    // Carve ALL CAMPUS_WATERS lake polygons and canal polylines cleanly via Marching Squares contours
    // Build a containment hierarchy so dry islands (depth 2, e.g. Fountain Plaza & Library peninsula)
    // become separate land Shapes rather than nested holes that confuse earcut triangulation!
    const waterHoles = extractWaterHoleContours(CAMPUS_WATERS);

    const toShape2D = (poly: Array<[number, number]>): Array<[number, number]> =>
      poly.map(([wx, wz]) => [wx, -wz]);

    const signedArea2D = (pts: Array<[number, number]>): number => {
      let a = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[(i + 1) % pts.length];
        a += x0 * y1 - x1 * y0;
      }
      return a * 0.5;
    };

    const ensureWinding2D = (pts: Array<[number, number]>, ccw: boolean): Array<[number, number]> => {
      const area = signedArea2D(pts);
      if ((ccw && area < 0) || (!ccw && area > 0)) {
        return pts.slice().reverse();
      }
      return pts;
    };

    const pointInPoly2D = (x: number, y: number, poly: Array<[number, number]>): boolean => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0];
        const yi = poly[i][1];
        const xj = poly[j][0];
        const yj = poly[j][1];
        const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
        if (intersect) inside = !inside;
      }
      return inside;
    };

    const loopInfos = waterHoles.map((poly) => {
      const pts2d = toShape2D(poly);
      return {
        pts2d,
        absArea: Math.abs(signedArea2D(pts2d)),
        parentIdx: -1,
        depth: 0,
      };
    });

    for (let i = 0; i < loopInfos.length; i++) {
      const [px, py] = loopInfos[i].pts2d[0];
      let bestParent = -1;
      let bestArea = Infinity;
      for (let j = 0; j < loopInfos.length; j++) {
        if (i === j || loopInfos[j].absArea <= loopInfos[i].absArea) continue;
        if (pointInPoly2D(px, py, loopInfos[j].pts2d) && loopInfos[j].absArea < bestArea) {
          bestArea = loopInfos[j].absArea;
          bestParent = j;
        }
      }
      loopInfos[i].parentIdx = bestParent;
    }

    for (let i = 0; i < loopInfos.length; i++) {
      let depth = 1; // top-level loop inside mainland is a depth-1 water hole
      let p = loopInfos[i].parentIdx;
      let guard = 0;
      while (p !== -1 && guard++ < 32) {
        depth++;
        p = loopInfos[p].parentIdx;
      }
      loopInfos[i].depth = depth;
    }

    // Depth-1 water holes belong to mainland groundShape; even-depth loops are dry islands
    for (let i = 0; i < loopInfos.length; i++) {
      if (loopInfos[i].depth !== 1) continue;
      const cwPts = ensureWinding2D(loopInfos[i].pts2d, false);
      const hole = new THREE.Path();
      cwPts.forEach(([sx, sy], idx) => {
        if (idx === 0) hole.moveTo(sx, sy);
        else hole.lineTo(sx, sy);
      });
      hole.closePath();
      groundShape.holes.push(hole);
    }

    const landGeos: THREE.BufferGeometry[] = [];
    const mainGeo = toCleanNonIndexed(new THREE.ShapeGeometry(groundShape));
    mainGeo.rotateX(-Math.PI / 2);
    landGeos.push(mainGeo);

    for (let i = 0; i < loopInfos.length; i++) {
      if (loopInfos[i].depth % 2 !== 0) continue; // only even-depth dry islands
      const ccwPts = ensureWinding2D(loopInfos[i].pts2d, true);
      const islandShape = new THREE.Shape();
      ccwPts.forEach(([sx, sy], idx) => {
        if (idx === 0) islandShape.moveTo(sx, sy);
        else islandShape.lineTo(sx, sy);
      });
      islandShape.closePath();

      // Any direct odd-depth child pond inside this island becomes a hole on islandShape
      for (let c = 0; c < loopInfos.length; c++) {
        if (loopInfos[c].parentIdx !== i) continue;
        const cwChild = ensureWinding2D(loopInfos[c].pts2d, false);
        const hole = new THREE.Path();
        cwChild.forEach(([sx, sy], idx) => {
          if (idx === 0) hole.moveTo(sx, sy);
          else hole.lineTo(sx, sy);
        });
        hole.closePath();
        islandShape.holes.push(hole);
      }

      const islandGeo = toCleanNonIndexed(new THREE.ShapeGeometry(islandShape));
      islandGeo.rotateX(-Math.PI / 2);
      landGeos.push(islandGeo);
    }

    const groundGeo =
      landGeos.length === 1 ? landGeos[0] : (mergeGeometries(landGeos, false) ?? landGeos[0]);
    if (landGeos.length > 1) {
      for (const g of landGeos) g.dispose();
    }
    const groundMesh = new THREE.Mesh(groundGeo, this.groundMaterial);
    groundMesh.name = 'CampusGroundDatum';
    groundMesh.position.set(0, -0.028, 0);
    groundMesh.receiveShadow = true;
    this.group.add(groundMesh);

    // 2. Roads, Pedestrian Paths & Flush Chamfered Granite Roadside Curbs (clipped cleanly at intersections!)
    const asphaltGeos: THREE.BufferGeometry[] = [];
    const crosswalkGeos: THREE.BufferGeometry[] = [];
    const pedGeos: THREE.BufferGeometry[] = [];
    const bridgeDeckGeos: THREE.BufferGeometry[] = [];
    const bridgeRailGeos: THREE.BufferGeometry[] = [];

    const isPointInOtherRoadOrCrossing = (px: number, pz: number, selfRoadId: string): boolean => {
      for (const other of roads) {
        if (other.id === selfRoadId || other.kind === 'bridge') continue;
        const margin = other.width * 0.5 + 0.32;
        for (let k = 0; k < other.points.length - 1; k++) {
          const [ox0, oz0] = other.points[k];
          const [ox1, oz1] = other.points[k + 1];
          if (distToSegXZ(px, pz, ox0, oz0, ox1, oz1) <= margin) return true;
        }
      }
      for (const br of CAMPUS_BRIDGES) {
        const bYaw = degToRad(br.rotationYDeg);
        const cosB = Math.cos(bYaw);
        const sinB = Math.sin(bYaw);
        const dxB = px - br.center.x;
        const dzB = pz - br.center.z;
        const lxB = dxB * cosB - dzB * sinB;
        const lzB = dxB * sinB + dzB * cosB;
        if (Math.abs(lxB) <= br.length * 0.5 + 1.4 && Math.abs(lzB) <= br.width * 0.5 + 0.6) {
          return true;
        }
      }
      for (const r of ramps) {
        if (distToSegXZ(px, pz, r.startTop.x, r.startTop.z, r.endBottom.x, r.endBottom.z) <= r.width * 0.5 + 1.2) {
          return true;
        }
      }
      return false;
    };

    for (const road of roads) {
      if (road.kind === 'bridge') continue;
      // Keep surface ribbons cleanly above -0.028m ground datum (zero z-fighting) while flush with y = 0.000m physics ground!
      const surfaceY =
        road.elevationY <= 0.02
          ? road.kind === 'pedestrian'
            ? -0.001
            : -0.006
          : road.elevationY;
      const ribbon = this.buildRoadRibbon(road.points, road.width, surfaceY);
      if (road.kind === 'pedestrian') {
        pedGeos.push(ribbon);
      } else if (road.hasCrosswalk) {
        crosswalkGeos.push(ribbon);
      } else {
        asphaltGeos.push(ribbon);
      }

      // Low flush granite roadside edging along campus loops & walkways, split cleanly across all road/bridge intersections
      if (road.kind === 'campus_loop' || road.kind === 'pedestrian') {
        const curbHalfOff = road.width * 0.5 + 0.11;
        const curbH = road.kind === 'campus_loop' ? 0.028 : 0.020;
        const curbCenterY = surfaceY + curbH * 0.30;
        for (let s = 0; s < road.points.length - 1; s++) {
          const [ax, az] = road.points[s];
          const [bx, bz] = road.points[s + 1];
          const dx = bx - ax;
          const dz = bz - az;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 1.6) continue;
          const yaw = Math.atan2(-dz, dx);
          const ux = dx / segLen;
          const uz = dz / segLen;
          const nx = -dz / segLen;
          const nz = dx / segLen;
          const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
          const step = 1.5;

          for (const side of [-1, 1]) {
            let runStart: number | null = null;
            const emitCurbRun = (t0: number, t1: number) => {
              const subLen = t1 - t0;
              if (subLen < 1.1) return;
              const tm = (t0 + t1) * 0.5;
              const mx = ax + ux * tm + nx * side * curbHalfOff;
              const mz = az + uz * tm + nz * side * curbHalfOff;
              const curb = toCleanNonIndexed(new THREE.BoxGeometry(subLen, curbH, 0.22));
              curb.applyMatrix4(
                new THREE.Matrix4().compose(
                  new THREE.Vector3(mx, curbCenterY, mz),
                  quat,
                  new THREE.Vector3(1, 1, 1)
                )
              );
              bridgeDeckGeos.push(curb);
            };

            for (let d = 0; d <= segLen; d += step) {
              const cd = Math.min(segLen, d);
              const px = ax + ux * cd + nx * side * curbHalfOff;
              const pz = az + uz * cd + nz * side * curbHalfOff;
              const blocked = isPointInOtherRoadOrCrossing(px, pz, road.id);
              if (!blocked && runStart === null) {
                runStart = cd;
              } else if (blocked && runStart !== null) {
                emitCurbRun(runStart, Math.max(runStart, cd - step * 0.5));
                runStart = null;
              }
            }
            if (runStart !== null) {
              emitCurbRun(runStart, segLen);
            }
          }
        }
      }
    }

    this.addMergedMesh('CampusAsphaltRoads', asphaltGeos, this.roadMaterial, false, true);
    this.addMergedMesh('CampusCrosswalkRoads', crosswalkGeos, this.crosswalkRoadMaterial, false, true);
    this.addMergedMesh('CampusPedestrianPaths', pedGeos, this.pedMaterial, false, true);

    // 3. 22 Arched Bridges
    for (const br of CAMPUS_BRIDGES) {
      this.buildBridge(br, bridgeDeckGeos, bridgeRailGeos);
    }
    this.bridgeCount = CAMPUS_BRIDGES.length;
    this.addMergedMesh('CampusBridgeDecks', bridgeDeckGeos, this.bridgeDeckMaterial, true, true);
    this.addMergedMesh('CampusBridgeRails', bridgeRailGeos, this.concreteWallMaterial, true, true);

    // 4. Sports Track & Courts + Eye-Level Cast-Iron Road Drainage Grates & Manholes (0 extra draw calls)
    const streetIronGeos: THREE.BufferGeometry[] = [];
    const roadMarkingGeos: THREE.BufferGeometry[] = [];
    this.buildStreetscapeMarkingsAndDrains(roads, ramps, roadMarkingGeos, streetIronGeos);
    this.buildSportsVenues(streetIronGeos);

    // 5. Underground Garage Ramps & TUNNEL_GYM (Fix D2: zero floating mint-green box!)
    const garageFloorGeos: THREE.BufferGeometry[] = [];
    const garageWallGeos: THREE.BufferGeometry[] = [];
    const garageFrameGeos: THREE.BufferGeometry[] = [];
    const garageHazardGeos: THREE.BufferGeometry[] = [];
    const garageArrowGeos: THREE.BufferGeometry[] = [...roadMarkingGeos];
    const garageCanopyGeos: THREE.BufferGeometry[] = [];
    const garageTotemGeos: THREE.BufferGeometry[] = [];
    const garageClearanceGeos: THREE.BufferGeometry[] = [];
    const ledPositions: Array<{ x: number; y: number; z: number; yaw: number }> = [];

    for (const ramp of ramps) {
      this.buildGarageOrTunnel(
        ramp,
        garageFloorGeos,
        garageWallGeos,
        garageFrameGeos,
        garageHazardGeos,
        garageArrowGeos,
        garageCanopyGeos,
        garageTotemGeos,
        garageClearanceGeos,
        ledPositions
      );
    }
    this.garageRampCount = ramps.filter((r) => !r.isTunnel).length;

    this.addMergedMesh('GarageFloors', garageFloorGeos, this.garageFloorMaterial, false, true);
    this.addMergedMesh('GarageWalls', garageWallGeos, this.concreteWallMaterial, true, true);
    this.addMergedMesh('GarageFrames', garageFrameGeos, this.bronzeFrameMaterial, true, true);
    this.addMergedMesh('GarageHazards', garageHazardGeos, this.hazardMaterial, false, true);
    this.addMergedMesh('GarageFloorArrows', garageArrowGeos, this.arrowPaintMaterial, false, true);
    this.addMergedMesh('GarageCanopies', garageCanopyGeos, this.canopyGlassMaterial, false, false);
    this.addMergedMesh('GarageTotemSigns', garageTotemGeos, this.totemSignMaterial, false, false);
    this.addMergedMesh('GarageClearanceBars', garageClearanceGeos, this.clearanceBarMaterial, false, false);

    // Instanced LED ceiling tubes
    if (ledPositions.length > 0) {
      const ledGeo = new THREE.BoxGeometry(2.6, 0.12, 0.28);
      const ledInst = new THREE.InstancedMesh(ledGeo, this.ledTubeMaterial, ledPositions.length);
      ledInst.name = 'GarageLedTubes';
      const dummy = new THREE.Object3D();
      ledPositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.updateMatrix();
        ledInst.setMatrixAt(idx, dummy.matrix);
      });
      ledInst.instanceMatrix.needsUpdate = true;
      this.group.add(ledInst);
    }

    if (this.tunnelBounds.length > 0) {
      setRoadTunnelBounds(
        this.tunnelBounds.slice(0, 4).map(({ minX, maxX, minZ, maxZ }) => ({ minX, maxX, minZ, maxZ }))
      );
    }

    // 4 pooled non-shadow PointLights for brightly lit underground garage bays & tunnel
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight('#E6F6FF', 0, 32, 1.4);
      light.castShadow = false;
      this.group.add(light);
      this.lightPool.push(light);
    }

    // 6. Detailed Instanced Campus Lampposts
    this.buildStreetLamps(lamps);

    return this.group;
  }

  private addMergedMesh(
    name: string,
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean
  ): void {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    this.group.add(mesh);
  }

  private buildRoadRibbon(
    points: Array<[number, number]>,
    width: number,
    elevationY: number
  ): THREE.BufferGeometry {
    const halfW = width * 0.5;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    let distAccum = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i];
      const [bx, bz] = points[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.05) continue;
      const nx = (-dz / segLen) * halfW;
      const nz = (dx / segLen) * halfW;

      const u0 = distAccum * 0.08;
      distAccum += segLen;
      const u1 = distAccum * 0.08;

      const aL: [number, number, number] = [ax + nx, elevationY, az + nz];
      const aR: [number, number, number] = [ax - nx, elevationY, az - nz];
      const bL: [number, number, number] = [bx + nx, elevationY, bz + nz];
      const bR: [number, number, number] = [bx - nx, elevationY, bz - nz];

      positions.push(...aL, ...bL, ...bR, ...aL, ...bR, ...aR);
      for (let k = 0; k < 6; k++) normals.push(0, 1, 0);
      uvs.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  private buildBridge(
    br: BridgeSpec,
    deckGeos: THREE.BufferGeometry[],
    railGeos: THREE.BufferGeometry[]
  ): void {
    const yawRad = degToRad(br.rotationYDeg);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    const center = new THREE.Vector3(br.center.x, 0, br.center.z);
    const crownLen = br.length * 0.6;
    const rampLen = br.length * 0.2 + 0.8;
    const totalHalfLen = crownLen * 0.5 + rampLen;
    const zone = inferCampusZone(br.center.x, br.center.z);

    // Exact piecewise-linear extruded bridge deck + approach ramps:
    // Visual top surface matches PhysicsCollider (0.0 -> br.elevationY -> 0.0) to 0.000m across the entire span!
    const deckShape = new THREE.Shape();
    const slabT = 0.24;
    deckShape.moveTo(-totalHalfLen, 0.0);
    deckShape.lineTo(-crownLen * 0.5, br.elevationY);
    deckShape.lineTo(crownLen * 0.5, br.elevationY);
    deckShape.lineTo(totalHalfLen, 0.0);
    deckShape.lineTo(totalHalfLen, -slabT);
    deckShape.lineTo(crownLen * 0.5, br.elevationY - slabT);
    deckShape.lineTo(-crownLen * 0.5, br.elevationY - slabT);
    deckShape.lineTo(-totalHalfLen, -slabT);
    deckShape.closePath();

    const deckExtrude = toCleanNonIndexed(
      new THREE.ExtrudeGeometry(deckShape, {
        depth: br.width,
        bevelEnabled: false,
      })
    );
    deckExtrude.translate(0, 0, -br.width * 0.5);
    deckExtrude.applyMatrix4(
      new THREE.Matrix4().compose(center, quat, new THREE.Vector3(1, 1, 1))
    );
    deckGeos.push(deckExtrude);

    // Architectural stone parapet rails + posts along both edges (following crown + sloped approach ramps)
    const rampAngle = Math.atan2(br.elevationY, rampLen);
    const rampHyp = Math.hypot(rampLen, br.elevationY);
    for (const zSide of [-1, 1]) {
      const zOff = zSide * (br.width * 0.5 - 0.14);

      // Horizontal crown rail & curb
      const crownTopRail = toCleanNonIndexed(new THREE.BoxGeometry(crownLen + 0.12, 0.18, 0.24));
      crownTopRail.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(0, br.elevationY + 0.78, zOff).applyQuaternion(quat).add(center),
          quat,
          new THREE.Vector3(1, 1, 1)
        )
      );
      railGeos.push(crownTopRail);

      const crownCurbRail = toCleanNonIndexed(new THREE.BoxGeometry(crownLen + 0.12, 0.24, 0.26));
      crownCurbRail.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(0, br.elevationY + 0.12, zOff).applyQuaternion(quat).add(center),
          quat,
          new THREE.Vector3(1, 1, 1)
        )
      );
      railGeos.push(crownCurbRail);

      // Pitched approach ramp rails & curbs matching exact rampLen
      for (const side of [-1, 1]) {
        const localQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -side * rampAngle);
        const worldQuat = quat.clone().multiply(localQuat);
        const rampCenterX = side * (crownLen * 0.5 + rampLen * 0.5);

        const rampTopRail = toCleanNonIndexed(new THREE.BoxGeometry(rampHyp + 0.08, 0.18, 0.24));
        rampTopRail.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(rampCenterX, br.elevationY * 0.5 + 0.78, zOff).applyQuaternion(quat).add(center),
            worldQuat,
            new THREE.Vector3(1, 1, 1)
          )
        );
        railGeos.push(rampTopRail);

        const rampCurbRail = toCleanNonIndexed(new THREE.BoxGeometry(rampHyp + 0.08, 0.24, 0.26));
        rampCurbRail.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(rampCenterX, br.elevationY * 0.5 + 0.12, zOff).applyQuaternion(quat).add(center),
            worldQuat,
            new THREE.Vector3(1, 1, 1)
          )
        );
        railGeos.push(rampCurbRail);
      }

      const postCount = Math.max(3, Math.floor((totalHalfLen * 2) / 4.5));
      for (let p = 0; p <= postCount; p++) {
        const px = -totalHalfLen * 0.96 + (totalHalfLen * 1.92 * p) / postCount;
        const postY = br.elevationY * Math.max(0, 1 - Math.max(0, Math.abs(px) - crownLen * 0.5) / Math.max(0.5, rampLen));
        const post = toCleanNonIndexed(new THREE.BoxGeometry(0.24, 0.72, 0.24));
        const pPos = new THREE.Vector3(px, postY + 0.44, zOff);
        post.applyMatrix4(new THREE.Matrix4().compose(pPos.applyQuaternion(quat).add(center), quat, new THREE.Vector3(1, 1, 1)));
        railGeos.push(post);
      }
    }

    // Physics Colliders: 1:1 exact match with extruded crown deck + approach ramps!
    this.registry.registerCollider({
      id: `bridge_${br.id}_deck`,
      zone,
      center: { x: br.center.x, y: br.elevationY - 0.12, z: br.center.z },
      halfExtents: { x: crownLen * 0.5, y: 0.12, z: br.width * 0.5 + 0.35 },
      yawRad,
      layer: CollisionLayer.GROUND,
    });

    const rampOffset = crownLen * 0.5 + rampLen * 0.5;
    const cosT = Math.cos(yawRad);
    const sinT = Math.sin(yawRad);
    this.registry.registerCollider({
      id: `bridge_${br.id}_ramp_start`,
      zone,
      center: {
        x: br.center.x - rampOffset * cosT,
        y: br.elevationY * 0.5,
        z: br.center.z + rampOffset * sinT,
      },
      halfExtents: { x: rampLen * 0.5, y: br.elevationY * 0.5, z: br.width * 0.5 + 0.55 },
      yawRad,
      layer: CollisionLayer.GROUND,
      isRamp: true,
      rampSlopeAxis: 'x',
      rampSlopeDir: 1,
      rampMinY: 0.0,
      rampMaxY: br.elevationY,
    });
    this.registry.registerCollider({
      id: `bridge_${br.id}_ramp_end`,
      zone,
      center: {
        x: br.center.x + rampOffset * cosT,
        y: br.elevationY * 0.5,
        z: br.center.z - rampOffset * sinT,
      },
      halfExtents: { x: rampLen * 0.5, y: br.elevationY * 0.5, z: br.width * 0.5 + 0.55 },
      yawRad,
      layer: CollisionLayer.GROUND,
      isRamp: true,
      rampSlopeAxis: 'x',
      rampSlopeDir: -1,
      rampMinY: 0.0,
      rampMaxY: br.elevationY,
    });

    // Left & right stone parapet rail colliders across all 22 bridges (prevents walking sideways off bridge decks into water!)
    for (const side of [-1, 1]) {
      const railLz = side * (br.width * 0.5 + 0.16);
      const railWx = br.center.x + railLz * sinT;
      const railWz = br.center.z + railLz * cosT;
      this.registry.registerCollider({
        id: `bridge_${br.id}_rail_${side < 0 ? 'L' : 'R'}`,
        zone,
        center: { x: railWx, y: br.elevationY * 0.5 + 0.55, z: railWz },
        halfExtents: { x: Math.max(0.5, br.length * 0.5 - 0.25), y: 0.65, z: 0.20 },
        yawRad,
        layer: CollisionLayer.WATER_BANK,
      });
    }
  }

  private buildStreetscapeMarkingsAndDrains(
    roads: readonly RoadSpec[],
    ramps: readonly GarageRampSpec[],
    markingGeos: THREE.BufferGeometry[],
    ironGeos: THREE.BufferGeometry[]
  ): void {
    // 1. Crisp White Pedestrian Zebra Crosswalks (斑马线) & Stop Lines at Key Campus Crossings
    const crosswalkSpecs: Array<{
      x: number;
      z: number;
      yawRad: number;
      roadWidth: number;
      hasStopLine?: boolean;
      y?: number;
    }> = [
      { x: 462.5, z: -229.4, yawRad: 0.0, roadWidth: 7.4, hasStopLine: true },
      { x: 458.0, z: -219.5, yawRad: -Math.PI * 0.5, roadWidth: 7.2, hasStopLine: true },
      { x: 190.5, z: 117.0, yawRad: Math.atan2(-3.7, -12.5), roadWidth: 6.6, hasStopLine: true },
      { x: -33.9, z: -186.2, yawRad: 0.186, roadWidth: 7.4, hasStopLine: true },
      { x: -3.0, z: -32.0, yawRad: 1.32, roadWidth: 8.2, hasStopLine: false, y: 0.021 },
      { x: 51.6, z: 165.6, yawRad: 0.0, roadWidth: 6.8, hasStopLine: true },
      { x: 107.0, z: 165.9, yawRad: 0.0, roadWidth: 6.8, hasStopLine: true },
      { x: 289.5, z: -216.7, yawRad: 0.0, roadWidth: 7.4, hasStopLine: true },
      { x: 313.1, z: -218.3, yawRad: -0.13, roadWidth: 7.4, hasStopLine: true },
      { x: 460.5, z: -114.5, yawRad: -1.669, roadWidth: 7.4, hasStopLine: true },
      { x: 453.2, z: -40.4, yawRad: -1.669, roadWidth: 7.4, hasStopLine: true },
      { x: 444.8, z: 11.4, yawRad: -1.732, roadWidth: 7.4, hasStopLine: true },
    ];

    const yAxis = new THREE.Vector3(0, 1, 0);
    for (const cw of crosswalkSpecs) {
      const cosT = Math.cos(cw.yawRad);
      const sinT = Math.sin(cw.yawRad);
      const quat = new THREE.Quaternion().setFromAxisAngle(yAxis, cw.yawRad);
      const barCount = Math.max(6, Math.min(8, Math.floor((cw.roadWidth - 0.6) / 0.88)));
      const spanZ = (barCount - 1) * 0.86;
      const baseY = cw.y !== undefined ? -0.001 : -0.002;

      for (let b = 0; b < barCount; b++) {
        const lz = -spanZ * 0.5 + (spanZ * b) / Math.max(1, barCount - 1);
        const wx = cw.x + lz * sinT;
        const wz = cw.z + lz * cosT;
        const bar = toCleanNonIndexed(new THREE.BoxGeometry(2.8, 0.006, 0.45));
        bar.applyMatrix4(
          new THREE.Matrix4().compose(new THREE.Vector3(wx, baseY, wz), quat, new THREE.Vector3(1, 1, 1))
        );
        markingGeos.push(bar);
      }

      if (cw.hasStopLine) {
        for (const side of [-1, 1]) {
          const lx = side * 2.25;
          const sx = cw.x + lx * cosT;
          const sz = cw.z - lx * sinT;
          const stopBar = toCleanNonIndexed(new THREE.BoxGeometry(0.28, 0.006, cw.roadWidth * 0.86));
          stopBar.applyMatrix4(
            new THREE.Matrix4().compose(new THREE.Vector3(sx, baseY, sz), quat, new THREE.Vector3(1, 1, 1))
          );
          markingGeos.push(stopBar);
        }
      }
    }

    // 2. Cast-Iron Roadside Stormwater Drainage Grates (雨水篦子) & Circular Utility Manhole Covers
    const isNearRamp = (px: number, pz: number): boolean => {
      for (const r of ramps) {
        const d = distToSegXZ(px, pz, r.startTop.x, r.startTop.z, r.endBottom.x, r.endBottom.z);
        if (d < r.width + 10.0) return true;
      }
      return false;
    };

    for (const road of roads) {
      if (road.kind !== 'campus_loop') continue;
      for (let s = 0; s < road.points.length - 1; s++) {
        const [ax, az] = road.points[s];
        const [bx, bz] = road.points[s + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 22.0) continue;

        const yaw = Math.atan2(-dz, dx);
        const nx = -dz / segLen;
        const nz = dx / segLen;
        const quat = new THREE.Quaternion().setFromAxisAngle(yAxis, yaw);

        const grateSteps = Math.max(1, Math.floor(segLen / 38.0));
        const gutterOff = road.width * 0.5 - 0.28;
        for (let g = 0; g < grateSteps; g++) {
          const t = (g + 0.5) / grateSteps;
          const mx = ax + dx * t;
          const mz = az + dz * t;
          if (isNearRamp(mx, mz)) continue;

          for (const side of [-1, 1]) {
            const gx = mx + nx * side * gutterOff;
            const gz = mz + nz * side * gutterOff;
            const gratePlate = toCleanNonIndexed(new THREE.BoxGeometry(0.74, 0.008, 0.38));
            gratePlate.applyMatrix4(
              new THREE.Matrix4().compose(
                new THREE.Vector3(gx, -0.002, gz),
                quat,
                new THREE.Vector3(1, 1, 1)
              )
            );
            ironGeos.push(gratePlate);
          }

          // Circular cast-iron utility manhole cover on alternating segments
          if ((s + g) % 2 === 0) {
            const mhx = mx + nx * (road.width * 0.20);
            const mhz = mz + nz * (road.width * 0.20);
            const manhole = toCleanNonIndexed(new THREE.CylinderGeometry(0.36, 0.36, 0.008, 10));
            manhole.translate(mhx, -0.002, mhz);
            ironGeos.push(manhole);
          }
        }
      }
    }
  }

  private buildSportsVenues(extraSteelGeos: THREE.BufferGeometry[] = []): void {
    const cx = TRACK_FIELD_SPEC.center.x; // 512
    const cz = TRACK_FIELD_SPEC.center.z; // 34
    const zone = inferCampusZone(cx, cz);

    // 1. Authentic Curved 400m Olympic Stadium Running Track Oval (straight = 78m, outer R = 45m)
    const makeStadiumShape = (halfStraight: number, r: number): THREE.Shape => {
      const s = new THREE.Shape();
      s.moveTo(-r, -halfStraight);
      s.lineTo(-r, halfStraight);
      s.absarc(0, halfStraight, r, Math.PI, Math.PI * 2, false);
      s.lineTo(r, -halfStraight);
      s.absarc(0, -halfStraight, r, 0, Math.PI, false);
      s.closePath();
      return s;
    };

    const trackOuter = makeStadiumShape(39.0, 46.0);
    const trackGeo = toCleanNonIndexed(new THREE.ShapeGeometry(trackOuter, 24));
    trackGeo.rotateX(-Math.PI / 2);
    trackGeo.translate(cx, -0.006, cz);
    const trackMesh = new THREE.Mesh(trackGeo, this.trackMaterial);
    trackMesh.name = 'OlympicTrack400m';
    trackMesh.receiveShadow = true;
    this.group.add(trackMesh);

    // Green turf infield oval inside the 8-lane track (r = 35.8m)
    const infieldShape = makeStadiumShape(39.0, 35.8);
    const infieldGeo = toCleanNonIndexed(new THREE.ShapeGeometry(infieldShape, 24));
    infieldGeo.rotateX(-Math.PI / 2);
    infieldGeo.translate(cx, -0.003, cz);
    const pitchMesh = new THREE.Mesh(infieldGeo, this.pitchMaterial);
    pitchMesh.name = 'StadiumSoccerInfield';
    pitchMesh.receiveShadow = true;
    this.group.add(pitchMesh);

    // Crisp white 8-lane running lines, soccer pitch touchlines, halfway line, center circle, penalty boxes & goals!
    const lineGeos: THREE.BufferGeometry[] = [];
    const addFlatStrip = (w: number, d: number, x: number, y: number, z: number) => {
      const b = toCleanNonIndexed(new THREE.BoxGeometry(w, 0.005, d));
      b.translate(x, y, z);
      lineGeos.push(b);
    };

    // 7 lane separator rings around 400m track
    for (let lane = 0; lane <= 7; lane++) {
      const lr = 36.2 + lane * 1.25;
      addFlatStrip(0.08, 78.0, cx - lr, -0.001, cz);
      addFlatStrip(0.08, 78.0, cx + lr, -0.001, cz);
      for (const endDir of [-1, 1]) {
        const arcSegs = 20;
        for (let a = 0; a < arcSegs; a++) {
          const t0 = (a / arcSegs) * Math.PI;
          const t1 = ((a + 1) / arcSegs) * Math.PI;
          const tm = (t0 + t1) * 0.5;
          const segL = lr * (t1 - t0) + 0.05;
          const ax = cx + Math.cos(tm) * lr;
          const az = cz + endDir * (39.0 + Math.sin(tm) * lr);
          const g = toCleanNonIndexed(new THREE.BoxGeometry(segL, 0.005, 0.08));
          const rotY = endDir > 0 ? -(tm - Math.PI * 0.5) : (tm - Math.PI * 0.5);
          g.rotateY(rotY);
          g.translate(ax, -0.001, az);
          lineGeos.push(g);
        }
      }
    }

    // Soccer pitch markings (62m x 96m)
    const pw = 62.0;
    const pd = 96.0;
    addFlatStrip(pw, 0.14, cx, 0.001, cz - pd * 0.5);
    addFlatStrip(pw, 0.14, cx, 0.001, cz + pd * 0.5);
    addFlatStrip(0.14, pd, cx - pw * 0.5, 0.001, cz);
    addFlatStrip(0.14, pd, cx + pw * 0.5, 0.001, cz);
    addFlatStrip(pw, 0.14, cx, 0.001, cz); // halfway line

    // Center circle (r = 9.15m)
    const ccRing = toCleanNonIndexed(new THREE.RingGeometry(9.05, 9.22, 28));
    ccRing.rotateX(-Math.PI / 2);
    ccRing.translate(cx, 0.002, cz);
    lineGeos.push(ccRing);

    // Penalty boxes & 3D white tubular soccer goals at North & South ends
    for (const dir of [-1, 1]) {
      const gz = cz + dir * (pd * 0.5);
      addFlatStrip(36.0, 0.14, cx, 0.001, gz - dir * 15.5);
      addFlatStrip(0.14, 15.5, cx - 18.0, 0.001, gz - dir * 7.75);
      addFlatStrip(0.14, 15.5, cx + 18.0, 0.001, gz - dir * 7.75);

      // 3D Goalposts (7.32m wide x 2.44m high)
      for (const gxOff of [-3.66, 3.66]) {
        const post = toCleanNonIndexed(new THREE.CylinderGeometry(0.08, 0.08, 2.44, 8));
        post.translate(cx + gxOff, 1.22, gz);
        lineGeos.push(post);
        const backPost = toCleanNonIndexed(new THREE.CylinderGeometry(0.06, 0.06, 2.44, 8));
        backPost.translate(cx + gxOff, 1.22, gz + dir * 1.8);
        lineGeos.push(backPost);

        this.registry.registerCollider({
          id: `col_soccer_goalpost_${dir < 0 ? 'N' : 'S'}_${gxOff < 0 ? 'L' : 'R'}`,
          zone,
          center: { x: cx + gxOff, y: 1.25, z: gz },
          halfExtents: { x: 0.18, y: 1.25, z: 0.18 },
          yawRad: 0,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
        this.registry.registerCollider({
          id: `col_soccer_goal_sidenet_${dir < 0 ? 'N' : 'S'}_${gxOff < 0 ? 'L' : 'R'}`,
          zone,
          center: { x: cx + gxOff, y: 1.25, z: gz + dir * 0.9 },
          halfExtents: { x: 0.14, y: 1.25, z: 0.92 },
          yawRad: 0,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
      }
      this.registry.registerCollider({
        id: `col_soccer_goal_backnet_${dir < 0 ? 'N' : 'S'}`,
        zone,
        center: { x: cx, y: 1.25, z: gz + dir * 1.8 },
        halfExtents: { x: 3.72, y: 1.25, z: 0.16 },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
      const crossbar = toCleanNonIndexed(new THREE.BoxGeometry(7.46, 0.14, 0.14));
      crossbar.translate(cx, 2.44, gz);
      lineGeos.push(crossbar);
    }

    // 2. East Spectator Grandstand Bleachers & White Cantilevered Tension Canopy (x = cx + 53 = 565, clear of TRACK_PLAZA!)
    const standGeos: THREE.BufferGeometry[] = [];
    const canopyGeos: THREE.BufferGeometry[] = [];
    const frameGeos: THREE.BufferGeometry[] = [...extraSteelGeos];
    const keyGeos: THREE.BufferGeometry[] = [];
    const standX = cx + 53.5;
    const standLen = 74.0;
    for (let tier = 0; tier < 6; tier++) {
      const tw = 1.45;
      const th = 0.52 * (tier + 1);
      const stepBox = toCleanNonIndexed(new THREE.BoxGeometry(tw, th, standLen));
      stepBox.translate(standX + tier * 1.38, th * 0.5, cz);
      standGeos.push(stepBox);

      // Authentic ShanghaiTech crimson spectator bucket-seat rows divided into 4 seating sections by aisles (Photo [31]!)
      for (const secOff of [-25.5, -8.5, 8.5, 25.5]) {
        const seatRow = toCleanNonIndexed(new THREE.BoxGeometry(0.62, 0.16, 13.8));
        seatRow.translate(standX + tier * 1.38 - 0.22, th + 0.08, cz + secOff);
        keyGeos.push(seatRow);
      }
    }
    // Lower concourse podium wall + upper VIP press/broadcast glass skybox gallery + white cantilevered space-frame canopy!
    const lowerBackWall = toCleanNonIndexed(new THREE.BoxGeometry(1.1, 3.65, standLen + 1.2));
    lowerBackWall.translate(standX + 8.3, 1.825, cz);
    standGeos.push(lowerBackWall);

    const upperRearSpine = toCleanNonIndexed(new THREE.BoxGeometry(0.55, 3.35, standLen + 1.2));
    upperRearSpine.translate(standX + 8.65, 5.25, cz);
    standGeos.push(upperRearSpine);

    // Press / VIP broadcast glass ribbon window along upper grandstand (eliminates blank grey wall in vis_11!)
    const vipGlass = toCleanNonIndexed(new THREE.BoxGeometry(0.24, 2.35, standLen - 2.4));
    vipGlass.translate(standX + 7.92, 4.95, cz);
    canopyGeos.push(vipGlass);

    for (const barY of [3.72, 6.22]) {
      const spandrelBar = toCleanNonIndexed(new THREE.BoxGeometry(0.88, 0.32, standLen + 1.0));
      spandrelBar.translate(standX + 8.15, barY, cz);
      frameGeos.push(spandrelBar);
    }

    // Crisp white cantilevered tension roof canopy & leading-edge architectural fascia beam
    const standCanopy = toCleanNonIndexed(new THREE.BoxGeometry(12.4, 0.26, standLen + 4.4));
    standCanopy.rotateZ(degToRad(-7));
    standCanopy.translate(standX + 3.5, 7.45, cz);
    lineGeos.push(standCanopy);

    const frontFascia = toCleanNonIndexed(new THREE.BoxGeometry(0.36, 0.42, standLen + 4.4));
    frontFascia.translate(standX - 2.55, 6.72, cz);
    keyGeos.push(frontFascia);

    for (let p = -3; p <= 3; p++) {
      const pz = cz + p * 11.2;
      const mast = toCleanNonIndexed(new THREE.BoxGeometry(0.44, 8.6, 0.44));
      mast.translate(standX + 8.45, 4.3, pz);
      frameGeos.push(mast);
      const arm = toCleanNonIndexed(new THREE.BoxGeometry(11.6, 0.28, 0.28));
      arm.rotateZ(degToRad(-7));
      arm.translate(standX + 3.4, 7.22, pz);
      frameGeos.push(arm);
      // Tension tie-rod above white canopy (authentic stadium structural detail!)
      const tieRod = toCleanNonIndexed(new THREE.BoxGeometry(8.2, 0.09, 0.09));
      tieRod.rotateZ(degToRad(9));
      tieRod.translate(standX + 4.6, 8.05, pz);
      frameGeos.push(tieRod);
    }

    this.registry.registerCollider({
      id: 'col_stadium_grandstand_east',
      zone,
      center: { x: standX + 4.4, y: 3.5, z: cz },
      halfExtents: { x: 4.8, y: 3.5, z: standLen * 0.5 + 0.6 },
      yawRad: 0,
      layer: CollisionLayer.BUILDING,
    });

    // 3. 4 High-Mast 22m Stadium Floodlight Towers with Glowing LED Banks
    const floodBulbGeos: THREE.BufferGeometry[] = [];
    for (const [fx, fz, fyaw] of [
      [cx - 48.0, cz - 58.0, 0.65],
      [cx + 48.0, cz - 58.0, 2.45],
      [cx - 48.0, cz + 58.0, -0.65],
      [cx + 48.0, cz + 58.0, -2.45],
    ] as Array<[number, number, number]>) {
      const towerPole = toCleanNonIndexed(new THREE.CylinderGeometry(0.22, 0.44, 21.5, 8));
      towerPole.translate(fx, 10.75, fz);
      frameGeos.push(towerPole);

      const headFrame = toCleanNonIndexed(new THREE.BoxGeometry(0.45, 2.1, 3.8));
      headFrame.rotateY(fyaw);
      headFrame.translate(fx, 21.6, fz);
      frameGeos.push(headFrame);

      const headLeds = toCleanNonIndexed(new THREE.BoxGeometry(0.55, 1.75, 3.4));
      headLeds.rotateY(fyaw);
      headLeds.translate(fx, 21.6, fz);
      floodBulbGeos.push(headLeds);

      this.registry.registerCollider({
        id: `col_stadium_floodlight_${Math.round(fx)}_${Math.round(fz)}`,
        zone,
        center: { x: fx, y: 4.0, z: fz },
        halfExtents: { x: 0.46, y: 4.0, z: 0.46 },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    // 4. Outdoor Basketball & Tennis Courts Complex (COURTS_SPEC: 500, -115) — flush with y = 0.000m physics ground
    const courtCx = COURTS_SPEC.center.x;
    const courtCz = COURTS_SPEC.center.z;
    const courtBase = toCleanNonIndexed(new THREE.BoxGeometry(COURTS_SPEC.width, 0.016, COURTS_SPEC.depth));
    courtBase.translate(courtCx, -0.010, courtCz);
    const courtMesh = new THREE.Mesh(courtBase, this.courtMaterial);
    courtMesh.name = 'OutdoorSportsCourts';
    courtMesh.receiveShadow = true;
    this.group.add(courtMesh);

    // 4 Regulation Basketball Courts (northern & central pairs) with red key aprons, white lines & 8 3D hoops!
    for (const rowOff of [-36.0, -4.0]) {
      for (const colOff of [-20.0, 20.0]) {
        const bx = courtCx + colOff;
        const bz = courtCz + rowOff;
        const bW = 15.0;
        const bD = 26.0;
        addFlatStrip(bW, 0.10, bx, 0.001, bz - bD * 0.5);
        addFlatStrip(bW, 0.10, bx, 0.001, bz + bD * 0.5);
        addFlatStrip(0.10, bD, bx - bW * 0.5, 0.001, bz);
        addFlatStrip(0.10, bD, bx + bW * 0.5, 0.001, bz);
        addFlatStrip(bW, 0.10, bx, 0.001, bz);

        for (const endDir of [-1, 1]) {
          const keyPad = toCleanNonIndexed(new THREE.BoxGeometry(4.8, 0.005, 5.6));
          keyPad.translate(bx, -0.001, bz + endDir * (bD * 0.5 - 2.8));
          keyGeos.push(keyPad);

          // 3D Basketball stanchion pole, gooseneck arm, glass backboard & rim
          const hz = bz + endDir * (bD * 0.5 + 0.9);
          const stanchion = toCleanNonIndexed(new THREE.BoxGeometry(0.22, 3.35, 0.22));
          stanchion.translate(bx, 1.675, hz);
          frameGeos.push(stanchion);

          this.registry.registerCollider({
            id: `col_bball_stanchion_${Math.round(bx)}_${Math.round(hz)}`,
            zone,
            center: { x: bx, y: 1.7, z: hz },
            halfExtents: { x: 0.24, y: 1.7, z: 0.24 },
            yawRad: 0,
            layer: CollisionLayer.STRIKEABLE_PROP,
          });

          const arm = toCleanNonIndexed(new THREE.BoxGeometry(0.18, 0.18, 1.15));
          arm.translate(bx, 3.22, hz - endDir * 0.55);
          frameGeos.push(arm);

          const board = toCleanNonIndexed(new THREE.BoxGeometry(1.8, 1.05, 0.06));
          board.translate(bx, 3.15, hz - endDir * 1.12);
          canopyGeos.push(board);

          const rim = toCleanNonIndexed(new THREE.TorusGeometry(0.24, 0.025, 6, 14));
          rim.rotateX(Math.PI * 0.5);
          rim.translate(bx, 3.05, hz - endDir * 1.40);
          keyGeos.push(rim);
        }
      }
    }

    // 2 Regulation Tennis Courts (southern pair: rowOff = +34.0) with white baselines, service boxes & 3D nets!
    for (const colOff of [-20.0, 20.0]) {
      const tx = courtCx + colOff;
      const tz = courtCz + 34.0;
      const tW = 11.0;
      const tD = 23.8;
      addFlatStrip(tW, 0.10, tx, 0.001, tz - tD * 0.5);
      addFlatStrip(tW, 0.10, tx, 0.001, tz + tD * 0.5);
      addFlatStrip(0.10, tD, tx - tW * 0.5, 0.001, tz);
      addFlatStrip(0.10, tD, tx + tW * 0.5, 0.001, tz);
      addFlatStrip(tW * 0.75, 0.08, tx, 0.001, tz - 6.4);
      addFlatStrip(tW * 0.75, 0.08, tx, 0.001, tz + 6.4);
      addFlatStrip(0.08, 12.8, tx, 0.001, tz);

      // Tennis net & side posts
      for (const pxOff of [-tW * 0.5 - 0.45, tW * 0.5 + 0.45]) {
        const nPost = toCleanNonIndexed(new THREE.CylinderGeometry(0.06, 0.06, 1.08, 8));
        nPost.translate(tx + pxOff, 0.54, tz);
        frameGeos.push(nPost);

        this.registry.registerCollider({
          id: `col_tennis_post_${Math.round(tx + pxOff)}_${Math.round(tz)}`,
          zone,
          center: { x: tx + pxOff, y: 0.56, z: tz },
          halfExtents: { x: 0.16, y: 0.56, z: 0.16 },
          yawRad: 0,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
      }
      this.registry.registerCollider({
        id: `col_tennis_net_${Math.round(tx)}_${Math.round(tz)}`,
        zone,
        center: { x: tx, y: 0.52, z: tz },
        halfExtents: { x: tW * 0.5 + 0.35, y: 0.52, z: 0.10 },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
      const netBand = toCleanNonIndexed(new THREE.BoxGeometry(tW + 0.8, 0.92, 0.04));
      netBand.translate(tx, 0.52, tz);
      canopyGeos.push(netBand);
      addFlatStrip(tW + 0.85, 0.07, tx, 0.99, tz);
    }

    // Perimeter Granite Curb, 3.8m Sports Chain-Link Fence Posts/Rails (with open player gates),
    // 6 Dedicated 11m Court Floodlight Poles & Courtside Player Shelters!
    const halfCW = COURTS_SPEC.width * 0.5;
    const halfCD = COURTS_SPEC.depth * 0.5;
    // Granite court complex curb (flush at walk-in center gates)
    for (const s of [-1, 1]) {
      const cNS = toCleanNonIndexed(new THREE.BoxGeometry(COURTS_SPEC.width + 0.6, 0.028, 0.32));
      cNS.translate(courtCx, -0.002, courtCz + s * (halfCD + 0.16));
      standGeos.push(cNS);
      const cEW = toCleanNonIndexed(new THREE.BoxGeometry(0.32, 0.028, COURTS_SPEC.depth + 0.6));
      cEW.translate(courtCx + s * (halfCW + 0.16), -0.002, courtCz);
      standGeos.push(cEW);
    }
    // 3.8m Sports Fence Segments along East/West/North/South edges (leaving wide 12m walk-in openings at centers!)
    const fenceH = 3.8;
    let fenceRunSeq = 0;
    const addFenceRun = (x0: number, z0: number, x1: number, z1: number) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 2.0) return;
      const yaw = Math.atan2(-dz, dx);
      const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const posts = Math.max(2, Math.round(len / 4.2));
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        const p = toCleanNonIndexed(new THREE.CylinderGeometry(0.045, 0.05, fenceH, 6));
        p.translate(x0 + dx * t, fenceH * 0.5, z0 + dz * t);
        frameGeos.push(p);
      }
      for (const ry of [0.15, 1.9, fenceH - 0.06]) {
        const rail = toCleanNonIndexed(new THREE.BoxGeometry(len, 0.055, 0.055));
        rail.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((x0 + x1) * 0.5, ry, (z0 + z1) * 0.5), quat, new THREE.Vector3(1, 1, 1)));
        frameGeos.push(rail);
      }
      fenceRunSeq += 1;
      this.registry.registerCollider({
        id: `col_courts_fence_${fenceRunSeq}`,
        zone,
        center: { x: (x0 + x1) * 0.5, y: fenceH * 0.5, z: (z0 + z1) * 0.5 },
        halfExtents: { x: len * 0.5, y: fenceH * 0.5, z: 0.14 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    };
    for (const s of [-1, 1]) {
      const fx = courtCx + s * (halfCW - 0.3);
      addFenceRun(fx, courtCz - halfCD + 0.4, fx, courtCz - 7.0);
      addFenceRun(fx, courtCz + 7.0, fx, courtCz + halfCD - 0.4);
      const fz = courtCz + s * (halfCD - 0.3);
      addFenceRun(courtCx - halfCW + 0.4, fz, courtCx - 7.0, fz);
      addFenceRun(courtCx + 7.0, fz, courtCx + halfCW - 0.4, fz);
    }
    // 8 Dedicated 11m Court Floodlight Masts (strictly flanking fence sections, clear of zOff=0 center gate!)
    for (const zOff of [-45.0, -18.0, 18.0, 45.0]) {
      for (const s of [-1, 1]) {
        const lx = courtCx + s * (halfCW - 0.5);
        const lz = courtCz + zOff;
        const pole = toCleanNonIndexed(new THREE.CylinderGeometry(0.10, 0.16, 10.8, 8));
        pole.translate(lx, 5.4, lz);
        frameGeos.push(pole);
        const head = toCleanNonIndexed(new THREE.BoxGeometry(0.35, 0.55, 1.35));
        head.translate(lx - s * 0.35, 10.8, lz);
        frameGeos.push(head);
        const led = toCleanNonIndexed(new THREE.BoxGeometry(0.42, 0.42, 1.18));
        led.translate(lx - s * 0.38, 10.75, lz);
        floodBulbGeos.push(led);

        this.registry.registerCollider({
          id: `col_court_light_${Math.round(lx)}_${Math.round(lz)}`,
          zone,
          center: { x: lx, y: 3.0, z: lz },
          halfExtents: { x: 0.22, y: 3.0, z: 0.22 },
          yawRad: 0,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
      }
    }
    for (const zOff of [-36.0, -4.0, 34.0]) {
      // Center-aisle courtside player rest benches
      const benchSeat = toCleanNonIndexed(new THREE.BoxGeometry(0.55, 0.10, 3.4));
      benchSeat.translate(courtCx, 0.46, courtCz + zOff);
      standGeos.push(benchSeat);
      for (const lOff of [-1.3, 1.3]) {
        const leg = toCleanNonIndexed(new THREE.BoxGeometry(0.48, 0.44, 0.10));
        leg.translate(courtCx, 0.22, courtCz + zOff + lOff);
        frameGeos.push(leg);
      }
      this.registry.registerCollider({
        id: `col_court_bench_${Math.round(zOff)}`,
        zone,
        center: { x: courtCx, y: 0.45, z: courtCz + zOff },
        halfExtents: { x: 0.32, y: 0.45, z: 1.72 },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    this.addMergedMesh('SportsWhiteMarkings', lineGeos, this.arrowPaintMaterial, true, true);
    this.addMergedMesh('SportsGrandstandConcrete', standGeos, this.concreteWallMaterial, true, true);
    this.addMergedMesh('SportsSteelStructures', frameGeos, this.poleMaterial, true, true);
    this.addMergedMesh('SportsGlassBackboardsAndNets', canopyGeos, this.canopyGlassMaterial, false, false);
    this.addMergedMesh('SportsCourtKeyAprons', keyGeos, this.trackMaterial, false, true);
    this.addMergedMesh('StadiumFloodlightBanks', floodBulbGeos, this.bulbMaterial, false, false);
  }

  private buildGarageOrTunnel(
    spec: GarageRampSpec,
    floorGeos: THREE.BufferGeometry[],
    wallGeos: THREE.BufferGeometry[],
    frameGeos: THREE.BufferGeometry[],
    hazardGeos: THREE.BufferGeometry[],
    arrowGeos: THREE.BufferGeometry[],
    canopyGeos: THREE.BufferGeometry[],
    totemGeos: THREE.BufferGeometry[],
    clearanceGeos: THREE.BufferGeometry[],
    ledPositions: Array<{ x: number; y: number; z: number; yaw: number }>
  ): void {
    const dx = spec.endBottom.x - spec.startTop.x;
    const dz = spec.endBottom.z - spec.startTop.z;
    const len = Math.hypot(dx, dz);
    const yawRad = Math.atan2(-dz, dx);
    const cosT = Math.cos(yawRad);
    const sinT = Math.sin(yawRad);
    const cx = (spec.startTop.x + spec.endBottom.x) * 0.5;
    const cz = (spec.startTop.z + spec.endBottom.z) * 0.5;
    const zone = inferCampusZone(cx, cz);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);

    // Restrict tunnelBounds strictly to the covered underground bay / tunnel roofed region
    // so nearby surface roads (y = 0.01) are never darkened by diagonal ramp AABBs.
    if (spec.isTunnel) {
      const rampLen = 14.0;
      const flatLen = Math.max(10.0, len - rampLen * 2);
      const halfL = flatLen * 0.5;
      const halfW = spec.width * 0.5 + 0.8;
      const extX = Math.abs(cosT) * halfL + Math.abs(sinT) * halfW;
      const extZ = Math.abs(sinT) * halfL + Math.abs(cosT) * halfW;
      this.tunnelBounds.push({
        minX: cx - extX,
        maxX: cx + extX,
        minZ: cz - extZ,
        maxZ: cz + extZ,
        cx,
        cz,
      });
    } else {
      const bayCxT = spec.endBottom.x + 6.0 * cosT;
      const bayCzT = spec.endBottom.z - 6.0 * sinT;
      const halfL = 6.5;
      const halfW = spec.width * 0.5 + 1.2;
      const extX = Math.abs(cosT) * halfL + Math.abs(sinT) * halfW;
      const extZ = Math.abs(sinT) * halfL + Math.abs(cosT) * halfW;
      this.tunnelBounds.push({
        minX: bayCxT - extX,
        maxX: bayCxT + extX,
        minZ: bayCzT - extZ,
        maxZ: bayCzT + extZ,
        cx: bayCxT,
        cz: bayCzT,
      });
    }

    if (spec.isTunnel) {
      const rampLen = 14.0;
      const flatLen = Math.max(10.0, len - rampLen * 2);
      const slopeAngle = Math.atan2(-spec.bottomY, rampLen);
      const rampHyp = Math.hypot(rampLen, -spec.bottomY);

      const slopeCos = Math.cos(slopeAngle);
      const startMidFrac = (rampLen * 0.5) / len;
      const sx = spec.startTop.x + dx * startMidFrac;
      const sz = spec.startTop.z + dz * startMidFrac;
      const rDownQ = quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -slopeAngle));
      const rDownGeo = toCleanNonIndexed(new THREE.BoxGeometry(rampHyp, 0.24, spec.width));
      rDownGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(sx, spec.bottomY * 0.5 - 0.12 / slopeCos, sz), rDownQ, new THREE.Vector3(1, 1, 1)));
      floorGeos.push(rDownGeo);

      this.registry.registerCollider({
        id: `${spec.id}_ramp_in`,
        zone,
        center: { x: sx, y: spec.bottomY * 0.5, z: sz },
        halfExtents: { x: rampLen * 0.5, y: Math.abs(spec.bottomY) * 0.5, z: spec.width * 0.5 },
        yawRad,
        layer: CollisionLayer.GROUND,
        isRamp: true,
        rampSlopeAxis: 'x',
        rampSlopeDir: -1,
        rampMinY: spec.bottomY,
        rampMaxY: 0.0,
      });

      const fGeo = toCleanNonIndexed(new THREE.BoxGeometry(flatLen, 0.24, spec.width));
      fGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, spec.bottomY - 0.12, cz), quat, new THREE.Vector3(1, 1, 1)));
      floorGeos.push(fGeo);

      this.registry.registerCollider({
        id: `${spec.id}_floor`,
        zone,
        center: { x: cx, y: spec.bottomY - 0.15, z: cz },
        halfExtents: { x: flatLen * 0.5, y: 0.15, z: spec.width * 0.5 },
        yawRad,
        layer: CollisionLayer.GROUND,
      });

      const endMidFrac = 1.0 - (rampLen * 0.5) / len;
      const ex = spec.startTop.x + dx * endMidFrac;
      const ez = spec.startTop.z + dz * endMidFrac;
      const rUpQ = quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), slopeAngle));
      const rUpGeo = toCleanNonIndexed(new THREE.BoxGeometry(rampHyp, 0.24, spec.width));
      rUpGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(ex, spec.bottomY * 0.5 - 0.12 / slopeCos, ez), rUpQ, new THREE.Vector3(1, 1, 1)));
      floorGeos.push(rUpGeo);

      this.registry.registerCollider({
        id: `${spec.id}_ramp_out`,
        zone,
        center: { x: ex, y: spec.bottomY * 0.5, z: ez },
        halfExtents: { x: rampLen * 0.5, y: Math.abs(spec.bottomY) * 0.5, z: spec.width * 0.5 },
        yawRad,
        layer: CollisionLayer.GROUND,
        isRamp: true,
        rampSlopeAxis: 'x',
        rampSlopeDir: 1,
        rampMinY: spec.bottomY,
        rampMaxY: 0.0,
      });

      const roofGeo = toCleanNonIndexed(new THREE.BoxGeometry(flatLen, 0.3, spec.width + 2.4));
      roofGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, -0.15, cz), quat, new THREE.Vector3(1, 1, 1)));
      wallGeos.push(roofGeo);

      this.registry.registerCollider({
        id: `${spec.id}_roof_deck`,
        zone,
        center: { x: cx, y: -0.15, z: cz },
        halfExtents: { x: flatLen * 0.5, y: 0.15, z: (spec.width + 2.4) * 0.5 },
        yawRad,
        layer: CollisionLayer.GROUND,
      });

      for (const side of [-1, 1]) {
        const wx = cx + side * (spec.width * 0.5 + 0.35) * sinT;
        const wz = cz + side * (spec.width * 0.5 + 0.35) * cosT;
        const wGeo = toCleanNonIndexed(new THREE.BoxGeometry(len, 2.8, 0.5));
        wGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, spec.bottomY + 1.3, wz), quat, new THREE.Vector3(1, 1, 1)));
        wallGeos.push(wGeo);

        const hGeo = toCleanNonIndexed(new THREE.BoxGeometry(flatLen, 0.45, 0.56));
        hGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, spec.bottomY + 0.45, wz), quat, new THREE.Vector3(1, 1, 1)));
        hazardGeos.push(hGeo);
      }

      for (let k = -1; k <= 1; k++) {
        const lx = cx + k * 10 * cosT;
        const lz = cz - k * 10 * sinT;
        ledPositions.push({ x: lx, y: -0.45, z: lz, yaw: yawRad });
        this.garageLightAnchors.push({ x: lx, y: -0.6, z: lz });
      }
      return;
    }

    // Standard Underground Garage Ramp (0.0 -> -4.5m)
    const slopeAngle = Math.atan2(-spec.bottomY, len);
    const slopeCos = Math.cos(slopeAngle);
    const rampHyp = Math.hypot(len, -spec.bottomY);
    const rampQuat = quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -slopeAngle));

    const rampFloor = toCleanNonIndexed(new THREE.BoxGeometry(rampHyp, 0.24, spec.width));
    rampFloor.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, spec.bottomY * 0.5 - 0.12 / slopeCos, cz), rampQuat, new THREE.Vector3(1, 1, 1)));
    floorGeos.push(rampFloor);

    // Directional floor chevron arrows flush along the ramp surface
    for (const frac of [0.22, 0.5, 0.78]) {
      const ax = spec.startTop.x + dx * frac;
      const az = spec.startTop.z + dz * frac;
      const ay = spec.bottomY * frac + 0.004 / slopeCos;
      const arrow = toCleanNonIndexed(new THREE.BoxGeometry(1.4, 0.008, 0.45));
      arrow.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(ax, ay, az), rampQuat, new THREE.Vector3(1, 1, 1)));
      arrowGeos.push(arrow);
    }

    // Aligned GROUND ramp OBBCollider
    this.registry.registerCollider({
      id: `${spec.id}_ramp`,
      zone,
      center: { x: cx, y: spec.bottomY * 0.5, z: cz },
      halfExtents: { x: len * 0.5, y: Math.abs(spec.bottomY) * 0.5, z: spec.width * 0.5 },
      yawRad,
      layer: CollisionLayer.GROUND,
      isRamp: true,
      rampSlopeAxis: 'x',
      rampSlopeDir: -1,
      rampMinY: spec.bottomY,
      rampMaxY: 0.0,
    });

    // Retaining side walls, safety curbs & yellow-black hazard strips
    for (const side of [-1, 1]) {
      const sideOffset = spec.width * 0.5 + 0.3;
      const wx = cx + side * sideOffset * sinT;
      const wz = cz + side * sideOffset * cosT;
      const wall = toCleanNonIndexed(new THREE.BoxGeometry(len, 4.9, 0.5));
      wall.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, spec.bottomY * 0.5, wz), quat, new THREE.Vector3(1, 1, 1)));
      wallGeos.push(wall);

      // Surface safety coping along top of retaining wall
      const coping = toCleanNonIndexed(new THREE.BoxGeometry(len + 0.4, 0.14, 0.65));
      coping.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, 0.07, wz), quat, new THREE.Vector3(1, 1, 1)));
      frameGeos.push(coping);

      const stripe = toCleanNonIndexed(new THREE.BoxGeometry(rampHyp, 0.42, 0.56));
      stripe.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(wx, spec.bottomY * 0.5 + 0.42, wz), rampQuat, new THREE.Vector3(1, 1, 1)));
      hazardGeos.push(stripe);

      this.registry.registerCollider({
        id: `${spec.id}_wall_${side > 0 ? 'r' : 'l'}`,
        zone,
        center: { x: wx, y: spec.bottomY * 0.5 + 0.5, z: wz },
        halfExtents: { x: len * 0.5, y: 2.5, z: 0.3 },
        yawRad,
        layer: CollisionLayer.BUILDING,
      });
    }

    // Bottom parking bay (extends 12m past endBottom at y = -4.5m) with columns & ceiling LEDs
    const bayCx = spec.endBottom.x + 6.0 * cosT;
    const bayCz = spec.endBottom.z - 6.0 * sinT;
    const bayFloor = toCleanNonIndexed(new THREE.BoxGeometry(12.0, 0.24, spec.width + 2.4));
    bayFloor.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(bayCx, spec.bottomY - 0.12, bayCz), quat, new THREE.Vector3(1, 1, 1)));
    floorGeos.push(bayFloor);

    // Bay structural columns & side walls
    for (const side of [-1, 1]) {
      const baySideOffset = spec.width * 0.5 + 1.25;
      const bwx = bayCx + side * baySideOffset * sinT;
      const bwz = bayCz + side * baySideOffset * cosT;
      const bWall = toCleanNonIndexed(new THREE.BoxGeometry(12.2, 4.6, 0.45));
      bWall.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(bwx, spec.bottomY + 2.2, bwz), quat, new THREE.Vector3(1, 1, 1)));
      wallGeos.push(bWall);

      // Structural bay column with yellow-black guard base
      const col = toCleanNonIndexed(new THREE.BoxGeometry(0.55, 4.4, 0.55));
      const cwx = bayCx + side * (spec.width * 0.5 + 0.65) * sinT;
      const cwz = bayCz + side * (spec.width * 0.5 + 0.65) * cosT;
      col.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cwx, spec.bottomY + 2.2, cwz), quat, new THREE.Vector3(1, 1, 1)));
      wallGeos.push(col);

      const colGuard = toCleanNonIndexed(new THREE.BoxGeometry(0.62, 0.9, 0.62));
      colGuard.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cwx, spec.bottomY + 0.45, cwz), quat, new THREE.Vector3(1, 1, 1)));
      hazardGeos.push(colGuard);

      this.registry.registerCollider({
        id: `${spec.id}_bay_wall_${side > 0 ? 'r' : 'l'}`,
        zone,
        center: { x: bwx, y: spec.bottomY + 2.25, z: bwz },
        halfExtents: { x: 6.0, y: 2.25, z: 0.25 },
        yawRad,
        layer: CollisionLayer.BUILDING,
      });
    }

    // Bay back wall visual & collider
    const backWallX = spec.endBottom.x + 12.25 * cosT;
    const backWallZ = spec.endBottom.z - 12.25 * sinT;
    const backWallVis = toCleanNonIndexed(new THREE.BoxGeometry(0.45, 4.6, spec.width + 2.6));
    backWallVis.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(backWallX, spec.bottomY + 2.2, backWallZ), quat, new THREE.Vector3(1, 1, 1)));
    wallGeos.push(backWallVis);

    this.registry.registerCollider({
      id: `${spec.id}_bay_floor`,
      zone,
      center: { x: bayCx, y: spec.bottomY - 0.12, z: bayCz },
      halfExtents: { x: 6.0, y: 0.12, z: (spec.width + 2.0) * 0.5 },
      yawRad,
      layer: CollisionLayer.GROUND,
    });

    this.registry.registerCollider({
      id: `${spec.id}_bay_back_wall`,
      zone,
      center: { x: backWallX, y: spec.bottomY + 2.25, z: backWallZ },
      halfExtents: { x: 0.25, y: 2.25, z: (spec.width + 2.0) * 0.5 },
      yawRad,
      layer: CollisionLayer.BUILDING,
    });

    const bayRoof = toCleanNonIndexed(new THREE.BoxGeometry(14.0, 0.35, spec.width + 2.4));
    bayRoof.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(bayCx, -0.2, bayCz), quat, new THREE.Vector3(1, 1, 1)));
    wallGeos.push(bayRoof);

    this.registry.registerCollider({
      id: `${spec.id}_bay_roof`,
      zone,
      center: { x: bayCx, y: -0.175, z: bayCz },
      halfExtents: { x: 7.0, y: 0.175, z: (spec.width + 2.4) * 0.5 },
      yawRad,
      layer: CollisionLayer.GROUND,
    });

    // Fix D2: Open-sightline Steel & Glass Entrance Canopy (y = 3.6m) + Overhead Clearance Bar + Curb-side "P" Totem
    // (ZERO floating mint-green box in the ramp lane!)
    const canopyCx = spec.startTop.x + 4.8 * cosT;
    const canopyCz = spec.startTop.z - 4.8 * sinT;
    const canopy = toCleanNonIndexed(new THREE.BoxGeometry(9.6, 0.14, spec.width + 1.4));
    canopy.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(canopyCx, 3.65, canopyCz), quat, new THREE.Vector3(1, 1, 1)));
    canopyGeos.push(canopy);

    // Steel portal frame & canopy columns on the side curbs
    for (const side of [-1, 1]) {
      const postZOff = side * (spec.width * 0.5 + 0.48);
      for (const xOff of [0.8, 8.8]) {
        const px = spec.startTop.x + xOff * cosT + postZOff * sinT;
        const pz = spec.startTop.z - xOff * sinT + postZOff * cosT;
        const post = toCleanNonIndexed(new THREE.BoxGeometry(0.24, 3.7, 0.24));
        post.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(px, 1.85, pz), quat, new THREE.Vector3(1, 1, 1)));
        frameGeos.push(post);
      }
      const beam = toCleanNonIndexed(new THREE.BoxGeometry(9.6, 0.22, 0.26));
      const bx = canopyCx + postZOff * sinT;
      const bz = canopyCz + postZOff * cosT;
      beam.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(bx, 3.55, bz), quat, new THREE.Vector3(1, 1, 1)));
      frameGeos.push(beam);
    }

    // Overhead clearance bar at y = 3.25m (well above player/camera)
    const barX = spec.startTop.x + 0.8 * cosT;
    const barZ = spec.startTop.z - 0.8 * sinT;
    const clearBar = toCleanNonIndexed(new THREE.BoxGeometry(0.22, 0.44, spec.width + 0.4));
    clearBar.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(barX, 3.28, barZ), quat, new THREE.Vector3(1, 1, 1)));
    clearanceGeos.push(clearBar);

    // Curb-side "P" Totem Pylon (strictly offset onto the right curb, completely clear of ramp lane!)
    const totemOffZ = spec.width * 0.5 + 1.05;
    const tx = spec.startTop.x + 0.6 * cosT + totemOffZ * sinT;
    const tz = spec.startTop.z - 0.6 * sinT + totemOffZ * cosT;
    const totemBase = toCleanNonIndexed(new THREE.BoxGeometry(0.65, 2.7, 0.65));
    totemBase.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(tx, 1.35, tz), quat, new THREE.Vector3(1, 1, 1)));
    frameGeos.push(totemBase);

    const totemFace = toCleanNonIndexed(new THREE.BoxGeometry(0.7, 2.1, 0.52));
    totemFace.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(tx, 1.55, tz), quat, new THREE.Vector3(1, 1, 1)));
    totemGeos.push(totemFace);

    // Bright LED ceiling tubes & light pool anchors inside ramp mouth, mid-ramp & underground bay
    const entryLedX = spec.startTop.x + 5.5 * cosT;
    const entryLedZ = spec.startTop.z - 5.5 * sinT;
    const midLedX = spec.endBottom.x - 4.0 * cosT;
    const midLedZ = spec.endBottom.z + 4.0 * sinT;
    ledPositions.push({ x: entryLedX, y: 3.42, z: entryLedZ, yaw: yawRad });
    ledPositions.push({ x: midLedX, y: spec.bottomY + 3.2, z: midLedZ, yaw: yawRad });
    ledPositions.push({ x: bayCx, y: spec.bottomY + 3.4, z: bayCz, yaw: yawRad });
    this.garageLightAnchors.push({ x: midLedX, y: spec.bottomY + 2.8, z: midLedZ });
    this.garageLightAnchors.push({ x: bayCx, y: spec.bottomY + 2.8, z: bayCz });
  }

  private buildStreetLamps(lamps: readonly Vec3[]): void {
    if (lamps.length === 0) return;

    // Tapered base plinth + cylindrical pole + curved TubeGeometry gooseneck arm + luminaire head + HDR lens
    const baseGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.45, 8);
    const poleGeo = new THREE.CylinderGeometry(0.065, 0.12, 5.1, 8);
    const armCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 5.05, 0),
      new THREE.Vector3(0.42, 5.65, 0),
      new THREE.Vector3(1.12, 5.45, 0)
    );
    const armGeo = new THREE.TubeGeometry(armCurve, 6, 0.055, 6, false);
    const hoodGeo = new THREE.BoxGeometry(0.56, 0.10, 0.32);
    const bulbGeo = new THREE.BoxGeometry(0.46, 0.08, 0.24);

    const baseInst = new THREE.InstancedMesh(baseGeo, this.bridgeDeckMaterial, lamps.length);
    baseInst.name = 'StreetLampBases';
    const poleInst = new THREE.InstancedMesh(poleGeo, this.poleMaterial, lamps.length);
    poleInst.name = 'StreetLampPoles';
    const armInst = new THREE.InstancedMesh(armGeo, this.poleMaterial, lamps.length);
    armInst.name = 'StreetLampArms';
    const hoodInst = new THREE.InstancedMesh(hoodGeo, this.poleMaterial, lamps.length);
    hoodInst.name = 'StreetLampHoods';
    const bulbInst = new THREE.InstancedMesh(bulbGeo, this.bulbMaterial, lamps.length);
    bulbInst.name = 'StreetLampBulbs';

    const dummy = new THREE.Object3D();
    lamps.forEach((p, idx) => {
      // Orient every streetlamp gooseneck arm perpendicular to and overhanging the nearest roadway!
      let bestDist2 = Infinity;
      let targetX = p.x + 1.0;
      let targetZ = p.z;
      for (const road of CAMPUS_ROADS) {
        for (let s = 0; s < road.points.length - 1; s++) {
          const [ax, az] = road.points[s];
          const [bx, bz] = road.points[s + 1];
          const vx = bx - ax;
          const vz = bz - az;
          const len2 = vx * vx + vz * vz;
          if (len2 < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.z - az) * vz) / len2));
          const cx = ax + vx * t;
          const cz = az + vz * t;
          const d2 = (cx - p.x) * (cx - p.x) + (cz - p.z) * (cz - p.z);
          if (d2 < bestDist2 && d2 > 0.25) {
            bestDist2 = d2;
            targetX = cx;
            targetZ = cz;
          }
        }
      }
      const lampYaw = Math.atan2(-(targetZ - p.z), targetX - p.x);
      const cosY = Math.cos(lampYaw);
      const sinY = Math.sin(lampYaw);

      dummy.position.set(p.x, 0.225, p.z);
      dummy.rotation.set(0, lampYaw, 0);
      dummy.updateMatrix();
      baseInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 2.75, p.z);
      dummy.updateMatrix();
      poleInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 0, p.z);
      dummy.updateMatrix();
      armInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + 1.12 * cosY, 5.47, p.z - 1.12 * sinY);
      dummy.updateMatrix();
      hoodInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + 1.12 * cosY, 5.40, p.z - 1.12 * sinY);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(idx, dummy.matrix);
    });

    baseInst.instanceMatrix.needsUpdate = true;
    poleInst.instanceMatrix.needsUpdate = true;
    armInst.instanceMatrix.needsUpdate = true;
    hoodInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;

    this.group.add(baseInst);
    this.group.add(poleInst);
    this.group.add(armInst);
    this.group.add(hoodInst);
    this.group.add(bulbInst);
  }

  update(_dt: number, timeState: TimeOfDayState, playerPos: Vec3): void {
    updateRoadLampUniforms(playerPos, STREET_LAMP_POSITIONS);

    const m = timeState.minutes;
    const lampsOn = m >= 17 * 60 + 45 || m < 6 * 60 + 15;
    this.bulbMaterial.emissiveIntensity = lampsOn ? 2.4 : 0.0;
    this.totemSignMaterial.emissiveIntensity = lampsOn ? 1.4 : 0.55;

    if (this.tunnelBounds.length > 4) {
      for (let k = 0; k < 4; k++) {
        this.topTunnelIndices[k] = -1;
        this.topTunnelDists[k] = Infinity;
      }
      for (let i = 0; i < this.tunnelBounds.length; i++) {
        const b = this.tunnelBounds[i];
        const dx = b.cx - playerPos.x;
        const dz = b.cz - playerPos.z;
        const d2 = dx * dx + dz * dz;
        for (let k = 0; k < 4; k++) {
          if (d2 < this.topTunnelDists[k]) {
            for (let s = 3; s > k; s--) {
              this.topTunnelDists[s] = this.topTunnelDists[s - 1];
              this.topTunnelIndices[s] = this.topTunnelIndices[s - 1];
            }
            this.topTunnelDists[k] = d2;
            this.topTunnelIndices[k] = i;
            break;
          }
        }
      }
      for (let k = 0; k < 4; k++) {
        const idx = this.topTunnelIndices[k];
        if (idx >= 0) {
          const b = this.tunnelBounds[idx];
          const out = this.activeTunnelBoundsScratch[k];
          out.minX = b.minX;
          out.maxX = b.maxX;
          out.minZ = b.minZ;
          out.maxZ = b.maxZ;
        }
      }
      setRoadTunnelBounds(this.activeTunnelBoundsScratch);
    }

    const maxDistSq = 60 * 60;
    for (let k = 0; k < 4; k++) {
      this.topLightIndices[k] = -1;
      this.topLightDists[k] = Infinity;
    }
    for (let i = 0; i < this.garageLightAnchors.length; i++) {
      const a = this.garageLightAnchors[i];
      const dx = a.x - playerPos.x;
      const dz = a.z - playerPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > maxDistSq) continue;
      for (let k = 0; k < 4; k++) {
        if (d2 < this.topLightDists[k]) {
          for (let s = 3; s > k; s--) {
            this.topLightDists[s] = this.topLightDists[s - 1];
            this.topLightIndices[s] = this.topLightIndices[s - 1];
          }
          this.topLightDists[k] = d2;
          this.topLightIndices[k] = i;
          break;
        }
      }
    }

    for (let i = 0; i < this.lightPool.length; i++) {
      const light = this.lightPool[i];
      const idx = this.topLightIndices[i];
      if (idx >= 0) {
        const a = this.garageLightAnchors[idx];
        light.position.set(a.x, a.y, a.z);
        light.intensity = lampsOn ? 4.0 : 2.8;
      } else {
        light.intensity = 0;
      }
    }
  }

  getBridgeCount(): number {
    return this.bridgeCount;
  }

  getGarageRampCount(): number {
    return this.garageRampCount;
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry.dispose();
      }
    });
    for (const mat of this.allMaterials) {
      mat.dispose();
    }
    for (const tex of this.allTextures) {
      tex.dispose();
    }
  }
}
