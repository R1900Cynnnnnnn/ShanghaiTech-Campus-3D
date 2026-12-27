import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CampusRegistry } from '../../src/core/CampusRegistry';
import { EventBus } from '../../src/core/EventBus';
import * as npcSchedulesMod from '../../src/data/npcSchedules';
import { createGlobalArtUniforms } from '../../src/engine/CelMaterialFactory';
import { CampusAudioSystem } from '../../src/gameplay/CampusAudioSystem';
import { CampusClock } from '../../src/gameplay/CampusClock';
import { PhysicsCollider } from '../../src/gameplay/PhysicsCollider';
import { PlayerController } from '../../src/gameplay/PlayerController';
import { StrikeSystem } from '../../src/gameplay/StrikeSystem';
import { CollisionLayer, type NPCSpec, type OBBCollider } from '../../src/types/campus';

function findNPCArray(mod: Record<string, unknown>): NPCSpec[] {
  for (const val of Object.values(mod)) {
    if (
      Array.isArray(val) &&
      val.length > 0 &&
      typeof val[0] === 'object' &&
      val[0] !== null &&
      'role' in val[0] &&
      'schedule' in val[0]
    ) {
      return val as NPCSpec[];
    }
  }
  return [];
}

function collectAllKeys(obj: unknown, out = new Set<string>()): Set<string> {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectAllKeys(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    out.add(k);
    collectAllKeys(v, out);
  }
  return out;
}

describe('CampusClock & CampusAudioSystem', () => {
  it('triggers noon_chime and evening_chime once per day on forward crossing and re-arms on backward jump', () => {
    const bus = new EventBus();
    const clock = new CampusClock(bus);
    const audio = new CampusAudioSystem(bus);

    const broadcasts: Array<{ id: string; day: number; minutes: number }> = [];
    bus.on('broadcast:trigger', (p) => broadcasts.push(p));

    // Initial state: Day 1, Monday (1), 08:30 (510), timeScale = 60
    const init = clock.getState();
    expect(init.day).toBe(1);
    expect(init.dayOfWeek).toBe(1);
    expect(init.minutes).toBeCloseTo(510, 1);

    // Jump to 11:59 and step forward across 12:00 (timeScale=60 => 1s = 60 game min? Wait: 60 game min / 60s = 1 game min / 1s)
    clock.setTimeScale(60);
    clock.setTimeOfDay('11:59');
    clock.update(0.5); // 11:59.5 -> not yet 12:00
    expect(broadcasts).toHaveLength(0);

    clock.update(1.0); // 12:00.5 -> crossed 12:00
    expect(broadcasts.filter((b) => b.id === 'noon_chime')).toHaveLength(1);

    // Further forward ticks on same day should NOT re-trigger noon_chime
    clock.update(2.0);
    expect(broadcasts.filter((b) => b.id === 'noon_chime')).toHaveLength(1);

    // Audio state records noon_chime even in Node without AudioContext
    expect(audio.getState().history.some((h) => h.id === 'noon_chime')).toBe(true);
    expect(audio.getState().triggerCount).toBeGreaterThanOrEqual(1);

    // Jump to 17:59 and cross 18:00
    clock.setTimeOfDay('17:59');
    clock.update(1.5);
    expect(broadcasts.filter((b) => b.id === 'evening_chime')).toHaveLength(1);
    expect(audio.getState().history.some((h) => h.id === 'evening_chime')).toBe(true);

    // Backward jump to 11:59 re-arms noon_chime
    clock.setTimeOfDay('11:59');
    clock.update(1.5);
    expect(broadcasts.filter((b) => b.id === 'noon_chime')).toHaveLength(2);
  });

  it('wraps midnight incrementing day and dayOfWeek', () => {
    const bus = new EventBus();
    const clock = new CampusClock(bus);
    clock.setTimeScale(60);
    clock.setDayOfWeek(6); // Saturday
    clock.setTimeOfDay('23:59');

    clock.update(2.0); // +2 game minutes -> 00:01 next day
    const state = clock.getState();
    expect(state.day).toBe(2);
    expect(state.dayOfWeek).toBe(0); // Sunday
    expect(state.minutes).toBeGreaterThanOrEqual(0);
    expect(state.minutes).toBeLessThan(10);
  });
});

