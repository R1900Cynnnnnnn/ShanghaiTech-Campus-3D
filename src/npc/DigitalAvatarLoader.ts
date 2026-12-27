import type {
  AvatarSchedulePreset,
  AvatarSchool,
  DigitalAvatarDescriptor,
  NPCSpec,
  ScheduleBlock,
} from '../types/campus';
import type { NavGraph } from './NavGraph';

export const FALLBACK_DORM_NODE_ID = 'DORM_01_COURT';
export const FALLBACK_POI_NODE_ID = 'LIB_PLAZA';
export const MAX_ACTIVE_DIGITAL_AVATARS = 24;

const SCHOOL_DEFAULT_NODE: Record<AvatarSchool, string> = {
  SIST: 'SIST_QUAD',
  SPST: 'SPST_QUAD',
  SLST: 'SLST_QUAD',
  SCA: 'SCA_QUAD',
  SEM: 'SEM_QUAD',
  BME: 'BME_QUAD',
  IMS: 'LIB_2F_MEZZ',
  Staff: 'SERVICE_H1_DOOR',
};

function resolveNode(nodeId: string | undefined, fallback: string, graph?: NavGraph): string {
  if (!nodeId || typeof nodeId !== 'string' || nodeId.trim().length === 0) {
    return fallback;
  }
  const trimmed = nodeId.trim();
  if (graph && !graph.hasNode(trimmed)) {
    console.warn(`[DigitalAvatarLoader] Unknown NavNode "${trimmed}"; falling back to "${fallback}".`);
    return fallback;
  }
  return trimmed;
}

function pickPoi(pois: string[], index: number, fallback: string): string {
  if (pois.length === 0) return fallback;
  return pois[index % pois.length] ?? fallback;
}

