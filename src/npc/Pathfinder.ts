import {
  CollisionLayer,
  type NPCRole,
  type NavNode,
  type NavSurface,
  type OBBCollider,
  type Vec3,
} from '../types/campus';
import type { NavGraph } from './NavGraph';

export interface PathQueryOptions {
  role?: NPCRole;
  subRole?: string;
  isPatroller?: boolean;
  libraryOpen?: boolean;
  penalizedEdgeIds?: ReadonlyMap<string, number> | ReadonlySet<string>;
  colliders?: readonly OBBCollider[];
  agentRadius?: number;
  npcId?: string;
  applyLaneOffset?: boolean;
  smoothPath?: boolean;
}

export interface PathWaypoint {
  nodeId: string;
  position: Vec3;
  edgeId?: string;
  edgeWidth: number;
  surface: NavSurface;
}

export interface PathResult {
  found: boolean;
  nodeIds: string[];
  waypoints: PathWaypoint[];
  totalCost: number;
}

const DEFAULT_AGENT_RADIUS = 0.35;
const STRING_PULL_CLEARANCE = 0.45;
const DEFAULT_PENALTY_MULTIPLIER = 5.0;
const BLOCKING_MASK =
  CollisionLayer.BUILDING | CollisionLayer.INTERIOR_WALL | CollisionLayer.WATER_BANK;

function hashStringUnit(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function getSurfaceWeight(surface: NavSurface, isPatroller: boolean): number {
  switch (surface) {
    case 'ROAD':
      return isPatroller ? 1.0 : 1.45;
    case 'PEDESTRIAN':
      return 1.0;
    case 'BRIDGE':
      return 1.0;
    case 'RIVERSIDE':
      return 1.05;
    case 'INTERIOR':
      return 1.05;
  }
}

function getPenaltyMultiplier(
  edgeId: string,
  penalized?: ReadonlyMap<string, number> | ReadonlySet<string>
): number {
  if (!penalized) return 1.0;
  if (penalized instanceof Map) {
    return penalized.get(edgeId) ?? 1.0;
  }
  if (penalized instanceof Set) {
    return penalized.has(edgeId) ? DEFAULT_PENALTY_MULTIPLIER : 1.0;
  }
  const mapLike = penalized as ReadonlyMap<string, number>;
  if (typeof mapLike.get === 'function') {
    return mapLike.get(edgeId) ?? 1.0;
  }
  const setLike = penalized as ReadonlySet<string>;
  if (typeof setLike.has === 'function') {
    return setLike.has(edgeId) ? DEFAULT_PENALTY_MULTIPLIER : 1.0;
  }
  return 1.0;
}

/**
 * Checks whether an XZ segment from (ax, az) to (bx, bz) with swept radius clears
 * a single OBB collider in its local frame.
 */
function segmentIntersectsOBBXZ(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  inflatedRadius: number,
  obb: OBBCollider
): boolean {
  const cosY = Math.cos(obb.yawRad);
  const sinY = Math.sin(obb.yawRad);

  // Transform segment endpoints into OBB-local XZ frame (rotate by -yawRad)
  const dax = ax - obb.center.x;
  const daz = az - obb.center.z;
  const lax = dax * cosY - daz * sinY;
  const laz = dax * sinY + daz * cosY;

  const dbx = bx - obb.center.x;
  const dbz = bz - obb.center.z;
  const lbx = dbx * cosY - dbz * sinY;
  const lbz = dbx * sinY + dbz * cosY;

  const minX = -obb.halfExtents.x - inflatedRadius;
  const maxX = obb.halfExtents.x + inflatedRadius;
  const minZ = -obb.halfExtents.z - inflatedRadius;
  const maxZ = obb.halfExtents.z + inflatedRadius;

  // Slab intersection test in local frame
  let tMin = 0;
  let tMax = 1;
  const dx = lbx - lax;
  const dz = lbz - laz;

  if (Math.abs(dx) < 1e-6) {
    if (lax < minX || lax > maxX) return false;
  } else {
    let t1 = (minX - lax) / dx;
    let t2 = (maxX - lax) / dx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-6) {
    if (laz < minZ || laz > maxZ) return false;
  } else {
    let t1 = (minZ - laz) / dz;
    let t2 = (maxZ - laz) / dz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return true;
}

function pointClearOfOBBs(
  x: number,
  y: number,
  z: number,
  radius: number,
  colliders: readonly OBBCollider[]
): boolean {
  const footCheck = y + 0.36;
  const headCheck = y + 1.75;
  for (let i = 0; i < colliders.length; i++) {
    const obb = colliders[i];
    if (obb.enabled === false) continue;
    if ((obb.layer & BLOCKING_MASK) === 0) continue;
    const obbBottom = obb.center.y - obb.halfExtents.y;
    const obbTop = obb.center.y + obb.halfExtents.y;
    if (!(footCheck < obbTop && headCheck > obbBottom)) continue;
    if (segmentIntersectsOBBXZ(x, z, x, z, radius, obb)) {
      return false;
    }
  }
  return true;
}

function isLineOfSightClear(
  a: NavNode,
  b: NavNode,
  inflatedRadius: number,
  colliders: readonly OBBCollider[]
): boolean {
  if (Math.abs(a.position[1] - b.position[1]) >= 0.35) {
    return false;
  }
  const planeY = (a.position[1] + b.position[1]) * 0.5;
  const footCheck = planeY + 0.36;
  const headCheck = planeY + 1.75;

  for (let i = 0; i < colliders.length; i++) {
    const obb = colliders[i];
    if (obb.enabled === false) continue;
    if ((obb.layer & BLOCKING_MASK) === 0) continue;
    const obbBottom = obb.center.y - obb.halfExtents.y;
    const obbTop = obb.center.y + obb.halfExtents.y;
    if (!(footCheck < obbTop && headCheck > obbBottom)) continue;

    if (
      segmentIntersectsOBBXZ(
        a.position[0],
        a.position[2],
        b.position[0],
        b.position[2],
        inflatedRadius,
        obb
      )
    ) {
      return false;
    }
  }
  return true;
}

function isProtectedPortalOrBridge(node: NavNode): boolean {
  return (
    node.type === 'INTERIOR_PORTAL' ||
    node.type === 'BUILDING_ENTRANCE' ||
    node.type === 'BRIDGE' ||
    node.type === 'GATE'
  );
}

/**
 * Min-heap priority queue for A* without external dependencies.
 */
class MinHeap {
  private readonly items: Array<{ id: string; f: number }> = [];

  get size(): number {
    return this.items.length;
  }

  push(id: string, f: number): void {
    this.items.push({ id, f });
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].f <= this.items[idx].f) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[idx];
      this.items[idx] = tmp;
      idx = parent;
    }
  }

  pop(): string | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0].id;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && this.items[left].f < this.items[smallest].f) smallest = left;
        if (right < len && this.items[right].f < this.items[smallest].f) smallest = right;
        if (smallest === idx) break;
        const tmp = this.items[idx];
        this.items[idx] = this.items[smallest];
        this.items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

