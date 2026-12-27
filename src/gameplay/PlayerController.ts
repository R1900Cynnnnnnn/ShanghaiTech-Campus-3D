import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CampusRegistry } from '../core/CampusRegistry';
import { EventBus } from '../core/EventBus';
import {
  attachOutlineMesh,
  computeSmoothNormals,
  createCelMaterial,
  type GlobalArtUniforms,
} from '../engine';
import type {
  CampusZoneId,
  IPhysicsCollider,
  InteractableSpec,
  PlayerStateSnapshot,
  TimeOfDayState,
  Vec3,
} from '../types/campus';

const CAPSULE_RADIUS = 0.35;
const CAPSULE_HEIGHT = 1.75;
const STEP_UP_HEIGHT = 0.42;

const JOG_SPEED = 4.8;
const SPRINT_SPEED = 7.8;
const WALK_SPEED = 2.3;
const BIKE_CRUISE_SPEED = 8.6;
const BIKE_SPRINT_SPEED = 12.0;
const BIKE_STAMINA_DRAIN_SCALE = 0.4;
const TURN_RATE = 13.5;

const NPC_SEPARATION_DIST = 0.64;
const CLOSE_CAMERA_HIDE_DIST = 0.82;

const MAX_STAMINA = 100;
const STAMINA_DRAIN_RATE = 16;
const STAMINA_REGEN_RATE = 28;
const STAMINA_REGEN_DELAY = 0.45;
const STAMINA_RESUME_THRESHOLD = 10;

const JUMP_VELOCITY = 7.0;
const GRAVITY = -20.0;
const TERMINAL_FALL_SPEED = -24.0;
const COYOTE_TIME = 0.10;
const JUMP_BUFFER_TIME = 0.12;
const LANDING_SQUASH_DURATION = 0.15;

const LIB_CENTER_X = 236.3;
const LIB_CENTER_Z = 178.3;
const LIB_YAW_RAD = (-16.5 * Math.PI) / 180;
const LIB_COS = Math.cos(LIB_YAW_RAD);
const LIB_SIN = Math.sin(LIB_YAW_RAD);

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function expApproach(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  const alpha = 1 - Math.exp(-lambda * dt);
  return current + (target - current) * alpha;
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

// ============================================================================
// Parametric Organic Lofting, Hair Ribbon & Genshin Head Sculpting Helpers
// ============================================================================

interface LoftRing {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
  pleatAmp?: number;
  pleatFreq?: number;
}

function finalizeSmoothGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  computeSmoothNormals(geo);
  return geo;
}

interface PartGeoEntry {
  geo: THREE.BufferGeometry;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

function mergePartGeometries(entries: PartGeoEntry[]): THREE.BufferGeometry {
  const mat4 = new THREE.Matrix4();
  const posV = new THREE.Vector3();
  const rotE = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const scaleV = new THREE.Vector3();

  const cleaned: THREE.BufferGeometry[] = [];
  for (const entry of entries) {
    const g = entry.geo;
    if (entry.pos || entry.rot || entry.scale) {
      const p = entry.pos ?? [0, 0, 0];
      const r = entry.rot ?? [0, 0, 0];
      const s = entry.scale ?? [1, 1, 1];
      posV.set(p[0], p[1], p[2]);
      rotE.set(r[0], r[1], r[2]);
      quat.setFromEuler(rotE);
      scaleV.set(s[0], s[1], s[2]);
      mat4.compose(posV, quat, scaleV);
      g.applyMatrix4(mat4);
    }
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    if (!ni.getAttribute('normal')) {
      ni.computeVertexNormals();
    }
    if (!ni.getAttribute('uv')) {
      const count = ni.getAttribute('position').count;
      ni.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (ni.getAttribute('aSmoothNormal')) {
      ni.deleteAttribute('aSmoothNormal');
    }
    cleaned.push(ni);
  }

  const merged = mergeGeometries(cleaned, false);
  for (const g of cleaned) g.dispose();
  if (!merged) {
    return finalizeSmoothGeometry(new THREE.BoxGeometry(0.05, 0.05, 0.05));
  }
  return finalizeSmoothGeometry(merged);
}

function createLoftedGeometry(
  rings: LoftRing[],
  radialSegments = 20,
  options: {
    capBottom?: boolean;
    capTop?: boolean;
    arcStart?: number;
    arcLength?: number;
  } = {}
): THREE.BufferGeometry {
  const capBottom = options.capBottom ?? true;
  const capTop = options.capTop ?? true;
  const arcStart = options.arcStart ?? 0;
  const arcLength = options.arcLength ?? Math.PI * 2;
  const isClosedLoop = Math.abs(arcLength - Math.PI * 2) < 1e-4;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const cols = radialSegments + 1;
  const ringCount = rings.length;
  const minY = rings[0].y;
  const spanY = Math.max(1e-4, rings[ringCount - 1].y - minY);

  for (let r = 0; r < ringCount; r++) {
    const ring = rings[r];
    const ox = ring.ox ?? 0;
    const oz = ring.oz ?? 0;
    const pAmp = ring.pleatAmp ?? 0;
    const pFreq = ring.pleatFreq ?? 0;
    const v = (ring.y - minY) / spanY;

    for (let s = 0; s < cols; s++) {
      const u = s / radialSegments;
      const theta = arcStart + u * arcLength;
      const pleat = pAmp !== 0 && pFreq > 0 ? 1 + Math.cos(theta * pFreq) * pAmp : 1;
      const px = ox + Math.sin(theta) * ring.rx * pleat;
      const pz = oz + Math.cos(theta) * ring.rz * pleat;
      positions.push(px, ring.y, pz);
      uvs.push(u, v);
    }
  }

  for (let r = 0; r < ringCount - 1; r++) {
    for (let s = 0; s < radialSegments; s++) {
      const a = r * cols + s;
      const b = r * cols + s + 1;
      const c = (r + 1) * cols + s + 1;
      const d = (r + 1) * cols + s;
      indices.push(a, b, c, a, c, d);
    }
  }

  if (capBottom && isClosedLoop && rings[0].rx > 1e-4 && rings[0].rz > 1e-4) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.ox ?? 0, first.y, first.oz ?? 0);
    uvs.push(0.5, 0);
    for (let s = 0; s < radialSegments; s++) {
      indices.push(centerIdx, s + 1, s);
    }
  }

