import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  attachOutlineMesh,
  computeSmoothNormals,
  createCelMaterial,
  type GlobalArtUniforms,
} from '../engine';
import type { DigitalAvatarAppearance } from '../types/campus';

export type NPCAnimState = 'idle' | 'walk' | 'wave';

// ============================================================================
// Procedural Lofted, Lathed & Curved-Ribbon Geometry Helpers
// ============================================================================

interface LoftSlice {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
}

function prepGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  computeSmoothNormals(geo);
  return geo;
}

function mergeClean(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    if (!ni.getAttribute('normal')) ni.computeVertexNormals();
    if (!ni.getAttribute('uv')) {
      const count = ni.getAttribute('position').count;
      ni.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (ni.getAttribute('aSmoothNormal')) {
      ni.deleteAttribute('aSmoothNormal');
    }
    return ni;
  });
  const merged = mergeGeometries(nonIndexed, false);
  for (const g of nonIndexed) g.dispose();
  if (!merged) {
    return prepGeo(new THREE.BoxGeometry(0.05, 0.05, 0.05));
  }
  return prepGeo(merged);
}

interface ColoredGeoPart {
  geo: THREE.BufferGeometry;
  color: string;
  offset?: [number, number, number];
  rotX?: number;
}

/**
 * Clones pooled sub-geometries, bakes linear-space vertex colors, transforms
 * optional offsets/rotations, merges into a single BufferGeometry, and
 * recomputes smooth normals for crisp outline extrusion.
 */
function mergeWithVertexColors(parts: ColoredGeoPart[]): THREE.BufferGeometry {
  const tmpColor = new THREE.Color();
  const prepared: THREE.BufferGeometry[] = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (p.rotX) {
      g.rotateX(p.rotX);
    }
    if (p.offset) {
      g.translate(p.offset[0], p.offset[1], p.offset[2]);
    }
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const posAttr = g.getAttribute('position');
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
    }
    if (g.getAttribute('aSmoothNormal')) {
      g.deleteAttribute('aSmoothNormal');
    }
    tmpColor.set(p.color);
    const colors = new Float32Array(posAttr.count * 3);
    for (let v = 0; v < posAttr.count; v++) {
      colors[v * 3] = tmpColor.r;
      colors[v * 3 + 1] = tmpColor.g;
      colors[v * 3 + 2] = tmpColor.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (let i = 0; i < prepared.length; i++) {
    prepared[i].dispose();
  }
  if (!merged) {
    return prepGeo(new THREE.BoxGeometry(0.05, 0.05, 0.05));
  }
  return prepGeo(merged);
}

/**
 * Builds a smooth closed or open elliptical loft from vertical slices.
 * Produces organic anatomical curves (torso, thighs, calves, forearms, sneakers, bags)
 * without faceted cylinder/box seams.
 */
function createEllipticalLoft(
  slices: LoftSlice[],
  radialSegs: number,
  capBottom = true,
  capTop = true
): THREE.BufferGeometry {
  const ringVerts = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < slices.length; s++) {
    const sl = slices[s];
    const ox = sl.ox ?? 0;
    const oz = sl.oz ?? 0;
    const v = s / Math.max(1, slices.length - 1);
    for (let r = 0; r <= radialSegs; r++) {
      const u = r / radialSegs;
      const theta = u * Math.PI * 2;
      const x = ox + Math.sin(theta) * sl.rx;
      const z = oz + Math.cos(theta) * sl.rz;
      positions.push(x, sl.y, z);
      uvs.push(u, v);
    }
  }

  for (let s = 0; s < slices.length - 1; s++) {
    const rowA = s * ringVerts;
    const rowB = (s + 1) * ringVerts;
    for (let r = 0; r < radialSegs; r++) {
      const a = rowA + r;
      const b = rowA + r + 1;
      const c = rowB + r;
      const d = rowB + r + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  if (capBottom && slices.length > 0 && slices[0].rx > 1e-4 && slices[0].rz > 1e-4) {
    const s0 = slices[0];
    const centerIdx = positions.length / 3;
    positions.push(s0.ox ?? 0, s0.y, s0.oz ?? 0);
    uvs.push(0.5, 0);
    for (let r = 0; r < radialSegs; r++) {
      indices.push(centerIdx, r + 1, r);
    }
  }

  if (capTop && slices.length > 0) {
    const last = slices[slices.length - 1];
    if (last.rx > 1e-4 && last.rz > 1e-4) {
      const baseRow = (slices.length - 1) * ringVerts;
      const centerIdx = positions.length / 3;
      positions.push(last.ox ?? 0, last.y, last.oz ?? 0);
      uvs.push(0.5, 1);
      for (let r = 0; r < radialSegs; r++) {
        indices.push(centerIdx, baseRow + r, baseRow + r + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return prepGeo(geo);
}

/**
 * Builds an open-front or closed flared skirt/coat hem loft with optional
 * sinusoidal radial pleating.
 */
function createSkirtOrCoatLoft(
  slices: LoftSlice[],
  radialSegs: number,
  phiStart: number,
  phiLength: number,
  pleatCount = 0,
  pleatAmp = 0
): THREE.BufferGeometry {
  const ringVerts = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < slices.length; s++) {
    const sl = slices[s];
    const ox = sl.ox ?? 0;
    const oz = sl.oz ?? 0;
    const v = s / Math.max(1, slices.length - 1);
    const pleatEnv = pleatCount > 0 ? 0.25 + 0.75 * (1 - v) : 0;
    for (let r = 0; r <= radialSegs; r++) {
      const u = r / radialSegs;
      const theta = phiStart + u * phiLength;
      const pleat =
        pleatCount > 0 ? 1 + pleatAmp * pleatEnv * Math.cos(theta * pleatCount) : 1;
      const x = ox + Math.sin(theta) * sl.rx * pleat;
      const z = oz + Math.cos(theta) * sl.rz * pleat;
      positions.push(x, sl.y, z);
      uvs.push(u, v);
    }
  }

  for (let s = 0; s < slices.length - 1; s++) {
    const rowA = s * ringVerts;
    const rowB = (s + 1) * ringVerts;
    for (let r = 0; r < radialSegs; r++) {
      const a = rowA + r;
      const b = rowA + r + 1;
      const c = rowB + r;
      const d = rowB + r + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return prepGeo(geo);
}

/**
 * Builds a smooth Catmull-Rom curved anime hair ribbon lock with lenticular
 * cross-section tapering from root to pointed tip.
 */
function createCurvedHairLockGeo(
  spinePoints: THREE.Vector3[],
  widthStart: number,
  widthMid: number,
  thicknessStart: number,
  thicknessMid: number,
  radialSegs = 6,
  lengthSegs = 5,
  upHint = new THREE.Vector3(0, 0, 1)
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(spinePoints);
  const ringVerts = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const normal = new THREE.Vector3();

  for (let i = 0; i <= lengthSegs; i++) {
    const t = i / lengthSegs;
    const p = curve.getPoint(t);
    curve.getTangent(t, tangent).normalize();

    side.crossVectors(upHint, tangent);
    if (side.lengthSq() < 1e-5) {
      side.set(1, 0, 0);
    } else {
      side.normalize();
    }
    normal.crossVectors(tangent, side).normalize();

    // Smooth parabolic/tip taper: swells gently in mid-strand, tapers to fine tip
    const w =
      t < 0.45
        ? THREE.MathUtils.lerp(widthStart, widthMid, t / 0.45)
        : THREE.MathUtils.lerp(widthMid, 0.0018, Math.pow((t - 0.45) / 0.55, 1.35));
    const th =
      t < 0.45
        ? THREE.MathUtils.lerp(thicknessStart, thicknessMid, t / 0.45)
        : THREE.MathUtils.lerp(thicknessMid, 0.0015, Math.pow((t - 0.45) / 0.55, 1.35));

    for (let r = 0; r <= radialSegs; r++) {
      const u = r / radialSegs;
      const angle = u * Math.PI * 2;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      // Slight lenticular pinch at side edges for crisp anime strand silhouette
      const vx = p.x + side.x * ca * w + normal.x * sa * th;
      const vy = p.y + side.y * ca * w + normal.y * sa * th;
      const vz = p.z + side.z * ca * w + normal.z * sa * th;
      positions.push(vx, vy, vz);
      uvs.push(u, t);
    }
  }

  for (let i = 0; i < lengthSegs; i++) {
    const rowA = i * ringVerts;
    const rowB = (i + 1) * ringVerts;
    for (let r = 0; r < radialSegs; r++) {
      const a = rowA + r;
      const b = rowA + r + 1;
      const c = rowB + r;
      const d = rowB + r + 1;
      indices.push(a, c, d);
      indices.push(a, d, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return prepGeo(geo);
}

// ============================================================================
// Shared Geometry Pool (<= 3,200 tris pre-outline per NPC, shared across 23+ NPCs)
// ============================================================================

interface SharedNPCGeoPool {
  head: THREE.BufferGeometry;
  facePatch: THREE.BufferGeometry;
  neck: THREE.BufferGeometry;
  torso: THREE.BufferGeometry;
  collar: THREE.BufferGeometry;
  hips: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  sleeveCuff: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
  hand: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  calf: THREE.BufferGeometry;
  sneaker: THREE.BufferGeometry;
  sole: THREE.BufferGeometry;
  hairCrown: THREE.BufferGeometry;
  hairBangs: THREE.BufferGeometry;
  hairSideLocks: THREE.BufferGeometry;
  hairShortBack: THREE.BufferGeometry;
  hairBobBack: THREE.BufferGeometry;
  hairTie: THREE.BufferGeometry;
  hairPonytail: THREE.BufferGeometry;
  hairLongBack: THREE.BufferGeometry;
  hoodieCollar: THREE.BufferGeometry;
  coatSkirt: THREE.BufferGeometry;
  lapelPair: THREE.BufferGeometry;
  tieAccent: THREE.BufferGeometry;
  uniformCap: THREE.BufferGeometry;
  uniformEpaulettes: THREE.BufferGeometry;
  uniformBelt: THREE.BufferGeometry;
  sportStripe: THREE.BufferGeometry;
  pleatedSkirt: THREE.BufferGeometry;
  casualHem: THREE.BufferGeometry;
  glasses: THREE.BufferGeometry;
  headphones: THREE.BufferGeometry;
  backpack: THREE.BufferGeometry;
  badge: THREE.BufferGeometry;
}

let sharedGeoPool: SharedNPCGeoPool | null = null;
const faceTextureCache = new Map<string, THREE.Texture>();
let fallbackTransparentPixelTex: THREE.DataTexture | null = null;

function sculptAnimeHeadGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.138, 12, 9);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (y < 0) {
      const t = Math.min(1, -y / 0.138);
      const jawTaper = 1.0 - 0.27 * Math.pow(t, 1.35);
      x *= jawTaper;
      z *= jawTaper;
      y *= 1.08;
    } else {
      x *= 0.98;
      z *= 0.96;
    }

    if (z > 0.055) {
      z = 0.055 + (z - 0.055) * 0.85;
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return prepGeo(geo);
}

function createFacePatchGeo(): THREE.BufferGeometry {
  // SphereGeometry phi=PI/2 faces +Z
  const geo = new THREE.SphereGeometry(
    0.141,
    10,
    8,
    Math.PI * 0.5 - 0.52,
    1.04,
    Math.PI * 0.5 - 0.36,
    0.90
  );
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (y < 0) {
      const t = Math.min(1, -y / 0.141);
      const jawTaper = 1.0 - 0.27 * Math.pow(t, 1.35);
      x *= jawTaper;
      z *= jawTaper;
      y *= 1.08;
    } else {
      x *= 0.98;
      z *= 0.96;
    }

    if (z > 0.055) {
      z = 0.055 + (z - 0.055) * 0.85;
    }
    z += 0.0085;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return prepGeo(geo);
}

function createTorsoLoftGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 0.0, rx: 0.114, rz: 0.088, oz: 0.0 },
      { y: 0.11, rx: 0.102, rz: 0.079, oz: 0.003 }, // slim anime waist
      { y: 0.23, rx: 0.122, rz: 0.095, oz: 0.008 }, // ribcage
      { y: 0.34, rx: 0.136, rz: 0.104, oz: 0.008 }, // chest
      { y: 0.41, rx: 0.146, rz: 0.098, oz: 0.0 }, // shoulder line
      { y: 0.45, rx: 0.078, rz: 0.062, oz: -0.004 }, // clavicle
      { y: 0.465, rx: 0.048, rz: 0.044, oz: -0.004 }, // neck collar base
    ],
    12,
    true,
    true
  );
}

function createUpperArmGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 0.015, rx: 0.040, rz: 0.040 }, // deltoid cap
      { y: -0.035, rx: 0.041, rz: 0.042 }, // shoulder swell
      { y: -0.11, rx: 0.035, rz: 0.036 }, // bicep taper
      { y: -0.205, rx: 0.030, rz: 0.030 }, // elbow joint
    ],
    8,
    true,
    true
  );
}

function createForearmGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 0.01, rx: 0.031, rz: 0.031 }, // elbow joint
      { y: -0.06, rx: 0.032, rz: 0.030 }, // forearm curve
      { y: -0.135, rx: 0.026, rz: 0.024 }, // lower forearm
      { y: -0.195, rx: 0.022, rz: 0.019 }, // slender wrist
    ],
    8,
    true,
    true
  );
}

function createHandGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: -0.192, rx: 0.021, rz: 0.016 }, // wrist
      { y: -0.215, rx: 0.026, rz: 0.019, oz: 0.004 }, // palm
      { y: -0.242, rx: 0.022, rz: 0.014, oz: 0.005 }, // knuckles
      { y: -0.260, rx: 0.011, rz: 0.007, oz: 0.004 }, // fingertips
    ],
    6,
    true,
    true
  );
}

function createThighGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 0.015, rx: 0.056, rz: 0.058 }, // hip joint
      { y: -0.09, rx: 0.056, rz: 0.060, oz: 0.004 }, // upper quad
      { y: -0.22, rx: 0.048, rz: 0.050, oz: 0.002 }, // mid thigh
      { y: -0.365, rx: 0.039, rz: 0.040 }, // knee
    ],
    8,
    true,
    true
  );
}

function createCalfGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 0.012, rx: 0.040, rz: 0.041 }, // knee cap
      { y: -0.095, rx: 0.043, rz: 0.046, oz: -0.006 }, // organic calf curve
      { y: -0.21, rx: 0.035, rz: 0.037, oz: -0.003 }, // lower calf taper
      { y: -0.335, rx: 0.026, rz: 0.027 }, // slender ankle
      { y: -0.365, rx: 0.028, rz: 0.029 }, // shoe cuff base
    ],
    8,
    true,
    true
  );
}

function createSneakerGeo(): THREE.BufferGeometry {
  // Sculpted sneaker upper curving from heel (-Z) to rounded toe (+Z)
  const upper = createEllipticalLoft(
    [
      { y: -0.392, rx: 0.042, rz: 0.086, oz: 0.034 }, // midsole rim
      { y: -0.368, rx: 0.040, rz: 0.080, oz: 0.030 }, // vamp / arch
      { y: -0.346, rx: 0.035, rz: 0.052, oz: 0.005 }, // ankle tongue collar
      { y: -0.336, rx: 0.031, rz: 0.036, oz: -0.004 }, // ankle opening
    ],
    8,
    true,
    true
  );
  return upper;
}

function createSoleGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: -0.415, rx: 0.043, rz: 0.092, oz: 0.036 },
      { y: -0.398, rx: 0.045, rz: 0.094, oz: 0.036 },
      { y: -0.388, rx: 0.043, rz: 0.090, oz: 0.035 },
    ],
    8,
    true,
    true
  );
}