export class Pathfinder {
  private readonly graph: NavGraph;

  constructor(graph: NavGraph) {
    this.graph = graph;
  }

  findPath(startId: string, goalId: string, options: PathQueryOptions = {}): PathResult {
    const startNode = this.graph.getNode(startId);
    const goalNode = this.graph.getNode(goalId);
    if (!startNode || !goalNode) {
      return { found: false, nodeIds: [], waypoints: [], totalCost: Infinity };
    }

    if (startId === goalId) {
      return {
        found: true,
        nodeIds: [startId],
        waypoints: [
          {
            nodeId: startId,
            position: {
              x: startNode.position[0],
              y: startNode.position[1],
              z: startNode.position[2],
            },
            edgeWidth: 3.0,
            surface: 'PEDESTRIAN',
          },
        ],
        totalCost: 0,
      };
    }

    const role = options.role;
    const isPatroller = options.isPatroller ?? options.subRole === 'PATROLLER';
    const libraryOpen = options.libraryOpen ?? true;
    const penalized = options.penalizedEdgeIds;

    const gScore = new Map<string, number>();
    const cameFrom = new Map<string, { prevId: string; edgeId: string; width: number; surface: NavSurface }>();
    const closed = new Set<string>();
    const open = new MinHeap();

    gScore.set(startId, 0);
    open.push(startId, this.heuristic(startNode, goalNode));

    while (open.size > 0) {
      const currentId = open.pop()!;
      if (closed.has(currentId)) continue;
      if (currentId === goalId) {
        return this.reconstructPath(startId, goalId, cameFrom, gScore.get(goalId) ?? 0, options);
      }

      closed.add(currentId);
      const currentG = gScore.get(currentId) ?? Infinity;
      const neighbors = this.graph.getNeighbors(currentId, { role, libraryOpen });

      for (let i = 0; i < neighbors.length; i++) {
        const { node: nextNode, edge, length } = neighbors[i];
        if (closed.has(nextNode.id)) continue;

        const speedMult = Math.max(0.25, edge.speedMultiplier || 1.0);
        const roleWeight = getSurfaceWeight(edge.surface, isPatroller);
        const penalty = getPenaltyMultiplier(edge.id, penalized);
        const edgeCost = (length / speedMult) * roleWeight * penalty;
        const tentativeG = currentG + edgeCost;

        if (tentativeG < (gScore.get(nextNode.id) ?? Infinity)) {
          gScore.set(nextNode.id, tentativeG);
          cameFrom.set(nextNode.id, {
            prevId: currentId,
            edgeId: edge.id,
            width: edge.width,
            surface: edge.surface,
          });
          const f = tentativeG + this.heuristic(nextNode, goalNode);
          open.push(nextNode.id, f);
        }
      }
    }

    return { found: false, nodeIds: [], waypoints: [], totalCost: Infinity };
  }

  private heuristic(a: NavNode, b: NavNode): number {
    const dx = b.position[0] - a.position[0];
    const dy = b.position[1] - a.position[1];
    const dz = b.position[2] - a.position[2];
    return Math.hypot(dx, dy, dz);
  }