  if (capTop && isClosedLoop && rings[ringCount - 1].rx > 1e-4 && rings[ringCount - 1].rz > 1e-4) {
    const last = rings[ringCount - 1];
    const lastOffset = (ringCount - 1) * cols;
    const centerIdx = positions.length / 3;
    positions.push(last.ox ?? 0, last.y, last.oz ?? 0);
    uvs.push(0.5, 1);
    for (let s = 0; s < radialSegments; s++) {
      indices.push(centerIdx, lastOffset + s, lastOffset + s + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return finalizeSmoothGeometry(geo);
}

function createCurvedHairStrandGeometry(
  controlPoints: THREE.Vector3[],
  widthProfile: (t: number) => number,
  thicknessProfile: (t: number) => number,
  tubularSegments = 12,
  radialSegments = 8
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(controlPoints);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const cols = radialSegments + 1;
  const prevTangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const refUp = new THREE.Vector3(0, 1, 0);
  const refFwd = new THREE.Vector3(0, 0, 1);
  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    curve.getPoint(t, pt);
    curve.getTangent(t, tan).normalize();

    if (i === 0) {
      const ref = Math.abs(tan.y) < 0.88 ? refUp : refFwd;
      side.crossVectors(ref, tan).normalize();
      up.crossVectors(tan, side).normalize();
      prevTangent.copy(tan);
    } else {
      const rotAxis = new THREE.Vector3().crossVectors(prevTangent, tan);
      const axisLen = rotAxis.length();
      if (axisLen > 1e-5) {
        rotAxis.divideScalar(axisLen);
        const angle = Math.acos(clamp(prevTangent.dot(tan), -1, 1));
        side.applyAxisAngle(rotAxis, angle).normalize();
      }
      up.crossVectors(tan, side).normalize();
      side.crossVectors(up, tan).normalize();
      prevTangent.copy(tan);
    }

    const w = Math.max(0.0012, widthProfile(t));
    const th = Math.max(0.0010, thicknessProfile(t));

    for (let s = 0; s < cols; s++) {
      const u = s / radialSegments;
      const phi = u * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      const lx = cosP * w;
      const ly = sinP * th - Math.abs(cosP) * th * 0.22;

      const vx = pt.x + side.x * lx + up.x * ly;
      const vy = pt.y + side.y * lx + up.y * ly;
      const vz = pt.z + side.z * lx + up.z * ly;
      positions.push(vx, vy, vz);
      uvs.push(u, t);
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let s = 0; s < radialSegments; s++) {
      const a = i * cols + s;
      const b = i * cols + s + 1;
      const c = (i + 1) * cols + s + 1;
      const d = (i + 1) * cols + s;
      indices.push(a, b, c, a, c, d);
    }
  }

  // Cap root
  const rootCenterIdx = positions.length / 3;
  curve.getPoint(0, pt);
  positions.push(pt.x, pt.y, pt.z);
  uvs.push(0.5, 0);
  for (let s = 0; s < radialSegments; s++) {
    indices.push(rootCenterIdx, s + 1, s);
  }

  // Cap tip
  const tipCenterIdx = positions.length / 3;
  const lastRow = tubularSegments * cols;
  curve.getPoint(1, pt);
  positions.push(pt.x, pt.y, pt.z);
  uvs.push(0.5, 1);
  for (let s = 0; s < radialSegments; s++) {
    indices.push(tipCenterIdx, lastRow + s, lastRow + s + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return finalizeSmoothGeometry(geo);
}

function createSculptedSneakerGeometry(): {
  soleGeo: THREE.BufferGeometry;
  upperGeo: THREE.BufferGeometry;
  heelAccentGeo: THREE.BufferGeometry;
} {
  // Lofted curved sole along Y = [-0.450, -0.420] with natural forefoot rocker & heel arch
  const soleGeo = createLoftedGeometry(
    [
      { y: -0.450, rx: 0.044, rz: 0.088, oz: -0.028 },
      { y: -0.436, rx: 0.047, rz: 0.094, oz: -0.029 },
      { y: -0.420, rx: 0.045, rz: 0.091, oz: -0.027 },
    ],
    16
  );

  // Tapered athletic sneaker upper wrapping smoothly around the ankle & toe box
  const upperGeo = createLoftedGeometry(
    [
      { y: -0.423, rx: 0.044, rz: 0.088, oz: -0.026 },
      { y: -0.398, rx: 0.042, rz: 0.080, oz: -0.021 },
      { y: -0.376, rx: 0.036, rz: 0.056, oz: -0.005 },
      { y: -0.356, rx: 0.032, rz: 0.038, oz: 0.004 },
    ],
    16
  );

  // Crimson varsity heel counter collar wrapping the back (+Z)
  const heelAccentGeo = createLoftedGeometry(
    [
      { y: -0.422, rx: 0.0455, rz: 0.042, oz: 0.024 },
      { y: -0.388, rx: 0.0425, rz: 0.038, oz: 0.020 },
      { y: -0.366, rx: 0.0365, rz: 0.032, oz: 0.012 },
    ],
    14,
    { capBottom: false, capTop: true, arcStart: -Math.PI * 0.55, arcLength: Math.PI * 1.1 }
  );

  return { soleGeo, upperGeo, heelAccentGeo };
}

function createSculptedHandGeometry(sideSign: number): THREE.BufferGeometry {
  // Smooth tapered palm + thumb contour instead of a rigid sphere
  const palm = createLoftedGeometry(
    [
      { y: -0.228, rx: 0.013, rz: 0.018, oz: -0.002 },
      { y: -0.212, rx: 0.019, rz: 0.026, oz: -0.001 },
      { y: -0.194, rx: 0.022, rz: 0.027, oz: 0.0 },
      { y: -0.178, rx: 0.019, rz: 0.022, oz: 0.0 },
    ],
    12
  );
  // Subtle sculpted thumb nub toward -Z (forward) and inward
  const thumb = createLoftedGeometry(
    [
      { y: -0.212, rx: 0.007, rz: 0.008, ox: -sideSign * 0.008, oz: -0.026 },
      { y: -0.198, rx: 0.009, rz: 0.010, ox: -sideSign * 0.005, oz: -0.021 },
      { y: -0.186, rx: 0.008, rz: 0.009, ox: -sideSign * 0.002, oz: -0.014 },
    ],
    8
  );
  // Combine cleanly via non-indexed attributes? Better: keep palm geometry + attach thumb or merge
  const pPos = palm.getAttribute('position');
  const tPos = thumb.getAttribute('position');
  const pUv = palm.getAttribute('uv');
  const tUv = thumb.getAttribute('uv');
  const pIdx = palm.getIndex()!;
  const tIdx = thumb.getIndex()!;

  const mergedPos = new Float32Array((pPos.count + tPos.count) * 3);
  mergedPos.set(pPos.array as Float32Array, 0);
  mergedPos.set(tPos.array as Float32Array, pPos.count * 3);

  const mergedUv = new Float32Array((pUv.count + tUv.count) * 2);
  mergedUv.set(pUv.array as Float32Array, 0);
  mergedUv.set(tUv.array as Float32Array, pUv.count * 2);

  const mergedIdx = new Uint16Array(pIdx.count + tIdx.count);
  for (let i = 0; i < pIdx.count; i++) mergedIdx[i] = pIdx.getX(i);
  for (let i = 0; i < tIdx.count; i++) mergedIdx[pIdx.count + i] = tIdx.getX(i) + pPos.count;

  palm.dispose();
  thumb.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
  merged.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
  merged.computeVertexNormals();
  return finalizeSmoothGeometry(merged);
}

function sculptAnimeHeadGeometry(
  geo: THREE.BufferGeometry,
  faceOutwardOffset = 0
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i) * 1.07;
    let z = pos.getZ(i);

    if (y < 0) {
      // Smooth anime cheek fullness -> delicate V-tapered chin
      const chinT = clamp(-y / 0.140, 0, 1);
      const jawEase = Math.pow(chinT, 1.38);
      x *= 1.0 - jawEase * 0.34;
      if (z < 0) {
        // Gentle forward chin tip + flattened lower cheek plane
        z = z * (1.0 - jawEase * 0.18) - chinT * 0.008;
        y -= Math.pow(chinT, 1.6) * 0.009;
      } else {
        z *= 1.0 - jawEase * 0.22;
      }
    } else {
      // Soft cranium & temple contour
      const topT = clamp(y / 0.140, 0, 1);
      x *= 1.0 - topT * 0.06;
      z *= 1.0 - topT * 0.04;
    }

    // Gently flatten front facial plane (-Z) so anime eyes sit cleanly without distortion
    if (z < -0.055) {
      z = -0.055 + (z + 0.055) * 0.84;
    }

    if (faceOutwardOffset !== 0) {
      const r = Math.hypot(x, y, z) || 1;
      x += (x / r) * faceOutwardOffset;
      y += (y / r) * faceOutwardOffset;
      z += (z / r) * faceOutwardOffset;
    }

    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();

  // Average & blend front-face vertex normals toward a smooth spheroid normal
  // so cel shadow terminators glide softly across anime cheeks and jaw
  const norm = geo.getAttribute('normal');
  if (norm) {
    const smoothN = new THREE.Vector3();
    const origN = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      if (pz < 0.02) {
        smoothN.set(px, py * 0.82, pz * 1.15).normalize();
        origN.fromBufferAttribute(norm, i);
        const frontWeight = clamp((-pz + 0.02) / 0.12, 0, 1) * 0.58;
        origN.lerp(smoothN, frontWeight).normalize();
        norm.setXYZ(i, origN.x, origN.y, origN.z);
      }
    }
    norm.needsUpdate = true;
  }

  return finalizeSmoothGeometry(geo);
}

function createAnimeFaceTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([0, 0, 0, 0]);
    const fallback = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    fallback.needsUpdate = true;
    return fallback;
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Soft multi-stop radial cheek blush
    for (const cx of [120, 392]) {
      const blushGrad = ctx.createRadialGradient(cx, 316, 4, cx, 316, 52);
      blushGrad.addColorStop(0.0, 'rgba(244, 120, 134, 0.36)');
      blushGrad.addColorStop(0.55, 'rgba(244, 120, 134, 0.16)');
      blushGrad.addColorStop(1.0, 'rgba(244, 120, 134, 0.0)');
      ctx.fillStyle = blushGrad;
      ctx.beginPath();
      ctx.ellipse(cx, 316, 52, 26, 0, 0, Math.PI * 2);
      ctx.fill();

      // Subtle Genshin anime cheek specular dash
      ctx.fillStyle = 'rgba(255, 240, 242, 0.48)';
      ctx.beginPath();
      ctx.ellipse(cx + (cx < 256 ? -10 : 10), 314, 5.5, 2.6, 0.18, 0, Math.PI * 2);
      ctx.fill();
    }

    const drawEye = (cx: number, cy: number, sideSign: number) => {
      ctx.save();
      ctx.translate(cx, cy);

      // Soft upper-lid ambient shadow
      ctx.fillStyle = 'rgba(135, 98, 122, 0.22)';
      ctx.beginPath();
      ctx.ellipse(0, -18, 52, 25, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Delicate double-eyelid crease line
      ctx.strokeStyle = 'rgba(162, 108, 118, 0.45)';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-36 * sideSign, -26);
      ctx.quadraticCurveTo(0, -44, 42 * sideSign, -22);
      ctx.stroke();

      // Sclera (warm ivory white with cool upper lid shading)
      ctx.fillStyle = '#FCF9F6';
      ctx.beginPath();
      ctx.ellipse(0, 2, 44, 36, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(176, 186, 218, 0.44)';
      ctx.beginPath();
      ctx.ellipse(0, -16, 42, 18, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Multi-layered Genshin iris gradient (deep indigo -> sapphire -> warm gold-aqua lower glow)
      const irisX = -sideSign * 2.5;
      const irisY = 2;
      const irisGrad = ctx.createLinearGradient(0, -29, 0, 33);
      irisGrad.addColorStop(0.0, '#19224D');
      irisGrad.addColorStop(0.38, '#2F4D92');
      irisGrad.addColorStop(0.72, '#5D92DF');
      irisGrad.addColorStop(1.0, '#A5DCFF');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.ellipse(irisX, irisY, 27.5, 31.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Crisp dark iris outer rim
      ctx.strokeStyle = 'rgba(20, 24, 52, 0.72)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(irisX, irisY, 27.5, 31.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Subtle radial iris striations
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(irisX, irisY, 26, 30, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.strokeStyle = 'rgba(180, 224, 255, 0.24)';
      ctx.lineWidth = 1.6;
      for (let a = 0; a < 14; a++) {
        const ang = (a / 14) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(irisX + Math.cos(ang) * 11, irisY + Math.sin(ang) * 12);
        ctx.lineTo(irisX + Math.cos(ang) * 26, irisY + Math.sin(ang) * 29);
        ctx.stroke();
      }
      ctx.restore();

      // Deep pupil core
      ctx.fillStyle = '#12142B';
      ctx.beginPath();
      ctx.ellipse(irisX, irisY - 1, 12.2, 15.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // Lower luminous crescent reflection inside iris
      ctx.strokeStyle = 'rgba(218, 244, 255, 0.85)';
      ctx.lineWidth = 4.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(irisX, irisY + 6, 18.5, 0.35, Math.PI - 0.35);
      ctx.stroke();

      // Twin bright specular catchlights + micro rim sparkle
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.ellipse(irisX - 10.5, irisY - 12.5, 9.5, 7.6, -0.32, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(irisX + 10.5, irisY + 13.0, 4.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 252, 240, 0.9)';
      ctx.beginPath();
      ctx.arc(irisX + 12.5, irisY - 14.5, 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Bold Genshin-style tapered upper eyelash arch with winged corner
      ctx.strokeStyle = '#191726';
      ctx.lineWidth = 9.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-42 * sideSign, -6);
      ctx.quadraticCurveTo(0, -42, 44 * sideSign, -8);
      ctx.lineTo(54 * sideSign, -16);
      ctx.stroke();

      // Secondary outer lash flick
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(42 * sideSign, -4);
      ctx.lineTo(52 * sideSign, -5);
      ctx.stroke();

      // Delicate lower lash line + outer corner accent
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = 'rgba(48, 38, 58, 0.78)';
      ctx.beginPath();
      ctx.moveTo(-26 * sideSign, 32);
      ctx.quadraticCurveTo(0, 38, 28 * sideSign, 31);
      ctx.stroke();

      // Expressive arched eyebrow
      ctx.strokeStyle = '#23283D';
      ctx.lineWidth = 6.0;
      ctx.beginPath();
      ctx.moveTo(-36 * sideSign, -62);
      ctx.quadraticCurveTo(0, -74, 42 * sideSign, -58);
      ctx.stroke();

      ctx.restore();
    };

    // Draw left & right eyes symmetrically around x = 256
    drawEye(152, 248, -1);
    drawEye(360, 248, 1);

    // Minimalist anime nose dot & subtle warm shadow
    ctx.fillStyle = 'rgba(178, 114, 108, 0.56)';
    ctx.beginPath();
    ctx.arc(256, 308, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Warm confident anime smile
    ctx.strokeStyle = '#A8585E';
    ctx.lineWidth = 4.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(232, 362);
    ctx.quadraticCurveTo(256, 376, 280, 362);
    ctx.stroke();

    // Subtle lower lip shadow accent
    ctx.strokeStyle = 'rgba(214, 134, 138, 0.38)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(246, 376);
    ctx.quadraticCurveTo(256, 380, 266, 376);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export class PlayerController {
  private readonly scene: THREE.Scene;
  private readonly physics: IPhysicsCollider;
  private readonly registry: CampusRegistry;
  private readonly eventBus: EventBus;
  private readonly uniforms: GlobalArtUniforms;

  private readonly pos: Vec3;
  private yaw: number;
  private prevYaw: number;
  private vy = 0;
  private speed = 0;
  private grounded = true;
  private sprinting = false;
  private inputSuppressed = false;

  private stamina = MAX_STAMINA;
  private sprintRegenCooldown = 0;
  private sprintExhaustedWait = false;

  private coyoteTimer = COYOTE_TIME;
  private jumpBufferTimer = 0;

  private lastCameraYaw: number;
  private lastTimeMinutes = 510;
  private lastDayOfWeek = 1;

  private activeInteractable: InteractableSpec | null = null;
  private inspectOpen = false;
  private onAdvanceInspect: (() => boolean) | null = null;
  private readonly targetRingMesh: THREE.Mesh;
  private readonly heldCodes = new Set<string>();

  // Articulated Genshin-inspired rig pivots
  private readonly rootGroup = new THREE.Group();
  private readonly pelvisGroup = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly skirtPivot = new THREE.Group();
  private readonly jacketTailPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly ponytailPivot1 = new THREE.Group();
  private readonly ponytailPivot2 = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly leftElbowPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly rightElbowPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly leftKneePivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly rightKneePivot = new THREE.Group();

  // Secondary spring-damper physics state for ponytail & jacket tails
  private hairPitch1 = 0.08;
  private hairVelPitch1 = 0;
  private hairRoll1 = 0;
  private hairVelRoll1 = 0;
  private hairPitch2 = 0.12;
  private hairVelPitch2 = 0;
  private hairRoll2 = 0;
  private hairVelRoll2 = 0;
  private tailPitch = 0.06;
  private tailVelPitch = 0;
  private tailRoll = 0;
  private tailVelRoll = 0;

  private readonly disposables: Array<{ dispose(): void } | (() => void)> = [];
  private walkAnimTime = 0;
  private idleAnimTime = 0;
  private strikeAnimTimer = 0;
  private readonly strikeAnimDuration = 0.24;
  private waveAnimTimer = 0;
  private readonly waveAnimDuration = 0.9;
  private landingSquashTimer = 0;

  private isSeated = false;
  private dismountReturnPos: Vec3 | null = null;
  private isRidingBike = false;
  private nearbyNpcs: ReadonlyArray<Vec3> = [];
  private readonly bikeGroup = new THREE.Group();
  private readonly bikeFrontWheelGroup = new THREE.Group();
  private readonly bikeRearWheelGroup = new THREE.Group();
  private bikeWheelAngle = 0;
  private bikePedalPhase = 0;
  private bikeTerrainPitch = 0;
  private visualGroundOffset = 0;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(
    scene: THREE.Scene,
    physics: IPhysicsCollider,
    registry: CampusRegistry,
    eventBus: EventBus,
    uniforms: GlobalArtUniforms,
    spawnPos: Vec3 = { x: 135.0, y: 0.0, z: 200.0 },
    spawnYaw = -Math.PI * 0.45
  ) {
    this.scene = scene;
    this.physics = physics;
    this.registry = registry;
    this.eventBus = eventBus;
    this.uniforms = uniforms;

    this.pos = { x: spawnPos.x, y: spawnPos.y, z: spawnPos.z };
    this.yaw = spawnYaw;
    this.prevYaw = spawnYaw;
    this.lastCameraYaw = spawnYaw;

    this.buildCharacterMesh();
    this.rootGroup.rotation.order = 'YXZ';
    this.rootGroup.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.rootGroup.rotation.y = this.yaw;
    this.scene.add(this.rootGroup);

    // 3D Genshin-style floating champagne-gold target ring highlighting active [E] interactable
    const ringGeo = new THREE.RingGeometry(0.46, 0.58, 28);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#F3D289',
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.targetRingMesh.name = 'ActiveInteractableTargetRing';
    this.targetRingMesh.userData.skipGtao = true;
    this.targetRingMesh.visible = false;
    this.scene.add(this.targetRingMesh);
    this.disposables.push(ringGeo, ringMat);
    this.disposables.push(
      this.eventBus.on('inspect:open', () => {
        this.inspectOpen = true;
      }),
      this.eventBus.on('inspect:close', () => {
        this.inspectOpen = false;
      }),
      this.eventBus.on('player:sit', ({ x, y, z, yawRad }) => {
        this.sitAt(x, y, z, yawRad);
      }),
      this.eventBus.on('player:toggle_bike', (payload) => {
        const spawnAt =
          payload && typeof payload === 'object' ? payload.spawnAt : undefined;
        this.toggleBike(spawnAt);
      })
    );

    this.onKeyDown = (e: KeyboardEvent) => {
      if (this.inputSuppressed || isTypingTarget(e.target)) return;
      this.heldCodes.add(e.code);

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat && !this.inspectOpen) {
          this.jumpBufferTimer = JUMP_BUFFER_TIME;
        }
      }
      if (e.code === 'KeyE' && !e.repeat) {
        this.triggerInteract();
      }
      if (e.code === 'KeyV' && !e.repeat) {
        this.toggleBike();
      }
      if (e.code === 'KeyQ' && !e.repeat) {
        if (this.isRidingBike) {
          this.setBikeActive(false);
        } else if (this.isSeated) {
          this.standUp();
        }
      }
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.heldCodes.delete(e.code);
    };

    this.onBlur = () => {
      this.heldCodes.clear();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.onBlur);
    }
  }

  getArtUniforms(): GlobalArtUniforms {
    return this.uniforms;
  }

  setInputSuppressed(suppressed: boolean): void {
    this.inputSuppressed = suppressed;
    if (suppressed) {
      this.heldCodes.clear();
      this.jumpBufferTimer = 0;
    }
  }

  setInspectAdvanceHandler(handler: (() => boolean) | null): void {
    this.onAdvanceInspect = handler;
  }

  setCameraDistance(dist: number): void {
    if (!Number.isFinite(dist)) return;
    this.rootGroup.visible = dist >= CLOSE_CAMERA_HIDE_DIST;
  }

  setNpcPositions(npcs: ReadonlyArray<Vec3>): void {
    this.nearbyNpcs = npcs;
  }

  isBikeActive(): boolean {
    return this.isRidingBike;
  }

  isSeatedActive(): boolean {
    return this.isSeated;
  }

  setBikeActive(active: boolean): void {
    if (this.isRidingBike === active) return;
    if (active && this.isInsideLibraryInterior(this.pos)) return;
    if (active && this.isSeated) {
      this.standUp();
    }
    this.isRidingBike = active;
    this.bikeGroup.visible = active;
    if (!active) {
      this.bikeTerrainPitch = 0;
      this.visualGroundOffset = 0;
      this.rootGroup.rotation.x = 0;
      this.rootGroup.rotation.z = 0;
      this.pelvisGroup.position.z = 0;
    }
  }

  toggleBike(_spawnAt?: Vec3): void {
    if (this.isRidingBike) {
      this.setBikeActive(false);
      return;
    }
    if (this.isInsideLibraryInterior(this.pos)) {
      this.eventBus.emit('inspect:open', {
        title: '校园共享单车',
        iconId: 'notice',
        lines: ['室内请步行游览，出馆后可按 [V] 骑行共享单车。'],
      });
      return;
    }
    if (this.isSeated) {
      this.standUp();
    }
    this.setBikeActive(true);
  }

  sitAt(x: number, y: number, z: number, yawRad: number): void {
    if (this.isSeated && Math.hypot(x - this.pos.x, z - this.pos.z) < 0.35) {
      this.standUp();
      return;
    }
    if (this.isRidingBike) {
      this.setBikeActive(false);
    }

    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const standCandidate: Vec3 = {
      x: x + fwdX * 0.55,
      y,
      z: z + fwdZ * 0.55,
    };
    const safeStand = this.physics.resolveCapsule(
      standCandidate,
      CAPSULE_RADIUS,
      CAPSULE_HEIGHT,
      STEP_UP_HEIGHT
    );
    const standGroundY = this.physics.sampleGroundY(
      safeStand.x,
      safeStand.z,
      y,
      STEP_UP_HEIGHT,
      0.20
    );
    this.dismountReturnPos = {
      x: safeStand.x,
      y: Math.abs(standGroundY - y) <= STEP_UP_HEIGHT ? standGroundY : y,
      z: safeStand.z,
    };

    this.pos.x = x;
    this.pos.y = y;
    this.pos.z = z;
    this.yaw = yawRad;
    this.prevYaw = yawRad;
    this.vy = 0;
    this.speed = 0;
    this.sprinting = false;
    this.grounded = true;
    this.isSeated = true;
    this.jumpBufferTimer = 0;
    this.landingSquashTimer = 0;
    this.pelvisGroup.position.z = 0;
    this.bikeTerrainPitch = 0;
    this.visualGroundOffset = 0;
    this.rootGroup.rotation.x = 0;
    this.rootGroup.rotation.z = 0;
    this.rootGroup.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.rootGroup.rotation.y = this.yaw;
  }

  standUp(): void {
    if (!this.isSeated) return;
    this.isSeated = false;
    const target = this.dismountReturnPos ?? {
      x: this.pos.x - Math.sin(this.yaw) * 0.55,
      y: this.pos.y,
      z: this.pos.z - Math.cos(this.yaw) * 0.55,
    };
    this.dismountReturnPos = null;

    const safeXZ = this.physics.resolveCapsule(
      target,
      CAPSULE_RADIUS,
      CAPSULE_HEIGHT,
      STEP_UP_HEIGHT
    );
    const groundY = this.physics.sampleGroundY(
      safeXZ.x,
      safeXZ.z,
      target.y,
      STEP_UP_HEIGHT,
      0.20
    );
    this.pos.x = safeXZ.x;
    this.pos.z = safeXZ.z;
    this.pos.y = Math.abs(groundY - target.y) <= STEP_UP_HEIGHT ? groundY : target.y;
    this.vy = 0;
    this.grounded = true;
    this.coyoteTimer = COYOTE_TIME;
    this.pelvisGroup.position.set(0, 0.80, 0);
    this.rootGroup.rotation.z = 0;
  }

  faceToward(targetX: number, targetZ: number): void {
    const dx = targetX - this.pos.x;
    const dz = targetZ - this.pos.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.yaw = Math.atan2(-dx, -dz);
      this.rootGroup.rotation.y = this.yaw;
    }
  }

  getCameraYaw(): number {
    return this.lastCameraYaw;
  }

  isMovingInputHeld(): boolean {
    return (
      this.heldCodes.has('KeyW') ||
      this.heldCodes.has('KeyA') ||
      this.heldCodes.has('KeyS') ||
      this.heldCodes.has('KeyD')
    );
  }

  isSprinting(): boolean {
    return this.sprinting && this.speed > JOG_SPEED + 0.5;
  }

  update(dt: number, cameraYaw: number, timeState?: TimeOfDayState): void {
    this.lastCameraYaw = cameraYaw;
    if (timeState) {
      this.lastTimeMinutes = timeState.minutes;
      this.lastDayOfWeek = timeState.dayOfWeek;
    }

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;

    if (safeDt > 0) {
      this.prevYaw = this.yaw;
      this.stepMovement(safeDt, cameraYaw);
      this.updateAnimation(safeDt);
    }
    this.updateTerrainContactAlignment(safeDt);

    this.rootGroup.position.set(
      this.pos.x,
      this.pos.y + this.visualGroundOffset,
      this.pos.z
    );
    this.rootGroup.rotation.x = this.bikeTerrainPitch;
    this.rootGroup.rotation.y = this.yaw;

    this.scanInteractables();
    this.updateTargetRing();
  }

  teleport(x: number, y: number, z: number, yawRad?: number): void {
    if (this.isSeated) {
      this.isSeated = false;
      this.dismountReturnPos = null;
      this.pelvisGroup.position.set(0, 0.80, 0);
    }
    const safeXZ = this.physics.resolveCapsule(
      { x, y, z },
      CAPSULE_RADIUS,
      CAPSULE_HEIGHT,
      STEP_UP_HEIGHT
    );
    this.pos.x = safeXZ.x;
    this.pos.y = y;
    this.pos.z = safeXZ.z;
    this.vy = 0;
    this.speed = 0;
    this.sprinting = false;
    this.landingSquashTimer = 0;
    if (yawRad !== undefined && Number.isFinite(yawRad)) {
      this.yaw = yawRad;
      this.prevYaw = yawRad;
      this.lastCameraYaw = yawRad;
    }

    const groundY = this.physics.sampleGroundY(
      this.pos.x,
      this.pos.z,
      this.pos.y,
      STEP_UP_HEIGHT,
      0.20
    );
    if (Math.abs(this.pos.y - groundY) <= 0.25) {
      this.pos.y = groundY;
      this.grounded = true;
      this.coyoteTimer = COYOTE_TIME;
    } else {
      this.grounded = this.pos.y <= groundY + 0.02;
    }

    if (this.isRidingBike && this.isInsideLibraryInterior(this.pos)) {
      this.setBikeActive(false);
    }

    this.bikeTerrainPitch = 0;
    this.visualGroundOffset = 0;
    this.rootGroup.rotation.x = 0;
    this.rootGroup.rotation.z = 0;
    this.updateTerrainContactAlignment(0);
    this.rootGroup.position.set(
      this.pos.x,
      this.pos.y + this.visualGroundOffset,
      this.pos.z
    );
    this.rootGroup.rotation.x = this.bikeTerrainPitch;
    this.rootGroup.rotation.y = this.yaw;
    this.scanInteractables();
    this.updateTargetRing();
  }

  triggerInteract(): void {
    // If InspectBar is already open and we're not toggling a dynamic gate barrier, advance dialogue topics or close cleanly
    if (
      this.inspectOpen &&
      this.onAdvanceInspect &&
      (!this.activeInteractable || this.activeInteractable.iconType !== 'gate')
    ) {
      if (this.onAdvanceInspect()) {
        return;
      }
    }
    if (!this.activeInteractable) return;
    this.faceToward(
      this.activeInteractable.position.x,
      this.activeInteractable.position.z
    );
    this.activeInteractable.onInteract({
      worldTimeMinutes: this.lastTimeMinutes,
      dayOfWeek: this.lastDayOfWeek,
      playerPos: this.getPosition(),
    });
  }

  interactPressed(): void {
    this.triggerInteract();
  }

  playStrikeAnim(): void {
    this.waveAnimTimer = 0;
    this.strikeAnimTimer = this.strikeAnimDuration;
  }

  playWaveAnim(): void {
    this.strikeAnimTimer = 0;
    this.waveAnimTimer = this.waveAnimDuration;
  }

  getState(): PlayerStateSnapshot {
    const inLibraryInterior = this.isInsideLibraryInterior(this.pos);
    return {
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      yaw: this.yaw,
      speed: this.speed,
      grounded: this.grounded,
      stamina: this.stamina,
      activeZone: this.computeActiveZone(this.pos, inLibraryInterior),
      inLibraryInterior,
    };
  }

  getPosition(): Vec3 {
    return { x: this.pos.x, y: this.pos.y, z: this.pos.z };
  }

  getYaw(): number {
    return this.yaw;
  }

  getActiveInteractable(): InteractableSpec | null {
    return this.activeInteractable;
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
    }
    this.scene.remove(this.rootGroup);
    this.scene.remove(this.targetRingMesh);
    for (const item of this.disposables) {
      if (typeof item === 'function') {
        (item as () => void)();
      } else {
        item.dispose();
      }
    }
    this.disposables.length = 0;
  }

  private applySoftNpcSeparation(blend: number): boolean {
    if (this.nearbyNpcs.length === 0) return false;
    let pushed = false;
    for (let i = 0; i < this.nearbyNpcs.length; i++) {
      const npc = this.nearbyNpcs[i];
      if (Math.abs(npc.y - this.pos.y) >= 1.45) continue;
      const dx = this.pos.x - npc.x;
      const dz = this.pos.z - npc.z;
      const distSq = dx * dx + dz * dz;
      if (distSq >= NPC_SEPARATION_DIST * NPC_SEPARATION_DIST) continue;
      const dist = Math.sqrt(distSq);
      const overlap = NPC_SEPARATION_DIST - dist;
      if (dist > 1e-4) {
        const push = overlap * blend;
        this.pos.x += (dx / dist) * push;
        this.pos.z += (dz / dist) * push;
      } else {
        this.pos.x += blend * 0.06;
      }
      pushed = true;
    }
    return pushed;
  }

  private stepMovement(dt: number, cameraYaw: number): void {
    let forwardInput = 0;
    let rightInput = 0;
    if (!this.inputSuppressed) {
      if (this.heldCodes.has('KeyW')) forwardInput += 1;
      if (this.heldCodes.has('KeyS')) forwardInput -= 1;
      if (this.heldCodes.has('KeyD')) rightInput += 1;
      if (this.heldCodes.has('KeyA')) rightInput -= 1;
    }

    const inputLen = Math.hypot(forwardInput, rightInput);
    const hasMove = inputLen > 0;

    // 1. Bench seated pose check: stand up cleanly on movement or jump
    if (this.isSeated) {
      if (hasMove || this.jumpBufferTimer > 0) {
        const stoodViaJump = !hasMove && this.jumpBufferTimer > 0;
        this.standUp();
        if (stoodViaJump) {
          this.jumpBufferTimer = 0;
        }
      } else {
        this.speed = 0;
        this.sprinting = false;
        this.vy = 0;
        this.grounded = true;
        if (this.sprintRegenCooldown > 0) {
          this.sprintRegenCooldown = Math.max(0, this.sprintRegenCooldown - dt);
        } else if (this.stamina < MAX_STAMINA) {
          this.stamina = Math.min(MAX_STAMINA, this.stamina + STAMINA_REGEN_RATE * dt);
        }
        return;
      }
    }

    // 2. Automatically dismount shared bicycle when entering Library interior
    if (this.isRidingBike && this.isInsideLibraryInterior(this.pos)) {
      this.setBikeActive(false);
    }

    let moveDirX = 0;
    let moveDirZ = 0;
    if (hasMove) {
      const nf = forwardInput / inputLen;
      const nr = rightInput / inputLen;

      // Forward along camera yaw (-sin(yaw), -cos(yaw)); Right (cos(yaw), -sin(yaw))
      const fwdX = -Math.sin(cameraYaw);
      const fwdZ = -Math.cos(cameraYaw);
      const rgtX = Math.cos(cameraYaw);
      const rgtZ = -Math.sin(cameraYaw);

      moveDirX = fwdX * nf + rgtX * nr;
      moveDirZ = fwdZ * nf + rgtZ * nr;
      const mLen = Math.hypot(moveDirX, moveDirZ);
      if (mLen > 1e-6) {
        moveDirX /= mLen;
        moveDirZ /= mLen;
      }
    }

    const shiftHeld =
      !this.inputSuppressed &&
      (this.heldCodes.has('ShiftLeft') || this.heldCodes.has('ShiftRight'));
    const slowHeld =
      !this.inputSuppressed &&
      (this.heldCodes.has('ControlLeft') ||
        this.heldCodes.has('ControlRight') ||
        this.heldCodes.has('AltLeft') ||
        this.heldCodes.has('AltRight'));

    const wantsSprint = hasMove && shiftHeld && !slowHeld;
    let isSprintingNow = false;

    // 3. Stamina & speed selection (bike sprint drains only 40% of normal stamina rate)
    const drainRate = this.isRidingBike
      ? STAMINA_DRAIN_RATE * BIKE_STAMINA_DRAIN_SCALE
      : STAMINA_DRAIN_RATE;

    if (wantsSprint && !this.sprintExhaustedWait && this.stamina > 0) {
      isSprintingNow = true;
      this.stamina = Math.max(0, this.stamina - drainRate * dt);
      this.sprintRegenCooldown = STAMINA_REGEN_DELAY;
      if (this.stamina <= 0) {
        this.stamina = 0;
        this.sprintExhaustedWait = true;
      }
    } else {
      if (this.sprintRegenCooldown > 0) {
        this.sprintRegenCooldown = Math.max(0, this.sprintRegenCooldown - dt);
      } else if (this.stamina < MAX_STAMINA) {
        this.stamina = Math.min(MAX_STAMINA, this.stamina + STAMINA_REGEN_RATE * dt);
      }
      if (this.sprintExhaustedWait && this.stamina >= STAMINA_RESUME_THRESHOLD) {
        this.sprintExhaustedWait = false;
      }
    }

    this.sprinting = isSprintingNow;

    const targetSpeed = !hasMove
      ? 0
      : this.isRidingBike
        ? isSprintingNow
          ? BIKE_SPRINT_SPEED
          : slowHeld
            ? JOG_SPEED
            : BIKE_CRUISE_SPEED
        : isSprintingNow
          ? SPRINT_SPEED
          : slowHeld
            ? WALK_SPEED
            : JOG_SPEED;

    const accelLambda = targetSpeed > this.speed ? 18.0 : 22.0;
    this.speed = expApproach(this.speed, targetSpeed, accelLambda, dt);
    if (!hasMove && this.speed < 0.04) {
      this.speed = 0;
    }

    if (hasMove) {
      // Smooth shortest-angle rotation toward movement vector (-sin(yaw), -cos(yaw))
      const targetYaw = Math.atan2(-moveDirX, -moveDirZ);
      const diff = normalizeAngle(targetYaw - this.yaw);
      const maxStep = TURN_RATE * dt;
      if (Math.abs(diff) <= maxStep) {
        this.yaw = targetYaw;
      } else {
        this.yaw = normalizeAngle(this.yaw + Math.sign(diff) * maxStep);
      }
    }

    // 4. Sub-stepped Horizontal CCD (<= 0.10m per step) + Immediate Capsule Resolution + Soft NPC Separation
    if (hasMove && this.speed > 0) {
      const totalMove = this.speed * dt;
      const subSteps = Math.max(1, Math.ceil(totalMove / 0.10));
      const stepDist = totalMove / subSteps;
      for (let s = 0; s < subSteps; s++) {
        this.pos.x += moveDirX * stepDist;
        this.pos.z += moveDirZ * stepDist;
        const res = this.physics.resolveCapsule(
          this.pos,
          CAPSULE_RADIUS,
          CAPSULE_HEIGHT,
          STEP_UP_HEIGHT
        );
        this.pos.x = res.x;
        this.pos.z = res.z;

        if (this.applySoftNpcSeparation(0.65)) {
          const npcRes = this.physics.resolveCapsule(
            this.pos,
            CAPSULE_RADIUS,
            CAPSULE_HEIGHT,
            STEP_UP_HEIGHT
          );
          this.pos.x = npcRes.x;
          this.pos.z = npcRes.z;
        }
      }
    } else {
      const res = this.physics.resolveCapsule(
        this.pos,
        CAPSULE_RADIUS,
        CAPSULE_HEIGHT,
        STEP_UP_HEIGHT
      );
      this.pos.x = res.x;
      this.pos.z = res.z;
      if (this.applySoftNpcSeparation(Math.min(0.65, dt * 12))) {
        const npcRes = this.physics.resolveCapsule(
          this.pos,
          CAPSULE_RADIUS,
          CAPSULE_HEIGHT,
          STEP_UP_HEIGHT
        );
        this.pos.x = npcRes.x;
        this.pos.z = npcRes.z;
      }
    }

    if (this.isRidingBike && this.isInsideLibraryInterior(this.pos)) {
      this.setBikeActive(false);
    }

    // Coyote time & jump buffer
    if (this.grounded) {
      this.coyoteTimer = COYOTE_TIME;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.vy = JUMP_VELOCITY;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    // 5. Vertical integration + overhead ceiling head-bonk check
    if (!this.grounded || this.vy > 0) {
      this.vy = Math.max(TERMINAL_FALL_SPEED, this.vy + GRAVITY * dt);
      this.pos.y += this.vy * dt;
      if (this.vy > 0 && typeof this.physics.sampleCeilingY === 'function') {
        const ceilY = this.physics.sampleCeilingY(
          this.pos.x,
          this.pos.z,
          this.pos.y,
          CAPSULE_HEIGHT
        );
        if (this.pos.y + CAPSULE_HEIGHT > ceilY - 0.03) {
          this.pos.y = Math.max(
            this.pos.y - this.vy * dt,
            ceilY - CAPSULE_HEIGHT - 0.03
          );
          this.vy = 0;
        }
      }
    }

    // 6. 5-point foot support sampleGroundY AFTER horizontal resolution
    const beforeGroundY = this.pos.y;
    const sampledGround = this.physics.sampleGroundY(
      this.pos.x,
      this.pos.z,
      this.pos.y,
      STEP_UP_HEIGHT,
      0.20
    );

    const prevGrounded = this.grounded;
    if (this.vy <= 0 && this.pos.y <= sampledGround + 0.04) {
      this.pos.y = sampledGround;
      this.vy = 0;
      this.grounded = true;
    } else if (this.grounded && Math.abs(this.pos.y - sampledGround) <= STEP_UP_HEIGHT) {
      this.pos.y = sampledGround;
      this.vy = 0;
    } else {
      this.grounded = false;
    }

    if (this.pos.y - beforeGroundY > 0.02) {
      const steppedRes = this.physics.resolveCapsule(
        this.pos,
        CAPSULE_RADIUS,
        CAPSULE_HEIGHT,
        STEP_UP_HEIGHT
      );
      this.pos.x = steppedRes.x;
      this.pos.z = steppedRes.z;
    }

    // Trigger 0.15s landing squash-and-stretch
    if (!prevGrounded && this.grounded) {
      this.landingSquashTimer = LANDING_SQUASH_DURATION;
    }
  }

  private scanInteractables(): void {
    const interactables = this.registry.getInteractables();
    const camFwdX = -Math.sin(this.lastCameraYaw);
    const camFwdZ = -Math.cos(this.lastCameraYaw);

    let bestSpec: InteractableSpec | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < interactables.length; i++) {
      const spec = interactables[i];
      const dy = spec.position.y - this.pos.y;
      if (Math.abs(dy) > 2.4) continue;

      const dx = spec.position.x - this.pos.x;
      const dz = spec.position.z - this.pos.z;
      const dist = Math.hypot(dx, dy, dz);

      if (dist > spec.radius * 1.12) continue;

      const xzLen = Math.hypot(dx, dz);
      const dot =
        xzLen > 1e-5 ? (dx / xzLen) * camFwdX + (dz / xzLen) * camFwdZ : 1.0;
      const score = dist - 1.35 * dot;

      if (score < bestScore) {
        bestScore = score;
        bestSpec = spec;
      }
    }

    const prevId = this.activeInteractable?.id ?? null;
    const nextId = bestSpec?.id ?? null;
    this.activeInteractable = bestSpec;

    if (prevId !== nextId) {
      this.eventBus.emit('interact:prompt', bestSpec);
    }
  }

  private updateTargetRing(): void {
    if (!this.activeInteractable || this.inspectOpen) {
      this.targetRingMesh.visible = false;
      return;
    }
    const p = this.activeInteractable.position;
    const pulse = 1 + Math.sin(this.idleAnimTime * 4.2) * 0.08;
    const groundY = this.physics.sampleGroundY(p.x, p.z, p.y, STEP_UP_HEIGHT);
    this.targetRingMesh.position.set(p.x, Math.max(p.y, groundY) + 0.05, p.z);
    this.targetRingMesh.scale.set(pulse, 1, pulse);
    this.targetRingMesh.rotation.y = this.idleAnimTime * 1.1;
    this.targetRingMesh.visible = true;
  }

  private isInsideLibraryInterior(p: Vec3): boolean {
    if (p.y < -0.5 || p.y > 14.0) return false;
    const dx = p.x - LIB_CENTER_X;
    const dz = p.z - LIB_CENTER_Z;
    const lx = dx * LIB_COS - dz * LIB_SIN;
    const lz = dx * LIB_SIN + dz * LIB_COS;

    const inMainHall = lx >= -28 && lx <= 28 && lz >= -42 && lz <= -2;
    const inVestibule = lx >= -46.5 && lx <= -28 && lz >= -39 && lz <= -21;
    return inMainHall || inVestibule;
  }

  private computeActiveZone(p: Vec3, inLibraryInterior: boolean): CampusZoneId {
    if (inLibraryInterior) return 'library_interior';

    if (p.z < -235) return 'north_research';

    // East Gate (470, -229.4) & East Underground Garage (440, -152)
    if (
      Math.hypot(p.x - 470.0, p.z + 229.4) <= 45 ||
      (p.x >= 435 && p.z <= -125)
    ) {
      return 'zhongke_gate_garage';
    }

    // Library & Observation Tower central lakeside zone
    if (p.x >= 135 && p.x <= 315 && p.z >= 85 && p.z <= 335) {
      return 'library_central';
    }

    // Waterfront canteens & service center corridor
    if (p.x >= 170 && p.x <= 335 && p.z >= -235 && p.z < 85) {
      return 'canteens_service_river';
    }

    // East Dorms, Gymnasium, Sports Track & SE Faculty
    if (p.x > 315 && p.z >= -235) {
      return 'sports_dorm';
    }

    // East Teaching / SIST / BME / SEM / Teach Center
    if (p.x >= 0 && p.x < 170 && p.z >= -235 && p.z < 165) {
      return 'teaching_east';
    }

    return 'teaching_west';
  }

  private buildCharacterMesh(): void {
    const uniforms = this.uniforms;

    const skinMat = createCelMaterial({
      color: '#FDE6D8',
      shadowTint: '#D2A1A8',
      specMask: 0.06,
      microDetail: 0,
      uniforms,
    });
    const hairMat = createCelMaterial({
      color: '#232940',
      shadowTint: '#15182B',
      specMask: 0.38,
      microDetail: 0,
      uniforms,
    });
    const crimsonMat = createCelMaterial({
      color: '#A62D31',
      shadowTint: '#591B2C',
      specMask: 0.14,
      microDetail: 0,
      uniforms,
    });
    const crimsonDoubleMat = createCelMaterial({
      color: '#A62D31',
      shadowTint: '#591B2C',
      specMask: 0.14,
      microDetail: 0,
      doubleSided: true,
      uniforms,
    });
    const creamMat = createCelMaterial({
      color: '#F3EFE8',
      shadowTint: '#9AA2BC',
      specMask: 0.10,
      microDetail: 0,
      uniforms,
    });
    const navyMat = createCelMaterial({
      color: '#252E44',
      shadowTint: '#151A2E',
      specMask: 0.12,
      microDetail: 0,
      doubleSided: true,
      uniforms,
    });
    const stockingMat = createCelMaterial({
      color: '#2B3146',
      shadowTint: '#181C2E',
      specMask: 0.10,
      microDetail: 0,
      uniforms,
    });
    const backpackMat = createCelMaterial({
      color: '#34415A',
      shadowTint: '#1E2536',
      specMask: 0.12,
      microDetail: 0,
      uniforms,
    });
    const goldMat = createCelMaterial({
      color: '#D4AF6A',
      shadowTint: '#806233',
      specMask: 0.58,
      microDetail: 0,
      uniforms,
    });
    const shoeUpperMat = createCelMaterial({
      color: '#ECE9E2',
      shadowTint: '#8E96B0',
      specMask: 0.18,
      microDetail: 0,
      uniforms,
    });

    const faceTex = createAnimeFaceTexture();
    // CSM-registered MeshStandardMaterial via createCelMaterial so face shadows & exposure match body seamlessly
    const faceMat = createCelMaterial({
      color: '#FFFFFF',
      shadowTint: '#D2A1A8',
      specMask: 0.04,
      microDetail: 0,
      map: faceTex,
      transparent: true,
      uniforms,
    });
    faceMat.depthWrite = false;
    faceMat.polygonOffset = true;
    faceMat.polygonOffsetFactor = -2;
    faceMat.polygonOffsetUnits = -2;
    faceMat.emissive.set('#FFF8F0');
    faceMat.emissiveMap = faceTex;
    faceMat.emissiveIntensity = 0.12;
    // Explicitly guarantee CSM registration even on standalone face material customization
    uniforms.registerCsmMaterial?.(faceMat);

    this.disposables.push(
      skinMat,
      hairMat,
      crimsonMat,
      crimsonDoubleMat,
      creamMat,
      navyMat,
      stockingMat,
      backpackMat,
      goldMat,
      shoeUpperMat,
      faceTex,
      faceMat
    );

    const addPart = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      pos: [number, number, number] = [0, 0, 0],
      outline = true,
      rot: [number, number, number] = [0, 0, 0],
      scale: [number, number, number] = [1, 1, 1]
    ): THREE.Mesh => {
      if (!geo.getAttribute('aSmoothNormal')) {
        finalizeSmoothGeometry(geo);
      }
      this.disposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.scale.set(scale[0], scale[1], scale[2]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (outline) {
        const outlineMesh = attachOutlineMesh(mesh, {
          color: '#2B1E28',
          width: 1.85,
          uniforms,
        });
        this.disposables.push(outlineMesh.material as THREE.Material);
      }
      parent.add(mesh);
      return mesh;
    };

    // ── Pelvis root at 0.80m (total character height ~1.70m, ~6.9 head ratio) ──
    this.pelvisGroup.position.set(0, 0.80, 0);
    this.rootGroup.add(this.pelvisGroup);

    // Inner safety culottes/shorts at hip level
    addPart(
      this.pelvisGroup,
      createLoftedGeometry(
        [
          { y: -0.05, rx: 0.118, rz: 0.094 },
          { y: 0.01, rx: 0.114, rz: 0.090 },
          { y: 0.05, rx: 0.106, rz: 0.082 },
        ],
        18
      ),
      navyMat,
      [0, 0, 0],
      false
    );

    // ── Dynamic Pleated Varsity Skirt (sways naturally with stride & jump) ──
    this.skirtPivot.position.set(0, 0.04, 0);
    this.pelvisGroup.add(this.skirtPivot);

    addPart(
      this.skirtPivot,
      createLoftedGeometry(
        [
          { y: -0.175, rx: 0.194, rz: 0.170, pleatAmp: 0.045, pleatFreq: 16 },
          { y: -0.110, rx: 0.166, rz: 0.142, pleatAmp: 0.036, pleatFreq: 16 },
          { y: -0.045, rx: 0.138, rz: 0.114, pleatAmp: 0.022, pleatFreq: 16 },
          { y: 0.005, rx: 0.112, rz: 0.088, pleatAmp: 0.008, pleatFreq: 16 },
        ],
        32,
        { capBottom: false, capTop: true }
      ),
      navyMat,
      [0, 0, 0],
      true
    );
    // Crisp cream varsity hem stripe
    addPart(
      this.skirtPivot,
      createLoftedGeometry(
        [
          { y: -0.158, rx: 0.188, rz: 0.165, pleatAmp: 0.044, pleatFreq: 16 },
          { y: -0.142, rx: 0.181, rz: 0.158, pleatAmp: 0.041, pleatFreq: 16 },
        ],
        32,
        { capBottom: false, capTop: false }
      ),
      creamMat,
      [0, 0, 0],
      false
    );

    // ── Torso Group (Merged Per-Material Lofted Blouse, Cardigan, Collar & Backpack) ──
    this.torsoGroup.position.set(0, 0.04, 0);
    this.pelvisGroup.add(this.torsoGroup);

    // Cream material parts on torso: blouse + 2 lapels + folded collar + 2 backpack straps -> 1 mesh
    const torsoCreamParts: PartGeoEntry[] = [
      {
        geo: createLoftedGeometry(
          [
            { y: -0.01, rx: 0.106, rz: 0.082 },
            { y: 0.09, rx: 0.096, rz: 0.075 },
            { y: 0.21, rx: 0.118, rz: 0.092, oz: -0.006 },
            { y: 0.31, rx: 0.128, rz: 0.102, oz: -0.012 },
            { y: 0.39, rx: 0.132, rz: 0.085, oz: -0.002 },
            { y: 0.44, rx: 0.074, rz: 0.062 },
            { y: 0.46, rx: 0.052, rz: 0.050 },
          ],
          22
        ),
      },
      {
        geo: new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([
            new THREE.Vector3(-0.060, 0.432, -0.032),
            new THREE.Vector3(-0.092, 0.435, 0.012),
            new THREE.Vector3(0.0, 0.415, 0.096),
            new THREE.Vector3(0.092, 0.435, 0.012),
            new THREE.Vector3(0.060, 0.432, -0.032),
          ]),
          18,
          0.028,
          10,
          false
        ),
      },
    ];
    for (const side of [-1, 1]) {
      torsoCreamParts.push({
        geo: new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([
            new THREE.Vector3(side * 0.052, 0.435, -0.032),
            new THREE.Vector3(side * 0.066, 0.34, -0.096),
            new THREE.Vector3(side * 0.058, 0.19, -0.096),
            new THREE.Vector3(side * 0.062, 0.02, -0.088),
          ]),
          14,
          0.014,
          8,
          false
        ),
      });
      torsoCreamParts.push({
        geo: new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([
            new THREE.Vector3(side * 0.072, 0.34, 0.116),
            new THREE.Vector3(side * 0.094, 0.425, 0.048),
            new THREE.Vector3(side * 0.098, 0.35, -0.066),
            new THREE.Vector3(side * 0.096, 0.16, -0.068),
            new THREE.Vector3(side * 0.088, 0.11, 0.110),
          ]),
          16,
          0.013,
          6,
          false
        ),
      });
    }
    addPart(this.torsoGroup, mergePartGeometries(torsoCreamParts), creamMat, [0, 0, 0], true);

    // Tailored open-front ShanghaiTech burgundy varsity jacket shell (frames the cream blouse)
    addPart(
      this.torsoGroup,
      createLoftedGeometry(
        [
          { y: 0.01, rx: 0.114, rz: 0.090 },
          { y: 0.10, rx: 0.104, rz: 0.082 },
          { y: 0.22, rx: 0.126, rz: 0.098, oz: -0.005 },
          { y: 0.32, rx: 0.138, rz: 0.106, oz: -0.008 },
          { y: 0.40, rx: 0.144, rz: 0.090, oz: 0.002 },
          { y: 0.44, rx: 0.088, rz: 0.070, oz: 0.008 },
        ],
        20,
        {
          capBottom: false,
          capTop: false,
          arcStart: -Math.PI * 0.80,
          arcLength: Math.PI * 1.60,
        }
      ),
      crimsonDoubleMat,
      [0, 0, 0],
      true
    );

    // Crimson accents on torso: ribbon tie + waist belt -> 1 mesh
    addPart(
      this.torsoGroup,
      mergePartGeometries([
        {
          geo: createCurvedHairStrandGeometry(
            [
              new THREE.Vector3(0, 0.41, -0.062),
              new THREE.Vector3(0, 0.35, -0.106),
              new THREE.Vector3(0, 0.27, -0.106),
              new THREE.Vector3(0, 0.21, -0.098),
            ],
            (t) => 0.012 + t * 0.011,
            () => 0.006,
            8,
            6
          ),
        },
        {
          geo: createLoftedGeometry(
            [
              { y: -0.008, rx: 0.115, rz: 0.091 },
              { y: 0.018, rx: 0.112, rz: 0.088 },
            ],
            20
          ),
        },
      ]),
      crimsonMat,
      [0, 0, 0],
      false
    );

    // Gold accents on torso: tie pin + chest crest + backpack clasp + waist buckle -> 1 mesh
    addPart(
      this.torsoGroup,
      mergePartGeometries([
        { geo: new THREE.SphereGeometry(0.013, 8, 6), pos: [0, 0.40, -0.072] },
        {
          geo: createLoftedGeometry(
            [
              { y: -0.016, rx: 0.010, rz: 0.005 },
              { y: 0.0, rx: 0.016, rz: 0.006 },
              { y: 0.016, rx: 0.015, rz: 0.006 },
            ],
            10
          ),
          pos: [-0.088, 0.315, -0.098],
          rot: [0.12, -0.38, 0],
        },
        {
          geo: createLoftedGeometry(
            [
              { y: 0.285, rx: 0.018, rz: 0.008 },
              { y: 0.312, rx: 0.018, rz: 0.008 },
            ],
            10
          ),
          pos: [0, 0, 0.208],
        },
        {
          geo: createLoftedGeometry(
            [
              { y: -0.006, rx: 0.020, rz: 0.008, oz: -0.090 },
              { y: 0.016, rx: 0.020, rz: 0.008, oz: -0.088 },
            ],
            10
          ),
        },
      ]),
      goldMat,
      [0, 0, 0],
      false
    );

    // Dynamic rear jacket tail / hem drape (spring-damped pivot at lower back)
    this.jacketTailPivot.position.set(0, 0.04, 0.068);
    this.torsoGroup.add(this.jacketTailPivot);
    addPart(
      this.jacketTailPivot,
      createLoftedGeometry(
        [
          { y: -0.145, rx: 0.138, rz: 0.062, oz: 0.040 },
          { y: -0.070, rx: 0.126, rz: 0.056, oz: 0.022 },
          { y: 0.005, rx: 0.110, rz: 0.048, oz: 0.004 },
        ],
        14,
        { capBottom: false, capTop: true, arcStart: -Math.PI * 0.48, arcLength: Math.PI * 0.96 }
      ),
      crimsonDoubleMat,
      [0, 0, 0],
      true
    );

    // Ergonomic contoured canvas backpack (+Z is back)
    addPart(
      this.torsoGroup,
      createLoftedGeometry(
        [
          { y: 0.09, rx: 0.098, rz: 0.048 },
          { y: 0.16, rx: 0.116, rz: 0.062 },
          { y: 0.28, rx: 0.112, rz: 0.058 },
          { y: 0.36, rx: 0.094, rz: 0.048 },
          { y: 0.39, rx: 0.056, rz: 0.032 },
        ],
        18
      ),
      backpackMat,
      [0, 0, 0.148],
      true
    );
    // Backpack top flap
    addPart(
      this.torsoGroup,
      createLoftedGeometry(
        [
          { y: 0.295, rx: 0.104, rz: 0.052 },
          { y: 0.365, rx: 0.096, rz: 0.048 },
          { y: 0.392, rx: 0.062, rz: 0.034 },
        ],
        16
      ),
      navyMat,
      [0, 0, 0.156],
      false
    );

    // ── Head, Sculpted Genshin Face & Layered Curved Hair (~1.49m center, ~1.70m top) ──
    this.headGroup.position.set(0, 0.47, 0);
    this.torsoGroup.add(this.headGroup);

    // Skin parts on head: tapered neck + sculpted head + 2 ears -> 1 merged mesh
    addPart(
      this.headGroup,
      mergePartGeometries([
        {
          geo: createLoftedGeometry(
            [
              { y: -0.015, rx: 0.050, rz: 0.048 },
              { y: 0.025, rx: 0.044, rz: 0.042 },
              { y: 0.075, rx: 0.041, rz: 0.040 },
            ],
            14
          ),
        },
        {
          geo: sculptAnimeHeadGeometry(new THREE.SphereGeometry(0.132, 28, 20), 0),
          pos: [0, 0.168, 0],
        },
        {
          geo: new THREE.SphereGeometry(0.022, 10, 8),
          pos: [-0.124, 0.155, 0.008],
          rot: [0, -0.28, 0.18],
          scale: [0.48, 1.15, 0.72],
        },
        {
          geo: new THREE.SphereGeometry(0.022, 10, 8),
          pos: [0.124, 0.155, 0.008],
          rot: [0, 0.28, -0.18],
          scale: [0.48, 1.15, 0.72],
        },
      ]),
      skinMat,
      [0, 0, 0],
      true
    );

    // Curved 512x512 Genshin anime face overlay (hugs front -Z contour, CSM-registered, GTAO-excluded)
    const faceGeo = sculptAnimeHeadGeometry(
      new THREE.SphereGeometry(
        0.132,
        20,
        14,
        Math.PI * 1.5 - 0.68,
        1.36,
        0.88,
        1.38
      ),
      0.0018
    );
    this.disposables.push(faceGeo);
    const faceMesh = new THREE.Mesh(faceGeo, faceMat);
    faceMesh.position.set(0, 0.168, 0);
    faceMesh.castShadow = false;
    faceMesh.receiveShadow = true;
    faceMesh.renderOrder = 2;
    faceMesh.userData.skipGtao = true;
    this.headGroup.add(faceMesh);

    // Hair crown + side locks + back nape cap -> 1 merged outlined mesh
    const outlinedHairParts: PartGeoEntry[] = [
      {
        geo: new THREE.SphereGeometry(0.143, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
        pos: [0, 0.180, 0.014],
        rot: [0.18, 0, 0],
        scale: [1.03, 1.0, 1.04],
      },
      {
        geo: createLoftedGeometry(
          [
            { y: 0.025, rx: 0.128, rz: 0.118, oz: 0.018 },
            { y: 0.095, rx: 0.142, rz: 0.130, oz: 0.020 },
            { y: 0.170, rx: 0.140, rz: 0.130, oz: 0.014 },
            { y: 0.235, rx: 0.118, rz: 0.114, oz: 0.010 },
          ],
          18,
          { capBottom: false, capTop: true, arcStart: -Math.PI * 0.52, arcLength: Math.PI * 1.04 }
        ),
      },
    ];
    for (const side of [-1, 1]) {
      outlinedHairParts.push({
        geo: createCurvedHairStrandGeometry(
          [
            new THREE.Vector3(side * 0.102, 0.252, -0.022),
            new THREE.Vector3(side * 0.134, 0.180, -0.036),
            new THREE.Vector3(side * 0.130, 0.102, -0.052),
            new THREE.Vector3(side * 0.106, 0.034, -0.064),
          ],
          (t) => 0.026 * (1 - t * 0.82),
          (t) => 0.014 * (1 - t * 0.72),
          11,
          7
        ),
      });
    }
    addPart(this.headGroup, mergePartGeometries(outlinedHairParts), hairMat, [0, 0, 0], true);

    // Ahoge + 5 curved tapered front bangs -> 1 merged crisp mesh (no outline clutter over eyes)
    const bangParts: PartGeoEntry[] = [
      {
        geo: createCurvedHairStrandGeometry(
          [
            new THREE.Vector3(0.0, 0.308, 0.010),
            new THREE.Vector3(0.016, 0.348, -0.006),
            new THREE.Vector3(0.044, 0.354, -0.024),
            new THREE.Vector3(0.062, 0.326, -0.032),
          ],
          (t) => 0.013 * (1 - t * 0.72),
          (t) => 0.009 * (1 - t * 0.75),
          8,
          6
        ),
      },
    ];
    const bangConfigs: Array<{ pts: THREE.Vector3[]; w: number; th: number }> = [
      {
        pts: [
          new THREE.Vector3(-0.015, 0.295, -0.042),
          new THREE.Vector3(-0.056, 0.258, -0.118),
          new THREE.Vector3(-0.088, 0.205, -0.122),
          new THREE.Vector3(-0.104, 0.155, -0.102),
        ],
        w: 0.034,
        th: 0.014,
      },
      {
        pts: [
          new THREE.Vector3(0.015, 0.295, -0.042),
          new THREE.Vector3(0.056, 0.258, -0.118),
          new THREE.Vector3(0.088, 0.205, -0.122),
          new THREE.Vector3(0.104, 0.155, -0.102),
        ],
        w: 0.034,
        th: 0.014,
      },
      {
        pts: [
          new THREE.Vector3(0.0, 0.300, -0.045),
          new THREE.Vector3(-0.018, 0.264, -0.124),
          new THREE.Vector3(-0.028, 0.220, -0.132),
          new THREE.Vector3(-0.018, 0.188, -0.128),
        ],
        w: 0.022,
        th: 0.012,
      },
      {
        pts: [
          new THREE.Vector3(0.008, 0.300, -0.045),
          new THREE.Vector3(0.028, 0.262, -0.124),
          new THREE.Vector3(0.036, 0.218, -0.131),
          new THREE.Vector3(0.024, 0.192, -0.127),
        ],
        w: 0.020,
        th: 0.011,
      },
      {
        pts: [
          new THREE.Vector3(-0.032, 0.288, -0.035),
          new THREE.Vector3(-0.095, 0.236, -0.096),
          new THREE.Vector3(-0.122, 0.172, -0.092),
          new THREE.Vector3(-0.118, 0.118, -0.078),
        ],
        w: 0.026,
        th: 0.012,
      },
    ];
    for (const cfg of bangConfigs) {
      bangParts.push({
        geo: createCurvedHairStrandGeometry(
          cfg.pts,
          (t) => cfg.w * Math.sin(Math.min(1, t * 0.85 + 0.15) * Math.PI * 0.5) * (1 - t * 0.82),
          (t) => cfg.th * (1 - t * 0.72),
          10,
          7
        ),
      });
    }
    addPart(this.headGroup, mergePartGeometries(bangParts), hairMat, [0, 0, 0], false);

    // Crimson & gold hair tie ribbon at back of crown
    addPart(
      this.headGroup,
      finalizeSmoothGeometry(new THREE.TorusGeometry(0.028, 0.011, 8, 14)),
      crimsonMat,
      [0, 0.160, 0.132],
      false,
      [0.35, 0, 0]
    );
    addPart(
      this.headGroup,
      finalizeSmoothGeometry(new THREE.SphereGeometry(0.012, 8, 6)),
      goldMat,
      [0, 0.160, 0.144],
      false
    );

    // ── 2-Segment Spring-Damped Ponytail (Segment 1 -> Segment 2) ──
    this.ponytailPivot1.position.set(0, 0.158, 0.136);
    this.headGroup.add(this.ponytailPivot1);

    // Upper sculpted ponytail segment
    addPart(
      this.ponytailPivot1,
      createCurvedHairStrandGeometry(
        [
          new THREE.Vector3(0, 0.0, 0.0),
          new THREE.Vector3(0, -0.055, 0.044),
          new THREE.Vector3(0, -0.145, 0.054),
          new THREE.Vector3(0, -0.195, 0.048),
        ],
        (t) => 0.024 + Math.sin(t * Math.PI) * 0.030 - t * 0.010,
        (t) => 0.018 + Math.sin(t * Math.PI) * 0.020 - t * 0.008,
        10,
        8
      ),
      hairMat,
      [0, 0, 0],
      true
    );

    // Lower flowing ponytail segment (child of segment 1)
    this.ponytailPivot2.position.set(0, -0.165, 0.050);
    this.ponytailPivot1.add(this.ponytailPivot2);
    addPart(
      this.ponytailPivot2,
      createCurvedHairStrandGeometry(
        [
          new THREE.Vector3(0, 0.0, 0.0),
          new THREE.Vector3(0, -0.075, 0.012),
          new THREE.Vector3(0, -0.155, 0.004),
          new THREE.Vector3(0, -0.220, -0.010),
        ],
        (t) => 0.032 * (1 - t * 0.88),
        (t) => 0.022 * (1 - t * 0.86),
        10,
        8
      ),
      hairMat,
      [0, 0, 0],
      true
    );

    // ── Articulated Arms (Shoulder -> Lofted Sleeve -> Elbow -> Forearm -> Sculpted Hand) ──
    this.leftArmPivot.position.set(-0.156, 0.405, 0);
    this.rightArmPivot.position.set(0.156, 0.405, 0);
    this.torsoGroup.add(this.leftArmPivot, this.rightArmPivot);

    this.leftElbowPivot.position.set(0, -0.195, 0);
    this.rightElbowPivot.position.set(0, -0.195, 0);
    this.leftArmPivot.add(this.leftElbowPivot);
    this.rightArmPivot.add(this.rightElbowPivot);

    const buildArm = (armPivot: THREE.Group, elbowPivot: THREE.Group, sideSign: number) => {
      // Shoulder cap + tapered lofted varsity upper-arm sleeve -> 1 merged mesh
      addPart(
        armPivot,
        mergePartGeometries([
          { geo: new THREE.SphereGeometry(0.043, 12, 10), pos: [0, -0.008, 0] },
          {
            geo: createLoftedGeometry(
              [
                { y: -0.192, rx: 0.037, rz: 0.037 },
                { y: -0.125, rx: 0.038, rz: 0.039 },
                { y: -0.055, rx: 0.043, rz: 0.043 },
                { y: -0.005, rx: 0.044, rz: 0.044 },
              ],
              14
            ),
          },
        ]),
        crimsonMat,
        [0, 0, 0],
        true
      );
      // Smooth elbow joint + tapered anatomical forearm -> 1 merged mesh
      addPart(
        elbowPivot,
        mergePartGeometries([
          { geo: new THREE.SphereGeometry(0.031, 10, 8) },
          {
            geo: createLoftedGeometry(
              [
                { y: -0.175, rx: 0.023, rz: 0.024 },
                { y: -0.115, rx: 0.029, rz: 0.030 },
                { y: -0.055, rx: 0.033, rz: 0.034 },
                { y: -0.004, rx: 0.031, rz: 0.032 },
              ],
              14
            ),
          },
        ]),
        creamMat,
        [0, 0, 0],
        true
      );
      // Varsity ribbed sleeve cuff
      addPart(
        elbowPivot,
        createLoftedGeometry(
          [
            { y: -0.180, rx: 0.027, rz: 0.028 },
            { y: -0.154, rx: 0.030, rz: 0.031 },
          ],
          12
        ),
        crimsonMat,
        [0, 0, 0],
        false
      );
      // Sculpted hand (palm + thumb)
      addPart(elbowPivot, createSculptedHandGeometry(sideSign), skinMat, [0, 0, 0], false);
    };
    buildArm(this.leftArmPivot, this.leftElbowPivot, -1);
    buildArm(this.rightArmPivot, this.rightElbowPivot, 1);

    // ── Articulated Legs (Hip -> Tapered Thigh -> Knee Joint -> Sculpted Calf -> Sneaker) ──
    this.leftLegPivot.position.set(-0.072, 0, 0);
    this.rightLegPivot.position.set(0.072, 0, 0);
    this.pelvisGroup.add(this.leftLegPivot, this.rightLegPivot);

    this.leftKneePivot.position.set(0, -0.35, 0);
    this.rightKneePivot.position.set(0, -0.35, 0);
    this.leftLegPivot.add(this.leftKneePivot);
    this.rightLegPivot.add(this.rightKneePivot);

    const buildLeg = (legPivot: THREE.Group, kneePivot: THREE.Group) => {
      // Tapered anatomical thigh
      addPart(
        legPivot,
        createLoftedGeometry(
          [
            { y: -0.348, rx: 0.038, rz: 0.040 },
            { y: -0.250, rx: 0.045, rz: 0.047, oz: -0.002 },
            { y: -0.130, rx: 0.055, rz: 0.057, oz: -0.003 },
            { y: -0.010, rx: 0.060, rz: 0.061 },
          ],
          16
        ),
        stockingMat,
        [0, 0, 0],
        true
      );
      // Rounded knee joint + sculpted calf -> 1 merged mesh
      addPart(
        kneePivot,
        mergePartGeometries([
          { geo: new THREE.SphereGeometry(0.038, 10, 8) },
          {
            geo: createLoftedGeometry(
              [
                { y: -0.335, rx: 0.027, rz: 0.029 },
                { y: -0.245, rx: 0.033, rz: 0.036, oz: 0.004 },
                { y: -0.140, rx: 0.041, rz: 0.044, oz: 0.008 },
                { y: -0.060, rx: 0.040, rz: 0.042, oz: 0.004 },
                { y: -0.005, rx: 0.037, rz: 0.038 },
              ],
              16
            ),
          },
        ]),
        stockingMat,
        [0, 0, 0],
        true
      );

      // Ribbed cream varsity sock cuff + sneaker sole -> 1 merged mesh
      const { soleGeo, upperGeo, heelAccentGeo } = createSculptedSneakerGeometry();
      addPart(
        kneePivot,
        mergePartGeometries([
          {
            geo: createLoftedGeometry(
              [
                { y: -0.358, rx: 0.031, rz: 0.033 },
                { y: -0.318, rx: 0.034, rz: 0.036 },
              ],
              14
            ),
          },
          { geo: soleGeo },
        ]),
        creamMat,
        [0, 0, 0],
        false
      );

      // Sculpted sneaker upper & crimson heel accent
      addPart(kneePivot, upperGeo, shoeUpperMat, [0, 0, 0], true);
      addPart(kneePivot, heelAccentGeo, crimsonMat, [0, 0, 0], false);
    };
    buildLeg(this.leftLegPivot, this.leftKneePivot);
    buildLeg(this.rightLegPivot, this.rightKneePivot);

    // ── Procedural ShanghaiTech Crimson-Silver Shared Campus Bicycle ──
    this.buildSharedBikeMesh(crimsonMat);
  }

  private buildSharedBikeMesh(crimsonMat: THREE.Material): void {
    const uniforms = this.uniforms;

    const bikeDarkMat = createCelMaterial({
      color: '#1E222B',
      shadowTint: '#0F1117',
      specMask: 0.16,
      microDetail: 0,
      uniforms,
    });
    const bikeSilverMat = createCelMaterial({
      color: '#D5DAE2',
      shadowTint: '#7C8597',
      specMask: 0.52,
      microDetail: 0,
      uniforms,
    });
    const bikeHeadlightMat = createCelMaterial({
      color: '#FFF6DC',
      shadowTint: '#D4AF6A',
      specMask: 0.35,
      microDetail: 0,
      uniforms,
    });
    bikeHeadlightMat.emissive.set('#FFE49E');
    bikeHeadlightMat.emissiveIntensity = 1.15;
    uniforms.registerCsmMaterial?.(bikeHeadlightMat);

    this.disposables.push(bikeDarkMat, bikeSilverMat, bikeHeadlightMat);

    const makeTube = (
      p0: [number, number, number],
      p1: [number, number, number],
      radius: number,
      seg = 8
    ): THREE.BufferGeometry =>
      new THREE.TubeGeometry(
        new THREE.LineCurve3(
          new THREE.Vector3(p0[0], p0[1], p0[2]),
          new THREE.Vector3(p1[0], p1[1], p1[2])
        ),
        2,
        radius,
        seg,
        false
      );

    // Shared wheel tire & silver rim+spokes geometries (oriented in YZ plane so axle is X)
    const wheelTireGeo = mergePartGeometries([
      {
        geo: new THREE.TorusGeometry(0.29, 0.032, 6, 16),
        rot: [0, Math.PI * 0.5, 0],
      },
    ]);
    const spokeEntries: PartGeoEntry[] = [
      {
        geo: new THREE.TorusGeometry(0.258, 0.013, 6, 16),
        rot: [0, Math.PI * 0.5, 0],
      },
      {
        geo: new THREE.CylinderGeometry(0.022, 0.022, 0.08, 8),
        rot: [0, 0, Math.PI * 0.5],
      },
    ];
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI;
      spokeEntries.push({
        geo: new THREE.CylinderGeometry(0.0038, 0.0038, 0.50, 4),
        rot: [ang, 0, 0],
      });
    }
    const wheelRimSpokesGeo = mergePartGeometries(spokeEntries);
    this.disposables.push(wheelTireGeo, wheelRimSpokesGeo);

    // Front spinning wheel (z = -0.54, y = 0.326) & rear spinning wheel (z = +0.52, y = 0.326)
    // Outer tire radius = 0.29 + 0.032 = 0.322m -> tire tread sits cleanly at y = +0.004m above ground!
    this.bikeFrontWheelGroup.position.set(0, 0.326, -0.54);
    this.bikeRearWheelGroup.position.set(0, 0.326, 0.52);

    for (const wg of [this.bikeFrontWheelGroup, this.bikeRearWheelGroup]) {
      const tireMesh = new THREE.Mesh(wheelTireGeo, bikeDarkMat);
      tireMesh.castShadow = true;
      tireMesh.receiveShadow = true;
      const rimMesh = new THREE.Mesh(wheelRimSpokesGeo, bikeSilverMat);
      rimMesh.castShadow = true;
      rimMesh.receiveShadow = true;
      wg.add(tireMesh, rimMesh);
    }
    this.bikeGroup.add(this.bikeFrontWheelGroup, this.bikeRearWheelGroup);

    // ShanghaiTech Crimson diamond frame tubes + fork blades
    const crimsonFrameGeo = mergePartGeometries([
      // Seat tube: crank (0, 0.306, 0.06) -> seat collar (0, 0.646, 0.15)
      { geo: makeTube([0, 0.306, 0.06], [0, 0.646, 0.15], 0.021) },
      // Step-through / diamond top tube: headtube upper (0, 0.736, -0.41) -> seat tube (0, 0.596, 0.14)
      { geo: makeTube([0, 0.736, -0.41], [0, 0.596, 0.14], 0.020) },
      // Down tube: headtube lower (0, 0.596, -0.44) -> crank (0, 0.306, 0.06)
      { geo: makeTube([0, 0.596, -0.44], [0, 0.306, 0.06], 0.023) },
      // Head tube: (0, 0.576, -0.45) -> (0, 0.776, -0.40)
      { geo: makeTube([0, 0.576, -0.45], [0, 0.776, -0.40], 0.025) },
      // Left & right chainstays + seatstays + front fork blades
      { geo: makeTube([-0.048, 0.326, 0.52], [-0.035, 0.306, 0.06], 0.014) },
      { geo: makeTube([0.048, 0.326, 0.52], [0.035, 0.306, 0.06], 0.014) },
      { geo: makeTube([-0.048, 0.326, 0.52], [-0.022, 0.606, 0.14], 0.013) },
      { geo: makeTube([0.048, 0.326, 0.52], [0.022, 0.606, 0.14], 0.013) },
      { geo: makeTube([-0.045, 0.326, -0.54], [-0.024, 0.586, -0.45], 0.015) },
      { geo: makeTube([0.045, 0.326, -0.54], [0.024, 0.586, -0.45], 0.015) },
    ]);
    this.disposables.push(crimsonFrameGeo);
    const frameMesh = new THREE.Mesh(crimsonFrameGeo, crimsonMat);
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    const frameOutline = attachOutlineMesh(frameMesh, {
      color: '#2B1E28',
      width: 1.45,
      uniforms,
    });
    this.disposables.push(frameOutline.material as THREE.Material);
    this.bikeGroup.add(frameMesh);

    // Silver seatpost, stem, swept urban handlebars (y = 0.956, z = -0.42), crankring & front wire basket
    const silverParts: PartGeoEntry[] = [
      // Seatpost
      { geo: makeTube([0, 0.626, 0.145], [0, 0.736, 0.16], 0.015) },
      // Handlebar stem
      { geo: makeTube([0, 0.766, -0.40], [0, 0.956, -0.42], 0.016) },
      // Swept urban handlebars
      {
        geo: new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([
            new THREE.Vector3(-0.22, 0.956, -0.33),
            new THREE.Vector3(-0.13, 0.961, -0.415),
            new THREE.Vector3(0, 0.956, -0.42),
            new THREE.Vector3(0.13, 0.961, -0.415),
            new THREE.Vector3(0.22, 0.956, -0.33),
          ]),
          14,
          0.013,
          8,
          false
        ),
      },
      // Crankset chainring + crank arms
      {
        geo: new THREE.CylinderGeometry(0.072, 0.072, 0.014, 12),
        pos: [0.036, 0.306, 0.06],
        rot: [0, 0, Math.PI * 0.5],
      },
      // Front wire basket (open wireframe-style bars around y = 0.746..0.886, z = -0.53)
      { geo: new THREE.BoxGeometry(0.24, 0.014, 0.18), pos: [0, 0.746, -0.52] },
      {
        geo: makeTube([-0.12, 0.886, -0.43], [0.12, 0.886, -0.43], 0.008, 6),
      },
      {
        geo: makeTube([-0.12, 0.886, -0.61], [0.12, 0.886, -0.61], 0.008, 6),
      },
      {
        geo: makeTube([-0.12, 0.886, -0.43], [-0.12, 0.886, -0.61], 0.008, 6),
      },
      {
        geo: makeTube([0.12, 0.886, -0.43], [0.12, 0.886, -0.61], 0.008, 6),
      },
      {
        geo: makeTube([-0.11, 0.746, -0.44], [-0.12, 0.886, -0.43], 0.007, 6),
      },
      {
        geo: makeTube([0.11, 0.746, -0.44], [0.12, 0.886, -0.43], 0.007, 6),
      },
      {
        geo: makeTube([-0.11, 0.746, -0.60], [-0.12, 0.886, -0.61], 0.007, 6),
      },
      {
        geo: makeTube([0.11, 0.746, -0.60], [0.12, 0.886, -0.61], 0.007, 6),
      },
    ];
    const silverGeo = mergePartGeometries(silverParts);
    this.disposables.push(silverGeo);
    const silverMesh = new THREE.Mesh(silverGeo, bikeSilverMat);
    silverMesh.castShadow = true;
    silverMesh.receiveShadow = true;
    this.bikeGroup.add(silverMesh);

    // Dark ergonomic saddle (y = 0.746, z = +0.16), handlebar grips, pedals & headlight housing
    const darkPartsGeo = mergePartGeometries([
      {
        geo: new THREE.BoxGeometry(0.13, 0.045, 0.22),
        pos: [0, 0.746, 0.16],
        rot: [0.05, 0, 0],
      },
      {
        geo: makeTube([-0.17, 0.958, -0.375], [-0.23, 0.956, -0.32], 0.017, 8),
      },
      {
        geo: makeTube([0.17, 0.958, -0.375], [0.23, 0.956, -0.32], 0.017, 8),
      },
      {
        geo: new THREE.BoxGeometry(0.065, 0.022, 0.085),
        pos: [-0.095, 0.256, -0.02],
      },
      {
        geo: new THREE.BoxGeometry(0.065, 0.022, 0.085),
        pos: [0.095, 0.356, 0.14],
      },
      {
        geo: new THREE.CylinderGeometry(0.026, 0.022, 0.048, 10),
        pos: [0, 0.716, -0.58],
        rot: [Math.PI * 0.5, 0, 0],
      },
    ]);
    this.disposables.push(darkPartsGeo);
    const darkPartsMesh = new THREE.Mesh(darkPartsGeo, bikeDarkMat);
    darkPartsMesh.castShadow = true;
    darkPartsMesh.receiveShadow = true;
    this.bikeGroup.add(darkPartsMesh);

    // Warm LED front headlight lens
    const lensGeo = finalizeSmoothGeometry(
      new THREE.SphereGeometry(0.021, 10, 8)
    );
    this.disposables.push(lensGeo);
    const lensMesh = new THREE.Mesh(lensGeo, bikeHeadlightMat);
    lensMesh.position.set(0, 0.716, -0.602);
    lensMesh.scale.set(1, 1, 0.45);
    this.bikeGroup.add(lensMesh);

    this.bikeGroup.name = 'SharedCampusBicycle';
    this.bikeGroup.visible = false;
    this.rootGroup.add(this.bikeGroup);
  }

