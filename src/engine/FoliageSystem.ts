import * as THREE from 'three';
import type { FoliageZoneSpec, QualityTier, Vec3 } from '../types/campus';
import type { GlobalArtUniforms } from './CelMaterialFactory';
import {
  getFoliageCardTexture,
  getProceduralPbrTextures,
} from './ProceduralTextures';

export interface GrassSurfaceConfig {
  turfPolygons: Array<Array<[number, number]>>;
  exclusionPolygons: Array<Array<[number, number]>>;
  exclusionRects?: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
}

interface GeometryPart {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  windWeights: Float32Array;
  colorMix: Float32Array;
}

const MAX_GRASS_BLADES = 48_000;
const MAX_SAKURA_PETALS = 800;

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pointInPolygonXZ(x: number, z: number, poly: Array<[number, number]>): boolean {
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

function mergeGeometryParts(parts: GeometryPart[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (let i = 0; i < parts.length; i++) {
    totalVerts += parts[i].positions.length / 3;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const windWeights = new Float32Array(totalVerts);
  const colorMix = new Float32Array(totalVerts);

  let vOffset = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const count = p.positions.length / 3;
    positions.set(p.positions, vOffset * 3);
    normals.set(p.normals, vOffset * 3);
    uvs.set(p.uvs, vOffset * 2);
    windWeights.set(p.windWeights, vOffset);
    colorMix.set(p.colorMix, vOffset);
    vOffset += count;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('aWindWeight', new THREE.BufferAttribute(windWeights, 1));
  geom.setAttribute('aColorMix', new THREE.BufferAttribute(colorMix, 1));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function buildTaperedTubeBranch(
  points: THREE.Vector3[],
  rBottom: number,
  rTop: number,
  tubularSegments: number,
  radialSegments: number,
  treeHeight: number
): GeometryPart {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const ringVerts = radialSegments + 1;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const windWeights: number[] = [];
  const colorMix: number[] = [];

  const gridPos: THREE.Vector3[][] = [];
  const gridNorm: THREE.Vector3[][] = [];
  const gridU: number[][] = [];
  const gridV: number[][] = [];

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const pt = curve.getPointAt(t);
    const radius = rBottom + (rTop - rBottom) * Math.pow(t, 0.85);
    const N = frames.normals[i];
    const B = frames.binormals[i];

    const rowP: THREE.Vector3[] = [];
    const rowN: THREE.Vector3[] = [];
    const rowU: number[] = [];
    const rowV: number[] = [];

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = -Math.cos(theta);

      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;

      const norm = new THREE.Vector3(nx, ny, nz).normalize();
      const pos = new THREE.Vector3(
        pt.x + radius * norm.x,
        pt.y + radius * norm.y,
        pt.z + radius * norm.z
      );

      rowP.push(pos);
      rowN.push(norm);
      rowU.push(u * 2.0);
      rowV.push(t * 3.0);
    }

    gridPos.push(rowP);
    gridNorm.push(rowN);
    gridU.push(rowU);
    gridV.push(rowV);
  }

  const pushVert = (i: number, j: number) => {
    const p = gridPos[i][j];
    const n = gridNorm[i][j];
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    uvs.push(gridU[i][j], gridV[i][j]);
    const hRatio = Math.max(0, Math.min(1, p.y / treeHeight));
    windWeights.push(hRatio * 0.25);
    colorMix.push(hRatio);
  };

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      pushVert(i, j);
      pushVert(i + 1, j);
      pushVert(i + 1, j + 1);

      pushVert(i, j);
      pushVert(i + 1, j + 1);
      pushVert(i, j + 1);
    }
  }

  void ringVerts;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    windWeights: new Float32Array(windWeights),
    colorMix: new Float32Array(colorMix),
  };
}

function buildWillowTrunkGeometry(): THREE.BufferGeometry {
  const treeH = 5.6;
  const parts: GeometryPart[] = [
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.08, 1.0, 0.04),
        new THREE.Vector3(0.22, 2.1, 0.09),
        new THREE.Vector3(0.36, 3.3, 0.12),
      ],
      0.32,
      0.14,
      7,
      7,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.14, 1.65, 0.06),
        new THREE.Vector3(-0.35, 2.75, 0.35),
        new THREE.Vector3(-1.05, 4.15, 0.72),
        new THREE.Vector3(-1.55, 4.75, 0.96),
      ],
      0.17,
      0.04,
      5,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.30, 2.95, 0.10),
        new THREE.Vector3(0.88, 3.85, 0.40),
        new THREE.Vector3(1.52, 4.65, 0.68),
      ],
      0.13,
      0.04,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.30, 3.0, 0.10),
        new THREE.Vector3(-0.08, 3.95, -0.68),
        new THREE.Vector3(-0.42, 4.75, -1.32),
      ],
      0.13,
      0.04,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.32, 3.1, 0.10),
        new THREE.Vector3(0.75, 4.05, -0.52),
        new THREE.Vector3(1.18, 4.68, -1.04),
      ],
      0.12,
      0.04,
      4,
      6,
      treeH
    ),
  ];
  return mergeGeometryParts(parts);
}

function buildWillowFrondCardsGeometry(): THREE.BufferGeometry {
  const parts: GeometryPart[] = [];
  const canopyCenter = new THREE.Vector3(0.24, 4.05, 0.08);

  // 1. Lush upper domed willow crown cards so branch forks are enveloped in soft billowing foliage (never bare V-sticks!)
  const crownCards = buildCanopyCardClusterGeometry(
    [
      { x: 0.22, y: 4.85, z: 0.08, rx: 1.45, ry: 0.85, rz: 1.45 },
      { x: -0.65, y: 4.45, z: 0.42, rx: 1.15, ry: 0.72, rz: 1.15 },
      { x: 0.95, y: 4.42, z: -0.25, rx: 1.15, ry: 0.72, rz: 1.15 },
    ],
    canopyCenter,
    16,
    1.85,
    5507
  );
  parts.push({
    positions: (crownCards.getAttribute('position') as THREE.BufferAttribute).array as Float32Array,
    normals: (crownCards.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array,
    uvs: (crownCards.getAttribute('uv') as THREE.BufferAttribute).array as Float32Array,
    windWeights: (crownCards.getAttribute('aWindWeight') as THREE.BufferAttribute).array as Float32Array,
    colorMix: (crownCards.getAttribute('aColorMix') as THREE.BufferAttribute).array as Float32Array,
  });

  // 2. Multi-tiered cascading weeping willow curtains
  const rings = [
    { count: 7, rTop: 0.72, rBot: 1.32, topY: 5.45, lenY: 3.25, width: 1.35, phase: 0.15 },
    { count: 9, rTop: 1.28, rBot: 2.08, topY: 5.05, lenY: 3.60, width: 1.52, phase: 0.48 },
    { count: 12, rTop: 1.72, rBot: 2.62, topY: 4.65, lenY: 3.72, width: 1.58, phase: 0.08 },
  ];

  const segments = 3;
  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const angle = (i / ring.count) * Math.PI * 2 + ring.phase;
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const tanX = -dirZ;
      const tanZ = dirX;

      const posArr: number[] = [];
      const normArr: number[] = [];
      const uvArr: number[] = [];
      const windArr: number[] = [];
      const colArr: number[] = [];

      const halfW = ring.width * 0.5;
      const bladeLen = ring.lenY * (0.90 + (i % 3) * 0.08);
      const topY = ring.topY - (i % 2) * 0.18;

      const makeVert = (t: number, side: -1 | 1) => {
        const r = ring.rTop + (ring.rBot - ring.rTop) * Math.sin(t * Math.PI * 0.5);
        const y = topY - t * bladeLen;
        const cx = dirX * r + 0.24;
        const cz = dirZ * r + 0.08;
        const px = cx + tanX * halfW * side;
        const pz = cz + tanZ * halfW * side;
        const p = new THREE.Vector3(px, y, pz);
        const n = new THREE.Vector3().subVectors(p, canopyCenter);
        if (n.lengthSq() > 1e-6) n.normalize();
        else n.set(dirX, 0.25, dirZ).normalize();
        return {
          p,
          n,
          u: side === -1 ? 0 : 1,
          v: 1 - t,
          w: Math.pow(t, 1.35),
          c: t,
        };
      };

      for (let s = 0; s < segments; s++) {
        const t0 = s / segments;
        const t1 = (s + 1) / segments;
        const v0L = makeVert(t0, -1);
        const v0R = makeVert(t0, 1);
        const v1L = makeVert(t1, -1);
        const v1R = makeVert(t1, 1);

        const tris = [v0L, v1L, v1R, v0L, v1R, v0R];
        for (const v of tris) {
          posArr.push(v.p.x, v.p.y, v.p.z);
          normArr.push(v.n.x, v.n.y, v.n.z);
          uvArr.push(v.u, v.v);
          windArr.push(v.w);
          colArr.push(v.c);
        }
      }

      parts.push({
        positions: new Float32Array(posArr),
        normals: new Float32Array(normArr),
        uvs: new Float32Array(uvArr),
        windWeights: new Float32Array(windArr),
        colorMix: new Float32Array(colArr),
      });
    }
  }

  return mergeGeometryParts(parts);
}

