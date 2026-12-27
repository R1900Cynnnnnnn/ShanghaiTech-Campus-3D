import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  createCelMaterial,
  type GlobalArtUniforms,
} from '../engine';
import {
  CAMPUS_BENCHES,
  CAMPUS_FLOWERBEDS,
  CAMPUS_TURF_QUADS,
  degToRad,
  FOUNTAIN_PLAZA_CENTER,
  FOUNTAIN_PLAZA_RADIUS,
  GREAT_LAWN_POLYGON,
  libraryLocalToWorld,
  LIBRARY_ROTATION_DEG,
} from '../data/campusMapData';
import { CAMPUS_NAV_NODES } from '../data/npcSchedules';
import {
  CollisionLayer,
  type BuildingSpec,
  type BuildingStylePreset,
  type CampusZoneId,
  type InteractableSpec,
  type OBBCollider,
} from '../types/campus';

type MaterialKey =
  | 'brick'
  | 'stone'
  | 'bronze'
  | 'glass'
  | 'glassSky'
  | 'libraryGrc'
  | 'bamboo'
  | 'steel'
  | 'canteen'
  | 'dormHigh'
  | 'gymRoof'
  | 'lawn'
  | 'plazaGranite'
  | 'fountainWater'
  | 'towerLed'
  | 'flowerPink'
  | 'flowerGold';

const SHARED_BATCH_MATS = new Set<MaterialKey>([
  'lawn',
  'plazaGranite',
  'flowerPink',
  'flowerGold',
  'fountainWater',
  'towerLed',
  'gymRoof',
  'bamboo',
  'steel',
  'canteen',
]);

const GLASS_ATRIUM_SCHOOLS = new Set(['SPST_1', 'SPST_5', 'SIST_1', 'SIST_2', 'SLST_L', 'BME_1']);

const SIGN_BUILDINGS = new Set([
  'SIST_1',
  'SIST_2',
  'SPST_1',
  'SPST_5',
  'SLST_L',
  'IHUMAN_Y',
  'SEM_MAIN',
  'SCA_W1',
  'SCA_S',
  'HISTORY_MUSEUM',
  'BME_1',
  'TEACH_CENTER',
  'ADMIN_CENTER',
  'CANTEEN_1',
  'CANTEEN_2',
  'CANTEEN_3',
  'SERVICE_H1',
  'INNOV_H2',
  'STUDENT_ACT',
  'DORM_8',
  'DORM_9',
  'DORM_10',
  'CONF_CENTER',
]);

interface WingDef {
  cx: number;
  cz: number;
  w: number;
  d: number;
  h: number;
  rotDeg: number;
}

const CONCAVE_WING_MAP: Record<string, WingDef[]> = {
  SPST_5: [
    { cx: -124.5, cz: -52.5, w: 22.0, d: 56.0, h: 22.0, rotDeg: -156.5 },
    { cx: -107.0, cz: -17.5, w: 72.0, d: 21.0, h: 22.0, rotDeg: 23.5 },
  ],
  SIST_1: [
    { cx: -1.5, cz: -85.0, w: 22.0, d: 88.0, h: 22.0, rotDeg: 13.0 },
    { cx: 79.0, cz: -55.5, w: 150.0, d: 22.0, h: 22.0, rotDeg: 2.0 },
    { cx: 57.5, cz: -89.0, w: 48.0, d: 24.0, h: 22.0, rotDeg: 5.0 },
  ],
  SLST_L: [
    { cx: -33.0, cz: -315.0, w: 27.0, d: 132.0, h: 22.0, rotDeg: 11.0 },
    { cx: 53.0, cz: -269.0, w: 158.0, d: 25.0, h: 22.0, rotDeg: 10.6 },
  ],
  IHUMAN_Y: [
    { cx: 29.0, cz: -347.0, w: 58.0, d: 24.0, h: 22.0, rotDeg: 13.0 },
    { cx: 83.0, cz: -372.0, w: 24.0, d: 64.0, h: 22.0, rotDeg: -28.0 },
    { cx: 84.0, cz: -336.0, w: 52.0, d: 24.0, h: 22.0, rotDeg: -36.0 },
  ],
  ADMIN_CENTER: [
    { cx: -39.0, cz: 164.0, w: 58.0, d: 24.0, h: 18.0, rotDeg: 22.0 },
    { cx: -90.0, cz: 191.0, w: 58.0, d: 24.0, h: 18.0, rotDeg: 26.0 },
  ],
  TEACH_CENTER: [
    { cx: 80.0, cz: 139.0, w: 55.0, d: 26.0, h: 18.0, rotDeg: -2.0 },
    { cx: 134.0, cz: 144.0, w: 58.0, d: 26.0, h: 18.0, rotDeg: -8.0 },
  ],
  GYMNASIUM: [
    { cx: 382.4, cz: 36.6, w: 80.0, d: 48.0, h: 20.0, rotDeg: -14.2 },
  ],
};

const LANDMARK_FACILITY_MAP: Record<string, { landmarkId: string; radius: number }> = {
  SERVICE_H1: { landmarkId: 'service_center', radius: 3.4 },
  CANTEEN_1: { landmarkId: 'canteen_1', radius: 3.4 },
  CANTEEN_2: { landmarkId: 'canteen_2', radius: 3.4 },
  CANTEEN_3: { landmarkId: 'canteen_3', radius: 3.4 },
  OBS_TOWER: { landmarkId: 'tower', radius: 3.8 },
  ADMIN_CENTER: { landmarkId: 'admin_center', radius: 3.4 },
  TEACH_CENTER: { landmarkId: 'teaching_center', radius: 3.4 },
  SIST_1: { landmarkId: 'sist', radius: 3.4 },
  SPST_5: { landmarkId: 'spst', radius: 3.4 },
  SLST_L: { landmarkId: 'slst', radius: 3.4 },
  SEM_MAIN: { landmarkId: 'sem', radius: 3.4 },
  SCA_W1: { landmarkId: 'sca', radius: 3.4 },
  BME_1: { landmarkId: 'bme', radius: 3.4 },
  CONF_CENTER: { landmarkId: 'intl_center', radius: 3.6 },
  GYMNASIUM: { landmarkId: 'gym', radius: 3.6 },
};

function toCleanNonIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  if (!nonIdx.getAttribute('normal')) {
    nonIdx.computeVertexNormals();
  }
  if (!nonIdx.getAttribute('uv')) {
    const count = nonIdx.getAttribute('position').count;
    nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const attrName of Object.keys(nonIdx.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      nonIdx.deleteAttribute(attrName);
    }
  }
  return nonIdx;
}

function createTransformedBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotYRad: number
): THREE.BufferGeometry {
  const geo = toCleanNonIndexed(new THREE.BoxGeometry(w, h, d));
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotYRad);
  mat.compose(new THREE.Vector3(x, y, z), quat, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return geo;
}

function createBoxWithEuler(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotX: number,
  rotY: number,
  rotZ: number
): THREE.BufferGeometry {
  const geo = toCleanNonIndexed(new THREE.BoxGeometry(w, h, d));
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
  mat.compose(new THREE.Vector3(x, y, z), quat, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return geo;
}

function createBeamBetween(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  thicknessX: number,
  thicknessZ: number
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  if (len < 1e-4) {
    return toCleanNonIndexed(new THREE.BoxGeometry(0.1, 0.1, 0.1));
  }
  const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  const geo = toCleanNonIndexed(new THREE.BoxGeometry(thicknessX, len, thicknessZ));
  geo.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
  return geo;
}

/**
 * Creates a slanted/battered wedge cornice ring (chamfered roof parapet) around a rectangular building.
 */
function createSlantedBoxCornice(
  w: number,
  d: number,
  baseY: number,
  height: number,
  overhang: number,
  cx: number,
  cz: number,
  yawRad: number
): THREE.BufferGeometry {
  const hw0 = w * 0.5 + 0.15;
  const hd0 = d * 0.5 + 0.15;
  const hw1 = hw0 + overhang;
  const hd1 = hd0 + overhang;
  const y0 = baseY;
  const y1 = baseY + height;

  const b: Array<[number, number, number]> = [
    [-hw0, y0, -hd0],
    [hw0, y0, -hd0],
    [hw0, y0, hd0],
    [-hw0, y0, hd0],
  ];
  const t: Array<[number, number, number]> = [
    [-hw1, y1, -hd1],
    [hw1, y1, -hd1],
    [hw1, y1, hd1],
    [-hw1, y1, hd1],
  ];

  const pos: number[] = [];
  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number]
  ) => {
    pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  };

  // 4 slanted outer faces + top cap + bottom soffit
  for (let i = 0; i < 4; i++) {
    const ni = (i + 1) % 4;
    pushQuad(b[i], b[ni], t[ni], t[i]);
  }
  pushQuad(t[0], t[1], t[2], t[3]);
  pushQuad(b[3], b[2], b[1], b[0]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const count = geo.getAttribute('position').count;
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));

  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, 0, cz), quat, new THREE.Vector3(1, 1, 1)));
  return geo;
}

/**
 * Clean 2D polygon offset (>0 expands outward, <0 insets inward).
 * Uses safe miter clamping so sharp corners never self-intersect.
 */
function offsetPolygon2D(polygon: Array<[number, number]>, offsetDist: number): Array<[number, number]> {
  const n = polygon.length;
  if (n < 3 || Math.abs(offsetDist) < 1e-4) return polygon.map(([x, z]) => [x, z]);

  // Compute signed area in XZ
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = polygon[i];
    const [x1, z1] = polygon[(i + 1) % n];
    area2 += x0 * z1 - x1 * z0;
  }
  // If area2 > 0 in (x, z), outward right-hand normal of edge (dx, dz) is (dz, -dx)
  const sign = area2 >= 0 ? 1 : -1;

  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const [px, pz] = polygon[(i - 1 + n) % n];
    const [cx, cz] = polygon[i];
    const [nx, nz] = polygon[(i + 1) % n];

    let e1x = cx - px;
    let e1z = cz - pz;
    const l1 = Math.hypot(e1x, e1z) || 1;
    e1x /= l1;
    e1z /= l1;

    let e2x = nx - cx;
    let e2z = nz - cz;
    const l2 = Math.hypot(e2x, e2z) || 1;
    e2x /= l2;
    e2z /= l2;

    // Outward normals
    const n1x = e1z * sign;
    const n1z = -e1x * sign;
    const n2x = e2z * sign;
    const n2z = -e2x * sign;

    let bx = n1x + n2x;
    let bz = n1z + n2z;
    const bLen = Math.hypot(bx, bz);
    if (bLen < 1e-4) {
      out.push([cx + n1x * offsetDist, cz + n1z * offsetDist]);
    } else {
      bx /= bLen;
      bz /= bLen;
      const cosHalf = Math.max(0.45, bx * n1x + bz * n1z);
      const miter = Math.min(Math.abs(offsetDist) * 1.8, Math.abs(offsetDist) / cosHalf) * Math.sign(offsetDist);
      out.push([cx + bx * miter, cz + bz * miter]);
    }
  }
  return out;
}

/**
 * Guaranteed non-negative bevel ExtrudeGeometry helper (D1 compliant: zero negative bevels).
 */
function createExtrudedPolygonGeo(
  polygon: Array<[number, number]>,
  height: number,
  bevelSize = 0.04,
  baseY = 0
): THREE.BufferGeometry {
  const safeBevel = Math.max(0, bevelSize);
  const shape = new THREE.Shape();
  if (polygon.length > 0) {
    shape.moveTo(polygon[0][0], -polygon[0][1]);
    for (let i = 1; i < polygon.length; i++) {
      shape.lineTo(polygon[i][0], -polygon[i][1]);
    }
    shape.closePath();
  }
  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.04, height),
    bevelEnabled: safeBevel > 0.005,
    bevelThickness: safeBevel,
    bevelSize: safeBevel,
    bevelSegments: 1,
    curveSegments: 4,
  });
  extrude.rotateX(-Math.PI / 2);
  if (baseY !== 0) {
    extrude.translate(0, baseY, 0);
  }
  return toCleanNonIndexed(extrude);
}

function createFlatPolygonGeo(
  polygon: Array<[number, number]>,
  elevationY = 0.002
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  if (polygon.length > 0) {
    shape.moveTo(polygon[0][0], -polygon[0][1]);
    for (let i = 1; i < polygon.length; i++) {
      shape.lineTo(polygon[i][0], -polygon[i][1]);
    }
    shape.closePath();
  }
  const flat = new THREE.ShapeGeometry(shape, 4);
  flat.rotateX(-Math.PI / 2);
  if (elevationY !== 0) {
    flat.translate(0, elevationY, 0);
  }
  return toCleanNonIndexed(flat);
}

export class BuildingBuilder {
  private readonly group = new THREE.Group();
  private readonly dynamicGroup = new THREE.Group();
  private readonly materials: Record<MaterialKey, THREE.MeshStandardMaterial>;
  private readonly batches = new Map<string, { zone: string; matKey: MaterialKey; geos: THREE.BufferGeometry[] }>();
  private readonly builtBuildingIds = new Set<string>();
  private readonly dynamicMeshes: THREE.Mesh[] = [];
  private readonly signDisposables: Array<THREE.Material | THREE.Texture> = [];
  private readonly pendingSigns: Array<{
    titleZh: string;
    subtitleEn: string;
    wx: number;
    wy: number;
    wz: number;
    faceYawRad: number;
    width: number;
    height: number;
  }> = [];

  constructor(
    private readonly registry: CampusRegistry,
    private readonly uniforms: GlobalArtUniforms
  ) {
    this.group.name = 'CampusBuildingsGroup';
    this.dynamicGroup.name = 'CampusDynamicBuildingsGroup';
    this.group.add(this.dynamicGroup);

    this.materials = {
      brick: createCelMaterial({
        color: '#9E2F2C',
        shadowTint: '#4D1E38',
        specMask: 0.08,
        gridScale: 0.42,
        gridColor: '#7B2321',
        pbrKind: 'brick',
        normalScale: 0.78,
        uniforms: this.uniforms,
      }),
      stone: createCelMaterial({
        color: '#E8E0D1',
        shadowTint: '#7F84A4',
        specMask: 0.14,
        gridScale: 0.25,
        gridColor: '#CFC5B3',
        pbrKind: 'stone',
        normalScale: 0.55,
        uniforms: this.uniforms,
      }),
      bronze: createCelMaterial({
        color: '#2A2F38',
        shadowTint: '#151924',
        specMask: 0.68,
        gridScale: 0.22,
        gridColor: '#1E222B',
        pbrKind: 'bronze',
        normalScale: 0.45,
        uniforms: this.uniforms,
      }),
      glass: createCelMaterial({
        color: '#234F69',
        shadowTint: '#162844',
        specMask: 0.92,
        isGlass: true,
        interiorDepth: 1.0,
        gridScale: 0.48,
        gridColor: '#1B3042',
        emissiveColor: '#F8C471',
        emissiveIntensity: 1.48,
        nightEmissive: true,
        uniforms: this.uniforms,
      }),
      glassSky: createCelMaterial({
        color: '#4A8BAE',
        shadowTint: '#1E3556',
        specMask: 0.92,
        isGlass: true,
        interiorDepth: 1.0,
        gridScale: 0.44,
        gridColor: '#316280',
        emissiveColor: '#FFE29A',
        emissiveIntensity: 1.48,
        nightEmissive: true,
        uniforms: this.uniforms,
      }),
      libraryGrc: createCelMaterial({
        color: '#F0ECE3',
        shadowTint: '#848CAD',
        specMask: 0.32,
        gridScale: 0.24,
        gridColor: '#D6D0C5',
        pbrKind: 'libraryGrc',
        normalScale: 0.52,
        uniforms: this.uniforms,
      }),
      bamboo: createCelMaterial({
        color: '#C5935D',
        shadowTint: '#6F4F3E',
        specMask: 0.18,
        gridScale: 0.55,
        gridColor: '#9E7245',
        pbrKind: 'bamboo',
        normalScale: 0.62,
        uniforms: this.uniforms,
      }),
      steel: createCelMaterial({
        color: '#4E5866',
        shadowTint: '#252E42',
        specMask: 0.85,
        gridScale: 0.3,
        gridColor: '#363F4D',
        pbrKind: 'bronze',
        normalScale: 0.35,
        uniforms: this.uniforms,
      }),
      canteen: createCelMaterial({
        color: '#D87D56',
        shadowTint: '#6A3854',
        specMask: 0.16,
        gridScale: 0.3,
        gridColor: '#B55B3A',
        pbrKind: 'stone',
        normalScale: 0.42,
        emissiveColor: '#FFC978',
        emissiveIntensity: 0.35,
        nightEmissive: true,
        uniforms: this.uniforms,
      }),
      dormHigh: createCelMaterial({
        color: '#DFD2C0',
        shadowTint: '#7A7C9E',
        specMask: 0.14,
        gridScale: 0.36,
        gridColor: '#C2B3A0',
        pbrKind: 'stone',
        normalScale: 0.42,
        emissiveColor: '#FFD68A',
        emissiveIntensity: 0.30,
        nightEmissive: true,
        uniforms: this.uniforms,
      }),
      gymRoof: createCelMaterial({
        color: '#E6ECF2',
        shadowTint: '#7585A6',
        specMask: 0.68,
        gridScale: 0.2,
        gridColor: '#C4CEDB',
        pbrKind: 'bronze',
        normalScale: 0.22,
        uniforms: this.uniforms,
      }),
      lawn: createCelMaterial({
        color: '#56A343',
        shadowTint: '#2D664B',
        specMask: 0.02,
        translucency: 0.45,
        pbrKind: 'turf',
        normalScale: 0.55,
        uniforms: this.uniforms,
      }),
      plazaGranite: createCelMaterial({
        color: '#D8CFC1',
        shadowTint: '#7D8099',
        specMask: 0.16,
        gridScale: 1.1,
        gridColor: '#B9B0A0',
        pbrKind: 'plazaGranite',
        normalScale: 0.55,
        uniforms: this.uniforms,
      }),
      fountainWater: createCelMaterial({
        color: '#56C5C5',
        shadowTint: '#1B4366',
        specMask: 0.92,
        isGlass: true,
        uniforms: this.uniforms,
      }),
      towerLed: createCelMaterial({
        color: '#FFE099',
        shadowTint: '#B37A3E',
        specMask: 0.5,
        emissiveColor: '#FFC255',
        emissiveIntensity: 2.2,
        nightEmissive: true,
        uniforms: this.uniforms,
      }),
      flowerPink: createCelMaterial({
        color: '#F28FB0',
        shadowTint: '#A34A74',
        specMask: 0.08,
        translucency: 0.4,
        uniforms: this.uniforms,
      }),
      flowerGold: createCelMaterial({
        color: '#F5B041',
        shadowTint: '#9C5E22',
        specMask: 0.08,
        translucency: 0.35,
        uniforms: this.uniforms,
      }),
    };
  }