  private reconstructPath(
    startId: string,
    goalId: string,
    cameFrom: Map<string, { prevId: string; edgeId: string; width: number; surface: NavSurface }>,
    totalCost: number,
    options: PathQueryOptions
  ): PathResult {
    const rawIds: string[] = [];
    const edgeByTarget = new Map<string, { edgeId: string; width: number; surface: NavSurface }>();
    let cur: string | undefined = goalId;

    while (cur) {
      rawIds.push(cur);
      if (cur === startId) break;
      const step = cameFrom.get(cur);
      if (!step) break;
      edgeByTarget.set(cur, { edgeId: step.edgeId, width: step.width, surface: step.surface });
      cur = step.prevId;
    }
    rawIds.reverse();

    const shouldSmooth = options.smoothPath ?? true;
    const colliders = options.colliders ?? [];
    const agentRadius = options.agentRadius ?? DEFAULT_AGENT_RADIUS;
    const smoothedIds = shouldSmooth
      ? this.smoothNodeChain(rawIds, agentRadius + STRING_PULL_CLEARANCE, colliders)
      : rawIds;

    const applyLane = options.applyLaneOffset ?? true;
    const jitter = options.npcId ? (hashStringUnit(options.npcId) - 0.5) * 0.25 : 0;

    const waypoints: PathWaypoint[] = [];
    for (let i = 0; i < smoothedIds.length; i++) {
      const nodeId = smoothedIds[i];
      const node = this.graph.getNode(nodeId)!;
      const edgeMeta = edgeByTarget.get(nodeId);
      const edgeWidth = edgeMeta?.width ?? 4.0;
      const surface: NavSurface = edgeMeta?.surface ?? (node.type === 'INTERIOR_POI' ? 'INTERIOR' : 'PEDESTRIAN');

      let wx = node.position[0];
      const wy = node.position[1];
      let wz = node.position[2];

      if (
        applyLane &&
        i > 0 &&
        i < smoothedIds.length - 1 &&
        edgeWidth >= 2.2 &&
        surface !== 'INTERIOR' &&
        !isProtectedPortalOrBridge(node)
      ) {
        const prevNode = this.graph.getNode(smoothedIds[i - 1])!;
        const dx = wx - prevNode.position[0];
        const dz = wz - prevNode.position[2];
        const lenXZ = Math.hypot(dx, dz);
        if (lenXZ > 0.2) {
          // Chinese right-hand lane convention (+0.22 * width along forward x up)
          const rawOffset = 0.22 * edgeWidth + jitter * edgeWidth;
          const clampedOffset = Math.max(-0.35 * edgeWidth, Math.min(0.35 * edgeWidth, rawOffset));
          const rx = -dz / lenXZ;
          const rz = dx / lenXZ;
          const candidateX = wx + rx * clampedOffset;
          const candidateZ = wz + rz * clampedOffset;
          if (pointClearOfOBBs(candidateX, wy, candidateZ, agentRadius + 0.15, colliders)) {
            wx = candidateX;
            wz = candidateZ;
          }
        }
      }

      waypoints.push({
        nodeId,
        position: { x: wx, y: wy, z: wz },
        edgeId: edgeMeta?.edgeId,
        edgeWidth,
        surface,
      });
    }

    return {
      found: true,
      nodeIds: smoothedIds,
      waypoints,
      totalCost,
    };
  }

  private smoothNodeChain(
    rawIds: string[],
    inflatedRadius: number,
    colliders: readonly OBBCollider[]
  ): string[] {
    if (rawIds.length <= 2) return rawIds;

    const result: string[] = [rawIds[0]];
    let anchorIdx = 0;

    while (anchorIdx < rawIds.length - 1) {
      let chosenIdx = anchorIdx + 1;
      const anchorNode = this.graph.getNode(rawIds[anchorIdx])!;

      // Test farthest reachable node on the same height plane
      for (let testIdx = rawIds.length - 1; testIdx > anchorIdx + 1; testIdx--) {
        const testNode = this.graph.getNode(rawIds[testIdx])!;

        // Never skip portals, bridges, gates, or interior nodes
        let containsProtected =
          isProtectedPortalOrBridge(anchorNode) ||
          isProtectedPortalOrBridge(testNode) ||
          anchorNode.type === 'INTERIOR_POI' ||
          testNode.type === 'INTERIOR_POI';

        if (!containsProtected) {
          for (let mid = anchorIdx + 1; mid < testIdx; mid++) {
            const midNode = this.graph.getNode(rawIds[mid])!;
            if (
              isProtectedPortalOrBridge(midNode) ||
              midNode.type === 'INTERIOR_POI' ||
              Math.abs(midNode.position[1] - anchorNode.position[1]) >= 0.35
            ) {
              containsProtected = true;
              break;
            }
          }
        }

        if (containsProtected) continue;
        if (isLineOfSightClear(anchorNode, testNode, inflatedRadius, colliders)) {
          chosenIdx = testIdx;
          break;
        }
      }

      result.push(rawIds[chosenIdx]);
      anchorIdx = chosenIdx;
    }

    return result;
  }
}
