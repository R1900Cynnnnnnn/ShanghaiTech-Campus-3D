import type {
  BuildingSpec,
  CampusContentRegistry,
  CampusPlugin,
  DigitalAvatarDescriptor,
  LandmarkContent,
  OpeningHoursRule,
  StrikeablePropSpec,
} from '../types/campus';

const SPRING_BOOTH_HOURS: OpeningHoursRule = {
  id: 'spring_booth',
  mode: 'daily_ranges',
  ranges: [{ start: '08:30', end: '20:30' }],
  closingSoonMinutes: 15,
  closedLabel: '展亭已闭亭 (08:30–20:30)',
};

const SPRING_BOOTH_BUILDING: BuildingSpec = {
  id: 'SPRING_BOOTH',
  nameZh: '上科大春日社团展亭',
  nameEn: 'Spring Campus Pop-Up Pavilion',
  aliases: ['春日展亭', 'Spring Booth', '社团快闪亭'],
  category: 'landmark',
  zone: 'library_central',
  center: { x: 112.0, z: 214.0 },
  size: [6.0, 4.5, 4.2],
  rotationYDeg: -16.5,
  stylePreset: 'gallery_canopy',
  entrance: { x: 115.5, z: 214.0 },
  openHoursRuleId: 'spring_booth',
};

const SPRING_BOOTH_LANDMARK: LandmarkContent = {
  id: 'spring_booth',
  code: 'POPUP',
  category: 'landmark',
  iconId: 'tree',
  nameZh: '春日社团展亭',
  nickname: '大草坪快闪亭',
  tagLine: '春日草坪社团快闪展亭',
  inspectLines: [
    '由 CampusPlugin 插件零侵入扩展注入的校前大草坪快闪展亭。',
    '轮展 GeekPie 开源作品、SCA 交互装置与樱花季校园摄影精选。',
  ],
  hoursRuleId: 'spring_booth',
  teleportPos: [118.5, 0, 218.0],
  teleportYaw: 0.9,
};

const SPRING_BOOTH_PILLAR: StrikeablePropSpec = {
  id: 'spring_booth_notice_pillar',
  zone: 'library_central',
  position: { x: 116.5, y: 0, z: 214.0 },
  yawRad: 0.25,
  archetype: 'notice_pillar',
  radius: 0.45,
  height: 2.1,
};

const SPRING_BOOTH_AVATAR: DigitalAvatarDescriptor = {
  schemaVersion: '1.0',
  avatarId: 'avatar_plugin_xiaozhang_sist25',
  displayName: '小张 · SIST 25',
  school: 'SIST',
  bioLine: '春日展亭值班志愿者 · 欢迎来草坪打卡',
  modelType: 'procedural_anime',
  homeDormNodeId: 'DORM_01_COURT',
  preferredPoiNodeIds: ['GREAT_LAWN_C', 'LIB_PLAZA', 'SIST_QUAD'],
  schedulePreset: 'RIVERSIDE_WANDERER',
  appearance: {
    heightScale: 1.0,
    hairStyle: 'short',
    hairColor: '#252936',
    outfitStyle: 'hoodie',
    primaryColor: '#A6192E',
    accentColor: '#F5F2EB',
    accessory: 'badge',
  },
};

/**
 * Reference Expansion Plugin demonstrating zero-core-edit campus content & avatar addition.
 */
export const exampleExpansionPlugin: CampusPlugin = {
  id: 'shanghai-tech-spring-booth-demo',
  version: '1.0.0',
  register(registry: CampusContentRegistry): void {
    registry.registerOpeningHours(SPRING_BOOTH_HOURS);
    registry.registerBuilding(SPRING_BOOTH_BUILDING);
    registry.registerLandmarkContent(SPRING_BOOTH_LANDMARK);
    registry.registerStrikeableProp(SPRING_BOOTH_PILLAR);

    registry.registerInteractable({
      id: 'interact_spring_booth_plaque',
      zone: 'library_central',
      position: { x: 116.5, y: 0, z: 214.0 },
      radius: 3.0,
      iconType: 'notice',
      promptLabel: '春日展亭',
      facilityId: 'spring_booth',
      onInteract: (ctx) => {
        const status = registry.getFacilityStatus(
          'spring_booth',
          ctx.worldTimeMinutes,
          ctx.dayOfWeek
        );
        const maybeEventBus = (registry as { eventBus?: { emit: (e: 'inspect:open', p: unknown) => void } }).eventBus;
        maybeEventBus?.emit('inspect:open', {
          title: SPRING_BOOTH_LANDMARK.nameZh,
          iconId: 'notice',
          status,
          lines: [...SPRING_BOOTH_LANDMARK.inspectLines],
          topics: [
            {
              key: 'plugin_tip',
              label: '扩展机制',
              line: '本展亭由 src/plugins/exampleExpansionPlugin.ts 通过 CampusRegistry 动态注册。',
            },
          ],
        });
      },
    });

    registry.registerAvatar(SPRING_BOOTH_AVATAR);
  },
};
