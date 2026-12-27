import * as THREE from 'three';
import type { GlobalArtUniforms } from '../engine';
import type { CampusRegistry } from '../core/CampusRegistry';
import type { EventBus } from '../core/EventBus';
import {
  CollisionLayer,
  type CampusZoneId,
  type DigitalAvatarDescriptor,
  type InteractableSpec,
  type NPCDebugSnapshot,
  type NPCSpec,
  type NavNode,
  type OBBCollider,
  type ScheduleActivity,
  type ScheduleBlock,
  type TimeOfDayState,
  type Vec3,
} from '../types/campus';
import { DigitalAvatarLoader, FALLBACK_DORM_NODE_ID, FALLBACK_POI_NODE_ID } from './DigitalAvatarLoader';
import { NPCCharacterMesh } from './NPCCharacterMesh';
import { NavGraph } from './NavGraph';
import { Pathfinder, type PathWaypoint } from './Pathfinder';

const FIXED_AI_DT = 0.05; // 20 Hz fixed AI tick
const SPATIAL_CELL_SIZE = 4.0;
const NPC_RADIUS = 0.35;
const OBB_MARGIN = 0.3;
const SEPARATION_RADIUS = 1.15;
const LOD_NEAR_DIST_SQ = 30 * 30;
const LOD_MID_DIST_SQ = 75 * 75;
const LIBRARY_CENTER_X = 236.3;
const LIBRARY_CENTER_Z = 178.3;
const LIBRARY_ROT_RAD = (-16.5 * Math.PI) / 180;
const LIBRARY_COS = Math.cos(LIBRARY_ROT_RAD);
const LIBRARY_SIN = Math.sin(LIBRARY_ROT_RAD);

const COLLISION_SLIDE_MASK =
  CollisionLayer.BUILDING |
  CollisionLayer.INTERIOR_WALL |
  CollisionLayer.WATER_BANK |
  CollisionLayer.GATE_BARRIER;

interface RuntimeNPC {
  spec: NPCSpec;
  numericId: number;
  avatarMeta?: DigitalAvatarDescriptor;
  mesh: NPCCharacterMesh;
  interactable: InteractableSpec;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  speed: number;
  targetNodeId: string;
  currentActivity: ScheduleActivity;
  waypoints: PathWaypoint[];
  waypointIndex: number;
  segmentFromY: number;
  segmentFromX: number;
  segmentFromZ: number;
  currentEdgeId?: string;
  inLibrary: boolean;
  courtesyEmotes: number;
  courtesyCooldown: number;
  interactPauseTimer: number;
  yieldTimer: number;
  sidestepTimer: number;
  sidestepDirX: number;
  sidestepDirZ: number;
  stuckSeconds: number;
  stallRecoveries: number;
  tier1Fired: boolean;
  tier2Fired: boolean;
  sampleTimer: number;
  sampleRingX: [number, number, number, number];
  sampleRingZ: [number, number, number, number];
  sampleRingIdx: number;
  penalizedEdges: Map<string, number>;
  lastBlockIndex: number;
  lastDistSq: number;
  aiTickOffset: number;
}