  build(buildings: readonly BuildingSpec[]): THREE.Group {
    for (const spec of buildings) {
      if (this.builtBuildingIds.has(spec.id)) continue;
      this.builtBuildingIds.add(spec.id);
      this.enqueueBuildingGeometry(spec, false);
      this.registerBuildingColliders(spec);
      this.registerBuildingPlaque(spec);
    }

    // Landscaped Great Lawn, Campus Quads, Flowerbeds, Benches, Bike Racks & Fountain Plaza
    this.buildGreatLawnAndFountain();
    this.buildCuratedQuadsAndFurniture();
    this.flushSignAtlas();

    // Merge static geometries per (zone, materialKey) to keep draw calls well within <= 220
    for (const batch of this.batches.values()) {
      if (batch.geos.length === 0) continue;
      const merged = mergeGeometries(batch.geos, false);
      for (const g of batch.geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, this.materials[batch.matKey]);
      mesh.name = `ZoneStatic_${batch.zone}_${batch.matKey}`;
      mesh.castShadow = batch.matKey !== 'lawn' && batch.matKey !== 'plazaGranite';
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.batches.clear();

    return this.group;
  }

  addBuilding(spec: BuildingSpec): void {
    if (this.builtBuildingIds.has(spec.id)) return;
    this.builtBuildingIds.add(spec.id);

    const tempBatches = new Map<MaterialKey, THREE.BufferGeometry[]>();
    const localCollector = (
      _zone: CampusZoneId,
      matKey: MaterialKey,
      geo: THREE.BufferGeometry
    ) => {
      let arr = tempBatches.get(matKey);
      if (!arr) {
        arr = [];
        tempBatches.set(matKey, arr);
      }
      arr.push(geo);
    };

    this.overridePush = localCollector;
    this.enqueueBuildingGeometry(spec, true);
    this.overridePush = null;

    for (const [matKey, geos] of tempBatches.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, this.materials[matKey]);
      mesh.name = `DynamicBuilding_${spec.id}_${matKey}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.dynamicGroup.add(mesh);
      this.dynamicMeshes.push(mesh);
    }

    this.registerBuildingColliders(spec);
    this.registerBuildingPlaque(spec);
  }

  private overridePush: ((zone: CampusZoneId, matKey: MaterialKey, geo: THREE.BufferGeometry) => void) | null = null;
  private activeScopeOverride: string | null = null;

  private pushGeo(zone: CampusZoneId, matKey: MaterialKey, geo: THREE.BufferGeometry): void {
    if (this.overridePush) {
      this.overridePush(zone, matKey, geo);
      return;
    }
    let batchScope: string;
    if (SHARED_BATCH_MATS.has(matKey)) {
      batchScope = 'shared';
    } else if (this.activeScopeOverride) {
      batchScope = this.activeScopeOverride;
    } else if (zone === 'teaching_west' || zone === 'library_central' || zone === 'north_research') {
      batchScope = 'west';
    } else {
      batchScope = 'east';
    }
    const key = `${batchScope}:${matKey}`;
    let batch = this.batches.get(key);
    if (!batch) {
      batch = { zone: batchScope, matKey, geos: [] };
      this.batches.set(key, batch);
    }
    batch.geos.push(geo);
  }

  private getPresetMaterials(preset: BuildingStylePreset): {
    wall: MaterialKey;
    trim: MaterialKey;
    eave: MaterialKey;
    window: MaterialKey;
  } {
    switch (preset) {
      case 'brick_academic':
        return { wall: 'brick', trim: 'stone', eave: 'bronze', window: 'glass' };
      case 'glass_lab':
        return { wall: 'stone', trim: 'bronze', eave: 'bronze', window: 'glassSky' };
      case 'library_grc':
        return { wall: 'libraryGrc', trim: 'bamboo', eave: 'bronze', window: 'glassSky' };
      case 'tower_steel':
        return { wall: 'steel', trim: 'libraryGrc', eave: 'bronze', window: 'glassSky' };
      case 'canteen_warm':
        return { wall: 'canteen', trim: 'stone', eave: 'bronze', window: 'glass' };
      case 'dorm_high':
        return { wall: 'dormHigh', trim: 'brick', eave: 'bronze', window: 'glass' };
      case 'dorm_mid':
        return { wall: 'stone', trim: 'brick', eave: 'bronze', window: 'glass' };
      case 'gym_fish':
        return { wall: 'gymRoof', trim: 'steel', eave: 'bronze', window: 'glassSky' };
      case 'gallery_canopy':
        return { wall: 'bamboo', trim: 'bronze', eave: 'bronze', window: 'glassSky' };
    }
  }

  private enqueueBuildingGeometry(spec: BuildingSpec, _isDynamic: boolean): void {
    if (spec.id === 'OBS_TOWER') {
      this.buildObservationTower(spec);
      return;
    }

    if (spec.id === 'SEM_ROTUNDA') {
      this.buildSemRotunda(spec);
      return;
    }

    if (spec.stylePreset === 'gallery_canopy') {
      this.buildWarmGallery(spec);
      return;
    }

    if (spec.hasEnterableInterior) {
      // C3: Always-visible Library 1F-5F exterior double-wall glass, GRC colonnade, timber louvers & soffit ring
      this.activeScopeOverride = 'library_shell';
      this.buildLibraryDecorativeExterior(spec);
      this.activeScopeOverride = null;
      return;
    }

    if (spec.polygon && spec.polygon.length >= 3) {
      this.buildPolygonalBuilding(spec);
      return;
    }

    this.buildStyledRectBuilding(spec);
  }

  /**
   * MRY + ECADI Rectangular Architectural Massing (zero coplanar overlap, >=0.28m recessed glazing)
   */
  private buildStyledRectBuilding(spec: BuildingSpec): void {
    const [w, d, h] = spec.size;
    const { x: cx, z: cz } = spec.center;
    const yaw = degToRad(spec.rotationYDeg);
    const cosT = Math.cos(yaw);
    const sinT = Math.sin(yaw);
    const mats = this.getPresetMaterials(spec.stylePreset);
    const zone = spec.zone;

    const toWorld = (lx: number, lz: number): [number, number] => [
      cx + lx * cosT + lz * sinT,
      cz - lx * sinT + lz * cosT,
    ];

    // 1. Limestone / stone plinth base (0..0.85m)
    const plinthH = 0.85;
    this.pushGeo(zone, mats.trim, createTransformedBox(w + 0.5, plinthH, d + 0.5, cx, plinthH * 0.5, cz, yaw));

    const floors = spec.floors ?? Math.max(1, Math.round(h / 4.2));
    const bodyH = Math.max(2.4, h - plinthH - 0.65);
    const floorH = bodyH / floors;

    const isBrick = spec.stylePreset === 'brick_academic';
    const isLab = spec.stylePreset === 'glass_lab';
    const isDorm = spec.stylePreset === 'dorm_mid' || spec.stylePreset === 'dorm_high';
    const isCanteen = spec.stylePreset === 'canteen_warm';

    // Upper-tier cantilever for MRY brick_academic & canteen_warm silhouettes
    const cantileverStart = isBrick && floors >= 3 ? floors - 1 : -1;

    // 2. Recessed curtain-glass structural core (>= 0.32m inset behind outer piers/spandrels -> zero z-fighting)
    const glassInset = 0.70; // 0.35m per face
    if (cantileverStart > 0) {
      const lowerH = cantileverStart * floorH;
      const upperH = (floors - cantileverStart) * floorH;
      this.pushGeo(
        zone,
        mats.window,
        createTransformedBox(Math.max(1.2, w - glassInset), lowerH, Math.max(1.2, d - glassInset), cx, plinthH + lowerH * 0.5, cz, yaw)
      );
      this.pushGeo(
        zone,
        mats.window,
        createTransformedBox(w + 0.78, upperH, d + 0.78, cx, plinthH + lowerH + upperH * 0.5, cz, yaw)
      );
    } else {
      this.pushGeo(
        zone,
        mats.window,
        createTransformedBox(Math.max(1.2, w - glassInset), bodyH, Math.max(1.2, d - glassInset), cx, plinthH + bodyH * 0.5, cz, yaw)
      );
    }

    // 3. Floor Spandrel Bands + Extruded 3D Horizontal Transoms
    const spandrelH = Math.max(0.75, floorH * 0.34);
    for (let f = 0; f <= floors; f++) {
      const isCantileverFloor = cantileverStart >= 0 && f >= cantileverStart;
      const fw = isCantileverFloor ? w + 1.45 : w;
      const fd = isCantileverFloor ? d + 1.45 : d;
      const sy = plinthH + f * floorH;
      const hSpan = f === 0 || f === floors ? spandrelH * 0.75 : spandrelH;
      const matKey = isLab ? mats.trim : mats.wall;
      this.pushGeo(zone, matKey, createTransformedBox(fw, hSpan, fd, cx, sy, cz, yaw));

      // Extruded dark-bronze mid-window horizontal transom rail
      if (f < floors) {
        const transomY = sy + floorH * 0.54;
        const tw = (isCantileverFloor ? w + 1.38 : w - 0.16);
        const td = (isCantileverFloor ? d + 1.38 : d - 0.16);
        this.pushGeo(zone, 'bronze', createTransformedBox(tw, 0.12, td, cx, transomY, cz, yaw));
      }
    }

    // 4. Exterior Corner Piers, 3D Mullions & Canted Shading Louver Blades
    const cornerSize = Math.min(1.8, Math.max(0.75, Math.min(w, d) * 0.08));
    const lowerPierH = cantileverStart > 0 ? cantileverStart * floorH : bodyH;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const [wx, wz] = toWorld(sx * (w * 0.5 - cornerSize * 0.3), sz * (d * 0.5 - cornerSize * 0.3));
        this.pushGeo(zone, mats.wall, createTransformedBox(cornerSize, lowerPierH + 0.1, cornerSize, wx, plinthH + lowerPierH * 0.5, wz, yaw));
      }
    }

    const longAlongX = w >= d;
    const majorLen = longAlongX ? w : d;
    const minorLen = longAlongX ? d : w;
    const bayStep = isLab ? 3.4 : isDorm ? 5.2 : 6.2;
    const numBays = Math.max(2, Math.floor((majorLen - 2.0) / bayStep));
    const finRotY = yaw + (longAlongX ? 0 : Math.PI * 0.5);

    for (let i = 1; i < numBays; i++) {
      const t = -majorLen * 0.45 + (majorLen * 0.9 * i) / numBays;
      for (const side of [-1, 1]) {
        const off = side * (minorLen * 0.5 + 0.06);
        const [wx, wz] = longAlongX ? toWorld(t, off) : toWorld(off, t);

        if (isLab) {
          // Plumb vertical angled brise-soleil shading fins (rotated around vertical Y axis, NEVER tilted off plumb!)
          this.pushGeo(
            zone,
            mats.eave,
            createTransformedBox(0.16, bodyH + 0.2, 0.68, wx, plinthH + bodyH * 0.5, wz, finRotY + degToRad(20) * side)
          );
          // Projecting horizontal sunshade visor canopies above windows on alternating bays
          if (i % 2 === 1) {
            for (let f = 1; f < floors; f++) {
              const ly = plinthH + f * floorH + floorH * 0.72;
              const [lx, lz] = longAlongX
                ? toWorld(t + bayStep * 0.48, side * (minorLen * 0.5 + 0.24))
                : toWorld(side * (minorLen * 0.5 + 0.24), t + bayStep * 0.48);
              this.pushGeo(
                zone,
                'bronze',
                createTransformedBox(
                  longAlongX ? bayStep * 0.82 : 0.54,
                  0.09,
                  longAlongX ? 0.54 : bayStep * 0.82,
                  lx,
                  ly,
                  lz,
                  yaw
                )
              );
            }
          }
        } else if (isDorm) {
          // Residential balcony dividers & projecting loggia slabs + dark-bronze window mullions
          const finW = longAlongX ? 0.38 : 0.78;
          const finD = longAlongX ? 0.78 : 0.38;
          this.pushGeo(zone, mats.trim, createTransformedBox(finW, bodyH, finD, wx, plinthH + bodyH * 0.5, wz, yaw));
        } else {
          // Terracotta structural pilaster + 3D dark-bronze vertical mullion + horizontal bamboo sunshade visors
          const pW = longAlongX ? 0.62 : 0.54;
          const pD = longAlongX ? 0.54 : 0.62;
          this.pushGeo(zone, mats.wall, createTransformedBox(pW, lowerPierH, pD, wx, plinthH + lowerPierH * 0.5, wz, yaw));

          // Recessed 3D dark-bronze mullion between bays
          const [mx, mz] = longAlongX
            ? toWorld(t + bayStep * 0.48, side * (minorLen * 0.5 - 0.16))
            : toWorld(side * (minorLen * 0.5 - 0.16), t + bayStep * 0.48);
          this.pushGeo(
            zone,
            'bronze',
            createTransformedBox(longAlongX ? 0.15 : 0.26, lowerPierH * 0.94, longAlongX ? 0.26 : 0.15, mx, plinthH + lowerPierH * 0.5, mz, yaw)
          );

          if (i % 2 === 1 && isBrick) {
            // Plumb horizontal bamboo sunshade louver visors over window bays
            const [vx, vz] = longAlongX
              ? toWorld(t + bayStep * 0.48, side * (minorLen * 0.5 + 0.18))
              : toWorld(side * (minorLen * 0.5 + 0.18), t + bayStep * 0.48);
            for (let f = 1; f < floors; f++) {
              const bladeBaseY = plinthH + f * floorH + floorH * 0.68;
              for (const bOff of [0.0, 0.22]) {
                this.pushGeo(
                  zone,
                  'bamboo',
                  createTransformedBox(
                    longAlongX ? bayStep * 0.76 : 0.42,
                    0.08,
                    longAlongX ? 0.42 : bayStep * 0.76,
                    vx,
                    bladeBaseY + bOff,
                    vz,
                    yaw
                  )
                );
              }
            }
          }
        }
      }
    }

    // Ground-floor colonnade piers & recessed arcade soffit on Academic & Canteen facades
    if ((isBrick || isCanteen) && majorLen >= 28) {
      const arcadeNum = Math.max(3, Math.floor((majorLen - 4.0) / 7.2));
      for (let i = 0; i <= arcadeNum; i++) {
        const ax = -majorLen * 0.44 + (majorLen * 0.88 * i) / arcadeNum;
        const [px, pz] = longAlongX ? toWorld(ax, minorLen * 0.5 + 0.52) : toWorld(minorLen * 0.5 + 0.52, ax);
        this.pushGeo(
          zone,
          mats.trim,
          createTransformedBox(0.58, floorH + plinthH, 0.58, px, (floorH + plinthH) * 0.5, pz, yaw)
        );
      }
      const [arcX, arcZ] = longAlongX ? toWorld(0, minorLen * 0.5 + 0.36) : toWorld(minorLen * 0.5 + 0.36, 0);
      this.pushGeo(
        zone,
        'bamboo',
        createTransformedBox(longAlongX ? majorLen * 0.9 : 0.95, 0.22, longAlongX ? 0.95 : majorLen * 0.9, arcX, plinthH + floorH, arcZ, yaw)
      );
    }

    // Dorm glazed stairwell cores & entrance colonnade canopy
    if (isDorm && majorLen > 32) {
      const [sx, sz] = longAlongX ? toWorld(0, minorLen * 0.5 + 0.35) : toWorld(minorLen * 0.5 + 0.35, 0);
      this.pushGeo(
        zone,
        'glassSky',
        createTransformedBox(longAlongX ? 4.2 : 1.1, bodyH + 0.6, longAlongX ? 1.1 : 4.2, sx, plinthH + bodyH * 0.5, sz, yaw)
      );
      this.pushGeo(
        zone,
        mats.eave,
        createTransformedBox(longAlongX ? 4.8 : 1.6, 0.35, longAlongX ? 1.6 : 4.8, sx, plinthH + bodyH + 0.35, sz, yaw)
      );
    }

    // Ground-floor entrance canopy on Canteens & Academic buildings
    if (isCanteen || isBrick || isLab) {
      const [ex, ez] = longAlongX ? toWorld(0, minorLen * 0.5 + 1.45) : toWorld(minorLen * 0.5 + 1.45, 0);
      this.pushGeo(
        zone,
        mats.eave,
        createTransformedBox(longAlongX ? Math.min(12, majorLen * 0.28) : 2.9, 0.24, longAlongX ? 2.9 : Math.min(12, majorLen * 0.28), ex, 3.85, ez, yaw)
      );
      this.pushGeo(
        zone,
        'bamboo',
        createTransformedBox(longAlongX ? Math.min(11.4, majorLen * 0.26) : 2.5, 0.12, longAlongX ? 2.5 : Math.min(11.4, majorLen * 0.26), ex, 3.68, ez, yaw)
      );
    }

    // 5. Slanted / Battered Dark-Bronze Roof Cornice & Exposed Roof Rafters
    const topW = cantileverStart > 0 ? w + 1.45 : w;
    const topD = cantileverStart > 0 ? d + 1.45 : d;
    const overhang = isLab ? 1.2 : 0.85;
    const eaveBaseY = plinthH + bodyH + 0.12;
    this.pushGeo(zone, mats.eave, createSlantedBoxCornice(topW, topD, eaveBaseY, 0.58, overhang, cx, cz, yaw));

    // Exposed timber/bronze eave rafters under the cantilever overhang
    const rafterCount = Math.max(4, Math.floor(majorLen / 4.8));
    for (let r = 0; r <= rafterCount; r++) {
      const rt = -majorLen * 0.46 + (majorLen * 0.92 * r) / rafterCount;
      for (const side of [-1, 1]) {
        const roff = side * (topD * 0.5 + overhang * 0.48);
        const [rx, rz] = longAlongX ? toWorld(rt, roff) : toWorld(roff, rt);
        this.pushGeo(
          zone,
          isLab ? 'bronze' : 'bamboo',
          createTransformedBox(longAlongX ? 0.16 : overhang * 0.9, 0.2, longAlongX ? overhang * 0.9 : 0.16, rx, eaveBaseY - 0.04, rz, yaw)
        );
      }
    }

    // Rooftop skylight clerestory / penthouse + slatted mechanical louver screen
    if (h >= 10) {
      const skyW = w * 0.36;
      const skyD = d * 0.32;
      this.pushGeo(zone, mats.eave, createTransformedBox(skyW, 1.45, skyD, cx, eaveBaseY + 1.2, cz, yaw));
      this.pushGeo(zone, 'glassSky', createTransformedBox(skyW * 0.88, 0.45, skyD * 0.88, cx, eaveBaseY + 1.95, cz, yaw));

      if (majorLen >= 42) {
        const [mx, mz] = longAlongX ? toWorld(majorLen * 0.28, 0) : toWorld(0, majorLen * 0.28);
        const mechW = longAlongX ? 6.4 : d * 0.28;
        const mechD = longAlongX ? d * 0.28 : 6.4;
        this.pushGeo(zone, 'steel', createTransformedBox(mechW, 1.35, mechD, mx, eaveBaseY + 1.15, mz, yaw));
        this.pushGeo(zone, 'bronze', createTransformedBox(mechW + 0.3, 0.22, mechD + 0.3, mx, eaveBaseY + 1.85, mz, yaw));
      }
    }
  }

  /**
   * Polygonal MRY/ECADI Architectural Massing (zero negative bevels, clean inset glass bays)
   */
  private buildPolygonalBuilding(spec: BuildingSpec): void {
    const polygon = spec.polygon!;
    const h = spec.size[2];
    const mats = this.getPresetMaterials(spec.stylePreset);
    const zone = spec.zone;

    if (spec.id === 'GYMNASIUM') {
      this.buildStreamlinedGym(spec, polygon);
      return;
    }

    // 1. Stepped limestone plinth base (0..0.92m) with chamfered drip ledge
    const plinthLower = offsetPolygon2D(polygon, 0.36);
    const plinthPoly = offsetPolygon2D(polygon, 0.24);
    this.pushGeo(zone, mats.trim, createExtrudedPolygonGeo(plinthLower, 0.32, 0.04, 0));
    this.pushGeo(zone, mats.trim, createExtrudedPolygonGeo(plinthPoly, 0.62, 0.05, 0.30));

    const floors = spec.floors ?? Math.max(1, Math.round(h / 4.2));
    const bodyH = Math.max(3.6, h - 1.5);
    const tierH = bodyH / floors;

    // 2. Deeply recessed curtain glass core (0.52m inward offset -> crisp real shadow-casting window reveals!)
    const glassPoly = offsetPolygon2D(polygon, -0.52);
    this.pushGeo(zone, mats.window, createExtrudedPolygonGeo(glassPoly, bodyH, 0, 0.88));

    // 3. Structural spandrel bands per floor + projecting limestone window sills + upper cantilever tier
    const isBrick = spec.stylePreset === 'brick_academic';
    const isLab = spec.stylePreset === 'glass_lab';
    const isCrescent = spec.id === 'TEACH_CENTER' || spec.id === 'ADMIN_CENTER';
    const isDorm = spec.stylePreset === 'dorm_mid' || spec.stylePreset === 'dorm_high';
    const isCanteen = spec.stylePreset === 'canteen_warm';
    const spandrelH = Math.max(0.76, tierH * 0.35);

    // Compute signed area once so outward edge normal is exact on every facade
    let polyArea2 = 0;
    for (let i = 0; i < polygon.length; i++) {
      const [x0, z0] = polygon[i];
      const [x1, z1] = polygon[(i + 1) % polygon.length];
      polyArea2 += x0 * z1 - x1 * z0;
    }
    const outSign = polyArea2 >= 0 ? 1 : -1;

    for (let f = 0; f <= floors; f++) {
      const y0 = 0.88 + f * tierH;
      const isCantilever = isBrick && floors >= 4 && f >= floors - 1;
      const bandPoly = isCantilever ? offsetPolygon2D(polygon, 0.62) : polygon;
      // Crescent uses honey-cream travertine stone; Dorms use warm terracotta spandrels inside white exo-grid frames (Photos [17][31]!)
      const bandMat: MaterialKey = isCrescent
        ? 'stone'
        : isDorm
          ? (f % 2 === 0 ? 'canteen' : 'brick')
          : isLab
            ? mats.trim
            : mats.wall;
      this.pushGeo(zone, bandMat, createExtrudedPolygonGeo(bandPoly, spandrelH, 0.04, y0));
      // Projecting white exo-grid slab edge on Dorms (Photo [31]) or limestone/bronze sill trim on Academic wings
      if (f > 0 && f < floors) {
        const trimPoly = offsetPolygon2D(bandPoly, isDorm ? 0.24 : 0.12);
        this.pushGeo(zone, isDorm ? 'libraryGrc' : 'stone', createExtrudedPolygonGeo(trimPoly, isDorm ? 0.22 : 0.16, 0.02, y0 - 0.14));
        const sillPoly = offsetPolygon2D(bandPoly, 0.10);
        this.pushGeo(zone, isLab && !isCrescent ? 'bronze' : 'stone', createExtrudedPolygonGeo(sillPoly, 0.12, 0.02, y0 + spandrelH));
      }
    }

    // 4. Exterior pilasters, ground-floor colonnade arcades (骑楼), dorm balconies, rainwater downspouts & plumb louvers
    let longestEdgeLen = 0;
    let longestEdgeIdx = 0;

    for (let i = 0; i < polygon.length; i++) {
      const [ax, az] = polygon[i];
      const [bx, bz] = polygon[(i + 1) % polygon.length];
      const dx = bx - ax;
      const dz = bz - az;
      const edgeLen = Math.hypot(dx, dz);
      if (edgeLen > longestEdgeLen) {
        longestEdgeLen = edgeLen;
        longestEdgeIdx = i;
      }
      if (edgeLen < 4.0) continue;

      const edgeYaw = Math.atan2(-dz, dx);
      const outNx = (dz / edgeLen) * outSign;
      const outNz = (-dx / edgeLen) * outSign;
      const step = isLab ? 3.6 : isDorm ? 4.4 : 5.8;
      const count = Math.max(1, Math.floor(edgeLen / step));

      // Continuous recessed horizontal 3D dark-bronze window transom & Crescent dense horizontal champagne-stone louvers (Photo [17]!)
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      for (let f = 0; f < floors; f++) {
        const ty = 0.88 + f * tierH + tierH * 0.62;
        this.pushGeo(
          zone,
          'bronze',
          createTransformedBox(edgeLen - 0.3, 0.11, 0.28, mx - outNx * 0.26, ty, mz - outNz * 0.26, edgeYaw)
        );
        if (isCrescent && f >= 1 && edgeLen >= 18.0) {
          // Signature ECADI Crescent sweeping horizontal warm-stone & champagne brise-soleil louver veil (Photo [11][17]!)
          for (const lFrac of [0.34, 0.58, 0.82]) {
            const ly = 0.88 + f * tierH + tierH * lFrac;
            this.pushGeo(
              zone,
              'stone',
              createTransformedBox(edgeLen - 0.4, 0.10, 0.46, mx + outNx * 0.22, ly, mz + outNz * 0.22, edgeYaw)
            );
          }
        } else if ((isBrick || isLab) && f >= 1 && edgeLen >= 10.0) {
          // Projecting horizontal sunshade visor shelf above upper windows (casts crisp shadow onto glass!)
          this.pushGeo(
            zone,
            isLab ? 'bronze' : 'bamboo',
            createTransformedBox(edgeLen - 0.8, 0.09, 0.44, mx + outNx * 0.18, 0.88 + (f + 1) * tierH - 0.24, mz + outNz * 0.18, edgeYaw)
          );
        }
      }

      // Corner & mid-facade vertical dark-bronze rainwater downspouts (authentic architectural micro-detail)
      if (edgeLen >= 16.0) {
        const pipeX = ax + (dx / edgeLen) * 1.15 + outNx * 0.08;
        const pipeZ = az + (dz / edgeLen) * 1.15 + outNz * 0.08;
        this.pushGeo(zone, 'bronze', createTransformedBox(0.09, bodyH + 0.6, 0.09, pipeX, 0.45 + (bodyH + 0.6) * 0.5, pipeZ, edgeYaw));
      }

      // Ground-floor MRY colonnade arcade soffit beam & recessed storefront transom along major academic/canteen wings
      const hasArcade = (isBrick || isLab || isCanteen) && edgeLen >= 18.0 && floors >= 2;
      if (hasArcade) {
        const sx = mx + outNx * 0.56;
        const sz = mz + outNz * 0.56;
        this.pushGeo(
          zone,
          'bamboo',
          createTransformedBox(edgeLen - 1.0, 0.22, 1.08, sx, 0.88 + tierH - 0.06, sz, edgeYaw)
        );
        this.pushGeo(
          zone,
          'bronze',
          createTransformedBox(edgeLen - 0.8, 0.26, 0.16, mx + outNx * 1.06, 0.88 + tierH + 0.06, mz + outNz * 1.06, edgeYaw)
        );
      }

      for (let k = 1; k < count; k++) {
        const t = k / count;
        const px = ax + dx * t;
        const pz = az + dz * t;
        if (isLab) {
          // Strictly PLUMB vertical fins: crisp white/travertine mullions on Crescent (Photo [17]), dark-bronze angled fins on labs
          this.pushGeo(
            zone,
            isCrescent ? 'libraryGrc' : mats.eave,
            createTransformedBox(
              isCrescent ? 0.22 : 0.15,
              bodyH,
              isCrescent ? 0.54 : 0.66,
              px + outNx * 0.24,
              0.88 + bodyH * 0.5,
              pz + outNz * 0.24,
              isCrescent ? edgeYaw : edgeYaw + degToRad(22)
            )
          );
          if (hasArcade && (isCrescent || k % 2 === 0)) {
            this.pushGeo(
              zone,
              isCrescent ? 'libraryGrc' : 'stone',
              createTransformedBox(0.64, tierH + 0.88, 0.64, px + outNx * 0.86, (tierH + 0.88) * 0.5, pz + outNz * 0.86, edgeYaw)
            );
          }
        } else if (isDorm) {
          // Authentic ShanghaiTech Dormitory Crisp White Precast Exo-Grid Frame over Warm Terracotta Core (Drone Photo [31]!)
          this.pushGeo(
            zone,
            'libraryGrc',
            createTransformedBox(0.48, bodyH + 0.18, 0.76, px + outNx * 0.16, 0.88 + bodyH * 0.5, pz + outNz * 0.16, edgeYaw)
          );
          if (edgeLen >= 14.0 && k % 2 === 1) {
            const bxW = Math.min(2.85, step * 0.74);
            const balX = px + outNx * 0.56;
            const balZ = pz + outNz * 0.56;
            const railX = px + outNx * 0.96;
            const railZ = pz + outNz * 0.96;
            for (let f = 1; f < floors; f++) {
              const by = 0.88 + f * tierH;
              this.pushGeo(zone, 'libraryGrc', createTransformedBox(bxW, 0.22, 1.04, balX, by + 0.08, balZ, edgeYaw));
              this.pushGeo(zone, 'glassSky', createTransformedBox(bxW - 0.16, 0.82, 0.08, railX, by + 0.56, railZ, edgeYaw));
              this.pushGeo(zone, 'libraryGrc', createTransformedBox(bxW + 0.08, 0.12, 0.18, railX, by + 1.00, railZ, edgeYaw));
              // Dark-bronze slatted AC condenser louver enclosure beside white balcony frame
              const acX = px + (dx / edgeLen) * (bxW * 0.64) + outNx * 0.34;
              const acZ = pz + (dz / edgeLen) * (bxW * 0.64) + outNz * 0.34;
              this.pushGeo(zone, 'bronze', createTransformedBox(0.76, 0.92, 0.52, acX, by + 0.56, acZ, edgeYaw));
            }
          }
        } else {
          // Deep brick/stone structural pilaster + stone capital base + recessed dark-bronze vertical mullion
          this.pushGeo(
            zone,
            mats.wall,
            createTransformedBox(0.64, bodyH, 0.62, px + outNx * 0.08, 0.88 + bodyH * 0.5, pz + outNz * 0.08, edgeYaw)
          );
          // Mid-bay recessed dark-bronze vertical window frame mullion
          const midBayX = px - (dx / count) * 0.5 - outNx * 0.32;
          const midBayZ = pz - (dz / count) * 0.5 - outNz * 0.32;
          this.pushGeo(
            zone,
            'bronze',
            createTransformedBox(0.14, bodyH, 0.22, midBayX, 0.88 + bodyH * 0.5, midBayZ, edgeYaw)
          );
          if (hasArcade) {
            this.pushGeo(
              zone,
              'stone',
              createTransformedBox(0.64, tierH + 0.88, 0.64, px + outNx * 0.82, (tierH + 0.88) * 0.5, pz + outNz * 0.82, edgeYaw)
            );
          }
          if (k % 2 === 1 && isBrick) {
            // Strictly PLUMB vertical bamboo architectural accent fin
            this.pushGeo(
              zone,
              'bamboo',
              createTransformedBox(0.16, bodyH * 0.88, 0.42, px + outNx * 0.26, 0.88 + bodyH * 0.5, pz + outNz * 0.26, edgeYaw)
            );
          }
          // Authentic MRY recessed vertical crimson & mustard-ochre spandrel accent panels between window bays (Photo [33]!)
          if ((isBrick || isLab) && floors >= 3 && (k + i) % 3 === 1) {
            const accMat: MaterialKey = (k + i) % 2 === 0 ? 'brick' : 'flowerGold';
            for (let f = 1; f < floors; f++) {
              const ay = 0.88 + f * tierH + tierH * 0.48;
              this.pushGeo(
                zone,
                accMat,
                createTransformedBox(0.86, tierH * 0.62, 0.16, midBayX + (dx / count) * 0.24 + outNx * 0.08, ay, midBayZ + (dz / count) * 0.24 + outNz * 0.08, edgeYaw)
              );
            }
          }
        }
      }
    }

    // 4b. Authentic 4-Story Protruding Corner Glass Cube Atrium + Internal White Diagrid + Rooftop Observatory Drum (Photos [10][20][22]!)
    if (GLASS_ATRIUM_SCHOOLS.has(spec.id) && polygon.length >= 4 && h >= 14.0) {
      // Pick the most prominent outward-facing street corner vertex
      let bestCornerIdx = 0;
      let bestCornerDist = -1;
      for (let i = 0; i < polygon.length; i++) {
        const dCenter = Math.hypot(polygon[i][0] - spec.center.x, polygon[i][1] - spec.center.z);
        if (dCenter > bestCornerDist) {
          bestCornerDist = dCenter;
          bestCornerIdx = i;
        }
      }
      const [vx, vz] = polygon[bestCornerIdx];
      const [prevX, prevZ] = polygon[(bestCornerIdx - 1 + polygon.length) % polygon.length];
      const [nextX, nextZ] = polygon[(bestCornerIdx + 1) % polygon.length];
      const eYaw = Math.atan2(-(nextZ - prevZ), nextX - prevX);
      // Inset slightly along bisector toward building center so cube stays cleanly anchored on corner footprint
      const toCx = spec.center.x - vx;
      const toCz = spec.center.z - vz;
      const toCLen = Math.hypot(toCx, toCz) || 1;
      const atriumX = vx + (toCx / toCLen) * 3.6;
      const atriumZ = vz + (toCz / toCLen) * 3.6;
      const cubeW = 8.4;
      const cubeH = bodyH + 1.15;

      // Full-height transparent aquamarine glass atrium cube + brushed steel corner mullions
      this.pushGeo(zone, 'glassSky', createTransformedBox(cubeW, cubeH, cubeW, atriumX, 0.88 + cubeH * 0.5, atriumZ, eYaw));
      this.pushGeo(zone, 'steel', createTransformedBox(cubeW + 0.35, 0.32, cubeW + 0.35, atriumX, 0.88 + cubeH + 0.16, atriumZ, eYaw));
      // Internal visible white structural diagrid / helical feature frame inside the glass cube (Photo [20][22]!)
      const cosA = Math.cos(eYaw);
      const sinA = Math.sin(eYaw);
      for (const s of [-1, 1]) {
        const p0 = new THREE.Vector3(atriumX - 3.6 * cosA + s * 3.6 * sinA, 1.2, atriumZ + 3.6 * sinA + s * 3.6 * cosA);
        const p1 = new THREE.Vector3(atriumX + 3.6 * cosA + s * 3.6 * sinA, 0.88 + cubeH - 0.4, atriumZ - 3.6 * sinA + s * 3.6 * cosA);
        const p2 = new THREE.Vector3(atriumX + 3.6 * cosA + s * 3.6 * sinA, 1.2, atriumZ - 3.6 * sinA + s * 3.6 * cosA);
        const p3 = new THREE.Vector3(atriumX - 3.6 * cosA + s * 3.6 * sinA, 0.88 + cubeH - 0.4, atriumZ + 3.6 * sinA + s * 3.6 * cosA);
        this.pushGeo(zone, 'libraryGrc', createBeamBetween(p0, p1, 0.22, 0.22));
        this.pushGeo(zone, 'libraryGrc', createBeamBetween(p2, p3, 0.22, 0.22));
      }
      // Rooftop cylindrical glass observatory / skylight drum crowning the corner atrium (Photo [20][22]!)
      const obsDrum = toCleanNonIndexed(new THREE.CylinderGeometry(2.85, 2.95, 2.3, 16));
      obsDrum.translate(atriumX, 0.88 + cubeH + 1.35, atriumZ);
      this.pushGeo(zone, 'glassSky', obsDrum);
      const obsRing = toCleanNonIndexed(new THREE.CylinderGeometry(3.05, 3.05, 0.22, 16));
      obsRing.translate(atriumX, 0.88 + cubeH + 2.55, atriumZ);
      this.pushGeo(zone, 'steel', obsRing);
    }

    // 5. Overhanging dark-bronze roof cornice + raised parapet wall + rooftop mechanical HVAC penthouses
    const roofY = 0.85 + bodyH;
    const eavePoly = offsetPolygon2D(polygon, isCrescent ? 1.55 : isLab ? 1.05 : isDorm ? 0.65 : 0.85);
    this.pushGeo(zone, isDorm ? 'libraryGrc' : mats.eave, createExtrudedPolygonGeo(eavePoly, 0.48, 0.06, roofY));
    const soffitPoly = offsetPolygon2D(polygon, isCrescent ? 1.38 : isLab ? 0.92 : 0.72);
    if (!isDorm && soffitPoly.length >= 3) {
      this.pushGeo(zone, isCrescent ? 'stone' : 'bamboo', createExtrudedPolygonGeo(soffitPoly, 0.12, 0, roofY - 0.10));
    }

    // Rooftop mechanical HVAC louver penthouse & skylight clerestory centered on longest wing
    if (h >= 9.5 && longestEdgeLen >= 18.0) {
      const [lax, laz] = polygon[longestEdgeIdx];
      const [lbx, lbz] = polygon[(longestEdgeIdx + 1) % polygon.length];
      const ldx = lbx - lax;
      const ldz = lbz - laz;
      const lYaw = Math.atan2(-ldz, ldx);
      const inNx = (-ldz / longestEdgeLen) * outSign;
      const inNz = (ldx / longestEdgeLen) * outSign;
      const rx = (lax + lbx) * 0.5 + inNx * 7.5;
      const rz = (laz + lbz) * 0.5 + inNz * 7.5;

      const mechLen = Math.min(14.0, longestEdgeLen * 0.32);
      this.pushGeo(zone, 'steel', createTransformedBox(mechLen, 1.65, 5.2, rx, roofY + 1.25, rz, lYaw));
      this.pushGeo(zone, 'bronze', createTransformedBox(mechLen + 0.4, 0.22, 5.6, rx, roofY + 2.15, rz, lYaw));
      // Twin cylindrical rooftop HVAC cooling fans beside penthouse
      for (const fanOff of [-mechLen * 0.28, mechLen * 0.28]) {
        const fx = rx + (ldx / longestEdgeLen) * fanOff;
        const fz = rz + (ldz / longestEdgeLen) * fanOff;
        const fan = toCleanNonIndexed(new THREE.CylinderGeometry(0.95, 1.0, 0.65, 14));
        fan.translate(fx, roofY + 2.55, fz);
        this.pushGeo(zone, 'bronze', fan);
      }
    }

    // 6. Mount 3D Illuminated Architectural Building Nameplate Sign at primary entrance
    this.mountEntranceSign(spec, polygon, outSign);
  }

  /**
   * Streamlined "游鱼" Elliptical Double-Curved Gymnasium
   */
  private buildStreamlinedGym(spec: BuildingSpec, polygon: Array<[number, number]>): void {
    const zone = spec.zone;
    const yaw = degToRad(spec.rotationYDeg);
    const { x: cx, z: cz } = spec.center;

    // Stone base podium (0..2.8m)
    const podiumPoly = offsetPolygon2D(polygon, 0.5);
    this.pushGeo(zone, 'stone', createExtrudedPolygonGeo(podiumPoly, 2.8, 0.1, 0));

    // Recessed glazing drum (2.8..11.2m)
    const glassPoly = offsetPolygon2D(polygon, -0.8);
    this.pushGeo(zone, 'glassSky', createExtrudedPolygonGeo(glassPoly, 8.4, 0, 2.8));

    // Angled steel V-columns around elliptical perimeter
    const rx = spec.size[0] * 0.46;
    const rz = spec.size[1] * 0.46;
    const cosT = Math.cos(yaw);
    const sinT = Math.sin(yaw);
    const toWorld = (lx: number, ly: number, lz: number) =>
      new THREE.Vector3(cx + lx * cosT + lz * sinT, ly, cz - lx * sinT + lz * cosT);

    const colPairs = 14;
    for (let i = 0; i < colPairs; i++) {
      const a = (i / colPairs) * Math.PI * 2;
      const aPrev = a - 0.11;
      const aNext = a + 0.11;
      const basePt = toWorld(Math.cos(a) * rx, 2.6, Math.sin(a) * rz);
      const topL = toWorld(Math.cos(aPrev) * (rx + 1.2), 11.4, Math.sin(aPrev) * (rz + 1.2));
      const topR = toWorld(Math.cos(aNext) * (rx + 1.2), 11.4, Math.sin(aNext) * (rz + 1.2));
      this.pushGeo(zone, 'bronze', createBeamBetween(basePt, topL, 0.32, 0.32));
      this.pushGeo(zone, 'bronze', createBeamBetween(basePt, topR, 0.32, 0.32));
    }

    // Smooth Silver-Metallic Diamond-Diagrid Elliptical Dome Shell (100% matched to Drone Photo [31]!)
    const domeBase = toCleanNonIndexed(new THREE.CylinderGeometry(47.5, 49.2, 1.35, 32));
    domeBase.scale(1.0, 1.0, 0.58);
    const quatGym = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    domeBase.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, 11.4, cz), quatGym, new THREE.Vector3(1, 1, 1)));
    this.pushGeo(zone, 'bronze', domeBase);

    const shellDome = toCleanNonIndexed(new THREE.SphereGeometry(48.2, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.46));
    shellDome.applyMatrix4(
      new THREE.Matrix4().compose(new THREE.Vector3(cx, 11.3, cz), quatGym, new THREE.Vector3(1.0, 0.20, 0.58))
    );
    this.pushGeo(zone, 'gymRoof', shellDome);

    // Criss-crossing dark-steel diamond diagrid structural ribs & central skylight oculus on dome surface (Photo [31]!)
    const ribRings = 12;
    for (let r = 0; r < ribRings; r++) {
      const a0 = (r / ribRings) * Math.PI * 2;
      const a1 = a0 + Math.PI * 0.55;
      const pEdgeA = toWorld(Math.cos(a0) * 46.8, 11.7, Math.sin(a0) * 27.2);
      const pApexA = toWorld(Math.cos(a0 + 0.27) * 26.0, 19.6, Math.sin(a0 + 0.27) * 15.0);
      const pCrownA = toWorld(Math.cos(a1) * 8.0, 20.9, Math.sin(a1) * 4.6);
      this.pushGeo(zone, 'bronze', createBeamBetween(pEdgeA, pApexA, 0.28, 0.22));
      this.pushGeo(zone, 'bronze', createBeamBetween(pApexA, pCrownA, 0.24, 0.20));

      const pEdgeB = toWorld(Math.cos(a0) * 46.8, 11.7, Math.sin(a0) * 27.2);
      const pApexB = toWorld(Math.cos(a0 - 0.27) * 26.0, 19.6, Math.sin(a0 - 0.27) * 15.0);
      const pCrownB = toWorld(Math.cos(a0 - Math.PI * 0.55) * 8.0, 20.9, Math.sin(a0 - Math.PI * 0.55) * 4.6);
      this.pushGeo(zone, 'bronze', createBeamBetween(pEdgeB, pApexB, 0.28, 0.22));
      this.pushGeo(zone, 'bronze', createBeamBetween(pApexB, pCrownB, 0.24, 0.20));
    }
    const oculus = toCleanNonIndexed(new THREE.CylinderGeometry(9.5, 11.0, 0.45, 20));
    oculus.scale(1.0, 1.0, 0.56);
    oculus.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, 20.85, cz), quatGym, new THREE.Vector3(1, 1, 1)));
    this.pushGeo(zone, 'glassSky', oculus);
  }

  /**
   * Authentic ShanghaiTech 3-Story Soaring White Tree-Column & Curved Glass Vault Gallery ("The Gallery" 暖廊 / 风雨长廊, Photos [12][23][35]!)
   * Features tall round white steel columns branching into Y-tree steel struts supporting a high translucent glass skylight vault,
   * plus warm sand-granite ground promenade inlaid with flowing dark-basalt ribbon bands!
   */
  private buildWarmGallery(spec: BuildingSpec): void {
    const zone = spec.zone;

    if (spec.polygon && spec.polygon.length >= 3) {
      const poly = spec.polygon;
      const vaultY = 11.6; // Authentic 3-story soaring white steel & glass skylight promenade (Photos [12][23][35])!
      const outerRib = offsetPolygon2D(poly, 0.32);
      const innerGlass = offsetPolygon2D(poly, -0.35);

      // Ground-level sand-granite promenade deck inlaid with dark-charcoal basalt flowing ribbon strips (Photo [12][35]!)
      this.pushGeo(zone, 'plazaGranite', createFlatPolygonGeo(outerRib, 0.014));
      const ribbonA = offsetPolygon2D(poly, -1.15);
      const ribbonB = offsetPolygon2D(poly, -1.42);
      if (ribbonA.length >= 3 && ribbonB.length >= 3) {
        this.pushGeo(zone, 'bronze', createExtrudedPolygonGeo(ribbonA, 0.008, 0, 0.015));
        this.pushGeo(zone, 'plazaGranite', createExtrudedPolygonGeo(ribbonB, 0.009, 0, 0.016));
      }

      // Soaring white structural steel perimeter ring beams & translucent sky-glass skylight vault
      this.pushGeo(zone, 'libraryGrc', createExtrudedPolygonGeo(outerRib, 0.34, 0.03, vaultY));
      if (innerGlass.length >= 3) {
        this.pushGeo(zone, 'glassSky', createExtrudedPolygonGeo(innerGlass, 0.18, 0.02, vaultY + 0.30));
      }

      // Tall slender round white steel columns (y = 0..8.2m) + 3-way Y-tree branching white steel struts (8.2..11.6m)
      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i];
        const [bx, bz] = poly[(i + 1) % poly.length];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 7.0) continue;
        const ux = dx / len;
        const uz = dz / len;
        const nx = -uz;
        const nz = ux;
        const steps = Math.max(1, Math.floor(len / 13.5));
        for (let s = 0; s < steps; s++) {
          const t = (s + 0.5) / steps;
          const px = ax + dx * t;
          const pz = az + dz * t;
          const colH = 8.2;
          const col = toCleanNonIndexed(new THREE.CylinderGeometry(0.24, 0.27, colH, 10));
          col.translate(px, colH * 0.5, pz);
          this.pushGeo(zone, 'libraryGrc', col);

          this.registry.registerCollider({
            id: `col_${spec.id}_tree_col_${i}_${s}`,
            zone,
            center: { x: px, y: 4.1, z: pz },
            halfExtents: { x: 0.30, y: 4.1, z: 0.30 },
            yawRad: 0,
            layer: CollisionLayer.STRIKEABLE_PROP,
          });

          // Tree-branching diagonal white steel struts flaring up to vault ribs (Photo [12][35]!)
          const forkBase = new THREE.Vector3(px, colH - 0.1, pz);
          this.pushGeo(
            zone,
            'libraryGrc',
            createBeamBetween(forkBase, new THREE.Vector3(px + ux * 2.1, vaultY + 0.1, pz + uz * 2.1), 0.16, 0.16)
          );
          this.pushGeo(
            zone,
            'libraryGrc',
            createBeamBetween(forkBase, new THREE.Vector3(px - ux * 2.1, vaultY + 0.1, pz - uz * 2.1), 0.16, 0.16)
          );
          const toCenter = (spec.center.x - px) * nx + (spec.center.z - pz) * nz >= 0 ? 1 : -1;
          this.pushGeo(
            zone,
            'libraryGrc',
            createBeamBetween(forkBase, new THREE.Vector3(px + nx * toCenter * 1.85, vaultY + 0.22, pz + nz * toCenter * 1.85), 0.16, 0.16)
          );
          // Transverse white steel skylight rib
          this.pushGeo(
            zone,
            'libraryGrc',
            createBeamBetween(
              new THREE.Vector3(px, vaultY + 0.26, pz),
              new THREE.Vector3(px + nx * toCenter * 3.8, vaultY + 0.55, pz + nz * toCenter * 3.8),
              0.15,
              0.22
            )
          );
        }
      }
      return;
    }

    // Rectangular river-crossing covered bridge gallery (e.g. BR_LIFE_P2 at y = 4.55m, seen in vis_08)
    const canopyBaseY = 4.55;
    const [w, d] = spec.size;
    const { x: cx, z: cz } = spec.center;
    const yaw = degToRad(spec.rotationYDeg);
    const cosT = Math.cos(yaw);
    const sinT = Math.sin(yaw);

    this.pushGeo(zone, 'bamboo', createTransformedBox(w, 0.24, d - 0.5, cx, canopyBaseY + 0.14, cz, yaw));
    this.pushGeo(zone, 'bronze', createTransformedBox(w + 0.4, 0.28, d + 0.3, cx, canopyBaseY + 0.4, cz, yaw));
    this.pushGeo(zone, 'glassSky', createTransformedBox(w - 0.8, 0.24, d * 0.52, cx, canopyBaseY + 0.66, cz, yaw));

    const spanStep = 12.0;
    const count = Math.max(2, Math.floor(w / spanStep));
    for (let i = 0; i <= count; i++) {
      const lx = -w * 0.46 + (w * 0.92 * i) / count;
      for (const side of [-1, 1]) {
        const lz = side * (d * 0.44);
        const wx = cx + lx * cosT + lz * sinT;
        const wz = cz - lx * sinT + lz * cosT;
        this.pushGeo(zone, 'bronze', createTransformedBox(0.32, canopyBaseY, 0.32, wx, canopyBaseY * 0.5, wz, yaw));
        this.registry.registerCollider({
          id: `col_${spec.id}_post_${i}_${side < 0 ? 'L' : 'R'}`,
          zone,
          center: { x: wx, y: canopyBaseY * 0.5, z: wz },
          halfExtents: { x: 0.24, y: canopyBaseY * 0.5, z: 0.24 },
          yawRad: yaw,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
      }
      const rx = cx + lx * cosT;
      const rz = cz - lx * sinT;
      this.pushGeo(zone, 'bronze', createTransformedBox(0.26, 0.26, d, rx, canopyBaseY + 0.06, rz, yaw));
    }
  }

  /**
   * SEM Rotunda Hall (创管报告中庭厅 / 创管圆厅) — Authentic Cylindrical Glass-Drum Auditorium
   * Nestled inside the U-shaped brick courtyard of SEM_MAIN.
   */
  private buildSemRotunda(spec: BuildingSpec): void {
    const { x: cx, z: cz } = spec.center;
    const h = spec.size[2]; // 14.0m
    const radius = Math.min(spec.size[0], spec.size[1]) * 0.5; // ~13.5m
    const zone = spec.zone;
    const floors = spec.floors ?? 3;
    const plinthH = 0.85;
    const bodyH = h - plinthH - 0.8;
    const floorH = bodyH / floors;

    // 1. Stepped circular limestone podium base (walkable outer step at y = 0.28m + solid inner plinth)
    const stepOuterR = radius + 1.25;
    const stepOuter = toCleanNonIndexed(new THREE.CylinderGeometry(radius + 1.05, radius + 1.35, 0.28, 32));
    stepOuter.translate(cx, 0.14, cz);
    this.pushGeo(zone, 'stone', stepOuter);
    for (let k = 0; k < 4; k++) {
      this.registry.registerCollider({
        id: `col_SEM_ROTUNDA_step_ground_${k}`,
        zone,
        center: { x: cx, y: 0.14, z: cz },
        halfExtents: { x: stepOuterR * 1.01, y: 0.14, z: stepOuterR * 0.42 },
        yawRad: degToRad(k * 45),
        layer: CollisionLayer.GROUND,
      });
    }

    const stepInner = toCleanNonIndexed(new THREE.CylinderGeometry(radius + 0.38, radius + 0.55, plinthH, 32));
    stepInner.translate(cx, plinthH * 0.5, cz);
    this.pushGeo(zone, 'stone', stepInner);

    // 2. Recessed 32-sided cylindrical curtain-glass auditorium drum
    const glassR = radius - 0.34;
    const glassDrum = toCleanNonIndexed(new THREE.CylinderGeometry(glassR, glassR, bodyH, 32));
    glassDrum.translate(cx, plinthH + bodyH * 0.5, cz);
    this.pushGeo(zone, 'glassSky', glassDrum);

    // 3. Horizontal limestone spandrel rings & dark-bronze transom bands at each floor
    for (let f = 1; f <= floors; f++) {
      const fy = plinthH + f * floorH;
      const ring = toCleanNonIndexed(new THREE.CylinderGeometry(radius + 0.12, radius + 0.12, 0.56, 32));
      ring.translate(cx, fy - 0.12, cz);
      this.pushGeo(zone, 'stone', ring);

      const bronzeBand = toCleanNonIndexed(new THREE.CylinderGeometry(radius + 0.22, radius + 0.22, 0.14, 32));
      bronzeBand.translate(cx, fy + 0.18, cz);
      this.pushGeo(zone, 'bronze', bronzeBand);
    }

    // 4. Radial architectural colonnade piers (16 terracotta/limestone fins) + 32 bronze mullions
    const finCount = 32;
    for (let i = 0; i < finCount; i++) {
      const theta = (i / finCount) * Math.PI * 2;
      const cosA = Math.cos(theta);
      const sinA = Math.sin(theta);
      const rotY = -theta;

      if (i % 2 === 0) {
        // Primary radial stone/brick vertical fin
        const fx = cx + cosA * (radius - 0.04);
        const fz = cz + sinA * (radius - 0.04);
        this.pushGeo(
          zone,
          i % 4 === 0 ? 'brick' : 'stone',
          createTransformedBox(0.56, bodyH + 0.2, 0.44, fx, plinthH + bodyH * 0.5, fz, rotY)
        );
      } else {
        // Secondary dark-bronze curtain-wall mullion
        const mx = cx + cosA * (glassR + 0.12);
        const mz = cz + sinA * (glassR + 0.12);
        this.pushGeo(
          zone,
          'bronze',
          createTransformedBox(0.24, bodyH, 0.16, mx, plinthH + bodyH * 0.5, mz, rotY)
        );
      }
    }

    // 5. West courtyard entrance canopy (facing open courtyard toward Keyuan Ave)
    this.pushGeo(zone, 'bronze', createTransformedBox(3.4, 0.26, 7.6, cx - radius - 1.4, 3.85, cz, 0));
    this.pushGeo(zone, 'bamboo', createTransformedBox(3.0, 0.12, 7.1, cx - radius - 1.35, 3.69, cz, 0));

    // 6. Cantilevered circular dark-bronze cornice overhang, warm timber soffit & domed skylight lantern
    const roofBaseY = plinthH + bodyH + 0.18;
    const soffitDisc = toCleanNonIndexed(new THREE.CylinderGeometry(radius + 1.35, radius + 1.1, 0.18, 32));
    soffitDisc.translate(cx, roofBaseY, cz);
    this.pushGeo(zone, 'bamboo', soffitDisc);

    const corniceCrown = toCleanNonIndexed(new THREE.CylinderGeometry(radius + 1.65, radius + 1.38, 0.48, 32));
    corniceCrown.translate(cx, roofBaseY + 0.32, cz);
    this.pushGeo(zone, 'bronze', corniceCrown);

    const roofDeck = toCleanNonIndexed(new THREE.CylinderGeometry(radius * 0.88, radius * 0.92, 0.35, 32));
    roofDeck.translate(cx, roofBaseY + 0.68, cz);
    this.pushGeo(zone, 'stone', roofDeck);

    const lanternDrum = toCleanNonIndexed(new THREE.CylinderGeometry(radius * 0.42, radius * 0.44, 1.15, 24));
    lanternDrum.translate(cx, roofBaseY + 1.35, cz);
    this.pushGeo(zone, 'glassSky', lanternDrum);

    const lanternCap = toCleanNonIndexed(new THREE.CylinderGeometry(radius * 0.48, radius * 0.46, 0.26, 24));
    lanternCap.translate(cx, roofBaseY + 2.02, cz);
    this.pushGeo(zone, 'bronze', lanternCap);
  }

  /**
   * Iconic 87.3m Observation / Sightseeing Tower (景观塔 / 物质塔, ECADI Design — 1:1 from Real Photos [00][01][03][11][19]!)
   * Contemporary steel-and-glass reinterpretation of Songjiang Square Pagoda (松江方塔):
   * - 9 tapering tiers where ADJACENT SQUARE TIERS ROTATE BY 45 DEGREES (0°, 45°, 0°, 45°...),
   * - Thick brushed-silver steel diagonal mega-struts connecting the 4 corners of tier i to the 45°-rotated corners of tier i+1
   *   to form 8 dramatic 3D triangular space-frame facets (八角星芒反棱柱折面钢网架) per tier!
   * - Cantilevered triangular glass-balustrade star-point viewing balconies & sculptural curved metallic crescent base wall!
   */
  private buildObservationTower(spec: BuildingSpec): void {
    const { x: cx, z: cz } = spec.center;
    const yaw = degToRad(spec.rotationYDeg);
    const zone = spec.zone;
    const totalH = spec.size[2]; // 87.3m

    // 1. Waterfront Peninsula Granite Amphitheater Steps (walkable y = 0.34m outer terrace + sealed inner crescent base!)
    const step1 = toCleanNonIndexed(new THREE.CylinderGeometry(17.5, 19.2, 0.34, 24));
    step1.translate(cx, 0.17, cz);
    this.pushGeo(zone, 'plazaGranite', step1);
    const towerStep1R = 18.8;
    for (let k = 0; k < 4; k++) {
      this.registry.registerCollider({
        id: `col_OBS_TOWER_step1_ground_${k}`,
        zone,
        center: { x: cx, y: 0.17, z: cz },
        halfExtents: { x: towerStep1R * 1.01, y: 0.17, z: towerStep1R * 0.42 },
        yawRad: yaw + degToRad(k * 45),
        layer: CollisionLayer.GROUND,
      });
    }

    const step2 = toCleanNonIndexed(new THREE.CylinderGeometry(13.8, 15.4, 0.95, 20));
    step2.translate(cx, 0.815, cz);
    this.pushGeo(zone, 'stone', step2);

    // Sculptural sweeping silver-metallic crescent wing-wall embracing the tower base (Photo [00] foreground!)
    const crescentArc = toCleanNonIndexed(
      new THREE.CylinderGeometry(11.8, 9.6, 3.6, 20, 1, false, yaw - Math.PI * 0.62, Math.PI * 1.15)
    );
    crescentArc.translate(cx, 2.85, cz);
    this.pushGeo(zone, 'gymRoof', crescentArc);
    const crescentGlow = toCleanNonIndexed(
      new THREE.CylinderGeometry(9.8, 9.5, 0.35, 18, 1, false, yaw - Math.PI * 0.56, Math.PI * 1.02)
    );
    crescentGlow.translate(cx, 1.35, cz);
    this.pushGeo(zone, 'towerLed', crescentGlow);

    // 2. 9 Tiers of 45-Degree Alternating Rotated Squares -> 3D Triangular-Faceted Steel Antiprism Space-Frame (5.2m .. 75.4m)
    const tiers = 9;
    const baseY = 5.0;
    const topTierY = 75.2;
    const tierH = (topTierY - baseY) / tiers; // 7.8m per tier

    const getSquareCorners = (levelIdx: number, radiusScale = 1.0): THREE.Vector3[] => {
      const t = levelIdx / tiers;
      const y = baseY + levelIdx * tierH;
      // Smooth pagoda entasis taper from 8.4m corner radius at base to 4.1m at 9th tier
      const r = (8.4 * (1.0 - t * 0.51)) * radiusScale;
      const rot = yaw + (levelIdx % 2) * (Math.PI * 0.25); // 45-degree rotation every alternating tier!
      const pts: THREE.Vector3[] = [];
      for (let c = 0; c < 4; c++) {
        const a = rot + c * (Math.PI * 0.5) + Math.PI * 0.25;
        pts.push(new THREE.Vector3(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r));
      }
      return pts;
    };

    for (let i = 0; i < tiers; i++) {
      const t = i / tiers;
      const yMid = baseY + (i + 0.5) * tierH;
      const B = getSquareCorners(i, 1.0);
      const T = getSquareCorners(i + 1, 1.0);

      // Inner octagonal sky-glass observation elevator & spiral-stair core (Photo [00][01][03])
      const coreR = 3.6 * (1.0 - t * 0.46);
      const glassCore = toCleanNonIndexed(new THREE.CylinderGeometry(coreR * 0.95, coreR, tierH - 0.15, 8));
      glassCore.translate(cx, yMid, cz);
      this.pushGeo(zone, 'glassSky', glassCore);

      // Internal illuminated architectural light core & helical steel stair flight
      const glowCore = toCleanNonIndexed(new THREE.CylinderGeometry(0.42, 0.46, tierH - 0.25, 6));
      glowCore.translate(cx, yMid, cz);
      this.pushGeo(zone, 'towerLed', glowCore);

      const stAng0 = yaw + i * 1.15;
      const stAng1 = stAng0 + 1.35;
      this.pushGeo(
        zone,
        'steel',
        createBeamBetween(
          new THREE.Vector3(cx + Math.cos(stAng0) * (coreR + 0.55), baseY + i * tierH + 0.2, cz + Math.sin(stAng0) * (coreR + 0.55)),
          new THREE.Vector3(cx + Math.cos(stAng1) * (coreR + 0.45), baseY + (i + 1) * tierH - 0.2, cz + Math.sin(stAng1) * (coreR + 0.45)),
          0.72,
          0.18
        )
      );

      // 8 Bold Brushed-Silver Steel Diagonal Antiprism Mega-Struts forming the 8 Triangular Space-Frame Facets!
      // Because T is rotated +45° (when i is even) or -45° (when i is odd) relative to B,
      // connect each corner B[c] to its 2 nearest upper corners in T!
      const strutThick = 0.56 * (1.0 - t * 0.34);
      for (let c = 0; c < 4; c++) {
        const sortedT = T.slice().sort((pA, pB) => pA.distanceToSquared(B[c]) - pB.distanceToSquared(B[c]));
        this.pushGeo(zone, 'gymRoof', createBeamBetween(B[c], sortedT[0], strutThick, strutThick));
        this.pushGeo(zone, 'gymRoof', createBeamBetween(B[c], sortedT[1], strutThick, strutThick));
      }

      // Horizontal rotated-square steel perimeter ring beams + cantilevered star-point glass viewing balconies at T!
      const deckCorners = getSquareCorners(i + 1, 1.12); // Projecting triangular star tips!
      const innerCorners = getSquareCorners(i + 1, 0.72);
      for (let c = 0; c < 4; c++) {
        const nc = (c + 1) % 4;
        // Main structural steel ring beam along rotated square edge
        this.pushGeo(zone, 'steel', createBeamBetween(T[c], T[nc], strutThick * 0.92, strutThick * 0.92));
        // Projecting star-point observation deck slab & frameless glass balustrade (Photo [00][03]!)
        this.pushGeo(zone, 'gymRoof', createBeamBetween(deckCorners[c], deckCorners[nc], 0.34, 0.46));
        const railA = deckCorners[c].clone().add(new THREE.Vector3(0, 0.58, 0));
        const railB = deckCorners[nc].clone().add(new THREE.Vector3(0, 0.58, 0));
        this.pushGeo(zone, 'glassSky', createBeamBetween(railA, railB, 0.08, 0.86));
        const topRailA = deckCorners[c].clone().add(new THREE.Vector3(0, 1.04, 0));
        const topRailB = deckCorners[nc].clone().add(new THREE.Vector3(0, 1.04, 0));
        this.pushGeo(zone, 'steel', createBeamBetween(topRailA, topRailB, 0.10, 0.10));
        // Radial cantilever outrigger arm + warm architectural uplight bar beneath each star point (Photo [00][01]!)
        this.pushGeo(zone, 'steel', createBeamBetween(innerCorners[c], deckCorners[c], 0.28, 0.28));
        const ledA = innerCorners[c].clone().add(new THREE.Vector3(0, -0.22, 0));
        const ledB = T[c].clone().add(new THREE.Vector3(0, -0.22, 0));
        this.pushGeo(zone, 'towerLed', createBeamBetween(ledA, ledB, 0.18, 0.16));
      }
    }

    // 3. Tapered Faceted Steel Spire Crown & Lightning Mast (75.2m .. 87.3m, Photo [01][19]!)
    const topC = getSquareCorners(tiers, 0.95);
    const spireApex = new THREE.Vector3(cx, 82.8, cz);
    for (let c = 0; c < 4; c++) {
      this.pushGeo(zone, 'gymRoof', createBeamBetween(topC[c], spireApex, 0.32, 0.32));
    }
    const mastH = Math.max(2.5, totalH - 82.4);
    const spireMast = toCleanNonIndexed(new THREE.CylinderGeometry(0.06, 0.24, mastH, 8));
    spireMast.translate(cx, 82.4 + mastH * 0.5, cz);
    this.pushGeo(zone, 'gymRoof', spireMast);
  }

  /**
   * Fix C3: Always-Visible Library 1F-5F Exterior Architectural Shell
   * Upgraded with true MRY double-height West Colonnade, 3F-5F recessed curtain-glass windows,
   * vertical GRC stone pilasters, warm bamboo louvers, rooftop clerestory & "上海科技大学图书馆" sign.
   */
  private buildLibraryDecorativeExterior(_spec: BuildingSpec): void {
    const zone: CampusZoneId = 'library_central';
    const yaw = degToRad(LIBRARY_ROTATION_DEG);

    // 1. Always-visible 1F-2F Exterior Double-Wall Glass Curtain & GRC Perimeter Piers (y = 0 .. 8.6m)
    const wallH = 8.6;
    const eastWall = libraryLocalToWorld(28.45, wallH * 0.5, -22.0);
    this.pushGeo(zone, 'glassSky', createTransformedBox(0.22, wallH, 40.4, eastWall.x, eastWall.y, eastWall.z, yaw));
    const northWall = libraryLocalToWorld(0.0, wallH * 0.5, -42.45);
    this.pushGeo(zone, 'glassSky', createTransformedBox(56.8, wallH, 0.22, northWall.x, northWall.y, northWall.z, yaw));
    const southAtriumWall = libraryLocalToWorld(0.0, wallH * 0.5, -1.55);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(56.8, wallH, 0.25, southAtriumWall.x, southAtriumWall.y, southAtriumWall.z, yaw));
    const westWallS = libraryLocalToWorld(-28.45, wallH * 0.5, -11.4);
    this.pushGeo(zone, 'glassSky', createTransformedBox(0.25, wallH, 19.2, westWallS.x, westWallS.y, westWallS.z, yaw));
    const westWallN = libraryLocalToWorld(-28.45, wallH * 0.5, -40.6);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(0.25, wallH, 3.2, westWallN.x, westWallN.y, westWallN.z, yaw));

    // Vestibule exterior glazing & GRC walls (y = 0 .. 4.6m, leaving portal door gap Z in [-36.5, -31.5] open!)
    const vestH = 4.6;
    const vestN = libraryLocalToWorld(-37.25, vestH * 0.5, -39.45);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(18.6, vestH, 0.25, vestN.x, vestN.y, vestN.z, yaw));
    const vestS = libraryLocalToWorld(-37.25, vestH * 0.5, -20.55);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(18.6, vestH, 0.25, vestS.x, vestS.y, vestS.z, yaw));
    const vestWN = libraryLocalToWorld(-46.65, vestH * 0.5, -37.9);
    this.pushGeo(zone, 'glassSky', createTransformedBox(0.22, vestH, 2.8, vestWN.x, vestWN.y, vestWN.z, yaw));
    const vestWS = libraryLocalToWorld(-46.65, vestH * 0.5, -26.1);
    this.pushGeo(zone, 'glassSky', createTransformedBox(0.22, vestH, 10.8, vestWS.x, vestWS.y, vestWS.z, yaw));
    const vestTransom = libraryLocalToWorld(-46.65, 4.05, -34.0);
    this.pushGeo(zone, 'bronze', createTransformedBox(0.35, 1.1, 5.0, vestTransom.x, vestTransom.y, vestTransom.z, yaw));

    // Soffit ring at y = 8.6..8.8m & intermediate 2F exterior spandrel at y = 4.25m
    const spandrelE = libraryLocalToWorld(28.65, 4.25, -22.0);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(0.65, 0.48, 41.2, spandrelE.x, spandrelE.y, spandrelE.z, yaw));
    const spandrelN = libraryLocalToWorld(0.0, 4.25, -42.65);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(57.6, 0.48, 0.65, spandrelN.x, spandrelN.y, spandrelN.z, yaw));

    // 2. Upper 3F-5F crown floors (y = 8.8 .. 22.5) with recessed curtain glazing + GRC spandrels & vertical fins!
    const upperGlassN = libraryLocalToWorld(0, 15.65, -37.0);
    this.pushGeo(zone, 'glassSky', createTransformedBox(63.2, 13.5, 11.2, upperGlassN.x, upperGlassN.y, upperGlassN.z, yaw));
    const upperGlassS = libraryLocalToWorld(0, 15.65, -5.0);
    this.pushGeo(zone, 'glassSky', createTransformedBox(63.2, 13.5, 9.2, upperGlassS.x, upperGlassS.y, upperGlassS.z, yaw));
    const upperW = libraryLocalToWorld(-26.0, 15.65, -21.0);
    this.pushGeo(zone, 'glassSky', createTransformedBox(10.2, 13.5, 24.0, upperW.x, upperW.y, upperW.z, yaw));
    const upperE = libraryLocalToWorld(26.0, 15.65, -21.0);
    this.pushGeo(zone, 'glassSky', createTransformedBox(10.2, 13.5, 24.0, upperE.x, upperE.y, upperE.z, yaw));

    // 3F, 4F, 5F horizontal GRC spandrel bands around upper crown
    for (const fy of [9.2, 13.6, 18.0, 22.1]) {
      const bandN = libraryLocalToWorld(0, fy, -37.0);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(64.4, 1.15, 12.2, bandN.x, bandN.y, bandN.z, yaw));
      const bandS = libraryLocalToWorld(0, fy, -5.0);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(64.4, 1.15, 10.2, bandS.x, bandS.y, bandS.z, yaw));
      const bandW = libraryLocalToWorld(-26.0, fy, -21.0);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(11.2, 1.15, 24.4, bandW.x, bandW.y, bandW.z, yaw));
      const bandE = libraryLocalToWorld(26.0, fy, -21.0);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(11.2, 1.15, 24.4, bandE.x, bandE.y, bandE.z, yaw));
    }

    // Vertical GRC stone pilasters around upper 3F-5F facades (West, East, North)
    for (let z = -41; z <= -3; z += 4.2) {
      const pilW = libraryLocalToWorld(-31.7, 15.65, z);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(0.65, 13.7, 0.72, pilW.x, pilW.y, pilW.z, yaw));
      const pilE = libraryLocalToWorld(31.7, 15.65, z);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(0.65, 13.7, 0.72, pilE.x, pilE.y, pilE.z, yaw));
    }
    for (let x = -30; x <= 30; x += 4.6) {
      const pilN = libraryLocalToWorld(x, 15.65, -43.1);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(0.72, 13.7, 0.65, pilN.x, pilN.y, pilN.z, yaw));
    }

    // Overhanging Dark-Bronze + Warm Bamboo Cantilevered Roof Cornice & Atrium Skylight Clerestory (y = 22.6m)
    const roofRim = libraryLocalToWorld(0, 22.7, -22.0);
    this.pushGeo(zone, 'bronze', createTransformedBox(69.2, 0.75, 47.2, roofRim.x, roofRim.y, roofRim.z, yaw));
    this.pushGeo(zone, 'bamboo', createTransformedBox(68.2, 0.16, 46.2, roofRim.x, roofRim.y - 0.42, roofRim.z, yaw));
    const atriumSkylight = libraryLocalToWorld(0, 23.45, -21.0);
    this.pushGeo(zone, 'glassSky', createTransformedBox(38.0, 1.1, 20.0, atriumSkylight.x, atriumSkylight.y, atriumSkylight.z, yaw));

    // NW Portal Canopy Overhang (y = 4.75m) + Monumental Double-Height West Colonnade facing Great Lawn & Fountain!
    const canopyPos = libraryLocalToWorld(-48.5, 4.75, -30.0);
    this.pushGeo(zone, 'libraryGrc', createTransformedBox(6.8, 0.36, 22.4, canopyPos.x, canopyPos.y, canopyPos.z, yaw));
    this.pushGeo(zone, 'bamboo', createTransformedBox(6.2, 0.18, 21.4, canopyPos.x, canopyPos.y - 0.24, canopyPos.z, yaw));
    const canopyPierN = libraryLocalToWorld(-51.2, 2.35, -39.5);
    this.pushGeo(zone, 'bronze', createTransformedBox(0.45, 4.7, 0.45, canopyPierN.x, canopyPierN.y, canopyPierN.z, yaw));
    const canopyPierS = libraryLocalToWorld(-51.2, 2.35, -20.5);
    this.pushGeo(zone, 'bronze', createTransformedBox(0.45, 4.7, 0.45, canopyPierS.x, canopyPierS.y, canopyPierS.z, yaw));

    // Monumental West Colonnade columns along Z = -18 .. -2 supporting overhanging 3F volume
    for (let z = -19; z <= -2; z += 4.25) {
      const colW = libraryLocalToWorld(-31.2, 4.4, z);
      this.pushGeo(zone, 'libraryGrc', createTransformedBox(0.78, 8.8, 0.78, colW.x, colW.y, colW.z, yaw));
    }

    // Decorative outer bamboo/GRC colonnade fins & 3D bronze mullions along East lakeside & North facades
    for (let z = -41; z <= -3; z += 3.8) {
      const finE = libraryLocalToWorld(29.3, 4.4, z);
      this.pushGeo(zone, 'bamboo', createTransformedBox(0.32, 8.8, 0.68, finE.x, finE.y, finE.z, yaw));
      const mulE = libraryLocalToWorld(28.58, 4.3, z);
      this.pushGeo(zone, 'bronze', createTransformedBox(0.26, 8.6, 0.14, mulE.x, mulE.y, mulE.z, yaw));
    }
    for (let x = -26; x <= 26; x += 4.3) {
      const finN = libraryLocalToWorld(x, 4.4, -43.3);
      this.pushGeo(zone, 'bamboo', createTransformedBox(0.55, 8.8, 0.32, finN.x, finN.y, finN.z, yaw));
      const mulN = libraryLocalToWorld(x, 4.3, -42.58);
      this.pushGeo(zone, 'bronze', createTransformedBox(0.14, 8.6, 0.26, mulN.x, mulN.y, mulN.z, yaw));
    }

    // 3. Closed South & Waterfront Wing Shell (Hero Fountain-Bridge & Lake Facade in vis_01 & vis_03!) —
    // 1:1 Rebuilt from Real ShanghaiTech Library Photos [06][19][32]:
    //  (A) Warm Travertine Stone Main Volume with Playful Scattered Square "Musical-Note" Punched Windows!
    //  (B) Boldly Cantilevered 3-Story Glowing Glass "Lantern" Corner Cube (upper left)!
    //  (C) Low 2-Story Panoramic Waterfront Glass Reading Pavilion crowned by THREE ICONIC TILTED CONICAL SKYLIGHT SCOOPS!
    const southWingPlinth = libraryLocalToWorld(18.0, 0.48, 25.0);
    this.pushGeo(zone, 'stone', createTransformedBox(34.2, 0.96, 38.2, southWingPlinth.x, southWingPlinth.y, southWingPlinth.z, yaw));
    const southWingStep = libraryLocalToWorld(0.2, 0.16, 25.0);
    this.pushGeo(zone, 'plazaGranite', createTransformedBox(2.8, 0.32, 28.0, southWingStep.x, southWingStep.y, southWingStep.z, yaw));
    this.registry.registerCollider({
      id: 'col_LIBRARY_south_wing_step_ground',
      zone,
      center: { x: southWingStep.x, y: 0.16, z: southWingStep.z },
      halfExtents: { x: 1.4, y: 0.16, z: 14.0 },
      yawRad: yaw,
      layer: CollisionLayer.GROUND,
    });

    // (C) Low 2-Story Waterfront Panoramic Glass Reading Wing (local X = 17.5, Z = 29.8, y = 0.96..9.1m)
    const readingGlass = libraryLocalToWorld(17.5, 4.9, 29.2);
    this.pushGeo(zone, 'glassSky', createTransformedBox(31.2, 7.9, 25.4, readingGlass.x, readingGlass.y, readingGlass.z, yaw));
    // Slender vertical limestone colonnade piers & bronze mullions along 2-story glass reading hall
    for (let zOff = 17.5; zOff <= 41.0; zOff += 3.9) {
      const colP = libraryLocalToWorld(1.4, 4.9, zOff);
      this.pushGeo(zone, 'stone', createTransformedBox(0.74, 8.0, 0.68, colP.x, colP.y, colP.z, yaw));
      const mulP = libraryLocalToWorld(1.9, 4.9, zOff + 1.95);
      if (zOff + 1.95 <= 41.5) {
        this.pushGeo(zone, 'bronze', createTransformedBox(0.22, 7.8, 0.16, mulP.x, mulP.y, mulP.z, yaw));
      }
    }
    // Wide overhanging limestone & bamboo roof terrace slab of the 2-story reading pavilion (y = 9.05m)
    const readingRoof = libraryLocalToWorld(17.2, 9.12, 29.5);
    this.pushGeo(zone, 'stone', createTransformedBox(34.6, 0.56, 28.2, readingRoof.x, readingRoof.y, readingRoof.z, yaw));
    this.pushGeo(zone, 'bamboo', createTransformedBox(34.0, 0.16, 27.6, readingRoof.x, 8.78, readingRoof.z, yaw));

    // THREE ICONIC TILTED CONICAL SKYLIGHT CHIMNEYS / LIGHT SCOOPS on the 2-story reading pavilion roof (Photos [06][19][32]!!)
    const scoopSpecs: Array<{ lx: number; lz: number; rTop: number; rBot: number; h: number; tiltZ: number }> = [
      { lx: 8.2, lz: 28.5, rTop: 2.05, rBot: 3.15, h: 5.4, tiltZ: 0.11 },
      { lx: 15.8, lz: 33.2, rTop: 1.85, rBot: 2.85, h: 4.8, tiltZ: -0.09 },
      { lx: 13.5, lz: 22.8, rTop: 1.65, rBot: 2.55, h: 4.3, tiltZ: 0.08 },
    ];
    const libQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    for (const sc of scoopSpecs) {
      const scPos = libraryLocalToWorld(sc.lx, 9.3 + sc.h * 0.5, sc.lz);
      const cone = toCleanNonIndexed(new THREE.CylinderGeometry(sc.rTop, sc.rBot, sc.h, 20));
      const tiltQ = libQuat.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.06, 0, sc.tiltZ)));
      cone.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(scPos.x, scPos.y, scPos.z), tiltQ, new THREE.Vector3(1, 1, 1)));
      this.pushGeo(zone, 'stone', cone);

      const skyTopPos = libraryLocalToWorld(sc.lx, 9.3 + sc.h + 0.08, sc.lz);
      const scoopGlass = toCleanNonIndexed(new THREE.CylinderGeometry(sc.rTop * 0.88, sc.rTop * 0.92, 0.28, 18));
      scoopGlass.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(skyTopPos.x, skyTopPos.y, skyTopPos.z), tiltQ, new THREE.Vector3(1, 1, 1)));
      this.pushGeo(zone, 'glassSky', scoopGlass);
    }

    // (A) Tall 5-Story Warm Travertine Stone Main Backing Volume (local X = 21.5, Z = 13.5, y = 0.96..22.4m)
    // with Playful Scattered Square "Musical-Note" Deeply Punched Windows (Photos [06][19][32]!)
    const mainStonePos = libraryLocalToWorld(21.0, 11.7, 13.8);
    this.pushGeo(zone, 'stone', createTransformedBox(26.4, 21.4, 16.8, mainStonePos.x, mainStonePos.y, mainStonePos.z, yaw));
    // Scattered punched square window apertures across the West & South travertine faces
    const punchedWindowsWest: Array<[number, number, number, number]> = [
      // [y, localZ, height, width]
      [11.4, 8.2, 2.2, 2.4], [11.8, 13.6, 1.7, 1.8], [11.2, 18.4, 2.4, 3.2],
      [15.4, 7.4, 1.9, 2.0], [15.8, 11.8, 2.5, 2.6], [15.2, 16.8, 1.6, 1.8], [16.0, 20.2, 2.1, 2.2],
      [19.4, 9.2, 2.2, 2.8], [19.8, 14.8, 1.8, 1.9], [19.3, 19.0, 2.3, 2.4],
    ];
    for (const [wy, wzL, wh, ww] of punchedWindowsWest) {
      const frameP = libraryLocalToWorld(7.72, wy, wzL);
      this.pushGeo(zone, 'bronze', createTransformedBox(0.38, wh + 0.32, ww + 0.32, frameP.x, frameP.y, frameP.z, yaw));
      const paneP = libraryLocalToWorld(7.50, wy, wzL);
      this.pushGeo(zone, 'glassSky', createTransformedBox(0.12, wh, ww, paneP.x, paneP.y, paneP.z, yaw));
    }
    const punchedWindowsSouth: Array<[number, number, number, number]> = [
      [15.2, 11.5, 2.3, 2.5], [15.6, 17.5, 1.8, 1.9], [15.0, 23.5, 2.4, 3.0], [15.8, 29.5, 1.9, 2.0],
      [19.2, 13.0, 1.9, 2.1], [19.6, 19.8, 2.4, 2.6], [19.1, 26.8, 1.8, 2.2],
    ];
    for (const [wy, wxL, wh, ww] of punchedWindowsSouth) {
      const frameP = libraryLocalToWorld(wxL, wy, 22.28);
      this.pushGeo(zone, 'bronze', createTransformedBox(ww + 0.32, wh + 0.32, 0.38, frameP.x, frameP.y, frameP.z, yaw));
      const paneP = libraryLocalToWorld(wxL, wy, 22.50);
      this.pushGeo(zone, 'glassSky', createTransformedBox(ww, wh, 0.12, paneP.x, paneP.y, paneP.z, yaw));
    }
    const mainRoof = libraryLocalToWorld(21.0, 22.65, 13.8);
    this.pushGeo(zone, 'bronze', createTransformedBox(27.8, 0.65, 18.2, mainRoof.x, mainRoof.y, mainRoof.z, yaw));

    // (B) Boldly Cantilevered 3-Story Glowing Glass "Lantern" Corner Cube (local X = 4.2, Y = 16.2, Z = 7.2, Photos [06][32]!)
    const lanternPos = libraryLocalToWorld(4.2, 16.1, 7.2);
    this.pushGeo(zone, 'glassSky', createTransformedBox(11.6, 12.6, 13.4, lanternPos.x, lanternPos.y, lanternPos.z, yaw));
    this.pushGeo(zone, 'bamboo', createTransformedBox(11.4, 0.22, 13.2, lanternPos.x, 9.72, lanternPos.z, yaw));
    this.pushGeo(zone, 'steel', createTransformedBox(12.2, 0.48, 14.0, lanternPos.x, 22.58, lanternPos.z, yaw));
    // Vertical warm-bamboo solar louvers inside the cantilevered Glass Lantern Cube (MRY "Wall of Light"!)
    for (let zL = 1.2; zL <= 13.2; zL += 1.5) {
      const lv = libraryLocalToWorld(-1.55, 16.1, zL);
      this.pushGeo(zone, 'bamboo', createTransformedBox(0.28, 12.2, 0.14, lv.x, lv.y, lv.z, yaw));
    }
    for (let xL = -1.0; xL <= 9.4; xL += 1.6) {
      const lvS = libraryLocalToWorld(xL, 16.1, 13.88);
      this.pushGeo(zone, 'bamboo', createTransformedBox(0.14, 12.2, 0.28, lvS.x, lvS.y, lvS.z, yaw));
    }

    // Monumental backlit architectural signs on Library NW Entrance Canopy & Fountain-Facing West Facade
    const nwSignPos = libraryLocalToWorld(-51.92, 4.78, -30.0);
    this.addArchitecturalSignMesh(
      '上海科技大学图书馆',
      'SHANGHAITECH UNIVERSITY LIBRARY',
      nwSignPos.x,
      nwSignPos.y,
      nwSignPos.z,
      yaw - Math.PI * 0.5,
      8.6,
      1.05
    );
    const westSignPos = libraryLocalToWorld(7.35, 21.05, 18.2);
    this.addArchitecturalSignMesh(
      '上海科技大学图书馆',
      'SHANGHAITECH LIBRARY',
      westSignPos.x,
      westSignPos.y,
      westSignPos.z,
      yaw - Math.PI * 0.5,
      7.2,
      0.98
    );
    // Authentic Solid Cream-Travertine East Gable Walls & 3.6m Circular Crimson ShanghaiTech Crest Emblems on Crescent (Photos [18][32]!)
    // TEACH_CENTER east gable edge [152.9, 159.6] -> [162.7, 134.1]: midpoint (157.8, 146.85), edgeYaw = atan2(25.5, 9.8) = 1.2039 rad, outNormal = (0.9334, 0.3588)
    this.pushGeo(zone, 'stone', createTransformedBox(26.4, 16.4, 0.56, 157.8 + 0.9334 * 0.16, 8.9, 146.85 + 0.3588 * 0.16, 1.2039));
    this.addArchitecturalSignMesh('__CREST__', '2013', 157.8 + 0.9334 * 0.56, 13.0, 146.85 + 0.3588 * 0.56, 1.2039, 3.6, 3.6);
    // ADMIN_CENTER east gable edge [-11.3, 165.5] -> [-20.9, 141.8]: midpoint (-16.1, 153.65), edgeYaw = atan2(23.7, -9.6) = 1.9556 rad, outNormal = (0.9269, -0.3754)
    this.pushGeo(zone, 'stone', createTransformedBox(24.8, 16.4, 0.56, -16.1 + 0.9269 * 0.16, 8.9, 153.65 - 0.3754 * 0.16, 1.9556));
    this.addArchitecturalSignMesh('__CREST__', '2013', -16.1 + 0.9269 * 0.56, 13.0, 153.65 - 0.3754 * 0.56, 1.9556, 3.6, 3.6);
  }

  private buildGreatLawnAndFountain(): void {
    const zone: CampusZoneId = 'library_central';
    // Great Lawn manicured grass pad flush with y = 0.000m physics ground (above -0.028m datum -> zero z-fighting, zero foot burial!)
    this.pushGeo(zone, 'lawn', createFlatPolygonGeo(GREAT_LAWN_POLYGON, -0.008));
    for (let i = 0; i < GREAT_LAWN_POLYGON.length; i++) {
      const [ax, az] = GREAT_LAWN_POLYGON[i];
      const [bx, bz] = GREAT_LAWN_POLYGON[(i + 1) % GREAT_LAWN_POLYGON.length];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const curbYaw = Math.atan2(-dz, dx);
      this.pushGeo(
        zone,
        'plazaGranite',
        createTransformedBox(len + 0.12, 0.022, 0.32, (ax + bx) * 0.5, -0.013, (az + bz) * 0.5, curbYaw)
      );
    }

    // Fountain Plaza circular granite terrace (top y = +0.075m) + full-disc 4-OBB GROUND colliders
    const plazaOuterR = FOUNTAIN_PLAZA_RADIUS + 0.25;
    const plazaGeo = toCleanNonIndexed(
      new THREE.CylinderGeometry(FOUNTAIN_PLAZA_RADIUS, FOUNTAIN_PLAZA_RADIUS + 0.45, 0.09, 32)
    );
    plazaGeo.translate(FOUNTAIN_PLAZA_CENTER.x, 0.03, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'plazaGranite', plazaGeo);
    for (let k = 0; k < 4; k++) {
      this.registry.registerCollider({
        id: `col_fountain_plaza_outer_ground_${k}`,
        zone,
        center: { x: FOUNTAIN_PLAZA_CENTER.x, y: 0.0375, z: FOUNTAIN_PLAZA_CENTER.z },
        halfExtents: {
          x: plazaOuterR * 1.01,
          y: 0.0375,
          z: plazaOuterR * 0.42,
        },
        yawRad: degToRad(k * 45),
        layer: CollisionLayer.GROUND,
      });
    }

    // Outer stepped granite ring (top y = +0.135m) + full-disc 4-OBB GROUND colliders
    const innerRingR = FOUNTAIN_PLAZA_RADIUS * 0.74;
    const stepRing = toCleanNonIndexed(
      new THREE.CylinderGeometry(FOUNTAIN_PLAZA_RADIUS * 0.72, FOUNTAIN_PLAZA_RADIUS * 0.75, 0.13, 28)
    );
    stepRing.translate(FOUNTAIN_PLAZA_CENTER.x, 0.07, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'stone', stepRing);
    for (let k = 0; k < 4; k++) {
      this.registry.registerCollider({
        id: `col_fountain_plaza_inner_ground_${k}`,
        zone,
        center: { x: FOUNTAIN_PLAZA_CENTER.x, y: 0.0675, z: FOUNTAIN_PLAZA_CENTER.z },
        halfExtents: {
          x: innerRingR * 1.01,
          y: 0.0675,
          z: innerRingR * 0.42,
        },
        yawRad: degToRad(k * 45),
        layer: CollisionLayer.GROUND,
      });
    }

    // Tiered Fountain basin at center (radius 3.4m)
    const basinOuter = toCleanNonIndexed(new THREE.CylinderGeometry(3.4, 3.6, 0.55, 24));
    basinOuter.translate(FOUNTAIN_PLAZA_CENTER.x, 0.28, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'libraryGrc', basinOuter);

    const waterDisc = toCleanNonIndexed(new THREE.CylinderGeometry(2.9, 2.9, 0.12, 24));
    waterDisc.translate(FOUNTAIN_PLAZA_CENTER.x, 0.52, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'fountainWater', waterDisc);

    // Tiered central spire & upper bowl
    const spire = toCleanNonIndexed(new THREE.CylinderGeometry(0.45, 0.9, 2.1, 14));
    spire.translate(FOUNTAIN_PLAZA_CENTER.x, 1.15, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'libraryGrc', spire);

    const upperBowl = toCleanNonIndexed(new THREE.CylinderGeometry(1.5, 0.9, 0.35, 16));
    upperBowl.translate(FOUNTAIN_PLAZA_CENTER.x, 2.1, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'libraryGrc', upperBowl);

    const jetColumn = toCleanNonIndexed(new THREE.CylinderGeometry(0.16, 0.32, 1.4, 10));
    jetColumn.translate(FOUNTAIN_PLAZA_CENTER.x, 2.9, FOUNTAIN_PLAZA_CENTER.z);
    this.pushGeo(zone, 'fountainWater', jetColumn);

    // Fountain basin collider
    this.registry.registerCollider({
      id: 'col_fountain_basin',
      zone,
      center: { x: FOUNTAIN_PLAZA_CENTER.x, y: 0.45, z: FOUNTAIN_PLAZA_CENTER.z },
      halfExtents: { x: 3.5, y: 0.45, z: 3.5 },
      yawRad: 0,
      layer: CollisionLayer.BUILDING,
    });
  }

  private buildCuratedQuadsAndFurniture(): void {
    // 1. Landscaped campus quads & plaza aprons flush with y = 0.000m physics ground (above -0.028m datum -> zero z-fighting, zero foot clipping!)
    for (const quad of CAMPUS_TURF_QUADS) {
      const matKey: MaterialKey = quad.kind === 'lawn' ? 'lawn' : 'plazaGranite';
      this.pushGeo(
        quad.zone,
        matKey,
        createFlatPolygonGeo(quad.polygon, quad.kind === 'plaza_granite' ? -0.003 : -0.009)
      );
      for (let i = 0; i < quad.polygon.length; i++) {
        const [ax, az] = quad.polygon[i];
        const [bx, bz] = quad.polygon[(i + 1) % quad.polygon.length];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.8) continue;
        const curbYaw = Math.atan2(-dz, dx);
        this.pushGeo(
          quad.zone,
          'plazaGranite',
          createTransformedBox(len + 0.08, 0.020, 0.24, (ax + bx) * 0.5, -0.013, (az + bz) * 0.5, curbYaw)
        );
      }
    }

    // 1b. Curated Academic Courtyard & Riverside Terrace Architectural Landscape (flush stepping paths at y = 0.000m)
    const courtyardPaths: Array<{ zone: CampusZoneId; x: number; z: number; w: number; d: number; yawDeg: number }> = [
      // SEM North Rotunda Courtyard (vis_02 hero view: x=26..74, z=30..56!) & South Quad
      { zone: 'teaching_east', x: 50.0, z: 44.0, w: 46.0, d: 3.0, yawDeg: -2.0 },
      { zone: 'teaching_east', x: 46.0, z: 44.0, w: 2.8, d: 22.0, yawDeg: 0 },
      { zone: 'teaching_east', x: 72.0, z: 100.0, w: 78.0, d: 3.2, yawDeg: -1.5 },
      { zone: 'teaching_east', x: 64.0, z: 100.0, w: 3.0, d: 24.0, yawDeg: 0 },
      { zone: 'teaching_east', x: 92.0, z: 100.0, w: 3.0, d: 24.0, yawDeg: 0 },
      // SIST Courtyard
      { zone: 'teaching_east', x: 65.0, z: -119.0, w: 76.0, d: 3.2, yawDeg: -2.0 },
      { zone: 'teaching_east', x: 65.0, z: -119.0, w: 3.0, d: 26.0, yawDeg: 0 },
      // SPST Courtyard
      { zone: 'teaching_west', x: -140.0, z: -85.0, w: 36.0, d: 2.8, yawDeg: 22.0 },
      // SLST North Courtyard
      { zone: 'north_research', x: 20.0, z: -312.0, w: 54.0, d: 3.0, yawDeg: -8.0 },
    ];
    for (const cp of courtyardPaths) {
      const yaw = degToRad(cp.yawDeg);
      this.pushGeo(cp.zone, 'plazaGranite', createTransformedBox(cp.w, 0.014, cp.d, cp.x, -0.006, cp.z, yaw));
      this.pushGeo(cp.zone, 'stone', createTransformedBox(cp.w + 0.24, 0.012, cp.d + 0.28, cp.x, -0.009, cp.z, yaw));
    }

    // Manicured evergreen boxwood hedge rows framing courtyards & avenues (0 extra draw calls)
    const hedgeRows: Array<{ zone: CampusZoneId; x: number; z: number; len: number; yawDeg: number }> = [
      { zone: 'teaching_east', x: 36.0, z: 49.5, len: 12.0, yawDeg: -2.0 },
      { zone: 'teaching_east', x: 60.0, z: 49.5, len: 14.0, yawDeg: -2.0 },
      { zone: 'teaching_east', x: 48.0, z: 95.8, len: 18.0, yawDeg: -1.5 },
      { zone: 'teaching_east', x: 78.0, z: 95.5, len: 16.0, yawDeg: -1.5 },
      { zone: 'teaching_east', x: 48.0, z: 104.2, len: 18.0, yawDeg: -1.5 },
      { zone: 'teaching_east', x: 78.0, z: 104.0, len: 16.0, yawDeg: -1.5 },
      { zone: 'teaching_east', x: 48.0, z: -115.0, len: 20.0, yawDeg: -2.0 },
      { zone: 'teaching_east', x: 84.0, z: -115.5, len: 20.0, yawDeg: -2.0 },
      { zone: 'teaching_west', x: -12.0, z: 74.0, len: 16.0, yawDeg: 78.0 },
      { zone: 'teaching_west', x: -10.0, z: 96.0, len: 16.0, yawDeg: 78.0 },
      { zone: 'library_central', x: 162.5, z: 192.5, len: 11.0, yawDeg: 0.0 },
      { zone: 'library_central', x: 162.5, z: 207.5, len: 11.0, yawDeg: 0.0 },
    ];
    for (let hgIdx = 0; hgIdx < hedgeRows.length; hgIdx++) {
      const hg = hedgeRows[hgIdx];
      const yaw = degToRad(hg.yawDeg);
      const cosT = Math.cos(yaw);
      const sinT = Math.sin(yaw);
      this.pushGeo(hg.zone, 'stone', createTransformedBox(hg.len + 0.3, 0.16, 0.92, hg.x, 0.08, hg.z, yaw));
      this.pushGeo(hg.zone, 'lawn', createTransformedBox(hg.len, 0.52, 0.72, hg.x, 0.38, hg.z, yaw));
      const spheres = Math.max(3, Math.floor(hg.len / 1.6));
      for (let s = 0; s < spheres; s++) {
        const lx = -hg.len * 0.44 + (hg.len * 0.88 * s) / Math.max(1, spheres - 1);
        const topTopiary = toCleanNonIndexed(new THREE.SphereGeometry(0.38, 6, 4));
        topTopiary.scale(1.25, 0.72, 0.95);
        topTopiary.translate(hg.x + lx * cosT, 0.62, hg.z - lx * sinT);
        this.pushGeo(hg.zone, 'lawn', topTopiary);
      }
      this.registry.registerCollider({
        id: `col_hedge_row_${hgIdx}`,
        zone: hg.zone,
        center: { x: hg.x, y: 0.45, z: hg.z },
        halfExtents: { x: hg.len * 0.5 + 0.12, y: 0.45, z: 0.46 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    // Outdoor Courtyard Café / Study Tables with Architectural Parasol Umbrellas & Low Landscape Bollard Lamps
    const cafeTables: Array<{ zone: CampusZoneId; x: number; z: number }> = [
      { zone: 'teaching_east', x: 39.5, z: 39.0 },
      { zone: 'teaching_east', x: 54.5, z: 39.0 },
      { zone: 'teaching_east', x: 64.5, z: 45.0 },
      { zone: 'teaching_east', x: 64.0, z: 93.5 },
      { zone: 'teaching_east', x: 64.0, z: 106.5 },
      { zone: 'teaching_east', x: 92.0, z: 93.5 },
      { zone: 'teaching_east', x: 92.0, z: 106.5 },
      { zone: 'teaching_east', x: 56.0, z: -124.5 },
      { zone: 'teaching_east', x: 74.0, z: -124.5 },
      { zone: 'canteens_service_river', x: 264.0, z: -42.0 },
      { zone: 'canteens_service_river', x: 266.5, z: -35.5 },
      { zone: 'canteens_service_river', x: 224.0, z: 50.0 },
    ];
    for (let ctIdx = 0; ctIdx < cafeTables.length; ctIdx++) {
      const ct = cafeTables[ctIdx];
      const tableTop = toCleanNonIndexed(new THREE.CylinderGeometry(0.68, 0.68, 0.06, 12));
      tableTop.translate(ct.x, 0.76, ct.z);
      this.pushGeo(ct.zone, 'bamboo', tableTop);
      this.pushGeo(ct.zone, 'bronze', createTransformedBox(0.08, 2.35, 0.08, ct.x, 1.18, ct.z, 0));
      const canopy = toCleanNonIndexed(new THREE.ConeGeometry(1.55, 0.48, 8));
      canopy.translate(ct.x, 2.42, ct.z);
      this.pushGeo(ct.zone, 'libraryGrc', canopy);
      for (let c = 0; c < 4; c++) {
        const a = c * Math.PI * 0.5 + 0.4;
        const stool = toCleanNonIndexed(new THREE.CylinderGeometry(0.22, 0.20, 0.44, 8));
        stool.translate(ct.x + Math.cos(a) * 1.05, 0.22, ct.z + Math.sin(a) * 1.05);
        this.pushGeo(ct.zone, 'stone', stool);
      }
      this.registry.registerCollider({
        id: `col_cafe_table_${ctIdx}`,
        zone: ct.zone,
        center: { x: ct.x, y: 1.1, z: ct.z },
        halfExtents: { x: 0.85, y: 1.1, z: 0.85 },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    const landscapeBollards: Array<{ zone: CampusZoneId; x: number; z: number }> = [
      { zone: 'teaching_east', x: 55.0, z: 98.0 },
      { zone: 'teaching_east', x: 74.0, z: 98.0 },
      { zone: 'teaching_east', x: 86.0, z: 102.0 },
      { zone: 'teaching_east', x: 54.0, z: -117.0 },
      { zone: 'teaching_east', x: 78.0, z: -117.0 },
      { zone: 'library_central', x: 150.0, z: 196.8 },
      { zone: 'library_central', x: 150.0, z: 203.2 },
      { zone: 'library_central', x: 165.0, z: 196.8 },
      { zone: 'library_central', x: 165.0, z: 203.2 },
    ];
    for (let lbIdx = 0; lbIdx < landscapeBollards.length; lbIdx++) {
      const lb = landscapeBollards[lbIdx];
      this.pushGeo(lb.zone, 'bronze', createTransformedBox(0.16, 0.82, 0.16, lb.x, 0.41, lb.z, 0));
      this.pushGeo(lb.zone, 'towerLed', createTransformedBox(0.14, 0.18, 0.14, lb.x, 0.72, lb.z, 0));
      this.pushGeo(lb.zone, 'bronze', createTransformedBox(0.22, 0.05, 0.22, lb.x, 0.84, lb.z, 0));
      this.registry.registerCollider({
        id: `col_landscape_bollard_${lbIdx}`,
        zone: lb.zone,
        center: { x: lb.x, y: 0.43, z: lb.z },
        halfExtents: { x: 0.16, y: 0.43, z: 0.16 },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    // 2. Flowerbeds with stone planter curbs & layered smooth shrub hedges + rounded floral tufts
    for (const fb of CAMPUS_FLOWERBEDS) {
      const yaw = degToRad(fb.rotationYDeg);
      this.pushGeo(
        fb.zone,
        'stone',
        createTransformedBox(fb.width, 0.32, fb.depth, fb.center.x, 0.16, fb.center.z, yaw)
      );
      this.pushGeo(
        fb.zone,
        'lawn',
        createTransformedBox(fb.width - 0.36, 0.36, fb.depth - 0.36, fb.center.x, 0.18, fb.center.z, yaw)
      );
      const bloomMat: MaterialKey = fb.bloomColor.includes('F5B041') || fb.bloomColor.includes('F59E0B')
        ? 'flowerGold'
        : 'flowerPink';
      const cosT = Math.cos(yaw);
      const sinT = Math.sin(yaw);
      const count = Math.max(2, Math.floor(fb.width / 1.4));
      for (let i = 0; i < count; i++) {
        const lx = -fb.width * 0.36 + (fb.width * 0.72 * i) / Math.max(1, count - 1);
        const wx = fb.center.x + lx * cosT;
        const wz = fb.center.z - lx * sinT;

        // Smooth rounded shrub mound base (optimized 6x4 segments saves ~70k unseen micro-tris)
        const bush = toCleanNonIndexed(new THREE.SphereGeometry(0.42, 6, 4));
        bush.scale(1.18, 0.62, 1.02);
        bush.translate(wx, 0.40, wz);
        this.pushGeo(fb.zone, 'lawn', bush);

        // Layered smooth floral tufts perched organically on the shrub mound (zero crystal rocks)
        for (let b = 0; b < 3; b++) {
          const ang = i * 1.9 + b * 2.09;
          const bx = wx + Math.cos(ang) * 0.22;
          const bz = wz + Math.sin(ang) * 0.18;
          const by = 0.56 + (b === 1 ? 0.08 : 0.02);
          const tuft = toCleanNonIndexed(new THREE.SphereGeometry(0.18, 5, 3));
          tuft.scale(1.15, 0.78, 1.15);
          tuft.translate(bx, by, bz);
          this.pushGeo(fb.zone, bloomMat, tuft);
        }
      }
      this.registry.registerCollider({
        id: `col_flowerbed_${fb.id}`,
        zone: fb.zone,
        center: { x: fb.center.x, y: 0.42, z: fb.center.z },
        halfExtents: { x: fb.width * 0.5, y: 0.42, z: fb.depth * 0.5 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    // 3. Campus park benches (warm bamboo slats + dark bronze legs + solid collider + [E] 落座小憩!)
    for (const bench of CAMPUS_BENCHES) {
      const yaw = degToRad(bench.rotationYDeg);
      const cosT = Math.cos(yaw);
      const sinT = Math.sin(yaw);
      this.pushGeo(
        bench.zone,
        'bamboo',
        createTransformedBox(1.8, 0.1, 0.54, bench.position.x, 0.45, bench.position.z, yaw)
      );
      // Place backrest on rear edge (-0.22 * sinT, -0.22 * cosT) so bench & seated player face the scenic view (+sinT, +cosT)!
      this.pushGeo(
        bench.zone,
        'bamboo',
        createTransformedBox(1.8, 0.36, 0.08, bench.position.x - 0.22 * sinT, 0.72, bench.position.z - 0.22 * cosT, yaw)
      );
      for (const sx of [-0.72, 0.72]) {
        this.pushGeo(
          bench.zone,
          'bronze',
          createTransformedBox(0.1, 0.44, 0.5, bench.position.x + sx * cosT, 0.22, bench.position.z - sx * sinT, yaw)
        );
      }
      this.registry.registerCollider({
        id: `col_${bench.id}`,
        zone: bench.zone,
        center: { x: bench.position.x, y: 0.45, z: bench.position.z },
        halfExtents: { x: 0.92, y: 0.45, z: 0.32 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
      this.registry.registerInteractable({
        id: `sit_${bench.id}`,
        zone: bench.zone,
        position: { x: bench.position.x, y: 0.45, z: bench.position.z },
        radius: 2.4,
        iconType: 'seat',
        promptLabel: '落座小憩',
        onInteract: () => {
          this.registry.eventBus.emit('player:sit', {
            x: bench.position.x + 0.10 * sinT,
            y: 0.0,
            z: bench.position.z + 0.10 * cosT,
            yawRad: yaw + Math.PI,
            label: '校园景观长椅',
          });
        },
      });
    }

    // 4. Campus Student Bike Racks & Parked Shared Bicycles + Wayfinding Fingerpost Signs (0 extra draw calls!)
    const bikeStations: Array<{ zone: CampusZoneId; x: number; z: number; yawDeg: number; count: number }> = [
      { zone: 'library_central', x: 188.5, z: 121.0, yawDeg: -16.5, count: 6 },
      { zone: 'teaching_east', x: 35.0, z: -38.5, yawDeg: 0, count: 6 },
      { zone: 'teaching_west', x: -87.0, z: -11.0, yawDeg: 24, count: 5 },
      { zone: 'canteens_service_river', x: 291.5, z: -135.0, yawDeg: 72, count: 7 },
      { zone: 'canteens_service_river', x: 258.0, z: -45.5, yawDeg: 72, count: 7 },
      { zone: 'canteens_service_river', x: 217.0, z: 61.5, yawDeg: 72, count: 6 },
      { zone: 'sports_dorm', x: 376.5, z: -26.0, yawDeg: 82, count: 6 },
      { zone: 'sports_dorm', x: 329.0, z: 30.0, yawDeg: -14, count: 5 },
    ];
    for (let stIdx = 0; stIdx < bikeStations.length; stIdx++) {
      const st = bikeStations[stIdx];
      const yaw = degToRad(st.yawDeg);
      const cosT = Math.cos(yaw);
      const sinT = Math.sin(yaw);
      const rackLen = st.count * 0.68 + 0.5;
      // Steel ground rack rail
      this.pushGeo(st.zone, 'steel', createTransformedBox(rackLen, 0.06, 0.42, st.x, 0.03, st.z, yaw));
      for (let b = 0; b < st.count; b++) {
        const lx = -rackLen * 0.42 + (rackLen * 0.84 * b) / Math.max(1, st.count - 1);
        const bx = st.x + lx * cosT;
        const bz = st.z - lx * sinT;
        // Wheel hoop
        this.pushGeo(st.zone, 'steel', createTransformedBox(0.06, 0.42, 0.36, bx, 0.24, bz, yaw));
        // Parked bicycle (wheels + colorful frame + handlebars + saddle)
        if (b % 5 !== 3) {
          const frameMat: MaterialKey = b % 3 === 0 ? 'glassSky' : b % 3 === 1 ? 'flowerGold' : 'brick';
          for (const wzOff of [-0.52, 0.52]) {
            const wx = bx + wzOff * sinT;
            const wz = bz + wzOff * cosT;
            const wheel = toCleanNonIndexed(new THREE.TorusGeometry(0.30, 0.032, 4, 8));
            wheel.rotateY(yaw + Math.PI * 0.5);
            wheel.translate(wx, 0.32, wz);
            this.pushGeo(st.zone, 'bronze', wheel);
          }
          // Diamond frame tube & handlebar
          this.pushGeo(st.zone, frameMat, createBoxWithEuler(0.055, 0.72, 0.055, bx, 0.56, bz, degToRad(52), yaw, 0));
          this.pushGeo(st.zone, frameMat, createTransformedBox(0.05, 0.58, 0.05, bx - 0.34 * sinT, 0.66, bz - 0.34 * cosT, yaw));
          this.pushGeo(st.zone, 'steel', createTransformedBox(0.48, 0.04, 0.04, bx - 0.36 * sinT, 0.96, bz - 0.36 * cosT, yaw));
          this.pushGeo(st.zone, 'bronze', createTransformedBox(0.14, 0.06, 0.22, bx + 0.22 * sinT, 0.84, bz + 0.22 * cosT, yaw));
        }
      }
      this.registry.registerCollider({
        id: `col_bike_station_${stIdx}`,
        zone: st.zone,
        center: { x: st.x, y: 0.55, z: st.z },
        halfExtents: { x: rackLen * 0.5, y: 0.55, z: 0.55 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
      this.registry.registerInteractable({
        id: `bike_station_${stIdx}`,
        zone: st.zone,
        position: { x: st.x, y: 0.5, z: st.z },
        radius: 3.6,
        iconType: 'tree',
        promptLabel: '扫码骑行',
        onInteract: () => {
          this.registry.eventBus.emit('player:toggle_bike');
        },
      });
    }

    // 5. Directional Campus Wayfinding Fingerpost Totems at Major Intersections
    const wayfindingPosts: Array<{ zone: CampusZoneId; x: number; z: number; yawDeg: number }> = [
      { zone: 'library_central', x: 168.5, z: 204.2, yawDeg: 15 },
      { zone: 'library_central', x: 185.5, z: 115.0, yawDeg: -25 },
      { zone: 'teaching_east', x: 16.5, z: 54.0, yawDeg: 40 },
      { zone: 'teaching_west', x: -12.5, z: -42.0, yawDeg: -30 },
      { zone: 'canteens_service_river', x: 243.5, z: -16.5, yawDeg: 65 },
      { zone: 'zhongke_gate_garage', x: 454.5, z: -223.8, yawDeg: 0 },
    ];
    for (let wpIdx = 0; wpIdx < wayfindingPosts.length; wpIdx++) {
      const wp = wayfindingPosts[wpIdx];
      const yaw = degToRad(wp.yawDeg);
      this.pushGeo(wp.zone, 'stone', createTransformedBox(0.42, 0.28, 0.42, wp.x, 0.14, wp.z, yaw));
      this.pushGeo(wp.zone, 'bronze', createTransformedBox(0.14, 2.75, 0.14, wp.x, 1.45, wp.z, yaw));
      this.pushGeo(wp.zone, 'brick', createTransformedBox(0.95, 0.20, 0.06, wp.x + 0.32 * Math.cos(yaw), 2.52, wp.z - 0.32 * Math.sin(yaw), yaw));
      this.pushGeo(wp.zone, 'bamboo', createTransformedBox(0.88, 0.18, 0.06, wp.x - 0.28 * Math.sin(yaw), 2.24, wp.z - 0.28 * Math.cos(yaw), yaw + Math.PI * 0.5));
      this.registry.registerCollider({
        id: `col_wayfinding_post_${wpIdx}`,
        zone: wp.zone,
        center: { x: wp.x, y: 1.35, z: wp.z },
        halfExtents: { x: 0.24, y: 1.35, z: 0.24 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    // 6. Parked ShanghaiTech Crimson-White Electric Campus Shuttle Buses, Dual Recycling Bins & Waterside Reed Clusters (0 extra draw calls!)
    const shuttleBuses: Array<{ zone: CampusZoneId; x: number; z: number; yawDeg: number }> = [
      { zone: 'zhongke_gate_garage', x: 443.5, z: -222.2, yawDeg: 2.0 },
      { zone: 'library_central', x: 96.0, z: 171.2, yawDeg: 1.0 },
      { zone: 'canteens_service_river', x: 294.5, z: -210.5, yawDeg: -6.0 },
      { zone: 'sports_dorm', x: 450.2, z: 10.5, yawDeg: 82.0 },
    ];
    for (let bi = 0; bi < shuttleBuses.length; bi++) {
      const sb = shuttleBuses[bi];
      const yaw = degToRad(sb.yawDeg);
      const cosT = Math.cos(yaw);
      const sinT = Math.sin(yaw);
      const toW = (lx: number, lz: number): [number, number] => [
        sb.x + lx * cosT + lz * sinT,
        sb.z - lx * sinT + lz * cosT,
      ];
      // Lower ShanghaiTech Crimson skirt + ivory-white upper coach body + panoramic tinted passenger glass + rooftop A/C pod
      this.pushGeo(sb.zone, 'brick', createTransformedBox(8.6, 0.95, 2.48, sb.x, 0.86, sb.z, yaw));
      this.pushGeo(sb.zone, 'libraryGrc', createTransformedBox(8.56, 1.55, 2.46, sb.x, 2.08, sb.z, yaw));
      this.pushGeo(sb.zone, 'glassSky', createTransformedBox(7.8, 1.02, 2.50, sb.x, 2.05, sb.z, yaw));
      this.pushGeo(sb.zone, 'glassSky', createTransformedBox(8.62, 1.12, 2.26, sb.x, 2.02, sb.z, yaw));
      this.pushGeo(sb.zone, 'libraryGrc', createTransformedBox(3.4, 0.28, 1.65, sb.x, 2.98, sb.z, yaw));
      this.pushGeo(sb.zone, 'bronze', createTransformedBox(8.72, 0.24, 2.52, sb.x, 0.44, sb.z, yaw));
      // 4 rubber tires + silver wheel hubs + glowing LED headlights
      for (const lx of [-2.65, 2.65]) {
        for (const lz of [-1.18, 1.18]) {
          const [wx, wz] = toW(lx, lz);
          const wheel = toCleanNonIndexed(new THREE.CylinderGeometry(0.46, 0.46, 0.28, 12));
          wheel.rotateX(Math.PI * 0.5);
          wheel.rotateY(yaw);
          wheel.translate(wx, 0.46, wz);
          this.pushGeo(sb.zone, 'bronze', wheel);
        }
      }
      for (const lz of [-0.88, 0.88]) {
        const [hx, hz] = toW(4.33, lz);
        this.pushGeo(sb.zone, 'towerLed', createTransformedBox(0.08, 0.18, 0.34, hx, 0.88, hz, yaw));
      }
      this.registry.registerCollider({
        id: `col_shuttle_bus_${bi}`,
        zone: sb.zone,
        center: { x: sb.x, y: 1.5, z: sb.z },
        halfExtents: { x: 4.35, y: 1.5, z: 1.26 },
        yawRad: yaw,
        layer: CollisionLayer.BUILDING,
      });
    }

    // Dual-Compartment Campus Trash & Recycling Bins beside walkways & plazas
    const trashBins: Array<{ zone: CampusZoneId; x: number; z: number; yawDeg: number }> = [
      { zone: 'library_central', x: 134.5, z: 195.8, yawDeg: 0 },
      { zone: 'library_central', x: 183.5, z: 191.2, yawDeg: 0 },
      { zone: 'teaching_east', x: 32.5, z: 51.5, yawDeg: 0 },
      { zone: 'teaching_west', x: -17.5, z: -90.0, yawDeg: 80 },
      { zone: 'zhongke_gate_garage', x: 463.8, z: -235.6, yawDeg: 0 },
      { zone: 'canteens_service_river', x: 256.5, z: -13.0, yawDeg: 72 },
    ];
    for (let tbIdx = 0; tbIdx < trashBins.length; tbIdx++) {
      const tb = trashBins[tbIdx];
      const yaw = degToRad(tb.yawDeg);
      const cosT = Math.cos(yaw);
      const sinT = Math.sin(yaw);
      this.pushGeo(tb.zone, 'bronze', createTransformedBox(0.86, 0.08, 0.40, tb.x, 0.04, tb.z, yaw));
      this.pushGeo(tb.zone, 'bamboo', createTransformedBox(0.36, 0.78, 0.34, tb.x - 0.21 * cosT, 0.46, tb.z + 0.21 * sinT, yaw));
      this.pushGeo(tb.zone, 'steel', createTransformedBox(0.36, 0.78, 0.34, tb.x + 0.21 * cosT, 0.46, tb.z - 0.21 * sinT, yaw));
      this.pushGeo(tb.zone, 'bronze', createTransformedBox(0.92, 0.06, 0.44, tb.x, 0.94, tb.z, yaw));
      this.registry.registerCollider({
        id: `col_trash_bin_${tbIdx}`,
        zone: tb.zone,
        center: { x: tb.x, y: 0.48, z: tb.z },
        halfExtents: { x: 0.46, y: 0.48, z: 0.24 },
        yawRad: yaw,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }

    // Natural Waterside Aquatic Reed & Iris Clumps along Canal & Lake Banks (vis_01, vis_03, vis_08!)
    const reedAnchors: Array<{ zone: CampusZoneId; x: number; z: number }> = [
      { zone: 'library_central', x: 151.5, z: 190.2 },
      { zone: 'library_central', x: 151.2, z: 207.8 },
      { zone: 'library_central', x: 164.0, z: 213.5 },
      { zone: 'library_central', x: 195.8, z: 186.5 },
      { zone: 'library_central', x: 195.2, z: 211.0 },
      { zone: 'canteens_service_river', x: 226.5, z: -18.5 },
      { zone: 'canteens_service_river', x: 239.5, z: -8.5 },
    ];
    for (let ri = 0; ri < reedAnchors.length; ri++) {
      const ra = reedAnchors[ri];
      for (let b = 0; b < 7; b++) {
        const ang = ri * 1.7 + b * 0.92;
        const dist = (b % 3) * 0.34;
        const bladeH = 1.15 + (b % 3) * 0.24;
        const reed = toCleanNonIndexed(new THREE.ConeGeometry(0.08, bladeH, 4));
        reed.rotateZ(((b % 3) - 1) * 0.16);
        reed.rotateY(ang);
        reed.translate(ra.x + Math.cos(ang) * dist, -1.15 + bladeH * 0.5, ra.z + Math.sin(ang) * dist);
        this.pushGeo(ra.zone, 'lawn', reed);
      }
    }

    // 7. Floating Emerald Water-Lily Pads & Pink Lotus Blossoms in Calm Lake Coves (vis_01 & Library Waterfront, 0 extra draw calls!)
    const lilyClusters: Array<{ zone: CampusZoneId; cx: number; cz: number; count: number }> = [
      { zone: 'library_central', cx: 147.2, cz: 193.2, count: 6 },
      { zone: 'library_central', cx: 165.8, cz: 196.4, count: 5 },
      { zone: 'library_central', cx: 198.2, cz: 188.5, count: 7 },
      { zone: 'library_central', cx: 197.6, cz: 209.5, count: 6 },
      { zone: 'canteens_service_river', cx: 229.0, cz: -21.0, count: 6 },
    ];
    for (let li = 0; li < lilyClusters.length; li++) {
      const lc = lilyClusters[li];
      for (let p = 0; p < lc.count; p++) {
        const ang = li * 2.1 + p * 1.15;
        const rad = 0.55 + (p % 3) * 0.62;
        const px = lc.cx + Math.cos(ang) * rad;
        const pz = lc.cz + Math.sin(ang) * rad;
        const pad = toCleanNonIndexed(new THREE.CylinderGeometry(0.34, 0.34, 0.025, 7));
        pad.translate(px, -1.182, pz);
        this.pushGeo(lc.zone, 'lawn', pad);
        if (p % 2 === 0) {
          const lotus = toCleanNonIndexed(new THREE.ConeGeometry(0.11, 0.14, 5));
          lotus.translate(px + 0.05, -1.11, pz - 0.04);
          this.pushGeo(lc.zone, p % 4 === 0 ? 'flowerPink' : 'libraryGrc', lotus);
        }
      }
    }

    // 8. H1 Commercial Street & Riverside Canteen Storefront Awnings + Illuminated Shop Signs + [E] Service Interactables (0 extra draw calls!)
    const storefronts: Array<{
      id: string;
      zone: CampusZoneId;
      titleZh: string;
      subEn: string;
      x: number;
      z: number;
      faceYawRad: number;
      awningMat: MaterialKey;
      ruleId: string;
      lines: [string, string];
    }> = [
      {
        id: 'sf_familymart',
        zone: 'canteens_service_river',
        titleZh: '24h 全家便利店',
        subEn: 'FAMILYMART CONVENIENCE STORE',
        x: 261.2,
        z: -46.5,
        faceYawRad: -1.88,
        awningMat: 'glassSky',
        ruleId: 'family_mart',
        lines: [
          '二食堂首层临河 24 小时便利店 · 支持校园一卡通与移动支付。',
          '热食关东煮、现磨咖啡、冰镇饮品及深夜赶 Due 能量补给全天不断档。',
        ],
      },
      {
        id: 'sf_manner_coffee',
        zone: 'canteens_service_river',
        titleZh: 'Manner · 科大咖啡',
        subEn: 'SHANGHAITECH RIVERSIDE COFFEE',
        x: 224.2,
        z: 48.0,
        faceYawRad: -1.88,
        awningMat: 'brick',
        ruleId: 'canteen_3',
        lines: [
          '三食堂临水露台精品咖啡吧 · 自带杯立减 5 元。',
          '桂花拿铁、冰美式与现烤可颂深受早八师生与科研组会欢迎。',
        ],
      },
      {
        id: 'sf_print_express',
        zone: 'canteens_service_river',
        titleZh: '校园文印 · 顺丰驿站',
        subEn: 'CAMPUS PRINT & EXPRESS HUB',
        x: 236.4,
        z: -94.0,
        faceYawRad: 1.25,
        awningMat: 'bronze',
        ruleId: 'service_center',
        lines: [
          'H1 校园服务中心首层 · 提供学术海报大幅面打印、论文胶装与自助云打印。',
          '顺丰 / 京东 / 邮政校园快递收寄一站通办，凭取件码快速核验。',
        ],
      },
      {
        id: 'sf_waterfront_bistro',
        zone: 'canteens_service_river',
        titleZh: '尚科临水茶餐厅',
        subEn: 'SHANGKE WATERFRONT BISTRO',
        x: 256.4,
        z: -23.5,
        faceYawRad: -1.88,
        awningMat: 'canteen',
        ruleId: 'canteen_2',
        lines: [
          '尚科美食广场临河风味档口 · 烧腊双拼饭、鲜虾云吞面与港式冻柠茶。',
          '午晚高峰后亦开放河畔自习卡座，窗外即是生命河垂柳水景。',
        ],
      },
      {
        id: 'sf_bank_atm',
        zone: 'canteens_service_river',
        titleZh: '上海银行 · 自助服务',
        subEn: 'BANK OF SHANGHAI CAMPUS ATM',
        x: 356.0,
        z: -203.2,
        faceYawRad: Math.PI,
        awningMat: 'flowerGold',
        ruleId: 'family_mart',
        lines: [
          '学生活动中心首层金融自助服务区 · 24h 存取款、奖助学金卡激活与账单打印。',
          '旁设校园一卡通圈存补卡一体机，实时同步门禁与餐厅账户。',
        ],
      },
    ];
    for (const sf of storefronts) {
      const outX = Math.sin(sf.faceYawRad);
      const outZ = Math.cos(sf.faceYawRad);
      // Projecting slanted storefront café awning + warm bamboo fascia bar
      this.pushGeo(
        sf.zone,
        sf.awningMat,
        createBoxWithEuler(4.6, 0.12, 1.45, sf.x + outX * 0.65, 3.02, sf.z + outZ * 0.65, degToRad(14), sf.faceYawRad, 0)
      );
      this.pushGeo(
        sf.zone,
        'bronze',
        createTransformedBox(4.68, 0.14, 0.12, sf.x + outX * 1.32, 2.84, sf.z + outZ * 1.32, sf.faceYawRad)
      );
      this.addArchitecturalSignMesh(sf.titleZh, sf.subEn, sf.x + outX * 0.12, 3.58, sf.z + outZ * 0.12, sf.faceYawRad, 4.2, 0.72);

      const promptShort = sf.titleZh.length > 8 ? sf.titleZh.slice(0, 8) : sf.titleZh;
      this.registry.registerInteractable({
        id: `storefront_${sf.id}`,
        zone: sf.zone,
        position: { x: sf.x + outX * 1.1, y: 0, z: sf.z + outZ * 1.1 },
        radius: 3.8,
        iconType: 'meal',
        promptLabel: promptShort,
        facilityId: sf.ruleId,
        onInteract: (ctx) => {
          const status = this.registry.getFacilityStatus(sf.ruleId, ctx.worldTimeMinutes, ctx.dayOfWeek);
          this.registry.eventBus.emit('inspect:open', {
            title: sf.titleZh,
            iconId: 'food',
            status,
            lines: [...sf.lines],
          });
        },
      });
    }

    // 8b. 6 Illuminated Campus Beverage Vending Machines (自动售货机) at Popular Student Spots (0 extra draw calls!)
    const vendingMachines: Array<{
      id: string;
      zone: CampusZoneId;
      spotLabel: string;
      x: number;
      z: number;
      faceYawRad: number;
    }> = [
      { id: 'vm_service_h1', zone: 'canteens_service_river', spotLabel: 'H1 服务中心连廊', x: 231.5, z: -79.2, faceYawRad: 1.25 },
      { id: 'vm_sist_1', zone: 'teaching_east', spotLabel: '信息学院 1 号楼南廊', x: 53.5, z: -44.2, faceYawRad: 0.0 },
      { id: 'vm_spst_5', zone: 'teaching_west', spotLabel: '物质学院 5 号楼门厅外', x: -101.2, z: -10.8, faceYawRad: 0.41 },
      { id: 'vm_teach_center', zone: 'library_central', spotLabel: '公共教学中心首层骑楼', x: 96.5, z: 154.2, faceYawRad: 0.05 },
      { id: 'vm_dorm_8', zone: 'sports_dorm', spotLabel: '科道书院 8 号楼庭院', x: 392.0, z: -21.2, faceYawRad: 0.14 },
      { id: 'vm_courts', zone: 'sports_dorm', spotLabel: '综合球场西入口', x: 457.2, z: -123.6, faceYawRad: -Math.PI * 0.5 },
    ];
    for (const vm of vendingMachines) {
      const outX = Math.sin(vm.faceYawRad);
      const outZ = Math.cos(vm.faceYawRad);
      const latX = Math.cos(vm.faceYawRad);
      const latZ = -Math.sin(vm.faceYawRad);

      // Crimson & dark-bronze cabinet (1.15m x 2.05m x 0.82m)
      this.pushGeo(vm.zone, 'bronze', createTransformedBox(1.18, 0.12, 0.84, vm.x, 0.06, vm.z, vm.faceYawRad));
      this.pushGeo(vm.zone, 'brick', createTransformedBox(1.15, 1.90, 0.78, vm.x, 1.04, vm.z, vm.faceYawRad));
      this.pushGeo(vm.zone, 'bronze', createTransformedBox(1.20, 0.10, 0.86, vm.x, 2.03, vm.z, vm.faceYawRad));

      // Glowing illuminated beverage display showcase window + glass cover
      const winX = vm.x - latX * 0.13 + outX * 0.39;
      const winZ = vm.z - latZ * 0.13 + outZ * 0.39;
      this.pushGeo(vm.zone, 'towerLed', createTransformedBox(0.74, 1.06, 0.04, winX, 1.34, winZ, vm.faceYawRad));
      this.pushGeo(
        vm.zone,
        'glassSky',
        createTransformedBox(0.78, 1.10, 0.03, winX + outX * 0.02, 1.34, winZ + outZ * 0.02, vm.faceYawRad)
      );

      // NFC / Campus-Card touch payment panel + recessed lower pickup slot
      const payX = vm.x + latX * 0.39 + outX * 0.39;
      const payZ = vm.z + latZ * 0.39 + outZ * 0.39;
      this.pushGeo(vm.zone, 'steel', createTransformedBox(0.20, 0.54, 0.04, payX, 1.32, payZ, vm.faceYawRad));
      this.pushGeo(vm.zone, 'towerLed', createTransformedBox(0.13, 0.22, 0.05, payX, 1.41, payZ, vm.faceYawRad));
      this.pushGeo(
        vm.zone,
        'bronze',
        createTransformedBox(0.76, 0.26, 0.06, vm.x - latX * 0.13 + outX * 0.39, 0.50, vm.z - latZ * 0.13 + outZ * 0.39, vm.faceYawRad)
      );

      this.registry.registerCollider({
        id: `col_${vm.id}`,
        zone: vm.zone,
        center: { x: vm.x, y: 1.05, z: vm.z },
        halfExtents: { x: 0.60, y: 1.05, z: 0.44 },
        yawRad: vm.faceYawRad,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });

      this.registry.registerInteractable({
        id: `interact_${vm.id}`,
        zone: vm.zone,
        position: { x: vm.x + outX * 0.65, y: 0.9, z: vm.z + outZ * 0.65 },
        radius: 2.8,
        iconType: 'meal',
        promptLabel: '自动售货机',
        facilityId: 'family_mart',
        onInteract: (ctx) => {
          const status = this.registry.getFacilityStatus('family_mart', ctx.worldTimeMinutes, ctx.dayOfWeek);
          this.registry.eventBus.emit('inspect:open', {
            title: `校园自助饮品机 · ${vm.spotLabel}`,
            iconId: 'food',
            status,
            lines: [
              '支持校园一卡通贴卡 / 扫码即取 · 冷藏柜恒温 4°C 全天候补货。',
              '现售：无糖乌龙茶、运动电解质水、冰镇气泡美式与坚果能量棒。',
            ],
          });
        },
      });
    }

    // 9. Iconic Perforated Silver-White Sports Pavilion Cube with Giant Projecting Crimson-Red Square Window Frame (Real Photo [30]!)
    // Positioned at (x = 567.5, z = -23.5) just north of the 400m Track East Grandstand — hero landmark in vis_11!
    {
      const pvZone: CampusZoneId = 'sports_dorm';
      const pvx = 567.5;
      const pvz = -23.5;
      const pvW = 15.2;
      const pvH = 14.2;
      const pvYaw = degToRad(-28.0);
      const cosP = Math.cos(pvYaw);
      const sinP = Math.sin(pvYaw);
      const toPv = (lx: number, lz: number): [number, number] => [
        pvx + lx * cosP + lz * sinP,
        pvz - lx * sinP + lz * cosP,
      ];

      // Dark stone podium plinth + crisp silver-white architectural cube body + recessed dark-glass core
      this.pushGeo(pvZone, 'bronze', createTransformedBox(pvW + 0.4, 1.1, pvW + 0.4, pvx, 0.55, pvz, pvYaw));
      this.pushGeo(pvZone, 'libraryGrc', createTransformedBox(pvW, pvH - 1.1, pvW, pvx, 1.1 + (pvH - 1.1) * 0.5, pvz, pvYaw));
      this.pushGeo(pvZone, 'bronze', createTransformedBox(pvW + 0.35, 0.36, pvW + 0.35, pvx, pvH + 0.18, pvz, pvYaw));

      // Giant Bold Projecting Crimson-Red Square Architectural Picture-Window Box on West-Southwest Track-Facing Facade (Photo [30]!)
      const frameR = 2.55; // 5.1m x 5.1m outer crimson square frame protruding 1.25m!
      const frameThick = 0.68;
      const frameDepth = 1.35;
      const frameCy = 7.4;
      const [fwx, fwz] = toPv(-pvW * 0.5 - frameDepth * 0.42, -0.4);
      // Recessed dark window glazing inside the giant red square frame
      this.pushGeo(pvZone, 'glass', createTransformedBox(0.32, frameR * 2 - 0.8, frameR * 2 - 0.8, fwx + 0.42 * cosP, frameCy, fwz - 0.42 * sinP, pvYaw));
      // 4 bold crimson-red ('brick') box beams forming the projecting 3D square picture frame
      this.pushGeo(pvZone, 'brick', createTransformedBox(frameDepth, frameThick, frameR * 2 + frameThick, fwx, frameCy + frameR, fwz, pvYaw));
      this.pushGeo(pvZone, 'brick', createTransformedBox(frameDepth, frameThick, frameR * 2 + frameThick, fwx, frameCy - frameR, fwz, pvYaw));
      const [fLeftX, fLeftZ] = toPv(-pvW * 0.5 - frameDepth * 0.42, -0.4 - frameR);
      const [fRightX, fRightZ] = toPv(-pvW * 0.5 - frameDepth * 0.42, -0.4 + frameR);
      this.pushGeo(pvZone, 'brick', createTransformedBox(frameDepth, frameR * 2 - frameThick, frameThick, fLeftX, frameCy, fLeftZ, pvYaw));
      this.pushGeo(pvZone, 'brick', createTransformedBox(frameDepth, frameR * 2 - frameThick, frameThick, fRightX, frameCy, fRightZ, pvYaw));

      // Playful scattered square pixel perforations across West & South facades (Photo [30]!)
      const pixelOffsets: Array<[number, number, number]> = [
        [11.6, -4.8, 1.15], [12.1, -2.1, 0.85], [11.4, 2.4, 1.25], [12.0, 5.1, 0.95],
        [8.8, -5.4, 1.05], [6.2, -5.2, 0.90], [9.2, 4.6, 1.30], [5.8, 4.8, 1.05],
        [3.4, -3.6, 1.10], [3.2, 0.8, 0.95], [3.6, 4.2, 1.15],
      ];
      for (const [py, pzOff, pSize] of pixelOffsets) {
        const [pxW, pzW] = toPv(-pvW * 0.5 - 0.04, pzOff);
        this.pushGeo(pvZone, 'glass', createTransformedBox(0.18, pSize, pSize, pxW, py, pzW, pvYaw));
        const [pxS, pzS] = toPv(pzOff, pvW * 0.5 + 0.04);
        this.pushGeo(pvZone, 'glass', createTransformedBox(pSize, pSize, 0.18, pxS, py, pzS, pvYaw));
      }

      this.registry.registerCollider({
        id: 'col_stadium_red_frame_pavilion',
        zone: pvZone,
        center: { x: pvx, y: pvH * 0.5, z: pvz },
        halfExtents: { x: pvW * 0.5 + 0.6, y: pvH * 0.5, z: pvW * 0.5 + 0.4 },
        yawRad: pvYaw,
        layer: CollisionLayer.BUILDING,
      });
    }
  }

  private isColliderClearOfNavNodes(
    cx: number,
    cz: number,
    hx: number,
    hz: number,
    yawRad: number,
    minDist = 0.42
  ): boolean {
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    for (let i = 0; i < CAMPUS_NAV_NODES.length; i++) {
      const node = CAMPUS_NAV_NODES[i];
      if (node.id === 'LIB_DOOR_EXT') continue;
      const dx = node.position[0] - cx;
      const dz = node.position[2] - cz;
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;
      const qx = Math.max(-hx, Math.min(hx, lx));
      const qz = Math.max(-hz, Math.min(hz, lz));
      if (Math.hypot(lx - qx, lz - qz) < minDist) {
        return false;
      }
    }
    return true;
  }

  private registerBuildingColliders(spec: BuildingSpec): void {
    const zone = spec.zone;

    if (spec.hasEnterableInterior) {
      // LIBRARY: DO NOT register solid outer OBB over walkable 1F/2F interior!
      // Seal all closed exterior South Travertine Wing, Waterfront 2-Story Reading Pavilion & Colonnade Piers.
      const libYaw = degToRad(LIBRARY_ROTATION_DEG);
      const southWing = libraryLocalToWorld(18.0, 11.25, 25.0);
      this.registry.registerCollider({
        id: 'col_LIBRARY_south_wing',
        zone,
        center: { x: southWing.x, y: 11.25, z: southWing.z },
        halfExtents: { x: 16.0, y: 11.25, z: 18.0 },
        yawRad: libYaw,
        layer: CollisionLayer.BUILDING,
      });

      const travertineGap = libraryLocalToWorld(19.5, 11.2, 4.5);
      this.registry.registerCollider({
        id: 'col_LIBRARY_travertine_gap',
        zone,
        center: { x: travertineGap.x, y: 11.2, z: travertineGap.z },
        halfExtents: { x: 13.5, y: 11.2, z: 6.2 },
        yawRad: libYaw,
        layer: CollisionLayer.BUILDING,
      });

      const readingWing = libraryLocalToWorld(17.5, 4.6, 29.5);
      this.registry.registerCollider({
        id: 'col_LIBRARY_reading_wing',
        zone,
        center: { x: readingWing.x, y: 4.6, z: readingWing.z },
        halfExtents: { x: 16.8, y: 4.6, z: 13.8 },
        yawRad: libYaw,
        layer: CollisionLayer.BUILDING,
      });

      let colIdx = 0;
      for (let z = -19; z <= -2; z += 4.25) {
        const colW = libraryLocalToWorld(-31.2, 4.4, z);
        this.registry.registerCollider({
          id: `col_LIBRARY_west_col_${colIdx++}`,
          zone,
          center: { x: colW.x, y: 4.4, z: colW.z },
          halfExtents: { x: 0.42, y: 4.4, z: 0.42 },
          yawRad: libYaw,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
      }

      for (const [pierId, pz] of [
        ['N', -39.5],
        ['S', -20.5],
      ] as Array<[string, number]>) {
        const pier = libraryLocalToWorld(-51.2, 2.35, pz);
        this.registry.registerCollider({
          id: `col_LIBRARY_canopy_pier_${pierId}`,
          zone,
          center: { x: pier.x, y: 2.35, z: pier.z },
          halfExtents: { x: 0.30, y: 2.35, z: 0.30 },
          yawRad: libYaw,
          layer: CollisionLayer.STRIKEABLE_PROP,
        });
      }
      return;
    }

    if (spec.id === 'SEM_ROTUNDA' || spec.id === 'OBS_TOWER') {
      // Seal circular stepped podiums with 3 rotated OBBs (0°, 60°, 120°) matching true circular base radii
      const h = spec.size[2];
      const baseR =
        spec.id === 'OBS_TOWER'
          ? 15.1
          : Math.min(spec.size[0], spec.size[1]) * 0.5 + 0.55;
      const hx = baseR * 0.92;
      const hz = baseR * 0.54;
      for (let k = 0; k < 3; k++) {
        const rot = degToRad(spec.rotationYDeg + k * 60);
        const layer = this.isColliderClearOfNavNodes(spec.center.x, spec.center.z, hx, hz, rot)
          ? CollisionLayer.BUILDING
          : CollisionLayer.STRIKEABLE_PROP;
        this.registry.registerCollider({
          id: `col_${spec.id}_radial_${k}`,
          zone,
          center: { x: spec.center.x, y: h * 0.5, z: spec.center.z },
          halfExtents: { x: hx, y: h * 0.5, z: hz },
          yawRad: rot,
          layer,
        });
      }
      return;
    }

    if (spec.stylePreset === 'gallery_canopy') {
      // Elevated canopy collider (11.6m for 3-story polygon Warm Galleries, 4.5m for river bridge galleries)
      const h = spec.size[2];
      if (spec.polygon && spec.polygon.length >= 3) {
        for (let i = 0; i < spec.polygon.length; i++) {
          const [ax, az] = spec.polygon[i];
          const [bx, bz] = spec.polygon[(i + 1) % spec.polygon.length];
          const dx = bx - ax;
          const dz = bz - az;
          const len = Math.hypot(dx, dz);
          if (len < 1.0) continue;
          this.registry.registerCollider({
            id: `col_${spec.id}_canopy_${i}`,
            zone,
            center: { x: (ax + bx) * 0.5, y: 11.6 + h * 0.5, z: (az + bz) * 0.5 },
            halfExtents: { x: len * 0.5, y: h * 0.5, z: 1.5 },
            yawRad: Math.atan2(-dz, dx),
            layer: CollisionLayer.BUILDING,
          });
        }
        return;
      }
      this.registry.registerCollider({
        id: `col_${spec.id}_canopy`,
        zone,
        center: { x: spec.center.x, y: 4.5 + h * 0.5, z: spec.center.z },
        halfExtents: { x: spec.size[0] * 0.5, y: h * 0.5, z: spec.size[1] * 0.5 },
        yawRad: degToRad(spec.rotationYDeg),
        layer: CollisionLayer.BUILDING,
      });
      return;
    }

    if (spec.polygon && spec.polygon.length >= 3) {
      const poly = spec.polygon;
      const h = spec.size[2];
      let area2 = 0;
      for (let i = 0; i < poly.length; i++) {
        const [x0, z0] = poly[i];
        const [x1, z1] = poly[(i + 1) % poly.length];
        area2 += x0 * z1 - x1 * z0;
      }
      // Outward normal of edge (dx, dz) is (dz * outSign, -dx * outSign); inward is opposite
      const outSign = area2 >= 0 ? 1 : -1;
      const halfThick = 1.85;

      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i];
        const [bx, bz] = poly[(i + 1) % poly.length];
        const dx = bx - ax;
        const dz = bz - az;
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 0.6) continue;

        const edgeYaw = Math.atan2(-dz, dx);
        const inNx = (-dz / edgeLen) * outSign;
        const inNz = (dx / edgeLen) * outSign;
        const midX = (ax + bx) * 0.5;
        const midZ = (az + bz) * 0.5;

        // Try outer offset +0.28m with +0.24m corner extension to seal 100% of convex corners & stepped plinths;
        // fall back safely if any NavNode lies nearby.
        let cx = midX + inNx * (halfThick - 0.28);
        let cz = midZ + inNz * (halfThick - 0.28);
        let hx = edgeLen * 0.5 + 0.24;
        if (!this.isColliderClearOfNavNodes(cx, cz, hx, halfThick, edgeYaw)) {
          cx = midX + inNx * halfThick;
          cz = midZ + inNz * halfThick;
          hx = Math.max(0.3, edgeLen * 0.5);
          if (!this.isColliderClearOfNavNodes(cx, cz, hx, halfThick, edgeYaw)) {
            cx = midX + inNx * (halfThick + 0.35);
            cz = midZ + inNz * (halfThick + 0.35);
            hx = Math.max(0.3, edgeLen * 0.5 - 0.15);
          }
        }

        this.registry.registerCollider({
          id: `col_${spec.id}_edge_${i}`,
          zone,
          center: { x: cx, y: h * 0.5, z: cz },
          halfExtents: { x: hx, y: h * 0.5, z: halfThick },
          yawRad: edgeYaw,
          layer: CollisionLayer.BUILDING,
        });
      }

      // Seal protruding 4-story corner glass cube atrium on major schools
      if (GLASS_ATRIUM_SCHOOLS.has(spec.id) && poly.length >= 4 && h >= 14.0) {
        let bestCornerIdx = 0;
        let bestCornerDist = -1;
        for (let i = 0; i < poly.length; i++) {
          const dCenter = Math.hypot(poly[i][0] - spec.center.x, poly[i][1] - spec.center.z);
          if (dCenter > bestCornerDist) {
            bestCornerDist = dCenter;
            bestCornerIdx = i;
          }
        }
        const [vx, vz] = poly[bestCornerIdx];
        const [prevX, prevZ] = poly[(bestCornerIdx - 1 + poly.length) % poly.length];
        const [nextX, nextZ] = poly[(bestCornerIdx + 1) % poly.length];
        const eYaw = Math.atan2(-(nextZ - prevZ), nextX - prevX);
        const toCx = spec.center.x - vx;
        const toCz = spec.center.z - vz;
        const toCLen = Math.hypot(toCx, toCz) || 1;
        const atriumX = vx + (toCx / toCLen) * 3.6;
        const atriumZ = vz + (toCz / toCLen) * 3.6;
        const cubeW = 8.4;
        const bodyH = Math.max(3.6, h - 1.5);
        const cubeH = bodyH + 1.15;
        const atriumLayer = this.isColliderClearOfNavNodes(atriumX, atriumZ, cubeW * 0.5, cubeW * 0.5, eYaw)
          ? CollisionLayer.BUILDING
          : CollisionLayer.STRIKEABLE_PROP;
        this.registry.registerCollider({
          id: `col_${spec.id}_glass_atrium`,
          zone,
          center: { x: atriumX, y: 0.88 + cubeH * 0.5, z: atriumZ },
          halfExtents: { x: cubeW * 0.5, y: cubeH * 0.5, z: cubeW * 0.5 },
          yawRad: eYaw,
          layer: atriumLayer,
        });
      }
      return;
    }

    const wings = CONCAVE_WING_MAP[spec.id];
    if (wings) {
      wings.forEach((wing, idx) => {
        const collider: OBBCollider = {
          id: `col_${spec.id}_wing_${idx}`,
          zone,
          center: { x: wing.cx, y: wing.h * 0.5, z: wing.cz },
          halfExtents: { x: wing.w * 0.5, y: wing.h * 0.5, z: wing.d * 0.5 },
          yawRad: degToRad(wing.rotDeg),
          layer: CollisionLayer.BUILDING,
        };
        this.registry.registerCollider(collider);
      });
      return;
    }

    const [w, d, h] = spec.size;
    this.registry.registerCollider({
      id: `col_${spec.id}`,
      zone,
      center: { x: spec.center.x, y: h * 0.5, z: spec.center.z },
      halfExtents: { x: w * 0.5, y: h * 0.5, z: d * 0.5 },
      yawRad: degToRad(spec.rotationYDeg),
      layer: CollisionLayer.BUILDING,
    });
  }

  private registerBuildingPlaque(spec: BuildingSpec): void {
    if (spec.stylePreset === 'gallery_canopy' || spec.hasEnterableInterior) return;

    const mapped = LANDMARK_FACILITY_MAP[spec.id];
    let pos = spec.entrance;
    if (!pos) {
      if (spec.polygon && spec.polygon.length >= 3) {
        pos = this.pickBestPolygonEntrance(spec.polygon);
      } else {
        const [w, d] = spec.size;
        const yaw = degToRad(spec.rotationYDeg);
        const cosT = Math.cos(yaw);
        const sinT = Math.sin(yaw);
        const longAlongX = w >= d;
        const minorLen = longAlongX ? d : w;
        const lx = longAlongX ? 0 : minorLen * 0.5 + 1.8;
        const lz = longAlongX ? minorLen * 0.5 + 1.8 : 0;
        pos = {
          x: spec.center.x + lx * cosT + lz * sinT,
          z: spec.center.z - lx * sinT + lz * cosT,
        };
      }
    }

    const landmarkId = mapped?.landmarkId ?? spec.id;
    const radius = Math.max(5.6, mapped?.radius ?? 5.6);

    const interactable: InteractableSpec = {
      id: `plaque_${spec.id}`,
      zone: spec.zone,
      position: { x: pos.x, y: 0, z: pos.z },
      radius,
      iconType: spec.category === 'canteen' ? 'meal' : 'plaque',
      promptLabel: spec.nameZh.length > 12 ? spec.nameZh.slice(0, 12) : spec.nameZh,
      facilityId: spec.openHoursRuleId,
      onInteract: (ctx) => {
        const landmarks = this.registry.getLandmarkContents();
        const lm = landmarks.find((l) => l.id === landmarkId || l.code === spec.id);
        const ruleId = lm?.hoursRuleId ?? spec.openHoursRuleId ?? 'schools_teach';
        const status = this.registry.getFacilityStatus(ruleId, ctx.worldTimeMinutes, ctx.dayOfWeek);
        const fallbackLine =
          spec.category === 'dorm'
            ? `张江校区书院生活区 · 共 ${spec.floors ?? 6} 层，首层设门禁大堂与自助洗衣房。`
            : spec.category === 'service'
              ? `校园公共保障设施 · 共 ${spec.floors ?? 3} 层，面向师生提供日常医疗、餐饮与后勤服务。`
              : spec.category === 'sports'
                ? `校园体育运动场馆 · 配备室内标准赛场、看台与淋浴更衣区。`
                : `张江校区教学科研楼群 · 共 ${spec.floors ?? 4} 层，连廊贯通各实验室与研讨空间。`;
        const lines = lm
          ? [...lm.inspectLines]
          : [fallbackLine];
        this.registry.eventBus.emit('inspect:open', {
          title: lm ? `${lm.nameZh}` : spec.nameZh,
          iconId: lm?.iconId ?? 'building',
          status,
          lines,
        });
      },
    };
    this.registry.registerInteractable(interactable);
  }

  private pickBestPolygonEntrance(poly: Array<[number, number]>): { x: number; z: number } {
    let area2 = 0;
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      area2 += x0 * z1 - x1 * z0;
    }
    const outSign = area2 >= 0 ? 1 : -1;

    const inPoly = (px: number, pz: number): boolean => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i];
        const [xj, zj] = poly[j];
        if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    let bestScore = -1;
    let bestPos = { x: poly[0][0], z: poly[0][1] };
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + 1) % poly.length];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 1.5) continue;
      const outNx = (dz / len) * outSign;
      const outNz = (-dx / len) * outSign;
      const candX = (ax + bx) * 0.5 + outNx * 2.1;
      const candZ = (az + bz) * 0.5 + outNz * 2.1;
      if (inPoly(candX, candZ)) continue;
      if (len > bestScore) {
        bestScore = len;
        bestPos = { x: candX, z: candZ };
      }
    }
    return bestPos;
  }

  private mountEntranceSign(spec: BuildingSpec, poly: Array<[number, number]>, outSign: number): void {
    if (!SIGN_BUILDINGS.has(spec.id)) return;

    const target = spec.entrance ?? this.pickBestPolygonEntrance(poly);
    let bestDist = Infinity;
    let bestWallX = target.x;
    let bestWallZ = target.z;
    let bestOutNx = 0;
    let bestOutNz = 1;
    let bestNormalYaw = 0;

    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + 1) % poly.length];
      const dx = bx - ax;
      const dz = bz - az;
      const elen = Math.hypot(dx, dz);
      if (elen < 4.5) continue;
      const t = Math.max(0.2, Math.min(0.8, ((target.x - ax) * dx + (target.z - az) * dz) / (elen * elen)));
      const px = ax + dx * t;
      const pz = az + dz * t;
      const d = Math.hypot(target.x - px, target.z - pz);
      if (d < bestDist) {
        bestDist = d;
        bestOutNx = (dz / elen) * outSign;
        bestOutNz = (-dx / elen) * outSign;
        bestWallX = px;
        bestWallZ = pz;
        // PlaneGeometry faces local +Z; rotateY(theta) gives world normal (sin(theta), 0, cos(theta))
        bestNormalYaw = Math.atan2(bestOutNx, bestOutNz);
      }
    }

    const bestMidX = bestWallX + bestOutNx * 0.42;
    const bestMidZ = bestWallZ + bestOutNz * 0.42;
    const signY = Math.min(spec.size[2] - 1.5, 4.35);
    this.addArchitecturalSignMesh(spec.nameZh, spec.nameEn.toUpperCase(), bestMidX, signY, bestMidZ, bestNormalYaw, 5.4, 0.86);

    // 3D Brushed-Bronze Double-Door Entrance Portal Frame & Warm Illuminated Vestibule Glass (0 extra draw calls!)
    const zone = spec.zone;
    const latX = Math.cos(bestNormalYaw);
    const latZ = -Math.sin(bestNormalYaw);

    // Granite threshold step (y = 0..0.09m, registered as walkable GROUND!) + twin bronze portal jambs + cantilevered bronze canopy hood
    const stepX = bestWallX + bestOutNx * 0.72;
    const stepZ = bestWallZ + bestOutNz * 0.72;
    this.pushGeo(
      zone,
      'plazaGranite',
      createTransformedBox(3.8, 0.09, 1.35, stepX, 0.045, stepZ, bestNormalYaw)
    );
    this.registry.registerCollider({
      id: `col_portal_step_ground_${spec.id}`,
      zone,
      center: { x: stepX, y: 0.045, z: stepZ },
      halfExtents: { x: 1.9, y: 0.045, z: 0.68 },
      yawRad: bestNormalYaw,
      layer: CollisionLayer.GROUND,
    });
    for (const side of [-1, 1]) {
      this.pushGeo(
        zone,
        'bronze',
        createTransformedBox(
          0.26,
          3.42,
          0.48,
          bestWallX + latX * side * 1.66 + bestOutNx * 0.42,
          1.71,
          bestWallZ + latZ * side * 1.66 + bestOutNz * 0.42,
          bestNormalYaw
        )
      );
      this.pushGeo(
        zone,
        'steel',
        createTransformedBox(
          0.05,
          0.86,
          0.12,
          bestWallX + latX * side * 0.19 + bestOutNx * 0.49,
          1.18,
          bestWallZ + latZ * side * 0.19 + bestOutNz * 0.49,
          bestNormalYaw
        )
      );
    }
    this.pushGeo(
      zone,
      'bronze',
      createTransformedBox(3.86, 0.26, 1.16, bestWallX + bestOutNx * 0.68, 3.50, bestWallZ + bestOutNz * 0.68, bestNormalYaw)
    );
    this.pushGeo(
      zone,
      'towerLed',
      createTransformedBox(3.15, 0.05, 0.22, bestWallX + bestOutNx * 0.72, 3.35, bestWallZ + bestOutNz * 0.72, bestNormalYaw)
    );
    this.pushGeo(
      zone,
      'glassSky',
      createTransformedBox(3.08, 3.24, 0.14, bestWallX + bestOutNx * 0.36, 1.64, bestWallZ + bestOutNz * 0.36, bestNormalYaw)
    );
    this.pushGeo(
      zone,
      'bronze',
      createTransformedBox(0.10, 3.24, 0.18, bestWallX + bestOutNx * 0.38, 1.64, bestWallZ + bestOutNz * 0.38, bestNormalYaw)
    );

    // 3D Angled Dark-Bronze Campus Directory Info Pedestal (导览铭牌立柱) offset 2.3m to the side of the doorway
    const pedX = bestWallX + latX * 2.32 + bestOutNx * 1.42;
    const pedZ = bestWallZ + latZ * 2.32 + bestOutNz * 1.42;
    this.pushGeo(zone, 'stone', createTransformedBox(0.46, 0.10, 0.38, pedX, 0.05, pedZ, bestNormalYaw));
    this.pushGeo(zone, 'bronze', createTransformedBox(0.16, 1.00, 0.12, pedX, 0.55, pedZ, bestNormalYaw));
    this.pushGeo(
      zone,
      'bronze',
      createBoxWithEuler(0.54, 0.07, 0.40, pedX, 1.08, pedZ, degToRad(32), bestNormalYaw, 0)
    );
    this.pushGeo(
      zone,
      'towerLed',
      createBoxWithEuler(
        0.46,
        0.03,
        0.30,
        pedX + bestOutNx * 0.02,
        1.11,
        pedZ + bestOutNz * 0.02,
        degToRad(32),
        bestNormalYaw,
        0
      )
    );
    this.registry.registerCollider({
      id: `col_plaque_lectern_${spec.id}`,
      zone,
      center: { x: pedX, y: 0.58, z: pedZ },
      halfExtents: { x: 0.28, y: 0.58, z: 0.24 },
      yawRad: bestNormalYaw,
      layer: CollisionLayer.STRIKEABLE_PROP,
    });
  }

  private addArchitecturalSignMesh(
    titleZh: string,
    subtitleEn: string,
    wx: number,
    wy: number,
    wz: number,
    faceYawRad: number,
    width: number,
    height: number
  ): void {
    if (titleZh !== '__CREST__') {
      const backX = wx - Math.sin(faceYawRad) * 0.06;
      const backZ = wz - Math.cos(faceYawRad) * 0.06;
      this.pushGeo('library_central', 'bronze', createTransformedBox(width + 0.24, height + 0.16, 0.10, backX, wy, backZ, faceYawRad));
    } else {
      const backX = wx - Math.sin(faceYawRad) * 0.05;
      const backZ = wz - Math.cos(faceYawRad) * 0.05;
      const disc = toCleanNonIndexed(new THREE.CylinderGeometry(width * 0.48, width * 0.48, 0.12, 20));
      disc.rotateX(Math.PI * 0.5);
      disc.rotateY(faceYawRad);
      disc.translate(backX, wy, backZ);
      this.pushGeo('library_central', 'stone', disc);
    }
    if (this.pendingSigns.length < 40) {
      this.pendingSigns.push({ titleZh, subtitleEn, wx, wy, wz, faceYawRad, width, height });
    }
  }

  /**
   * Packs all 30+ campus architectural building signs, H1/Canteen storefronts & circular crimson ShanghaiTech crest seals
   * into ONE 2048x1280 CanvasTexture Atlas (1 single draw call!).
   */
  private flushSignAtlas(): void {
    if (typeof document === 'undefined' || this.pendingSigns.length === 0) return;

    const cols = 4;
    const rows = 10;
    const cellW = 512;
    const cellH = 128;
    const canvas = document.createElement('canvas');
    canvas.width = cols * cellW; // 2048
    canvas.height = rows * cellH; // 1024
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#181C24';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const signGeos: THREE.BufferGeometry[] = [];
    const quat = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);

    this.pendingSigns.forEach((s, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ox = col * cellW;
      const oy = row * cellH;

      if (s.titleZh === '__CREST__') {
        // Authentic ShanghaiTech Circular Crimson Seal on Warm Limestone Backing (Photo [18]!)
        ctx.fillStyle = '#E8DFCF';
        ctx.fillRect(ox + 2, oy + 2, cellW - 4, cellH - 4);
        ctx.save();
        ctx.translate(ox + cellW * 0.5, oy + cellH * 0.5);
        ctx.scale(cellW / 128, 1.0); // compensate non-square 512x128 atlas cell so circle renders round on square mesh!
        ctx.strokeStyle = '#A6192E';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(0, 0, 52, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 36, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#A6192E';
        ctx.fillRect(-4, -26, 8, 52);
        ctx.fillRect(-20, -10, 40, 6);
        ctx.fillRect(-15, 6, 30, 6);
        ctx.restore();
      } else {
        ctx.fillStyle = '#1B2029';
        ctx.fillRect(ox + 2, oy + 2, cellW - 4, cellH - 4);
        ctx.strokeStyle = '#D4AF6A';
        ctx.lineWidth = 4;
        ctx.strokeRect(ox + 8, oy + 10, cellW - 16, cellH - 20);
        ctx.fillStyle = '#A6192E';
        ctx.fillRect(ox + 20, oy + 24, 10, cellH - 48);

        ctx.fillStyle = '#F6F1E5';
        ctx.font = 'bold 36px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.titleZh, ox + 266, oy + 48);

        ctx.fillStyle = '#D4AF6A';
        ctx.font = '600 16px "Segoe UI", sans-serif';
        ctx.fillText(s.subtitleEn.slice(0, 38), ox + 266, oy + 88);
      }

      // UV bounds (Canvas Y=0 is top -> WebGL UV V=1 is top)
      const u0 = (ox + 4) / canvas.width;
      const u1 = (ox + cellW - 4) / canvas.width;
      const vTop = 1.0 - (oy + 4) / canvas.height;
      const vBot = 1.0 - (oy + cellH - 4) / canvas.height;

      const plane = new THREE.PlaneGeometry(s.width, s.height);
      const uvAttr = plane.getAttribute('uv') as THREE.BufferAttribute;
      // PlaneGeometry indexed vertices: (0,1)=TL, (1,1)=TR, (0,0)=BL, (1,0)=BR
      uvAttr.setXY(0, u0, vTop);
      uvAttr.setXY(1, u1, vTop);
      uvAttr.setXY(2, u0, vBot);
      uvAttr.setXY(3, u1, vBot);

      quat.setFromAxisAngle(yAxis, s.faceYawRad);
      const pos = new THREE.Vector3(
        s.wx + Math.sin(s.faceYawRad) * 0.02,
        s.wy,
        s.wz + Math.cos(s.faceYawRad) * 0.02
      );
      plane.applyMatrix4(new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1)));
      signGeos.push(toCleanNonIndexed(plane));
    });

    const mergedSigns = mergeGeometries(signGeos, false);
    for (const g of signGeos) g.dispose();
    if (!mergedSigns) return;

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color('#FFE4B0'),
      emissiveIntensity: 0.42,
      roughness: 0.32,
      metalness: 0.35,
    });
    this.uniforms.registerCsmMaterial?.(mat);
    this.signDisposables.push(tex, mat);

    const mesh = new THREE.Mesh(mergedSigns, mat);
    mesh.name = 'CampusBuildingSignsAtlas';
    this.group.add(mesh);
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    for (const mat of Object.values(this.materials)) {
      mat.dispose();
    }
    for (const d of this.signDisposables) {
      d.dispose();
    }
    this.signDisposables.length = 0;
    this.dynamicMeshes.length = 0;
  }
}