function buildSakuraTrunkGeometry(): THREE.BufferGeometry {
  const treeH = 4.8;
  const parts: GeometryPart[] = [
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-0.08, 0.85, 0.04),
        new THREE.Vector3(-0.16, 1.65, 0.08),
        new THREE.Vector3(0.04, 2.45, -0.04),
      ],
      0.27,
      0.11,
      6,
      7,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(-0.12, 1.58, 0.06),
        new THREE.Vector3(0.45, 2.38, 0.34),
        new THREE.Vector3(1.15, 3.20, 0.65),
      ],
      0.14,
      0.04,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(-0.12, 1.62, 0.06),
        new THREE.Vector3(-0.62, 2.45, 0.32),
        new THREE.Vector3(-1.22, 3.26, 0.52),
      ],
      0.14,
      0.04,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(-0.06, 1.88, 0.02),
        new THREE.Vector3(0.08, 2.65, -0.56),
        new THREE.Vector3(0.22, 3.40, -1.16),
      ],
      0.13,
      0.04,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.02, 2.25, -0.03),
        new THREE.Vector3(-0.22, 3.00, 0.48),
        new THREE.Vector3(-0.38, 3.65, 0.98),
      ],
      0.11,
      0.04,
      4,
      6,
      treeH
    ),
  ];
  return mergeGeometryParts(parts);
}

function buildCamphorTrunkGeometry(): THREE.BufferGeometry {
  const treeH = 5.8;
  const parts: GeometryPart[] = [
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.03, 1.15, 0.02),
        new THREE.Vector3(0.06, 2.25, 0.03),
        new THREE.Vector3(-0.04, 3.65, 0.08),
      ],
      0.30,
      0.12,
      6,
      7,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.05, 2.15, 0.02),
        new THREE.Vector3(0.48, 2.95, 0.28),
        new THREE.Vector3(0.95, 3.85, 0.56),
      ],
      0.16,
      0.05,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.05, 2.18, 0.02),
        new THREE.Vector3(-0.46, 3.02, 0.24),
        new THREE.Vector3(-0.96, 3.90, 0.46),
      ],
      0.16,
      0.05,
      4,
      6,
      treeH
    ),
    buildTaperedTubeBranch(
      [
        new THREE.Vector3(0.04, 2.20, 0.02),
        new THREE.Vector3(0.02, 3.08, -0.46),
        new THREE.Vector3(0.04, 3.92, -0.98),
      ],
      0.15,
      0.05,
      4,
      6,
      treeH
    ),
  ];
  return mergeGeometryParts(parts);
}

/**
 * Generates multi-layered curved crossed alpha-tested foliage cluster cards
 * with spherical transferred canopy normals for cohesive Genshin volume lighting.
 */
function buildCanopyCardClusterGeometry(
  lobes: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number }>,
  canopyOrigin: THREE.Vector3,
  cardsPerCanopy: number,
  cardSize: number,
  seed: number
): THREE.BufferGeometry {
  const rng = seededRand(seed);
  const parts: GeometryPart[] = [];
  const planeBase = new THREE.PlaneGeometry(cardSize, cardSize, 2, 1);

  // Subtle ridge curvature on each card so it never reads flat from oblique angles (4 tris instead of 8 -> 50% tri savings, identical silhouette!)
  const pAttr = planeBase.getAttribute('position');
  for (let vi = 0; vi < pAttr.count; vi++) {
    const px = pAttr.getX(vi);
    const r2 = (px * px) / Math.max(0.1, cardSize * cardSize * 0.25);
    pAttr.setZ(vi, (0.35 - r2) * cardSize * 0.18);
  }
  const nonIndexedPlane = planeBase.toNonIndexed();
  planeBase.dispose();

  const srcPos = nonIndexedPlane.getAttribute('position');
  const srcUv = nonIndexedPlane.getAttribute('uv');
  const vertCount = srcPos.count;

  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const mat = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const nSphere = new THREE.Vector3();
  const cardCenter = new THREE.Vector3();

  for (let c = 0; c < cardsPerCanopy; c++) {
    const lobe = lobes[c % lobes.length];
    const u1 = rng();
    const u2 = rng();
    const u3 = rng();
    const theta = u1 * Math.PI * 2;
    const phi = Math.acos(2 * u2 - 1);
    const radScale = 0.45 + 0.55 * Math.cbrt(u3);

    cardCenter.set(
      lobe.x + Math.sin(phi) * Math.cos(theta) * lobe.rx * radScale,
      lobe.y + Math.cos(phi) * lobe.ry * radScale,
      lobe.z + Math.sin(phi) * Math.sin(theta) * lobe.rz * radScale
    );

    // Orient card outward from canopy origin with organic tilt jitter
    const outDir = new THREE.Vector3().subVectors(cardCenter, canopyOrigin).normalize();
    euler.set(
      (rng() - 0.5) * 1.45 + Math.asin(Math.max(-0.9, Math.min(0.9, outDir.y))) * 0.45,
      Math.atan2(outDir.x, outDir.z) + (rng() - 0.5) * 1.5,
      (rng() - 0.5) * 1.25
    );
    quat.setFromEuler(euler);
    const s = 0.78 + rng() * 0.46;
    mat.compose(cardCenter, quat, new THREE.Vector3(s, s, s));

    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const windWeights = new Float32Array(vertCount);
    const colorMix = new Float32Array(vertCount);

    for (let i = 0; i < vertCount; i++) {
      v.fromBufferAttribute(srcPos, i).applyMatrix4(mat);
      positions[i * 3] = v.x;
      positions[i * 3 + 1] = v.y;
      positions[i * 3 + 2] = v.z;

      nSphere.subVectors(v, canopyOrigin);
      if (nSphere.lengthSq() > 1e-6) nSphere.normalize();
      else nSphere.set(0, 1, 0);

      normals[i * 3] = nSphere.x;
      normals[i * 3 + 1] = nSphere.y;
      normals[i * 3 + 2] = nSphere.z;

      uvs[i * 2] = srcUv.getX(i);
      uvs[i * 2 + 1] = srcUv.getY(i);

      windWeights[i] = 0.35 + 0.65 * Math.max(0, Math.min(1, (v.y - 1.8) / 3.8));
      colorMix[i] = Math.max(0, Math.min(1, (v.y - 2.3) / 3.0));
    }

    parts.push({ positions, normals, uvs, windWeights, colorMix });
  }

  nonIndexedPlane.dispose();
  return mergeGeometryParts(parts);
}

