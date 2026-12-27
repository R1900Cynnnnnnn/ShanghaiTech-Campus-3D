import * as THREE from 'three';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  FoliageSystem,
  type GlobalArtUniforms,
  type GrassSurfaceConfig,
} from '../engine';
import {
  CAMPUS_BRIDGES,
  CAMPUS_BUILDINGS,
  CAMPUS_FLOWERBEDS,
  CAMPUS_FOLIAGE_ZONES,
  CAMPUS_GARAGE_RAMPS,
  CAMPUS_GATES,
  CAMPUS_ROADS,
  CAMPUS_STRIKEABLE_PROPS,
  CAMPUS_TURF_QUADS,
  CAMPUS_WATERS,
  degToRad,
  FOUNTAIN_PLAZA_CENTER,
  FOUNTAIN_PLAZA_RADIUS,
  GREAT_LAWN_POLYGON,
  inferCampusZone,
  LIBRARY_PORTAL,
  libraryWorldToLocal,
  STREET_LAMP_POSITIONS,
} from '../data/campusMapData';
import {
  CollisionLayer,
  type GateDebugSnapshot,
  type QualityTier,
  type TimeOfDayState,
  type Vec3,
  type WorldSceneSummarySnapshot,
} from '../types/campus';
import { BuildingBuilder } from './BuildingBuilder';
import { GateBarrierSystem } from './GateBarrierSystem';
import { LibraryInteriorBuilder } from './LibraryInteriorBuilder';
import { PropSpawner } from './PropSpawner';
import { RoadGarageBuilder } from './RoadGarageBuilder';
import { WaterwayBuilder } from './WaterwayBuilder';

export interface CampusWorldBuilderOptions {
  tier?: QualityTier;
  isSoftwareRenderer?: boolean;
  camera?: THREE.PerspectiveCamera;
}

function makeOrientedRectPoly(
  cx: number,
  cz: number,
  halfW: number,
  halfD: number,
  yawRad: number
): Array<[number, number]> {
  const cosT = Math.cos(yawRad);
  const sinT = Math.sin(yawRad);
  const corners: Array<[number, number]> = [
    [-halfW, -halfD],
    [halfW, -halfD],
    [halfW, halfD],
    [-halfW, halfD],
  ];
  return corners.map(([lx, lz]) => [
    cx + lx * cosT + lz * sinT,
    cz - lx * sinT + lz * cosT,
  ]);
}

