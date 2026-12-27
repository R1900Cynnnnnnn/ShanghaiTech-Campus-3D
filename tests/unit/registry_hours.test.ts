import { describe, expect, it, vi } from 'vitest';
import { CampusRegistry } from '../../src/core/CampusRegistry';
import { EventBus } from '../../src/core/EventBus';
import type {
  CampusPlugin,
  DigitalAvatarDescriptor,
  NavNode,
  OpeningHoursRule,
} from '../../src/types/campus';

function hhmm(h: number, m: number): number {
  return h * 60 + m;
}

function seedCanonicalOpeningHours(registry: CampusRegistry): void {
  const rules: OpeningHoursRule[] = [
    { id: 'library', mode: 'daily_ranges', ranges: [{ start: '07:30', end: '23:00' }], closingSoonMinutes: 15 },
    {
      id: 'canteen_1',
      mode: 'daily_ranges',
      ranges: [
        { start: '07:00', end: '09:00' },
        { start: '11:00', end: '13:00' },
        { start: '17:00', end: '19:00' },
      ],
    },
    {
      id: 'canteen_2',
      mode: 'daily_ranges',
      ranges: [
        { start: '07:00', end: '09:00' },
        { start: '11:00', end: '13:00' },
        { start: '17:00', end: '19:00' },
      ],
    },
    {
      id: 'canteen_3',
      mode: 'daily_ranges',
      ranges: [
        { start: '07:00', end: '09:00' },
        { start: '11:00', end: '13:00' },
        { start: '17:00', end: '19:00' },
      ],
    },
    { id: 'family_mart', mode: 'always', ranges: [] },
    { id: 'service_center', mode: 'weekday_only', ranges: [{ start: '08:00', end: '17:00' }] },
    { id: 'garage', mode: 'daily_ranges', ranges: [{ start: '17:00', end: '09:00' }], closingSoonMinutes: 15 },
  ];
  for (const rule of rules) {
    registry.registerOpeningHours(rule);
  }
}

function seedBaseNavNodes(registry: CampusRegistry): void {
  const nodes: NavNode[] = [
    { id: 'DORM_01_COURT', type: 'DORM_COURTYARD', position: [332, 0, -169], radius: 4 },
    { id: 'LIB_PLAZA', type: 'PLAZA', position: [198.5, 0, 125], radius: 6 },
    { id: 'SIST_1_PLAZA', type: 'PLAZA', position: [69.6, 0, -40], radius: 5 },
  ];
  for (const n of nodes) {
    registry.registerNavNode(n);
  }
}

function makeAvatar(overrides: Partial<DigitalAvatarDescriptor> = {}): DigitalAvatarDescriptor {
  return {
    schemaVersion: '1.0',
    avatarId: 'stu_test_01',
    displayName: '测试学生',
    school: 'SIST',
    bioLine: 'Exploring ShanghaiTech Zhangjiang Campus',
    modelType: 'procedural_anime',
    homeDormNodeId: 'DORM_01_COURT',
    preferredPoiNodeIds: ['LIB_PLAZA', 'SIST_1_PLAZA'],
    schedulePreset: 'ACADEMIC_OWL',
    appearance: {
      heightScale: 1.0,
      hairStyle: 'short',
      hairColor: '#1f2937',
      outfitStyle: 'hoodie',
      primaryColor: '#a6192e',
      accentColor: '#f5f2eb',
      accessory: 'glasses',
    },
    ...overrides,
  };
}