function buildSakuraCanopyCardsGeometry(): THREE.BufferGeometry {
  const lobes = [
    { x: 0.0, y: 4.65, z: 0.0, rx: 1.85, ry: 1.15, rz: 1.85 },
    { x: 1.35, y: 3.90, z: 0.72, rx: 1.48, ry: 0.98, rz: 1.48 },
    { x: -1.38, y: 3.95, z: 0.62, rx: 1.46, ry: 0.98, rz: 1.46 },
    { x: 0.82, y: 3.82, z: -1.18, rx: 1.42, ry: 0.95, rz: 1.42 },
    { x: -0.92, y: 3.78, z: -1.08, rx: 1.40, ry: 0.95, rz: 1.40 },
    { x: 0.18, y: 3.38, z: 1.38, rx: 1.32, ry: 0.88, rz: 1.32 },
  ];
  return buildCanopyCardClusterGeometry(lobes, new THREE.Vector3(0, 3.6, 0), 54, 1.88, 8111);
}

function buildCamphorCanopyCardsGeometry(): THREE.BufferGeometry {
  const lobes = [
    { x: 0.0, y: 5.05, z: 0.0, rx: 2.05, ry: 1.28, rz: 2.05 },
    { x: 1.42, y: 4.18, z: 0.42, rx: 1.62, ry: 1.08, rz: 1.62 },
    { x: -1.42, y: 4.22, z: 0.34, rx: 1.62, ry: 1.08, rz: 1.62 },
    { x: 0.16, y: 4.12, z: 1.38, rx: 1.55, ry: 1.04, rz: 1.55 },
    { x: -0.14, y: 4.15, z: -1.36, rx: 1.55, ry: 1.04, rz: 1.55 },
    { x: 0.92, y: 3.65, z: -0.92, rx: 1.35, ry: 0.92, rz: 1.35 },
    { x: -0.92, y: 3.65, z: 0.92, rx: 1.35, ry: 0.92, rz: 1.35 },
  ];
  return buildCanopyCardClusterGeometry(lobes, new THREE.Vector3(0, 4.05, 0), 52, 2.05, 9241);
}

/**
 * 2-blade crossed natural campus turf tuft geometry (4 triangles per tuft -> 76k-96k crossed blades within <2.4M scene triangle budget!).
 */
function buildGrassBladeGeometry(): THREE.BufferGeometry {
  const bladeSpecs = [
    { yaw: 0.25, tilt: 0.068, h: 0.23, w: 0.038, ox: 0.0, oz: 0.0 },
    { yaw: 1.82, tilt: 0.082, h: 0.20, w: 0.035, ox: 0.025, oz: 0.022 },
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const b of bladeSpecs) {
    const cosY = Math.cos(b.yaw);
    const sinY = Math.sin(b.yaw);
    const toW = (lx: number, ly: number, lz: number): [number, number, number] => [
      b.ox + lx * cosY + lz * sinY,
      ly,
      b.oz - lx * sinY + lz * cosY,
    ];
    const yMid = b.h * 0.52;
    const zMid = b.tilt * 0.38;
    const wMid = b.w * 0.58;

    const pBL = toW(-b.w, 0, 0);
    const pBR = toW(b.w, 0, 0);
    const pML = toW(-wMid, yMid, zMid);
    const pMR = toW(wMid, yMid, zMid);
    const pTip = toW(0, b.h, b.tilt);

    const nBase = new THREE.Vector3(sinY * 0.35, 0.88, cosY * 0.35).normalize();
    const nTop = new THREE.Vector3(sinY * 0.45, 0.82, cosY * 0.45).normalize();

    // Lower quad (1 tri pair? Wait: lower trapezoid -> 1 tri + upper tip -> 1 tri = 2 tris per blade = 6 tris total!)
    // Actually lower quad = 2 tris + upper tip = 1 tri -> 3 tris * 3 = 9 tris, OR tapered 2-seg ribbon:
    // Let's use 2 triangles per curved blade (bent quad with narrow 4mm tip -> 6 triangles total per 3-blade tuft!)
    const pTL = toW(-b.w * 0.14, b.h, b.tilt);
    const pTR = toW(b.w * 0.14, b.h, b.tilt);
    void pML;
    void pMR;
    void pTip;

    positions.push(
      ...pBL, ...pBR, ...pTR,
      ...pBL, ...pTR, ...pTL
    );
    normals.push(
      nBase.x, nBase.y, nBase.z,
      nBase.x, nBase.y, nBase.z,
      nTop.x, nTop.y, nTop.z,
      nBase.x, nBase.y, nBase.z,
      nTop.x, nTop.y, nTop.z,
      nTop.x, nTop.y, nTop.z
    );
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function createTreeBarkMaterial(
  uniforms: GlobalArtUniforms,
  playerPosUniform: THREE.IUniform<THREE.Vector3>
): THREE.MeshStandardMaterial {
  const barkSet = getProceduralPbrTextures('bark');
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#B59E8D'),
    map: barkSet.map,
    normalMap: barkSet.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: barkSet.roughnessMap,
    roughness: 0.90,
    metalness: 0.0,
    side: THREE.FrontSide,
  });

  mat.customProgramCacheKey = () => 'foliage_bark_v3';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWindDir = uniforms.uWindDir;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.uniforms.uShadowTint = uniforms.uShadowTint;
    shader.uniforms.uPlayerPos = playerPosUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aWindWeight;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
varying vec3 vBarkWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec3 barkInstPos = vec3( 0.0 );
#ifdef USE_INSTANCING
  barkInstPos = vec3( instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2] );