function createBangsGeo(): THREE.BufferGeometry {
  const locks: THREE.BufferGeometry[] = [
    // Left outer sweeping bang
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(-0.045, 0.125, 0.075),
        new THREE.Vector3(-0.092, 0.095, 0.115),
        new THREE.Vector3(-0.112, 0.035, 0.118),
      ],
      0.034,
      0.028,
      0.015,
      0.012,
      5,
      4
    ),
    // Left inner brow-framing lock
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(-0.018, 0.132, 0.088),
        new THREE.Vector3(-0.044, 0.095, 0.128),
        new THREE.Vector3(-0.056, 0.034, 0.126),
      ],
      0.028,
      0.024,
      0.013,
      0.010,
      5,
      4
    ),
    // Center parted accent wisp
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(0.0, 0.134, 0.092),
        new THREE.Vector3(0.012, 0.098, 0.133),
        new THREE.Vector3(0.005, 0.042, 0.134),
      ],
      0.020,
      0.016,
      0.011,
      0.009,
      5,
      4
    ),
    // Right inner brow-framing lock
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(0.018, 0.132, 0.088),
        new THREE.Vector3(0.046, 0.095, 0.128),
        new THREE.Vector3(0.060, 0.036, 0.126),
      ],
      0.028,
      0.024,
      0.013,
      0.010,
      5,
      4
    ),
    // Right outer sweeping bang
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(0.045, 0.125, 0.075),
        new THREE.Vector3(0.092, 0.095, 0.115),
        new THREE.Vector3(0.112, 0.035, 0.118),
      ],
      0.034,
      0.028,
      0.015,
      0.012,
      5,
      4
    ),
  ];
  return mergeClean(locks);
}

function createSideLocksGeo(): THREE.BufferGeometry {
  const locks: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    locks.push(
      createCurvedHairLockGeo(
        [
          new THREE.Vector3(side * 0.116, 0.075, 0.045),
          new THREE.Vector3(side * 0.136, -0.005, 0.064),
          new THREE.Vector3(side * 0.118, -0.105, 0.074),
        ],
        0.026,
        0.022,
        0.014,
        0.011,
        5,
        4,
        new THREE.Vector3(side, 0, 0.4)
      )
    );
  }
  return mergeClean(locks);
}

function createPonytailGeo(): THREE.BufferGeometry {
  // Multi-strand S-curved Genshin ponytail fanning from tie at (0, 0, 0)
  const locks = [
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(0, 0.0, 0.0),
        new THREE.Vector3(0, -0.055, -0.055),
        new THREE.Vector3(0, -0.175, -0.078),
        new THREE.Vector3(0, -0.315, -0.055),
      ],
      0.028,
      0.042,
      0.022,
      0.026,
      6,
      6
    ),
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(-0.012, -0.004, 0.0),
        new THREE.Vector3(-0.042, -0.07, -0.045),
        new THREE.Vector3(-0.052, -0.185, -0.058),
        new THREE.Vector3(-0.035, -0.285, -0.042),
      ],
      0.022,
      0.030,
      0.016,
      0.018,
      5,
      5
    ),
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(0.012, -0.004, 0.0),
        new THREE.Vector3(0.042, -0.07, -0.045),
        new THREE.Vector3(0.052, -0.185, -0.058),
        new THREE.Vector3(0.035, -0.285, -0.042),
      ],
      0.022,
      0.030,
      0.016,
      0.018,
      5,
      5
    ),
  ];
  return mergeClean(locks);
}

function createLongHairBackGeo(): THREE.BufferGeometry {
  // 5 cascading curved ribbon locks down the upper back
  const configs = [
    { x0: -0.095, xMid: -0.125, xEnd: -0.115, zMid: -0.125, zEnd: -0.145, len: -0.34, w: 0.036 },
    { x0: -0.048, xMid: -0.068, xEnd: -0.062, zMid: -0.145, zEnd: -0.165, len: -0.38, w: 0.040 },
    { x0: 0.0, xMid: 0.0, xEnd: 0.0, zMid: -0.155, zEnd: -0.175, len: -0.40, w: 0.044 },
    { x0: 0.048, xMid: 0.068, xEnd: 0.062, zMid: -0.145, zEnd: -0.165, len: -0.38, w: 0.040 },
    { x0: 0.095, xMid: 0.125, xEnd: 0.115, zMid: -0.125, zEnd: -0.145, len: -0.34, w: 0.036 },
  ];
  const locks = configs.map((c) =>
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(c.x0, 0.055, -0.085),
        new THREE.Vector3(c.xMid, -0.11, c.zMid),
        new THREE.Vector3(c.xEnd, c.len, c.zEnd),
      ],
      c.w,
      c.w * 1.15,
      0.018,
      0.016,
      5,
      5
    )
  );
  return mergeClean(locks);
}

function createBobHairBackGeo(): THREE.BufferGeometry {
  // Smooth inward-curling layered bob locks
  const configs = [
    { x0: -0.115, xMid: -0.142, xEnd: -0.105, z0: -0.045, zMid: -0.085, zEnd: -0.062 },
    { x0: -0.060, xMid: -0.075, xEnd: -0.058, z0: -0.098, zMid: -0.135, zEnd: -0.108 },
    { x0: 0.0, xMid: 0.0, xEnd: 0.0, z0: -0.115, zMid: -0.148, zEnd: -0.118 },
    { x0: 0.060, xMid: 0.075, xEnd: 0.058, z0: -0.098, zMid: -0.135, zEnd: -0.108 },
    { x0: 0.115, xMid: 0.142, xEnd: 0.105, z0: -0.045, zMid: -0.085, zEnd: -0.062 },
  ];
  const locks = configs.map((c) =>
    createCurvedHairLockGeo(
      [
        new THREE.Vector3(c.x0, 0.055, c.z0),
        new THREE.Vector3(c.xMid, -0.045, c.zMid),
        new THREE.Vector3(c.xEnd, -0.145, c.zEnd),
      ],
      0.038,
      0.042,
      0.020,
      0.016,
      5,
      4
    )
  );
  return mergeClean(locks);
}

function createShortBackHairGeo(): THREE.BufferGeometry {
  const domeBack = new THREE.SphereGeometry(
    0.142,
    10,
    6,
    Math.PI * 0.85,
    Math.PI * 1.3,
    Math.PI * 0.32,
    Math.PI * 0.38
  );
  domeBack.translate(0, 0.012, -0.012);
  const wisps: THREE.BufferGeometry[] = [domeBack];
  for (const ox of [-0.055, 0, 0.055]) {
    wisps.push(
      createCurvedHairLockGeo(
        [
          new THREE.Vector3(ox, 0.01, -0.128),
          new THREE.Vector3(ox * 1.1, -0.055, -0.138),
          new THREE.Vector3(ox * 0.9, -0.112, -0.115),
        ],
        0.028,
        0.024,
        0.014,
        0.010,
        5,
        3
      )
    );
  }
  return mergeClean(wisps);
}

function createHoodieCollarGeo(): THREE.BufferGeometry {
  const hood = new THREE.TorusGeometry(0.104, 0.034, 5, 12, Math.PI * 1.38);
  hood.rotateX(Math.PI * 0.42);
  hood.rotateZ(-Math.PI * 0.19);
  hood.translate(0, 1.315, -0.026);

  const hoodBackDrape = createEllipticalLoft(
    [
      { y: 1.24, rx: 0.088, rz: 0.032, oz: -0.105 },
      { y: 1.29, rx: 0.104, rz: 0.038, oz: -0.108 },
      { y: 1.33, rx: 0.092, rz: 0.030, oz: -0.085 },
    ],
    8,
    true,
    true
  );

  // Sculpted kangaroo pouch pocket
  const pocket = createEllipticalLoft(
    [
      { y: 0.92, rx: 0.085, rz: 0.022, oz: 0.092 },
      { y: 0.96, rx: 0.090, rz: 0.026, oz: 0.096 },
      { y: 1.00, rx: 0.072, rz: 0.020, oz: 0.094 },
    ],
    8,
    true,
    true
  );
  return mergeClean([hood, hoodBackDrape, pocket]);
}

function createCoatSkirtGeo(): THREE.BufferGeometry {
  // Open in front (+Z -> theta around 0 is skipped by phiStart=0.28*PI? Wait: sin(0)=0, cos(0)=1 is +Z!)
  // So skipping [-0.20*PI, +0.20*PI] means phiStart = 0.22 * PI, phiLength = 1.56 * PI!
  return createSkirtOrCoatLoft(
    [
      { y: 0.58, rx: 0.166, rz: 0.136, oz: -0.005 },
      { y: 0.72, rx: 0.146, rz: 0.120, oz: -0.002 },
      { y: 0.87, rx: 0.126, rz: 0.102, oz: 0.0 },
    ],
    12,
    Math.PI * 0.20,
    Math.PI * 1.60
  );
}