  private updateSecondarySpringPhysics(
    dt: number,
    sprintBlend: number,
    yawRate: number
  ): void {
    const breeze = Math.sin(this.idleAnimTime * 2.2) * 0.035 + Math.sin(this.idleAnimTime * 3.7) * 0.015;
    const speedNorm = clamp(this.speed / SPRINT_SPEED, 0, 1);
    const airborneLift = !this.grounded ? clamp(-this.vy * 0.075, -0.35, 0.65) : 0;

    // Upper ponytail target pitch (+X pitches backward toward +Z) & lateral turn whip
    const targetPitch1 =
      0.10 +
      speedNorm * 0.36 +
      sprintBlend * 0.24 +
      airborneLift +
      breeze;
    const targetRoll1 = clamp(-yawRate * 0.14, -0.55, 0.55) + Math.cos(this.idleAnimTime * 1.7) * 0.025;

    const k1 = 115;
    const d1 = 12.5;
    this.hairVelPitch1 += ((targetPitch1 - this.hairPitch1) * k1 - this.hairVelPitch1 * d1) * dt;
    this.hairPitch1 = clamp(this.hairPitch1 + this.hairVelPitch1 * dt, -0.35, 1.25);

    this.hairVelRoll1 += ((targetRoll1 - this.hairRoll1) * k1 - this.hairVelRoll1 * d1) * dt;
    this.hairRoll1 = clamp(this.hairRoll1 + this.hairVelRoll1 * dt, -0.65, 0.65);

    // Lower ponytail segment lags slightly behind upper segment
    const targetPitch2 =
      0.08 +
      speedNorm * 0.30 +
      sprintBlend * 0.20 +
      airborneLift * 0.7 +
      Math.sin(this.idleAnimTime * 2.2 - 0.8) * 0.045;
    const targetRoll2 = clamp(-yawRate * 0.18 + this.hairRoll1 * 0.45, -0.7, 0.7);

    const k2 = 82;
    const d2 = 9.5;
    this.hairVelPitch2 += ((targetPitch2 - this.hairPitch2) * k2 - this.hairVelPitch2 * d2) * dt;
    this.hairPitch2 = clamp(this.hairPitch2 + this.hairVelPitch2 * dt, -0.45, 1.15);

    this.hairVelRoll2 += ((targetRoll2 - this.hairRoll2) * k2 - this.hairVelRoll2 * d2) * dt;
    this.hairRoll2 = clamp(this.hairRoll2 + this.hairVelRoll2 * dt, -0.75, 0.75);

    this.ponytailPivot1.rotation.set(this.hairPitch1, 0, this.hairRoll1);
    this.ponytailPivot2.rotation.set(this.hairPitch2, 0, this.hairRoll2);

    // Rear jacket tails spring damper
    const targetTailPitch = 0.04 + speedNorm * 0.26 + sprintBlend * 0.18 + airborneLift * 0.45 + breeze * 0.5;
    const targetTailRoll = clamp(-yawRate * 0.08, -0.32, 0.32);
    const kt = 96;
    const dtDamper = 11.0;
    this.tailVelPitch += ((targetTailPitch - this.tailPitch) * kt - this.tailVelPitch * dtDamper) * dt;
    this.tailPitch = clamp(this.tailPitch + this.tailVelPitch * dt, -0.22, 0.85);
    this.tailVelRoll += ((targetTailRoll - this.tailRoll) * kt - this.tailVelRoll * dtDamper) * dt;
    this.tailRoll = clamp(this.tailRoll + this.tailVelRoll * dt, -0.38, 0.38);

    this.jacketTailPivot.rotation.set(this.tailPitch, 0, this.tailRoll);
  }

