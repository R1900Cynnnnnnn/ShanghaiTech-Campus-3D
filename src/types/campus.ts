// Canonical Shared Contracts for ShanghaiTech University Zhangjiang Campus 3D Digital Twin

// ============================================================================
// 4.1 Core Spatial, Geometry & World Types
// ============================================================================

export type CampusZoneId =
  | 'teaching_west'
  | 'teaching_east'
  | 'north_research'
  | 'library_central'
  | 'library_interior'
  | 'canteens_service_river'
  | 'zhongke_gate_garage'
  | 'sports_dorm';

export enum CollisionLayer {
  NONE = 0,
  GROUND = 1 << 0,
  BUILDING = 1 << 1,
  INTERIOR_WALL = 1 << 2,
  GATE_BARRIER = 1 << 3,
  STRIKEABLE_PROP = 1 << 4,
  NPC = 1 << 5,    // NEVER included in StrikeSystem hit mask
  PLAYER = 1 << 6, // NEVER included in StrikeSystem hit mask
  WATER_BANK = 1 << 7,
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface OBBCollider {
  id: string;
  zone: CampusZoneId;
  /** ALWAYS 3D geometric box center: center.y = baseY + halfExtents.y */
  center: Vec3;
  /** [halfW, halfH, halfD] in OBB-local frame */
  halfExtents: Vec3;
  /** Counter-clockwise rotation around +Y in radians */
  yawRad: number;
  layer: CollisionLayer;
  isRamp?: boolean;
  /** Axis in OBB-local space (rotated by yawRad) */
  rampSlopeAxis?: 'x' | 'z';
  /** +1: rampMinY at -halfExtent -> rampMaxY at +halfExtent; -1: reversed */
  rampSlopeDir?: 1 | -1;
  rampMinY?: number;
  rampMaxY?: number;
  /** Dynamic toggle for gate barriers / doors (default true) */
  enabled?: boolean;
}

export interface PhysicsRaycastHit {
  hit: boolean;
  distance: number;
  colliderId?: string;
}

export interface IPhysicsCollider {
  registerCollider(collider: OBBCollider): void;
  setColliderEnabled(id: string, enabled: boolean): void;
  resolveCapsule(pos: Vec3, radius: number, height: number, stepUpHeight: number): Vec3;
  sampleGroundY(
    x: number,
    z: number,
    currentY: number,
    stepUpHeight?: number,
    footSupportRadius?: number
  ): number;
  sampleCeilingY?(x: number, z: number, footY: number, capsuleHeight: number): number;
  raycast(origin: Vec3, dir: Vec3, maxDist: number, layerMask: number): PhysicsRaycastHit;
}

export type BuildingCategory =
  | 'academic'
  | 'library'
  | 'canteen'
  | 'service'
  | 'dorm'
  | 'sports'
  | 'admin'
  | 'landmark';

export type BuildingStylePreset =
  | 'brick_academic'
  | 'glass_lab'
  | 'library_grc'
  | 'tower_steel'
  | 'canteen_warm'
  | 'dorm_high'
  | 'dorm_mid'
  | 'gym_fish'
  | 'gallery_canopy';

export interface BuildingSpec {
  id: string;
  nameZh: string;
  nameEn: string;
  /** Preserves campus_locations.py search keys */
  aliases: string[];
  category: BuildingCategory;
  zone: CampusZoneId;
  /** Canonical [x, z] in meters */
  center: Vec2;
  /** [width, depth, height] in meters */
  size: [number, number, number];
  rotationYDeg: number;
  /** Optional CCW/CW world XZ footprint polygon */
  polygon?: Array<[number, number]>;
  stylePreset: BuildingStylePreset;
  entrance?: Vec2;
  hasEnterableInterior?: boolean;
  floors?: number;
  openHoursRuleId?: string;
  roofSlopeDeg?: number;
  cantileverDepth?: number;
  louverDensity?: number;
}

export interface PortalSpec {
  id: string;
  buildingId: string;
  /** Computed from building transform + localDoorOffset (LIBRARY -> [201.37, 0, 132.49]) */
  worldCenter: Vec3;
  triggerRadius: number;
  doorYawRad: number;
  openHoursRuleId: string;
  /** LIBRARY NW portal: { x: -46.5, y: 0, z: -34.0 } */
  localDoorOffset: Vec3;
}

export interface WaterSpec {
  id: string;
  kind: 'canal' | 'lake' | 'pond';
  /** -1.2m */
  elevationY: number;
  width?: number;
  polyline?: Array<[number, number]>;
  polygon?: Array<[number, number]>;
}

export interface RoadSpec {
  id: string;
  kind: 'arterial' | 'campus_loop' | 'pedestrian' | 'bridge';
  width: number;
  /** 0.01m roads, +0.5m bridge arch, -2.5m gym tunnel */
  elevationY: number;
  points: Array<[number, number]>;
  hasCrosswalk?: boolean;
  reflective?: boolean;
}

export interface GateBarrierSpec {
  id: string;
  nameZh: string;
  center: Vec2;
  rotationYDeg: number;
  /** 3.8m - 5.0m */
  armLength: number;
  /** 8.0m auto / 4.5m manual [E] */
  triggerRadius: number;
  hasTurnstile: boolean;
}

export interface GarageRampSpec {
  id: string;
  nameZh: string;
  /** y = 0.0 */
  startTop: Vec2;
  /** y = -4.5 (or -2.5 for TUNNEL_GYM) */
  endBottom: Vec2;
  bottomY: number;
  width: number;
  rotationYDeg: number;
  isTunnel?: boolean;
}

export interface FoliagePlacement {
  x: number;
  z: number;
  scale: number;
  yawRad: number;
}

export interface FoliageZoneSpec {
  id: string;
  species: 'willow' | 'sakura' | 'camphor';
  placements: FoliagePlacement[];
}

// ============================================================================
// 4.2 Gameplay, Clock, Audio, Interactables & Props
// ============================================================================

export type QualityTier = 'performance' | 'balanced' | 'high';

export type DayPhase = 'dawn' | 'morning' | 'noon' | 'sunset' | 'dusk' | 'night';

export interface TimeOfDayState {
  /** [0, 1440) */
  minutes: number;
  /** "HH:MM" */
  formatted: string;
  /** Starts at 1 */
  day: number;
  /** 0=Sun..6=Sat (starts 1 = Monday) */
  dayOfWeek: number;
  /** Default 60 (1 real sec = 1 game min) */
  timeScale: number;
  paused: boolean;
  phase: DayPhase;
}

export type BroadcastId = 'noon_chime' | 'evening_chime';

export interface AudioBroadcastState {
  unlocked: boolean;
  muted: boolean;
  isPlaying: boolean;
  activeBroadcastId: BroadcastId | null;
  triggerCount: number;
  history: Array<{ id: BroadcastId; day: number; gameMinutes: number }>;
}

export type InteractIconType =
  | 'door'
  | 'gate'
  | 'desk'
  | 'meal'
  | 'plaque'
  | 'npc'
  | 'seat'
  | 'notice'
  | 'tree';

export interface InteractContext {
  worldTimeMinutes: number;
  dayOfWeek: number;
  playerPos: Vec3;
}

export interface InteractableSpec {
  id: string;
  zone: CampusZoneId;
  position: Vec3;
  /** Default 2.8m */
  radius: number;
  iconType: InteractIconType;
  /** <= 8 chars, e.g. "进入图书馆", "刷卡抬杆" */
  promptLabel: string;
  /** Links to OpeningHoursRule for live open/closed status dot */
  facilityId?: string;
  npcId?: string;
  onInteract: (ctx: InteractContext) => void;
}

export type StrikePropArchetype =
  | 'crate'
  | 'branch_pile'
  | 'training_dummy'
  | 'lantern_bell'
  | 'bollard'
  | 'notice_pillar';

export interface StrikeablePropSpec {
  id: string;
  zone: CampusZoneId;
  position: Vec3;
  yawRad: number;
  archetype: StrikePropArchetype;
  radius: number;
  height: number;
  /** undefined = elastic non-breaking */
  respawnSeconds?: number;
}

// ============================================================================
// 4.3 NPC, NavGraph & Digital Avatar Contracts
// ============================================================================

export type NPCRole = 'STAFF' | 'PROFESSOR' | 'STUDENT' | 'DIGITAL_AVATAR';

export type NavNodeType =
  | 'GATE'
  | 'ROAD_INTERSECTION'
  | 'PLAZA'
  | 'BRIDGE'
  | 'RIVERSIDE_PATH'
  | 'BUILDING_ENTRANCE'
  | 'INTERIOR_PORTAL'
  | 'INTERIOR_POI'
  | 'CANTEEN_ZONE'
  | 'DORM_COURTYARD'
  | 'PATROL_CHECKPOINT';

export type NavSurface = 'ROAD' | 'PEDESTRIAN' | 'BRIDGE' | 'RIVERSIDE' | 'INTERIOR';

export interface NavNode {
  id: string;
  type: NavNodeType;
  position: [number, number, number];
  radius: number;
  buildingId?: string;
  gateId?: string;
  tags?: string[];
}

export interface NavEdge {
  id: string;
  from: string;
  to: string;
  width: number;
  surface: NavSurface;
  speedMultiplier: number;
  bidirectional: boolean;
  allowedRoles?: NPCRole[];
  /** true ONLY on directed entry edge LIB_DOOR_EXT -> LIB_VESTIBULE; exit edge always open */
  requiresLibraryOpen?: boolean;
}

export type ScheduleActivity =
  | 'walk'
  | 'idle_desk'
  | 'patrol'
  | 'eat'
  | 'study'
  | 'teach'
  | 'stroll';

export interface ScheduleBlock {
  startMinutes: number;
  endMinutes: number;
  targetNodeId: string;
  activity: ScheduleActivity;
}

export interface DigitalAvatarAppearance {
  /** 0.92 - 1.08 (clamped to [0.9, 1.1] on avatar registration) */
  heightScale: number;
  hairStyle: 'short' | 'bob' | 'ponytail' | 'long';
  hairColor: string;
  outfitStyle: 'hoodie' | 'lab_coat' | 'blazer' | 'sport' | 'uniform' | 'casual';
  primaryColor: string;
  accentColor: string;
  accessory?: 'glasses' | 'headphones' | 'backpack' | 'badge' | 'none';
}

export interface NPCSpec {
  id: string;
  role: NPCRole;
  /** e.g. 'GUARD' | 'LIBRARIAN' | 'SERVICE' | 'CANTEEN' | 'PATROLLER' | 'SIST' ... */
  subRole: string;
  displayName: string;
  homeNodeId: string;
  /** 1.30 - 2.40 m/s */
  walkSpeed: number;
  appearance: DigitalAvatarAppearance;
  schedule: ScheduleBlock[];
  dialogueId: string;
  // INVARIANT: Strictly NO hp / health / maxHealth / hurtbox fields allowed!
}

export type AvatarSchool = 'SIST' | 'SPST' | 'SLST' | 'SCA' | 'SEM' | 'BME' | 'IMS' | 'Staff';

export type AvatarSchedulePreset =
  | 'ACADEMIC_OWL'
  | 'LAB_RESEARCHER'
  | 'LIBRARY_REGULAR'
  | 'SPORTS_ENTHUSIAST'
  | 'RIVERSIDE_WANDERER'
  | 'CUSTOM_BLOCKS';

export interface DigitalAvatarDescriptor {
  schemaVersion: '1.0';
  avatarId: string;
  displayName: string;
  school: AvatarSchool;
  /** <= 48 chars */
  bioLine: string;
  modelType: 'procedural_anime' | 'custom_glb';
  customGlbUrl?: string;
  homeDormNodeId: string;
  preferredPoiNodeIds: string[];
  schedulePreset: AvatarSchedulePreset;
  customSchedule?: ScheduleBlock[];
  appearance: DigitalAvatarAppearance;
}

// ============================================================================
// 4.4 Content, Plugin & Debug API Contracts
// ============================================================================

export interface OpeningHoursRule {
  id: string;
  mode: 'always' | 'daily_ranges' | 'weekday_only';
  /** "HH:MM" ranges */
  ranges: Array<{ start: string; end: string }>;
  closingSoonMinutes?: number;
  closedLabel?: string;
}

export interface FacilityStatus {
  id: string;
  isOpen: boolean;
  statusCode: 'open' | 'closing_soon' | 'closed';
  /** e.g. "开放中 07:30–23:00" */
  label: string;
}

export interface LandmarkContent {
  id: string;
  code: string;
  category: 'academic' | 'life' | 'landmark';
  iconId: 'building' | 'book' | 'food' | 'gate' | 'tree';
  nameZh: string;
  nickname?: string;
  /** <= 18 chars */
  tagLine: string;
  inspectLines: [string] | [string, string];
  hoursRuleId: string;
  teleportPos: [number, number, number];
  teleportYaw: number;
  hasInterior?: boolean;
}

export interface DialogueTopic {
  key: string;
  label: string;
  line: string;
}

export interface NpcDialogueSet {
  id: string;
  archetype: 'admin' | 'professor' | 'student';
  name: string;
  roleTag: string;
  defaultLines: string[];
  timeOverrides?: Array<{ from: string; to: string; line: string }>;
  topics?: DialogueTopic[];
  strikeSafetyLine: string;
}

export interface AvatarRegistrationResult {
  ok: boolean;
  errors?: string[];
}

export interface CampusPlugin {
  id: string;
  version: string;
  register(registry: CampusContentRegistry): void;
}

export interface CampusContentRegistry {
  registerBuilding(spec: BuildingSpec): void;
  registerInteractable(spec: InteractableSpec): void;
  registerStrikeableProp(spec: StrikeablePropSpec): void;
  registerCollider(collider: OBBCollider): void;
  setColliderEnabled(id: string, enabled: boolean): void;
  registerOpeningHours(rule: OpeningHoursRule): void;
  registerLandmarkContent(content: LandmarkContent): void;
  registerNpcDialogue(dialogue: NpcDialogueSet): void;
  registerNPC(spec: NPCSpec): void;
  registerNavNode(node: NavNode): void;
  registerNavEdge(edge: NavEdge): void;
  registerAvatar(descriptor: DigitalAvatarDescriptor): AvatarRegistrationResult;
  usePlugin(plugin: CampusPlugin): void;
  getBuildings(): readonly BuildingSpec[];
  getInteractables(): readonly InteractableSpec[];
  getStrikeableProps(): readonly StrikeablePropSpec[];
  getColliders(): readonly OBBCollider[];
  getNavNodes(): readonly NavNode[];
  getNavEdges(): readonly NavEdge[];
  getNPCs(): readonly NPCSpec[];
  getAvatars(): readonly DigitalAvatarDescriptor[];
  getLandmarkContents(): readonly LandmarkContent[];
  getPlugins(): readonly string[];
  getOpeningHoursRule(id: string): OpeningHoursRule | undefined;
  getNpcDialogue(id: string): NpcDialogueSet | undefined;
  getFacilityStatus(ruleId: string, minutes: number, dayOfWeek: number): FacilityStatus;
}

export type GateBarrierState = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING';

export interface PlayerStateSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  grounded: boolean;
  stamina: number;
  activeZone: CampusZoneId;
  inLibraryInterior: boolean;
}