#endif
float barkPhase = dot( barkInstPos.xz, vec2( 0.17, 0.13 ) );
vec2 barkWind = length( uWindDir ) > 1e-4 ? normalize( uWindDir ) : vec2( 0.85, 0.52 );
float barkSway = sin( uTime * 1.15 + barkPhase ) * 0.06 * aWindWeight * uWindStrength;
transformed.xz += barkWind * barkSway;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 bwPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  bwPos = instanceMatrix * bwPos;
#endif
bwPos = modelMatrix * bwPos;
vBarkWorldPos = bwPos.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uPlayerPos;
varying vec3 vBarkWorldPos;
float barkBayer4( vec2 p ) {
  vec2 c = floor( mod( p, 4.0 ) );
  float idx = c.y * 4.0 + c.x;
  if ( idx < 0.5 ) return 0.0625;
  if ( idx < 1.5 ) return 0.5625;
  if ( idx < 2.5 ) return 0.1875;
  if ( idx < 3.5 ) return 0.6875;
  if ( idx < 4.5 ) return 0.8125;
  if ( idx < 5.5 ) return 0.3125;
  if ( idx < 6.5 ) return 0.9375;
  if ( idx < 7.5 ) return 0.4375;
  if ( idx < 8.5 ) return 0.25;
  if ( idx < 9.5 ) return 0.75;
  if ( idx < 10.5 ) return 0.125;
  if ( idx < 11.5 ) return 0.625;
  if ( idx < 12.5 ) return 1.0;
  if ( idx < 13.5 ) return 0.5;
  if ( idx < 14.5 ) return 0.875;
  return 0.375;
}`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
{
  vec3 targetP = uPlayerPos + vec3( 0.0, 1.25, 0.0 );
  vec3 seg = targetP - cameraPosition;
  float segLen = length( seg );
  float camDist = length( vBarkWorldPos - cameraPosition );
  float barkAlpha = smoothstep( 0.75, 2.45, camDist );
  if ( segLen > 0.25 ) {
    vec3 segDir = seg / segLen;
    float proj = dot( vBarkWorldPos - cameraPosition, segDir );
    if ( proj > 0.15 && proj < segLen - 0.35 ) {
      float perpDist = length( ( vBarkWorldPos - cameraPosition ) - segDir * proj );
      float coneAlpha = smoothstep( 0.48, 1.55, perpDist );
      barkAlpha = min( barkAlpha, mix( 0.16, 1.0, coneAlpha ) );
    }
  }
  if ( barkAlpha < 0.99 && barkAlpha < barkBayer4( gl_FragCoord.xy ) ) {
    discard;
  }
}`
      );
  };

  uniforms.registerCsmMaterial?.(mat);

  return mat;
}

function createFoliageCardMaterial(
  uniforms: GlobalArtUniforms,
  opts: {
    map: THREE.Texture;
    colorRoot: string;
    colorTip: string;
    shadowColor: string;
    backlitColor: string;
    translucency: number;
    treeHeight: number;
    pendulumSway?: boolean;
    seasonalVar?: boolean;
  }
): { material: THREE.MeshStandardMaterial; depthMaterial: THREE.MeshDepthMaterial } {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    map: opts.map,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: 0.68,
    metalness: 0.0,
    envMapIntensity: 0.62,
  });

  const foliageUniforms = {
    uTime: uniforms.uTime,
    uWindDir: uniforms.uWindDir,
    uWindStrength: uniforms.uWindStrength,
    uSunDir: uniforms.uSunDir,
    uSunColor: uniforms.uSunColor,
    uShadowTint: uniforms.uShadowTint,
    uSkyTopColor: uniforms.uSkyTopColor,
    uSkyHorizonColor: uniforms.uSkyHorizonColor,
    uNightFactor: uniforms.uNightFactor,
    uColorRoot: { value: new THREE.Color(opts.colorRoot) },
    uColorTip: { value: new THREE.Color(opts.colorTip) },
    uShadowColor: { value: new THREE.Color(opts.shadowColor) },
    uBacklitColor: { value: new THREE.Color(opts.backlitColor) },
    uTranslucency: { value: opts.translucency },
    uTreeHeight: { value: opts.treeHeight },
    uPendulumSway: { value: opts.pendulumSway ? 1.0 : 0.0 },
    uSeasonalVar: { value: opts.seasonalVar ? 1.0 : 0.0 },
  };

  const injectWindVertex = (vert: string): string =>
    vert
      .replace(
        '#include <common>',
        `#include <common>
attribute float aWindWeight;
attribute float aColorMix;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform float uTreeHeight;
uniform float uPendulumSway;
varying float vFolColorMix;
varying float vFolTreeSeed;
varying vec3 vFolWorldPos;
varying vec3 vFolWorldNormal;
varying float vFolViewDist;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vFolColorMix = aColorMix;
vec3 folInstPos = vec3( 0.0 );
#ifdef USE_INSTANCING
  folInstPos = vec3( instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2] );
#else
  folInstPos = vec3( modelMatrix[3][0], modelMatrix[3][1], modelMatrix[3][2] );
#endif
vFolTreeSeed = fract( sin( dot( floor( folInstPos.xz * 0.5 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
float folPhase = dot( folInstPos.xz, vec2( 0.17, 0.13 ) );
float folGust = sin( uTime * 0.48 + folPhase * 0.5 ) * 0.5 + 0.5;
float folHWeight = clamp( transformed.y / max( uTreeHeight, 0.5 ), 0.0, 1.0 );
vec2 folWind = length( uWindDir ) > 1e-4 ? normalize( uWindDir ) : vec2( 0.85, 0.52 );

if ( uPendulumSway > 0.5 ) {
  float crownSway = sin( uTime * 1.15 + folPhase ) * ( 0.05 + 0.08 * folGust ) * folHWeight * uWindStrength;
  float curtainWave = sin( uTime * 1.55 + folPhase + transformed.x * 0.95 + transformed.z * 0.85 )
    * ( 0.14 + 0.20 * folGust ) * aWindWeight * uWindStrength;
  float crossFlutter = cos( uTime * 2.3 + transformed.y * 1.4 + folPhase ) * 0.05 * aWindWeight * uWindStrength;
  transformed.x += ( crownSway + curtainWave ) * folWind.x - crossFlutter * folWind.y;
  transformed.z += ( crownSway + curtainWave ) * folWind.y + crossFlutter * folWind.x;
  transformed.y += abs( curtainWave ) * 0.14;
} else {
  float mainSway = sin( uTime * 1.25 + folPhase ) * ( 0.07 + 0.13 * folGust ) * folHWeight * folHWeight * uWindStrength;
  float leafFlutter = sin( uTime * 3.4 + transformed.x * 2.0 + transformed.z * 1.8 + folPhase ) * 0.07 * aWindWeight * uWindStrength;
  transformed.x += ( mainSway + leafFlutter ) * folWind.x + leafFlutter * 0.35;
  transformed.z += ( mainSway + leafFlutter ) * folWind.y;
  transformed.y -= abs( mainSway ) * 0.12;
}`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 fwPos = vec4( transformed, 1.0 );
vec3 fwNorm = objectNormal;
#ifdef USE_INSTANCING
  fwPos = instanceMatrix * fwPos;
  fwNorm = mat3( instanceMatrix ) * fwNorm;
#endif
fwPos = modelMatrix * fwPos;
fwNorm = normalize( mat3( modelMatrix ) * fwNorm );
vFolWorldPos = fwPos.xyz;
vFolWorldNormal = fwNorm;
vFolViewDist = length( cameraPosition - fwPos.xyz );`
      );

  mat.customProgramCacheKey = () =>
    `foliage_card_v3_${opts.pendulumSway ? 1 : 0}_${opts.seasonalVar ? 1 : 0}`;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, foliageUniforms);

    shader.vertexShader = injectWindVertex(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uColorRoot;
uniform vec3 uColorTip;
uniform vec3 uShadowColor;
uniform vec3 uBacklitColor;
uniform float uTranslucency;
uniform float uSeasonalVar;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizonColor;
uniform float uNightFactor;
varying float vFolColorMix;
varying float vFolTreeSeed;
varying vec3 vFolWorldPos;
varying vec3 vFolWorldNormal;
varying float vFolViewDist;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
vec3 cRoot = uColorRoot;
vec3 cTip = uColorTip;
if ( uSeasonalVar > 0.5 ) {
  // Authentic ShanghaiTech campus tree diversity (Photos [02][11][17]):
  // 64% Deep Emerald Camphor (香樟), 21% Sunlit Golden Ginkgo (银杏), 15% Russet Dawn-Redwood (水杉)!
  if ( vFolTreeSeed > 0.85 ) {
    // Russet-amber Metasequoia / Dawn Redwood (水杉)
    cRoot = vec3( 0.62, 0.25, 0.11 );
    cTip = vec3( 0.96, 0.52, 0.22 );
  } else if ( vFolTreeSeed > 0.64 ) {
    // Golden-yellow Ginkgo (银杏)
    cRoot = vec3( 0.72, 0.54, 0.12 );
    cTip = vec3( 1.02, 0.86, 0.30 );
  } else {
    // Natural botanical emerald variance across individual Camphor trees
    float vShift = ( vFolTreeSeed - 0.32 ) * 0.18;
    cRoot *= vec3( 1.0 + vShift * 0.5, 1.0 + vShift * 0.25, 1.0 - vShift * 0.3 );
    cTip *= vec3( 1.0 + vShift * 0.6, 1.0 + vShift * 0.2, 1.0 - vShift * 0.3 );
  }
}
diffuseColor.rgb *= mix( cRoot, cTip, clamp( vFolColorMix, 0.0, 1.0 ) );`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 fN = normalize( vFolWorldNormal );
  vec3 fV = normalize( cameraPosition - vFolWorldPos );
  vec3 fL = normalize( uSunDir );

  vec3 safeAlb = max( diffuseColor.rgb, vec3( 0.002 ) );
  float dLum = dot( reflectedLight.directDiffuse / safeAlb, vec3( 0.299, 0.587, 0.114 ) );
  float fBand1 = smoothstep( 0.05, 0.15, dLum );
  float fBand2 = smoothstep( 0.28, 0.44, dLum );

  vec3 coolShadow = mix( uShadowColor * diffuseColor.rgb * 1.4, diffuseColor.rgb * uShadowTint, 0.45 );
  coolShadow = mix( coolShadow, diffuseColor.rgb * uShadowTint, uNightFactor * 0.65 ) * 0.30;
  vec3 midTone = mix( coolShadow, diffuseColor.rgb * 0.72, 0.70 );
  vec3 litTone = reflectedLight.directDiffuse * 1.15 + diffuseColor.rgb * uSunColor * 0.10;
  vec3 folCel = mix( coolShadow, midTone, fBand1 );
  folCel = mix( folCel, litTone, fBand2 );
  reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, folCel, 0.62 );

  // Backlit subsurface scattering glow
  float sss = pow( max( dot( fV, -fL ), 0.0 ), 3.0 ) * uTranslucency;
  reflectedLight.indirectDiffuse += sss * uBacklitColor * uSunColor * 0.55 * ( 1.0 - 0.6 * uNightFactor );

  // Soft anime sky fill + rim light
  reflectedLight.indirectDiffuse += diffuseColor.rgb * mix( uSkyHorizonColor, uSkyTopColor, 0.45 ) * 0.14;
  float rimDot = 1.0 - max( dot( fN, fV ), 0.0 );
  float rimMask = smoothstep( 0.58, 0.88, rimDot ) * smoothstep( -0.25, 0.5, dot( fN, fL ) );
  reflectedLight.indirectSpecular += rimMask * uBacklitColor * 0.26 * ( 1.0 - 0.55 * uNightFactor );
}`
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
float folFog = smoothstep( 300.0, 1020.0, vFolViewDist );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uSkyHorizonColor, folFog * 0.45 );`
      );
  };

  uniforms.registerCsmMaterial?.(mat);

  // Matching alpha-tested depth material for crisp CSM shadows on swaying leaves
  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: opts.map,
    alphaTest: 0.26,
    side: THREE.DoubleSide,
  });
  depthMaterial.customProgramCacheKey = () =>
    `foliage_depth_v2_${opts.pendulumSway ? 1 : 0}`;
  depthMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWindDir = uniforms.uWindDir;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.uniforms.uTreeHeight = foliageUniforms.uTreeHeight;
    shader.uniforms.uPendulumSway = foliageUniforms.uPendulumSway;
    shader.vertexShader = injectWindVertex(shader.vertexShader);
  };

  return { material: mat, depthMaterial };
}