  private updateAnimation(dt: number): void {
    this.idleAnimTime += dt;

    if (this.strikeAnimTimer > 0) {
      this.strikeAnimTimer = Math.max(0, this.strikeAnimTimer - dt);
    }
    if (this.waveAnimTimer > 0) {
      this.waveAnimTimer = Math.max(0, this.waveAnimTimer - dt);
    }
    if (this.landingSquashTimer > 0) {
      this.landingSquashTimer = Math.max(0, this.landingSquashTimer - dt);
    }

    // Landing squash-and-stretch (0.15s) anchored cleanly to the ground plane
    let squashScaleY = 1.0;
    if (this.landingSquashTimer > 0) {
      const p = 1 - this.landingSquashTimer / LANDING_SQUASH_DURATION;
      const squash = Math.sin(p * Math.PI) * 0.12;
      squashScaleY = 1 - squash;
      this.pelvisGroup.scale.set(1 + squash * 0.55, squashScaleY, 1 + squash * 0.55);
    } else {
      this.pelvisGroup.scale.set(1, 1, 1);
    }

    const yawRate = dt > 1e-5 ? normalizeAngle(this.yaw - this.prevYaw) / dt : 0;
    let sprintBlend = 0;

    if (this.isSeated) {
      // Relaxed campus park bench / reading chair seated pose
      const breathe = Math.sin(this.idleAnimTime * 2.0);
      const glance = Math.sin(this.idleAnimTime * 0.55) * 0.09;
      this.rootGroup.rotation.z = 0;
      this.pelvisGroup.position.set(0, 0.48, 0);
      this.torsoGroup.rotation.x = -0.04 + breathe * 0.015;
      this.torsoGroup.rotation.z = 0;
      this.skirtPivot.rotation.x = expApproach(this.skirtPivot.rotation.x, 0.52, 12, dt);
      this.skirtPivot.rotation.z = expApproach(this.skirtPivot.rotation.z, 0, 12, dt);
      this.leftLegPivot.rotation.x = 1.48;
      this.rightLegPivot.rotation.x = 1.48;
      this.leftKneePivot.rotation.x = -1.46;
      this.rightKneePivot.rotation.x = -1.46;
      this.leftArmPivot.rotation.x = 0.42;
      this.rightArmPivot.rotation.x = 0.42;
      this.leftArmPivot.rotation.z = -0.05;
      this.rightArmPivot.rotation.z = 0.05;
      this.leftElbowPivot.rotation.x = 0.65;
      this.rightElbowPivot.rotation.x = 0.65;
      this.headGroup.rotation.y = glance;
      this.headGroup.rotation.x = 0.03 + breathe * 0.018;
    } else if (this.isRidingBike) {
      // Shared campus bicycle riding pose, wheel spin & turn banking
      sprintBlend = clamp(
        (this.speed - BIKE_CRUISE_SPEED) / (BIKE_SPRINT_SPEED - BIKE_CRUISE_SPEED),
        0,
        1
      );
      const wheelDelta = (this.speed * dt) / 0.29;
      this.bikeWheelAngle -= wheelDelta;
      this.bikeFrontWheelGroup.rotation.x = this.bikeWheelAngle;
      this.bikeRearWheelGroup.rotation.x = this.bikeWheelAngle;

      const targetBank =
        this.speed > 0.35 ? clamp(-yawRate * 0.09, -0.24, 0.24) : 0;
      this.rootGroup.rotation.z = expApproach(
        this.rootGroup.rotation.z,
        targetBank,
        12,
        dt
      );

      this.bikePedalPhase += wheelDelta * 0.82;
      const lp = this.bikePedalPhase;
      const rp = this.bikePedalPhase + Math.PI;
      const pedalBob = this.speed > 0.25 ? Math.sin(lp * 2) * 0.012 : 0;

      this.pelvisGroup.position.set(0, 0.856 + pedalBob, 0.12);
      this.torsoGroup.rotation.x = -0.26 - sprintBlend * 0.08;
      this.torsoGroup.rotation.z = clamp(yawRate * 0.02, -0.06, 0.06);
      this.skirtPivot.rotation.x = expApproach(this.skirtPivot.rotation.x, 0.34, 12, dt);
      this.skirtPivot.rotation.z = expApproach(this.skirtPivot.rotation.z, 0, 12, dt);

      if (this.speed > 0.2) {
        this.leftLegPivot.rotation.x = 0.72 + Math.sin(lp) * 0.36;
        this.leftKneePivot.rotation.x = -0.86 - Math.sin(lp - 0.48) * 0.36;
        this.rightLegPivot.rotation.x = 0.72 + Math.sin(rp) * 0.36;
        this.rightKneePivot.rotation.x = -0.86 - Math.sin(rp - 0.48) * 0.36;
      } else {
        // Coasting / stationary straddle pause on bike
        this.leftLegPivot.rotation.x = expApproach(this.leftLegPivot.rotation.x, 0.22, 12, dt);
        this.leftKneePivot.rotation.x = expApproach(this.leftKneePivot.rotation.x, -0.20, 12, dt);
        this.rightLegPivot.rotation.x = expApproach(this.rightLegPivot.rotation.x, 0.96, 12, dt);
        this.rightKneePivot.rotation.x = expApproach(this.rightKneePivot.rotation.x, -1.08, 12, dt);
      }

      this.leftArmPivot.rotation.x = 0.88;
      this.rightArmPivot.rotation.x = 0.88;
      this.leftArmPivot.rotation.z = -0.06;
      this.rightArmPivot.rotation.z = 0.06;
      this.leftElbowPivot.rotation.x = 0.32;
      this.rightElbowPivot.rotation.x = 0.32;
      this.headGroup.rotation.y = clamp(yawRate * 0.05, -0.18, 0.18);
      this.headGroup.rotation.x = 0.18 + sprintBlend * 0.06;
    } else if (!this.grounded) {
      // Airborne pose with bent trailing knee & raised arms
      this.rootGroup.rotation.z = 0;
      this.pelvisGroup.position.set(0, 0.82, 0);
      this.torsoGroup.rotation.x = -0.10;
      this.torsoGroup.rotation.z = 0;
      this.skirtPivot.rotation.x = expApproach(this.skirtPivot.rotation.x, 0.18, 12, dt);
      this.skirtPivot.rotation.z = expApproach(this.skirtPivot.rotation.z, 0, 12, dt);
      this.leftLegPivot.rotation.x = 0.42;
      this.leftKneePivot.rotation.x = -0.55;
      this.rightLegPivot.rotation.x = -0.25;
      this.rightKneePivot.rotation.x = -0.75;
      this.leftArmPivot.rotation.x = -0.45;
      this.leftArmPivot.rotation.z = -0.18;
      this.leftElbowPivot.rotation.x = 0.48;
      this.rightArmPivot.rotation.x = -0.35;
      this.rightArmPivot.rotation.z = 0.18;
      this.rightElbowPivot.rotation.x = 0.42;
      this.headGroup.rotation.y = 0;
      this.headGroup.rotation.x = 0.02;
    } else if (this.speed > 0.2) {
      this.rootGroup.rotation.z = 0;
      const moveRatio = clamp(this.speed / JOG_SPEED, 0.2, 1.0);
      sprintBlend = clamp((this.speed - JOG_SPEED) / (SPRINT_SPEED - JOG_SPEED), 0, 1);
      const cycleSpeed = 7.5 + moveRatio * 2.0 + sprintBlend * 4.8;
      this.walkAnimTime += dt * cycleSpeed;

      const s = Math.sin(this.walkAnimTime);
      const c = Math.cos(this.walkAnimTime);
      const amp = (0.48 + sprintBlend * 0.34) * Math.min(1, moveRatio * 1.1);
      const swing = s * amp;
      const bob = Math.abs(c) * (0.036 + sprintBlend * 0.032);

      this.pelvisGroup.position.set(0, 0.80 + bob, 0);
      this.torsoGroup.rotation.x = -(0.07 + sprintBlend * 0.17);
      this.torsoGroup.rotation.z = s * 0.035 + clamp(yawRate * 0.025, -0.09, 0.09);

      // Pleated skirt sways subtly with leg stride
      this.skirtPivot.rotation.x = 0.05 + Math.abs(s) * 0.09 + sprintBlend * 0.08;
      this.skirtPivot.rotation.z = -s * 0.045;

      // Thighs swing (+X moves leg forward toward -Z)
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;

      // Articulated knee lag (-X bends lower leg backward toward +Z)
      this.leftKneePivot.rotation.x = -(
        Math.max(0, -swing) * (0.95 + sprintBlend * 0.35) +
        Math.max(0, swing) * 0.25
      );
      this.rightKneePivot.rotation.x = -(
        Math.max(0, swing) * (0.95 + sprintBlend * 0.35) +
        Math.max(0, -swing) * 0.25
      );

      // Articulated arm swing with elbow bend (+X bends forearm forward toward -Z)
      this.leftArmPivot.rotation.x = -swing * 0.88;
      this.rightArmPivot.rotation.x = swing * 0.88;
      this.leftArmPivot.rotation.z = -0.08 - sprintBlend * 0.06;
      this.rightArmPivot.rotation.z = 0.08 + sprintBlend * 0.06;
      this.leftElbowPivot.rotation.x =
        0.34 + sprintBlend * 0.45 + Math.max(0, -swing) * 0.42;
      this.rightElbowPivot.rotation.x =
        0.34 + sprintBlend * 0.45 + Math.max(0, swing) * 0.42;

      this.headGroup.rotation.y = 0;
      this.headGroup.rotation.x = 0.04 + sprintBlend * 0.08;
    } else {
      // Idle gentle breathing & subtle glance (strictly non-negative lift so soles never dip below y = +0.004m)
      this.rootGroup.rotation.z = 0;
      const breathe = Math.sin(this.idleAnimTime * 2.1);
      const breatheLift = (0.5 + 0.5 * breathe) * 0.013;
      const glance = Math.sin(this.idleAnimTime * 0.65) * 0.07;
      this.pelvisGroup.position.set(0, (0.804 + breatheLift) * squashScaleY, 0);
      this.torsoGroup.rotation.x = breathe * 0.012;
      this.torsoGroup.rotation.z = 0;
      this.skirtPivot.rotation.x = expApproach(this.skirtPivot.rotation.x, 0.01 + breathe * 0.008, 10, dt);
      this.skirtPivot.rotation.z = expApproach(this.skirtPivot.rotation.z, 0, 10, dt);
      this.leftLegPivot.rotation.x = expApproach(this.leftLegPivot.rotation.x, 0, 14, dt);
      this.rightLegPivot.rotation.x = expApproach(this.rightLegPivot.rotation.x, 0, 14, dt);
      this.leftKneePivot.rotation.x = expApproach(this.leftKneePivot.rotation.x, 0, 14, dt);
      this.rightKneePivot.rotation.x = expApproach(this.rightKneePivot.rotation.x, 0, 14, dt);
      this.leftArmPivot.rotation.x = breathe * 0.03;
      this.rightArmPivot.rotation.x = -breathe * 0.03;
      this.leftArmPivot.rotation.z = -0.07;
      this.rightArmPivot.rotation.z = 0.07;
      this.leftElbowPivot.rotation.x = 0.14;
      this.rightElbowPivot.rotation.x = 0.14;
      this.headGroup.rotation.y = glance;
      this.headGroup.rotation.x = breathe * 0.02;
    }

    // Exact closed-form 2-leg Toe/Heel Forward-Kinematics Ground Contact Clamp:
    // Guarantees neither sneaker toe (-0.123m) nor heel (+0.065m) ever penetrates below y = +0.004m!
    if (!this.isSeated && !this.isRidingBike && this.grounded) {
      const minShoeDeltaForLeg = (hipX: number, kneeX: number): number => {
        const shinX = hipX + kneeX;
        const base = -0.35 * Math.cos(hipX) - 0.45 * Math.cos(shinX);
        const toeY = base + 0.123 * Math.sin(shinX);
        const heelY = base - 0.065 * Math.sin(shinX);
        return Math.min(toeY, heelY) * squashScaleY;
      };
      const minShoeDelta = Math.min(
        minShoeDeltaForLeg(this.leftLegPivot.rotation.x, this.leftKneePivot.rotation.x),
        minShoeDeltaForLeg(this.rightLegPivot.rotation.x, this.rightKneePivot.rotation.x)
      );
      const minAllowedPelvisY = 0.004 - minShoeDelta;
      if (this.pelvisGroup.position.y < minAllowedPelvisY) {
        this.pelvisGroup.position.y = minAllowedPelvisY;
      }
    }

    this.updateSecondarySpringPhysics(dt, sprintBlend, yawRate);

    // Strike crescent slash follow-through OR friendly NPC wave overlay
    if (this.strikeAnimTimer > 0) {
      const p = 1 - this.strikeAnimTimer / this.strikeAnimDuration;
      const swingArc = Math.sin(p * Math.PI);
      this.rightArmPivot.rotation.x = 1.45 * swingArc;
      this.rightArmPivot.rotation.z = 0.65 * swingArc;
      this.rightElbowPivot.rotation.x = 0.25 + 0.35 * (1 - swingArc);
      this.torsoGroup.rotation.y = (-0.52 + p * 1.04) * swingArc;
    } else if (this.waveAnimTimer > 0) {
      const p = 1 - this.waveAnimTimer / this.waveAnimDuration;
      const env =
        Math.sin(Math.min(1, p * 4) * (Math.PI * 0.5)) *
        Math.sin(Math.min(1, (1 - p) * 4) * (Math.PI * 0.5));
      const waveOsc = Math.sin(p * Math.PI * 5.0);
      this.rightArmPivot.rotation.x = 2.25 * env;
      this.rightArmPivot.rotation.z = (0.35 + waveOsc * 0.32) * env;
      this.rightElbowPivot.rotation.x = 0.45 * env;
      this.torsoGroup.rotation.y = 0.08 * env;
    } else {
      this.torsoGroup.rotation.y = 0;
    }
  }