function buildGrassSurfaceConfig(): GrassSurfaceConfig {
  const turfPolygons: Array<Array<[number, number]>> = [GREAT_LAWN_POLYGON];
  const exclusionPolygons: Array<Array<[number, number]>> = [];
  const exclusionRects: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [
    {
      minX: FOUNTAIN_PLAZA_CENTER.x - FOUNTAIN_PLAZA_RADIUS - 0.8,
      maxX: FOUNTAIN_PLAZA_CENTER.x + FOUNTAIN_PLAZA_RADIUS + 0.8,
      minZ: FOUNTAIN_PLAZA_CENTER.z - FOUNTAIN_PLAZA_RADIUS - 0.8,
      maxZ: FOUNTAIN_PLAZA_CENTER.z + FOUNTAIN_PLAZA_RADIUS + 0.8,
    },
  ];

  for (const quad of CAMPUS_TURF_QUADS) {
    if (quad.kind === 'lawn') {
      turfPolygons.push(quad.polygon);
    } else {
      exclusionPolygons.push(quad.polygon);
    }
  }

  // Exclude all water bodies & canal corridors
  for (const w of CAMPUS_WATERS) {
    if (w.polygon && w.polygon.length >= 3) {
      exclusionPolygons.push(w.polygon);
    } else if (w.polyline && w.polyline.length >= 2) {
      const halfW = (w.width ?? 10) * 0.5 + 1.2;
      for (let i = 0; i < w.polyline.length - 1; i++) {
        const [ax, az] = w.polyline[i];
        const [bx, bz] = w.polyline[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const yaw = Math.atan2(-dz, dx);
        exclusionPolygons.push(
          makeOrientedRectPoly((ax + bx) * 0.5, (az + bz) * 0.5, len * 0.5 + 1.0, halfW, yaw)
        );
      }
    }
  }

  // Exclude all roads, pedestrian paths & bridges
  for (const road of CAMPUS_ROADS) {
    const halfW = road.width * 0.5 + 0.7;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, az] = road.points[i];
      const [bx, bz] = road.points[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const yaw = Math.atan2(-dz, dx);
      exclusionPolygons.push(
        makeOrientedRectPoly((ax + bx) * 0.5, (az + bz) * 0.5, len * 0.5 + 0.5, halfW, yaw)
      );
    }
  }

  // Exclude building footprints (except elevated warm galleries) & flowerbeds
  for (const b of CAMPUS_BUILDINGS) {
    if (b.stylePreset === 'gallery_canopy') continue;
    if (b.polygon && b.polygon.length >= 3) {
      exclusionPolygons.push(b.polygon);
    } else {
      exclusionPolygons.push(
        makeOrientedRectPoly(
          b.center.x,
          b.center.z,
          b.size[0] * 0.5 + 1.0,
          b.size[1] * 0.5 + 1.0,
          degToRad(b.rotationYDeg)
        )
      );
    }
  }

  for (const fb of CAMPUS_FLOWERBEDS) {
    exclusionPolygons.push(
      makeOrientedRectPoly(
        fb.center.x,
        fb.center.z,
        fb.width * 0.5 + 0.25,
        fb.depth * 0.5 + 0.25,
        degToRad(fb.rotationYDeg)
      )
    );
  }

  for (const r of CAMPUS_GARAGE_RAMPS) {
    const dx = r.endBottom.x - r.startTop.x;
    const dz = r.endBottom.z - r.startTop.z;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    exclusionPolygons.push(
      makeOrientedRectPoly(
        (r.startTop.x + r.endBottom.x) * 0.5,
        (r.startTop.z + r.endBottom.z) * 0.5,
        len * 0.5 + 1.0,
        r.width * 0.5 + 1.2,
        yaw
      )
    );
  }

  return { turfPolygons, exclusionPolygons, exclusionRects };
}

export class CampusWorldBuilder {
  private readonly worldRoot = new THREE.Group();
  private readonly buildingBuilder: BuildingBuilder;
  private readonly libraryInteriorBuilder: LibraryInteriorBuilder;
  private readonly waterwayBuilder: WaterwayBuilder;
  private readonly roadGarageBuilder: RoadGarageBuilder;
  private readonly gateBarrierSystem: GateBarrierSystem;
  private readonly propSpawner: PropSpawner;
  private readonly foliageSystem: FoliageSystem;
  private readonly ownsFoliageSystem: boolean;

