import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CampusRegistry } from '../../src/core/CampusRegistry';
import { EventBus } from '../../src/core/EventBus';
import {
  DEFAULT_DIGITAL_AVATARS,
  LANDMARK_CONTENTS,
  NPC_DIALOGUE_SETS,
  OPENING_HOURS_RULES,
} from '../../src/data/campusContent';
import {
  CAMPUS_BRIDGES,
  CAMPUS_BUILDINGS,
  CAMPUS_GARAGE_RAMPS,
  CAMPUS_STRIKEABLE_PROPS,
  CAMPUS_WATERS,
  DEFAULT_SPAWN_POSITION,
  FOUNTAIN_PLAZA_CENTER,
  LIBRARY_CENTER,
  LIBRARY_PORTAL,
  LIB_PLAZA_POS,
  degToRad,
  libraryLocalToWorld,
  libraryWorldToLocal,
} from '../../src/data/campusMapData';
import {
  CAMPUS_NAV_EDGES,
  CAMPUS_NAV_NODES,
  CAMPUS_NPCS,
} from '../../src/data/npcSchedules';
import { createGlobalArtUniforms, FoliageSystem } from '../../src/engine';
import { CampusAudioSystem } from '../../src/gameplay/CampusAudioSystem';
import { CampusClock } from '../../src/gameplay/CampusClock';
import { PhysicsCollider } from '../../src/gameplay/PhysicsCollider';
import { PlayerController } from '../../src/gameplay/PlayerController';
import { StrikeSystem } from '../../src/gameplay/StrikeSystem';
import { NPCManager } from '../../src/npc/NPCManager';
import { exampleExpansionPlugin } from '../../src/plugins/exampleExpansionPlugin';
import { CollisionLayer } from '../../src/types/campus';
import { CampusWorldBuilder } from '../../src/world/CampusWorldBuilder';

function buildFullWorldFixture() {
  const eventBus = new EventBus();
  const registry = new CampusRegistry(eventBus);
  for (const b of CAMPUS_BUILDINGS) registry.registerBuilding(b);
  for (const p of CAMPUS_STRIKEABLE_PROPS) registry.registerStrikeableProp(p);
  for (const r of OPENING_HOURS_RULES) registry.registerOpeningHours(r);
  for (const l of LANDMARK_CONTENTS) registry.registerLandmarkContent(l);
  for (const d of NPC_DIALOGUE_SETS) registry.registerNpcDialogue(d);
  for (const n of CAMPUS_NAV_NODES) registry.registerNavNode(n);
  for (const e of CAMPUS_NAV_EDGES) registry.registerNavEdge(e);
  for (const npc of CAMPUS_NPCS) registry.registerNPC(npc);
  for (const av of DEFAULT_DIGITAL_AVATARS) registry.registerAvatar(av);
  registry.usePlugin(exampleExpansionPlugin);

  const scene = new THREE.Scene();
  const uniforms = createGlobalArtUniforms();
  const worldBuilder = new CampusWorldBuilder(scene, registry, uniforms);
  worldBuilder.build();
  const physics = new PhysicsCollider(registry, eventBus);

  return { eventBus, registry, scene, uniforms, worldBuilder, physics };
}