function expandPresetSchedule(
  preset: AvatarSchedulePreset,
  homeDorm: string,
  pois: string[],
  schoolNode: string,
  customSchedule: ScheduleBlock[] | undefined,
  graph?: NavGraph
): ScheduleBlock[] {
  const safeSchool = resolveNode(schoolNode, FALLBACK_POI_NODE_ID, graph);
  const safeLib1 = resolveNode('LIB_2F_MEZZ', FALLBACK_POI_NODE_ID, graph);
  const safeLib2 = resolveNode('LIB_1F_LOUNGE', FALLBACK_POI_NODE_ID, graph);
  const safeTeach = resolveNode('TEACH_CENTER_PLAZA', FALLBACK_POI_NODE_ID, graph);
  const safeCanteen1 = resolveNode('CANTEEN_1_DOOR', FALLBACK_POI_NODE_ID, graph);
  const safeCanteen2 = resolveNode('CANTEEN_2_DOOR', FALLBACK_POI_NODE_ID, graph);
  const safeCanteen3 = resolveNode('CANTEEN_3_DOOR', FALLBACK_POI_NODE_ID, graph);
  const safeGym = resolveNode('GYM_PLAZA', FALLBACK_POI_NODE_ID, graph);
  const safeTrack = resolveNode('TRACK_PLAZA', FALLBACK_POI_NODE_ID, graph);
  const safeSakura = resolveNode('SAKURA_AVE_W', FALLBACK_POI_NODE_ID, graph);
  const safeWillow = resolveNode('WILLOW_BANK_MID', FALLBACK_POI_NODE_ID, graph);

  if (preset === 'CUSTOM_BLOCKS' && Array.isArray(customSchedule) && customSchedule.length > 0) {
    return customSchedule.map((block) => ({
      startMinutes: Number.isFinite(block.startMinutes) ? Math.max(0, Math.min(1440, block.startMinutes)) : 0,
      endMinutes: Number.isFinite(block.endMinutes) ? Math.max(0, Math.min(1440, block.endMinutes)) : 1440,
      targetNodeId: resolveNode(block.targetNodeId, FALLBACK_POI_NODE_ID, graph),
      activity: block.activity ?? 'walk',
    }));
  }

  switch (preset) {
    case 'ACADEMIC_OWL': {
      const poiA = pickPoi(pois, 0, safeTeach);
      return [
        { startMinutes: 0, endMinutes: 465, targetNodeId: homeDorm, activity: 'idle_desk' },
        { startMinutes: 465, endMinutes: 530, targetNodeId: safeCanteen1, activity: 'eat' },
        { startMinutes: 530, endMinutes: 715, targetNodeId: safeTeach, activity: 'study' },
        { startMinutes: 715, endMinutes: 785, targetNodeId: safeCanteen2, activity: 'eat' },
        { startMinutes: 785, endMinutes: 1060, targetNodeId: poiA, activity: 'study' },
        { startMinutes: 1060, endMinutes: 1130, targetNodeId: safeCanteen3, activity: 'eat' },
        { startMinutes: 1130, endMinutes: 1350, targetNodeId: safeLib1, activity: 'study' },
        { startMinutes: 1350, endMinutes: 1440, targetNodeId: homeDorm, activity: 'walk' },
      ];
    }
    case 'LAB_RESEARCHER': {
      const poiA = pickPoi(pois, 0, safeSchool);
      return [
        { startMinutes: 0, endMinutes: 480, targetNodeId: homeDorm, activity: 'idle_desk' },
        { startMinutes: 480, endMinutes: 715, targetNodeId: safeSchool, activity: 'study' },
        { startMinutes: 715, endMinutes: 785, targetNodeId: safeCanteen2, activity: 'eat' },
        { startMinutes: 785, endMinutes: 1065, targetNodeId: poiA, activity: 'study' },
        { startMinutes: 1065, endMinutes: 1135, targetNodeId: safeCanteen3, activity: 'eat' },
        { startMinutes: 1135, endMinutes: 1320, targetNodeId: safeSchool, activity: 'study' },
        { startMinutes: 1320, endMinutes: 1440, targetNodeId: homeDorm, activity: 'walk' },
      ];
    }
    case 'LIBRARY_REGULAR': {
      const poiA = pickPoi(pois, 0, safeLib1);
      return [
        { startMinutes: 0, endMinutes: 495, targetNodeId: homeDorm, activity: 'idle_desk' },
        { startMinutes: 495, endMinutes: 715, targetNodeId: safeLib1, activity: 'study' },
        { startMinutes: 715, endMinutes: 785, targetNodeId: safeCanteen3, activity: 'eat' },
        { startMinutes: 785, endMinutes: 1070, targetNodeId: safeLib2, activity: 'study' },
        { startMinutes: 1070, endMinutes: 1140, targetNodeId: safeCanteen2, activity: 'eat' },
        { startMinutes: 1140, endMinutes: 1355, targetNodeId: poiA, activity: 'study' },
        { startMinutes: 1355, endMinutes: 1440, targetNodeId: homeDorm, activity: 'walk' },
      ];
    }
    case 'SPORTS_ENTHUSIAST': {
      const poiA = pickPoi(pois, 0, safeGym);
      return [
        { startMinutes: 0, endMinutes: 420, targetNodeId: homeDorm, activity: 'idle_desk' },
        { startMinutes: 420, endMinutes: 490, targetNodeId: safeTrack, activity: 'stroll' },
        { startMinutes: 490, endMinutes: 715, targetNodeId: safeTeach, activity: 'study' },
        { startMinutes: 715, endMinutes: 785, targetNodeId: safeCanteen2, activity: 'eat' },
        { startMinutes: 785, endMinutes: 990, targetNodeId: safeSchool, activity: 'study' },
        { startMinutes: 990, endMinutes: 1140, targetNodeId: safeGym, activity: 'stroll' },
        { startMinutes: 1140, endMinutes: 1300, targetNodeId: poiA, activity: 'stroll' },
        { startMinutes: 1300, endMinutes: 1440, targetNodeId: homeDorm, activity: 'walk' },
      ];
    }
    case 'RIVERSIDE_WANDERER':
    default: {
      const poiA = pickPoi(pois, 0, safeWillow);
      const poiB = pickPoi(pois, 1, safeSakura);
      return [
        { startMinutes: 0, endMinutes: 480, targetNodeId: homeDorm, activity: 'idle_desk' },
        { startMinutes: 480, endMinutes: 660, targetNodeId: poiA, activity: 'stroll' },
        { startMinutes: 660, endMinutes: 720, targetNodeId: safeTeach, activity: 'study' },
        { startMinutes: 720, endMinutes: 790, targetNodeId: safeCanteen2, activity: 'eat' },
        { startMinutes: 790, endMinutes: 1020, targetNodeId: poiB, activity: 'stroll' },
        { startMinutes: 1020, endMinutes: 1170, targetNodeId: safeSakura, activity: 'stroll' },
        { startMinutes: 1170, endMinutes: 1320, targetNodeId: safeWillow, activity: 'stroll' },
        { startMinutes: 1320, endMinutes: 1440, targetNodeId: homeDorm, activity: 'walk' },
      ];
    }
  }
}

function normalizeAvatarNpcId(avatarId: string): string {
  const trimmed = avatarId.trim();
  return trimmed.startsWith('avatar_') ? trimmed : `avatar_${trimmed}`;
}

export class DigitalAvatarLoader {
  private readonly graph?: NavGraph;
  private readonly maxActive: number;
  private readonly activeAvatarOrder: string[] = [];

  constructor(graph?: NavGraph, maxActive = MAX_ACTIVE_DIGITAL_AVATARS) {
    this.graph = graph;
    this.maxActive = Math.max(1, maxActive);
  }

