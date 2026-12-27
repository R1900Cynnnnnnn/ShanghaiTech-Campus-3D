import type {
  AvatarRegistrationResult,
  BuildingSpec,
  CampusContentRegistry,
  CampusPlugin,
  DigitalAvatarDescriptor,
  FacilityStatus,
  InteractableSpec,
  LandmarkContent,
  NPCSpec,
  NavEdge,
  NavNode,
  NpcDialogueSet,
  OBBCollider,
  OpeningHoursRule,
  StrikeablePropSpec,
} from '../types/campus';
import { EventBus } from './EventBus';

const DEFAULT_FALLBACK_DORM_NODE = 'DORM_01_COURT';
const DEFAULT_FALLBACK_POI_NODE = 'LIB_PLAZA';
const DEFAULT_CLOSING_SOON_MINUTES = 15;
const MINUTES_PER_DAY = 1440;

function parseHHMM(hhmm: string): number {
  const parts = hhmm.split(':');
  if (parts.length !== 2) return 0;
  const hours = Number.parseInt(parts[0], 10);
  const mins = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(hours) || !Number.isFinite(mins)) return 0;
  return Math.max(0, Math.min(MINUTES_PER_DAY, hours * 60 + mins));
}

function upsertOrdered<T>(map: Map<string, T>, list: T[], id: string, item: T): void {
  const existing = map.get(id);
  if (existing !== undefined) {
    const idx = list.indexOf(existing);
    if (idx !== -1) {
      list[idx] = item;
    } else {
      list.push(item);
    }
  } else {
    list.push(item);
  }
  map.set(id, item);
}

export class CampusRegistry implements CampusContentRegistry {
  public readonly eventBus: EventBus;

  private readonly buildingsMap = new Map<string, BuildingSpec>();
  private readonly buildingsList: BuildingSpec[] = [];

  private readonly interactablesMap = new Map<string, InteractableSpec>();
  private readonly interactablesList: InteractableSpec[] = [];

  private readonly propsMap = new Map<string, StrikeablePropSpec>();
  private readonly propsList: StrikeablePropSpec[] = [];

  private readonly collidersMap = new Map<string, OBBCollider>();
  private readonly collidersList: OBBCollider[] = [];

  private readonly openingHoursMap = new Map<string, OpeningHoursRule>();
  private readonly openingHoursList: OpeningHoursRule[] = [];

  private readonly landmarksMap = new Map<string, LandmarkContent>();
  private readonly landmarksList: LandmarkContent[] = [];

  private readonly dialoguesMap = new Map<string, NpcDialogueSet>();

  private readonly npcsMap = new Map<string, NPCSpec>();
  private readonly npcsList: NPCSpec[] = [];

  private readonly navNodesMap = new Map<string, NavNode>();
  private readonly navNodesList: NavNode[] = [];

  private readonly navEdgesMap = new Map<string, NavEdge>();
  private readonly navEdgesList: NavEdge[] = [];

  private readonly avatarsMap = new Map<string, DigitalAvatarDescriptor>();
  private readonly avatarsList: DigitalAvatarDescriptor[] = [];

  private readonly pluginIdsSet = new Set<string>();
  private readonly pluginIdsList: string[] = [];

  constructor(eventBus: EventBus = new EventBus()) {
    this.eventBus = eventBus;
  }

  getEventBus(): EventBus {
    return this.eventBus;
  }

  registerBuilding(spec: BuildingSpec): void {
    upsertOrdered(this.buildingsMap, this.buildingsList, spec.id, spec);
    this.eventBus.emit('registry:building_added', spec);
  }

  registerInteractable(spec: InteractableSpec): void {
    upsertOrdered(this.interactablesMap, this.interactablesList, spec.id, spec);
  }

  registerStrikeableProp(spec: StrikeablePropSpec): void {
    upsertOrdered(this.propsMap, this.propsList, spec.id, spec);
    this.eventBus.emit('registry:prop_added', spec);
  }

  registerCollider(collider: OBBCollider): void {
    const normalized: OBBCollider = {
      ...collider,
      enabled: collider.enabled ?? true,
    };
    upsertOrdered(this.collidersMap, this.collidersList, normalized.id, normalized);
    this.eventBus.emit('registry:collider_added', normalized);
  }

  setColliderEnabled(id: string, enabled: boolean): void {
    const existing = this.collidersMap.get(id);
    if (!existing) return;
    if (existing.enabled === enabled) return;
    existing.enabled = enabled;
    this.eventBus.emit('registry:collider_toggled', { id, enabled });
  }