export interface CameraStateSnapshot {
  yaw: number;
  pitch: number;
  distance: number;
  clipped: boolean;
}

export interface StrikeResultSnapshot {
  timestamp: number;
  hitPropId: string | null;
  nearbyNpcIds: string[];
  npcDamageApplied: 0;
}

export interface NPCDebugSnapshot {
  id: string;
  role: NPCRole;
  x: number;
  y: number;
  z: number;
  speed: number;
  targetNodeId: string;
  stuckSeconds: number;
  stallRecoveries: number;
  inLibrary: boolean;
  courtesyEmotes: number;
}

export interface GateDebugSnapshot {
  id: string;
  state: GateBarrierState;
  angleDeg: number;
}

export interface PerformanceMetricsSnapshot {
  fps: number;
  avgFrameMs: number;
  drawCalls: number;
  triangles: number;
  tier: QualityTier;
  dpr: number;
}

export interface RegistryStatsSnapshot {
  buildings: number;
  interactables: number;
  strikeableProps: number;
  npcs: number;
  avatars: number;
  landmarks: number;
  plugins: string[];
}

export interface UIAuditSnapshot {
  hasRoundedLightBluePanel: boolean;
  hasLongParagraphModal: boolean;
  visibleOverlayCount: number;
  inspectedCardLines: number;
}