  /**
   * Solves 2-wheel bicycle slope pitch & concave/convex terrain contact (and 2-foot stride slope lift on foot)
   * so neither bicycle tires across the 1.06m wheelbase nor player sneakers clip into bridge/garage ramps or steps.
   */
  private updateTerrainContactAlignment(dt: number): void {
    if (this.isSeated || !this.grounded) {
      this.bikeTerrainPitch = dt > 0 ? expApproach(this.bikeTerrainPitch, 0, 16, dt) : 0;
      this.visualGroundOffset = dt > 0 ? expApproach(this.visualGroundOffset, 0, 18, dt) : 0;
      return;
    }

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);

    if (this.isRidingBike) {
      const fx = this.pos.x + fwdX * 0.54;
      const fz = this.pos.z + fwdZ * 0.54;
      const rx = this.pos.x - fwdX * 0.52;
      const rz = this.pos.z - fwdZ * 0.52;

      const rawFrontY = this.physics.sampleGroundY(fx, fz, this.pos.y + 0.18, STEP_UP_HEIGHT + 0.24);
      const rawRearY = this.physics.sampleGroundY(rx, rz, this.pos.y + 0.18, STEP_UP_HEIGHT + 0.24);

      const frontY = Math.abs(rawFrontY - this.pos.y) <= 0.58 ? rawFrontY : this.pos.y;
      const rearY = Math.abs(rawRearY - this.pos.y) <= 0.58 ? rawRearY : this.pos.y;

      const targetPitch = clamp(Math.atan2(frontY - rearY, 1.06), -0.38, 0.38);
      this.bikeTerrainPitch = dt > 0 ? expApproach(this.bikeTerrainPitch, targetPitch, 20, dt) : targetPitch;

      // Chord interpolation at z = 0 lifts both wheels cleanly across concave ramp toes while preserving crest clearance
      const chordMidY = (0.52 * frontY + 0.54 * rearY) / 1.06;
      const bankLift = 0.034 * Math.abs(Math.sin(this.rootGroup.rotation.z));
      const targetOffset = Math.max(0, chordMidY - this.pos.y) + bankLift;
      this.visualGroundOffset = dt > 0 ? expApproach(this.visualGroundOffset, targetOffset, 24, dt) : targetOffset;
      return;
    }