  private readonly unsubscribers: Array<() => void> = [];
  private built = false;
  private elapsed = 0;
  private qualityTier: QualityTier;
  private isSoftwareRenderer: boolean;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly registry: CampusRegistry,
    private readonly uniforms: GlobalArtUniforms,
    foliageSystem?: FoliageSystem,
    options: CampusWorldBuilderOptions = {}
  ) {
    this.qualityTier = options.tier ?? 'balanced';
    this.isSoftwareRenderer = options.isSoftwareRenderer ?? false;
    this.worldRoot.name = 'ShanghaiTechCampusWorld';
    this.buildingBuilder = new BuildingBuilder(this.registry, this.uniforms);
    this.libraryInteriorBuilder = new LibraryInteriorBuilder(this.registry, this.uniforms);
    this.waterwayBuilder = new WaterwayBuilder(this.registry, this.uniforms);
    this.roadGarageBuilder = new RoadGarageBuilder(this.registry, this.uniforms);
    this.gateBarrierSystem = new GateBarrierSystem(this.registry, this.uniforms);
    this.propSpawner = new PropSpawner(this.registry, this.uniforms);

    if (foliageSystem) {
      this.foliageSystem = foliageSystem;
      this.ownsFoliageSystem = false;
    } else {
      this.foliageSystem = new FoliageSystem(this.scene, this.uniforms);
      this.ownsFoliageSystem = true;
    }
  }

  build(): THREE.Group {
    if (this.built) return this.worldRoot;
    this.built = true;

    // Seed canonical map data if registry wasn't pre-seeded
    if (this.registry.getBuildings().length === 0) {
      for (const b of CAMPUS_BUILDINGS) {
        this.registry.registerBuilding(b);
      }
    }
    if (this.registry.getStrikeableProps().length === 0) {
      for (const p of CAMPUS_STRIKEABLE_PROPS) {
        this.registry.registerStrikeableProp(p);
      }
    }

    // Build all world subsystems
    this.worldRoot.add(this.roadGarageBuilder.build(CAMPUS_ROADS, CAMPUS_GARAGE_RAMPS, STREET_LAMP_POSITIONS));
    this.worldRoot.add(
      this.waterwayBuilder.build(CAMPUS_WATERS, {
        scene: this.scene,
        tier: this.qualityTier,
        isSoftwareRenderer: this.isSoftwareRenderer,
      })
    );
    this.worldRoot.add(this.buildingBuilder.build(this.registry.getBuildings()));
    this.worldRoot.add(this.libraryInteriorBuilder.build());
    this.worldRoot.add(this.gateBarrierSystem.build(CAMPUS_GATES));
    this.worldRoot.add(this.propSpawner.build(this.registry.getStrikeableProps()));

    this.foliageSystem.setIsSoftwareRenderer(this.isSoftwareRenderer);
    this.foliageSystem.setGrassSurfaces(buildGrassSurfaceConfig());
    this.foliageSystem.build(CAMPUS_FOLIAGE_ZONES, this.qualityTier);
    this.registerTreeTrunkColliders();
    this.scene.add(this.worldRoot);

    // Subscribe to dynamic plugin additions
    const bus = this.registry.eventBus;
    this.unsubscribers.push(
      bus.on('registry:building_added', (spec) => {
        this.buildingBuilder.addBuilding(spec);
      }),
      bus.on('registry:prop_added', (spec) => {
        this.propSpawner.addProp(spec);
      })
    );

    return this.worldRoot;
  }

  private registerTreeTrunkColliders(): void {
    const getTrunks = (
      this.foliageSystem as unknown as {
        getTrunkPlacements?: () => ReadonlyArray<{ x: number; z: number; radius: number }>;
      }
    ).getTrunkPlacements;
    if (typeof getTrunks !== 'function') return;

    const trunks = getTrunks.call(this.foliageSystem);
    for (let i = 0; i < trunks.length; i++) {
      const t = trunks[i];
      // Keep GATE_EAST roadway, Library portal approach, and all 22 bridge decks 100% unobstructed
      if (t.x >= 443 && t.x <= 497 && Math.abs(t.z - -229.4) <= 6.5) continue;
      if (Math.hypot(t.x - LIBRARY_PORTAL.worldCenter.x, t.z - LIBRARY_PORTAL.worldCenter.z) <= 5.5) continue;
      let onBridge = false;
      for (let b = 0; b < CAMPUS_BRIDGES.length; b++) {
        const br = CAMPUS_BRIDGES[b];
        const yaw = degToRad(br.rotationYDeg);
        const cosB = Math.cos(yaw);
        const sinB = Math.sin(yaw);
        const dx = t.x - br.center.x;
        const dz = t.z - br.center.z;
        const lx = dx * cosB - dz * sinB;
        const lz = dx * sinB + dz * cosB;
        if (Math.abs(lx) <= br.length * 0.5 + 2.5 && Math.abs(lz) <= br.width * 0.5 + 1.0) {
          onBridge = true;
          break;
        }
      }
      if (onBridge) continue;

      const halfR = Math.max(0.18, Math.min(0.36, t.radius));
      this.registry.registerCollider({
        id: `col_tree_trunk_${i}`,
        zone: inferCampusZone(t.x, t.z),
        center: { x: t.x, y: 1.4, z: t.z },
        halfExtents: { x: halfR, y: 1.4, z: halfR },
        yawRad: 0,
        layer: CollisionLayer.STRIKEABLE_PROP,
      });
    }
  }

  setQualityState(tier: QualityTier, isSoftwareRenderer = this.isSoftwareRenderer): void {
    this.qualityTier = tier;
    this.isSoftwareRenderer = isSoftwareRenderer;
    this.waterwayBuilder.setQualityState(tier, isSoftwareRenderer);
    this.foliageSystem.setIsSoftwareRenderer(isSoftwareRenderer);
  }

  setQualityTier(tier: QualityTier): void {
    this.setQualityState(tier, this.isSoftwareRenderer);
  }

  setIsSoftwareRenderer(isSoftwareRenderer: boolean): void {
    this.setQualityState(this.qualityTier, isSoftwareRenderer);
  }

  resize(width: number, height: number): void {
    this.waterwayBuilder.setSize(width, height);
  }

  update(
    dt: number,
    timeState: TimeOfDayState,
    playerPos: Vec3,
    npcPositions: readonly Vec3[] = [],
    qualityTier?: QualityTier,
    _camera?: THREE.PerspectiveCamera
  ): void {
    this.elapsed += dt;
    if (qualityTier && qualityTier !== this.qualityTier) {
      this.setQualityState(qualityTier, this.isSoftwareRenderer);
    }
    const inLib = this.isInLibraryInterior(playerPos);
    this.libraryInteriorBuilder.update(dt, timeState, playerPos, inLib, npcPositions);
    this.waterwayBuilder.update(dt, timeState);
    this.roadGarageBuilder.update(dt, timeState, playerPos);
    this.gateBarrierSystem.update(dt, playerPos, npcPositions);
    this.propSpawner.update(dt);
    if (this.ownsFoliageSystem) {
      this.foliageSystem.update(this.elapsed, playerPos, this.qualityTier, this.isSoftwareRenderer);
    }
  }

  isInLibraryInterior(pos: Vec3): boolean {
    if (pos.y < -0.5 || pos.y > 9.0) return false;
    const local = libraryWorldToLocal(pos.x, pos.y, pos.z);
    const inMainHall =
      local.x >= -28.2 && local.x <= 28.2 && local.z >= -42.2 && local.z <= -1.8;
    const inVestibule =
      local.x >= -46.7 && local.x <= -28.0 && local.z >= -39.2 && local.z <= -20.8;
    return inMainHall || inVestibule;
  }

  getGateStates(): GateDebugSnapshot[] {
    return this.gateBarrierSystem.getGateStates();
  }

  getWorldSummary(): WorldSceneSummarySnapshot {
    const foliageCounts = this.foliageSystem.getCounts();
    return {
      willowCount: foliageCounts.willowCount,
      sakuraCount: foliageCounts.sakuraCount,
      camphorCount: foliageCounts.camphorCount,
      grassCount: foliageCounts.grassCount,
      garageRampCount: this.roadGarageBuilder.getGarageRampCount(),
      bridgeCount: this.roadGarageBuilder.getBridgeCount(),
      libraryInteriorVisible: this.libraryInteriorBuilder.isVisible(),
    };
  }

  triggerPropHit(propId: string): boolean {
    return this.propSpawner.triggerHit(propId);
  }

  getPropHitState(propId: string): { hitCount: number; broken: boolean; cooldownRemaining: number } | undefined {
    return this.propSpawner.getPropHitState(propId);
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;

    this.buildingBuilder.dispose();
    this.libraryInteriorBuilder.dispose();
    this.waterwayBuilder.dispose();
    this.roadGarageBuilder.dispose();
    this.gateBarrierSystem.dispose();
    this.propSpawner.dispose();
    if (this.ownsFoliageSystem) {
      this.foliageSystem.dispose();
    }
    this.scene.remove(this.worldRoot);
  }
}