describe('Non-Violent Civilization Invariant ("文明击打")', () => {
  it('ensures NPCSpec entries contain zero hp/health/maxHealth/hurtbox/damageable keys', () => {
    const npcs = findNPCArray(npcSchedulesMod as Record<string, unknown>);
    expect(npcs.length).toBeGreaterThanOrEqual(23);

    const forbidden = ['hp', 'health', 'maxHealth', 'hurtbox', 'damageable'];
    for (const npc of npcs) {
      const keys = collectAllKeys(npc);
      for (const bad of forbidden) {
        expect(keys.has(bad), `NPC "${npc.id}" unexpectedly contains forbidden key "${bad}"`).toBe(false);
      }
    }

    expect(CollisionLayer.STRIKEABLE_PROP & CollisionLayer.NPC).toBe(0);
    expect(CollisionLayer.STRIKEABLE_PROP & CollisionLayer.PLAYER).toBe(0);
  });
});

describe('PhysicsCollider Y-Interval Filtering & Ramp Interpolation', () => {
  it('filters horizontal OBB collisions by vertical Y-interval', () => {
    const bus = new EventBus();
    const registry = new CampusRegistry(bus);
    const physics = new PhysicsCollider(registry, bus);

    // Elevated warm gallery canopy at y in [4.5, 5.0]
    const elevatedCanopy: OBBCollider = {
      id: 'test_canopy',
      zone: 'teaching_west',
      center: { x: 0, y: 4.75, z: 0 },
      halfExtents: { x: 5, y: 0.25, z: 5 },
      yawRad: 0,
      layer: CollisionLayer.BUILDING,
    };
    registry.registerCollider(elevatedCanopy);

    // Ground capsule at y = 0.0 (occupies [0, 1.75]) passes cleanly under canopy [4.5, 5.0]
    const underCanopy = physics.resolveCapsule({ x: 0, y: 0, z: 0 }, 0.35, 1.75, 0.36);
    expect(underCanopy.x).toBeCloseTo(0, 4);
    expect(underCanopy.z).toBeCloseTo(0, 4);

    // Sunken WATER_BANK collider at y in [-1.9, -0.05] does not block player on bridge at y = 0.5
    const waterBank: OBBCollider = {
      id: 'test_water_bank',
      zone: 'library_central',
      center: { x: 20, y: -0.975, z: 0 },
      halfExtents: { x: 4, y: 0.925, z: 4 },
      yawRad: 0,
      layer: CollisionLayer.WATER_BANK,
    };
    registry.registerCollider(waterBank);

    const onBridge = physics.resolveCapsule({ x: 20, y: 0.5, z: 0 }, 0.35, 1.75, 0.36);
    expect(onBridge.x).toBeCloseTo(20, 4);
    expect(onBridge.z).toBeCloseTo(0, 4);

    // Ground wall at y in [0, 3.0] pushes overlapping capsule horizontally
    const groundWall: OBBCollider = {
      id: 'test_wall',
      zone: 'library_central',
      center: { x: 40, y: 1.5, z: 0 },
      halfExtents: { x: 1, y: 1.5, z: 4 },
      yawRad: 0,
      layer: CollisionLayer.BUILDING,
    };
    registry.registerCollider(groundWall);

    const pushed = physics.resolveCapsule({ x: 40.2, y: 0, z: 0 }, 0.35, 1.75, 0.36);
    expect(Math.abs(pushed.x - 40)).toBeGreaterThanOrEqual(1.3);
  });

  it('interpolates Library stairs (0 -> 4.4m), bridges (+0.5m), and garage ramps (0 -> -4.5m)', () => {
    const bus = new EventBus();
    const registry = new CampusRegistry(bus);
    const physics = new PhysicsCollider(registry, bus);

    // Library stairs: Z from -5 to +5, y from 0 to 4.4
    registry.registerCollider({
      id: 'lib_stair_ramp',
      zone: 'library_interior',
      center: { x: 0, y: 2.2, z: 0 },
      halfExtents: { x: 4, y: 2.4, z: 5 },
      yawRad: 0,
      layer: CollisionLayer.GROUND,
      isRamp: true,
      rampSlopeAxis: 'z',
      rampSlopeDir: 1,
      rampMinY: 0,
      rampMaxY: 4.4,
    });

    expect(physics.sampleGroundY(0, -5, 0.2, 0.36)).toBeCloseTo(0.0, 2);
    expect(physics.sampleGroundY(0, 0, 2.2, 0.36)).toBeCloseTo(2.2, 2);
    expect(physics.sampleGroundY(0, 5, 4.3, 0.36)).toBeCloseTo(4.4, 2);

    // Bridge deck at +0.5 m
    registry.registerCollider({
      id: 'bridge_deck',
      zone: 'canteens_service_river',
      center: { x: 50, y: 0.4, z: 0 },
      halfExtents: { x: 6, y: 0.1, z: 3 },
      yawRad: 0,
      layer: CollisionLayer.GROUND,
    });
    expect(physics.sampleGroundY(50, 0, 0.3, 0.36)).toBeCloseTo(0.5, 2);

    // Underground garage ramp: X from 90 to 110, y from 0.0 down to -4.5
    registry.registerCollider({
      id: 'garage_ramp',
      zone: 'zhongke_gate_garage',
      center: { x: 100, y: -2.25, z: 0 },
      halfExtents: { x: 10, y: 2.4, z: 3.5 },
      yawRad: 0,
      layer: CollisionLayer.GROUND,
      isRamp: true,
      rampSlopeAxis: 'x',
      rampSlopeDir: -1, // +halfExtent (x=110) -> minY (-4.5); -halfExtent (x=90) -> maxY (0.0)
      rampMinY: -4.5,
      rampMaxY: 0.0,
    });

    expect(physics.sampleGroundY(90, 0, 0.0, 0.36)).toBeCloseTo(0.0, 2);
    expect(physics.sampleGroundY(100, 0, -2.0, 0.36)).toBeCloseTo(-2.25, 2);
    expect(physics.sampleGroundY(110, 0, -4.4, 0.36)).toBeCloseTo(-4.5, 2);
  });
});

