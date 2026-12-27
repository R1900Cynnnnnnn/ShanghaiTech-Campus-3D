import * as THREE from 'three';
import './ui/styles.css';
import { CampusRegistry } from './core/CampusRegistry';
import { EventBus } from './core/EventBus';
import {
  DEFAULT_DIGITAL_AVATARS,
  LANDMARK_CONTENTS,
  NPC_DIALOGUE_SETS,
  OPENING_HOURS_RULES,
} from './data/campusContent';
import {
  CAMPUS_BUILDINGS,
  CAMPUS_ROADS,
  CAMPUS_STRIKEABLE_PROPS,
  CAMPUS_WATERS,
  DEFAULT_SPAWN_POSITION,
  DEFAULT_SPAWN_YAW_RAD,
  LIB_PLAZA_POS,
} from './data/campusMapData';
import {
  CAMPUS_NAV_EDGES,
  CAMPUS_NAV_NODES,
  CAMPUS_NPCS,
} from './data/npcSchedules';
import { CampusEngine, FoliageSystem } from './engine';
import {
  CampusAudioSystem,
  CampusClock,
  PhysicsCollider,
  PlayerController,
  StrikeSystem,
  ThirdPersonCamera,
} from './gameplay';
import { NPCManager } from './npc';
import { exampleExpansionPlugin } from './plugins/exampleExpansionPlugin';
import type {
  CampusDebugAPI,
  FacilityStatus,
  LandmarkContent,
  QualityTier,
  UIAuditSnapshot,
  Vec3,
} from './types/campus';
import { AvatarDrawer } from './ui/AvatarDrawer';
import { HudOverlay } from './ui/HudOverlay';
import { InspectBar } from './ui/InspectBar';
import { MapDrawer } from './ui/MapDrawer';
import { MiniMap } from './ui/MiniMap';
import { CampusWorldBuilder } from './world';

declare global {
  interface Window {
    __CAMPUS_DEBUG__: CampusDebugAPI;
  }
}

const TIME_CYCLE_PRESETS = [
  { hhmm: '09:00', label: '清晨' },
  { hhmm: '11:59', label: '正午' },
  { hhmm: '17:59', label: '日落' },
  { hhmm: '19:30', label: '暮色' },
  { hhmm: '22:00', label: '深夜' },
] as const;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function resolveInitialSpawn(): { pos: Vec3; yaw: number } {
  if (typeof window === 'undefined') {
    return { pos: { ...DEFAULT_SPAWN_POSITION }, yaw: DEFAULT_SPAWN_YAW_RAD };
  }
  const params = new URLSearchParams(window.location.search);
  const spawnParam = params.get('spawn');
  if (spawnParam === 'gate_east') {
    return { pos: { x: 458.0, y: 0.0, z: -229.4 }, yaw: -Math.PI * 0.5 };
  }
  if (spawnParam === 'library') {
    return { pos: { ...LIB_PLAZA_POS }, yaw: -0.7 };
  }
  return { pos: { ...DEFAULT_SPAWN_POSITION }, yaw: DEFAULT_SPAWN_YAW_RAD };
}

function isLightBlueColor(cssColor: string): boolean {
  const match = cssColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
  if (!match) return false;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = match[4] !== undefined ? Number(match[4]) : 1;
  if (a <= 0.05) return false;
  return b > 170 && g > 130 && r < 130;
}

