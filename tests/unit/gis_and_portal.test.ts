import { describe, expect, it } from 'vitest';
import * as mapData from '../../src/data/campusMapData';
import type {
  BuildingSpec,
  FoliageZoneSpec,
  GarageRampSpec,
  GateBarrierSpec,
  PortalSpec,
  RoadSpec,
  WaterSpec,
} from '../../src/types/campus';

function findArrayExport<T>(mod: Record<string, unknown>, predicate: (item: unknown) => boolean): T[] {
  for (const val of Object.values(mod)) {
    if (Array.isArray(val) && val.length > 0 && predicate(val[0])) {
      return val as T[];
    }
  }
  return [];
}

function pointInPolygonXZ(x: number, z: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const zi = polygon[i][1];
    const xj = polygon[j][0];
    const zj = polygon[j][1];

    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

describe('Campus GIS Data & Library Portal Geometry', () => {
  const modRecord = mapData as Record<string, unknown>;

  const buildings = findArrayExport<BuildingSpec>(
    modRecord,
    (x) => typeof x === 'object' && x !== null && 'stylePreset' in x && 'center' in x
  );
  const waters = findArrayExport<WaterSpec>(
    modRecord,
    (x) => typeof x === 'object' && x !== null && 'elevationY' in x && 'kind' in x && !('points' in x)
  );
  const roads = findArrayExport<RoadSpec>(
    modRecord,
    (x) => typeof x === 'object' && x !== null && 'points' in x && 'kind' in x && 'width' in x
  );
  const foliageZones = findArrayExport<FoliageZoneSpec>(
    modRecord,
    (x) => typeof x === 'object' && x !== null && 'species' in x && 'placements' in x
  );
  const garageRamps = findArrayExport<GarageRampSpec>(
    modRecord,
    (x) => typeof x === 'object' && x !== null && 'startTop' in x && 'endBottom' in x
  );
  const gates = findArrayExport<GateBarrierSpec>(
    modRecord,
    (x) => typeof x === 'object' && x !== null && 'armLength' in x && 'triggerRadius' in x
  );

  it('matches reconciled OSM coordinates and eliminates fictional "馨园"', () => {
    expect(buildings.length).toBeGreaterThanOrEqual(30);

    const byId = new Map(buildings.map((b) => [b.id, b]));

    const library = byId.get('LIBRARY');
    expect(library).toBeDefined();
    expect(library!.center.x).toBeCloseTo(236.3, 1);
    expect(library!.center.z).toBeCloseTo(178.3, 1);
    expect(library!.rotationYDeg).toBeCloseTo(-16.5, 1);
    expect(library!.hasEnterableInterior).toBe(true);

    const serviceH1 = byId.get('SERVICE_H1');
    expect(serviceH1).toBeDefined();
    expect(serviceH1!.center.x).toBeCloseTo(222.7, 1);
    expect(serviceH1!.center.z).toBeCloseTo(-87.2, 1);

    const canteen1 = byId.get('CANTEEN_1');
    const canteen2 = byId.get('CANTEEN_2');
    const canteen3 = byId.get('CANTEEN_3');
    expect(canteen1).toBeDefined();
    expect(canteen2).toBeDefined();
    expect(canteen3).toBeDefined();
    expect(canteen1!.center.x).toBeCloseTo(309.9, 1);
    expect(canteen1!.center.z).toBeCloseTo(-141.7, 1);
    expect(canteen2!.center.x).toBeCloseTo(280.1, 1);
    expect(canteen2!.center.z).toBeCloseTo(-52.5, 1);
    expect(canteen3!.center.x).toBeCloseTo(239.5, 1);
    expect(canteen3!.center.z).toBeCloseTo(54.2, 1);

    for (const b of buildings) {
      const text = `${b.id} ${b.nameZh} ${b.nameEn} ${b.aliases.join(' ')}`;
      expect(text).not.toContain('馨园');
    }

    const gym = byId.get('GYMNASIUM');
    expect(gym).toBeDefined();
    expect(gym!.center.x).toBeCloseTo(382.4, 1);
    expect(gym!.center.z).toBeCloseTo(36.6, 1);

    expect(gates.length).toBeGreaterThanOrEqual(7);
    expect(gates.some((g) => g.id === 'GATE_EAST')).toBe(true);
  });

  it('computes LIBRARY_PORTAL.worldCenter from libraryLocalToWorld(-46.5, 0, -34.0) within 0.1m', () => {
    const portal =
      (modRecord.LIBRARY_PORTAL as PortalSpec | undefined) ??
      findArrayExport<PortalSpec>(
        modRecord,
        (x) => typeof x === 'object' && x !== null && 'localDoorOffset' in x && 'worldCenter' in x
      ).find((p) => p.buildingId === 'LIBRARY');

    expect(portal).toBeDefined();

    const fn = modRecord.libraryLocalToWorld as
      | ((lx: number, ly: number, lz: number) => { x: number; y: number; z: number })
      | undefined;
    expect(typeof fn).toBe('function');

    const computed = fn!(-46.5, 0, -34.0);
    expect(Math.hypot(portal!.worldCenter.x - computed.x, portal!.worldCenter.z - computed.z)).toBeLessThan(0.1);
    expect(Math.abs(portal!.worldCenter.y - computed.y)).toBeLessThan(0.1);
    expect(portal!.worldCenter.x).toBeCloseTo(201.37, 1);
    expect(portal!.worldCenter.z).toBeCloseTo(132.49, 1);
  });

  it('keeps default spawn (135, 0, 200) and Fountain Plaza (180.6, 200) outside lake_n water polygon', () => {
    const lakeN = waters.find(
      (w) => w.id === 'lake_n' || (w.kind === 'lake' && w.id.toLowerCase().includes('north'))
    );
    expect(lakeN).toBeDefined();
    expect(lakeN!.polygon?.length ?? 0).toBeGreaterThanOrEqual(3);

    const lakePoly = lakeN!.polygon!;
    expect(pointInPolygonXZ(135.0, 200.0, lakePoly)).toBe(false);
    expect(pointInPolygonXZ(180.6, 200.0, lakePoly)).toBe(false);
    expect(pointInPolygonXZ(198.5, 125.0, lakePoly)).toBe(false);
    expect(pointInPolygonXZ(201.37, 132.49, lakePoly)).toBe(false);

    // Also verify default spawn and Fountain Plaza do not fall inside ANY lake/pond polygon
    for (const w of waters) {
      if (w.polygon && w.polygon.length >= 3) {
        expect(pointInPolygonXZ(135.0, 200.0, w.polygon), `Spawn inside ${w.id}`).toBe(false);
        expect(pointInPolygonXZ(180.6, 200.0, w.polygon), `Fountain Plaza inside ${w.id}`).toBe(false);
      }
    }
  });

  it('meets required foliage, underground garage ramp, and bridge counts', () => {
    let willowCount = 0;
    let sakuraCount = 0;
    for (const zone of foliageZones) {
      if (zone.species === 'willow') willowCount += zone.placements.length;
      if (zone.species === 'sakura') sakuraCount += zone.placements.length;
    }

    const bridgeCount = roads.filter((r) => r.kind === 'bridge').length;
    const rampCount = garageRamps.filter((r) => !r.isTunnel).length;

    expect(willowCount).toBeGreaterThanOrEqual(50);
    expect(sakuraCount).toBeGreaterThanOrEqual(50);
    expect(rampCount).toBeGreaterThanOrEqual(5);
    expect(bridgeCount).toBeGreaterThanOrEqual(15);
  });
});