describe('CampusRegistry Opening Hours & FacilityStatus', () => {
  it('evaluates library 07:30-23:00 open, closing_soon, and closed states', () => {
    const registry = new CampusRegistry();
    seedCanonicalOpeningHours(registry);

    expect(registry.getFacilityStatus('library', hhmm(7, 29), 1).isOpen).toBe(false);
    expect(registry.getFacilityStatus('library', hhmm(7, 30), 1)).toMatchObject({
      isOpen: true,
      statusCode: 'open',
    });
    expect(registry.getFacilityStatus('library', hhmm(22, 50), 1)).toMatchObject({
      isOpen: true,
      statusCode: 'closing_soon',
    });
    expect(registry.getFacilityStatus('library', hhmm(23, 0), 1)).toMatchObject({
      isOpen: false,
      statusCode: 'closed',
    });
    expect(registry.getFacilityStatus('library', hhmm(23, 30), 0).isOpen).toBe(false);
  });

  it('evaluates canteen_1..3 breakfast, lunch, dinner windows and off-hours', () => {
    const registry = new CampusRegistry();
    seedCanonicalOpeningHours(registry);

    for (const id of ['canteen_1', 'canteen_2', 'canteen_3']) {
      expect(registry.getFacilityStatus(id, hhmm(7, 30), 1).isOpen).toBe(true);
      expect(registry.getFacilityStatus(id, hhmm(10, 0), 1).isOpen).toBe(false);
      expect(registry.getFacilityStatus(id, hhmm(12, 0), 1).isOpen).toBe(true);
      expect(registry.getFacilityStatus(id, hhmm(15, 0), 1).isOpen).toBe(false);
      expect(registry.getFacilityStatus(id, hhmm(18, 0), 1).isOpen).toBe(true);
      expect(registry.getFacilityStatus(id, hhmm(21, 30), 1).isOpen).toBe(false);
    }
  });

  it('evaluates family_mart 24h always open', () => {
    const registry = new CampusRegistry();
    seedCanonicalOpeningHours(registry);

    for (const day of [0, 1, 5, 6]) {
      for (const mins of [hhmm(0, 0), hhmm(3, 30), hhmm(12, 0), hhmm(23, 59)]) {
        const status = registry.getFacilityStatus('family_mart', mins, day);
        expect(status.isOpen).toBe(true);
        expect(status.statusCode).toBe('open');
      }
    }
  });

  it('evaluates service_center Mon-Fri 08:00-17:00 vs weekend closed', () => {
    const registry = new CampusRegistry();
    seedCanonicalOpeningHours(registry);

    // Monday..Friday (1..5) open at 10:00, closed at 18:00
    for (const dow of [1, 2, 3, 4, 5]) {
      expect(registry.getFacilityStatus('service_center', hhmm(10, 0), dow).isOpen).toBe(true);
      expect(registry.getFacilityStatus('service_center', hhmm(7, 50), dow).isOpen).toBe(false);
      expect(registry.getFacilityStatus('service_center', hhmm(18, 0), dow).isOpen).toBe(false);
    }
    // Sunday (0) & Saturday (6) closed all day
    expect(registry.getFacilityStatus('service_center', hhmm(10, 0), 0).isOpen).toBe(false);
    expect(registry.getFacilityStatus('service_center', hhmm(10, 0), 6).isOpen).toBe(false);
  });

  it('evaluates garage overnight wrap 17:00-09:00 across midnight', () => {
    const registry = new CampusRegistry();
    seedCanonicalOpeningHours(registry);

    expect(registry.getFacilityStatus('garage', hhmm(17, 0), 1).isOpen).toBe(true);
    expect(registry.getFacilityStatus('garage', hhmm(23, 30), 1).isOpen).toBe(true);
    expect(registry.getFacilityStatus('garage', hhmm(2, 15), 2).isOpen).toBe(true);
    expect(registry.getFacilityStatus('garage', hhmm(8, 30), 2).isOpen).toBe(true);
    expect(registry.getFacilityStatus('garage', hhmm(8, 50), 2).statusCode).toBe('closing_soon');
    expect(registry.getFacilityStatus('garage', hhmm(9, 0), 2).isOpen).toBe(false);
    expect(registry.getFacilityStatus('garage', hhmm(12, 0), 2).isOpen).toBe(false);
    expect(registry.getFacilityStatus('garage', hhmm(16, 59), 2).isOpen).toBe(false);
  });

  it('verifies campusContent.ts canonical opening hours rules match registry contract', async () => {
    const contentMod = await import('../../src/data/campusContent');
    const registry = new CampusRegistry();

    const rulesArray = Object.values(contentMod).find(
      (v): v is OpeningHoursRule[] =>
        Array.isArray(v) && v.length >= 11 && typeof v[0]?.mode === 'string' && 'ranges' in v[0]
    );
    const seedFn = Object.values(contentMod).find(
      (v): v is (r: CampusRegistry) => void => typeof v === 'function'
    );

    if (rulesArray) {
      for (const r of rulesArray) registry.registerOpeningHours(r);
    } else if (seedFn) {
      seedFn(registry);
    } else {
      throw new Error('campusContent.ts did not export opening hours rules or registration helper');
    }

    for (const id of [
      'library',
      'canteen_1',
      'canteen_2',
      'canteen_3',
      'family_mart',
      'service_center',
      'gym',
      'dorm_gate',
      'gate_east',
      'garage',
      'schools_teach',
    ]) {
      expect(registry.getOpeningHoursRule(id), `Missing OpeningHoursRule "${id}"`).toBeDefined();
    }

    expect(registry.getFacilityStatus('library', hhmm(9, 0), 1).isOpen).toBe(true);
    expect(registry.getFacilityStatus('library', hhmm(23, 30), 1).isOpen).toBe(false);
    expect(registry.getFacilityStatus('family_mart', hhmm(3, 0), 0).isOpen).toBe(true);
    expect(registry.getFacilityStatus('service_center', hhmm(10, 0), 0).isOpen).toBe(false);
    expect(registry.getFacilityStatus('garage', hhmm(2, 0), 1).isOpen).toBe(true);
    expect(registry.getFacilityStatus('garage', hhmm(12, 0), 1).isOpen).toBe(false);
  });
});