function createPleatedSkirtGeo(): THREE.BufferGeometry {
  return createSkirtOrCoatLoft(
    [
      { y: 0.62, rx: 0.182, rz: 0.156, oz: -0.004 },
      { y: 0.74, rx: 0.154, rz: 0.132, oz: -0.002 },
      { y: 0.86, rx: 0.122, rz: 0.102, oz: 0.0 },
    ],
    18,
    0,
    Math.PI * 2,
    10,
    0.075
  );
}

function createCasualHemGeo(): THREE.BufferGeometry {
  return createSkirtOrCoatLoft(
    [
      { y: 0.73, rx: 0.136, rz: 0.112 },
      { y: 0.81, rx: 0.124, rz: 0.102 },
      { y: 0.89, rx: 0.116, rz: 0.094 },
    ],
    12,
    Math.PI * 0.14,
    Math.PI * 1.72
  );
}

function createLapelPairGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    parts.push(
      createCurvedHairLockGeo(
        [
          new THREE.Vector3(side * 0.042, 1.30, 0.068),
          new THREE.Vector3(side * 0.056, 1.19, 0.108),
          new THREE.Vector3(side * 0.036, 1.04, 0.102),
        ],
        0.022,
        0.026,
        0.011,
        0.012,
        5,
        4
      )
    );
  }
  return mergeClean(parts);
}

function createUniformCapGeo(): THREE.BufferGeometry {
  const crown = createEllipticalLoft(
    [
      { y: 0.105, rx: 0.136, rz: 0.140, oz: -0.004 },
      { y: 0.135, rx: 0.138, rz: 0.142, oz: -0.006 },
      { y: 0.172, rx: 0.122, rz: 0.126, oz: -0.008 },
      { y: 0.186, rx: 0.070, rz: 0.072, oz: -0.008 },
    ],
    10,
    false,
    true
  );
  const brim = new THREE.CylinderGeometry(
    0.136,
    0.146,
    0.014,
    8,
    1,
    false,
    -Math.PI * 0.35,
    Math.PI * 0.70
  );
  brim.rotateX(0.10);
  brim.translate(0, 0.106, 0.048);
  return mergeClean([crown, brim]);
}

function createUniformEpaulettesGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const tab = createEllipticalLoft(
      [
        { y: 1.288, rx: 0.036, rz: 0.026, ox: side * 0.138 },
        { y: 1.304, rx: 0.038, rz: 0.028, ox: side * 0.138 },
        { y: 1.312, rx: 0.030, rz: 0.022, ox: side * 0.132 },
      ],
      6,
      true,
      true
    );
    parts.push(tab);
  }
  return mergeClean(parts);
}

function createUniformBeltGeo(): THREE.BufferGeometry {
  const belt = createEllipticalLoft(
    [
      { y: 0.875, rx: 0.118, rz: 0.094 },
      { y: 0.905, rx: 0.118, rz: 0.094 },
      { y: 0.922, rx: 0.115, rz: 0.092 },
    ],
    10,
    true,
    true
  );
  const buckle = createEllipticalLoft(
    [
      { y: 0.876, rx: 0.026, rz: 0.014, oz: 0.096 },
      { y: 0.902, rx: 0.028, rz: 0.015, oz: 0.098 },
      { y: 0.922, rx: 0.026, rz: 0.014, oz: 0.096 },
    ],
    6,
    true,
    true
  );
  return mergeClean([belt, buckle]);
}

function createBackpackGeo(): THREE.BufferGeometry {
  const pack = createEllipticalLoft(
    [
      { y: 0.94, rx: 0.096, rz: 0.048, oz: -0.145 },
      { y: 1.03, rx: 0.106, rz: 0.056, oz: -0.155 },
      { y: 1.15, rx: 0.102, rz: 0.054, oz: -0.152 },
      { y: 1.24, rx: 0.086, rz: 0.044, oz: -0.140 },
      { y: 1.27, rx: 0.056, rz: 0.028, oz: -0.132 },
    ],
    8,
    true,
    true
  );
  const pouch = createEllipticalLoft(
    [
      { y: 0.955, rx: 0.072, rz: 0.026, oz: -0.205 },
      { y: 1.02, rx: 0.078, rz: 0.030, oz: -0.212 },
      { y: 1.075, rx: 0.068, rz: 0.022, oz: -0.205 },
    ],
    6,
    true,
    true
  );
  // Curved shoulder straps over clavicles
  const straps: THREE.BufferGeometry[] = [pack, pouch];
  for (const side of [-1, 1]) {
    straps.push(
      createCurvedHairLockGeo(
        [
          new THREE.Vector3(side * 0.078, 1.24, -0.11),
          new THREE.Vector3(side * 0.094, 1.305, 0.01),
          new THREE.Vector3(side * 0.088, 1.12, 0.095),
          new THREE.Vector3(side * 0.092, 0.98, 0.04),
        ],
        0.016,
        0.017,
        0.008,
        0.008,
        4,
        4
      )
    );
  }
  return mergeClean(straps);
}

function createGlassesGeo(): THREE.BufferGeometry {
  const lRim = new THREE.TorusGeometry(0.026, 0.0042, 4, 8);
  lRim.translate(-0.048, -0.010, 0.140);
  const rRim = new THREE.TorusGeometry(0.026, 0.0042, 4, 8);
  rRim.translate(0.048, -0.010, 0.140);
  const bridge = new THREE.CylinderGeometry(0.0035, 0.0035, 0.042, 4);
  bridge.rotateZ(Math.PI * 0.5);
  bridge.translate(0, -0.005, 0.140);

  const lArm = new THREE.CylinderGeometry(0.003, 0.003, 0.115, 4);
  lArm.rotateX(Math.PI * 0.5);
  lArm.translate(-0.076, -0.006, 0.082);
  const rArm = new THREE.CylinderGeometry(0.003, 0.003, 0.115, 4);
  rArm.rotateX(Math.PI * 0.5);
  rArm.translate(0.076, -0.006, 0.082);

  return mergeClean([lRim, rRim, bridge, lArm, rArm]);
}

function createHeadphonesGeo(): THREE.BufferGeometry {
  const band = new THREE.TorusGeometry(0.152, 0.012, 4, 12, Math.PI);
  band.translate(0, 0.022, -0.004);
  const lCup = new THREE.CylinderGeometry(0.040, 0.044, 0.032, 8);
  lCup.rotateZ(Math.PI * 0.5);
  lCup.translate(-0.150, 0.002, -0.004);
  const rCup = new THREE.CylinderGeometry(0.040, 0.044, 0.032, 8);
  rCup.rotateZ(Math.PI * 0.5);
  rCup.translate(0.150, 0.002, -0.004);
  return mergeClean([band, lCup, rCup]);
}

function createBadgeGeo(): THREE.BufferGeometry {
  const card = createEllipticalLoft(
    [
      { y: 1.12, rx: 0.026, rz: 0.008, ox: 0.056, oz: 0.106 },
      { y: 1.155, rx: 0.026, rz: 0.008, ox: 0.056, oz: 0.110 },
      { y: 1.19, rx: 0.026, rz: 0.008, ox: 0.056, oz: 0.108 },
    ],
    6,
    true,
    true
  );
  const strap = createCurvedHairLockGeo(
    [
      new THREE.Vector3(-0.048, 1.31, 0.04),
      new THREE.Vector3(0.0, 1.24, 0.095),
      new THREE.Vector3(0.056, 1.19, 0.108),
    ],
    0.006,
    0.006,
    0.003,
    0.003,
    4,
    3
  );
  return mergeClean([card, strap]);
}

function createTieAccentGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 1.04, rx: 0.006, rz: 0.006, oz: 0.104 },
      { y: 1.08, rx: 0.022, rz: 0.009, oz: 0.108 },
      { y: 1.22, rx: 0.015, rz: 0.009, oz: 0.104 },
      { y: 1.29, rx: 0.019, rz: 0.013, oz: 0.082 },
    ],
    6,
    true,
    true
  );
}