function hashNumericId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function parseHHMM(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr, 10);
  const m = Number.parseInt(mStr, 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function isLibraryInteriorNode(node: NavNode | undefined): boolean {
  if (!node) return false;
  return node.type === 'INTERIOR_PORTAL' || node.type === 'INTERIOR_POI';
}

function isInsideLibraryBounds(x: number, y: number, z: number): boolean {
  if (y < -0.5 || y > 9.0) return false;
  const dx = x - LIBRARY_CENTER_X;
  const dz = z - LIBRARY_CENTER_Z;
  const lx = dx * LIBRARY_COS - dz * LIBRARY_SIN;
  const lz = dx * LIBRARY_SIN + dz * LIBRARY_COS;
  const inMainHall = lx >= -28.2 && lx <= 28.2 && lz >= -42.2 && lz <= -1.8;
  const inVestibule = lx >= -46.5 && lx <= -27.8 && lz >= -39.2 && lz <= -20.8;
  return inMainHall || inVestibule;
}

function inferZoneFromPos(x: number, z: number, inLibrary: boolean): CampusZoneId {
  if (inLibrary) return 'library_interior';
  if (z < -230) return 'north_research';
  if (x > 165 && z > 105) return 'library_central';
  if (x > 330 && z >= -180 && z <= 250) return 'sports_dorm';
  if (x > 165 && z <= 105) return 'canteens_service_river';
  if (x < -15) return 'teaching_west';
  return 'teaching_east';
}

function activityEmote(activity: ScheduleActivity): string {
  switch (activity) {
    case 'eat':
      return '🍜';
    case 'study':
      return '📚';
    case 'teach':
      return '🎓';
    case 'patrol':
      return '🔦';
    default:
      return '👋';
  }
}

export class NPCManager {
  public readonly navGraph: NavGraph;
  public readonly pathfinder: Pathfinder;
  public readonly avatarLoader: DigitalAvatarLoader;

  private readonly scene: THREE.Scene;
  private readonly registry: CampusRegistry;
  private readonly eventBus: EventBus;
  private readonly uniforms: GlobalArtUniforms;

  private readonly npcs: RuntimeNPC[] = [];
  private readonly npcById = new Map<string, RuntimeNPC>();
  private readonly avatarDescriptors = new Map<string, DigitalAvatarDescriptor>();
  private readonly spatialGrid = new Map<number, RuntimeNPC[]>();
  private readonly spatialCellPool: RuntimeNPC[][] = [];
  private collidersSnapshot: readonly OBBCollider[] = [];

  private readonly unsubscribers: Array<() => void> = [];
  private accumulator = 0;
  private tickCounter = 0;
  private libraryOpen = true;
  private libraryPreClose = false;
  private lastKnownMinutes: number | null = null;
  private lastPlayerPos: Vec3 = { x: 135, y: 0, z: 200 };
  private lastTimeState: TimeOfDayState = {
    minutes: 510,
    formatted: '08:30',
    day: 1,
    dayOfWeek: 1,
    timeScale: 60,
    paused: false,
    phase: 'morning',
  };
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    registry: CampusRegistry,
    eventBus: EventBus,
    uniforms: GlobalArtUniforms
  ) {
    this.scene = scene;
    this.registry = registry;
    this.eventBus = eventBus;
    this.uniforms = uniforms;

    this.navGraph = new NavGraph();
    this.pathfinder = new Pathfinder(this.navGraph);
    this.avatarLoader = new DigitalAvatarLoader(this.navGraph);
  }

  init(): void {
    this.navGraph.clear();
    const nodes = this.registry.getNavNodes();
    for (let i = 0; i < nodes.length; i++) {
      this.navGraph.addNode(nodes[i]);
    }
    const edges = this.registry.getNavEdges();
    for (let i = 0; i < edges.length; i++) {
      this.navGraph.addEdge(edges[i]);
    }

    this.collidersSnapshot = this.registry.getColliders();

    const coreNpcs = this.registry.getNPCs();
    for (let i = 0; i < coreNpcs.length; i++) {
      this.spawnNPC(coreNpcs[i]);
    }

    const avatars = this.registry.getAvatars();
    for (let i = 0; i < avatars.length; i++) {
      this.spawnDigitalAvatar(avatars[i]);
    }

    this.unsubscribers.push(
      this.eventBus.on('avatar:registered', (desc) => {
        this.spawnDigitalAvatar(desc);
      }),
      this.eventBus.on('broadcast:trigger', () => {
        for (let i = 0; i < this.npcs.length; i++) {
          const npc = this.npcs[i];
          if (!npc.inLibrary) {
            npc.mesh.showEmote('🎵', 3.0);
          }
        }
      }),
      this.eventBus.on('facility:library_state', (state) => {
        this.libraryOpen = state.isOpen;
        this.libraryPreClose = state.preClose;
        if (!state.isOpen || state.preClose) {
          this.evacuateLibrary(!state.isOpen);
        }
      }),
      this.eventBus.on('npc:courtesy_emote', ({ npcId, position }) => {
        const npc = this.npcById.get(npcId);
        if (!npc) return;
        if (npc.courtesyCooldown > 0) return;
        npc.courtesyEmotes += 1;
        npc.courtesyCooldown = 1.2;
        npc.mesh.triggerWave(1.5);
        npc.mesh.showEmote('👋', 1.8);
        const dx = position.x - npc.x;
        const dz = position.z - npc.z;
        if (dx * dx + dz * dz > 0.01) {
          npc.yaw = Math.atan2(dx, dz);
        }
      }),
      this.eventBus.on('registry:collider_added', () => {
        this.collidersSnapshot = this.registry.getColliders();
      }),
      this.eventBus.on('registry:collider_toggled', () => {
        this.collidersSnapshot = this.registry.getColliders();
      })
    );
  }

  spawnDigitalAvatar(descriptor: DigitalAvatarDescriptor): NPCSpec | null {
    if (this.disposed) return null;
    const validation = this.avatarLoader.validate(descriptor);
    if (!validation.ok) {
      console.warn('[NPCManager] Invalid avatar descriptor:', validation.errors);
      return null;
    }

    const spec = this.avatarLoader.toNPCSpec(descriptor, this.navGraph);
    this.avatarDescriptors.set(spec.id, descriptor);

    // Despawn existing avatar with same ID if re-registered
    if (this.npcById.has(spec.id)) {
      this.despawnNPC(spec.id);
    }

    const evicted = this.avatarLoader.trackSpawn(descriptor.avatarId);
    for (let i = 0; i < evicted.length; i++) {
      this.despawnNPC(evicted[i]);
    }

    this.spawnNPC(spec, descriptor);
    return spec;
  }

  private spawnNPC(spec: NPCSpec, avatarMeta?: DigitalAvatarDescriptor): void {
    if (this.npcById.has(spec.id)) return;

    const startNode =
      this.navGraph.getNode(spec.homeNodeId) ??
      this.navGraph.getNode(FALLBACK_DORM_NODE_ID) ??
      this.navGraph.getNode(FALLBACK_POI_NODE_ID) ??
      this.navGraph.getAllNodes()[0];

    const startX = startNode ? startNode.position[0] : 198.5;
    const startY = startNode ? startNode.position[1] : 0;
    const startZ = startNode ? startNode.position[2] : 125.0;

    const mesh = new NPCCharacterMesh(spec.appearance, this.uniforms);
    mesh.root.position.set(startX, startY, startZ);
    this.scene.add(mesh.root);

    const inLib = isLibraryInteriorNode(startNode) || isInsideLibraryBounds(startX, startY, startZ);
    const shortPrompt = spec.displayName.split('·')[0].trim().slice(0, 8) || '交谈';

    const interactPos: Vec3 = { x: startX, y: startY, z: startZ };
    const interactable: InteractableSpec = {
      id: `interact_npc_${spec.id}`,
      zone: inferZoneFromPos(startX, startZ, inLib),
      position: interactPos,
      radius: 2.8,
      iconType: 'npc',
      promptLabel: shortPrompt,
      npcId: spec.id,
      onInteract: () => {
        this.handleInteract(spec.id);
      },
    };
    this.registry.registerInteractable(interactable);

    const numericId = hashNumericId(spec.id);
    const npc: RuntimeNPC = {
      spec,
      numericId,
      avatarMeta,
      mesh,
      interactable,
      x: startX,
      y: startY,
      z: startZ,
      vx: 0,
      vz: 0,
      yaw: 0,
      speed: 0,
      targetNodeId: startNode ? startNode.id : FALLBACK_POI_NODE_ID,
      currentActivity: 'idle_desk',
      waypoints: [],
      waypointIndex: 0,
      segmentFromY: startY,
      segmentFromX: startX,
      segmentFromZ: startZ,
      inLibrary: inLib,
      courtesyEmotes: 0,
      courtesyCooldown: 0,
      interactPauseTimer: 0,
      yieldTimer: 0,
      sidestepTimer: 0,
      sidestepDirX: 0,
      sidestepDirZ: 0,
      stuckSeconds: 0,
      stallRecoveries: 0,
      tier1Fired: false,
      tier2Fired: false,
      sampleTimer: 0,
      sampleRingX: [startX, startX, startX, startX],
      sampleRingZ: [startZ, startZ, startZ, startZ],
      sampleRingIdx: 0,
      penalizedEdges: new Map<string, number>(),
      lastBlockIndex: -1,
      lastDistSq: 0,
      aiTickOffset: numericId % 10,
    };

    this.npcs.push(npc);
    this.npcById.set(spec.id, npc);
  }

  private despawnNPC(npcId: string): void {
    const npc = this.npcById.get(npcId);
    if (!npc) return;
    npc.interactable.radius = -1;
    this.scene.remove(npc.mesh.root);
    npc.mesh.dispose();
    this.npcById.delete(npcId);
    this.avatarDescriptors.delete(npcId);
    const idx = this.npcs.indexOf(npc);
    if (idx !== -1) this.npcs.splice(idx, 1);
  }

  private handleInteract(npcId: string): void {
    const npc = this.npcById.get(npcId);
    if (!npc) return;

    npc.interactPauseTimer = 3.0;
    const dx = this.lastPlayerPos.x - npc.x;
    const dz = this.lastPlayerPos.z - npc.z;
    if (dx * dx + dz * dz > 0.01) {
      npc.yaw = Math.atan2(dx, dz);
    }
    npc.mesh.triggerWave(1.2);
    npc.mesh.showEmote(activityEmote(npc.currentActivity), 2.2);

    const dialogue = this.registry.getNpcDialogue(npc.spec.dialogueId);
    if (dialogue) {
      const minutes = this.lastTimeState.minutes;
      let selectedLine = dialogue.defaultLines[0] ?? '你好，欢迎来到上海科技大学！';

      if (dialogue.timeOverrides && dialogue.timeOverrides.length > 0) {
        for (let i = 0; i < dialogue.timeOverrides.length; i++) {
          const ov = dialogue.timeOverrides[i];
          const fromMin = parseHHMM(ov.from);
          const toMin = parseHHMM(ov.to);
          const inRange =
            fromMin <= toMin
              ? minutes >= fromMin && minutes < toMin
              : minutes >= fromMin || minutes < toMin;
          if (inRange) {
            selectedLine = ov.line;
            break;
          }
        }
      } else if (dialogue.defaultLines.length > 1) {
        const lineIdx = Math.floor(minutes / 180) % dialogue.defaultLines.length;
        selectedLine = dialogue.defaultLines[lineIdx];
      }

      this.eventBus.emit('inspect:open', {
        title: `${dialogue.name} · ${dialogue.roleTag}`,
        iconId: 'npc',
        lines: [selectedLine],
        topics: dialogue.topics,
      });
      return;
    }

    // Fallback for dynamically registered DigitalAvatars without static NpcDialogueSet
    const bio = npc.avatarMeta?.bioLine || `${npc.spec.subRole} 数字分身，正在校园漫步中。`;
    this.eventBus.emit('inspect:open', {
      title: `${npc.spec.displayName} · ${npc.spec.subRole}`,
      iconId: 'npc',
      lines: [bio],
    });
  }

  private evacuateLibrary(forceExitImmediately: boolean): void {
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const targetNode = this.navGraph.getNode(npc.targetNodeId);
      const headingIntoLib = isLibraryInteriorNode(targetNode);
      if (!npc.inLibrary && !headingIntoLib) continue;

      if (npc.spec.role === 'STAFF' && npc.spec.subRole === 'LIBRARIAN' && !forceExitImmediately) {
        continue;
      }

      if (
        !headingIntoLib &&
        npc.waypoints.length > npc.waypointIndex &&
        !isLibraryInteriorNode(
          this.navGraph.getNode(npc.waypoints[npc.waypoints.length - 1]?.nodeId ?? '')
        )
      ) {
        continue;
      }

      const safeExitTarget = isLibraryInteriorNode(this.navGraph.getNode(npc.spec.homeNodeId))
        ? FALLBACK_DORM_NODE_ID
        : npc.spec.homeNodeId || FALLBACK_POI_NODE_ID;

      npc.targetNodeId = safeExitTarget;
      npc.currentActivity = 'walk';
      this.planPathForNPC(npc, safeExitTarget);
    }
  }

  update(dt: number, timeState: TimeOfDayState, playerPos: Vec3, cameraPos?: Vec3): void {
    if (this.disposed) return;

    this.lastTimeState = timeState;
    this.lastPlayerPos = playerPos;
    const camPos = cameraPos ?? playerPos;

    // Sync Library open state from timeState / registry
    const libRule = this.registry.getOpeningHoursRule('library');
    if (libRule) {
      const status = this.registry.getFacilityStatus('library', timeState.minutes, timeState.dayOfWeek);
      const nextOpen = status.isOpen;
      const nextPreClose = status.statusCode === 'closing_soon';
      if (this.libraryOpen !== nextOpen || this.libraryPreClose !== nextPreClose) {
        this.libraryOpen = nextOpen;
        this.libraryPreClose = nextPreClose;
        if (!nextOpen || nextPreClose) {
          this.evacuateLibrary(!nextOpen);
        }
      }
    } else {
      const nextOpen = timeState.minutes >= 450 && timeState.minutes < 1380;
      const nextPreClose = timeState.minutes >= 1365 && timeState.minutes < 1380;
      if (this.libraryOpen !== nextOpen || this.libraryPreClose !== nextPreClose) {
        this.libraryOpen = nextOpen;
        this.libraryPreClose = nextPreClose;
        if (!nextOpen || nextPreClose) {
          this.evacuateLibrary(!nextOpen);
        }
      }
    }

    // Detect clock jump (> 60 minutes forward or backward)
    let isClockJump = false;
    if (this.lastKnownMinutes === null) {
      isClockJump = true;
    } else {
      let delta = timeState.minutes - this.lastKnownMinutes;
      if (delta < -720) delta += 1440;
      if (delta > 720) delta -= 1440;
      if (Math.abs(delta) > 60) {
        isClockJump = true;
      }
    }
    this.lastKnownMinutes = timeState.minutes;

    if (isClockJump) {
      this.handleClockJump(timeState.minutes);
    }

    // Fixed 20 Hz AI step (accelerated smoothly when timeScale > 60)
    const timeAccel = timeState.paused ? 1 : Math.min(10, Math.max(1, timeState.timeScale / 60));
    const clampedDt = Math.min(Math.max(0, dt), 0.25) * timeAccel;
    this.accumulator += clampedDt;
    while (this.accumulator >= FIXED_AI_DT) {
      this.accumulator -= FIXED_AI_DT;
      this.stepAI(FIXED_AI_DT, timeState.minutes, playerPos, camPos);
    }

    // Per-frame visual interpolation & animation for visible NPCs
    const animDt = Math.min(Math.max(0, dt), 0.05);
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const dx = npc.x - camPos.x;
      const dz = npc.z - camPos.z;
      const distSq = dx * dx + dz * dz;
      npc.lastDistSq = distSq;

      if (distSq > LOD_MID_DIST_SQ) {
        npc.mesh.root.visible = false;
      } else {
        npc.mesh.root.visible = true;
        npc.mesh.setOutlineVisible(distSq <= LOD_NEAR_DIST_SQ);
        const visualY = this.sampleSurfaceY(npc.x, npc.z, npc.y);
        npc.mesh.root.position.set(npc.x, visualY, npc.z);
        npc.mesh.root.rotation.y = npc.yaw;
        npc.mesh.updateAnimation(animDt, npc.speed, npc.speed > 0.15 ? 'walk' : 'idle');
      }

      npc.interactable.position.x = npc.x;
      npc.interactable.position.y = npc.y;
      npc.interactable.position.z = npc.z;
      npc.interactable.zone = inferZoneFromPos(npc.x, npc.z, npc.inLibrary);
    }
  }

  private sampleSurfaceY(px: number, pz: number, baseY: number): number {
    let bestY = baseY;
    const maxStep = 0.62;
    for (let i = 0; i < this.collidersSnapshot.length; i++) {
      const obb = this.collidersSnapshot[i];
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
      if (Math.abs(lx) > hw + 1e-4 || Math.abs(lz) > hd + 1e-4) continue;

      let surfaceY: number;
      if (obb.isRamp) {
        const axis = obb.rampSlopeAxis ?? 'z';
        const localCoord = axis === 'x' ? lx : lz;
        const halfExtent = axis === 'x' ? hw : hd;
        const slopeDir = obb.rampSlopeDir ?? 1;
        const minY = obb.rampMinY ?? obb.center.y - obb.halfExtents.y;
        const maxY = obb.rampMaxY ?? obb.center.y + obb.halfExtents.y;
        const t =
          halfExtent > 1e-6
            ? Math.max(0, Math.min(1, (localCoord * slopeDir + halfExtent) / (2 * halfExtent)))
            : 0.5;
        surfaceY = minY + t * (maxY - minY);
      } else {
        surfaceY = obb.center.y + obb.halfExtents.y;
      }

      if (surfaceY <= baseY + maxStep && surfaceY > bestY) {
        bestY = surfaceY;
      }
    }
    return bestY;
  }

  private handleClockJump(minutes: number): void {
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const resolved = this.resolveScheduleBlock(npc, minutes);
      const prevIdx =
        (resolved.index - 1 + npc.spec.schedule.length) % Math.max(1, npc.spec.schedule.length);
      const prevBlock = npc.spec.schedule[prevIdx];
      let anchorId = prevBlock ? prevBlock.targetNodeId : npc.spec.homeNodeId;

      if (!this.libraryOpen) {
        const anchorNode = this.navGraph.getNode(anchorId);
        if (isLibraryInteriorNode(anchorNode) || npc.inLibrary) {
          anchorId = FALLBACK_POI_NODE_ID;
        }
      }

      const anchorNode =
        this.navGraph.getNode(anchorId) ??
        this.navGraph.getNode(npc.spec.homeNodeId) ??
        this.navGraph.getNode(FALLBACK_POI_NODE_ID);

      if (anchorNode) {
        npc.x = anchorNode.position[0];
        npc.y = anchorNode.position[1];
        npc.z = anchorNode.position[2];
        npc.segmentFromX = npc.x;
        npc.segmentFromY = npc.y;
        npc.segmentFromZ = npc.z;
        npc.sampleRingX = [npc.x, npc.x, npc.x, npc.x];
        npc.sampleRingZ = [npc.z, npc.z, npc.z, npc.z];
      }

      npc.lastBlockIndex = resolved.index;
      npc.stuckSeconds = 0;
      npc.tier1Fired = false;
      npc.tier2Fired = false;
      npc.inLibrary = isInsideLibraryBounds(npc.x, npc.y, npc.z);

      let targetId = resolved.block.targetNodeId;
      if ((!this.libraryOpen || this.libraryPreClose) && isLibraryInteriorNode(this.navGraph.getNode(targetId))) {
        targetId = isLibraryInteriorNode(this.navGraph.getNode(npc.spec.homeNodeId))
          ? FALLBACK_DORM_NODE_ID
          : npc.spec.homeNodeId;
      }

      npc.targetNodeId = targetId;
      npc.currentActivity = resolved.block.activity;
      this.planPathForNPC(npc, targetId);
    }
  }

  private resolveScheduleBlock(
    npc: RuntimeNPC,
    minutes: number
  ): { index: number; block: ScheduleBlock } {
    const schedule = npc.spec.schedule;
    if (!schedule || schedule.length === 0) {
      return {
        index: 0,
        block: {
          startMinutes: 0,
          endMinutes: 1440,
          targetNodeId: npc.spec.homeNodeId,
          activity: 'idle_desk',
        },
      };
    }

    const jitter = (npc.numericId % 13) - 6;
    const effMin = (((minutes + jitter) % 1440) + 1440) % 1440;

    for (let i = 0; i < schedule.length; i++) {
      const b = schedule[i];
      if (effMin >= b.startMinutes && effMin < b.endMinutes) {
        return { index: i, block: b };
      }
    }

    return { index: schedule.length - 1, block: schedule[schedule.length - 1] };
  }

  private planPathForNPC(npc: RuntimeNPC, targetNodeId: string): void {
    const startNode =
      this.navGraph.findNearestNode({ x: npc.x, y: npc.y, z: npc.z }) ??
      this.navGraph.getNode(npc.spec.homeNodeId);

    if (!startNode) return;

    const goalNode =
      this.navGraph.getNode(targetNodeId) ??
      this.navGraph.getNode(FALLBACK_POI_NODE_ID) ??
      startNode;

    const result = this.pathfinder.findPath(startNode.id, goalNode.id, {
      role: npc.spec.role,
      subRole: npc.spec.subRole,
      isPatroller: npc.spec.subRole === 'PATROLLER',
      libraryOpen: this.libraryOpen,
      penalizedEdgeIds: npc.penalizedEdges,
      colliders: this.collidersSnapshot,
      agentRadius: NPC_RADIUS,
      npcId: npc.spec.id,
      applyLaneOffset: true,
      smoothPath: true,
    });

    if (result.found && result.waypoints.length > 0) {
      npc.waypoints = result.waypoints;
      // Skip waypoint 0 if we are already very close to it and there is a next waypoint
      npc.waypointIndex = result.waypoints.length > 1 ? 1 : 0;
      npc.segmentFromX = npc.x;
      npc.segmentFromY = npc.y;
      npc.segmentFromZ = npc.z;
      npc.currentEdgeId = npc.waypoints[npc.waypointIndex]?.edgeId;
    } else {
      npc.waypoints = [
        {
          nodeId: goalNode.id,
          position: { x: goalNode.position[0], y: goalNode.position[1], z: goalNode.position[2] },
          edgeWidth: 3.0,
          surface: 'PEDESTRIAN',
        },
      ];
      npc.waypointIndex = 0;
    }
  }

  private stepAI(aiDt: number, minutes: number, playerPos: Vec3, camPos: Vec3): void {
    this.tickCounter += 1;
    this.rebuildSpatialGrid();

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];

      // Decay penalized edges
      if (npc.penalizedEdges.size > 0) {
        for (const [edgeId, ttl] of npc.penalizedEdges) {
          const nextTtl = ttl - aiDt;
          if (nextTtl <= 0) {
            npc.penalizedEdges.delete(edgeId);
          } else {
            npc.penalizedEdges.set(edgeId, nextTtl);
          }
        }
      }

      if (npc.courtesyCooldown > 0) npc.courtesyCooldown = Math.max(0, npc.courtesyCooldown - aiDt);
      if (npc.interactPauseTimer > 0) npc.interactPauseTimer = Math.max(0, npc.interactPauseTimer - aiDt);
      if (npc.yieldTimer > 0) npc.yieldTimer = Math.max(0, npc.yieldTimer - aiDt);
      if (npc.sidestepTimer > 0) npc.sidestepTimer = Math.max(0, npc.sidestepTimer - aiDt);

      // Evaluate schedule transitions
      const resolved = this.resolveScheduleBlock(npc, minutes);
      if (resolved.index !== npc.lastBlockIndex) {
        npc.lastBlockIndex = resolved.index;
        let nextTarget = resolved.block.targetNodeId;
        if ((!this.libraryOpen || this.libraryPreClose) && isLibraryInteriorNode(this.navGraph.getNode(nextTarget))) {
          nextTarget = isLibraryInteriorNode(this.navGraph.getNode(npc.spec.homeNodeId))
            ? FALLBACK_DORM_NODE_ID
            : npc.spec.homeNodeId;
        }
        if (nextTarget !== npc.targetNodeId) {
          npc.targetNodeId = nextTarget;
          npc.currentActivity = resolved.block.activity;
          this.planPathForNPC(npc, nextTarget);
        }
      }

      // LOD tier gating
      const dxCam = npc.x - camPos.x;
      const dzCam = npc.z - camPos.z;
      const distSq = dxCam * dxCam + dzCam * dzCam;
      npc.lastDistSq = distSq;

      if (distSq > LOD_MID_DIST_SQ) {
        // Far LOD: 2 Hz logical edge interpolation
        if ((this.tickCounter + npc.aiTickOffset) % 10 === 0) {
          this.stepLogicalInterpolation(npc, aiDt * 10);
        }
        continue;
      }

      const isMidLOD = distSq > LOD_NEAR_DIST_SQ;
      if (isMidLOD && (this.tickCounter + npc.aiTickOffset) % 2 !== 0) {
        continue;
      }
      const stepDt = isMidLOD ? aiDt * 2 : aiDt;

      this.stepSteeringAndAntiStuck(npc, stepDt, playerPos, !isMidLOD);
    }
  }

  private stepLogicalInterpolation(npc: RuntimeNPC, effDt: number): void {
    if (npc.interactPauseTimer > 0 || npc.waypoints.length === 0) {
      npc.speed = 0;
      return;
    }

    const evacMult = !this.libraryOpen ? 4.2 : this.libraryPreClose ? 3.0 : 1.0;
    const moveSpeed = npc.inLibrary ? npc.spec.walkSpeed * evacMult : npc.spec.walkSpeed;
    let remaining = moveSpeed * effDt;
    while (remaining > 0 && npc.waypointIndex < npc.waypoints.length) {
      const wp = npc.waypoints[npc.waypointIndex];
      const dx = wp.position.x - npc.x;
      const dz = wp.position.z - npc.z;
      const distXZ = Math.hypot(dx, dz);

      if (distXZ <= Math.max(0.4, remaining)) {
        npc.x = wp.position.x;
        npc.y = wp.position.y;
        npc.z = wp.position.z;
        remaining -= distXZ;
        npc.segmentFromX = npc.x;
        npc.segmentFromY = npc.y;
        npc.segmentFromZ = npc.z;
        npc.waypointIndex += 1;
        npc.currentEdgeId = npc.waypoints[npc.waypointIndex]?.edgeId;
      } else {
        const inv = 1 / distXZ;
        npc.x += dx * inv * remaining;
        npc.z += dz * inv * remaining;
        const segLen = Math.hypot(wp.position.x - npc.segmentFromX, wp.position.z - npc.segmentFromZ);
        const prog =
          segLen > 0.1
            ? Math.max(
                0,
                Math.min(
                  1,
                  Math.hypot(npc.x - npc.segmentFromX, npc.z - npc.segmentFromZ) / segLen
                )
              )
            : 1;
        npc.y = npc.segmentFromY + (wp.position.y - npc.segmentFromY) * prog;
        npc.yaw = Math.atan2(dx, dz);
        remaining = 0;
      }
    }

    npc.speed = npc.waypointIndex < npc.waypoints.length ? npc.spec.walkSpeed : 0;
    npc.inLibrary = isInsideLibraryBounds(npc.x, npc.y, npc.z);
    npc.stuckSeconds = 0;
  }

  private stepSteeringAndAntiStuck(
    npc: RuntimeNPC,
    stepDt: number,
    playerPos: Vec3,
    useSeparation: boolean
  ): void {
    if (npc.interactPauseTimer > 0 || npc.yieldTimer > 0) {
      npc.vx = 0;
      npc.vz = 0;
      npc.speed = 0;
      return;
    }

    if (npc.waypointIndex >= npc.waypoints.length) {
      // Arrived at target node
      npc.vx = 0;
      npc.vz = 0;
      npc.speed = 0;
      npc.stuckSeconds = 0;
      npc.tier1Fired = false;
      npc.tier2Fired = false;
      npc.inLibrary = isInsideLibraryBounds(npc.x, npc.y, npc.z);
      return;
    }

    const wp = npc.waypoints[npc.waypointIndex];
    const toX = wp.position.x - npc.x;
    const toZ = wp.position.z - npc.z;
    const distXZ = Math.hypot(toX, toZ);

    const wpNode = this.navGraph.getNode(wp.nodeId);
    const arriveRadius =
      wp.nodeId === 'LIB_LOBBY_DESK'
        ? 2.2
        : Math.max(0.65, Math.min(1.4, wpNode?.radius ?? 0.85));

    if (distXZ <= arriveRadius) {
      npc.segmentFromX = npc.x;
      npc.segmentFromY = wp.position.y;
      npc.segmentFromZ = npc.z;
      npc.y = wp.position.y;
      npc.waypointIndex += 1;
      npc.currentEdgeId = npc.waypoints[npc.waypointIndex]?.edgeId;
      if (npc.waypointIndex >= npc.waypoints.length) {
        npc.speed = 0;
        npc.stuckSeconds = 0;
        npc.tier1Fired = false;
        npc.tier2Fired = false;
        npc.inLibrary = isInsideLibraryBounds(npc.x, npc.y, npc.z);
      }
      return;
    }

    const evacMult = !this.libraryOpen ? 4.2 : this.libraryPreClose ? 3.0 : 1.0;
    const effectiveWalkSpeed = npc.inLibrary ? npc.spec.walkSpeed * evacMult : npc.spec.walkSpeed;
    const dirX = toX / distXZ;
    const dirZ = toZ / distXZ;
    let desiredVx = dirX * effectiveWalkSpeed;
    let desiredVz = dirZ * effectiveWalkSpeed;

    // Tier-1 sidestep impulse
    if (npc.sidestepTimer > 0) {
      desiredVx += npc.sidestepDirX * 1.4;
      desiredVz += npc.sidestepDirZ * 1.4;
    }

    // Spatial-hash NPC-NPC & NPC-Player separation
    if (useSeparation) {
      let sepX = 0;
      let sepZ = 0;
      const cx = Math.floor(npc.x / SPATIAL_CELL_SIZE);
      const cz = Math.floor(npc.z / SPATIAL_CELL_SIZE);

      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const cell = this.spatialGrid.get(this.cellKey(cx + ox, cz + oz));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const other = cell[k];
            if (other === npc) continue;
            if (Math.abs(other.y - npc.y) > 1.5) continue;

            const dx = npc.x - other.x;
            const dz = npc.z - other.z;
            const dSq = dx * dx + dz * dz;
            if (dSq >= SEPARATION_RADIUS * SEPARATION_RADIUS || dSq < 1e-6) continue;

            const d = Math.sqrt(dSq);
            const otherWeight = other.speed < 0.2 ? 2.5 : 1.0;
            const push = ((SEPARATION_RADIUS - d) / SEPARATION_RADIUS) * 2.2 * otherWeight;
            sepX += (dx / d) * push;
            sepZ += (dz / d) * push;

            // Head-on right-hand courtesy bias
            const vDot = npc.vx * other.vx + npc.vz * other.vz;
            if (vDot < -0.5) {
              sepX += -dirZ * 0.65;
              sepZ += dirX * 0.65;
            }
          }
        }
      }

      // Player separation (high effective mass 2.5x)
      if (Math.abs(playerPos.y - npc.y) <= 1.5) {
        const pdx = npc.x - playerPos.x;
        const pdz = npc.z - playerPos.z;
        const pdSq = pdx * pdx + pdz * pdz;
        if (pdSq < SEPARATION_RADIUS * SEPARATION_RADIUS && pdSq > 1e-6) {
          const pd = Math.sqrt(pdSq);
          const push = ((SEPARATION_RADIUS - pd) / SEPARATION_RADIUS) * 3.0;
          sepX += (pdx / pd) * push;
          sepZ += (pdz / pd) * push;
        }
      }

      desiredVx += sepX;
      desiredVz += sepZ;
    }

    // Clamp max steering speed
    const maxSpeed = effectiveWalkSpeed * 1.25;
    const rawSpeed = Math.hypot(desiredVx, desiredVz);
    if (rawSpeed > maxSpeed) {
      const s = maxSpeed / rawSpeed;
      desiredVx *= s;
      desiredVz *= s;
    }

    let nextX = npc.x + desiredVx * stepDt;
    let nextZ = npc.z + desiredVz * stepDt;

    // Y-interval-filtered analytical OBB wall sliding
    const allowLibDoorPass = this.libraryOpen || npc.inLibrary;
    const slid = this.resolveOBBSliding(nextX, npc.y, nextZ, desiredVx, desiredVz, allowLibDoorPass);
    nextX = slid.x;
    nextZ = slid.z;
    npc.vx = slid.vx;
    npc.vz = slid.vz;

    const actualDx = nextX - npc.x;
    const actualDz = nextZ - npc.z;
    npc.x = nextX;
    npc.z = nextZ;
    npc.speed = Math.hypot(actualDx, actualDz) / stepDt;

    if (npc.speed > 0.12) {
      const targetYaw = Math.atan2(actualDx, actualDz);
      let diff = targetYaw - npc.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      npc.yaw += diff * Math.min(1, stepDt * 10);
    }

    // Smooth 3D Y interpolation along segment
    const segLenXZ = Math.hypot(wp.position.x - npc.segmentFromX, wp.position.z - npc.segmentFromZ);
    if (segLenXZ > 0.15) {
      const proj =
        ((npc.x - npc.segmentFromX) * (wp.position.x - npc.segmentFromX) +
          (npc.z - npc.segmentFromZ) * (wp.position.z - npc.segmentFromZ)) /
        (segLenXZ * segLenXZ);
      const t = Math.max(0, Math.min(1, proj));
      const targetY = npc.segmentFromY + (wp.position.y - npc.segmentFromY) * t;
      npc.y += (targetY - npc.y) * Math.min(1, stepDt * 12);
    } else {
      npc.y += (wp.position.y - npc.y) * Math.min(1, stepDt * 12);
    }

    npc.inLibrary = isInsideLibraryBounds(npc.x, npc.y, npc.z);

    // 3-Tier Anti-Stuck Watchdog (samples every 0.5s over 2.0s window)
    this.updateStuckWatchdog(npc, stepDt, dirX, dirZ);
  }

  private updateStuckWatchdog(
    npc: RuntimeNPC,
    stepDt: number,
    dirX: number,
    dirZ: number
  ): void {
    npc.sampleTimer += stepDt;
    if (npc.sampleTimer >= 0.5) {
      npc.sampleTimer -= 0.5;
      npc.sampleRingIdx = (npc.sampleRingIdx + 1) % 4;
      npc.sampleRingX[npc.sampleRingIdx] = npc.x;
      npc.sampleRingZ[npc.sampleRingIdx] = npc.z;
    }

    const oldestIdx = (npc.sampleRingIdx + 1) % 4;
    const netDisp2s = Math.hypot(
      npc.x - npc.sampleRingX[oldestIdx],
      npc.z - npc.sampleRingZ[oldestIdx]
    );

    if (netDisp2s > 0.6) {
      npc.stuckSeconds = 0;
      npc.tier1Fired = false;
      npc.tier2Fired = false;
      return;
    }

    if (netDisp2s < 0.35) {
      npc.stuckSeconds += stepDt;
    }

    // Tier 1 (2.0s): Right-hand sidestep + higher numeric ID yield
    if (npc.stuckSeconds >= 2.0 && !npc.tier1Fired) {
      npc.tier1Fired = true;
      npc.sidestepDirX = -dirZ;
      npc.sidestepDirZ = dirX;
      npc.sidestepTimer = 1.2;
      if (npc.numericId % 2 === 1) {
        npc.yieldTimer = 0.8;
      }
    }

    // Tier 2 (4.5s): Penalize current edge 5x and recompute A*
    if (npc.stuckSeconds >= 4.5 && !npc.tier2Fired) {
      npc.tier2Fired = true;
      if (npc.currentEdgeId) {
        npc.penalizedEdges.set(npc.currentEdgeId, 15.0);
      }
      this.planPathForNPC(npc, npc.targetNodeId);
    }

    // Tier 3 (8.0s): Safe-node recovery (guarantees max stuck < 9.0s)
    if (npc.stuckSeconds >= 8.0) {
      const nextWp = npc.waypoints[npc.waypointIndex];
      const safeNode =
        (nextWp ? this.navGraph.getNode(nextWp.nodeId) : undefined) ??
        this.navGraph.findNearestNode({ x: npc.x, y: npc.y, z: npc.z }) ??
        this.navGraph.getNode(FALLBACK_POI_NODE_ID);

      if (safeNode) {
        npc.x = safeNode.position[0];
        npc.y = safeNode.position[1];
        npc.z = safeNode.position[2];
        npc.segmentFromX = npc.x;
        npc.segmentFromY = npc.y;
        npc.segmentFromZ = npc.z;
        npc.sampleRingX = [npc.x, npc.x, npc.x, npc.x];
        npc.sampleRingZ = [npc.z, npc.z, npc.z, npc.z];
      }

      npc.stallRecoveries += 1;
      npc.stuckSeconds = 0;
      npc.tier1Fired = false;
      npc.tier2Fired = false;
      this.planPathForNPC(npc, npc.targetNodeId);
    }
  }

  private resolveOBBSliding(
    x: number,
    footY: number,
    z: number,
    vx: number,
    vz: number,
    allowLibDoorPass = false
  ): { x: number; z: number; vx: number; vz: number } {
    let px = x;
    let pz = z;
    let cvx = vx;
    let cvz = vz;
    const margin = NPC_RADIUS + OBB_MARGIN;
    const footCheck = footY + 0.36;
    const headCheck = footY + 1.75;

    for (let i = 0; i < this.collidersSnapshot.length; i++) {
      const obb = this.collidersSnapshot[i];
      if (obb.enabled === false) continue;
      if (allowLibDoorPass && obb.id === 'lib_glass_door') continue;
      if ((obb.layer & COLLISION_SLIDE_MASK) === 0) continue;

      const obbBottom = obb.center.y - obb.halfExtents.y;
      const obbTop = obb.center.y + obb.halfExtents.y;
      if (!(footCheck < obbTop && headCheck > obbBottom)) continue;

      const dx = px - obb.center.x;
      const dz = pz - obb.center.z;
      const cosY = Math.cos(obb.yawRad);
      const sinY = Math.sin(obb.yawRad);

      // World -> local (-yawRad)
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;

      const limitX = obb.halfExtents.x + margin;
      const limitZ = obb.halfExtents.z + margin;

      if (Math.abs(lx) >= limitX || Math.abs(lz) >= limitZ) continue;

      const penX = limitX - Math.abs(lx);
      const penZ = limitZ - Math.abs(lz);

      let pushLocalX = 0;
      let pushLocalZ = 0;
      let nLocalX = 0;
      let nLocalZ = 0;

      if (penX < penZ) {
        nLocalX = lx >= 0 ? 1 : -1;
        pushLocalX = nLocalX * penX;
      } else {
        nLocalZ = lz >= 0 ? 1 : -1;
        pushLocalZ = nLocalZ * penZ;
      }

      // Local -> world (+yawRad)
      px += pushLocalX * cosY + pushLocalZ * sinY;
      pz += -pushLocalX * sinY + pushLocalZ * cosY;

      const nWorldX = nLocalX * cosY + nLocalZ * sinY;
      const nWorldZ = -nLocalX * sinY + nLocalZ * cosY;
      const vn = cvx * nWorldX + cvz * nWorldZ;
      if (vn < 0) {
        cvx -= vn * nWorldX;
        cvz -= vn * nWorldZ;
      }
    }

    return { x: px, z: pz, vx: cvx, vz: cvz };
  }

  private cellKey(cx: number, cz: number): number {
    return ((cx + 2048) << 12) | ((cz + 2048) & 0xfff);
  }

  private rebuildSpatialGrid(): void {
    for (const bucket of this.spatialGrid.values()) {
      bucket.length = 0;
      this.spatialCellPool.push(bucket);
    }
    this.spatialGrid.clear();

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const cx = Math.floor(npc.x / SPATIAL_CELL_SIZE);
      const cz = Math.floor(npc.z / SPATIAL_CELL_SIZE);
      const key = this.cellKey(cx, cz);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        bucket = this.spatialCellPool.pop() ?? [];
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(npc);
    }
  }

  getNPCStates(): NPCDebugSnapshot[] {
    return this.npcs.map((npc) => ({
      id: npc.spec.id,
      role: npc.spec.role,
      x: npc.x,
      y: npc.y,
      z: npc.z,
      speed: npc.speed,
      targetNodeId: npc.targetNodeId,
      stuckSeconds: npc.stuckSeconds,
      stallRecoveries: npc.stallRecoveries,
      inLibrary: npc.inLibrary,
      courtesyEmotes: npc.courtesyEmotes,
    }));
  }

  getNpcPositions(): Array<{ id: string; x: number; y: number; z: number }> {
    return this.npcs.map((npc) => ({
      id: npc.spec.id,
      x: npc.x,
      y: npc.y,
      z: npc.z,
    }));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (let i = 0; i < this.unsubscribers.length; i++) {
      this.unsubscribers[i]();
    }
    this.unsubscribers.length = 0;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      this.scene.remove(npc.mesh.root);
      npc.mesh.dispose();
    }
    this.npcs.length = 0;
    this.npcById.clear();
    this.spatialGrid.clear();
    this.spatialCellPool.length = 0;
  }
}