function createGrassMaterial(
  uniforms: GlobalArtUniforms,
  playerPosUniform: THREE.IUniform<THREE.Vector3>
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.55,
  });

  const grassUniforms = {
    uTime: uniforms.uTime,
    uWindDir: uniforms.uWindDir,
    uWindStrength: uniforms.uWindStrength,
    uSunDir: uniforms.uSunDir,
    uSunColor: uniforms.uSunColor,
    uShadowTint: uniforms.uShadowTint,
    uSkyTopColor: uniforms.uSkyTopColor,
    uSkyHorizonColor: uniforms.uSkyHorizonColor,
    uNightFactor: uniforms.uNightFactor,
    uPlayerPos: playerPosUniform,
  };

  mat.customProgramCacheKey = () => 'grass_blade_v2';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, grassUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform vec3 uPlayerPos;
varying float vGrassTip;
varying vec3 vGrassWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
#ifdef USE_UV
  vGrassTip = uv.y;
#else
  vGrassTip = clamp( position.y / 0.42, 0.0, 1.0 );
#endif
vec3 gInstPos = vec3( 0.0 );
#ifdef USE_INSTANCING
  gInstPos = vec3( instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2] );
#endif
vec2 gWind = length( uWindDir ) > 1e-4 ? normalize( uWindDir ) : vec2( 0.85, 0.52 );
float gPhase = dot( gInstPos.xz, vec2( 0.24, 0.19 ) );
float gustWave = sin( uTime * 2.1 + gPhase ) * 0.55 + sin( uTime * 3.7 + gInstPos.x * 0.7 ) * 0.25;
float tipBend = vGrassTip * vGrassTip * ( 0.09 + 0.07 * gustWave ) * uWindStrength;

// Player proximity bend + coherent world-space wind displacement
vec2 toBlade = gInstPos.xz - uPlayerPos.xz;
float pDist = length( toBlade );
float pushFactor = ( 1.0 - smoothstep( 0.15, 1.25, pDist ) ) * vGrassTip;
vec2 pushDir = pDist > 1e-4 ? toBlade / pDist : gWind;

vec3 worldDisp = vec3(
  gWind.x * tipBend + pushDir.x * pushFactor * 0.26,
  -pushFactor * 0.11 - abs( tipBend ) * 0.14,
  gWind.y * tipBend + pushDir.y * pushFactor * 0.26
);
#ifdef USE_INSTANCING
  vec3 axX = instanceMatrix[0].xyz;
  vec3 axY = instanceMatrix[1].xyz;
  vec3 axZ = instanceMatrix[2].xyz;
  transformed.x += dot( worldDisp, axX ) / max( dot( axX, axX ), 1e-4 );
  transformed.y += dot( worldDisp, axY ) / max( dot( axY, axY ), 1e-4 );
  transformed.z += dot( worldDisp, axZ ) / max( dot( axZ, axZ ), 1e-4 );
#else
  transformed += worldDisp;