describe('Gate 2 Challenger Regression Tests', () => {
  it('supports Library 1F -> 2F grand staircase climb and 2F skybridge traversal at y = 4.4m', () => {
    const { eventBus, registry, scene, uniforms, worldBuilder, physics } = buildFullWorldFixture();
    const player = new PlayerController(
      scene,
      physics,
      registry,
      eventBus,
      uniforms,
      libraryLocalToWorld(-48.5, 0, -34.0),
      0
    );
    const openTime = {
      minutes: 540,
      formatted: '09:00',
      day: 1,
      dayOfWeek: 1,
      timeScale: 60,
      paused: false,
      phase: 'morning' as const,
    };

    for (let i = 0; i < 20; i++) {
      worldBuilder.update(0.05, openTime, player.getPosition(), []);
    }

    const walkLocal = (tx: number, tz: number, steps: number) => {
      const target = libraryLocalToWorld(tx, 0, tz);
      for (let s = 0; s < steps; s++) {
        const p = player.getPosition();
        const dx = target.x - p.x;
        const dz = target.z - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.15) break;
        const dt = 1 / 60;
        const nx = p.x + (dx / dist) * 4.8 * dt;
        const nz = p.z + (dz / dist) * 4.8 * dt;
        const gy = physics.sampleGroundY(nx, nz, p.y, 0.36);
        const res = physics.resolveCapsule({ x: nx, y: gy, z: nz }, 0.35, 1.75, 0.36);
        player.teleport(res.x, gy, res.z, Math.atan2(-dx, -dz));
        worldBuilder.update(dt, openTime, player.getPosition(), []);
      }
      const p = player.getPosition();
      return libraryWorldToLocal(p.x, p.y, p.z);
    };

    walkLocal(-34, -34, 400);
    walkLocal(8, -36, 900);
    walkLocal(8, -34, 150);
    const stairTop = walkLocal(8, -21.8, 400);
    expect(stairTop.y).toBeCloseTo(4.4, 1);

    const skybridgeMid = walkLocal(0, -20.0, 300);
    expect(skybridgeMid.y).toBeCloseTo(4.4, 1);

    const westDeck = walkLocal(-15, -20.0, 400);
    expect(westDeck.y).toBeCloseTo(4.4, 1);
    expect(Math.hypot(westDeck.x - (-15), westDeck.z - (-20))).toBeLessThan(0.5);

    player.dispose();
    worldBuilder.dispose();
    physics.dispose();
  });

  it('keeps all 19 bridges walkable from 0 -> +0.5m -> 0 without WATER_BANK occlusion', () => {
    const { worldBuilder, physics } = buildFullWorldFixture();

    for (const br of CAMPUS_BRIDGES) {
      const yaw = degToRad(br.rotationYDeg);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const halfLen = br.length * 0.5;
      let curY = 0;
      let maxY = -Infinity;

      for (let lx = -halfLen - 2; lx <= halfLen + 2; lx += 0.5) {
        const wx = br.center.x + lx * cosY;
        const wz = br.center.z - lx * sinY;
        const gy = physics.sampleGroundY(wx, wz, curY, 0.36);
        const res = physics.resolveCapsule({ x: wx, y: gy, z: wz }, 0.35, 1.75, 0.36);
        const pushDist = Math.hypot(res.x - wx, res.z - wz);
        expect(pushDist, `Bridge ${br.id} blocked at lx=${lx}`).toBeLessThan(0.05);
        curY = gy;
        if (gy > maxY) maxY = gy;
      }
      expect(maxY).toBeCloseTo(br.elevationY, 1);
      expect(curY).toBeCloseTo(0.0, 1);
    }

    worldBuilder.dispose();
    physics.dispose();
  });

  it('registers walkable GROUND floor colliders for underground garage bottom bays at y = -4.5m', () => {
    const { worldBuilder, physics } = buildFullWorldFixture();

    for (const ramp of CAMPUS_GARAGE_RAMPS.filter((r) => !r.isTunnel)) {
      const dx = ramp.endBottom.x - ramp.startTop.x;
      const dz = ramp.endBottom.z - ramp.startTop.z;
      const len = Math.hypot(dx, dz);
      const ux = dx / len;
      const uz = dz / len;

      // 4m into the visually built 12m bottom bay floor (y = -4.5m)
      const bayX = ramp.endBottom.x + ux * 4.0;
      const bayZ = ramp.endBottom.z + uz * 4.0;
      const bayGroundY = physics.sampleGroundY(bayX, bayZ, ramp.bottomY, 0.36);
      expect(
        bayGroundY,
        `${ramp.id} bottom bay missing GROUND collider (snaps player from -4.5m up to ${bayGroundY}m)`
      ).toBeCloseTo(ramp.bottomY, 1);

      // Surface ground above the covered bay roof (6m past endBottom) must stay at y = 0.0m
      const roofX = ramp.endBottom.x + ux * 6.0;
      const roofZ = ramp.endBottom.z + uz * 6.0;
      const roofGroundY = physics.sampleGroundY(roofX, roofZ, 0.0, 0.36);
      expect(
        roofGroundY,
        `${ramp.id} bayRoof missing GROUND collider (surface player at y=0 falls to ${roofGroundY}m)`
      ).toBeCloseTo(0.0, 1);
    }

    worldBuilder.dispose();
    physics.dispose();
  });

  it('keeps non-door NavNodes clear of static BUILDING / INTERIOR_WALL colliders so near-LOD NPCs do not hit walls', () => {
    const { worldBuilder, physics } = buildFullWorldFixture();

    const staticWallMask = CollisionLayer.BUILDING | CollisionLayer.INTERIOR_WALL;
    const overlappingNodes: string[] = [];

    for (const node of CAMPUS_NAV_NODES) {
      if (node.id === 'LIB_DOOR_EXT') continue; // intentional dynamic sliding door
      const [px, py, pz] = node.position;
      for (const obb of physics.getColliders()) {
        if (obb.enabled === false || obb.isRamp || (obb.layer & staticWallMask) === 0) continue;
        const obbBottom = obb.center.y - obb.halfExtents.y;
        const obbTop = obb.center.y + obb.halfExtents.y;
        if (!(py + 0.36 < obbTop && py + 1.75 > obbBottom)) continue;

        const cosY = Math.cos(obb.yawRad);
        const sinY = Math.sin(obb.yawRad);
        const dx = px - obb.center.x;
        const dz = pz - obb.center.z;
        const lx = dx * cosY - dz * sinY;
        const lz = dx * sinY + dz * cosY;
        const cx = Math.max(-obb.halfExtents.x, Math.min(obb.halfExtents.x, lx));
        const cz = Math.max(-obb.halfExtents.z, Math.min(obb.halfExtents.z, lz));
        const dist = Math.hypot(lx - cx, lz - cz);
        if (dist < 0.35) {
          overlappingNodes.push(`${node.id}->${obb.id}`);
          break;
        }
      }
    }

    expect(
      overlappingNodes,
      `NavNodes overlap static colliders: ${overlappingNodes.join(', ')}`
    ).toEqual([]);

    worldBuilder.dispose();
    physics.dispose();
  });

  it('evacuates 100% of Library NPCs after 23:00 closing time', () => {
    const { eventBus, registry, scene, uniforms, worldBuilder } = buildFullWorldFixture();
    const npcManager = new NPCManager(scene, registry, eventBus, uniforms);
    npcManager.init();

    const clock = new CampusClock(eventBus, 22 * 60 + 50);
    clock.setTimeScale(60);
    const libCam = { x: 201.37, y: 0, z: 132.49 };

    npcManager.update(0.05, clock.getState(), libCam, libCam);
    for (let step = 0; step < 500; step++) {
      clock.update(0.05);
      npcManager.update(0.05, clock.getState(), libCam, libCam);
      worldBuilder.update(0.05, clock.getState(), libCam, npcManager.getNpcPositions());
    }

    const stillInLib = npcManager.getNPCStates().filter((s) => s.inLibrary);
    expect(stillInLib).toEqual([]);

    npcManager.dispose();
    worldBuilder.dispose();
  });

  it('enforces anti-AI-slop CSS and UI static invariants', () => {
    const uiDir = path.resolve(process.cwd(), 'src', 'ui');
    const files = fs.readdirSync(uiDir).filter((f) => f.endsWith('.css') || f.endsWith('.ts'));

    for (const file of files) {
      const content = fs.readFileSync(path.join(uiDir, file), 'utf8');
      expect(content).not.toMatch(/#38bdf8|#60a5fa|#00d2ff|\bskyblue\b/i);
      expect(content).not.toMatch(/rgba?\(\s*(56|96)\s*,|rgba?\(\s*0\s*,\s*210\s*,/i);
    }

    const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
    expect(stylesCss).toMatch(/\.hud-context-prompt\s*\{[^}]*color:\s*var\(--ui-text-primary\)/s);
  });

  it('enforces RTX 5060 AAA rendering invariants: discrete GPU, EffectComposer/GTAO/Bloom, CSM, Reflector override guard, grass/alpha cards, and non-negative bevelSize', () => {
    const worldDir = path.resolve(process.cwd(), 'src', 'world');
    const worldFiles = fs.readdirSync(worldDir).filter((f: string) => f.endsWith('.ts'));
    for (const file of worldFiles) {
      const content = fs.readFileSync(path.join(worldDir, file), 'utf8');
      expect(content, `${file} contains negative bevelSize/bevelThickness`).not.toMatch(
        /bevel(?:Size|Thickness)\s*:\s*-/
      );
    }

    const engineTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'engine', 'CampusEngine.ts'),
      'utf8'
    );
    expect(engineTs).toMatch(/powerPreference:\s*['"]high-performance['"]/);
    expect(engineTs).toContain('PCFSoftShadowMap');
    expect(engineTs).toContain('EffectComposer');
    expect(engineTs).toContain('GTAOPass');
    expect(engineTs).toContain('UnrealBloomPass');
    expect(engineTs).toContain('OutputPass');
    expect(engineTs).toContain('skipGtao');
    expect(engineTs).toContain('overrideVisibility');

    const dayNightTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'engine', 'DayNightLighting.ts'),
      'utf8'
    );
    expect(dayNightTs).toContain('new CSM(');

    const waterTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'engine', 'WaterShader.ts'),
      'utf8'
    );
    expect(waterTs).toContain('Reflector');
    expect(waterTs).toContain('onBeforeRender');
    expect(waterTs).toContain('scene.overrideMaterial !== null');

    const foliageTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'engine', 'FoliageSystem.ts'),
      'utf8'
    );
    expect(foliageTs).toContain('buildGrassBladeGeometry');
    expect(foliageTs).toContain('mesh.castShadow = false');
    expect(foliageTs).toContain('alphaTest:');
  });

  it('keeps GATE_EAST z=-229.4 roadway, NavNodes, and portal lintel (y >= 4.5m) clear of static colliders', () => {
    const { registry, worldBuilder, physics } = buildFullWorldFixture();

    registry.setColliderEnabled('gate_GATE_EAST_barrier', false);
    for (let x = 445; x <= 495; x += 0.5) {
      const res = physics.resolveCapsule({ x, y: 0, z: -229.4 }, 0.35, 1.75, 0.36);
      expect(Math.hypot(res.x - x, res.z - -229.4), `GATE_EAST roadway blocked at x=${x}`).toBeLessThan(0.01);
    }

    const lintel = physics.getColliders().find((c) => c.id === 'gate_GATE_EAST_arch_lintel');
    expect(lintel).toBeDefined();
    expect(lintel!.center.y - lintel!.halfExtents.y).toBeGreaterThanOrEqual(4.5);

    const camHit = physics.raycast(
      { x: 470, y: 1.42, z: -229.4 },
      { x: Math.cos(0.28), y: Math.sin(0.28), z: 0 },
      5.5,
      CollisionLayer.BUILDING | CollisionLayer.INTERIOR_WALL | CollisionLayer.GATE_BARRIER
    );
    expect(camHit.hit).toBe(false);

    worldBuilder.dispose();
    physics.dispose();
  });

  it('carves CampusGroundDatum holes accurately along all curved canals and lakes without burying waterways', () => {
    const { scene, worldBuilder, physics } = buildFullWorldFixture();
    const groundMesh = scene.getObjectByName('CampusGroundDatum') as THREE.Mesh;
    expect(groundMesh).toBeDefined();

    const pos = groundMesh.geometry.getAttribute('position');
    const idx = groundMesh.geometry.getIndex();
    groundMesh.updateMatrixWorld(true);
    const m = groundMesh.matrixWorld;

    const pointInTriXZ = (
      px: number,
      pz: number,
      ax: number,
      az: number,
      bx: number,
      bz: number,
      cx: number,
      cz: number
    ) => {
      const v0x = cx - ax;
      const v0z = cz - az;
      const v1x = bx - ax;
      const v1z = bz - az;
      const v2x = px - ax;
      const v2z = pz - az;
      const dot00 = v0x * v0x + v0z * v0z;
      const dot01 = v0x * v1x + v0z * v1z;
      const dot02 = v0x * v2x + v0z * v2z;
      const dot11 = v1x * v1x + v1z * v1z;
      const dot12 = v1x * v2x + v1z * v2z;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) < 1e-12) return false;
      const inv = 1 / denom;
      const u = (dot11 * dot02 - dot01 * dot12) * inv;
      const v = (dot00 * dot12 - dot01 * dot02) * inv;
      return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
    };

    const coversXZ = (px: number, pz: number) => {
      const vA = new THREE.Vector3();
      const vB = new THREE.Vector3();
      const vC = new THREE.Vector3();
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        vA.fromBufferAttribute(pos, i0).applyMatrix4(m);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(m);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(m);
        if (pointInTriXZ(px, pz, vA.x, vA.z, vB.x, vB.z, vC.x, vC.z)) {
          return true;
        }
      }
      return false;
    };

    const buriedPoints: string[] = [];
    for (const water of CAMPUS_WATERS) {
      if (water.polyline) {
        for (let i = 0; i < water.polyline.length - 1; i++) {
          for (const t of [0.25, 0.5, 0.75]) {
            const wx = water.polyline[i][0] + (water.polyline[i + 1][0] - water.polyline[i][0]) * t;
            const wz = water.polyline[i][1] + (water.polyline[i + 1][1] - water.polyline[i][1]) * t;
            if (coversXZ(wx, wz)) {
              buriedPoints.push(`${water.id}:seg${i}@${t}(${wx.toFixed(1)},${wz.toFixed(1)})`);
            }
          }
        }
      } else if (water.polygon) {
        const contour = water.polygon.map(([x, z]) => new THREE.Vector2(x, -z));
        const faces = THREE.ShapeUtils.triangulateShape(contour, []);
        for (const [i0, i1, i2] of faces) {
          const cx = (water.polygon[i0][0] + water.polygon[i1][0] + water.polygon[i2][0]) / 3;
          const cz = (water.polygon[i0][1] + water.polygon[i1][1] + water.polygon[i2][1]) / 3;
          if (coversXZ(cx, cz)) {
            buriedPoints.push(`${water.id}:tri(${cx.toFixed(1)},${cz.toFixed(1)})`);
          }
        }
      }
    }

    expect(
      buriedPoints,
      `CampusGroundDatum buries waterway points: ${buriedPoints.slice(0, 8).join(', ')}`
    ).toEqual([]);

    worldBuilder.dispose();
    physics.dispose();
  });

  it('enforces the 24-active DigitalAvatar LRU eviction cap when avatarId begins with "avatar_"', () => {
    const { eventBus, registry, scene, uniforms, worldBuilder, physics } = buildFullWorldFixture();
    const npcManager = new NPCManager(scene, registry, eventBus, uniforms);
    npcManager.init();

    for (let i = 0; i < 30; i++) {
      registry.registerAvatar({
        schemaVersion: '1.0',
        avatarId: `avatar_lru_stress_${i}`,
        displayName: `LRU ${i}`,
        school: 'SIST',
        bioLine: 'test',
        modelType: 'procedural_anime',
        homeDormNodeId: 'DORM_01_COURT',
        preferredPoiNodeIds: ['SIST_QUAD'],
        schedulePreset: 'ACADEMIC_OWL',
        appearance: {
          heightScale: 1.0,
          hairStyle: 'short',
          hairColor: '#222222',
          outfitStyle: 'hoodie',
          primaryColor: '#3B6496',
          accentColor: '#A6192E',
          accessory: 'none',
        },
      });
    }

    const states = npcManager.getNPCStates();
    expect(states.length).toBe(CAMPUS_NPCS.length + 24);

    npcManager.dispose();
    worldBuilder.dispose();
    physics.dispose();
  });

  it('registers every MeshStandardMaterial/MeshPhysicalMaterial with CSM and marks skipGtao on transparent/card/water layers', () => {
    const eventBus = new EventBus();
    const registry = new CampusRegistry(eventBus);
    for (const b of CAMPUS_BUILDINGS) registry.registerBuilding(b);
    for (const p of CAMPUS_STRIKEABLE_PROPS) registry.registerStrikeableProp(p);
    for (const r of OPENING_HOURS_RULES) registry.registerOpeningHours(r);
    for (const l of LANDMARK_CONTENTS) registry.registerLandmarkContent(l);
    for (const d of NPC_DIALOGUE_SETS) registry.registerNpcDialogue(d);
    for (const n of CAMPUS_NAV_NODES) registry.registerNavNode(n);
    for (const e of CAMPUS_NAV_EDGES) registry.registerNavEdge(e);
    for (const npc of CAMPUS_NPCS) registry.registerNPC(npc);
    for (const av of DEFAULT_DIGITAL_AVATARS) registry.registerAvatar(av);
    registry.usePlugin(exampleExpansionPlugin);

    const scene = new THREE.Scene();
    const uniforms = createGlobalArtUniforms();
    const registeredCsm = new Set<THREE.Material>();
    uniforms.registerCsmMaterial = (mat) => registeredCsm.add(mat);

    const foliageSystem = new FoliageSystem(scene, uniforms);
    const worldBuilder = new CampusWorldBuilder(scene, registry, uniforms, foliageSystem);
    worldBuilder.build();
    const physics = new PhysicsCollider(registry, eventBus);
    const player = new PlayerController(scene, physics, registry, eventBus, uniforms, DEFAULT_SPAWN_POSITION, 0);
    const npcManager = new NPCManager(scene, registry, eventBus, uniforms);
    npcManager.init();
    const audio = new CampusAudioSystem(eventBus);
    const strike = new StrikeSystem(scene, player, registry, eventBus, worldBuilder, npcManager, audio);

    strike.triggerStrike();
    const crate = CAMPUS_STRIKEABLE_PROPS.find((p) => p.archetype === 'crate');
    if (crate) {
      worldBuilder.triggerPropHit(crate.id);
    }

    const unregistered: string[] = [];
    let checkedGrass = false;
    let checkedPetals = false;
    let checkedWater = false;
    let checkedFicus = false;
    let treeCardCount = 0;
    const faceMeshesWithoutSkipGtao: string[] = [];

    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial && !registeredCsm.has(m)) {
          unregistered.push(`${obj.name || obj.parent?.name || 'unnamed'}:${m.type}`);
        }
      }

      if (obj.name === 'CampusWaterSurface') {
        checkedWater = true;
        expect(obj.userData.skipGtao).toBe(true);
      }
      if (obj.name === 'LibraryInteriorFicusCards') {
        checkedFicus = true;
        expect(obj.userData.skipGtao).toBe(true);
      }
      if (obj instanceof THREE.InstancedMesh) {
        if (obj.count >= 35_000) {
          checkedGrass = true;
          expect(obj.userData.skipGtao).toBe(true);
        }
        if (obj.count === 560) {
          checkedPetals = true;
          expect(obj.userData.skipGtao).toBe(true);
        }
        if (obj.material instanceof THREE.MeshStandardMaterial && obj.material.alphaTest > 0) {
          treeCardCount++;
          expect(obj.userData.skipGtao).toBe(true);
        }
      }
      if (
        !(obj instanceof THREE.InstancedMesh) &&
        obj.material instanceof THREE.MeshStandardMaterial &&
        obj.material.transparent &&
        obj.material.depthWrite === false &&
        obj.castShadow === false &&
        obj.receiveShadow === true &&
        obj.name === ''
      ) {
        if (obj.userData.skipGtao !== true) {
          faceMeshesWithoutSkipGtao.push(obj.parent?.parent?.name || 'player_faceMesh');
        }
      }
    });

    expect(unregistered).toEqual([]);
    expect(checkedGrass).toBe(true);
    expect(checkedPetals).toBe(true);
    expect(checkedWater).toBe(true);
    expect(checkedFicus).toBe(true);
    expect(treeCardCount).toBe(3);
    expect(
      faceMeshesWithoutSkipGtao,
      `Transparent depthWrite=false faceMesh missing userData.skipGtao=true: ${faceMeshesWithoutSkipGtao.join(', ')}`
    ).toEqual([]);

    strike.dispose();
    audio.dispose();
    npcManager.dispose();
    player.dispose();
    worldBuilder.dispose();
    foliageSystem.dispose();
    physics.dispose();
  });

  it('keeps scene geometry finite, ramp openings uncovered, Library vestibule corridor clear, and world budgets within bounds', () => {
    const { scene, worldBuilder, physics } = buildFullWorldFixture();

    let worldMeshCount = 0;
    let totalTris = 0;
    const nanIssues: string[] = [];

    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh)) return;
      let top: THREE.Object3D = obj;
      while (top.parent && top.parent !== scene) top = top.parent;
      if (top.name === 'ShanghaiTechCampusWorld' || obj instanceof THREE.InstancedMesh) {
        worldMeshCount++;
      }
      const pos = obj.geometry.getAttribute('position');
      const idx = obj.geometry.getIndex();
      const baseTris = pos ? (idx ? idx.count / 3 : pos.count / 3) : 0;
      totalTris += baseTris * (obj instanceof THREE.InstancedMesh ? obj.count : 1);

      for (const attrName of Object.keys(obj.geometry.attributes)) {
        const attr = obj.geometry.getAttribute(attrName);
        if (!attr || !('array' in attr)) continue;
        const arr = attr.array as ArrayLike<number>;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) {
            nanIssues.push(`${obj.name || 'mesh'}.${attrName}[${i}]`);
            break;
          }
        }
      }
    });

    expect(nanIssues).toEqual([]);
    expect(worldMeshCount).toBeLessThanOrEqual(450);
    expect(totalTris).toBeLessThanOrEqual(2_500_000);

    const summary = worldBuilder.getWorldSummary();
    expect(summary.willowCount).toBeGreaterThanOrEqual(50);
    expect(summary.sakuraCount).toBeGreaterThanOrEqual(50);
    expect(summary.grassCount ?? 0).toBeGreaterThanOrEqual(35_000);

    // Verify ramp openings clear of surface roads & ground datum
    const groundMesh = scene.getObjectByName('CampusGroundDatum') as THREE.Mesh;
    const asphaltMesh = scene.getObjectByName('CampusAsphaltRoads') as THREE.Mesh;
    const pedMesh = scene.getObjectByName('CampusPedestrianPaths') as THREE.Mesh;

    const pointInTriXZ = (
      px: number,
      pz: number,
      ax: number,
      az: number,
      bx: number,
      bz: number,
      cx: number,
      cz: number
    ) => {
      const v0x = cx - ax;
      const v0z = cz - az;
      const v1x = bx - ax;
      const v1z = bz - az;
      const v2x = px - ax;
      const v2z = pz - az;
      const dot00 = v0x * v0x + v0z * v0z;
      const dot01 = v0x * v1x + v0z * v1z;
      const dot02 = v0x * v2x + v0z * v2z;
      const dot11 = v1x * v1x + v1z * v1z;
      const dot12 = v1x * v2x + v1z * v2z;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) < 1e-12) return false;
      const inv = 1 / denom;
      const u = (dot11 * dot02 - dot01 * dot12) * inv;
      const v = (dot00 * dot12 - dot01 * dot02) * inv;
      return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
    };

    const coversXZ = (mesh: THREE.Mesh, px: number, pz: number) => {
      mesh.updateMatrixWorld(true);
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.getIndex();
      const m = mesh.matrixWorld;
      const vA = new THREE.Vector3();
      const vB = new THREE.Vector3();
      const vC = new THREE.Vector3();
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        vA.fromBufferAttribute(pos, i0).applyMatrix4(m);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(m);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(m);
        if (pointInTriXZ(px, pz, vA.x, vA.z, vB.x, vB.z, vC.x, vC.z)) return true;
      }
      return false;
    };

    for (const anchor of [
      DEFAULT_SPAWN_POSITION,
      { x: FOUNTAIN_PLAZA_CENTER.x, y: 0, z: FOUNTAIN_PLAZA_CENTER.z },
      LIB_PLAZA_POS,
      LIBRARY_PORTAL.worldCenter,
      { x: LIBRARY_CENTER.x, y: 0, z: LIBRARY_CENTER.z },
    ]) {
      expect(coversXZ(groundMesh, anchor.x, anchor.z)).toBe(true);
    }

    for (const ramp of CAMPUS_GARAGE_RAMPS) {
      const dx = ramp.endBottom.x - ramp.startTop.x;
      const dz = ramp.endBottom.z - ramp.startTop.z;
      const len = Math.hypot(dx, dz);
      const frac = ramp.isTunnel ? 7 / len : 0.5;
      const px = ramp.startTop.x + dx * frac;
      const pz = ramp.startTop.z + dz * frac;
      expect(coversXZ(groundMesh, px, pz), `${ramp.id} covered by ground`).toBe(false);
      expect(coversXZ(asphaltMesh, px, pz), `${ramp.id} covered by asphalt`).toBe(false);
      expect(coversXZ(pedMesh, px, pz), `${ramp.id} covered by ped path`).toBe(false);
    }

    // LIB_VESTIBULE <-> LIB_1F_HALL_N corridor clear of lib_sand_table & INTERIOR_WALLs
    const vest = CAMPUS_NAV_NODES.find((n) => n.id === 'LIB_VESTIBULE')!;
    const hallN = CAMPUS_NAV_NODES.find((n) => n.id === 'LIB_1F_HALL_N')!;
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const px = vest.position[0] + (hallN.position[0] - vest.position[0]) * t;
      const pz = vest.position[2] + (hallN.position[2] - vest.position[2]) * t;
      const res = physics.resolveCapsule({ x: px, y: 0, z: pz }, 0.35, 1.75, 0.36);
      expect(Math.hypot(res.x - px, res.z - pz)).toBeLessThan(0.02);
    }

    worldBuilder.dispose();
    physics.dispose();
  });

  it('prevents Library 2F -> 1F fall-through under full-speed sprinting into every 2F balustrade, stairwell head, and exterior wall', () => {
    const { eventBus, registry, scene, uniforms, worldBuilder, physics } = buildFullWorldFixture();
    const startWorld = libraryLocalToWorld(8.0, 4.4, -21.2);
    const player = new PlayerController(scene, physics, registry, eventBus, uniforms, startWorld, 0);

    const rushProbes: Array<{
      label: string;
      startLocal: [number, number];
      dirLocal: [number, number];
    }> = [
      // Sprinting straight ahead (+Z) off top of Grand Staircase into South Skybridge rail
      { label: 'stair_top_south_rail', startLocal: [8.0, -21.2], dirLocal: [0, 1] },
      // Sprinting north (-Z) from Skybridge into North Skybridge rail (X = -2)
      { label: 'skybridge_north_rail', startLocal: [-2.0, -20.0], dirLocal: [0, -1] },
      // Sprinting south (+Z) from Skybridge into South Skybridge rail (X = 0)
      { label: 'skybridge_south_rail', startLocal: [0.0, -20.0], dirLocal: [0, 1] },
      // Sprinting south (+Z) from 2F North deck toward atrium void (Z = -32)
      { label: 'north_deck_atrium_edge', startLocal: [-2.0, -34.0], dirLocal: [0, 1] },
      // Sprinting south (+Z) from 2F North deck into stairwell head drop-off (X = 8, Z = -34 -> -32)
      { label: 'north_deck_stairwell_head', startLocal: [8.0, -34.2], dirLocal: [0, 1] },
      // Sprinting north (-Z) from 2F South deck toward atrium void (Z = -12)
      { label: 'south_deck_atrium_edge', startLocal: [1.0, -9.8], dirLocal: [0, -1] },
      // Sprinting east (+X) from 2F West deck toward atrium void (Z = -27 & Z = -15)
      { label: 'west_deck_north_atrium_edge', startLocal: [-12.5, -27.0], dirLocal: [1, 0] },
      { label: 'west_deck_south_atrium_edge', startLocal: [-12.5, -15.0], dirLocal: [1, 0] },
      // Sprinting west (-X) from 2F East deck toward atrium void (Z = -15)
      { label: 'east_deck_south_atrium_edge', startLocal: [14.5, -15.0], dirLocal: [-1, 0] },
      // Sprinting west (-X) on 2F West deck above 1F NW vestibule archway (X = -28.2)
      { label: 'west_deck_above_vestibule', startLocal: [-25.5, -30.0], dirLocal: [-1, 0] },
    ];

    const theta = degToRad(-16.5);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    }

    for (const probe of rushProbes) {
      const sw = libraryLocalToWorld(probe.startLocal[0], 4.4, probe.startLocal[1]);
      // Convert local direction (dlx, dlz) to world direction (dwx, dwz) and cameraYaw so KeyW (-sin(yaw), -cos(yaw)) matches
      const dwx = probe.dirLocal[0] * cosT + probe.dirLocal[1] * sinT;
      const dwz = -probe.dirLocal[0] * sinT + probe.dirLocal[1] * cosT;
      const camYaw = Math.atan2(-dwx, -dwz);

      player.teleport(sw.x, 4.4, sw.z, camYaw);
      // If window KeyboardEvent isn't available in pure Node Vitest, also test sub-stepped resolveCapsule + sampleGroundY directly
      for (let f = 0; f < 120; f++) {
        player.update(1 / 30, camYaw);
        // Direct high-speed push simulation in case headless node lacks window
        const p = player.getPosition();
        const nx = p.x + dwx * 0.095;
        const nz = p.z + dwz * 0.095;
        const res = physics.resolveCapsule({ x: nx, y: p.y, z: nz }, 0.35, 1.75, 0.42);
        const gy = physics.sampleGroundY(res.x, res.z, p.y, 0.42, 0.20);
        player.teleport(res.x, gy, res.z, camYaw);
      }

      const endPos = player.getPosition();
      expect(
        endPos.y,
        `2F fall-through detected on ${probe.label}: dropped to y=${endPos.y.toFixed(2)}`
      ).toBeGreaterThanOrEqual(4.35);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
    }

    player.dispose();
    worldBuilder.dispose();
    physics.dispose();
  });

  it('blocks lateral bridge railing clipping on all 22 bridges and registers solid tree-trunk, furniture, ceiling, bike & bench mechanics', () => {
    const { eventBus, registry, scene, uniforms, worldBuilder, physics } = buildFullWorldFixture();

    // 1. All 22 bridges block sideways movement at stone parapet rails
    for (const br of CAMPUS_BRIDGES) {
      const yaw = degToRad(br.rotationYDeg);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      for (const side of [-1, 1]) {
        // Attempt to stand right inside the bridge side railing
        const lz = side * (br.width * 0.5 + 0.08);
        const wx = br.center.x + lz * sinY;
        const wz = br.center.z + lz * cosY;
        const res = physics.resolveCapsule({ x: wx, y: br.elevationY, z: wz }, 0.35, 1.75, 0.42);
        const push = Math.hypot(res.x - wx, res.z - wz);
        expect(push, `Bridge ${br.id} side=${side} missing parapet rail collider`).toBeGreaterThan(0.05);
      }
    }

    // 2. Tree trunk colliders (> 400 solid trunks) & ceiling detection under Library 2F mezzanine
    const trunkColliders = physics.getColliders().filter((c) => c.id.startsWith('col_tree_trunk_'));
    expect(trunkColliders.length).toBeGreaterThan(400);

    const under2F = libraryLocalToWorld(-19.0, 0.0, -22.0);
    const ceilY = physics.sampleCeilingY?.(under2F.x, under2F.z, 2.8, 1.75) ?? Infinity;
    expect(ceilY).toBeLessThan(4.5);

    // 3. Bench sitting & Shared Campus Bicycle toggle + indoor auto-dismount
    const player = new PlayerController(scene, physics, registry, eventBus, uniforms, DEFAULT_SPAWN_POSITION, 0);
    eventBus.emit('player:sit', { x: 136.0, y: 0.0, z: 198.0, yawRad: 0 });
    player.update(0.016, 0);
    expect(Math.hypot(player.getPosition().x - 136.0, player.getPosition().z - 198.0)).toBeLessThan(0.8);

    eventBus.emit('player:toggle_bike');
    player.update(0.016, 0);
    const libHall = libraryLocalToWorld(-10.0, 0.0, -22.0);
    player.teleport(libHall.x, 0.0, libHall.z, 0);
    player.update(0.016, 0);
    expect(player.getState().inLibraryInterior).toBe(true);

    player.dispose();
    worldBuilder.dispose();
    physics.dispose();
  });

  it('aligns visual terrain meshes with physics ground across paths, lawns, plazas, sports venues, 22 bridge ramps & bike slopes without foot/tire clipping', () => {
    const { eventBus, registry, scene, uniforms, worldBuilder, physics } = buildFullWorldFixture();
    scene.updateMatrixWorld(true);

    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);

    const sampleVisualTopY = (x: number, z: number, startY = 2.2): number => {
      raycaster.set(new THREE.Vector3(x, startY, z), downDir);
      const hits = raycaster.intersectObjects(scene.children, true);
      for (const h of hits) {
        if (!h.object.visible) continue;
        if (h.object.name.includes('Grass') || h.object.name.includes('Petal')) continue;
        return h.point.y;
      }
      return -0.028;
    };

    // 1. Flat & Stepped Campus Terrains: visual mesh top Y must never rise > 1.2cm above physics sampleGroundY
    const terrainProbes: Array<{ label: string; x: number; z: number; hintY: number }> = [
      { label: 'Spawn Granite Walkway', x: 135.0, z: 200.0, hintY: 0 },
      { label: 'Great Lawn Center', x: 55.0, z: 205.0, hintY: 0 },
      { label: 'Fountain Plaza Outer Terrace Rim', x: 169.5, z: 200.0, hintY: 0.1 },
      { label: 'Fountain Plaza Inner Step Ring', x: 180.6 - 7.2, z: 200.0, hintY: 0.15 },
      { label: 'Observation Tower Amphitheater Step', x: 256.8 - 17.2, z: 109.5, hintY: 0.35 },
      { label: 'SEM Courtyard Path', x: 50.0, z: 44.0, hintY: 0 },
      { label: '400m Olympic Running Track', x: 512.0 - 40.0, z: 34.0, hintY: 0 },
      { label: 'Stadium Soccer Infield', x: 512.0, z: 34.0, hintY: 0 },
      { label: 'Outdoor Basketball Court', x: 480.0, z: -119.0, hintY: 0 },
    ];

    for (const p of terrainProbes) {
      const visY = sampleVisualTopY(p.x, p.z, 2.2);
      const physY = physics.sampleGroundY(p.x, p.z, p.hintY, 0.42);
      expect(
        visY - physY,
        `${p.label} visual mesh (y=${visY.toFixed(3)}) rises above physics ground (y=${physY.toFixed(3)}), causing foot/tire clipping!`
      ).toBeLessThanOrEqual(0.015);
    }

    // 2. All 22 Bridge Ramps & Crowns: exact piecewise-linear match between extruded deck and GROUND ramp colliders
    for (const br of CAMPUS_BRIDGES) {
      const yaw = degToRad(br.rotationYDeg);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const crownHalf = br.length * 0.3;
      const rampLen = br.length * 0.2 + 0.8;
      for (const lx of [-(crownHalf + rampLen * 0.5), 0, crownHalf + rampLen * 0.5]) {
        const wx = br.center.x + lx * cosY;
        const wz = br.center.z - lx * sinY;
        const visY = sampleVisualTopY(wx, wz, 2.0);
        const physY = physics.sampleGroundY(wx, wz, br.elevationY, 0.42);
        expect(
          Math.abs(visY - physY),
          `Bridge ${br.id} at lx=${lx.toFixed(2)} visual=${visY.toFixed(3)} vs physics=${physY.toFixed(3)}`
        ).toBeLessThanOrEqual(0.015);
      }
    }

    // 3. Player FK Foot Clamp & Shared Bicycle 2-Wheel Slope Pitch Verification
    const player = new PlayerController(scene, physics, registry, eventBus, uniforms, DEFAULT_SPAWN_POSITION, 0);
    const playerMesh = scene.children[scene.children.length - 2] as THREE.Group;

    // Simulate idle breathing + full stride gait frames and check world AABB min.y >= groundY
    (player as unknown as { speed: number }).speed = 7.6;
    for (let step = 0; step < 48; step++) {
      (player as unknown as { updateAnimation: (dt: number) => void }).updateAnimation(1 / 60);
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(playerMesh);
      expect(
        box.min.y,
        `Player sneaker clipped below ground at gait step ${step}: min.y=${box.min.y.toFixed(4)}`
      ).toBeGreaterThanOrEqual(player.getPosition().y - 0.002);
    }

    // Mount shared bicycle and teleport onto BR_FOUNTAIN_W west uphill approach ramp (facing +X -> yaw = -Math.PI / 2)
    eventBus.emit('player:toggle_bike');
    const brFountain = CAMPUS_BRIDGES.find((b) => b.id === 'BR_FOUNTAIN_W')!;
    const rampMidX = brFountain.center.x - (brFountain.length * 0.3 + (brFountain.length * 0.2 + 0.8) * 0.5);
    const rampPhysY = physics.sampleGroundY(rampMidX, brFountain.center.z, 0.3, 0.42);
    player.teleport(rampMidX, rampPhysY, brFountain.center.z, -Math.PI * 0.5);
    for (let k = 0; k < 15; k++) {
      player.update(1 / 60, -Math.PI * 0.5);
    }
    scene.updateMatrixWorld(true);
    expect(playerMesh.rotation.x).toBeGreaterThan(0.05); // Bike visibly pitches uphill!

    // Check front & rear wheel tire bottoms against exact ramp heights beneath each axle
    const bikeObj = playerMesh.getObjectByName('SharedCampusBicycle')!;
    const frontWheel = bikeObj.children[0];
    const rearWheel = bikeObj.children[1];
    const fwBox = new THREE.Box3().setFromObject(frontWheel);
    const rwBox = new THREE.Box3().setFromObject(rearWheel);
    const fwCenter = fwBox.getCenter(new THREE.Vector3());
    const rwCenter = rwBox.getCenter(new THREE.Vector3());
    const fwGround = physics.sampleGroundY(fwCenter.x, fwCenter.z, 0.4, 0.42);
    const rwGround = physics.sampleGroundY(rwCenter.x, rwCenter.z, 0.4, 0.42);

    expect(fwBox.min.y).toBeGreaterThanOrEqual(fwGround - 0.012);
    expect(rwBox.min.y).toBeGreaterThanOrEqual(rwGround - 0.012);

    player.dispose();
    worldBuilder.dispose();
    physics.dispose();
  });
});