  registerOpeningHours(rule: OpeningHoursRule): void {
    upsertOrdered(this.openingHoursMap, this.openingHoursList, rule.id, rule);
  }

  registerLandmarkContent(content: LandmarkContent): void {
    upsertOrdered(this.landmarksMap, this.landmarksList, content.id, content);
  }

  registerNpcDialogue(dialogue: NpcDialogueSet): void {
    this.dialoguesMap.set(dialogue.id, dialogue);
  }

  registerNPC(spec: NPCSpec): void {
    upsertOrdered(this.npcsMap, this.npcsList, spec.id, spec);
  }

  registerNavNode(node: NavNode): void {
    upsertOrdered(this.navNodesMap, this.navNodesList, node.id, node);
  }

  registerNavEdge(edge: NavEdge): void {
    upsertOrdered(this.navEdgesMap, this.navEdgesList, edge.id, edge);
  }

  registerAvatar(descriptor: DigitalAvatarDescriptor): AvatarRegistrationResult {
    const errors: string[] = [];

    if (!descriptor || typeof descriptor !== 'object') {
      return { ok: false, errors: ['Avatar descriptor must be an object.'] };
    }

    if (descriptor.schemaVersion !== '1.0') {
      errors.push(`Unsupported schemaVersion "${String(descriptor.schemaVersion)}"; expected "1.0".`);
    }

    if (typeof descriptor.avatarId !== 'string' || descriptor.avatarId.trim().length === 0) {
      errors.push('avatarId must be a non-empty string.');
    }

    if (typeof descriptor.displayName !== 'string' || descriptor.displayName.trim().length === 0) {
      errors.push('displayName must be a non-empty string.');
    }

    if (!descriptor.appearance || typeof descriptor.appearance !== 'object') {
      errors.push('appearance is required.');
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    const rawScale = descriptor.appearance.heightScale;
    const clampedHeightScale = Number.isFinite(rawScale)
      ? Math.min(1.1, Math.max(0.9, rawScale))
      : 1.0;

    const nodesLoaded = this.navNodesMap.size > 0;

    let resolvedHomeDorm = descriptor.homeDormNodeId;
    if (
      typeof resolvedHomeDorm !== 'string' ||
      resolvedHomeDorm.trim().length === 0 ||
      (nodesLoaded && !this.navNodesMap.has(resolvedHomeDorm))
    ) {
      console.warn(
        `[CampusRegistry] Avatar "${descriptor.avatarId}" has unknown homeDormNodeId "${String(
          descriptor.homeDormNodeId
        )}"; falling back to "${DEFAULT_FALLBACK_DORM_NODE}".`
      );
      resolvedHomeDorm = DEFAULT_FALLBACK_DORM_NODE;
    }

    let resolvedPois: string[];
    if (!Array.isArray(descriptor.preferredPoiNodeIds) || descriptor.preferredPoiNodeIds.length === 0) {
      console.warn(
        `[CampusRegistry] Avatar "${descriptor.avatarId}" has empty preferredPoiNodeIds; falling back to ["${DEFAULT_FALLBACK_POI_NODE}"].`
      );
      resolvedPois = [DEFAULT_FALLBACK_POI_NODE];
    } else {
      resolvedPois = descriptor.preferredPoiNodeIds.map((poiId) => {
        if (
          typeof poiId !== 'string' ||
          poiId.trim().length === 0 ||
          (nodesLoaded && !this.navNodesMap.has(poiId))
        ) {
          console.warn(
            `[CampusRegistry] Avatar "${descriptor.avatarId}" has unknown preferredPoiNodeId "${String(
              poiId
            )}"; falling back to "${DEFAULT_FALLBACK_POI_NODE}".`
          );
          return DEFAULT_FALLBACK_POI_NODE;
        }
        return poiId;
      });
    }

    const normalized: DigitalAvatarDescriptor = {
      ...descriptor,
      avatarId: descriptor.avatarId.trim(),
      displayName: descriptor.displayName.trim(),
      bioLine: typeof descriptor.bioLine === 'string' ? descriptor.bioLine.slice(0, 48) : '',
      homeDormNodeId: resolvedHomeDorm,
      preferredPoiNodeIds: resolvedPois,
      appearance: {
        ...descriptor.appearance,
        heightScale: clampedHeightScale,
      },
    };

    upsertOrdered(this.avatarsMap, this.avatarsList, normalized.avatarId, normalized);
    this.eventBus.emit('avatar:registered', normalized);

    return { ok: true };
  }

  usePlugin(plugin: CampusPlugin): void {
    if (!plugin || typeof plugin.id !== 'string' || plugin.id.trim().length === 0) {
      console.warn('[CampusRegistry] Ignoring plugin without a valid id.');
      return;
    }

    if (this.pluginIdsSet.has(plugin.id)) {
      console.warn(`[CampusRegistry] Plugin "${plugin.id}" is already registered; skipping.`);
      return;
    }

    this.pluginIdsSet.add(plugin.id);
    this.pluginIdsList.push(plugin.id);
    try {
      plugin.register(this);
    } catch (err) {
      this.pluginIdsSet.delete(plugin.id);
      const idx = this.pluginIdsList.indexOf(plugin.id);
      if (idx !== -1) this.pluginIdsList.splice(idx, 1);
      throw err;
    }
  }

  getBuildings(): readonly BuildingSpec[] {
    return this.buildingsList;
  }

  getInteractables(): readonly InteractableSpec[] {
    return this.interactablesList;
  }

  getStrikeableProps(): readonly StrikeablePropSpec[] {
    return this.propsList;
  }

  getColliders(): readonly OBBCollider[] {
    return this.collidersList;
  }

  getNavNodes(): readonly NavNode[] {
    return this.navNodesList;
  }

  getNavEdges(): readonly NavEdge[] {
    return this.navEdgesList;
  }

  getNPCs(): readonly NPCSpec[] {
    return this.npcsList;
  }

  getAvatars(): readonly DigitalAvatarDescriptor[] {
    return this.avatarsList;
  }

  getLandmarkContents(): readonly LandmarkContent[] {
    return this.landmarksList;
  }

  getPlugins(): readonly string[] {
    return this.pluginIdsList;
  }

  getOpeningHoursRule(id: string): OpeningHoursRule | undefined {
    return this.openingHoursMap.get(id);
  }

  getOpeningHoursRules(): readonly OpeningHoursRule[] {
    return this.openingHoursList;
  }

  getNpcDialogue(id: string): NpcDialogueSet | undefined {
    return this.dialoguesMap.get(id);
  }

  getFacilityStatus(ruleId: string, minutes: number, dayOfWeek: number): FacilityStatus {
    const rule = this.openingHoursMap.get(ruleId);
    if (!rule) {
      return {
        id: ruleId,
        isOpen: false,
        statusCode: 'closed',
        label: '未配置开放时间',
      };
    }

    if (rule.mode === 'always') {
      return {
        id: ruleId,
        isOpen: true,
        statusCode: 'open',
        label: '24小时开放',
      };
    }

    const dow = ((Math.floor(dayOfWeek) % 7) + 7) % 7; // 0=Sun..6=Sat
    if (rule.mode === 'weekday_only' && (dow === 0 || dow === 6)) {
      return {
        id: ruleId,
        isOpen: false,
        statusCode: 'closed',
        label: rule.closedLabel ?? '周末不开放',
      };
    }

    const normalizedMin = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const closingSoonWindow = rule.closingSoonMinutes ?? DEFAULT_CLOSING_SOON_MINUTES;

    for (const range of rule.ranges) {
      const startMin = parseHHMM(range.start);
      const endMin = parseHHMM(range.end);

      let isInRange = false;
      let minutesRemaining = 0;

      if (startMin === endMin) {
        // Full 24h range if start === end
        isInRange = true;
        minutesRemaining = MINUTES_PER_DAY;
      } else if (startMin < endMin) {
        if (normalizedMin >= startMin && normalizedMin < endMin) {
          isInRange = true;
          minutesRemaining = endMin - normalizedMin;
        }
      } else {
        // Overnight wrap, e.g. 17:00 - 09:00
        if (normalizedMin >= startMin || normalizedMin < endMin) {
          isInRange = true;
          minutesRemaining =
            normalizedMin >= startMin
              ? MINUTES_PER_DAY - normalizedMin + endMin
              : endMin - normalizedMin;
        }
      }

      if (isInRange) {
        if (closingSoonWindow > 0 && minutesRemaining <= closingSoonWindow) {
          return {
            id: ruleId,
            isOpen: true,
            statusCode: 'closing_soon',
            label: `即将关闭 ${range.start}–${range.end}`,
          };
        }
        return {
          id: ruleId,
          isOpen: true,
          statusCode: 'open',
          label: `开放中 ${range.start}–${range.end}`,
        };
      }
    }

    const rangeSummary =
      rule.ranges.length > 0
        ? rule.ranges.map((r) => `${r.start}–${r.end}`).join(' / ')
        : '';

    return {
      id: ruleId,
      isOpen: false,
      statusCode: 'closed',
      label: rule.closedLabel ?? (rangeSummary ? `已关闭 (${rangeSummary})` : '已关闭'),
    };
  }
}
