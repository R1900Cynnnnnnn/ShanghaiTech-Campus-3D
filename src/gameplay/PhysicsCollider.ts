import { CampusRegistry } from '../core/CampusRegistry';
import { EventBus } from '../core/EventBus';
import {
  CollisionLayer,
  type IPhysicsCollider,
  type OBBCollider,
  type PhysicsRaycastHit,
  type Vec3,
} from '../types/campus';

const HORIZONTAL_OBB_MASK =
  CollisionLayer.BUILDING |
  CollisionLayer.INTERIOR_WALL |
  CollisionLayer.GATE_BARRIER |
  CollisionLayer.STRIKEABLE_PROP |
  CollisionLayer.WATER_BANK;

const CEILING_OBB_MASK =
  CollisionLayer.GROUND |
  CollisionLayer.BUILDING |
  CollisionLayer.INTERIOR_WALL;

const EPSILON = 1e-8;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class PhysicsCollider implements IPhysicsCollider {
  private readonly registry: CampusRegistry;
  private readonly eventBus: EventBus;
  private readonly collidersMap = new Map<string, OBBCollider>();
  private readonly collidersList: OBBCollider[] = [];
  private readonly unsubscribers: Array<() => void> = [];

  constructor(registry: CampusRegistry, eventBus: EventBus) {
    this.registry = registry;
    this.eventBus = eventBus;
    this.syncFromRegistry();
  }

  syncFromRegistry(): void {
    this.clearSubscriptions();
    this.collidersMap.clear();
    this.collidersList.length = 0;

    for (const col of this.registry.getColliders()) {
      this.upsertLocal(col);
    }

    this.unsubscribers.push(
      this.eventBus.on('registry:collider_added', (col) => {
        this.upsertLocal(col);
      }),
      this.eventBus.on('registry:collider_toggled', ({ id, enabled }) => {
        const existing = this.collidersMap.get(id);
        if (existing) {
          existing.enabled = enabled;
        }
      })
    );
  }

  registerCollider(collider: OBBCollider): void {
    this.upsertLocal(collider);
  }

  setColliderEnabled(id: string, enabled: boolean): void {
    const existing = this.collidersMap.get(id);
    if (existing) {
      existing.enabled = enabled;
    }
  }

  getColliders(): readonly OBBCollider[] {
    return this.collidersList;
  }

  resolveCapsule(pos: Vec3, radius: number, height: number, stepUpHeight: number): Vec3 {
    let px = pos.x;
    const py = pos.y;
    let pz = pos.z;

    const maxIterations = 5;
    for (let iter = 0; iter < maxIterations; iter++) {
      let moved = false;

      for (let i = 0; i < this.collidersList.length; i++) {
        const obb = this.collidersList[i];
        if (obb.enabled === false) continue;
        if (obb.isRamp) continue;
        if ((obb.layer & HORIZONTAL_OBB_MASK) === 0) continue;

        // Y-interval filtering against vertical capsule [py + stepUpHeight, py + height]
        const obbBottom = obb.center.y - obb.halfExtents.y;
        const obbTop = obb.center.y + obb.halfExtents.y;
        if (!(py + stepUpHeight < obbTop && py + height > obbBottom)) {
          continue;
        }

        const cosY = Math.cos(obb.yawRad);
        const sinY = Math.sin(obb.yawRad);

        // World -> OBB local XZ (-yawRad)
        const dx = px - obb.center.x;
        const dz = pz - obb.center.z;
        const lx = dx * cosY - dz * sinY;
        const lz = dx * sinY + dz * cosY;

        const hw = obb.halfExtents.x;
        const hd = obb.halfExtents.z;

        const cx = clamp(lx, -hw, hw);
        const cz = clamp(lz, -hd, hd);

        const dlx = lx - cx;
        const dlz = lz - cz;
        const distSq = dlx * dlx + dlz * dlz;

        if (distSq >= radius * radius) continue;

        let mtvLx = 0;
        let mtvLz = 0;

        if (distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          mtvLx = (dlx / dist) * push;
          mtvLz = (dlz / dist) * push;
        } else {
          // Capsule center lies inside OBB XZ footprint: push out along nearest face
          const penX = hw - Math.abs(lx);
          const penZ = hd - Math.abs(lz);
          if (penX < penZ) {
            const signX = lx >= 0 ? 1 : -1;
            mtvLx = signX * (penX + radius);
          } else {
            const signZ = lz >= 0 ? 1 : -1;
            mtvLz = signZ * (penZ + radius);
          }
        }

        // OBB local -> World (+yawRad)
        const mtvWx = mtvLx * cosY + mtvLz * sinY;
        const mtvWz = -mtvLx * sinY + mtvLz * cosY;
        px += mtvWx;
        pz += mtvWz;
        moved = true;
      }

      if (!moved) break;
    }

    return { x: px, y: py, z: pz };
  }

  private sampleGroundCandidate(
    px: number,
    pz: number,
    currentY: number,
    stepUpHeight: number
  ): number {
    let bestY = -Infinity;
    let hasSunkenSurface = false;

    for (let i = 0; i < this.collidersList.length; i++) {
      const obb = this.collidersList[i];
      if (obb.enabled === false) continue;
      if (!obb.isRamp && (obb.layer & CollisionLayer.GROUND) === 0) continue;

      const cosY = Math.cos(obb.yawRad);
      const sinY = Math.sin(obb.yawRad);
      const dx = px - obb.center.x;
      const dz = pz - obb.center.z;
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;

      const hw = obb.halfExtents.x;
      const hd = obb.halfExtents.z;

      if (Math.abs(lx) > hw + 1e-4 || Math.abs(lz) > hd + 1e-4) {
        continue;
      }

      let surfaceY: number;
      if (obb.isRamp) {
        const axis = obb.rampSlopeAxis ?? 'z';
        const localCoord = axis === 'x' ? lx : lz;
        const halfExtent = axis === 'x' ? hw : hd;
        const slopeDir = obb.rampSlopeDir ?? 1;
        const minY = obb.rampMinY ?? obb.center.y - obb.halfExtents.y;
        const maxY = obb.rampMaxY ?? obb.center.y + obb.halfExtents.y;

        const t =
          halfExtent > EPSILON
            ? clamp((localCoord * slopeDir + halfExtent) / (2 * halfExtent), 0, 1)
            : 0.5;
        surfaceY = minY + t * (maxY - minY);
      } else {
        surfaceY = obb.center.y + obb.halfExtents.y;
      }

      if (surfaceY < -0.01) {
        hasSunkenSurface = true;
      }

      if (surfaceY <= currentY + stepUpHeight && surfaceY > bestY) {
        bestY = surfaceY;
      }
    }

    // Default campus ground datum (y = 0.0) outside sunken basins (garages/tunnels)
    if (!hasSunkenSurface && 0.0 <= currentY + stepUpHeight && 0.0 > bestY) {
      bestY = 0.0;
    }

    return bestY;
  }

  private sampleGroundAtPoint(
    px: number,
    pz: number,
    currentY: number,
    stepUpHeight: number
  ): number {
    const bestY = this.sampleGroundCandidate(px, pz, currentY, stepUpHeight);
    return bestY === -Infinity ? 0.0 : bestY;
  }

  sampleGroundY(
    x: number,
    z: number,
    currentY: number,
    stepUpHeight = 0.36,
    footSupportRadius = 0
  ): number {
    if (!(footSupportRadius > 1e-4)) {
      return this.sampleGroundAtPoint(x, z, currentY, stepUpHeight);
    }

    const r = footSupportRadius;
    let maxValidY = this.sampleGroundCandidate(x, z, currentY, stepUpHeight);
    const c1 = this.sampleGroundCandidate(x + r, z, currentY, stepUpHeight);
    if (c1 > maxValidY) maxValidY = c1;
    const c2 = this.sampleGroundCandidate(x - r, z, currentY, stepUpHeight);
    if (c2 > maxValidY) maxValidY = c2;
    const c3 = this.sampleGroundCandidate(x, z + r, currentY, stepUpHeight);
    if (c3 > maxValidY) maxValidY = c3;
    const c4 = this.sampleGroundCandidate(x, z - r, currentY, stepUpHeight);
    if (c4 > maxValidY) maxValidY = c4;

    return maxValidY === -Infinity ? 0.0 : maxValidY;
  }

  sampleCeilingY(x: number, z: number, footY: number, capsuleHeight: number): number {
    let minCeilingY = Infinity;
    const minValidBottom = footY + 0.95;
    const maxValidBottom = footY + capsuleHeight + 0.35;

    for (let i = 0; i < this.collidersList.length; i++) {
      const obb = this.collidersList[i];
      if (obb.enabled === false) continue;
      if (obb.isRamp) continue;
      if ((obb.layer & CEILING_OBB_MASK) === 0) continue;

      const bottomY = obb.center.y - obb.halfExtents.y;
      if (bottomY < minValidBottom || bottomY > maxValidBottom) {
        continue;
      }

      const cosY = Math.cos(obb.yawRad);
      const sinY = Math.sin(obb.yawRad);
      const dx = x - obb.center.x;
      const dz = z - obb.center.z;
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;

      if (
        Math.abs(lx) <= obb.halfExtents.x + 0.15 &&
        Math.abs(lz) <= obb.halfExtents.z + 0.15
      ) {
        if (bottomY < minCeilingY) {
          minCeilingY = bottomY;
        }
      }
    }

    return minCeilingY;
  }

  raycast(origin: Vec3, dir: Vec3, maxDist: number, layerMask: number): PhysicsRaycastHit {
    const dirLen = Math.hypot(dir.x, dir.y, dir.z);
    if (dirLen <= EPSILON || maxDist <= 0) {
      return { hit: false, distance: maxDist };
    }

    const dx = dir.x / dirLen;
    const dy = dir.y / dirLen;
    const dz = dir.z / dirLen;

    let bestDist = maxDist;
    let bestId: string | undefined;
    let anyHit = false;

    for (let i = 0; i < this.collidersList.length; i++) {
      const obb = this.collidersList[i];
      if (obb.enabled === false) continue;
      if (obb.isRamp) continue;
      if ((obb.layer & layerMask) === 0) continue;

      const cosY = Math.cos(obb.yawRad);
      const sinY = Math.sin(obb.yawRad);

      // Transform origin & direction into OBB local space
      const relOx = origin.x - obb.center.x;
      const relOy = origin.y - obb.center.y;
      const relOz = origin.z - obb.center.z;

      const lox = relOx * cosY - relOz * sinY;
      const loy = relOy;
      const loz = relOx * sinY + relOz * cosY;

      const ldx = dx * cosY - dz * sinY;
      const ldy = dy;
      const ldz = dx * sinY + dz * cosY;

      const tHit = intersectRayAABB(
        lox,
        loy,
        loz,
        ldx,
        ldy,
        ldz,
        obb.halfExtents.x,
        obb.halfExtents.y,
        obb.halfExtents.z,
        bestDist
      );

      if (tHit !== null && tHit < bestDist) {
        bestDist = tHit;
        bestId = obb.id;
        anyHit = true;
      }
    }

    return anyHit
      ? { hit: true, distance: bestDist, colliderId: bestId }
      : { hit: false, distance: maxDist };
  }

  dispose(): void {
    this.clearSubscriptions();
  }

  private clearSubscriptions(): void {
    while (this.unsubscribers.length > 0) {
      const unsub = this.unsubscribers.pop();
      unsub?.();
    }
  }

  private upsertLocal(collider: OBBCollider): void {
    const copy: OBBCollider = {
      ...collider,
      center: { ...collider.center },
      halfExtents: { ...collider.halfExtents },
      enabled: collider.enabled ?? true,
    };
    const existing = this.collidersMap.get(copy.id);
    if (existing) {
      const idx = this.collidersList.indexOf(existing);
      if (idx !== -1) {
        this.collidersList[idx] = copy;
      } else {
        this.collidersList.push(copy);
      }
    } else {
      this.collidersList.push(copy);
    }
    this.collidersMap.set(copy.id, copy);
  }
}

function intersectRayAABB(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  hx: number,
  hy: number,
  hz: number,
  maxDist: number
): number | null {
  let tmin = 0;
  let tmax = maxDist;

  // X slab
  if (Math.abs(dx) < EPSILON) {
    if (ox < -hx || ox > hx) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (-hx - ox) * invD;
    let t2 = (hx - ox) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Y slab
  if (Math.abs(dy) < EPSILON) {
    if (oy < -hy || oy > hy) return null;
  } else {
    const invD = 1 / dy;
    let t1 = (-hy - oy) * invD;
    let t2 = (hy - oy) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Z slab
  if (Math.abs(dz) < EPSILON) {
    if (oz < -hz || oz > hz) return null;
  } else {
    const invD = 1 / dz;
    let t1 = (-hz - oz) * invD;
    let t2 = (hz - oz) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  return tmin >= 0 && tmin <= maxDist ? tmin : null;
}