function createSportStripeGeo(): THREE.BufferGeometry {
  return createEllipticalLoft(
    [
      { y: 1.14, rx: 0.130, rz: 0.102, oz: 0.007 },
      { y: 1.19, rx: 0.135, rz: 0.106, oz: 0.008 },
      { y: 1.22, rx: 0.138, rz: 0.106, oz: 0.008 },
    ],
    10,
    true,
    true
  );
}

function getSharedGeos(): SharedNPCGeoPool {
  if (sharedGeoPool) return sharedGeoPool;

  const neck = createEllipticalLoft(
    [
      { y: -0.045, rx: 0.052, rz: 0.046 },
      { y: 0.0, rx: 0.043, rz: 0.040 },
      { y: 0.042, rx: 0.042, rz: 0.039 },
    ],
    8,
    false,
    false
  );

  const collar = createEllipticalLoft(
    [
      { y: 1.285, rx: 0.086, rz: 0.072, oz: 0.006 },
      { y: 1.315, rx: 0.068, rz: 0.058, oz: 0.006 },
      { y: 1.335, rx: 0.056, rz: 0.048, oz: 0.004 },
    ],
    10,
    false,
    false
  );

  const hips = createEllipticalLoft(
    [
      { y: 0.77, rx: 0.124, rz: 0.098 },
      { y: 0.835, rx: 0.122, rz: 0.096 },
      { y: 0.895, rx: 0.112, rz: 0.088 },
    ],
    10,
    true,
    true
  );

  const sleeveCuff = createEllipticalLoft(
    [
      { y: -0.205, rx: 0.037, rz: 0.037 },
      { y: -0.185, rx: 0.038, rz: 0.038 },
      { y: -0.165, rx: 0.035, rz: 0.035 },
    ],
    8,
    true,
    true
  );

  const hairCrown = new THREE.SphereGeometry(0.147, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.52);
  hairCrown.scale(1.02, 1.0, 1.03);
  hairCrown.rotateX(-0.24);
  hairCrown.translate(0, 0.015, -0.008);

  const hairTie = new THREE.TorusGeometry(0.028, 0.011, 5, 8);

  sharedGeoPool = {
    head: sculptAnimeHeadGeo(),
    facePatch: createFacePatchGeo(),
    neck,
    torso: createTorsoLoftGeo(),
    collar,
    hips,
    upperArm: createUpperArmGeo(),
    sleeveCuff,
    forearm: createForearmGeo(),
    hand: createHandGeo(),
    thigh: createThighGeo(),
    calf: createCalfGeo(),
    sneaker: createSneakerGeo(),
    sole: createSoleGeo(),
    hairCrown: prepGeo(hairCrown),
    hairBangs: createBangsGeo(),
    hairSideLocks: createSideLocksGeo(),
    hairShortBack: createShortBackHairGeo(),
    hairBobBack: createBobHairBackGeo(),
    hairTie: prepGeo(hairTie),
    hairPonytail: createPonytailGeo(),
    hairLongBack: createLongHairBackGeo(),
    hoodieCollar: createHoodieCollarGeo(),
    coatSkirt: createCoatSkirtGeo(),
    lapelPair: createLapelPairGeo(),
    tieAccent: createTieAccentGeo(),
    uniformCap: createUniformCapGeo(),
    uniformEpaulettes: createUniformEpaulettesGeo(),
    uniformBelt: createUniformBeltGeo(),
    sportStripe: createSportStripeGeo(),
    pleatedSkirt: createPleatedSkirtGeo(),
    casualHem: createCasualHemGeo(),
    glasses: createGlassesGeo(),
    headphones: createHeadphonesGeo(),
    backpack: createBackpackGeo(),
    badge: createBadgeGeo(),
  };

  return sharedGeoPool;
}

// ============================================================================
// 512x512 Cached Genshin Face/Eye CanvasTexture + Headless DataTexture Fallback
// ============================================================================

function getFallbackFacePixel(): THREE.DataTexture {
  if (fallbackTransparentPixelTex) return fallbackTransparentPixelTex;
  const data = new Uint8Array([0, 0, 0, 0]);
  fallbackTransparentPixelTex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  fallbackTransparentPixelTex.needsUpdate = true;
  return fallbackTransparentPixelTex;
}

function pickAnimeIrisColor(appearance: DigitalAvatarAppearance): string {
  const palette = [
    '#2B4C7E', // Indigo Azure
    '#6B3E75', // Amethyst Violet
    '#2F6F6B', // Jade Teal
    '#8A4B38', // Warm Amber Hazel
    '#3B5998', // Cobalt Blue
    '#A34658', // Crimson Rose
  ];
  const src = `${appearance.primaryColor}|${appearance.accentColor}|${appearance.outfitStyle}`;
  let h = 2166136261;
  for (let i = 0; i < src.length; i++) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return palette[(h >>> 0) % palette.length];
}

function getOrCreateAnimeFaceTexture(irisColor: string, hairColor: string): THREE.Texture {
  if (typeof document === 'undefined') {
    return getFallbackFacePixel();
  }
  const browTint = new THREE.Color(hairColor || '#262328').multiplyScalar(0.75).getStyle();
  const key = `512|${irisColor}|${browTint}`;
  const cached = faceTextureCache.get(key);
  if (cached) return cached;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return getFallbackFacePixel();
  }

  ctx.clearRect(0, 0, size, size);

  // Soft anime cheek blush with delicate warm tint
  for (const cx of [124, 388]) {
    const blush = ctx.createRadialGradient(cx, 320, 4, cx, 320, 52);
    blush.addColorStop(0, 'rgba(242, 122, 136, 0.36)');
    blush.addColorStop(1, 'rgba(242, 122, 136, 0.0)');
    ctx.fillStyle = blush;
    ctx.beginPath();
    ctx.ellipse(cx, 320, 52, 26, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Expressive 512x512 Genshin-style eyes (left & right symmetrical around x = 256)
  const drawEye = (cx: number, sign: number) => {
    const cy = 252;

    // Upper eyelid crease & soft shadow
    ctx.strokeStyle = 'rgba(138, 96, 112, 0.38)';
    ctx.lineWidth = 3.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - sign * 38, cy - 32);
    ctx.quadraticCurveTo(cx, cy - 50, cx + sign * 42, cy - 28);
    ctx.stroke();

    // Sclera (clean warm ivory)
    ctx.fillStyle = '#FAF8F5';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 44, 36, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sclera upper cool shadow band
    ctx.fillStyle = 'rgba(174, 184, 214, 0.44)';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 20, 42, 18, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Luminous 4-stop Genshin iris gradient
    const base = new THREE.Color(irisColor);
    const limbalCol = base.clone().multiplyScalar(0.24).getStyle();
    const topCol = base.clone().multiplyScalar(0.42).getStyle();
    const midCol = base.getStyle();
    const lowCol = base.clone().lerp(new THREE.Color('#FFF3D6'), 0.54).getStyle();

    const irisGrad = ctx.createLinearGradient(cx, cy - 30, cx, cy + 32);
    irisGrad.addColorStop(0.0, topCol);
    irisGrad.addColorStop(0.48, midCol);
    irisGrad.addColorStop(1.0, lowCol);

    // Outer limbal ring
    ctx.fillStyle = limbalCol;
    ctx.beginPath();
    ctx.ellipse(cx - sign * 3, cy + 2, 30, 33, 0, 0, Math.PI * 2);
    ctx.fill();

    // Inner luminous iris
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(cx - sign * 3, cy + 2, 27, 30, 0, 0, Math.PI * 2);
    ctx.fill();

    // Lower luminous crescent reflection inside iris
    ctx.strokeStyle = 'rgba(255, 248, 224, 0.65)';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.arc(cx - sign * 3, cy + 6, 18, 0.35, Math.PI - 0.35);
    ctx.stroke();

    // Deep pupil
    ctx.fillStyle = '#171726';
    ctx.beginPath();
    ctx.ellipse(cx - sign * 3, cy - 1, 12.5, 15.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dual Genshin-style specular catchlights + tiny sparkle
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(cx - 11, cy - 13, 9.2, 7.2, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx + 10.5, cy + 13.5, 4.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx + 12.5, cy - 14.5, 2.6, 0, Math.PI * 2);
    ctx.fill();

    // Crisp tapered upper eyelash curve with outer anime wing
    ctx.strokeStyle = '#221926';
    ctx.lineWidth = 9.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - sign * 42, cy - 12);
    ctx.quadraticCurveTo(cx, cy - 46, cx + sign * 48, cy - 10);
    ctx.lineTo(cx + sign * 54, cy - 16);
    ctx.stroke();

    // Delicate lower lash accent
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = 'rgba(54, 42, 58, 0.72)';
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy + 33);
    ctx.quadraticCurveTo(cx, cy + 38, cx + 24, cy + 33);
    ctx.stroke();

    // Expressive arched anime eyebrow
    ctx.strokeStyle = browTint;
    ctx.lineWidth = 6.0;
    ctx.beginPath();
    ctx.moveTo(cx - sign * 36, cy - 58);
    ctx.quadraticCurveTo(cx, cy - 68, cx + sign * 40, cy - 54);
    ctx.stroke();
  };

  drawEye(148, -1);
  drawEye(364, 1);

  // Subtle nose accent
  ctx.fillStyle = 'rgba(176, 114, 108, 0.55)';
  ctx.beginPath();
  ctx.arc(256, 316, 3.6, 0, Math.PI * 2);
  ctx.fill();

  // Gentle warm anime smile
  ctx.strokeStyle = '#A65B58';
  ctx.lineWidth = 4.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(232, 368);
  ctx.quadraticCurveTo(256, 380, 280, 368);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  faceTextureCache.set(key, tex);
  return tex;
}

