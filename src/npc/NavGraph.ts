import type { NPCRole, NavEdge, NavNode, Vec3 } from '../types/campus';

export interface NeighborQueryOptions {
  role?: NPCRole;
  libraryOpen?: boolean;
}

export interface NavNeighbor {
  node: NavNode;
  edge: NavEdge;
  length: number;
}

interface AdjacencyEntry {
  toId: string;
  edge: NavEdge;
  length: number;
}

/**
 * Directed & bidirectional navigation graph with role-gating and
 * Library open-hours portal support.
 */
export class NavGraph {
  private readonly nodes = new Map<string, NavNode>();
  private readonly edges = new Map<string, NavEdge>();
  private readonly adjacency = new Map<string, AdjacencyEntry[]>();

  addNode(node: NavNode): void {
    this.nodes.set(node.id, node);
    if (!this.adjacency.has(node.id)) {
      this.adjacency.set(node.id, []);
    }
  }

  addEdge(edge: NavEdge): void {
    const fromNode = this.nodes.get(edge.from);
    const toNode = this.nodes.get(edge.to);
    if (!fromNode || !toNode) {
      return;
    }

    this.edges.set(edge.id, edge);

    const dx = toNode.position[0] - fromNode.position[0];
    const dy = toNode.position[1] - fromNode.position[1];
    const dz = toNode.position[2] - fromNode.position[2];
    const length = Math.max(0.1, Math.hypot(dx, dy, dz));

    this.pushAdjacency(edge.from, edge.to, edge, length);
    if (edge.bidirectional) {
      this.pushAdjacency(edge.to, edge.from, edge, length);
    }
  }

  private pushAdjacency(fromId: string, toId: string, edge: NavEdge, length: number): void {
    let list = this.adjacency.get(fromId);
    if (!list) {
      list = [];
      this.adjacency.set(fromId, list);
    }
    const existingIdx = list.findIndex((entry) => entry.edge.id === edge.id && entry.toId === toId);
    const entry: AdjacencyEntry = { toId, edge, length };
    if (existingIdx !== -1) {
      list[existingIdx] = entry;
    } else {
      list.push(entry);
    }
  }

  getNode(id: string): NavNode | undefined {
    return this.nodes.get(id);
  }

  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  getAllNodes(): NavNode[] {
    return Array.from(this.nodes.values());
  }

  getAllEdges(): NavEdge[] {
    return Array.from(this.edges.values());
  }

  getEdge(id: string): NavEdge | undefined {
    return this.edges.get(id);
  }

  getNeighbors(nodeId: string, options?: NeighborQueryOptions): NavNeighbor[] {
    const entries = this.adjacency.get(nodeId);
    if (!entries || entries.length === 0) return [];

    const role = options?.role;
    const libraryOpen = options?.libraryOpen ?? true;
    const result: NavNeighbor[] = [];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const { edge, toId, length } = entry;

      if (edge.requiresLibraryOpen && !libraryOpen) {
        continue;
      }
      if (role && edge.allowedRoles && edge.allowedRoles.length > 0) {
        if (!edge.allowedRoles.includes(role)) {
          continue;
        }
      }

      const targetNode = this.nodes.get(toId);
      if (targetNode) {
        result.push({ node: targetNode, edge, length });
      }
    }

    return result;
  }

  findNearestNode(
    pos: Vec3 | readonly [number, number, number],
    filter?: (node: NavNode) => boolean
  ): NavNode | undefined {
    const px = Array.isArray(pos) ? pos[0] : (pos as Vec3).x;
    const py = Array.isArray(pos) ? pos[1] : (pos as Vec3).y;
    const pz = Array.isArray(pos) ? pos[2] : (pos as Vec3).z;

    let bestNode: NavNode | undefined;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const node of this.nodes.values()) {
      if (filter && !filter(node)) continue;
      const dx = node.position[0] - px;
      const dy = node.position[1] - py;
      const dz = node.position[2] - pz;
      // Weight Y separation heavily so 1F vs 2F interior nodes stay on their floor plane
      const score = dx * dx + dz * dz + dy * dy * 4.0;
      if (score < bestScore) {
        bestScore = score;
        bestNode = node;
      }
    }

    return bestNode;
  }

  clear(): void {
    this.nodes.clear();
    this.edges.clear();
    this.adjacency.clear();
  }
}
