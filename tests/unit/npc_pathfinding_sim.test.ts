import { describe, expect, it } from 'vitest';
import * as npcSchedulesMod from '../../src/data/npcSchedules';
import { NavGraph } from '../../src/npc/NavGraph';
import { Pathfinder } from '../../src/npc/Pathfinder';
import type { NPCSpec, NavEdge, NavNode, ScheduleBlock } from '../../src/types/campus';

function findArray<T>(mod: Record<string, unknown>, predicate: (item: unknown) => boolean): T[] {
  for (const val of Object.values(mod)) {
    if (Array.isArray(val) && val.length > 0 && predicate(val[0])) {
      return val as T[];
    }
  }
  return [];
}

function getActiveBlock(schedule: ScheduleBlock[], minutes: number): ScheduleBlock {
  for (const block of schedule) {
    if (block.startMinutes <= block.endMinutes) {
      if (minutes >= block.startMinutes && minutes < block.endMinutes) return block;
    } else {
      if (minutes >= block.startMinutes || minutes < block.endMinutes) return block;
    }
  }
  return schedule[0];
}

function buildAdjacency(nodes: NavNode[], edges: NavEdge[], libraryOpen: boolean): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (e.requiresLibraryOpen && !libraryOpen) continue;
    adj.get(e.from)?.push(e.to);
    if (e.bidirectional) {
      adj.get(e.to)?.push(e.from);
    }
  }
  return adj;
}