describe('CampusRegistry DigitalAvatar validation & fallback', () => {
  it('rejects invalid descriptors and clamps/falls back safely without crashing', () => {
    const bus = new EventBus();
    const registry = new CampusRegistry(bus);
    seedBaseNavNodes(registry);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // Invalid schemaVersion & empty fields
    const invalidRes = registry.registerAvatar({
      ...makeAvatar(),
      schemaVersion: '2.0' as '1.0',
      avatarId: ' ',
      displayName: '',
    });
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.errors?.length).toBeGreaterThanOrEqual(3);

    // Valid avatar with unknown NavNodes + out-of-range heightScale + long bioLine
    let emittedAvatar: DigitalAvatarDescriptor | null = null;
    bus.on('avatar:registered', (d) => {
      emittedAvatar = d;
    });

    const fallbackRes = registry.registerAvatar(
      makeAvatar({
        avatarId: 'stu_fallback',
        bioLine: 'A'.repeat(80),
        homeDormNodeId: 'NON_EXISTENT_DORM',
        preferredPoiNodeIds: ['NON_EXISTENT_POI', 'SIST_1_PLAZA'],
        appearance: {
          heightScale: 1.5,
          hairStyle: 'bob',
          hairColor: '#333333',
          outfitStyle: 'casual',
          primaryColor: '#ffffff',
          accentColor: '#a6192e',
        },
      })
    );

    expect(fallbackRes).toEqual({ ok: true });
    expect(warnSpy).toHaveBeenCalled();
    expect(emittedAvatar).not.toBeNull();
    expect(emittedAvatar!.homeDormNodeId).toBe('DORM_01_COURT');
    expect(emittedAvatar!.preferredPoiNodeIds).toEqual(['LIB_PLAZA', 'SIST_1_PLAZA']);
    expect(emittedAvatar!.appearance.heightScale).toBe(1.1);
    expect(emittedAvatar!.bioLine.length).toBeLessThanOrEqual(48);

    // Empty preferredPoiNodeIds falls back to ['LIB_PLAZA']
    const emptyPoiRes = registry.registerAvatar(
      makeAvatar({
        avatarId: 'stu_empty_poi',
        preferredPoiNodeIds: [],
        appearance: {
          ...makeAvatar().appearance,
          heightScale: 0.4,
        },
      })
    );
    expect(emptyPoiRes.ok).toBe(true);
    const stored = registry.getAvatars().find((a) => a.avatarId === 'stu_empty_poi');
    expect(stored?.preferredPoiNodeIds).toEqual(['LIB_PLAZA']);
    expect(stored?.appearance.heightScale).toBe(0.9);

    warnSpy.mockRestore();
  });
});

describe('CampusRegistry Plugin Extensibility', () => {
  it('registers plugins idempotently and rolls back failed registrations', () => {
    const registry = new CampusRegistry();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const samplePlugin: CampusPlugin = {
      id: 'unit-test-plugin',
      version: '1.0.0',
      register(reg) {
        reg.registerAvatar(makeAvatar({ avatarId: 'plugin_avatar_01' }));
      },
    };

    registry.usePlugin(samplePlugin);
    registry.usePlugin(samplePlugin); // duplicate should be skipped
    expect(registry.getPlugins()).toEqual(['unit-test-plugin']);
    expect(registry.getAvatars()).toHaveLength(1);

    const brokenPlugin: CampusPlugin = {
      id: 'broken-plugin',
      version: '0.0.1',
      register() {
        throw new Error('boom');
      },
    };
    expect(() => registry.usePlugin(brokenPlugin)).toThrow('boom');
    expect(registry.getPlugins()).not.toContain('broken-plugin');

    warnSpy.mockRestore();
  });

  it('registers exampleExpansionPlugin adding building, prop, and student avatar cleanly', async () => {
    const pluginMod = await import('../../src/plugins/exampleExpansionPlugin');
    const plugin: CampusPlugin | undefined =
      (pluginMod as { exampleExpansionPlugin?: CampusPlugin; default?: CampusPlugin })
        .exampleExpansionPlugin ??
      (pluginMod as { default?: CampusPlugin }).default;

    expect(plugin).toBeDefined();
    const registry = new CampusRegistry();
    seedBaseNavNodes(registry);

    registry.usePlugin(plugin!);

    expect(registry.getPlugins()).toContain(plugin!.id);
    expect(registry.getBuildings().length).toBeGreaterThanOrEqual(1);
    expect(registry.getStrikeableProps().length).toBeGreaterThanOrEqual(1);
    expect(registry.getAvatars().length).toBeGreaterThanOrEqual(1);
  });
});