function bootstrap(): void {
  const appContainer = document.getElementById('app') ?? document.body;

  // ── 1. Create EventBus & CampusRegistry ────────────────────────────────────
  const eventBus = new EventBus();
  const registry = new CampusRegistry(eventBus);

  // ── 2. Seed CampusRegistry BEFORE building 3D world ────────────────────────
  for (const building of CAMPUS_BUILDINGS) {
    registry.registerBuilding(building);
  }
  for (const prop of CAMPUS_STRIKEABLE_PROPS) {
    registry.registerStrikeableProp(prop);
  }
  for (const rule of OPENING_HOURS_RULES) {
    registry.registerOpeningHours(rule);
  }
  for (const landmark of LANDMARK_CONTENTS) {
    registry.registerLandmarkContent(landmark);
  }
  for (const dialogue of NPC_DIALOGUE_SETS) {
    registry.registerNpcDialogue(dialogue);
  }
  for (const node of CAMPUS_NAV_NODES) {
    registry.registerNavNode(node);
  }
  for (const edge of CAMPUS_NAV_EDGES) {
    registry.registerNavEdge(edge);
  }
  for (const npc of CAMPUS_NPCS) {
    registry.registerNPC(npc);
  }
  for (const avatar of DEFAULT_DIGITAL_AVATARS) {
    registry.registerAvatar(avatar);
  }

  // Register example expansion plugin before world build
  registry.usePlugin(exampleExpansionPlugin);

  // ── 3. Initialize M1 Engine & Foliage ──────────────────────────────────────
  const engine = new CampusEngine(appContainer, eventBus, 'balanced');
  const gpuInfo = engine.getGpuInfo();
  const foliageSystem = new FoliageSystem(engine.scene, engine.uniforms);
  foliageSystem.setIsSoftwareRenderer(gpuInfo.isSoftwareRenderer);

  // ── 4. Build M2 Campus World ───────────────────────────────────────────────
  const worldBuilder = new CampusWorldBuilder(
    engine.scene,
    registry,
    engine.uniforms,
    foliageSystem
  );
  const syncWorldQualityState = (tier: QualityTier): void => {
    const wb = worldBuilder as unknown as {
      setQualityState?: (t: QualityTier, isSoftwareRenderer?: boolean) => void;
      setQualityTier?: (t: QualityTier) => void;
      setIsSoftwareRenderer?: (isSoftwareRenderer: boolean) => void;
    };
    if (typeof wb.setQualityState === 'function') {
      wb.setQualityState(tier, gpuInfo.isSoftwareRenderer);
    } else {
      wb.setIsSoftwareRenderer?.(gpuInfo.isSoftwareRenderer);
      wb.setQualityTier?.(tier);
    }
  };
  syncWorldQualityState(engine.perf.getQualityTier());
  worldBuilder.build();

  // ── 5. Initialize M3 Physics, Camera, Player, Clock & Audio ────────────────
  const physics = new PhysicsCollider(registry, eventBus);
  const camera = new ThirdPersonCamera(engine.camera, engine.renderer.domElement, physics);
  const initialSpawn = resolveInitialSpawn();
  camera.setOrbit(initialSpawn.yaw, 0.28, 5.5);

  const player = new PlayerController(
    engine.scene,
    physics,
    registry,
    eventBus,
    engine.uniforms,
    initialSpawn.pos,
    initialSpawn.yaw
  );
  camera.update(0, player.getPosition(), false);

  const clock = new CampusClock(eventBus, 510); // Day 1 Monday 08:30
  const audio = new CampusAudioSystem(eventBus);

  // ── 6. Initialize M4 NPCs & Digital Avatar Loader ──────────────────────────
  const npcManager = new NPCManager(engine.scene, registry, eventBus, engine.uniforms);
  npcManager.init();

  // Initialize M3 Safe Strike System after worldBuilder & npcManager exist
  const strike = new StrikeSystem(
    engine.scene,
    player,
    registry,
    eventBus,
    worldBuilder,
    npcManager,
    audio
  );
  strike.setImpactShakeHandler((intensity) => {
    camera.triggerImpactShake(intensity);
  });

  // ── 7. Initialize M5 Minimalist Icon-First UI ──────────────────────────────
  const uiRoot = document.createElement('div');
  uiRoot.className = 'campus-ui-root';
  appContainer.appendChild(uiRoot);

  const miniMap = new MiniMap({
    container: uiRoot,
    buildings: registry.getBuildings(),
    landmarks: registry.getLandmarkContents(),
    roads: CAMPUS_ROADS,
    waters: CAMPUS_WATERS,
    onClick: () => toggleMapDrawer(),
  });

  const inspectBar = new InspectBar({
    container: uiRoot,
    eventBus,
  });
  player.setInspectAdvanceHandler(() => inspectBar.advanceOrClose());

  const tierOrder: QualityTier[] = ['performance', 'balanced', 'high'];
  let timePresetIndex = -1;
  let hudOverlay: HudOverlay;
  let mapDrawer: MapDrawer;
  let avatarDrawer: AvatarDrawer;

  const syncDrawerInputSuppression = (): void => {
    const suppressed = Boolean(mapDrawer?.isOpen() || avatarDrawer?.isOpen());
    player.setInputSuppressed(suppressed);
    camera.setInputSuppressed(suppressed);
    strike.setInputSuppressed(suppressed || inspectBar.isOpen());
  };

  let inspectAnchorPos: Vec3 | null = null;
  const unsubInspectOpen = eventBus.on('inspect:open', (payload) => {
    const p = player.getPosition();
    inspectAnchorPos = { x: p.x, y: p.y, z: p.z };
    if (payload.topics && payload.topics.length > 0) {
      (camera as { exitPointerLock?: () => void }).exitPointerLock?.();
      if (typeof document !== 'undefined' && document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // Ignore pointer lock exit failure in headless environments
        }
      }
    }
    syncDrawerInputSuppression();
  });
  const unsubInspectClose = eventBus.on('inspect:close', () => {
    inspectAnchorPos = null;
    syncDrawerInputSuppression();
  });

  const unsubBuildingAdded = eventBus.on('registry:building_added', () => {
    miniMap.setData({
      buildings: registry.getBuildings(),
      landmarks: registry.getLandmarkContents(),
    });
  });

  mapDrawer = new MapDrawer({
    container: uiRoot,
    registry,
    eventBus,
    roads: CAMPUS_ROADS,
    waters: CAMPUS_WATERS,
    getPlayerPosition: () => player.getPosition(),
    getTimeState: () => clock.getState(),
    onTeleport: (landmark: LandmarkContent) => {
      const [tx, ty, tz] = landmark.teleportPos;
      player.teleport(tx, ty, tz, landmark.teleportYaw);
      camera.setOrbit(landmark.teleportYaw, 0.28);
      camera.update(0, player.getPosition(), false);
      inspectBar.close();
    },
    onOpenChange: (open) => {
      hudOverlay?.setDrawerActive('map', open);
      syncDrawerInputSuppression();
    },
  });

  avatarDrawer = new AvatarDrawer({
    container: uiRoot,
    registry,
    onOpenChange: (open) => {
      hudOverlay?.setDrawerActive('avatar', open);
      syncDrawerInputSuppression();
    },
  });

  const toggleMapDrawer = (): void => {
    if (!mapDrawer.isOpen() && avatarDrawer.isOpen()) {
      avatarDrawer.close();
    }
    mapDrawer.toggle();
  };

  const toggleAvatarDrawer = (): void => {
    if (!avatarDrawer.isOpen() && mapDrawer.isOpen()) {
      mapDrawer.close();
    }
    avatarDrawer.toggle();
  };

  hudOverlay = new HudOverlay({
    container: uiRoot,
    eventBus,
    initialTime: clock.getState(),
    initialMuted: audio.getState().muted,
    initialTier: engine.perf.getQualityTier(),
    initialGpuInfo: gpuInfo,
    onToggleMute: () => audio.toggleMute(),
    onToggleMap: toggleMapDrawer,
    onToggleAvatar: toggleAvatarDrawer,
    onCycleQuality: () => {
      const current = engine.perf.getQualityTier();
      const idx = tierOrder.indexOf(current);
      const next = tierOrder[(idx + 1) % tierOrder.length];
      engine.setQualityTier(next);
      return next;
    },
    onCycleTimePreset: () => {
      timePresetIndex = (timePresetIndex + 1) % TIME_CYCLE_PRESETS.length;
      const preset = TIME_CYCLE_PRESETS[timePresetIndex];
      clock.setTimeOfDay(preset.hhmm);
      const st = clock.getState();
      const pos = player.getPosition();
      engine.updateLighting(st, pos);
      worldBuilder.update(0, st, pos, npcManager.getNpcPositions());
      return preset;
    },
    onTriggerInteract: () => {
      player.triggerInteract();
    },
  });

  const unsubTierChange = eventBus.on('perf:tier_change', (nextTier) => {
    syncWorldQualityState(nextTier);
  });

  const onWindowResize = (): void => {
    const wb = worldBuilder as unknown as { resize?: (w: number, h: number) => void };
    if (typeof wb.resize === 'function') {
      const w = Math.max(1, appContainer.clientWidth || window.innerWidth || 1280);
      const h = Math.max(1, appContainer.clientHeight || window.innerHeight || 720);
      wb.resize(w, h);
    }
  };
  window.addEventListener('resize', onWindowResize);

  const onWindowKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) {
        toggleAvatarDrawer();
      }
      return;
    }

    if (e.code === 'Escape') {
      if (mapDrawer.isOpen()) {
        mapDrawer.close();
      }
      if (avatarDrawer.isOpen()) {
        avatarDrawer.close();
      }
      return;
    }

    if (isTypingTarget(e.target)) return;

    if (e.code === 'KeyM' && !e.repeat) {
      toggleMapDrawer();
      return;
    }

    if (e.code === 'KeyB' && !e.repeat) {
      const current = engine.perf.getQualityTier();
      const idx = tierOrder.indexOf(current);
      const next = tierOrder[(idx + 1) % tierOrder.length];
      engine.setQualityTier(next);
      hudOverlay.setQualityVisual(next);
      return;
    }

    if (e.code === 'KeyT' && !e.repeat) {
      timePresetIndex = (timePresetIndex + 1) % TIME_CYCLE_PRESETS.length;
      const preset = TIME_CYCLE_PRESETS[timePresetIndex];
      clock.setTimeOfDay(preset.hhmm);
      const st = clock.getState();
      const pos = player.getPosition();
      engine.updateLighting(st, pos);
      worldBuilder.update(0, st, pos, npcManager.getNpcPositions());
    }
  };
  window.addEventListener('keydown', onWindowKeyDown);

  // ── 8. Main Animation Loop ─────────────────────────────────────────────────
  let rafId = 0;
  let lastPerfMs = performance.now();
  let elapsedSec = 0;
  let disposed = false;
  const promptProjVec = new THREE.Vector3();

  const updateFloatingPromptProjection = (): void => {
    const target = player.getActiveInteractable();
    if (!target || inspectBar.isOpen()) {
      hudOverlay.updatePromptWorldProjection(null, null);
      return;
    }
    const yOffset =
      target.iconType === 'npc' ||
      target.iconType === 'door' ||
      target.iconType === 'gate'
        ? 1.35
        : 0.85;
    promptProjVec
      .set(target.position.x, target.position.y + yOffset, target.position.z)
      .project(engine.camera);
    if (promptProjVec.z < 1.0 && promptProjVec.z > -1.0) {
      const vw = Math.max(1, appContainer.clientWidth || window.innerWidth || 1280);
      const vh = Math.max(1, appContainer.clientHeight || window.innerHeight || 720);
      const rawX = (promptProjVec.x * 0.5 + 0.5) * vw + 34;
      const rawY = (-promptProjVec.y * 0.5 + 0.5) * vh;
      const maxX = Math.max(110, vw - 160);
      const maxY = Math.max(72, vh - 96);
      const px = Math.max(110, Math.min(maxX, rawX));
      const py = Math.max(72, Math.min(maxY, rawY));
      hudOverlay.updatePromptWorldProjection(px, py);
    } else {
      hudOverlay.updatePromptWorldProjection(null, null);
    }
  };

  const tick = (nowMs: number): void => {
    if (disposed) return;

    const rawDt = (nowMs - lastPerfMs) / 1000;
    lastPerfMs = nowMs;
    const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 0.05) : 0.016;
    elapsedSec += dt;

    clock.update(dt);
    const timeState = clock.getState();

    audio.update(dt);
    player.setNpcPositions(npcManager.getNpcPositions());
    player.update(dt, camera.getYaw(), timeState);
    hudOverlay.updateStamina(player.getState().stamina);
    hudOverlay.setBikeActive(player.isBikeActive());

    const playerPos = player.getPosition();
    if (inspectAnchorPos && inspectBar.isOpen()) {
      const moved = Math.hypot(
        playerPos.x - inspectAnchorPos.x,
        playerPos.z - inspectAnchorPos.z
      );
      if (moved > 4.5) {
        inspectBar.close();
      }
    }

    camera.update(dt, playerPos, player.isSprinting());
    player.setCameraDistance(camera.getState().distance);
    updateFloatingPromptProjection();
    strike.update(dt);

    npcManager.update(dt, timeState, playerPos, engine.camera.position);
    const npcPositions = npcManager.getNpcPositions();
    player.setNpcPositions(npcPositions);
    worldBuilder.update(dt, timeState, playerPos, npcPositions);

    engine.updateLighting(timeState, playerPos);
    foliageSystem.update(
      elapsedSec,
      playerPos,
      engine.perf.getQualityTier(),
      gpuInfo.isSoftwareRenderer,
      player.getState().inLibraryInterior
    );
    miniMap.update(playerPos.x, playerPos.z, player.getYaw(), npcPositions);

    engine.render(dt);
    rafId = window.requestAnimationFrame(tick);
  };

  // Run one initial frame synchronously so metrics & lighting are populated immediately
  const initTimeState = clock.getState();
  const initPos = player.getPosition();
  const initNpcPositions = npcManager.getNpcPositions();
  player.setNpcPositions(initNpcPositions);
  player.setCameraDistance(camera.getState().distance);
  updateFloatingPromptProjection();
  worldBuilder.update(0, initTimeState, initPos, initNpcPositions);
  engine.updateLighting(initTimeState, initPos);
  foliageSystem.update(
    0,
    initPos,
    engine.perf.getQualityTier(),
    gpuInfo.isSoftwareRenderer,
    player.getState().inLibraryInterior
  );
  miniMap.update(initPos.x, initPos.z, player.getYaw(), initNpcPositions);
  engine.render(0.016);
  rafId = window.requestAnimationFrame(tick);

  // ── 9. Expose window.__CAMPUS_DEBUG__ (CampusDebugAPI) ─────────────────────
  const auditUI = (): UIAuditSnapshot => {
    let hasRoundedLightBluePanel = false;
    let hasLongParagraphModal = false;

    const elements = Array.from(uiRoot.querySelectorAll<HTMLElement>('*'));
    for (const el of elements) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'canvas' || tag === 'svg' || el.closest('svg')) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const br = Number.parseFloat(style.borderTopLeftRadius || '0');
      const bw = Number.parseFloat(style.borderTopWidth || '0');
      const bc = style.borderTopColor || '';
      const shadow = style.boxShadow || '';
      if (br >= 10 && ((bw >= 1 && isLightBlueColor(bc)) || isLightBlueColor(shadow))) {
        hasRoundedLightBluePanel = true;
      }

      const directParagraphs = el.querySelectorAll(':scope > p');
      if (directParagraphs.length >= 3) {
        hasLongParagraphModal = true;
      }
      if (tag === 'p' && (el.textContent?.trim().length ?? 0) > 160) {
        hasLongParagraphModal = true;
      }
    }

    let visibleOverlayCount = hudOverlay.getVisibleOverlayCount() + 1; // +1 MiniMap
    if (inspectBar.isOpen()) visibleOverlayCount += 1;
    if (mapDrawer.isOpen()) visibleOverlayCount += 1;
    if (avatarDrawer.isOpen()) visibleOverlayCount += 1;

    return {
      hasRoundedLightBluePanel,
      hasLongParagraphModal,
      visibleOverlayCount,
      inspectedCardLines: inspectBar.getLineCount(),
    };
  };

  window.__CAMPUS_DEBUG__ = {
    getPlayerState: () => player.getState(),
    teleportPlayer: (x: number, y: number, z: number, yawRad?: number) => {
      player.teleport(x, y, z, yawRad);
      camera.update(0, player.getPosition(), false);
      player.setCameraDistance(camera.getState().distance);
      hudOverlay.setBikeActive(player.isBikeActive());
      updateFloatingPromptProjection();
      const st = clock.getState();
      const npcPos = npcManager.getNpcPositions();
      player.setNpcPositions(npcPos);
      worldBuilder.update(0, st, player.getPosition(), npcPos);
      miniMap.update(x, z, player.getYaw(), npcPos);
    },
    getCameraState: () => camera.getState(),
    setCameraOrbit: (yaw: number, pitch: number, distance?: number) => {
      camera.setOrbit(yaw, pitch, distance);
    },
    getTimeState: () => clock.getState(),
    setTimeOfDay: (minutesOrHHMM: number | string) => {
      clock.setTimeOfDay(minutesOrHHMM);
      const st = clock.getState();
      engine.updateLighting(st, player.getPosition());
      worldBuilder.update(0, st, player.getPosition(), npcManager.getNpcPositions());
    },
    setTimeScale: (scale: number) => {
      clock.setTimeScale(scale);
    },
    setDayOfWeek: (dayOfWeek: number) => {
      clock.setDayOfWeek(dayOfWeek);
    },
    getFacilityStates: () => {
      const st = clock.getState();
      const result: Record<string, FacilityStatus> = {};
      for (const rule of registry.getOpeningHoursRules()) {
        result[rule.id] = registry.getFacilityStatus(rule.id, st.minutes, st.dayOfWeek);
      }
      return result;
    },
    getAudioState: () => audio.getState(),
    triggerStrike: () => {
      strike.triggerStrike();
    },
    triggerInteract: () => {
      player.triggerInteract();
    },
    getLastStrikeResult: () => strike.getLastResult(),
    getNPCStates: () => npcManager.getNPCStates(),
    getGateStates: () => worldBuilder.getGateStates(),
    getPerformanceMetrics: () => engine.perf.getMetrics(),
    getGpuInfo: () => engine.getGpuInfo(),
    setQualityTier: (tier: QualityTier) => {
      engine.setQualityTier(tier);
      hudOverlay?.setQualityVisual(tier);
    },
    registerAvatar: (descriptor) => registry.registerAvatar(descriptor),
    getRegistryStats: () => ({
      buildings: registry.getBuildings().length,
      interactables: registry.getInteractables().length,
      strikeableProps: registry.getStrikeableProps().length,
      npcs: registry.getNPCs().length,
      avatars: registry.getAvatars().length,
      landmarks: registry.getLandmarkContents().length,
      plugins: [...registry.getPlugins()],
    }),
    auditUI,
    getWorldSceneSummary: () => worldBuilder.getWorldSummary(),
  };

  // ── 10. Clean Resource Disposal ────────────────────────────────────────────
  const disposeAll = (): void => {
    if (disposed) return;
    disposed = true;
    window.cancelAnimationFrame(rafId);
    window.removeEventListener('keydown', onWindowKeyDown);
    window.removeEventListener('resize', onWindowResize);
    unsubTierChange();
    unsubInspectOpen();
    unsubInspectClose();
    unsubBuildingAdded();
    hudOverlay.dispose();
    miniMap.dispose();
    inspectBar.dispose();
    mapDrawer.dispose();
    avatarDrawer.dispose();
    uiRoot.remove();
    strike.dispose();
    npcManager.dispose();
    audio.dispose();
    player.dispose();
    camera.dispose();
    physics.dispose();
    worldBuilder.dispose();
    foliageSystem.dispose();
    engine.dispose();
  };

  window.addEventListener('beforeunload', disposeAll);
  if (import.meta.hot) {
    import.meta.hot.dispose(disposeAll);
  }
}

bootstrap();