// ============================================================================
// Stylized Genshin-Inspired NPC Character Mesh
// ============================================================================

export class NPCCharacterMesh {
  public readonly root: THREE.Group;

  private readonly bodyGroup: THREE.Group;
  private readonly torsoGroup: THREE.Group;
  private readonly headGroup: THREE.Group;
  private readonly leftArmPivot: THREE.Group;
  private readonly rightArmPivot: THREE.Group;
  private readonly leftElbowPivot: THREE.Group;
  private readonly rightElbowPivot: THREE.Group;
  private readonly leftLegPivot: THREE.Group;
  private readonly rightLegPivot: THREE.Group;
  private readonly leftKneePivot: THREE.Group;
  private readonly rightKneePivot: THREE.Group;
  private readonly hairTailPivot: THREE.Group | null = null;
  private readonly uniforms: GlobalArtUniforms;
  private readonly outlineMeshes: THREE.Mesh[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];

  private emoteSprite: THREE.Sprite | null = null;
  private emoteMaterial: THREE.SpriteMaterial | null = null;
  private emoteTexture: THREE.CanvasTexture | null = null;
  private currentEmoteText = '';
  private emoteTimer = 0;

  private animPhase = 0;
  private waveTimer = 0;
  private hairSpringX = 0.05;
  private hairSpringVelX = 0;
  private hairSpringZ = 0;
  private hairSpringVelZ = 0;
  private outlineVisible = true;
  private triangleCount = 0;

  constructor(appearance: DigitalAvatarAppearance, uniforms: GlobalArtUniforms) {
    this.uniforms = uniforms;
    this.root = new THREE.Group();
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    const scale = Math.min(1.1, Math.max(0.9, appearance.heightScale || 1.0));
    this.bodyGroup.scale.setScalar(scale);

    const geos = getSharedGeos();

    // Calibrated warm natural peach anime skin so HDR 2.85 sunlight never clips faces into blank white circles!
    const skinColor = '#DEB096';
    const primaryColor = appearance.primaryColor || '#3B6998';
    const accentColor = appearance.accentColor || '#F5F2EB';
    const hairColor = appearance.hairColor || '#262328';
    const pantsColor =
      appearance.outfitStyle === 'sport'
        ? '#262B35'
        : appearance.outfitStyle === 'lab_coat'
          ? '#374151'
          : '#2B313F';
    const shoeColor = '#ECE9E2';
    const torsoColor = appearance.outfitStyle === 'lab_coat' ? accentColor : primaryColor;
    const sleeveColor = appearance.outfitStyle === 'sport' ? skinColor : torsoColor;
    const shoeAccentColor = appearance.outfitStyle === 'sport' ? accentColor : primaryColor;

    // All materials use createCelMaterial + CSM registration (never raw un-registered MeshStandardMaterial)
    const headSkinMat = this.trackCsmMat(
      createCelMaterial({
        color: '#FFFFFF',
        shadowTint: '#B37B7E',
        specMask: 0.03,
        roughness: 0.88,
        microDetail: 0,
        uniforms,
      })
    );
    headSkinMat.vertexColors = true;

    const irisColor = pickAnimeIrisColor(appearance);
    const faceTex = getOrCreateAnimeFaceTexture(irisColor, hairColor);
    const faceMat = this.trackCsmMat(
      createCelMaterial({
        color: '#FFFFFF',
        shadowTint: '#B37B7E',
        specMask: 0.03,
        roughness: 0.85,
        map: faceTex,
        transparent: true,
        microDetail: 0,
        uniforms,
      })
    );
    faceMat.alphaTest = 0.02;
    faceMat.depthWrite = false;
    faceMat.polygonOffset = true;
    faceMat.polygonOffsetFactor = -3;
    faceMat.polygonOffsetUnits = -3;

    const bodyVertexMat = this.trackCsmMat(
      createCelMaterial({
        color: '#FFFFFF',
        shadowTint: '#4D527A',
        specMask: 0.14,
        microDetail: 0,
        uniforms,
      })
    );
    bodyVertexMat.vertexColors = true;

    const hairMat = this.trackCsmMat(
      createCelMaterial({
        color: hairColor,
        shadowTint: '#3B3654',
        specMask: 0.34,
        uniforms,
      })
    );
    const pantsMat = this.trackCsmMat(
      createCelMaterial({
        color: pantsColor,
        shadowTint: '#20243A',
        specMask: 0.08,
        uniforms,
      })
    );
    const darkDetailMat =
      appearance.accessory === 'glasses' || appearance.accessory === 'headphones'
        ? this.trackCsmMat(
            createCelMaterial({
              color: '#1E222E',
              shadowTint: '#161824',
              specMask: 0.42,
              uniforms,
            })
          )
        : null;

    // ── Articulated Lofted Legs (merged calf+sneaker+sole per knee pivot, exact +0.004m sole clearance) ─────
    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(-0.076, 0.784, 0);
    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(0.076, 0.784, 0);
    this.bodyGroup.add(this.leftLegPivot, this.rightLegPivot);

    this.leftKneePivot = new THREE.Group();
    this.leftKneePivot.position.set(0, -0.365, 0);
    this.rightKneePivot = new THREE.Group();
    this.rightKneePivot.position.set(0, -0.365, 0);
    this.leftLegPivot.add(this.leftKneePivot);
    this.rightLegPivot.add(this.rightKneePivot);

    const legLowerGeo = this.trackOwnedGeo(
      mergeWithVertexColors([
        { geo: geos.calf, color: pantsColor },
        { geo: geos.sneaker, color: shoeAccentColor },
        { geo: geos.sole, color: shoeColor },
      ])
    );
    this.leftLegPivot.add(this.makeCelMesh(geos.thigh, pantsMat, '#1E2433'));
    this.leftKneePivot.add(this.makeCelMesh(legLowerGeo, bodyVertexMat, '#1E2433'));

    this.rightLegPivot.add(this.makeCelMesh(geos.thigh, pantsMat, '#1E2433'));
    this.rightKneePivot.add(this.makeCelMesh(legLowerGeo, bodyVertexMat, '#1E2433'));

    // ── Articulated Lofted Torso & Tailored Outfits (single merged mesh) ───────
    this.torsoGroup = new THREE.Group();
    this.bodyGroup.add(this.torsoGroup);

    const torsoParts: ColoredGeoPart[] = [
      { geo: geos.torso, color: torsoColor, offset: [0, 0.86, 0] },
      { geo: geos.hips, color: pantsColor },
      { geo: geos.collar, color: accentColor },
    ];

    if (appearance.outfitStyle === 'lab_coat') {
      torsoParts.push(
        { geo: geos.coatSkirt, color: primaryColor },
        { geo: geos.lapelPair, color: accentColor }
      );
    } else if (appearance.outfitStyle === 'blazer') {
      torsoParts.push(
        { geo: geos.coatSkirt, color: primaryColor },
        { geo: geos.lapelPair, color: accentColor },
        { geo: geos.tieAccent, color: accentColor }
      );
    } else if (appearance.outfitStyle === 'hoodie') {
      torsoParts.push({ geo: geos.hoodieCollar, color: accentColor });
    } else if (appearance.outfitStyle === 'uniform') {
      torsoParts.push(
        { geo: geos.uniformEpaulettes, color: accentColor },
        { geo: geos.uniformBelt, color: accentColor }
      );
    } else if (appearance.outfitStyle === 'sport') {
      torsoParts.push({ geo: geos.sportStripe, color: accentColor });
    } else {
      if (appearance.hairStyle === 'short') {
        torsoParts.push({ geo: geos.casualHem, color: accentColor });
      } else {
        torsoParts.push({ geo: geos.pleatedSkirt, color: accentColor });
      }
    }

    if (appearance.accessory === 'backpack') {
      torsoParts.push({ geo: geos.backpack, color: accentColor });
    } else if (appearance.accessory === 'badge') {
      torsoParts.push({ geo: geos.badge, color: accentColor });
    }

    const torsoGeo = this.trackOwnedGeo(mergeWithVertexColors(torsoParts));
    this.torsoGroup.add(this.makeCelMesh(torsoGeo, bodyVertexMat, '#1E2433'));

    // ── Articulated Lofted Arms (merged upperArm+cuff and forearm+hand) ────────
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-0.162, 1.27, 0);
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(0.162, 1.27, 0);
    this.torsoGroup.add(this.leftArmPivot, this.rightArmPivot);