describe('StrikeSystem Cooldown & CampusAudioSystem Pre-Unlock Queueing', () => {
  it('enforces 0.38s StrikeSystem cooldown, hits props safely, and applies zero NPC damage', () => {
    const bus = new EventBus();
    const registry = new CampusRegistry(bus);
    const scene = new THREE.Scene();
    const physics = new PhysicsCollider(registry, bus);
    const uniforms = createGlobalArtUniforms();
    const player = new PlayerController(scene, physics, registry, bus, uniforms, { x: 0, y: 0, z: 0 }, 0);
    const audio = new CampusAudioSystem(bus);

    registry.registerStrikeableProp({
      id: 'unit_crate_1',
      zone: 'library_central',
      position: { x: 0, y: 0, z: -1.1 },
      yawRad: 0,
      archetype: 'crate',
      radius: 0.45,
      height: 0.9,
      respawnSeconds: 10,
    });

    const hitPropIds: string[] = [];
    const courtesyEmotes: string[] = [];
    bus.on('npc:courtesy_emote', (e) => courtesyEmotes.push(e.npcId));

    const strike = new StrikeSystem(
      scene,
      player,
      registry,
      bus,
      {
        triggerPropHit: (id) => {
          hitPropIds.push(id);
          return true;
        },
      },
      {
        getNpcPositions: () => [{ id: 'npc_unit_1', x: 0.4, y: 0, z: -1.0 }],
      },
      audio
    );

    strike.triggerStrike();
    expect(hitPropIds).toEqual(['unit_crate_1']);
    expect(courtesyEmotes).toEqual(['npc_unit_1']);
    expect(strike.getLastResult().npcDamageApplied).toBe(0);
    expect(strike.getLastResult().nearbyNpcIds).toEqual(['npc_unit_1']);

    // Second strike within 0.38s cooldown is ignored
    strike.update(0.2);
    strike.triggerStrike();
    expect(hitPropIds).toHaveLength(1);

    // After cooldown expires (>= 0.38s), strike fires again
    strike.update(0.25);
    strike.triggerStrike();
    expect(hitPropIds).toHaveLength(2);
    expect(strike.getLastResult().npcDamageApplied).toBe(0);

    strike.dispose();
    audio.dispose();
    player.dispose();
    physics.dispose();
  });

  it('queues pre-unlock 12:00/18:00 broadcast and flushes synthesis on AudioContext unlock', () => {
    const oscStarts = vi.fn();
    class MockAudioContext {
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {};
      createGain() {
        return {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: oscStarts,
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
    }

    vi.stubGlobal('AudioContext', MockAudioContext);
    try {
      const bus = new EventBus();
      const audio = new CampusAudioSystem(bus);

      // Broadcast fires before user gesture unlocks AudioContext
      bus.emit('broadcast:trigger', { id: 'noon_chime', day: 1, minutes: 720 });
      expect(oscStarts).not.toHaveBeenCalled();
      expect(audio.getState()).toMatchObject({
        unlocked: false,
        isPlaying: true,
        activeBroadcastId: 'noon_chime',
        triggerCount: 1,
      });

      // First unlock flushes queued noon_chime melody
      audio.unlock();
      expect(audio.getState().unlocked).toBe(true);
      expect(oscStarts).toHaveBeenCalled();

      // Elapsed broadcast clears isPlaying cleanly
      audio.update(15.0);
      expect(audio.getState().isPlaying).toBe(false);
      expect(audio.getState().activeBroadcastId).toBeNull();

      audio.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