#endif`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 gwPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  gwPos = instanceMatrix * gwPos;
#endif
gwPos = modelMatrix * gwPos;
vGrassWorldPos = gwPos.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform vec3 uSkyHorizonColor;
uniform float uNightFactor;
varying float vGrassTip;
varying vec3 vGrassWorldPos;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
// Calibrated deep botanical emerald grass matching 2K turf PBR ground seamlessly (zero pale spikes!)
float patchNoise = 0.5 + 0.5 * sin( vGrassWorldPos.x * 0.14 ) * cos( vGrassWorldPos.z * 0.16 );
vec3 rootCol = vec3( 0.065, 0.175, 0.042 );
vec3 midCol = mix( vec3( 0.115, 0.295, 0.072 ), vec3( 0.155, 0.355, 0.088 ), patchNoise );
vec3 tipCol = mix( vec3( 0.205, 0.445, 0.115 ), vec3( 0.285, 0.535, 0.145 ), patchNoise );
diffuseColor.rgb *= mix( rootCol, mix( midCol, tipCol, smoothstep( 0.25, 1.0, vGrassTip ) ), smoothstep( 0.0, 0.42, vGrassTip ) );`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 gV = normalize( cameraPosition - vGrassWorldPos );
  vec3 gL = normalize( uSunDir );
  float tipSss = pow( max( dot( gV, -gL ), 0.0 ), 3.0 ) * vGrassTip * 0.55 * ( 1.0 - 0.6 * uNightFactor );
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uSunColor * tipSss;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uShadowTint * 0.08;
}`
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
float gDist = length( cameraPosition - vGrassWorldPos );
float gFog = smoothstep( 260.0, 920.0, gDist );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uSkyHorizonColor, gFog * 0.45 );`
      );
  };

  uniforms.registerCsmMaterial?.(mat);

  return mat;
}

const PETAL_VERTEX_SHADER = /* glsl */ `
attribute vec4 aSeed;

uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform vec3 uCameraAnchor;

varying float vShade;
varying float vViewDist;