    this.leftElbowPivot = new THREE.Group();
    this.leftElbowPivot.position.set(0, -0.205, 0);
    this.rightElbowPivot = new THREE.Group();
    this.rightElbowPivot.position.set(0, -0.205, 0);
    this.leftArmPivot.add(this.leftElbowPivot);
    this.rightArmPivot.add(this.rightElbowPivot);

    const armUpperGeo = this.trackOwnedGeo(
      mergeWithVertexColors([
        { geo: geos.upperArm, color: torsoColor },
        { geo: geos.sleeveCuff, color: accentColor },
      ])
    );
    const armLowerGeo = this.trackOwnedGeo(
      mergeWithVertexColors([
        { geo: geos.forearm, color: sleeveColor },
        { geo: geos.hand, color: skinColor },
      ])
    );

    this.leftArmPivot.add(this.makeCelMesh(armUpperGeo, bodyVertexMat, '#1E2433'));
    this.leftElbowPivot.add(this.makeCelMesh(armLowerGeo, bodyVertexMat, '#1E2433', false));

    this.rightArmPivot.add(this.makeCelMesh(armUpperGeo, bodyVertexMat, '#1E2433'));
    this.rightElbowPivot.add(this.makeCelMesh(armLowerGeo, bodyVertexMat, '#1E2433', false));