function bfsReachable(adj: Map<string, string[]>, startId: string): Set<string> {
  const visited = new Set<string>();
  const queue = [startId];
  visited.add(startId);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

function createGraphAndPathfinder(nodes: NavNode[], edges: NavEdge[]): {
  graph: NavGraph;
  pathfinder: Pathfinder;
} {
  const graph = new NavGraph();
  for (const n of nodes) graph.addNode(n);
  for (const e of edges) graph.addEdge(e);
  const pathfinder = new Pathfinder(graph);
  return { graph, pathfinder };
}

function runFindPath(
  pathfinder: Pathfinder,
  fromId: string,
  toId: string,
  role: NPCSpec['role'],
  subRole: string,
  libraryOpen: boolean
) {
  return pathfinder.findPath(fromId, toId, { role, subRole, libraryOpen });
}

describe('NPC NavGraph, Pathfinder & 24h Schedule Simulation', () => {
  const mod = npcSchedulesMod as Record<string, unknown>;
  const nodes = findArray<NavNode>(
    mod,
    (x) => typeof x === 'object' && x !== null && 'position' in x && 'type' in x && !('from' in x)
  );
  const edges = findArray<NavEdge>(
    mod,
    (x) => typeof x === 'object' && x !== null && 'from' in x && 'to' in x && 'surface' in x
  );
  const npcs = findArray<NPCSpec>(
    mod,
    (x) => typeof x === 'object' && x !== null && 'role' in x && 'schedule' in x
  );

  it('provides >= 23 NPCs across STAFF, PROFESSOR, STUDENT with valid NavNode references', () => {
    expect(npcs.length).toBeGreaterThanOrEqual(23);
    expect(npcs.some((n) => n.role === 'STAFF')).toBe(true);
    expect(npcs.some((n) => n.role === 'PROFESSOR')).toBe(true);
    expect(npcs.some((n) => n.role === 'STUDENT')).toBe(true);

    const nodeIds = new Set(nodes.map((n) => n.id));
    expect(nodeIds.has('LIB_PLAZA')).toBe(true);
    expect(nodeIds.has('DORM_01_COURT')).toBe(true);
    expect(nodeIds.has('LIB_DOOR_EXT')).toBe(true);
    expect(nodeIds.has('LIB_VESTIBULE')).toBe(true);

    for (const npc of npcs) {
      expect(nodeIds.has(npc.homeNodeId), `Unknown homeNodeId ${npc.homeNodeId} for ${npc.id}`).toBe(true);
      expect(npc.schedule.length).toBeGreaterThan(0);
      for (const blk of npc.schedule) {
        expect(
          nodeIds.has(blk.targetNodeId),
          `Unknown schedule targetNodeId ${blk.targetNodeId} for ${npc.id}`
        ).toBe(true);
      }
    }
  });

  it('verifies full graph connectivity and one-way Library exit after 23:00', () => {
    const openAdj = buildAdjacency(nodes, edges, true);
    const openReachable = bfsReachable(openAdj, 'LIB_PLAZA');
    for (const n of nodes) {
      expect(openReachable.has(n.id), `Node "${n.id}" is disconnected from LIB_PLAZA`).toBe(true);
    }

    // Check one-way evacuation when Library is closed
    const closedAdj = buildAdjacency(nodes, edges, false);
    const closedFromPlaza = bfsReachable(closedAdj, 'LIB_PLAZA');
    const interiorNodes = nodes.filter(
      (n) => n.type === 'INTERIOR_POI' || n.id === 'LIB_VESTIBULE' || n.id === 'LIB_LOBBY_DESK'
    );
    expect(interiorNodes.length).toBeGreaterThanOrEqual(2);

    for (const interior of interiorNodes) {
      expect(
        closedFromPlaza.has(interior.id),
        `Exterior LIB_PLAZA should NOT reach interior "${interior.id}" when Library is closed`
      ).toBe(false);

      const exitReachable = bfsReachable(closedAdj, interior.id);
      expect(
        exitReachable.has('LIB_PLAZA'),
        `Interior "${interior.id}" MUST be able to evacuate to LIB_PLAZA after 23:00`
      ).toBe(true);
    }

    // Verify Pathfinder respects one-way Library portal
    const { pathfinder } = createGraphAndPathfinder(nodes, edges);
    const sampleInterior = interiorNodes[0].id;
    const entryOpen = runFindPath(pathfinder, 'LIB_PLAZA', sampleInterior, 'STUDENT', 'SIST', true);
    expect(entryOpen.found).toBe(true);
    expect(entryOpen.waypoints.length).toBeGreaterThan(0);

    const entryClosed = runFindPath(pathfinder, 'LIB_PLAZA', sampleInterior, 'STUDENT', 'SIST', false);
    expect(entryClosed.found).toBe(false);

    const exitClosed = runFindPath(pathfinder, sampleInterior, 'LIB_PLAZA', 'STUDENT', 'SIST', false);
    expect(exitClosed.found).toBe(true);
    expect(exitClosed.waypoints.length).toBeGreaterThan(0);
  });

  it('simulates pathfinding across 24-hour schedule checkpoints with zero NaN or deadlocks', () => {
    const { pathfinder } = createGraphAndPathfinder(nodes, edges);
    const interiorIds = new Set(
      nodes
        .filter((n) => n.type === 'INTERIOR_POI' || n.id === 'LIB_VESTIBULE' || n.id === 'LIB_LOBBY_DESK')
        .map((n) => n.id)
    );

    const checkpoints = [
      7 * 60 + 30,  // 07:30 Library opens
      9 * 60,       // 09:00 Morning classes
      12 * 60,      // 12:00 Lunch peak
      15 * 60,      // 15:00 Afternoon study/research
      18 * 60,      // 18:00 Dinner peak
      21 * 60,      // 21:00 Evening study/stroll
      23 * 60 + 15, // 23:15 Post-closing evacuation
    ];

    const currentNodeByNpc = new Map<string, string>();
    for (const npc of npcs) {
      currentNodeByNpc.set(npc.id, npc.homeNodeId);
    }

    for (const mins of checkpoints) {
      const libraryOpen = mins >= 7 * 60 + 30 && mins < 23 * 60;

      for (const npc of npcs) {
        const fromId = currentNodeByNpc.get(npc.id)!;
        const block = getActiveBlock(npc.schedule, mins);
        let targetId = block.targetNodeId;

        // After 23:00, any interior target should redirect outside (evacuation)
        if (!libraryOpen && interiorIds.has(targetId)) {
          targetId = 'LIB_PLAZA';
        }

        if (fromId === targetId) continue;

        const res = runFindPath(pathfinder, fromId, targetId, npc.role, npc.subRole, libraryOpen);
        expect(
          res.found && res.waypoints.length > 0,
          `NPC ${npc.id} failed path from ${fromId} -> ${targetId} at ${mins}m (libraryOpen=${libraryOpen})`
        ).toBe(true);

        // Verify every waypoint coordinate is finite (no NaN)
        for (const wp of res.waypoints) {
          expect(Number.isFinite(wp.position.x)).toBe(true);
          expect(Number.isFinite(wp.position.y)).toBe(true);
          expect(Number.isFinite(wp.position.z)).toBe(true);
        }

        currentNodeByNpc.set(npc.id, targetId);
      }
    }
  });
});