void main() {
  vec3 boxSize = vec3(60.0, 20.0, 60.0);
  vec2 safeWind = length(uWindDir) > 1e-4 ? normalize(uWindDir) : vec2(0.85, 0.52);

  float fallSpeed = 1.05 + fract(aSeed.w * 7.13) * 0.65;
  float driftSpeed = (1.15 + fract(aSeed.w * 3.71) * 0.6) * uWindStrength;

  vec3 travel = vec3(safeWind.x * driftSpeed, -fallSpeed, safeWind.y * driftSpeed) * uTime;
  vec3 basePos = aSeed.xyz + travel;
  vec3 wrapped = mod(basePos - uCameraAnchor + boxSize * 0.5, boxSize) - boxSize * 0.5;

  float flutterPhase = uTime * (1.8 + aSeed.w * 1.4) + aSeed.x * 0.37;
  wrapped.x += sin(flutterPhase) * 0.45;
  wrapped.z += cos(flutterPhase * 0.85) * 0.45;
  vec3 worldCenter = uCameraAnchor + wrapped;

  float rx = flutterPhase * 1.25;
  float ry = flutterPhase * 0.9 + aSeed.z;
  float cx = cos(rx);
  float sx = sin(rx);
  float cy = cos(ry);
  float sy = sin(ry);

  vec3 localP = position;
  vec3 rotX = vec3(localP.x, localP.y * cx - localP.z * sx, localP.y * sx + localP.z * cx);
  vec3 rotXY = vec3(rotX.x * cy + rotX.z * sy, rotX.y, -rotX.x * sy + rotX.z * cy);

  vec3 worldPos = worldCenter + rotXY;
  vShade = 0.5 + 0.5 * sin(flutterPhase + aSeed.w * 6.2831);
  vViewDist = length(cameraPosition - worldPos);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const PETAL_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunColor;
uniform vec3 uSkyHorizonColor;
uniform float uNightFactor;

varying float vShade;
varying float vViewDist;

void main() {
  vec3 petalPink = mix(vec3(0.98, 0.72, 0.82), vec3(1.0, 0.92, 0.95), vShade);
  vec3 lit = petalPink * mix(uSunColor, vec3(0.75, 0.72, 0.90), uNightFactor * 0.65);

  float fade = 1.0 - smoothstep(22.0, 32.0, vViewDist);
  if (fade <= 0.02) {
    discard;
  }

  gl_FragColor = vec4(lit, fade * 0.88);
}
`;

function getPetalCountForTier(tier: QualityTier): number {
  if (tier === 'performance') return 250;
  if (tier === 'high') return 800;
  return 560;
}

function getGrassCountForTier(tier: QualityTier, isSoftwareRenderer: boolean): number {
  if (isSoftwareRenderer || tier === 'performance') return 8_000;
  if (tier === 'high') return 48_000;
  return 38_000;
}

const DEFAULT_GREAT_LAWN_FALLBACK: GrassSurfaceConfig = {
  turfPolygons: [
    [
      [74, 150],
      [182, 150],
      [182, 248],
      [74, 248],
    ],
    [
      [196, -110],
      [235, -110],
      [235, 95],
      [196, 95],
    ],
  ],
  exclusionPolygons: [],
  exclusionRects: [
    {
      minX: 166,
      maxX: 195,
      minZ: 185,
      maxZ: 215,
    },
  ],
};

export class FoliageSystem {
  private readonly scene: THREE.Scene;
  private readonly uniforms: GlobalArtUniforms;

  private readonly ownedMeshes: THREE.InstancedMesh[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  private grassMesh: THREE.InstancedMesh | null = null;
  private grassGeom: THREE.BufferGeometry | null = null;
  private grassMat: THREE.Material | null = null;
  private grassSurfaceConfig: GrassSurfaceConfig | null = null;
  private isBuilt = false;
  private currentTier: QualityTier = 'balanced';
  private isSoftwareRenderer = false;

  private petalMesh: THREE.InstancedMesh | null = null;
  private readonly petalAnchorUniform: THREE.IUniform<THREE.Vector3> = {
    value: new THREE.Vector3(0, 8, 0),
  };
  private readonly petalTimeUniform: THREE.IUniform<number> = { value: 0 };
  private readonly playerPosUniform: THREE.IUniform<THREE.Vector3> = {
    value: new THREE.Vector3(135, 0, 200),
  };

  private willowCount = 0;
  private sakuraCount = 0;
  private camphorCount = 0;
  private grassCount = 0;
  private readonly trunkPlacements: Array<{ x: number; z: number; radius: number }> = [];

  constructor(scene: THREE.Scene, uniforms: GlobalArtUniforms) {
    this.scene = scene;
    this.uniforms = uniforms;
  }

  setIsSoftwareRenderer(isSoftware: boolean): void {
    this.isSoftwareRenderer = isSoftware;
    if (this.grassMesh) {
      const target = getGrassCountForTier(this.currentTier, this.isSoftwareRenderer);
      this.grassMesh.count = target;
      this.grassCount = target;
    }
  }

  setGrassSurfaces(cfg: GrassSurfaceConfig): void {
    this.grassSurfaceConfig = cfg;
    if (this.isBuilt) {
      this.rebuildGrassMesh(this.currentTier);
    }
  }

  build(
    zones: FoliageZoneSpec[],
    tier: QualityTier = 'balanced',
    grassSurfaces?: GrassSurfaceConfig
  ): void {
    this.clearMeshes();
    this.isBuilt = true;
    this.currentTier = tier;
    if (grassSurfaces) {
      this.grassSurfaceConfig = grassSurfaces;
    }

    const willowPlacements: FoliageZoneSpec['placements'] = [];
    const sakuraPlacements: FoliageZoneSpec['placements'] = [];
    const camphorPlacements: FoliageZoneSpec['placements'] = [];

    for (const zone of zones) {
      if (zone.species === 'willow') {
        willowPlacements.push(...zone.placements);
      } else if (zone.species === 'sakura') {
        sakuraPlacements.push(...zone.placements);
      } else if (zone.species === 'camphor') {
        camphorPlacements.push(...zone.placements);
      }
    }

    this.willowCount = willowPlacements.length;
    this.sakuraCount = sakuraPlacements.length;
    this.camphorCount = camphorPlacements.length;

    for (const p of willowPlacements) {
      this.trunkPlacements.push({
        x: p.x,
        z: p.z,
        radius: Number((0.30 * Math.max(0.75, Math.min(1.25, p.scale))).toFixed(3)),
      });
    }
    for (const p of sakuraPlacements) {
      this.trunkPlacements.push({
        x: p.x,
        z: p.z,
        radius: Number((0.24 * Math.max(0.75, Math.min(1.25, p.scale))).toFixed(3)),
      });
    }
    for (const p of camphorPlacements) {
      this.trunkPlacements.push({
        x: p.x,
        z: p.z,
        radius: Number((0.30 * Math.max(0.75, Math.min(1.25, p.scale))).toFixed(3)),
      });
    }

    const barkMat = createTreeBarkMaterial(this.uniforms, this.playerPosUniform);
    let barkMatUsed = false;

    if (willowPlacements.length > 0) {
      const trunkGeom = buildWillowTrunkGeometry();
      this.createTreeInstancedMesh(trunkGeom, barkMat, willowPlacements, true, true, false);
      barkMatUsed = true;

      const frondGeom = buildWillowFrondCardsGeometry();
      const { material: frondMat, depthMaterial: frondDepth } = createFoliageCardMaterial(
        this.uniforms,
        {
          map: getFoliageCardTexture('willowFrond'),
          colorRoot: '#4E9E52',
          colorTip: '#B8EE68',
          shadowColor: '#2B6148',
          backlitColor: '#D4FA84',
          translucency: 0.65,
          treeHeight: 5.6,
          pendulumSway: true,
        }
      );
      this.createTreeInstancedMesh(frondGeom, frondMat, willowPlacements, true, true, true, frondDepth);
    }

    if (sakuraPlacements.length > 0) {
      const trunkGeom = buildSakuraTrunkGeometry();
      this.createTreeInstancedMesh(trunkGeom, barkMat, sakuraPlacements, true, true, false);
      barkMatUsed = true;

      const canopyGeom = buildSakuraCanopyCardsGeometry();
      const { material: canopyMat, depthMaterial: canopyDepth } = createFoliageCardMaterial(
        this.uniforms,
        {
          map: getFoliageCardTexture('sakuraCluster'),
          colorRoot: '#F48FB1',
          colorTip: '#FFEBF2',
          shadowColor: '#B8507E',
          backlitColor: '#FFF2F7',
          translucency: 0.72,
          treeHeight: 5.2,
        }
      );
      this.createTreeInstancedMesh(canopyGeom, canopyMat, sakuraPlacements, true, true, true, canopyDepth);
    }

    if (camphorPlacements.length > 0) {
      const trunkGeom = buildCamphorTrunkGeometry();
      this.createTreeInstancedMesh(trunkGeom, barkMat, camphorPlacements, true, true, false);
      barkMatUsed = true;

      const canopyGeom = buildCamphorCanopyCardsGeometry();
      const { material: canopyMat, depthMaterial: canopyDepth } = createFoliageCardMaterial(
        this.uniforms,
        {
          map: getFoliageCardTexture('camphorLeaf'),
          colorRoot: '#3E8A48',
          colorTip: '#7ED264',
          shadowColor: '#245446',
          backlitColor: '#C8EE82',
          translucency: 0.56,
          treeHeight: 5.8,
          seasonalVar: true,
        }
      );
      this.createTreeInstancedMesh(canopyGeom, canopyMat, camphorPlacements, true, true, true, canopyDepth);
    }

    if (!barkMatUsed) {
      barkMat.dispose();
    }

    // Build instanced stone tree-pit rings + dark mulch beds under every campus tree (2 draw calls total -> zero floating trunks!)
    const allTrees = [...willowPlacements, ...sakuraPlacements, ...camphorPlacements];
    if (allTrees.length > 0) {
      const graniteSet = getProceduralPbrTextures('plazaGranite');
      const pitCurbGeom = new THREE.CylinderGeometry(0.76, 0.82, 0.036, 8);
      pitCurbGeom.translate(0, 0.002, 0);
      const pitCurbMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#CEC6B8'),
        map: graniteSet.map,
        normalMap: graniteSet.normalMap,
        roughness: 0.72,
        metalness: 0.04,
      });
      this.uniforms.registerCsmMaterial?.(pitCurbMat);
      this.createTreeInstancedMesh(pitCurbGeom, pitCurbMat, allTrees, false, true, false);

      const mulchGeom = new THREE.CylinderGeometry(0.64, 0.64, 0.038, 8);
      mulchGeom.translate(0, 0.004, 0);
      const mulchMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#2A211B'),
        roughness: 0.95,
        metalness: 0.05,
      });
      this.uniforms.registerCsmMaterial?.(mulchMat);
      this.createTreeInstancedMesh(mulchGeom, mulchMat, allTrees, false, true, false);
    }

    this.rebuildGrassMesh(tier);
    this.buildSakuraPetalSystem(tier);
  }

  private createTreeInstancedMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    placements: FoliageZoneSpec['placements'],
    castShadow: boolean,
    receiveShadow: boolean,
    skipGtao: boolean,
    customDepthMaterial?: THREE.Material
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yawRad, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    mesh.frustumCulled = false;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    if (skipGtao) {
      mesh.userData.skipGtao = true;
    }
    if (customDepthMaterial) {
      mesh.customDepthMaterial = customDepthMaterial;
      this.ownedMaterials.push(customDepthMaterial);
    }

    this.scene.add(mesh);
    this.ownedMeshes.push(mesh);
    this.ownedGeometries.push(geometry);
    if (!this.ownedMaterials.includes(material)) {
      this.ownedMaterials.push(material);
    }
    return mesh;
  }

  private rebuildGrassMesh(tier: QualityTier): void {
    if (this.grassMesh) {
      this.scene.remove(this.grassMesh);
      this.grassMesh.dispose();
      this.grassMesh = null;
    }
    if (this.grassGeom) {
      this.grassGeom.dispose();
      this.grassGeom = null;
    }
    if (this.grassMat) {
      this.grassMat.dispose();
      this.grassMat = null;
    }

    const cfg = this.grassSurfaceConfig ?? DEFAULT_GREAT_LAWN_FALLBACK;
    if (cfg.turfPolygons.length === 0) {
      this.grassCount = 0;
      return;
    }

    // Precompute bounding boxes for turf & exclusion polygons
    const turfBoxes = cfg.turfPolygons.map((poly) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of poly) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const area = Math.max(1, (maxX - minX) * (maxZ - minZ));
      return { poly, minX, maxX, minZ, maxZ, area };
    });

    const exclBoxes = cfg.exclusionPolygons.map((poly) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of poly) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { poly, minX, maxX, minZ, maxZ };
    });
    const exclRects = cfg.exclusionRects ?? [];

    const totalArea = turfBoxes.reduce((acc, b) => acc + b.area, 0);
    const cdf: number[] = [];
    let running = 0;
    for (const b of turfBoxes) {
      running += b.area / totalArea;
      cdf.push(running);
    }

    const isExcluded = (x: number, z: number): boolean => {
      for (let i = 0; i < exclRects.length; i++) {
        const r = exclRects[i];
        if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
          return true;
        }
      }
      for (let i = 0; i < exclBoxes.length; i++) {
        const b = exclBoxes[i];
        if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
          if (pointInPolygonXZ(x, z, b.poly)) return true;
        }
      }
      return false;
    };

    const bladeGeom = buildGrassBladeGeometry();
    const bladeMat = createGrassMaterial(this.uniforms, this.playerPosUniform);
    const mesh = new THREE.InstancedMesh(bladeGeom, bladeMat, MAX_GRASS_BLADES);

    const rng = seededRand(20261219);
    const dummy = new THREE.Object3D();
    let placed = 0;
    let attempts = 0;
    const maxAttempts = MAX_GRASS_BLADES * 8;

    while (placed < MAX_GRASS_BLADES && attempts < maxAttempts) {
      attempts++;
      const rPick = rng();
      let tIdx = 0;
      while (tIdx < cdf.length - 1 && rPick > cdf[tIdx]) {
        tIdx++;
      }
      const tb = turfBoxes[tIdx];
      const gx = tb.minX + rng() * (tb.maxX - tb.minX);
      const gz = tb.minZ + rng() * (tb.maxZ - tb.minZ);

      if (!pointInPolygonXZ(gx, gz, tb.poly)) continue;
      if (isExcluded(gx, gz)) continue;

      dummy.position.set(gx, -0.01, gz);
      dummy.rotation.set((rng() - 0.5) * 0.18, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
      const sx = 0.90 + rng() * 0.48;
      const sy = 0.72 + rng() * 0.58;
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      placed++;
    }

    // Fill any remaining capacity deterministically if polygons were tight
    for (let i = placed; i < MAX_GRASS_BLADES; i++) {
      dummy.position.set(135, -100, 200);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();

    const activeCount = Math.min(
      placed,
      getGrassCountForTier(tier, this.isSoftwareRenderer)
    );
    mesh.count = activeCount;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.skipGtao = true;
    mesh.layers.set(1);

    this.scene.add(mesh);
    this.grassMesh = mesh;
    this.grassGeom = bladeGeom;
    this.grassMat = bladeMat;
    this.grassCount = activeCount;
  }

  private buildSakuraPetalSystem(tier: QualityTier): void {
    const petalPos = new Float32Array([
      0.0, 0.055, 0.0,
      -0.038, 0.0, 0.008,
      0.038, 0.0, -0.008,
      0.0, 0.055, 0.0,
      0.038, 0.0, -0.008,
      0.0, -0.045, 0.006,
      0.0, 0.055, 0.0,
      0.0, -0.045, 0.006,
      -0.038, 0.0, 0.008,
    ]);
    const petalGeom = new THREE.BufferGeometry();
    petalGeom.setAttribute('position', new THREE.BufferAttribute(petalPos, 3));

    const seeds = new Float32Array(MAX_SAKURA_PETALS * 4);
    for (let i = 0; i < MAX_SAKURA_PETALS; i++) {
      const h1 = Math.sin(i * 12.9898 + 1.23) * 43758.5453;
      const h2 = Math.sin(i * 78.233 + 4.56) * 43758.5453;
      const h3 = Math.sin(i * 39.425 + 7.89) * 43758.5453;
      const h4 = Math.sin(i * 93.117 + 2.71) * 43758.5453;
      seeds[i * 4] = (h1 - Math.floor(h1) - 0.5) * 60.0;
      seeds[i * 4 + 1] = (h2 - Math.floor(h2) - 0.5) * 20.0;
      seeds[i * 4 + 2] = (h3 - Math.floor(h3) - 0.5) * 60.0;
      seeds[i * 4 + 3] = h4 - Math.floor(h4);
    }
    petalGeom.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));

    const petalMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.petalTimeUniform,
        uWindDir: this.uniforms.uWindDir,
        uWindStrength: this.uniforms.uWindStrength,
        uCameraAnchor: this.petalAnchorUniform,
        uSunColor: this.uniforms.uSunColor,
        uSkyHorizonColor: this.uniforms.uSkyHorizonColor,
        uNightFactor: this.uniforms.uNightFactor,
      },
      vertexShader: PETAL_VERTEX_SHADER,
      fragmentShader: PETAL_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.InstancedMesh(petalGeom, petalMat, MAX_SAKURA_PETALS);
    const identity = new THREE.Matrix4();
    for (let i = 0; i < MAX_SAKURA_PETALS; i++) {
      mesh.setMatrixAt(i, identity);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = getPetalCountForTier(tier);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.skipGtao = true;
    mesh.layers.set(1);

    this.scene.add(mesh);
    this.petalMesh = mesh;
    this.ownedMeshes.push(mesh);
    this.ownedGeometries.push(petalGeom);
    this.ownedMaterials.push(petalMat);
  }

  update(
    time: number,
    playerPos: Vec3,
    tier: QualityTier,
    isSoftwareRenderer = this.isSoftwareRenderer,
    inInterior = false
  ): void {
    this.currentTier = tier;
    this.isSoftwareRenderer = isSoftwareRenderer;
    this.petalTimeUniform.value = time;
    this.petalAnchorUniform.value.set(playerPos.x, playerPos.y + 8.5, playerPos.z);
    this.playerPosUniform.value.set(playerPos.x, playerPos.y, playerPos.z);

    if (this.petalMesh) {
      this.petalMesh.visible = !inInterior;
      this.petalMesh.count = getPetalCountForTier(tier);
    }
    if (this.grassMesh) {
      const targetGrass = getGrassCountForTier(tier, isSoftwareRenderer);
      this.grassMesh.count = targetGrass;
      this.grassCount = targetGrass;
    }
  }

  getCounts(): {
    willowCount: number;
    sakuraCount: number;
    camphorCount: number;
    grassCount: number;
  } {
    return {
      willowCount: this.willowCount,
      sakuraCount: this.sakuraCount,
      camphorCount: this.camphorCount,
      grassCount: this.grassCount,
    };
  }

  getTrunkPlacements(): ReadonlyArray<{ x: number; z: number; radius: number }> {
    return this.trunkPlacements;
  }

  private clearMeshes(): void {
    for (const mesh of this.ownedMeshes) {
      this.scene.remove(mesh);
      mesh.dispose();
    }
    for (const geom of this.ownedGeometries) {
      geom.dispose();
    }
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMeshes.length = 0;
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;

    if (this.grassMesh) {
      this.scene.remove(this.grassMesh);
      this.grassMesh.dispose();
      this.grassMesh = null;
    }
    if (this.grassGeom) {
      this.grassGeom.dispose();
      this.grassGeom = null;
    }
    if (this.grassMat) {
      this.grassMat.dispose();
      this.grassMat = null;
    }

    this.petalMesh = null;
    this.willowCount = 0;
    this.sakuraCount = 0;
    this.camphorCount = 0;
    this.grassCount = 0;
    this.trunkPlacements.length = 0;
    this.isBuilt = false;
  }

  dispose(): void {
    this.clearMeshes();
  }
}