    // ── Sculpted Anime Head, 512px Face & Merged Curved Hair (center y = 1.49) ─
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.49, 0);
    this.torsoGroup.add(this.headGroup);

    const headBodyParts: ColoredGeoPart[] = [
      { geo: geos.neck, color: skinColor, offset: [0, -0.14, 0] },
      { geo: geos.head, color: skinColor },
    ];
    if (appearance.outfitStyle === 'uniform') {
      headBodyParts.push({ geo: geos.uniformCap, color: primaryColor });
    }
    if (appearance.hairStyle === 'ponytail') {
      headBodyParts.push({
        geo: geos.hairTie,
        color: accentColor,
        rotX: Math.PI * 0.45,
        offset: [0, 0.055, -0.145],
      });
    }
    const headBodyGeo = this.trackOwnedGeo(mergeWithVertexColors(headBodyParts));
    this.headGroup.add(this.makeCelMesh(headBodyGeo, headSkinMat, '#5C2E2B'));

    // Expressive 512x512 CanvasTexture anime eyes/brows/blush/smile patch
    const faceMesh = new THREE.Mesh(geos.facePatch, faceMat);
    faceMesh.castShadow = false;
    faceMesh.receiveShadow = true;
    faceMesh.userData.skipGtao = true;
    this.trackTriCount(geos.facePatch);
    this.headGroup.add(faceMesh);

    // Merged static hair on headGroup (crown + bangs + sideLocks + optional short/bob back)
    const hairHeadParts: THREE.BufferGeometry[] = [
      geos.hairCrown.clone(),
      geos.hairBangs.clone(),
      geos.hairSideLocks.clone(),
    ];
    if (appearance.hairStyle === 'bob') {
      hairHeadParts.push(geos.hairBobBack.clone());
    } else if (appearance.hairStyle !== 'ponytail' && appearance.hairStyle !== 'long') {
      hairHeadParts.push(geos.hairShortBack.clone());
    }
    const hairHeadGeo = this.trackOwnedGeo(mergeClean(hairHeadParts));
    this.headGroup.add(this.makeCelMesh(hairHeadGeo, hairMat, '#1B1824'));

    // Dynamic spring-swaying hair pivots (ponytail / long)
    if (appearance.hairStyle === 'ponytail') {
      const tailPivot = new THREE.Group();
      tailPivot.position.set(0, 0.055, -0.155);
      tailPivot.add(this.makeCelMesh(geos.hairPonytail, hairMat, '#1B1824'));
      this.headGroup.add(tailPivot);
      this.hairTailPivot = tailPivot;
    } else if (appearance.hairStyle === 'long') {
      const backPivot = new THREE.Group();
      backPivot.position.set(0, 0.03, -0.02);
      backPivot.add(this.makeCelMesh(geos.hairLongBack, hairMat, '#1B1824'));
      this.headGroup.add(backPivot);
      this.hairTailPivot = backPivot;
    }

    // ── Contoured Head Accessories ────────────────────────────────────────────
    if (appearance.accessory === 'glasses' && darkDetailMat) {
      const glassesMesh = new THREE.Mesh(geos.glasses, darkDetailMat);
      this.trackTriCount(geos.glasses);
      this.headGroup.add(glassesMesh);
    } else if (appearance.accessory === 'headphones' && darkDetailMat) {
      this.headGroup.add(this.makeCelMesh(geos.headphones, darkDetailMat, '#1E2433'));
    }
  }

  getTriangleCount(): number {
    return this.triangleCount;
  }

  private trackOwnedGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    this.ownedGeometries.push(geo);
    return geo;
  }

  private trackTriCount(geo: THREE.BufferGeometry): void {
    const pos = geo.getAttribute('position');
    if (pos) {
      this.triangleCount += geo.index ? Math.floor(geo.index.count / 3) : Math.floor(pos.count / 3);
    }
  }

  private trackCsmMat<T extends THREE.Material>(mat: T): T {
    this.uniforms.registerCsmMaterial?.(mat);
    this.materials.push(mat);
    return mat;
  }

  private makeCelMesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    outlineColor: string,
    withOutline = true
  ): THREE.Mesh {
    this.trackTriCount(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (withOutline) {
      const outline = attachOutlineMesh(mesh, {
        color: outlineColor,
        width: 1.9,
        uniforms: this.uniforms,
      });
      if (Array.isArray(outline.material)) {
        for (const m of outline.material) this.materials.push(m);
      } else if (outline.material) {
        this.materials.push(outline.material);
      }
      this.outlineMeshes.push(outline);
    }
    return mesh;
  }

  setOutlineVisible(visible: boolean): void {
    if (this.outlineVisible === visible) return;
    this.outlineVisible = visible;
    for (let i = 0; i < this.outlineMeshes.length; i++) {
      this.outlineMeshes[i].visible = visible;
    }
  }

  showEmote(symbol: string, durationSeconds = 2.0): void {
    this.emoteTimer = Math.max(this.emoteTimer, durationSeconds);
    if (typeof document === 'undefined') {
      this.currentEmoteText = symbol;
      return;
    }

    if (!this.emoteSprite) {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      this.emoteTexture = new THREE.CanvasTexture(canvas);
      this.emoteMaterial = new THREE.SpriteMaterial({
        map: this.emoteTexture,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      this.emoteSprite = new THREE.Sprite(this.emoteMaterial);
      this.emoteSprite.userData.skipGtao = true;
      this.emoteSprite.scale.set(0.55, 0.55, 1);
      this.emoteSprite.position.set(0, 2.02, 0);
      this.bodyGroup.add(this.emoteSprite);
    }

    if (this.currentEmoteText !== symbol && this.emoteTexture) {
      this.currentEmoteText = symbol;
      const canvas = this.emoteTexture.image as HTMLCanvasElement;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(18, 20, 26, 0.78)';
        ctx.strokeStyle = 'rgba(245, 242, 235, 0.45)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(48, 48, 36, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '44px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#F5F2EB';
        ctx.fillText(symbol, 48, 51);
        this.emoteTexture.needsUpdate = true;
      }
    }

    this.emoteSprite.visible = true;
  }

  triggerWave(durationSeconds = 1.5): void {
    this.waveTimer = Math.max(this.waveTimer, durationSeconds);
  }

  updateAnimation(dt: number, speed: number, state: NPCAnimState): void {
    if (this.emoteTimer > 0) {
      this.emoteTimer = Math.max(0, this.emoteTimer - dt);
      if (this.emoteSprite) {
        this.emoteSprite.visible = this.emoteTimer > 0;
        if (this.emoteSprite.visible) {
          this.emoteSprite.position.y = 2.02 + Math.sin(this.animPhase * 2.5) * 0.035;
        }
      }
    }

    if (this.waveTimer > 0) {
      this.waveTimer = Math.max(0, this.waveTimer - dt);
    }

    const activeState: NPCAnimState = this.waveTimer > 0 ? 'wave' : state;
    let targetHairX = 0.05;
    let targetHairZ = 0.0;

    if (activeState === 'walk' && speed > 0.15) {
      const freq = 3.4 + speed * 2.1;
      this.animPhase += dt * freq;
      const swing = Math.min(0.65, 0.24 + speed * 0.20);
      const s = Math.sin(this.animPhase);

      this.leftLegPivot.rotation.x = s * swing;
      this.rightLegPivot.rotation.x = -s * swing;
      this.leftKneePivot.rotation.x = Math.max(0, -s * 0.58 + 0.14);
      this.rightKneePivot.rotation.x = Math.max(0, s * 0.58 + 0.14);

      this.leftArmPivot.rotation.x = -s * swing * 0.72;
      this.rightArmPivot.rotation.x = s * swing * 0.72;
      this.leftArmPivot.rotation.z = -0.07;
      this.rightArmPivot.rotation.z = 0.07;
      this.leftElbowPivot.rotation.x = -0.22 - Math.max(0, -s) * 0.26;
      this.rightElbowPivot.rotation.x = -0.22 - Math.max(0, s) * 0.26;

      this.torsoGroup.rotation.x = 0.055;
      this.torsoGroup.rotation.y = s * 0.055;
      this.bodyGroup.position.y = Math.abs(Math.cos(this.animPhase)) * 0.032;
      this.headGroup.rotation.x = -0.025;
      this.headGroup.rotation.y = -s * 0.035;

      targetHairX = 0.16 + Math.min(0.24, speed * 0.08) + Math.abs(s) * 0.18;
      targetHairZ = s * 0.075;
    } else if (activeState === 'wave') {
      this.animPhase += dt * 7.5;
      this.leftLegPivot.rotation.x *= 0.8;
      this.rightLegPivot.rotation.x *= 0.8;
      this.leftKneePivot.rotation.x *= 0.8;
      this.rightKneePivot.rotation.x *= 0.8;
      this.leftArmPivot.rotation.x *= 0.8;
      this.leftElbowPivot.rotation.x = -0.15;

      this.rightArmPivot.rotation.x = -2.25;
      this.rightArmPivot.rotation.z = -0.24 + Math.sin(this.animPhase) * 0.30;
      this.rightElbowPivot.rotation.x = -0.45 + Math.cos(this.animPhase) * 0.22;
      this.torsoGroup.rotation.x = 0;
      this.torsoGroup.rotation.y = 0.08;
      this.headGroup.rotation.x = 0.06 * Math.sin(this.animPhase * 0.5);
      this.headGroup.rotation.y = 0;
      this.bodyGroup.position.y = 0;

      targetHairX = 0.08 + Math.sin(this.animPhase * 0.5) * 0.05;
      targetHairZ = Math.cos(this.animPhase * 0.5) * 0.04;
    } else {
      this.animPhase += dt * 1.9;
      const damp = Math.max(0, 1 - dt * 10);
      this.leftLegPivot.rotation.x *= damp;
      this.rightLegPivot.rotation.x *= damp;
      this.leftKneePivot.rotation.x *= damp;
      this.rightKneePivot.rotation.x *= damp;
      this.leftArmPivot.rotation.x *= damp;
      this.rightArmPivot.rotation.x *= damp;
      this.leftArmPivot.rotation.z = -0.07;
      this.rightArmPivot.rotation.z = 0.07;
      this.leftElbowPivot.rotation.x = -0.14;
      this.rightElbowPivot.rotation.x = -0.14;

      this.torsoGroup.rotation.x *= damp;
      this.torsoGroup.rotation.y *= damp;
      this.bodyGroup.position.y = (0.5 + 0.5 * Math.sin(this.animPhase)) * 0.011;
      this.headGroup.rotation.x = Math.sin(this.animPhase * 0.7) * 0.025;
      this.headGroup.rotation.y = Math.sin(this.animPhase * 0.35) * 0.06;

      targetHairX = 0.05 + Math.sin(this.animPhase) * 0.035;
      targetHairZ = Math.sin(this.animPhase * 0.5) * 0.025;
    }

    // Closed-form 2-leg Toe/Heel FK floor clamp (NPC faces +Z: toe at +0.130m, heel at -0.058m)
    const minNpcShoeY = (hipX: number, kneeX: number): number => {
      const shinX = hipX + kneeX;
      const base = 0.784 - 0.365 * Math.cos(hipX) - 0.415 * Math.cos(shinX);
      const toeY = base - 0.130 * Math.sin(shinX);
      const heelY = base + 0.058 * Math.sin(shinX);
      return Math.min(toeY, heelY);
    };
    const lowestShoe = Math.min(
      minNpcShoeY(this.leftLegPivot.rotation.x, this.leftKneePivot.rotation.x),
      minNpcShoeY(this.rightLegPivot.rotation.x, this.rightKneePivot.rotation.x)
    );
    if (this.bodyGroup.position.y + lowestShoe < 0.004) {
      this.bodyGroup.position.y = 0.004 - lowestShoe;
    }

    // Damped spring integration for flowing ponytail / long hair sway
    if (this.hairTailPivot) {
      const safeDt = Math.min(Math.max(dt, 0), 0.05);
      const stiffness = 72.0;
      const damping = 10.5;
      const accX = stiffness * (targetHairX - this.hairSpringX) - damping * this.hairSpringVelX;
      const accZ = stiffness * (targetHairZ - this.hairSpringZ) - damping * this.hairSpringVelZ;
      this.hairSpringVelX += accX * safeDt;
      this.hairSpringVelZ += accZ * safeDt;
      this.hairSpringX += this.hairSpringVelX * safeDt;
      this.hairSpringZ += this.hairSpringVelZ * safeDt;
      this.hairTailPivot.rotation.x = this.hairSpringX;
      this.hairTailPivot.rotation.z = this.hairSpringZ;
    }
  }

  dispose(): void {
    // Shared pool geometries & cached face textures remain in module pools;
    // dispose per-instance merged geometries, materials, and emote sprite resources.
    for (let i = 0; i < this.ownedGeometries.length; i++) {
      this.ownedGeometries[i].dispose();
    }
    this.ownedGeometries.length = 0;
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i].dispose();
    }
    if (this.emoteTexture) {
      this.emoteTexture.dispose();
    }
    if (this.emoteMaterial) {
      this.emoteMaterial.dispose();
    }
  }
}