    this.bikeTerrainPitch = dt > 0 ? expApproach(this.bikeTerrainPitch, 0, 18, dt) : 0;

    // On foot: sample stride-ahead & stride-behind foot ground heights so swinging shoes never clip into uphill ramps
    const stride = this.speed > 0.2 ? 0.22 : 0.10;
    const rawAheadY = this.physics.sampleGroundY(
      this.pos.x + fwdX * stride,
      this.pos.z + fwdZ * stride,
      this.pos.y + 0.08,
      STEP_UP_HEIGHT
    );
    const rawBehindY = this.physics.sampleGroundY(
      this.pos.x - fwdX * stride,
      this.pos.z - fwdZ * stride,
      this.pos.y + 0.08,
      STEP_UP_HEIGHT
    );
    const aheadLift = rawAheadY - this.pos.y <= 0.22 ? Math.max(0, rawAheadY - this.pos.y) : 0;
    const behindLift = rawBehindY - this.pos.y <= 0.22 ? Math.max(0, rawBehindY - this.pos.y) : 0;
    const footSlopeLift = Math.max(aheadLift, behindLift) * 0.85;
    this.visualGroundOffset = dt > 0 ? expApproach(this.visualGroundOffset, footSlopeLift, 22, dt) : footSlopeLift;
  }
}