export interface GpuInfoSnapshot {
  vendor: string;
  renderer: string;
  isDiscreteGpu: boolean;
  isSoftwareRenderer: boolean;
  maxTextureSize: number;
}

export interface WorldSceneSummarySnapshot {
  willowCount: number;
  sakuraCount: number;
  camphorCount: number;
  grassCount?: number;
  garageRampCount: number;
  bridgeCount: number;
  libraryInteriorVisible: boolean;
}

export interface CampusDebugAPI {
  getPlayerState(): PlayerStateSnapshot;
  teleportPlayer(x: number, y: number, z: number, yawRad?: number): void;
  getCameraState(): CameraStateSnapshot;
  setCameraOrbit(yaw: number, pitch: number, distance?: number): void;
  getTimeState(): TimeOfDayState;
  setTimeOfDay(minutesOrHHMM: number | string): void;
  setTimeScale(scale: number): void;
  setDayOfWeek(dayOfWeek: number): void;
  getFacilityStates(): Record<string, FacilityStatus>;
  getAudioState(): AudioBroadcastState;
  triggerStrike(): void;
  triggerInteract(): void;
  getLastStrikeResult(): StrikeResultSnapshot;
  getNPCStates(): NPCDebugSnapshot[];
  getGateStates(): GateDebugSnapshot[];
  getPerformanceMetrics(): PerformanceMetricsSnapshot;
  getGpuInfo(): GpuInfoSnapshot;
  setQualityTier(tier: QualityTier): void;
  registerAvatar(descriptor: DigitalAvatarDescriptor): AvatarRegistrationResult;
  getRegistryStats(): RegistryStatsSnapshot;
  auditUI(): UIAuditSnapshot;
  getWorldSceneSummary(): WorldSceneSummarySnapshot;
}