  validate(descriptor: DigitalAvatarDescriptor): { ok: boolean; errors: string[] } {
    const errors: string[] = [];
    if (!descriptor || typeof descriptor !== 'object') {
      return { ok: false, errors: ['Descriptor must be an object.'] };
    }
    if (descriptor.schemaVersion !== '1.0') {
      errors.push(`Unsupported schemaVersion "${String(descriptor.schemaVersion)}".`);
    }
    if (typeof descriptor.avatarId !== 'string' || descriptor.avatarId.trim().length === 0) {
      errors.push('avatarId must be a non-empty string.');
    }
    if (typeof descriptor.displayName !== 'string' || descriptor.displayName.trim().length === 0) {
      errors.push('displayName must be a non-empty string.');
    }
    if (!descriptor.appearance || typeof descriptor.appearance !== 'object') {
      errors.push('appearance must be provided.');
    }
    return { ok: errors.length === 0, errors };
  }

  /**
   * Converts a validated DigitalAvatarDescriptor into a non-violent NPCSpec
   * (`role: 'DIGITAL_AVATAR'`, zero hp/hurtbox fields).
   */
  toNPCSpec(descriptor: DigitalAvatarDescriptor, graphOverride?: NavGraph): NPCSpec {
    const check = this.validate(descriptor);
    if (!check.ok) {
      throw new Error(`Invalid DigitalAvatarDescriptor: ${check.errors.join('; ')}`);
    }

    const graph = graphOverride ?? this.graph;
    const homeDorm = resolveNode(descriptor.homeDormNodeId, FALLBACK_DORM_NODE_ID, graph);
    const rawPois = Array.isArray(descriptor.preferredPoiNodeIds) ? descriptor.preferredPoiNodeIds : [];
    const resolvedPois =
      rawPois.length > 0
        ? rawPois.map((id) => resolveNode(id, FALLBACK_POI_NODE_ID, graph))
        : [FALLBACK_POI_NODE_ID];

    const schoolDefault = SCHOOL_DEFAULT_NODE[descriptor.school] ?? FALLBACK_POI_NODE_ID;
    const schedule = expandPresetSchedule(
      descriptor.schedulePreset,
      homeDorm,
      resolvedPois,
      schoolDefault,
      descriptor.customSchedule,
      graph
    );

    const rawScale = descriptor.appearance.heightScale;
    const heightScale = Number.isFinite(rawScale) ? Math.min(1.1, Math.max(0.9, rawScale)) : 1.0;
    const validHair =
      descriptor.appearance.hairStyle === 'short' ||
      descriptor.appearance.hairStyle === 'bob' ||
      descriptor.appearance.hairStyle === 'ponytail' ||
      descriptor.appearance.hairStyle === 'long'
        ? descriptor.appearance.hairStyle
        : 'short';
    const validOutfit =
      descriptor.appearance.outfitStyle === 'hoodie' ||
      descriptor.appearance.outfitStyle === 'lab_coat' ||
      descriptor.appearance.outfitStyle === 'blazer' ||
      descriptor.appearance.outfitStyle === 'sport' ||
      descriptor.appearance.outfitStyle === 'uniform' ||
      descriptor.appearance.outfitStyle === 'casual'
        ? descriptor.appearance.outfitStyle
        : 'hoodie';

    const npcId = normalizeAvatarNpcId(descriptor.avatarId);

    return {
      id: npcId,
      role: 'DIGITAL_AVATAR',
      subRole: descriptor.school,
      displayName: descriptor.displayName.trim(),
      homeNodeId: homeDorm,
      walkSpeed: descriptor.schedulePreset === 'SPORTS_ENTHUSIAST' ? 2.05 : 1.55,
      appearance: {
        ...descriptor.appearance,
        heightScale,
        hairStyle: validHair,
        outfitStyle: validOutfit,
        hairColor: descriptor.appearance.hairColor || '#262328',
        primaryColor: descriptor.appearance.primaryColor || '#3B6998',
        accentColor: descriptor.appearance.accentColor || '#F5F2EB',
        accessory: descriptor.appearance.accessory ?? 'none',
      },
      schedule,
      dialogueId: npcId,
    };
  }

  /**
   * Tracks active avatar IDs with LRU eviction when exceeding `maxActive`.
   * Returns any evicted NPC IDs so the caller can despawn them cleanly.
   */
  trackSpawn(avatarId: string): string[] {
    const npcId = normalizeAvatarNpcId(avatarId);
    const existingIdx = this.activeAvatarOrder.indexOf(npcId);
    if (existingIdx !== -1) {
      this.activeAvatarOrder.splice(existingIdx, 1);
    }
    this.activeAvatarOrder.push(npcId);

    const evicted: string[] = [];
    while (this.activeAvatarOrder.length > this.maxActive) {
      const oldest = this.activeAvatarOrder.shift();
      if (oldest) evicted.push(oldest);
    }
    return evicted;
  }
}