// ============================================================================
// 4.5 Event Bus Contract
// ============================================================================

export interface InspectOpenPayload {
  title: string;
  iconId: string;
  status?: FacilityStatus;
  lines: string[];
  topics?: DialogueTopic[];
  hint?: string;
}

export interface CampusEventMap {
  'time:tick': TimeOfDayState;
  'broadcast:trigger': { id: BroadcastId; day: number; minutes: number };
  'facility:library_state': { isOpen: boolean; preClose: boolean };
  'gate:state_change': { gateId: string; state: GateBarrierState };
  'interact:prompt': InteractableSpec | null;
  'inspect:open': InspectOpenPayload;
  'inspect:close': void;
  'strike:executed': { hitPropId: string | null; nearbyNpcIds: string[]; position: Vec3 };
  'npc:courtesy_emote': { npcId: string; position: Vec3 };
  'avatar:registered': DigitalAvatarDescriptor;
  'registry:building_added': BuildingSpec;
  'registry:prop_added': StrikeablePropSpec;
  'registry:collider_added': OBBCollider;
  'registry:collider_toggled': { id: string; enabled: boolean };
  'perf:tier_change': QualityTier;
  'player:sit': { x: number; y: number; z: number; yawRad: number; label?: string };
  'player:toggle_bike': { spawnAt?: Vec3 } | void;
}
