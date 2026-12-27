import type {
  BuildingSpec,
  CampusZoneId,
  FoliagePlacement,
  FoliageZoneSpec,
  GarageRampSpec,
  GateBarrierSpec,
  PortalSpec,
  RoadSpec,
  StrikeablePropSpec,
  Vec2,
  Vec3,
  WaterSpec,
} from '../types/campus';

// ============================================================================
// Coordinate System & Geographic Projection Constants (01_map_gis.md §1)
// ============================================================================

export const CAMPUS_ORIGIN = { lat: 31.179, lon: 121.5898 } as const;
export const M_PER_DEG_LAT = 110872.525;
export const M_PER_DEG_LON = 95325.477;

export const DEFAULT_SPAWN_POSITION: Vec3 = { x: 135.0, y: 0.0, z: 200.0 };
export const DEFAULT_SPAWN_YAW_RAD = -Math.PI * 0.45;

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function latLonToLocal(lat: number, lon: number): Vec2 {
  return {
    x: (lon - CAMPUS_ORIGIN.lon) * M_PER_DEG_LON,
    z: -(lat - CAMPUS_ORIGIN.lat) * M_PER_DEG_LAT,
  };
}

export function localToLatLon(x: number, z: number): { lat: number; lon: number } {
  return {
    lat: CAMPUS_ORIGIN.lat - z / M_PER_DEG_LAT,
    lon: CAMPUS_ORIGIN.lon + x / M_PER_DEG_LON,
  };
}

// ============================================================================
// Library Transform & Portal Helpers (SPEC §5.1, §6.3)
// ============================================================================

export const LIBRARY_CENTER: Vec2 = { x: 236.3, z: 178.3 };
export const LIBRARY_ROTATION_DEG = -16.5;

export function libraryLocalToWorld(lx: number, ly: number, lz: number): Vec3 {
  const theta = degToRad(LIBRARY_ROTATION_DEG);
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  return {
    x: LIBRARY_CENTER.x + lx * cosT + lz * sinT,
    y: ly,
    z: LIBRARY_CENTER.z - lx * sinT + lz * cosT,
  };
}

export function libraryWorldToLocal(wx: number, wy: number, wz: number): Vec3 {
  const theta = degToRad(LIBRARY_ROTATION_DEG);
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const dx = wx - LIBRARY_CENTER.x;
  const dz = wz - LIBRARY_CENTER.z;
  return {
    x: dx * cosT - dz * sinT,
    y: wy,
    z: dx * sinT + dz * cosT,
  };
}

export const LIBRARY_LOCAL_DOOR_OFFSET: Vec3 = { x: -46.5, y: 0, z: -34.0 };

export const LIBRARY_PORTAL: PortalSpec = {
  id: 'PORTAL_LIBRARY_NW',
  buildingId: 'LIBRARY',
  worldCenter: libraryLocalToWorld(
    LIBRARY_LOCAL_DOOR_OFFSET.x,
    LIBRARY_LOCAL_DOOR_OFFSET.y,
    LIBRARY_LOCAL_DOOR_OFFSET.z
  ),
  triggerRadius: 5.0,
  doorYawRad: degToRad(LIBRARY_ROTATION_DEG),
  openHoursRuleId: 'library',
  localDoorOffset: { ...LIBRARY_LOCAL_DOOR_OFFSET },
};

export const LIB_PLAZA_POS: Vec3 = { x: 198.5, y: 0.0, z: 125.0 };
export const FOUNTAIN_PLAZA_CENTER: Vec2 = { x: 180.6, z: 200.0 };
export const FOUNTAIN_PLAZA_RADIUS = 12.0;

export const GREAT_LAWN_POLYGON: Array<[number, number]> = [
  [-77, 282],
  [-41, 217],
  [19, 192],
  [120, 187],
  [149, 211],
  [132, 247],
  [73, 283],
  [-19, 300],
];

export const TRACK_FIELD_SPEC = {
  id: 'TRACK_FIELD',
  center: { x: 512, z: 34 },
  width: 94,
  depth: 146,
  rotationYDeg: 0,
} as const;

export const COURTS_SPEC = {
  id: 'OUTDOOR_COURTS',
  center: { x: 500, z: -115 },
  width: 84,
  depth: 126,
  rotationYDeg: 0,
} as const;

// ============================================================================
// Canonical Campus Buildings (01_map_gis.md §2)
// ============================================================================

export const CAMPUS_BUILDINGS: BuildingSpec[] = [
  // --- SPST (物质科学与技术学院 #1..#8) ---
  {
    id: 'SPST_1',
    nameZh: '物质学院 #1',
    nameEn: 'SPST Building 1',
    aliases: ['SPST', '物质学院', '物质科学与技术学院', 'M楼'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -107.5, z: -130.2 },
    size: [29.5, 86.5, 22.0],
    rotationYDeg: -74.7,
    polygon: [
      [-153.1, -133.0],
      [-137.2, -137.2],
      [-134.3, -126.3],
      [-123.0, -130.1],
      [-124.4, -134.0],
      [-106.4, -138.9],
      [-107.4, -142.1],
      [-96.0, -145.2],
      [-93.8, -138.7],
      [-87.9, -140.1],
      [-88.7, -142.3],
      [-68.0, -148.7],
      [-62.2, -128.4],
      [-82.5, -122.8],
      [-86.7, -134.0],
      [-90.7, -132.7],
      [-87.2, -121.0],
      [-145.4, -104.6],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_2',
    nameZh: '物质学院 #2',
    nameEn: 'SPST Building 2',
    aliases: ['SPST', '物质学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -205.8, z: -101.5 },
    size: [33.1, 92.0, 22.0],
    rotationYDeg: -73.1,
    polygon: [
      [-254.4, -103.3],
      [-245.5, -73.7],
      [-157.0, -99.0],
      [-166.6, -130.7],
      [-208.5, -116.7],
      [-207.2, -112.5],
      [-217.5, -109.4],
      [-218.6, -113.4],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_3',
    nameZh: '物质学院 #3',
    nameEn: 'SPST Building 3',
    aliases: ['SPST', '物质学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -288.6, z: -77.8 },
    size: [65.4, 30.9, 22.0],
    rotationYDeg: -160.6,
    polygon: [
      [-314.2, -52.3],
      [-253.8, -73.6],
      [-262.9, -103.2],
      [-323.6, -81.2],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_4',
    nameZh: '物质学院 #4',
    nameEn: 'SPST Building 4',
    aliases: ['SPST', '物质学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -66.5, z: -65.2 },
    size: [74.9, 29.7, 22.0],
    rotationYDeg: -76.9,
    polygon: [
      [-60.5, -105.0],
      [-43.5, -32.0],
      [-72.5, -25.4],
      [-89.4, -98.3],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_5',
    nameZh: '物质学院 #5',
    nameEn: 'SPST Building 5',
    aliases: ['SPST', '物质学院', '物质学院5号楼'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -120.9, z: -44.4 },
    size: [80.2, 73.4, 22.0],
    rotationYDeg: -156.5,
    polygon: [
      [-142.4, -75.0],
      [-122.1, -80.1],
      [-102.6, -34.4],
      [-76.6, -43.0],
      [-72.5, -25.4],
      [-140.3, 4.0],
      [-150.6, -12.0],
      [-133.5, -23.1],
      [-143.7, -42.2],
    ],
    stylePreset: 'brick_academic',
    entrance: { x: -94.0, z: -13.0 },
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_6',
    nameZh: '物质学院 #6',
    nameEn: 'SPST Building 6',
    aliases: ['SPST', '物质学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -182.9, z: -46.9 },
    size: [93.6, 31.1, 22.0],
    rotationYDeg: -163.6,
    polygon: [
      [-134.9, -45.1],
      [-223.3, -20.3],
      [-232.2, -48.6],
      [-142.4, -75.0],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_7',
    nameZh: '物质学院 #7',
    nameEn: 'SPST Building 7',
    aliases: ['SPST', '物质学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -256.2, z: -12.3 },
    size: [48.6, 79.1, 22.0],
    rotationYDeg: -58.0,
    polygon: [
      [-232.2, -48.6],
      [-236.8, -47.8],
      [-239.1, -51.1],
      [-254.4, -42.1],
      [-245.4, -27.6],
      [-293.8, 2.1],
      [-276.6, 28.7],
      [-219.6, -8.8],
      [-212.5, -11.0],
      [-214.6, -18.7],
      [-222.4, -16.7],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SPST_8',
    nameZh: '物质学院 #8',
    nameEn: 'SPST Building 8',
    aliases: ['SPST', '物质学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -183.0, z: 13.1 },
    size: [30.9, 89.7, 22.0],
    rotationYDeg: -57.3,
    polygon: [
      [-153.3, -23.8],
      [-147.7, -13.9],
      [-150.6, -12.0],
      [-140.3, 4.0],
      [-212.4, 50.3],
      [-229.1, 24.3],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },

  // --- SIST (信息科学与技术学院 #1..#3) ---
  {
    id: 'SIST_1',
    nameZh: '信息学院 #1 (1A/1B/1C)',
    nameEn: 'SIST Building 1',
    aliases: ['SIST', '信息学院', '信息科学与技术学院', 'S楼', 'GeekPie'],
    category: 'academic',
    zone: 'teaching_east',
    center: { x: 69.6, z: -87.1 },
    size: [90.1, 168.2, 22.0],
    rotationYDeg: -89.5,
    polygon: [
      [-14.8, -125.7],
      [4.5, -41.5],
      [32.7, -45.5],
      [91.1, -46.7],
      [91.6, -50.0],
      [152.9, -43.4],
      [153.9, -66.0],
      [96.7, -71.9],
      [96.4, -69.9],
      [92.1, -70.7],
      [92.0, -68.8],
      [88.0, -69.1],
      [88.4, -72.2],
      [83.5, -72.6],
      [84.8, -86.1],
      [79.5, -86.6],
      [81.1, -99.8],
      [33.5, -103.8],
      [32.1, -88.4],
      [34.8, -88.4],
      [35.0, -85.5],
      [25.2, -83.7],
      [24.4, -87.8],
      [17.5, -86.5],
      [9.4, -125.4],
      [16.4, -126.8],
      [15.4, -131.7],
    ],
    stylePreset: 'glass_lab',
    entrance: { x: 45.0, z: -44.0 },
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SIST_2',
    nameZh: '信息学院 #2',
    nameEn: 'SIST Building 2',
    aliases: ['SIST', '信息学院', 'GeekPie'],
    category: 'academic',
    zone: 'teaching_east',
    center: { x: 33.4, z: -154.5 },
    size: [105.8, 37.6, 22.0],
    rotationYDeg: -168.8,
    polygon: [
      [84.9, -157.7],
      [66.4, -150.4],
      [63.8, -156.4],
      [61.3, -156.4],
      [61.3, -153.2],
      [8.0, -145.1],
      [8.9, -130.4],
      [-14.8, -125.7],
      [-17.7, -160.2],
      [5.2, -162.8],
      [4.4, -167.9],
      [82.6, -178.7],
    ],
    stylePreset: 'glass_lab',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SIST_3',
    nameZh: '信息学院 #3',
    nameEn: 'SIST Building 3',
    aliases: ['SIST', '信息学院'],
    category: 'academic',
    zone: 'teaching_east',
    center: { x: 138.0, z: -170.6 },
    size: [108.7, 30.9, 22.0],
    rotationYDeg: -172.3,
    polygon: [
      [188.9, -193.1],
      [193.4, -166.2],
      [179.1, -164.6],
      [179.5, -160.7],
      [109.3, -151.4],
      [107.1, -161.5],
      [105.4, -161.4],
      [104.9, -155.0],
      [84.9, -157.7],
      [82.6, -178.7],
    ],
    stylePreset: 'glass_lab',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },

  // --- BME, SEM, SCA, History Museum ---
  {
    id: 'BME_1',
    nameZh: '生物医学工程学院',
    nameEn: 'School of Biomedical Engineering',
    aliases: ['BME', '生医工', '生物医学工程学院'],
    category: 'academic',
    zone: 'teaching_east',
    center: { x: 134.7, z: -107.8 },
    size: [99.0, 29.4, 20.0],
    rotationYDeg: -4.9,
    polygon: [
      [86.3, -123.2],
      [90.2, -97.0],
      [101.9, -98.7],
      [102.3, -95.8],
      [168.3, -90.1],
      [168.8, -95.9],
      [183.2, -94.7],
      [185.2, -118.2],
      [101.0, -125.4],
    ],
    stylePreset: 'glass_lab',
    entrance: { x: 134.0, z: -91.0 },
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SEM_MAIN',
    nameZh: '创业与管理学院',
    nameEn: 'School of Entrepreneurship and Management',
    aliases: ['SEM', '创管学院', '经管学院', '创业与管理学院'],
    category: 'academic',
    zone: 'teaching_east',
    center: { x: 77.6, z: 30.3 },
    size: [118.8, 107.8, 18.0],
    rotationYDeg: -179.0,
    polygon: [
      [19.0, -22.5],
      [136.0, -22.5],
      [136.0, 83.5],
      [72.0, 83.5],
      [72.0, 58.0],
      [108.0, 58.0],
      [108.0, 4.0],
      [19.0, 4.0],
    ],
    stylePreset: 'brick_academic',
    entrance: { x: 72.0, z: 71.0 },
    floors: 4,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SEM_ROTUNDA',
    nameZh: '创管报告中庭厅',
    nameEn: 'SEM Rotunda Hall',
    aliases: ['SEM', '创管圆厅'],
    category: 'academic',
    zone: 'teaching_east',
    center: { x: 46.1, z: 71.2 },
    size: [27.0, 27.0, 14.0],
    rotationYDeg: 0.0,
    polygon: Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      return [
        Number((46.1 + Math.cos(a) * 13.5).toFixed(2)),
        Number((71.2 + Math.sin(a) * 13.5).toFixed(2)),
      ] as [number, number];
    }),
    entrance: { x: 30.2, z: 71.2 },
    stylePreset: 'glass_lab',
    floors: 3,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SCA_N',
    nameZh: '创意与艺术学院 (北楼)',
    nameEn: 'SCA North Wing',
    aliases: ['SCA', '创艺学院', '创意与艺术学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -87.7, z: 14.8 },
    size: [17.9, 43.1, 20.0],
    rotationYDeg: -70.5,
    polygon: [
      [-70.4, -0.8],
      [-109.8, 14.7],
      [-105.0, 30.4],
      [-82.7, 18.9],
      [-68.0, 17.3],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SCA_W1',
    nameZh: '人文科学研究院 / 创艺西楼',
    nameEn: 'SCA West Wing 1',
    aliases: ['SCA', '创艺学院', '人文学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -51.3, z: 30.5 },
    size: [77.1, 31.9, 20.0],
    rotationYDeg: -81.5,
    polygon: [
      [-70.4, -0.8],
      [-61.6, 69.5],
      [-29.8, 66.3],
      [-41.2, -10.0],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SCA_W2',
    nameZh: '创意与艺术学院 (西外楼)',
    nameEn: 'SCA West Wing 2',
    aliases: ['SCA', '创艺学院'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -111.7, z: 58.0 },
    size: [76.7, 29.3, 20.0],
    rotationYDeg: -63.4,
    polygon: [
      [-142.0, 30.3],
      [-107.8, 98.7],
      [-81.5, 85.8],
      [-116.3, 17.8],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'SCA_S',
    nameZh: '数学科学研究所 / 创艺南楼',
    nameEn: 'IMS / SCA South Wing',
    aliases: ['SCA', 'IMS', '数学所', '创艺南楼'],
    category: 'academic',
    zone: 'teaching_west',
    center: { x: -69.5, z: 116.0 },
    size: [90.1, 30.2, 20.0],
    rotationYDeg: -153.8,
    polygon: [
      [-116.6, 122.3],
      [-103.1, 149.4],
      [-75.2, 132.8],
      [-39.6, 118.1],
      [-41.7, 113.9],
      [-24.6, 105.4],
      [-34.4, 85.5],
      [-44.5, 90.4],
      [-45.8, 87.4],
    ],
    stylePreset: 'brick_academic',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'HISTORY_MUSEUM',
    nameZh: '上海科技大学校史馆',
    nameEn: 'University History Museum',
    aliases: ['校史馆', 'History Museum'],
    category: 'landmark',
    zone: 'teaching_west',
    center: { x: -3.5, z: 30.9 },
    size: [58.3, 27.2, 11.0],
    rotationYDeg: -77.5,
    polygon: [
      [-23.1, 5.4],
      [-10.4, 62.3],
      [14.9, 56.5],
      [3.5, -0.4],
    ],
    stylePreset: 'brick_academic',
    floors: 2,
    openHoursRuleId: 'schools_teach',
  },

  // --- Warm Galleries (暖廊, canopy baseY = 4.5m) ---
  {
    id: 'GALLERY_W',
    nameZh: '西区风雨暖廊',
    nameEn: 'West Covered Gallery',
    aliases: ['暖廊', '西暖廊'],
    category: 'landmark',
    zone: 'teaching_west',
    center: { x: -140.0, z: 31.0 },
    size: [216.0, 6.0, 5.4],
    rotationYDeg: 33.0,
    polygon: [
      [-49.6, -27.4],
      [-44.1, -9.9],
      [-70.5, -2.5],
      [-146.0, 31.4],
      [-204.4, 70.4],
      [-229.8, 89.5],
      [-239.5, 76.7],
      [-217.5, 58.3],
      [-198.8, 44.7],
      [-173.9, 28.0],
      [-133.8, 5.5],
      [-98.0, -10.6],
      [-76.8, -18.6],
    ],
    stylePreset: 'gallery_canopy',
    floors: 1,
    openHoursRuleId: 'gate_east',
  },
  {
    id: 'GALLERY_E',
    nameZh: '东区风雨暖廊',
    nameEn: 'East Covered Gallery',
    aliases: ['暖廊', '东暖廊'],
    category: 'landmark',
    zone: 'teaching_east',
    center: { x: 87.5, z: -29.8 },
    size: [210.0, 6.0, 5.4],
    rotationYDeg: -1.0,
    polygon: [
      [10.1, -39.7],
      [14.3, -21.5],
      [32.8, -25.0],
      [48.5, -26.1],
      [112.3, -25.4],
      [188.2, -14.7],
      [192.3, -30.7],
      [164.3, -37.0],
      [141.1, -40.8],
      [117.2, -43.5],
      [56.6, -45.5],
      [29.4, -43.4],
    ],
    stylePreset: 'gallery_canopy',
    floors: 1,
    openHoursRuleId: 'gate_east',
  },
  {
    id: 'GALLERY_RIVER',
    nameZh: '跨河风雨连廊',
    nameEn: 'Riverside Covered Bridge Gallery',
    aliases: ['跨河连廊', '暖廊'],
    category: 'landmark',
    zone: 'canteens_service_river',
    center: { x: 233.5, z: -13.4 },
    size: [28.9, 10.4, 5.4],
    rotationYDeg: -18.6,
    stylePreset: 'gallery_canopy',
    floors: 1,
    openHoursRuleId: 'gate_east',
  },

  // --- North Research & Conference ---
  {
    id: 'SLST_L',
    nameZh: '生命科学与技术学院 (L楼)',
    nameEn: 'School of Life Science and Technology',
    aliases: ['SLST', '生命学院', 'L楼'],
    category: 'academic',
    zone: 'north_research',
    center: { x: 35.9, z: -321.7 },
    size: [166.6, 137.0, 22.0],
    rotationYDeg: -168.1,
    polygon: [
      [-59.8, -371.6],
      [-37.5, -266.5],
      [-31.7, -267.8],
      [-26.2, -242.2],
      [58.5, -259.9],
      [57.7, -263.5],
      [71.2, -266.4],
      [72.6, -259.5],
      [131.5, -271.8],
      [126.4, -296.0],
      [-8.5, -267.6],
      [-9.3, -271.4],
      [-4.8, -272.4],
      [-27.3, -378.4],
    ],
    stylePreset: 'glass_lab',
    entrance: { x: 30.6, z: -251.9 },
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'IHUMAN_Y',
    nameZh: 'iHuman / 免疫化学研究所 (人字楼)',
    nameEn: 'iHuman / SIAIS Building',
    aliases: ['iHuman', '免化所', '人字楼'],
    category: 'academic',
    zone: 'north_research',
    center: { x: 61.3, z: -364.5 },
    size: [120.7, 89.5, 22.0],
    rotationYDeg: -9.5,
    polygon: [
      [80.6, -406.7],
      [61.9, -372.9],
      [48.6, -366.1],
      [-1.6, -354.3],
      [3.4, -329.1],
      [54.6, -338.7],
      [67.8, -336.5],
      [100.9, -312.5],
      [117.5, -334.9],
      [96.2, -348.5],
      [91.3, -369.6],
      [104.7, -393.6],
    ],
    stylePreset: 'glass_lab',
    floors: 5,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'CONF_CENTER',
    nameZh: '国际会议中心 / 国际交流中心',
    nameEn: 'International Conference Center',
    aliases: ['国际会议中心', '国际交流中心', 'IEC'],
    category: 'landmark',
    zone: 'north_research',
    center: { x: 372.0, z: -312.0 },
    size: [68.0, 56.0, 24.0],
    rotationYDeg: -106.3,
    polygon: [
      [295.7, -422.3],
      [260.6, -305.3],
      [301.0, -292.1],
      [309.8, -318.8],
      [336.3, -310.6],
      [333.8, -302.2],
      [383.4, -287.9],
      [386.1, -297.4],
      [409.9, -290.5],
      [420.8, -328.0],
      [405.5, -332.5],
      [410.4, -349.2],
      [360.4, -363.7],
      [371.1, -400.5],
    ],
    stylePreset: 'library_grc',
    entrance: { x: 344.0, z: -278.0 },
    floors: 4,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'ALOFT_HOTEL',
    nameZh: '张江海科雅乐轩酒店',
    nameEn: 'Aloft Zhangjiang Haike Hotel',
    aliases: ['雅乐轩', 'Aloft'],
    category: 'service',
    zone: 'north_research',
    center: { x: 332.0, z: -392.0 },
    size: [64.0, 32.0, 34.0],
    rotationYDeg: -16.1,
    polygon: [
      [295.7, -422.3],
      [280.5, -370.3],
      [355.9, -348.5],
      [371.1, -400.5],
    ],
    stylePreset: 'dorm_high',
    entrance: { x: 364.5, z: -370.5 },
    floors: 10,
    openHoursRuleId: 'gate_east',
  },
  {
    id: 'SWIMMING',
    nameZh: '校园游泳馆',
    nameEn: 'Natatorium',
    aliases: ['游泳馆', 'Natatorium'],
    category: 'sports',
    zone: 'north_research',
    center: { x: 286.0, z: -336.0 },
    size: [48.0, 56.0, 14.0],
    rotationYDeg: -16.1,
    polygon: [
      [280.5, -370.3],
      [322.8, -358.1],
      [301.0, -292.1],
      [260.6, -305.3],
    ],
    stylePreset: 'gym_fish',
    entrance: { x: 283.3, z: -295.7 },
    floors: 2,
    openHoursRuleId: 'gym',
  },

  // --- South Crescent, Library & Observation Tower ---
  {
    id: 'ADMIN_CENTER',
    nameZh: '行政中心 (校部)',
    nameEn: 'Administration Center',
    aliases: ['行政中心', '校部', 'Admin'],
    category: 'admin',
    zone: 'library_central',
    center: { x: -64.6, z: 177.9 },
    size: [33.0, 110.7, 18.0],
    rotationYDeg: -63.0,
    polygon: [
      [-11.3, 165.5],
      [-20.9, 141.8],
      [-66.1, 160.1],
      [-102.6, 183.6],
      [-118.1, 186.6],
      [-108.1, 214.4],
      [-79.4, 198.4],
      [-41.6, 178.8],
    ],
    stylePreset: 'glass_lab',
    entrance: { x: -60.0, z: 185.0 },
    floors: 4,
    openHoursRuleId: 'service_center',
  },
  {
    id: 'TEACH_CENTER',
    nameZh: '公共教学中心 (教中)',
    nameEn: 'Public Teaching Center',
    aliases: ['教学中心', '教中', 'TC', '公共教学中心'],
    category: 'academic',
    zone: 'library_central',
    center: { x: 107.3, z: 141.0 },
    size: [109.7, 31.7, 18.0],
    rotationYDeg: -3.5,
    polygon: [
      [54.1, 126.1],
      [53.1, 153.1],
      [98.2, 152.0],
      [128.9, 154.9],
      [152.9, 159.6],
      [162.7, 134.1],
      [125.8, 126.5],
      [77.3, 124.5],
    ],
    stylePreset: 'glass_lab',
    entrance: { x: 107.0, z: 156.0 },
    floors: 4,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'AUDITORIUM',
    nameZh: '学校报告厅',
    nameEn: 'University Auditorium',
    aliases: ['报告厅', 'Auditorium'],
    category: 'landmark',
    zone: 'library_central',
    center: { x: 161.4, z: 87.5 },
    size: [42.2, 36.2, 12.0],
    rotationYDeg: -108.3,
    polygon: [
      [150.8, 61.8],
      [137.7, 101.4],
      [171.4, 113.0],
      [185.2, 73.1],
    ],
    stylePreset: 'glass_lab',
    floors: 2,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'LIBRARY',
    nameZh: '上海科技大学图书馆',
    nameEn: 'ShanghaiTech Library',
    aliases: ['图书馆', '图文信息中心', 'Library', 'LIB'],
    category: 'library',
    zone: 'library_central',
    center: { x: 236.3, z: 178.3 },
    size: [98.7, 102.0, 22.5],
    rotationYDeg: -16.5,
    polygon: [
      [208.1, 117.2],
      [195.8, 141.6],
      [194.3, 168.1],
      [209.7, 174.2],
      [207.3, 180.8],
      [237.8, 198.9],
      [228.6, 224.9],
      [258.6, 238.0],
      [275.1, 209.4],
      [287.5, 179.3],
      [274.2, 174.4],
      [290.1, 141.0],
    ],
    stylePreset: 'library_grc',
    entrance: { x: LIBRARY_PORTAL.worldCenter.x, z: LIBRARY_PORTAL.worldCenter.z },
    hasEnterableInterior: true,
    floors: 5,
    openHoursRuleId: 'library',
  },
  {
    id: 'OBS_TOWER',
    nameZh: '物质塔 (景观塔)',
    nameEn: 'Observation Tower (87.3m)',
    aliases: ['物质塔', '景观塔', 'Tower'],
    category: 'landmark',
    zone: 'library_central',
    center: { x: 209.5, z: 279.0 },
    size: [35.9, 27.0, 87.3],
    rotationYDeg: -41.4,
    stylePreset: 'tower_steel',
    floors: 9,
    openHoursRuleId: 'gate_east',
  },

  // --- East Waterfront Service, Canteens & Student Activity ---
  {
    id: 'SERVICE_H1',
    nameZh: '校园服务中心 (H1)',
    nameEn: 'Campus Service Center (H1)',
    aliases: ['校园服务中心', 'H1', '一卡通中心', '服务中心'],
    category: 'service',
    zone: 'canteens_service_river',
    center: { x: 222.7, z: -87.2 },
    size: [121.4, 16.1, 12.0],
    rotationYDeg: -108.3,
    polygon: [
      [233.9, -147.0],
      [196.1, -32.1],
      [211.5, -27.4],
      [249.3, -142.2],
    ],
    stylePreset: 'brick_academic',
    entrance: { x: 234.0, z: -87.0 },
    floors: 3,
    openHoursRuleId: 'service_center',
  },
  {
    id: 'INNOV_H2',
    nameZh: '学生科创中心 (H2)',
    nameEn: 'Student Innovation Hub (H2)',
    aliases: ['科创中心', 'H2'],
    category: 'academic',
    zone: 'canteens_service_river',
    center: { x: 181.8, z: 21.9 },
    size: [71.1, 22.4, 12.0],
    rotationYDeg: -107.3,
    polygon: [
      [181.6, -15.3],
      [160.5, 52.5],
      [181.9, 59.1],
      [203.0, -8.8],
    ],
    stylePreset: 'brick_academic',
    floors: 3,
    openHoursRuleId: 'schools_teach',
  },
  {
    id: 'CANTEEN_1',
    nameZh: '一食堂 · 丝路餐厅',
    nameEn: 'Canteen 1 (Silk Road)',
    aliases: ['一食堂', '丝路餐厅', '餐饮中心1', 'Canteen 1'],
    category: 'canteen',
    zone: 'canteens_service_river',
    center: { x: 309.9, z: -141.7 },
    size: [28.2, 59.2, 10.0],
    rotationYDeg: -18.3,
    polygon: [
      [332.6, -165.3],
      [316.5, -118.1],
      [306.3, -121.5],
      [304.0, -112.5],
      [288.8, -117.5],
      [292.3, -126.3],
      [298.9, -123.9],
      [304.8, -142.6],
      [296.7, -145.7],
      [303.4, -166.9],
      [313.5, -163.7],
      [316.5, -170.3],
    ],
    stylePreset: 'canteen_warm',
    entrance: { x: 295.0, z: -141.0 },
    floors: 2,
    openHoursRuleId: 'canteen_1',
  },
  {
    id: 'CANTEEN_2',
    nameZh: '二食堂 · 尚科美食广场',
    nameEn: 'Canteen 2 (Shangke + 24h FamilyMart)',
    aliases: ['二食堂', '尚科美食广场', '全家', 'FamilyMart', 'Canteen 2'],
    category: 'canteen',
    zone: 'canteens_service_river',
    center: { x: 280.1, z: -52.5 },
    size: [75.1, 30.6, 10.5],
    rotationYDeg: -107.7,
    polygon: [
      [287.8, -73.8],
      [285.6, -65.7],
      [270.1, -71.3],
      [263.1, -49.7],
      [271.4, -47.1],
      [270.1, -43.3],
      [263.8, -45.0],
      [255.9, -20.9],
      [272.1, -15.6],
      [274.1, -22.3],
      [285.3, -18.6],
      [306.0, -83.7],
      [287.4, -89.3],
      [282.2, -75.8],
    ],
    stylePreset: 'canteen_warm',
    entrance: { x: 262.2, z: -53.6 },
    floors: 2,
    openHoursRuleId: 'canteen_2',
  },
  {
    id: 'CANTEEN_3',
    nameZh: '三食堂 · 白玉兰餐厅',
    nameEn: 'Canteen 3 (Magnolia)',
    aliases: ['三食堂', '白玉兰餐厅', '教工餐厅', 'Canteen 3'],
    category: 'canteen',
    zone: 'canteens_service_river',
    center: { x: 239.5, z: 54.2 },
    size: [81.7, 27.6, 10.5],
    rotationYDeg: -108.5,
    polygon: [
      [242.3, 12.4],
      [236.1, 31.1],
      [245.2, 33.9],
      [243.3, 40.1],
      [231.0, 36.3],
      [221.8, 66.0],
      [227.0, 67.6],
      [225.8, 71.3],
      [223.0, 70.4],
      [217.0, 89.7],
      [227.3, 92.8],
      [228.3, 89.5],
      [241.2, 92.6],
      [265.6, 19.8],
    ],
    stylePreset: 'canteen_warm',
    entrance: { x: 223.5, z: 54.0 },
    floors: 2,
    openHoursRuleId: 'canteen_3',
  },
  {
    id: 'CLINIC',
    nameZh: '校医务室',
    nameEn: 'Campus Clinic',
    aliases: ['医务室', '校医院'],
    category: 'service',
    zone: 'canteens_service_river',
    center: { x: 246.6, z: -179.3 },
    size: [52.2, 27.5, 12.0],
    rotationYDeg: -172.6,
    polygon: [
      [219.0, -189.6],
      [222.5, -162.8],
      [260.0, -167.6],
      [270.7, -196.3],
    ],
    stylePreset: 'brick_academic',
    entrance: { x: 248.0, z: -163.0 },
    floors: 3,
    openHoursRuleId: 'service_center',
  },
  {
    id: 'STUDENT_ACT',
    nameZh: '学生活动中心',
    nameEn: 'Student Activity Center',
    aliases: ['学生活动中心', '科大咖啡', '上海银行'],
    category: 'service',
    zone: 'canteens_service_river',
    center: { x: 383.3, z: -190.0 },
    size: [143.9, 26.6, 14.0],
    rotationYDeg: -4.0,
    polygon: [
      [342.2, -189.1],
      [414.8, -180.2],
      [428.1, -179.3],
      [428.1, -178.1],
      [450.7, -176.2],
      [451.5, -196.6],
      [398.4, -199.1],
      [398.3, -202.1],
      [360.9, -202.8],
      [310.3, -200.0],
      [307.6, -187.6],
    ],
    stylePreset: 'canteen_warm',
    entrance: { x: 362.0, z: -205.5 },
    floors: 3,
    openHoursRuleId: 'schools_teach',
  },

  // --- Student Dormitories 1..10 & Faculty Apartments 1..6 ---
  {
    id: 'DORM_1',
    nameZh: '一号学生公寓',
    nameEn: 'Dormitory 1',
    aliases: ['1号楼', '一号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 346.0, z: -169.0 },
    size: [78.0, 24.0, 42.0],
    rotationYDeg: -8.0,
    polygon: [
      [343.0, -162.0],
      [388.6, -157.5],
      [390.9, -172.1],
      [345.1, -177.5],
    ],
    stylePreset: 'dorm_high',
    floors: 13,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_2',
    nameZh: '二号学生公寓',
    nameEn: 'Dormitory 2',
    aliases: ['2号楼', '二号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 337.3, z: -121.8 },
    size: [76.3, 18.1, 22.0],
    rotationYDeg: -10.0,
    polygon: [
      [303.6, -136.9],
      [298.9, -123.9],
      [327.6, -114.4],
      [373.7, -108.6],
      [375.5, -124.0],
      [328.9, -130.1],
    ],
    stylePreset: 'dorm_mid',
    floors: 6,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_3',
    nameZh: '三号学生公寓',
    nameEn: 'Dormitory 3',
    aliases: ['3号楼', '三号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 320.9, z: -73.7 },
    size: [76.8, 18.5, 22.0],
    rotationYDeg: -10.5,
    polygon: [
      [287.4, -89.3],
      [282.2, -75.8],
      [312.1, -65.9],
      [357.3, -60.0],
      [360.3, -75.8],
      [313.7, -81.4],
    ],
    stylePreset: 'dorm_mid',
    floors: 6,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_4',
    nameZh: '四号学生公寓',
    nameEn: 'Dormitory 4',
    aliases: ['4号楼', '四号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 305.5, z: -25.9 },
    size: [76.2, 18.6, 22.0],
    rotationYDeg: -10.0,
    polygon: [
      [271.8, -41.0],
      [267.1, -27.5],
      [295.5, -18.2],
      [341.8, -11.9],
      [343.6, -28.6],
      [297.3, -34.3],
    ],
    stylePreset: 'dorm_mid',
    floors: 6,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_5',
    nameZh: '五号学生公寓',
    nameEn: 'Dormitory 5',
    aliases: ['5号楼', '五号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 283.6, z: 41.9 },
    size: [76.3, 19.6, 22.0],
    rotationYDeg: -24.5,
    polygon: [
      [251.0, 21.3],
      [280.1, 29.5],
      [320.8, 52.1],
      [312.3, 65.8],
      [273.1, 44.3],
      [246.1, 35.3],
    ],
    stylePreset: 'dorm_mid',
    floors: 6,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_6',
    nameZh: '六号学生公寓',
    nameEn: 'Dormitory 6',
    aliases: ['6号楼', '六号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 268.3, z: 89.5 },
    size: [76.1, 20.3, 22.0],
    rotationYDeg: -25.5,
    polygon: [
      [231.2, 83.0],
      [256.5, 92.2],
      [297.6, 114.4],
      [305.5, 99.9],
      [264.6, 76.5],
      [235.6, 69.6],
    ],
    stylePreset: 'dorm_mid',
    floors: 6,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_7',
    nameZh: '七号学生公寓',
    nameEn: 'Dormitory 7',
    aliases: ['7号楼', '七号公寓'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 361.2, z: 102.6 },
    size: [80.0, 18.7, 22.0],
    rotationYDeg: -31.5,
    polygon: [
      [330.7, 75.8],
      [322.8, 89.9],
      [372.2, 117.5],
      [389.4, 130.5],
      [399.3, 116.9],
      [380.5, 103.4],
    ],
    stylePreset: 'dorm_mid',
    floors: 6,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_8',
    nameZh: '八号公寓 · 科道书院',
    nameEn: 'Dormitory 8 (Kedao College)',
    aliases: ['8号楼', '科道书院'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 398.3, z: -30.4 },
    size: [16.7, 66.2, 42.0],
    rotationYDeg: -97.3,
    polygon: [
      [366.5, -42.7],
      [364.6, -27.2],
      [415.3, -19.9],
      [430.4, -20.2],
      [430.8, -34.7],
      [417.1, -35.4],
    ],
    stylePreset: 'dorm_high',
    floors: 13,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_9',
    nameZh: '九号公寓 · 大道书院',
    nameEn: 'Dormitory 9 (Dadao College)',
    aliases: ['9号楼', '大道书院'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 414.0, z: -78.2 },
    size: [66.6, 16.5, 42.0],
    rotationYDeg: -7.0,
    polygon: [
      [382.0, -90.4],
      [379.9, -74.0],
      [431.5, -67.9],
      [446.3, -67.5],
      [446.9, -82.2],
      [432.8, -83.4],
    ],
    stylePreset: 'dorm_high',
    floors: 13,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'DORM_10',
    nameZh: '十号公寓 · 上道书院',
    nameEn: 'Dormitory 10 (Shangdao College)',
    aliases: ['10号楼', '上道书院'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 424.2, z: -126.5 },
    size: [56.5, 17.0, 42.0],
    rotationYDeg: -6.4,
    polygon: [
      [397.2, -138.0],
      [395.3, -122.4],
      [436.1, -116.6],
      [451.5, -116.6],
      [451.2, -132.0],
    ],
    stylePreset: 'dorm_high',
    floors: 13,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'PROF_1',
    nameZh: '一号教授公寓',
    nameEn: 'Faculty Residence 1',
    aliases: ['教授公寓1'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 350.5, z: 173.4 },
    size: [68.0, 18.0, 24.0],
    rotationYDeg: -11.0,
    polygon: [
      [314.9, 156.3],
      [310.0, 168.8],
      [345.8, 182.9],
      [389.9, 184.2],
      [390.3, 170.8],
      [348.4, 169.5],
    ],
    stylePreset: 'dorm_mid',
    floors: 7,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'PROF_2',
    nameZh: '二号教授公寓',
    nameEn: 'Faculty Residence 2',
    aliases: ['教授公寓2'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 436.6, z: 183.5 },
    size: [62.0, 18.0, 24.0],
    rotationYDeg: -11.0,
    polygon: [
      [406.4, 172.8],
      [407.3, 185.0],
      [436.2, 182.8],
      [463.3, 192.6],
      [467.5, 180.9],
      [438.3, 170.3],
    ],
    stylePreset: 'dorm_mid',
    floors: 7,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'PROF_3',
    nameZh: '三号教授公寓',
    nameEn: 'Faculty Residence 3',
    aliases: ['教授公寓3'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 514.1, z: 177.3 },
    size: [62.0, 18.0, 24.0],
    rotationYDeg: -11.0,
    polygon: [
      [483.4, 175.3],
      [484.7, 188.2],
      [525.4, 184.3],
      [545.0, 172.1],
      [538.1, 161.2],
      [521.3, 171.7],
    ],
    stylePreset: 'dorm_mid',
    floors: 7,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'PROF_4',
    nameZh: '四号教授公寓',
    nameEn: 'Faculty Residence 4',
    aliases: ['教授公寓4'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 326.6, z: 232.5 },
    size: [62.0, 18.0, 24.0],
    rotationYDeg: -11.0,
    polygon: [
      [292.5, 229.2],
      [296.2, 241.5],
      [333.7, 230.3],
      [352.7, 230.8],
      [353.0, 216.8],
      [335.2, 216.4],
    ],
    stylePreset: 'dorm_mid',
    floors: 7,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'PROF_5',
    nameZh: '五号教授公寓',
    nameEn: 'Faculty Residence 5',
    aliases: ['教授公寓5'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 408.7, z: 237.9 },
    size: [74.0, 18.0, 24.0],
    rotationYDeg: -11.0,
    polygon: [
      [369.2, 221.8],
      [366.0, 232.3],
      [423.6, 249.8],
      [450.7, 247.9],
      [449.9, 236.3],
      [423.0, 238.1],
    ],
    stylePreset: 'dorm_mid',
    floors: 7,
    openHoursRuleId: 'dorm_gate',
  },
  {
    id: 'PROF_6',
    nameZh: '六号教授公寓',
    nameEn: 'Faculty Residence 6',
    aliases: ['教授公寓6'],
    category: 'dorm',
    zone: 'sports_dorm',
    center: { x: 485.6, z: 231.7 },
    size: [70.0, 18.0, 24.0],
    rotationYDeg: -11.0,
    polygon: [
      [455.0, 233.1],
      [456.7, 244.6],
      [506.5, 233.2],
      [516.9, 227.3],
      [510.7, 217.0],
      [493.0, 226.9],
    ],
    stylePreset: 'dorm_mid',
    floors: 7,
    openHoursRuleId: 'dorm_gate',
  },

  // --- Gymnasium ---
  {
    id: 'GYMNASIUM',
    nameZh: '上海科技大学体育馆',
    nameEn: 'ShanghaiTech Gymnasium',
    aliases: ['体育馆', '游鱼体育馆', 'GYM'],
    category: 'sports',
    zone: 'sports_dorm',
    center: { x: 382.4, z: 36.6 },
    size: [98.4, 56.3, 20.0],
    rotationYDeg: -14.2,
    polygon: [
      [345.0, 9.6],
      [370.0, 5.5],
      [404.9, 15.5],
      [427.8, 35.7],
      [429.9, 49.4],
      [420.1, 63.9],
      [405.1, 68.5],
      [369.8, 62.4],
      [342.6, 49.1],
      [334.3, 34.5],
      [336.0, 20.1],
    ],
    stylePreset: 'gym_fish',
    entrance: { x: 331.5, z: 36.0 },
    floors: 2,
    openHoursRuleId: 'gym',
  },
];

// ============================================================================
// Waterways (01_map_gis.md §4.1; lake_n strictly carved around Fountain Plaza & Spawn)
// ============================================================================

export const CAMPUS_WATERS: WaterSpec[] = [
  {
    id: 'life_river',
    kind: 'canal',
    elevationY: -1.2,
    width: 12.0,
    polyline: [
      [472.6, -263.4],
      [426.6, -244.7],
      [375.4, -247.0],
      [347.9, -248.4],
      [312.2, -259.5],
      [296.1, -204.8],
      [254.0, -75.0],
      [212.0, 55.0],
      [188.0, 125.0],
      [175.4, 161.7],
      [155.6, 193.2],
    ],
  },
  {
    id: 'lake_n',
    kind: 'lake',
    elevationY: -1.2,
    // Strictly carved west shore x = 193..195, z = 185..215 so Fountain Plaza (180.6, 200.0) & Spawn (135, 200) stay DRY
    polygon: [
      [194.5, 184.0],
      [194.5, 200.0],
      [193.5, 215.0],
      [192.5, 233.3],
      [237.1, 232.6],
      [259.6, 242.3],
      [283.4, 218.6],
      [270.2, 211.8],
      [258.6, 238.0],
      [228.6, 224.9],
      [238.6, 202.3],
      [226.7, 211.9],
      [207.3, 180.8],
      [198.0, 179.0],
    ],
  },
  {
    id: 'lake_s',
    kind: 'lake',
    elevationY: -1.2,
    polygon: [
      [192.5, 233.3],
      [211.2, 262.5],
      [227.8, 281.8],
      [215.6, 302.5],
      [250.7, 302.1],
      [262.8, 256.6],
      [283.4, 218.6],
      [259.6, 242.3],
      [237.1, 232.6],
    ],
  },
  {
    id: 'south_creek',
    kind: 'canal',
    elevationY: -1.2,
    width: 9.0,
    polyline: [
      [-290.7, 44.0],
      [-250.0, 92.6],
      [-145.8, 217.2],
      [-109.4, 255.1],
      [-67.6, 221.2],
      [-35.7, 201.5],
      [5.6, 184.5],
      [59.7, 174.0],
      [108.3, 176.9],
      [155.6, 193.2],
    ],
  },
  {
    id: 'south_creek_east',
    kind: 'canal',
    elevationY: -1.2,
    width: 8.5,
    // Curves south of Fountain Plaza (180.6, 200.0) into lake_s/lake_n and east past Prof residences
    polyline: [
      [155.6, 193.2],
      [162.0, 218.0],
      [176.0, 229.0],
      [192.5, 233.3],
      [237.1, 232.6],
      [296.9, 193.3],
      [384.3, 205.5],
      [443.8, 209.4],
      [530.5, 199.9],
    ],
  },
  {
    id: 'west_pond',
    kind: 'pond',
    elevationY: -1.2,
    polygon: [
      [-328.8, -25.2],
      [-314.8, -10.5],
      [-304.5, 21.4],
      [-290.7, 44.0],
      [-309.3, 29.5],
      [-318.8, 8.1],
      [-339.5, -19.1],
    ],
  },
  {
    id: 'xiangyang_river',
    kind: 'canal',
    elevationY: -1.2,
    width: 24.0,
    polyline: [
      [398.8, -491.6],
      [444.4, -344.3],
      [492.0, -270.4],
      [535.6, -174.7],
      [593.0, -39.0],
      [685.3, 158.0],
    ],
  },
  {
    id: 'xiaozhangjiabang',
    kind: 'canal',
    elevationY: -1.2,
    width: 24.0,
    polyline: [
      [-433.0, 486.0],
      [-235.0, 467.2],
      [124.4, 391.2],
      [402.1, 355.9],
      [488.2, 333.0],
      [685.3, 158.0],
    ],
  },
  {
    id: 'chuanyang_river',
    kind: 'canal',
    elevationY: -1.2,
    width: 26.0,
    polyline: [
      [-72.0, -502.1],
      [-270.2, -430.7],
      [-540.2, -317.0],
    ],
  },
];

export const CAMPUS_WATERWAYS = CAMPUS_WATERS;

// ============================================================================
// Bridges & Road Network (01_map_gis.md §3 & §4.2)
// ============================================================================

export interface BridgeSpec {
  id: string;
  nameZh: string;
  kind: 'vehicular' | 'pedestrian';
  center: Vec2;
  length: number;
  width: number;
  rotationYDeg: number;
  elevationY: number;
}

export const CAMPUS_BRIDGES: BridgeSpec[] = [
  { id: 'BR_EAST_GATE', nameZh: '东门中科路跨向阳河桥', kind: 'vehicular', center: { x: 515.5, z: -229.4 }, length: 42.5, width: 14.0, rotationYDeg: -1.6, elevationY: 0.5 },
  { id: 'BR_LIFE_N1', nameZh: '北部车行跨生命河桥', kind: 'vehicular', center: { x: 299.5, z: -216.5 }, length: 14.0, width: 8.0, rotationYDeg: 0.0, elevationY: 0.5 },
  { id: 'BR_LIFE_N2', nameZh: '会议中心南跨河桥', kind: 'vehicular', center: { x: 310.7, z: -248.5 }, length: 14.0, width: 8.0, rotationYDeg: -18.0, elevationY: 0.5 },
  { id: 'BR_LIFE_P1', nameZh: 'H1-一食堂人行桥', kind: 'pedestrian', center: { x: 272.5, z: -132.9 }, length: 16.0, width: 4.5, rotationYDeg: -59.6, elevationY: 0.5 },
  { id: 'BR_LIFE_P2', nameZh: 'H2-二食堂风雨连廊桥', kind: 'pedestrian', center: { x: 233.8, z: -13.4 }, length: 18.0, width: 7.2, rotationYDeg: -18.6, elevationY: 0.5 },
  { id: 'BR_LIFE_RAMP', nameZh: '科创H2-三食堂跨河桥', kind: 'pedestrian', center: { x: 222.6, z: 22.2 }, length: 17.0, width: 5.0, rotationYDeg: -18.0, elevationY: 0.5 },
  { id: 'BR_NE_LIFE', nameZh: '东北会议中心跨河桥', kind: 'vehicular', center: { x: 436.6, z: -244.5 }, length: 16.0, width: 7.5, rotationYDeg: -82.0, elevationY: 0.45 },
  { id: 'BR_KEYUAN_S', nameZh: '科苑南轴跨溪桥', kind: 'pedestrian', center: { x: 53.0, z: 175.2 }, length: 14.5, width: 10.2, rotationYDeg: -84.0, elevationY: 0.38 },
  { id: 'BR_LIB_NORTH', nameZh: '图书馆北入口桥', kind: 'vehicular', center: { x: 192.6, z: 116.3 }, length: 16.0, width: 7.5, rotationYDeg: -163.5, elevationY: 0.5 },
  { id: 'BR_LAWN_E', nameZh: '大草坪东人行桥', kind: 'pedestrian', center: { x: 121.0, z: 179.5 }, length: 14.0, width: 4.5, rotationYDeg: -95.1, elevationY: 0.5 },
  { id: 'BR_FOUNTAIN_W', nameZh: '喷泉广场西景观桥', kind: 'pedestrian', center: { x: 157.4, z: 200.0 }, length: 14.5, width: 6.6, rotationYDeg: 0.0, elevationY: 0.36 },
  { id: 'BR_LAWN_C1', nameZh: '校前大草坪中央主桥', kind: 'vehicular', center: { x: 25.8, z: 160.3 }, length: 25.0, width: 12.0, rotationYDeg: 11.0, elevationY: 0.5 },
  { id: 'BR_LAWN_C2', nameZh: '行政中心东人行桥', kind: 'pedestrian', center: { x: 3.1, z: 187.1 }, length: 14.0, width: 4.5, rotationYDeg: -80.4, elevationY: 0.5 },
  { id: 'BR_LAWN_W', nameZh: '大草坪西车行桥', kind: 'vehicular', center: { x: -117.2, z: 246.3 }, length: 14.0, width: 7.5, rotationYDeg: -136.3, elevationY: 0.5 },
  { id: 'BR_SW_1', nameZh: '西南木栈桥 #1', kind: 'pedestrian', center: { x: -152.1, z: 209.7 }, length: 14.0, width: 4.0, rotationYDeg: -137.5, elevationY: 0.5 },
  { id: 'BR_SW_2', nameZh: '西南木栈桥 #2', kind: 'pedestrian', center: { x: -216.4, z: 131.1 }, length: 14.0, width: 4.0, rotationYDeg: -137.5, elevationY: 0.5 },
  { id: 'BR_W_1', nameZh: '创艺西南水景桥', kind: 'pedestrian', center: { x: -240.7, z: 101.6 }, length: 14.0, width: 4.0, rotationYDeg: -136.0, elevationY: 0.5 },
  { id: 'BR_W_2', nameZh: '物质西南水景桥', kind: 'pedestrian', center: { x: -283.0, z: 49.8 }, length: 14.0, width: 4.0, rotationYDeg: 32.0, elevationY: 0.5 },
  { id: 'BR_PROF_1', nameZh: '教授公寓跨溪桥 #1', kind: 'vehicular', center: { x: 354.9, z: 201.0 }, length: 18.0, width: 7.5, rotationYDeg: -82.0, elevationY: 0.5 },
  { id: 'BR_PROF_2', nameZh: '教授公寓跨溪桥 #2', kind: 'vehicular', center: { x: 405.6, z: 206.9 }, length: 16.0, width: 6.5, rotationYDeg: -84.0, elevationY: 0.5 },
  { id: 'BR_PROF_3', nameZh: '教授公寓跨溪桥 #3', kind: 'vehicular', center: { x: 488.0, z: 205.2 }, length: 18.0, width: 6.5, rotationYDeg: -73.0, elevationY: 0.5 },
  { id: 'BR_SOUTH_KEYUAN', nameZh: '南门科苑路跨小张家浜桥', kind: 'vehicular', center: { x: 79.5, z: 403.0 }, length: 36.0, width: 16.0, rotationYDeg: -78.1, elevationY: 0.5 },
];

function bridgeToRoadSpec(b: BridgeSpec): RoadSpec {
  const rad = degToRad(b.rotationYDeg);
  const halfLen = b.length * 0.5;
  const dx = Math.cos(rad) * halfLen;
  const dz = -Math.sin(rad) * halfLen;
  return {
    id: b.id,
    kind: 'bridge',
    width: b.width,
    elevationY: b.elevationY,
    points: [
      [b.center.x - dx, b.center.z - dz],
      [b.center.x + dx, b.center.z + dz],
    ],
    reflective: false,
  };
}

export const CAMPUS_ROADS: RoadSpec[] = [
  // Perimeter Arterials
  {
    id: 'ART_HAIKE',
    kind: 'arterial',
    width: 18,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [-635, -226],
      [-385, -323],
      [-90, -405],
      [70, -432],
      [290, -455],
      [429, -458],
      [650, -450],
    ],
  },
  {
    id: 'ART_ZHONGKE',
    kind: 'arterial',
    width: 16,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [470, -229],
      [515, -229],
      [652, -225],
      [754, -227],
    ],
  },
  {
    id: 'ART_JIHUI',
    kind: 'arterial',
    width: 16,
    elevationY: 0.01,
    reflective: true,
    points: [
      [-622, -220],
      [-496, -34],
      [-225, 357],
    ],
  },
  {
    id: 'ART_HUANKE',
    kind: 'arterial',
    width: 16,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [-221, 353],
      [-133, 395],
      [66, 359],
      [269, 325],
      [427, 310],
      [520, 257],
      [570, 180],
      [651, 99],
    ],
  },
  {
    id: 'ART_HUAXIA',
    kind: 'arterial',
    width: 28,
    elevationY: 0.01,
    reflective: true,
    points: [
      [-367, 632],
      [-9, 526],
      [96, 536],
      [285, 486],
      [605, 368],
    ],
  },

  // Campus Internal Vehicular Loop
  {
    id: 'R_INT_N_W',
    kind: 'campus_loop',
    width: 8,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [-496, -34],
      [-432.7, -65.3],
    ],
  },
  {
    id: 'R_INT_N',
    kind: 'campus_loop',
    width: 8,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [-424.1, -69.5],
      [-419, -72],
      [-209, -142],
      [-64.7, -180.4],
      [80.5, -207.8],
      [209.7, -222.1],
      [286.6, -216.8],
      [299.5, -216.5],
      [353.7, -223.6],
      [470.0, -229.4],
    ],
  },
  {
    id: 'R_INT_E_N',
    kind: 'campus_loop',
    width: 8,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [458.0, -229.4],
      [458.0, -212.0],
      [465.2, -156.8],
    ],
  },
  {
    id: 'R_INT_E_MID',
    kind: 'campus_loop',
    width: 8,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [463.8, -147.6],
      [453.2, -40.4],
      [443.4, 20.0],
    ],
  },
  {
    id: 'R_INT_E_S',
    kind: 'campus_loop',
    width: 8,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [445.2, 86.5],
      [444.4, 157.1],
      [515.0, 160.5],
      [569.5, 179.9],
    ],
  },
  {
    id: 'R_INT_S1',
    kind: 'campus_loop',
    width: 7,
    elevationY: 0.01,
    reflective: true,
    points: [
      [444.4, 157.1],
      [392.0, 162.0],
      [356.2, 192.0],
      [353.6, 210.0],
      [285.0, 268.0],
      [273.3, 291.3],
      [269.0, 325.0],
    ],
  },
  {
    id: 'R_INT_S2',
    kind: 'campus_loop',
    width: 7,
    elevationY: 0.01,
    reflective: true,
    hasCrosswalk: true,
    points: [
      [198.8, 114.5],
      [186.3, 118.2],
      [164.0, 158.0],
      [122.4, 166.0],
      [39.3, 165.6],
      [15.1, 171.6],
      [-54.1, 199.1],
      [-113.7, 243.0],
      [-120.6, 249.6],
      [-135.4, 286.5],
      [-107.0, 312.7],
      [59.8, 320.3],
      [65.8, 358.6],
    ],
  },
  {
    id: 'R_INT_W',
    kind: 'campus_loop',
    width: 7,
    elevationY: 0.01,
    reflective: true,
    points: [
      [-127.1, 257.8],
      [-228.2, 141.3],
      [-298.3, 59.4],
      [-375.7, -28.0],
      [-419.4, -71.6],
    ],
  },
  {
    id: 'R_INT_NE_1',
    kind: 'campus_loop',
    width: 7,
    elevationY: 0.01,
    reflective: true,
    points: [
      [209.7, -222.1],
      [232.6, -275.7],
      [306.4, -249.9],
      [353.9, -238.0],
    ],
  },
  {
    id: 'R_INT_NE_2',
    kind: 'campus_loop',
    width: 7,
    elevationY: 0.01,
    reflective: true,
    points: [
      [435.0, -242.3],
      [438.2, -260.0],
      [437.9, -304.6],
      [408.7, -357.2],
      [371.6, -413.3],
      [360.4, -455.7],
    ],
  },

  // Pedestrian Boulevards & Plazas
  {
    id: 'PED_KEYUAN',
    kind: 'pedestrian',
    width: 10,
    elevationY: 0.015,
    reflective: false,
    points: [
      [-79.5, -406.7],
      [-55.2, -291.1],
      [-33.9, -180.4],
      [-8.1, -68.8],
      [2.9, -27.2],
      [24.2, 62.3],
      [31.5, 86.0],
      [40.0, 113.7],
      [51.6, 163.5],
      [59.8, 320.3],
      [65.8, 358.6],
    ],
  },
  {
    id: 'PED_RIVER_EAST',
    kind: 'pedestrian',
    width: 7,
    elevationY: 0.015,
    reflective: false,
    points: [
      [313.1, -217.2],
      [296.9, -159.8],
      [280.7, -112.6],
      [248.9, -6.9],
      [218.5, 54.0],
      [209.1, 103.9],
      [198.5, 125.0],
    ],
  },
  {
    id: 'PED_LIB_PLAZA',
    kind: 'pedestrian',
    width: 9,
    elevationY: 0.015,
    reflective: false,
    points: [
      [186.3, 118.2],
      [198.5, 125.0],
      [201.37, 132.49],
    ],
  },
  {
    id: 'PED_LAWN_PROMENADE',
    kind: 'pedestrian',
    width: 6,
    elevationY: 0.015,
    reflective: false,
    points: [
      [51.6, 163.5],
      [121.0, 172.0],
      [121.0, 186.0],
      [135.0, 200.0],
      [171.0, 200.0],
    ],
  },

  // All 19 Bridges
  ...CAMPUS_BRIDGES.map(bridgeToRoadSpec),
];

// ============================================================================
// 7 Campus Gates & Boom Barriers (01_map_gis.md §5.1)
// ============================================================================

export const CAMPUS_GATES: GateBarrierSpec[] = [
  {
    id: 'GATE_EAST',
    nameZh: '东门 · 中科门',
    center: { x: 470.0, z: -229.4 },
    rotationYDeg: 0.0,
    armLength: 5.0,
    triggerRadius: 8.0,
    hasTurnstile: true,
  },
  {
    id: 'GATE_SOUTH',
    nameZh: '南门 · 华夏门',
    center: { x: 65.8, z: 358.6 },
    rotationYDeg: -78.0,
    armLength: 4.8,
    triggerRadius: 8.0,
    hasTurnstile: true,
  },
  {
    id: 'GATE_NORTH',
    nameZh: '北门 · 科苑门',
    center: { x: -79.5, z: -406.7 },
    rotationYDeg: -102.0,
    armLength: 4.0,
    triggerRadius: 8.0,
    hasTurnstile: true,
  },
  {
    id: 'GATE_WEST',
    nameZh: '西门 · 集慧门',
    center: { x: -496.0, z: -34.3 },
    rotationYDeg: -32.0,
    armLength: 4.5,
    triggerRadius: 8.0,
    hasTurnstile: true,
  },
  {
    id: 'GATE_SE_LIFE',
    nameZh: '东南门 · 生活区门',
    center: { x: 569.5, z: 179.9 },
    rotationYDeg: -55.0,
    armLength: 4.5,
    triggerRadius: 8.0,
    hasTurnstile: true,
  },
  {
    id: 'GATE_SOUTH_LIB',
    nameZh: '南侧图书馆入口',
    center: { x: 269.0, z: 325.0 },
    rotationYDeg: -78.0,
    armLength: 4.0,
    triggerRadius: 8.0,
    hasTurnstile: false,
  },
  {
    id: 'GATE_NE_CONF',
    nameZh: '东北门 · 会议中心门',
    center: { x: 360.4, z: -455.7 },
    rotationYDeg: -15.0,
    armLength: 4.5,
    triggerRadius: 8.0,
    hasTurnstile: false,
  },
];

// ============================================================================
// 5 Underground Garage Ramps & Gym Underpass Tunnel (01_map_gis.md §5.2)
// ============================================================================

export const CAMPUS_GARAGE_RAMPS: GarageRampSpec[] = [
  {
    id: 'GARAGE_EAST_10',
    nameZh: '东区十号公寓地下车库',
    startTop: { x: 464.6, z: -152.2 },
    endBottom: { x: 417.5, z: -152.6 },
    bottomY: -4.5,
    width: 7.0,
    rotationYDeg: 0.0,
  },
  {
    id: 'GARAGE_SE_PROF',
    nameZh: '东南教授公寓地下车库',
    startTop: { x: 416.2, z: 162.1 },
    endBottom: { x: 332.8, z: 133.4 },
    bottomY: -4.5,
    width: 7.0,
    rotationYDeg: 19.0,
  },
  {
    id: 'GARAGE_N_SLST',
    nameZh: '北区生命学院地下车库',
    startTop: { x: 135.4, z: -351.9 },
    endBottom: { x: 110.3, z: -325.2 },
    bottomY: -4.5,
    width: 7.0,
    rotationYDeg: -135.0,
  },
  {
    id: 'GARAGE_NE_CONF',
    nameZh: '东北会议中心地下车库',
    startTop: { x: 427.6, z: -256.6 },
    endBottom: { x: 428.1, z: -293.6 },
    bottomY: -4.5,
    width: 7.0,
    rotationYDeg: -90.0,
  },
  {
    id: 'GARAGE_WEST_SPST',
    nameZh: '西区物质学院地下车库',
    startTop: { x: -428.4, z: -67.4 },
    endBottom: { x: -400.4, z: -32.1 },
    bottomY: -4.5,
    width: 7.0,
    rotationYDeg: -52.0,
  },
  {
    id: 'TUNNEL_GYM',
    nameZh: '体育馆下穿隧道',
    startTop: { x: 443.4, z: 21.0 },
    endBottom: { x: 445.2, z: 85.5 },
    bottomY: -2.5,
    width: 8.5,
    rotationYDeg: -90.0,
    isTunnel: true,
  },
];

// ============================================================================
// Foliage Generation (Deterministic Seeded Placement Avoiding Buildings & Roads)
// ============================================================================

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function pointToSegmentDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-6) return wx * wx + wz * wz;
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq));
  const cx = ax + t * vx;
  const cz = az + t * vz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

function isNearAnyBuilding(x: number, z: number, margin = 4.0): boolean {
  for (const b of CAMPUS_BUILDINGS) {
    if (b.stylePreset === 'gallery_canopy') continue;
    const rad = degToRad(b.rotationYDeg);
    const cosT = Math.cos(rad);
    const sinT = Math.sin(rad);
    const dx = x - b.center.x;
    const dz = z - b.center.z;
    const lx = dx * cosT - dz * sinT;
    const lz = dx * sinT + dz * cosT;
    if (
      Math.abs(lx) <= b.size[0] * 0.5 + margin &&
      Math.abs(lz) <= b.size[1] * 0.5 + margin
    ) {
      return true;
    }
  }
  return false;
}

function isOnAnyRoad(x: number, z: number, extraMargin = 1.5): boolean {
  for (const r of CAMPUS_ROADS) {
    const clearRadius = r.width * 0.5 + extraMargin;
    const clearSq = clearRadius * clearRadius;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      if (pointToSegmentDistSq(x, z, ax, az, bx, bz) <= clearSq) {
        return true;
      }
    }
  }
  return false;
}

function isOnAnyGarageRamp(x: number, z: number, margin = 2.0): boolean {
  for (const r of CAMPUS_GARAGE_RAMPS) {
    const minX = Math.min(r.startTop.x, r.endBottom.x) - r.width * 0.5 - margin;
    const maxX = Math.max(r.startTop.x, r.endBottom.x) + r.width * 0.5 + margin;
    const minZ = Math.min(r.startTop.z, r.endBottom.z) - r.width * 0.5 - margin;
    const maxZ = Math.max(r.startTop.z, r.endBottom.z) + r.width * 0.5 + margin;
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      return true;
    }
  }
  return false;
}

function isPointInPolygon2D(x: number, z: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i];
    const [xj, zj] = polygon[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isInOrNearAnyWater(x: number, z: number, bankMargin = 2.0): boolean {
  const marginSq = bankMargin * bankMargin;
  for (const w of CAMPUS_WATERS) {
    if (w.polyline && w.polyline.length >= 2) {
      const clearR = (w.width ?? 10) * 0.5 + bankMargin;
      const clearSq = clearR * clearR;
      for (let i = 0; i < w.polyline.length - 1; i++) {
        const [ax, az] = w.polyline[i];
        const [bx, bz] = w.polyline[i + 1];
        if (pointToSegmentDistSq(x, z, ax, az, bx, bz) <= clearSq) {
          return true;
        }
      }
    } else if (w.polygon && w.polygon.length >= 3) {
      if (isPointInPolygon2D(x, z, w.polygon)) return true;
      for (let i = 0; i < w.polygon.length; i++) {
        const [ax, az] = w.polygon[i];
        const [bx, bz] = w.polygon[(i + 1) % w.polygon.length];
        if (pointToSegmentDistSq(x, z, ax, az, bx, bz) <= marginSq) {
          return true;
        }
      }
    }
  }
  return false;
}

function isOnAnySportsVenue(x: number, z: number, margin = 2.5): boolean {
  if (
    Math.abs(x - TRACK_FIELD_SPEC.center.x) <= TRACK_FIELD_SPEC.width * 0.5 + 14.0 + margin &&
    Math.abs(z - TRACK_FIELD_SPEC.center.z) <= TRACK_FIELD_SPEC.depth * 0.5 + 14.0 + margin
  ) {
    return true;
  }
  if (
    Math.abs(x - COURTS_SPEC.center.x) <= COURTS_SPEC.width * 0.5 + margin &&
    Math.abs(z - COURTS_SPEC.center.z) <= COURTS_SPEC.depth * 0.5 + margin
  ) {
    return true;
  }
  return false;
}

function isSafeTreePos(x: number, z: number): boolean {
  if (isNearAnyBuilding(x, z, 3.5)) return false;
  if (isOnAnyRoad(x, z, 1.5)) return false;
  if (isOnAnyGarageRamp(x, z, 2.2)) return false;
  if (isInOrNearAnyWater(x, z, 2.0)) return false;
  if (isOnAnySportsVenue(x, z, 2.5)) return false;
  // Keep Fountain Plaza, Spawn, Library Plaza, and East Gate roadway open
  if (Math.hypot(x - FOUNTAIN_PLAZA_CENTER.x, z - FOUNTAIN_PLAZA_CENTER.z) < 13.5) return false;
  if (Math.hypot(x - DEFAULT_SPAWN_POSITION.x, z - DEFAULT_SPAWN_POSITION.z) < 5.0) return false;
  if (Math.hypot(x - LIB_PLAZA_POS.x, z - LIB_PLAZA_POS.z) < 7.0) return false;
  if (Math.hypot(x - 470.0, z - (-229.4)) < 10.5) return false;
  return true;
}

function buildFoliageZones(): FoliageZoneSpec[] {
  const rng = createRng(20130930);

  // 1. Weeping Willows (>= 60) along Life River & Artificial Lake / South Creek banks
  const willowPlacements: FoliagePlacement[] = [];
  const riverPolyline = CAMPUS_WATERS[0].polyline ?? [];
  for (let i = 0; i < riverPolyline.length - 1; i++) {
    const [ax, az] = riverPolyline[i];
    const [bx, bz] = riverPolyline[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.floor(segLen / 18));
    const nx = -(bz - az) / Math.max(1e-4, segLen);
    const nz = (bx - ax) / Math.max(1e-4, segLen);
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      const mx = ax + (bx - ax) * t;
      const mz = az + (bz - az) * t;
      for (const side of [-1, 1]) {
        const offset = 8.5 + rng() * 2.5;
        const px = mx + nx * side * offset;
        const pz = mz + nz * side * offset;
        if (isSafeTreePos(px, pz)) {
          willowPlacements.push({
            x: Number(px.toFixed(2)),
            z: Number(pz.toFixed(2)),
            scale: 0.9 + rng() * 0.35,
            yawRad: rng() * Math.PI * 2,
          });
        }
      }
    }
  }

  // South Creek & Lake bank willows
  const creekPolyline = CAMPUS_WATERS[3].polyline ?? [];
  for (let i = 0; i < creekPolyline.length - 1; i++) {
    const [ax, az] = creekPolyline[i];
    const [bx, bz] = creekPolyline[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.floor(segLen / 22));
    const nx = -(bz - az) / Math.max(1e-4, segLen);
    const nz = (bx - ax) / Math.max(1e-4, segLen);
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      const mx = ax + (bx - ax) * t;
      const mz = az + (bz - az) * t;
      const side = (i + s) % 2 === 0 ? 1 : -1;
      const offset = 7.5 + rng() * 2.5;
      const px = mx + nx * side * offset;
      const pz = mz + nz * side * offset;
      if (isSafeTreePos(px, pz)) {
        willowPlacements.push({
          x: Number(px.toFixed(2)),
          z: Number(pz.toFixed(2)),
          scale: 0.88 + rng() * 0.32,
          yawRad: rng() * Math.PI * 2,
        });
      }
    }
  }

  // Extra ring of willows around South Lake & North Lake east shore
  const lakeBankAnchors: Array<[number, number]> = [
    [190.0, 236.0], [202.0, 248.0], [218.0, 294.0], [254.0, 298.0], [268.0, 260.0],
    [288.0, 222.0], [295.0, 185.0], [285.0, 160.0], [272.0, 245.0], [238.0, 244.0],
    [164.0, 230.0], [148.0, 212.0], [130.0, 162.0], [104.0, 164.0], [66.0, 162.0],
    [18.0, 174.0], [-42.0, 192.0], [-74.0, 214.0], [-115.0, 262.0], [-150.0, 228.0],
  ];
  for (const [lx, lz] of lakeBankAnchors) {
    if (isSafeTreePos(lx, lz)) {
      willowPlacements.push({
        x: lx,
        z: lz,
        scale: 0.92 + rng() * 0.3,
        yawRad: rng() * Math.PI * 2,
      });
    }
  }

  // 2. Sakura Trees (>= 60) along Keyuan Avenue, Central Quad, Lawn Edges & Dorm Courtyards
  const sakuraPlacements: FoliagePlacement[] = [];
  const keyuanLine = CAMPUS_ROADS.find((r) => r.id === 'PED_KEYUAN')?.points ?? [];
  for (let i = 0; i < keyuanLine.length - 1; i++) {
    const [ax, az] = keyuanLine[i];
    const [bx, bz] = keyuanLine[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.floor(segLen / 14));
    const nx = -(bz - az) / Math.max(1e-4, segLen);
    const nz = (bx - ax) / Math.max(1e-4, segLen);
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      const mx = ax + (bx - ax) * t;
      const mz = az + (bz - az) * t;
      for (const side of [-1, 1]) {
        const offset = 7.5 + rng() * 1.5;
        const px = mx + nx * side * offset;
        const pz = mz + nz * side * offset;
        if (isSafeTreePos(px, pz)) {
          sakuraPlacements.push({
            x: Number(px.toFixed(2)),
            z: Number(pz.toFixed(2)),
            scale: 0.9 + rng() * 0.3,
            yawRad: rng() * Math.PI * 2,
          });
        }
      }
    }
  }

  // Sakura clusters near Great Lawn, Library Plaza, Fountain Peninsula & Book Colleges
  const sakuraClusters: Array<[number, number]> = [
    // Lawn perimeter & Fountain Promenade
    [146, 192], [156, 206], [164, 184], [124, 212], [116, 232], [96, 260],
    [72, 272], [35, 282], [-8, 286], [-42, 268], [-55, 238], [-22, 218],
    [18, 206], [58, 198], [94, 196], [140, 224], [112, 250], [82, 248],
    // Central Quad & Library North
    [176, 108], [212, 106], [188, 96], [152, 58], [134, 48], [15, -2],
    [-25, -8], [-44, -22], [38, -22], [112, -26],
    // Kedao / Dadao / Shangdao Courtyards
    [372, -32], [374, -52], [378, -80], [382, -104], [392, -130], [396, -150],
    [362, -16], [364, -92], [376, -142],
    // Zhongke East Gate, South Gate & Crescent Framing
    [454, -242], [454, -216], [484, -242], [484, -216], [442, -239], [442, -220],
    [48, 344], [84, 344], [42, 372], [90, 372],
    [-38, 136], [-8, 138], [24, 136], [56, 134],
    // SEM North Rotunda Courtyard (vis_02) + South Quad, SIST, SPST, SLST & SCA Academic Courtyards
    [35, 36], [50, 34], [66, 36], [34, 48], [62, 52],
    [44, 92], [70, 91], [98, 92], [46, 108], [76, 109], [102, 108],
    [36, -110], [60, -110], [88, -111], [40, -129], [70, -130], [96, -129],
    [-152, -88], [-132, -92], [-146, -72], [-84, 64], [-68, 78],
    [4, -326], [36, -320], [16, -298], [78, -296], [102, -292],
  ];
  for (const [sx, sz] of sakuraClusters) {
    if (isSafeTreePos(sx, sz)) {
      sakuraPlacements.push({
        x: sx,
        z: sz,
        scale: 0.92 + rng() * 0.28,
        yawRad: rng() * Math.PI * 2,
      });
    }
  }

  // 3. Camphor / Ginkgo Trees (>= 95) along Campus Vehicular Loops, East Gate & Crescent
  const camphorPlacements: FoliagePlacement[] = [];
  const loopRoadIds = ['R_INT_N_W', 'R_INT_N', 'R_INT_E_N', 'R_INT_E_MID', 'R_INT_E_S', 'R_INT_S1', 'R_INT_S2', 'R_INT_W', 'R_INT_NE_1', 'R_INT_NE_2', 'ART_HUANKE'];
  for (const rid of loopRoadIds) {
    const road = CAMPUS_ROADS.find((r) => r.id === rid);
    if (!road) continue;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, az] = road.points[i];
      const [bx, bz] = road.points[i + 1];
      const segLen = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.floor(segLen / 20));
      const nx = -(bz - az) / Math.max(1e-4, segLen);
      const nz = (bx - ax) / Math.max(1e-4, segLen);
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const mx = ax + (bx - ax) * t;
        const mz = az + (bz - az) * t;
        for (const side of [-1, 1]) {
          const offset = road.width * 0.5 + 3.2 + rng() * 1.5;
          const px = mx + nx * side * offset;
          const pz = mz + nz * side * offset;
          if (isSafeTreePos(px, pz)) {
            camphorPlacements.push({
              x: Number(px.toFixed(2)),
              z: Number(pz.toFixed(2)),
              scale: 0.95 + rng() * 0.35,
              yawRad: rng() * Math.PI * 2,
            });
          }
        }
      }
    }
  }

  // Curated Camphor trees framing Zhongke East Gate, South Gate, Crescent, Great Lawn, Sports Complex & Perimeter Greenbelt
  const curatedCamphors: Array<[number, number]> = [
    [438, -242], [448, -243], [460, -243], [482, -243], [492, -242],
    [438, -216], [448, -215], [460, -215], [482, -215], [492, -216],
    [452, -196], [452, -172], [478, -196], [478, -172],
    [54, 336], [78, 336], [36, 368], [96, 368],
    [-48, 224], [-62, 248], [138, 232], [116, 268], [168, 174], [182, 152],
    // Stadium & Outdoor Courts framing tree belt (vis_11, vis_12 background richness!)
    [548, -168], [548, -142], [548, -115], [548, -88], [548, -62],
    [458, -168], [458, -62], [482, -170], [518, -170], [482, -58], [518, -58],
    [562, -45], [562, -10], [562, 25], [562, 60], [562, 95], [562, 128],
    [442, 136], [472, 144], [508, 144], [538, 136],
  ];
  for (const [cx, cz] of curatedCamphors) {
    if (isSafeTreePos(cx, cz)) {
      camphorPlacements.push({
        x: cx,
        z: cz,
        scale: 1.0 + rng() * 0.28,
        yawRad: rng() * Math.PI * 2,
      });
    }
  }

  return [
    { id: 'zone_willows_waterfront', species: 'willow', placements: willowPlacements },
    { id: 'zone_sakura_avenue', species: 'sakura', placements: sakuraPlacements },
    { id: 'zone_camphor_avenue', species: 'camphor', placements: camphorPlacements },
  ];
}

export const CAMPUS_FOLIAGE_ZONES: FoliageZoneSpec[] = buildFoliageZones();

// ============================================================================
// Strikeable Props ("文明击打" Safe Environmental Props)
// ============================================================================

export const CAMPUS_STRIKEABLE_PROPS: StrikeablePropSpec[] = [
  // Near Default Spawn (135, 0, 200) & Great Lawn East
  {
    id: 'prop_spawn_crate_1',
    zone: 'library_central',
    position: { x: 138.8, y: 0, z: 196.2 },
    yawRad: 0.3,
    archetype: 'crate',
    radius: 0.65,
    height: 1.0,
    respawnSeconds: 10.0,
  },
  {
    id: 'prop_spawn_branch_1',
    zone: 'library_central',
    position: { x: 141.5, y: 0, z: 204.0 },
    yawRad: 1.1,
    archetype: 'branch_pile',
    radius: 0.8,
    height: 0.6,
    respawnSeconds: 12.0,
  },
  {
    id: 'prop_spawn_bollard_1',
    zone: 'library_central',
    position: { x: 147.0, y: 0, z: 197.5 },
    yawRad: 0,
    archetype: 'bollard',
    radius: 0.32,
    height: 0.95,
  },
  {
    id: 'prop_fountain_notice',
    zone: 'library_central',
    position: { x: 171.5, y: 0, z: 196.0 },
    yawRad: -0.4,
    archetype: 'notice_pillar',
    radius: 0.48,
    height: 2.2,
  },
  // Library Plaza (198.5, 0, 125.0)
  {
    id: 'prop_lib_notice_1',
    zone: 'library_central',
    position: { x: 202.2, y: 0, z: 121.5 },
    yawRad: -0.28,
    archetype: 'notice_pillar',
    radius: 0.48,
    height: 2.2,
  },
  {
    id: 'prop_lib_bell_1',
    zone: 'library_central',
    position: { x: 204.5, y: 0, z: 124.5 },
    yawRad: 0.2,
    archetype: 'lantern_bell',
    radius: 0.45,
    height: 2.6,
  },
  {
    id: 'prop_lib_bollard_1',
    zone: 'library_central',
    position: { x: 196.5, y: 0, z: 128.5 },
    yawRad: 0,
    archetype: 'bollard',
    radius: 0.32,
    height: 0.95,
  },
  // Service Center H1 (222.7, -87.2)
  {
    id: 'prop_svc_crate_1',
    zone: 'canteens_service_river',
    position: { x: 235.8, y: 0, z: -83.5 },
    yawRad: 0.4,
    archetype: 'crate',
    radius: 0.65,
    height: 1.0,
    respawnSeconds: 10.0,
  },
  {
    id: 'prop_svc_crate_2',
    zone: 'canteens_service_river',
    position: { x: 236.5, y: 0, z: -81.8 },
    yawRad: -0.2,
    archetype: 'crate',
    radius: 0.65,
    height: 1.0,
    respawnSeconds: 10.0,
  },
  {
    id: 'prop_svc_bollard_1',
    zone: 'canteens_service_river',
    position: { x: 239.0, y: 0, z: -90.0 },
    yawRad: 0,
    archetype: 'bollard',
    radius: 0.32,
    height: 0.95,
  },
  // Canteen 2 (280.1, -52.5)
  {
    id: 'prop_canteen2_crate_1',
    zone: 'canteens_service_river',
    position: { x: 260.0, y: 0, z: -48.5 },
    yawRad: 0.5,
    archetype: 'crate',
    radius: 0.65,
    height: 1.0,
    respawnSeconds: 10.0,
  },
  {
    id: 'prop_canteen2_notice_1',
    zone: 'canteens_service_river',
    position: { x: 258.5, y: 0, z: -55.0 },
    yawRad: 0.3,
    archetype: 'notice_pillar',
    radius: 0.48,
    height: 2.2,
  },
  // East Gate (470.0, -229.4)
  {
    id: 'prop_gate_east_bollard_1',
    zone: 'zhongke_gate_garage',
    position: { x: 465.2, y: 0, z: -224.0 },
    yawRad: 0,
    archetype: 'bollard',
    radius: 0.32,
    height: 0.95,
  },
  {
    id: 'prop_gate_east_notice',
    zone: 'zhongke_gate_garage',
    position: { x: 464.5, y: 0, z: -235.0 },
    yawRad: 0,
    archetype: 'notice_pillar',
    radius: 0.48,
    height: 2.2,
  },
  // Sakura Avenue & Central Quad
  {
    id: 'prop_sakura_branch_1',
    zone: 'teaching_east',
    position: { x: 23.5, y: 0, z: 32.0 },
    yawRad: 0.7,
    archetype: 'branch_pile',
    radius: 0.8,
    height: 0.6,
    respawnSeconds: 12.0,
  },
  {
    id: 'prop_sakura_bell_1',
    zone: 'teaching_east',
    position: { x: 34.0, y: 0, z: 85.0 },
    yawRad: 0.2,
    archetype: 'lantern_bell',
    radius: 0.45,
    height: 2.6,
  },
  {
    id: 'prop_sakura_branch_2',
    zone: 'teaching_west',
    position: { x: -16.0, y: 0, z: -45.0 },
    yawRad: 2.1,
    archetype: 'branch_pile',
    radius: 0.8,
    height: 0.6,
    respawnSeconds: 12.0,
  },
  // Gymnasium Sports Courtyard (382.4, 36.6)
  {
    id: 'prop_gym_dummy_1',
    zone: 'sports_dorm',
    position: { x: 332.0, y: 0, z: 54.0 },
    yawRad: -0.3,
    archetype: 'training_dummy',
    radius: 0.45,
    height: 1.75,
  },
  {
    id: 'prop_gym_dummy_2',
    zone: 'sports_dorm',
    position: { x: 334.5, y: 0, z: 58.0 },
    yawRad: -0.3,
    archetype: 'training_dummy',
    radius: 0.45,
    height: 1.75,
  },
  {
    id: 'prop_gym_bell_1',
    zone: 'sports_dorm',
    position: { x: 336.0, y: 0, z: 44.0 },
    yawRad: 0,
    archetype: 'lantern_bell',
    radius: 0.45,
    height: 2.6,
  },
];

// ============================================================================
// Street Lamp Positions (Campus Loop, River Promenade, Plazas)
// ============================================================================

function buildStreetLampPositions(): Vec3[] {
  const lamps: Vec3[] = [];
  const targetRoadIds = [
    'R_INT_N_W',
    'R_INT_N',
    'R_INT_E_N',
    'R_INT_E_MID',
    'R_INT_E_S',
    'R_INT_S1',
    'R_INT_S2',
    'R_INT_W',
    'PED_KEYUAN',
    'PED_RIVER_EAST',
  ];
  for (const rid of targetRoadIds) {
    const road = CAMPUS_ROADS.find((r) => r.id === rid);
    if (!road) continue;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, az] = road.points[i];
      const [bx, bz] = road.points[i + 1];
      const segLen = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.floor(segLen / 34));
      const nx = -(bz - az) / Math.max(1e-4, segLen);
      const nz = (bx - ax) / Math.max(1e-4, segLen);
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const mx = ax + (bx - ax) * t;
        const mz = az + (bz - az) * t;
        const side = (i + s) % 2 === 0 ? 1 : -1;
        const offset = road.width * 0.5 + 1.1;
        const lx = Number((mx + nx * side * offset).toFixed(2));
        const lz = Number((mz + nz * side * offset).toFixed(2));
        if (!isNearAnyBuilding(lx, lz, 1.5)) {
          lamps.push({ x: lx, y: 0, z: lz });
        }
      }
    }
  }
  // Key plaza lamps (Library Plaza, Fountain Plaza, Crescent, East Gate, East Garage approach)
  lamps.push(
    { x: 192.0, y: 0, z: 126.0 },
    { x: 204.0, y: 0, z: 122.0 },
    { x: 189.0, y: 0, z: 136.0 },
    { x: 206.0, y: 0, z: 134.0 },
    { x: 173.0, y: 0, z: 191.0 },
    { x: 187.5, y: 0, z: 208.0 },
    { x: 173.0, y: 0, z: 209.0 },
    { x: 138.0, y: 0, z: 205.0 },
    { x: 122.0, y: 0, z: 192.0 },
    { x: 460.0, y: 0, z: -222.5 },
    { x: 460.0, y: 0, z: -236.3 },
    { x: 480.0, y: 0, z: -222.5 },
    { x: 480.0, y: 0, z: -236.3 },
    { x: 452.0, y: 0, z: -222.5 },
    { x: 452.0, y: 0, z: -236.3 },
    { x: 468.5, y: 0, z: -158.0 },
    { x: 468.5, y: 0, z: -146.5 },
    { x: 42.0, y: 0, z: 158.0 },
    { x: -12.0, y: 0, z: 162.0 }
  );
  return lamps;
}

export const STREET_LAMP_POSITIONS: Vec3[] = buildStreetLampPositions();

// ============================================================================
// Curated Campus Turf Quads, Plaza Granite & Street Furniture
// ============================================================================

export interface CampusTurfSpec {
  id: string;
  zone: CampusZoneId;
  kind: 'lawn' | 'plaza_granite';
  polygon: Array<[number, number]>;
  elevationY: number;
}

export const CAMPUS_TURF_QUADS: CampusTurfSpec[] = [
  {
    id: 'TURF_SPST_QUAD',
    zone: 'teaching_west',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [-164, -92],
      [-146, -108],
      [-118, -96],
      [-120, -72],
      [-154, -64],
    ],
  },
  {
    id: 'TURF_SIST_QUAD',
    zone: 'teaching_east',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [22, -134],
      [106, -136],
      [106, -106],
      [28, -102],
    ],
  },
  {
    id: 'TURF_SLST_QUAD',
    zone: 'north_research',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [-12, -338],
      [50, -328],
      [50, -286],
      [-8, -294],
    ],
  },
  {
    id: 'TURF_SCA_QUAD',
    zone: 'teaching_west',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [-94, 54],
      [-60, 50],
      [-58, 92],
      [-96, 90],
    ],
  },
  {
    id: 'TURF_SEM_NORTH_COURT',
    zone: 'teaching_east',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [27, 30],
      [73, 30],
      [73, 54],
      [27, 54],
    ],
  },
  {
    id: 'TURF_SEM_QUAD',
    zone: 'teaching_east',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [30, 88],
      [114, 86],
      [114, 114],
      [32, 114],
    ],
  },
  {
    id: 'TURF_DORM_COURTYARD_N',
    zone: 'sports_dorm',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [356, -150],
      [386, -150],
      [378, -50],
      [348, -50],
    ],
  },
  {
    id: 'TURF_DORM_COURTYARD_S',
    zone: 'sports_dorm',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [308, 46],
      [340, 46],
      [332, 86],
      [298, 84],
    ],
  },
  {
    id: 'TURF_EAST_GATE_MEDIAN_N',
    zone: 'zhongke_gate_garage',
    kind: 'lawn',
    elevationY: -0.005,
    polygon: [
      [430, -245],
      [490, -245],
      [490, -236],
      [430, -236],
    ],
  },
  {
    id: 'TURF_EAST_GATE_MEDIAN_S',
    zone: 'zhongke_gate_garage',
    kind: 'lawn',
    elevationY: -0.005,
    polygon: [
      [430, -222],
      [490, -222],
      [490, -213],
      [430, -213],
    ],
  },
  {
    id: 'PLAZA_EAST_GATE',
    zone: 'zhongke_gate_garage',
    kind: 'plaza_granite',
    elevationY: -0.008,
    polygon: [
      [454, -241],
      [488, -241],
      [488, -218],
      [454, -218],
    ],
  },
  {
    id: 'PLAZA_LIB_NORTH',
    zone: 'library_central',
    kind: 'plaza_granite',
    elevationY: 0.002,
    polygon: [
      [182, 118],
      [208, 116],
      [212, 138],
      [184, 140],
    ],
  },
  {
    id: 'PLAZA_CRESCENT_NORTH',
    zone: 'library_central',
    kind: 'plaza_granite',
    elevationY: 0.002,
    polygon: [
      [-42, 150],
      [62, 144],
      [64, 160],
      [-40, 166],
    ],
  },
  {
    id: 'TURF_KEYUAN_CENTER_W',
    zone: 'teaching_west',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [-26, 62],
      [10, 58],
      [18, 114],
      [-22, 118],
    ],
  },
  {
    id: 'TURF_SLST_EAST',
    zone: 'north_research',
    kind: 'lawn',
    elevationY: -0.01,
    polygon: [
      [62, -310],
      [114, -304],
      [114, -280],
      [62, -286],
    ],
  },
];

export interface CampusFlowerbedSpec {
  id: string;
  zone: CampusZoneId;
  center: Vec2;
  width: number;
  depth: number;
  rotationYDeg: number;
  bloomColor: string;
}

export const CAMPUS_FLOWERBEDS: CampusFlowerbedSpec[] = [
  { id: 'fb_east_gate_nw', zone: 'zhongke_gate_garage', center: { x: 460.0, z: -237.5 }, width: 9.0, depth: 2.2, rotationYDeg: 0, bloomColor: '#E86A8A' },
  { id: 'fb_east_gate_sw', zone: 'zhongke_gate_garage', center: { x: 460.0, z: -221.3 }, width: 9.0, depth: 2.2, rotationYDeg: 0, bloomColor: '#E86A8A' },
  { id: 'fb_east_gate_ne', zone: 'zhongke_gate_garage', center: { x: 480.0, z: -237.5 }, width: 9.0, depth: 2.2, rotationYDeg: 0, bloomColor: '#F5B041' },
  { id: 'fb_east_gate_se', zone: 'zhongke_gate_garage', center: { x: 480.0, z: -221.3 }, width: 9.0, depth: 2.2, rotationYDeg: 0, bloomColor: '#F5B041' },
  { id: 'fb_lib_plaza_w', zone: 'library_central', center: { x: 196.5, z: 121.0 }, width: 4.5, depth: 1.8, rotationYDeg: -16.5, bloomColor: '#F28FB0' },
  { id: 'fb_lib_plaza_e', zone: 'library_central', center: { x: 205.5, z: 121.0 }, width: 4.5, depth: 1.8, rotationYDeg: -16.5, bloomColor: '#F28FB0' },
  { id: 'fb_fountain_nw', zone: 'library_central', center: { x: 169.5, z: 192.0 }, width: 4.0, depth: 1.6, rotationYDeg: 45, bloomColor: '#F59E0B' },
  { id: 'fb_fountain_sw', zone: 'library_central', center: { x: 169.5, z: 208.0 }, width: 4.0, depth: 1.6, rotationYDeg: -45, bloomColor: '#E86A8A' },
  { id: 'fb_lawn_prom_1', zone: 'library_central', center: { x: 75.0, z: 175.0 }, width: 7.5, depth: 2.0, rotationYDeg: 6, bloomColor: '#F28FB0' },
  { id: 'fb_lawn_prom_2', zone: 'library_central', center: { x: 112.0, z: 184.0 }, width: 7.5, depth: 2.0, rotationYDeg: 10, bloomColor: '#F5B041' },
  { id: 'fb_crescent_w', zone: 'library_central', center: { x: -12.0, z: 152.0 }, width: 7.0, depth: 1.8, rotationYDeg: -4, bloomColor: '#F28FB0' },
  { id: 'fb_crescent_e', zone: 'library_central', center: { x: 28.0, z: 149.0 }, width: 7.0, depth: 1.8, rotationYDeg: -4, bloomColor: '#F5B041' },
  { id: 'fb_sem_north_1', zone: 'teaching_east', center: { x: 42.0, z: 33.5 }, width: 6.5, depth: 1.8, rotationYDeg: -2, bloomColor: '#F28FB0' },
  { id: 'fb_sem_north_2', zone: 'teaching_east', center: { x: 59.0, z: 33.5 }, width: 6.5, depth: 1.8, rotationYDeg: -2, bloomColor: '#F5B041' },
  { id: 'fb_sem_court_w', zone: 'teaching_east', center: { x: 56.0, z: 92.0 }, width: 6.5, depth: 1.8, rotationYDeg: -1.5, bloomColor: '#F28FB0' },
  { id: 'fb_sem_court_e', zone: 'teaching_east', center: { x: 84.0, z: 108.0 }, width: 6.5, depth: 1.8, rotationYDeg: -1.5, bloomColor: '#F5B041' },
  { id: 'fb_sist_court_1', zone: 'teaching_east', center: { x: 50.0, z: -126.0 }, width: 7.0, depth: 1.8, rotationYDeg: -2, bloomColor: '#E86A8A' },
  { id: 'fb_sist_court_2', zone: 'teaching_east', center: { x: 82.0, z: -126.5 }, width: 7.0, depth: 1.8, rotationYDeg: -2, bloomColor: '#F5B041' },
  { id: 'fb_keyuan_ave_1', zone: 'teaching_west', center: { x: -6.0, z: 68.0 }, width: 6.5, depth: 1.8, rotationYDeg: 78, bloomColor: '#F28FB0' },
  { id: 'fb_keyuan_ave_2', zone: 'teaching_west', center: { x: -2.0, z: 92.0 }, width: 6.5, depth: 1.8, rotationYDeg: 78, bloomColor: '#F59E0B' },
];

export interface CampusBenchSpec {
  id: string;
  zone: CampusZoneId;
  position: Vec2;
  rotationYDeg: number;
}

export const CAMPUS_BENCHES: CampusBenchSpec[] = [
  // Great Lawn & Fountain Promenade
  { id: 'bench_spawn_1', zone: 'library_central', position: { x: 132.5, z: 196.0 }, rotationYDeg: 0 },
  { id: 'bench_spawn_2', zone: 'library_central', position: { x: 141.0, z: 205.0 }, rotationYDeg: 180 },
  { id: 'bench_fountain_1', zone: 'library_central', position: { x: 172.0, z: 200.0 }, rotationYDeg: 90 },
  { id: 'bench_fountain_2', zone: 'library_central', position: { x: 180.6, z: 191.0 }, rotationYDeg: 0 },
  { id: 'bench_fountain_3', zone: 'library_central', position: { x: 180.6, z: 209.0 }, rotationYDeg: 180 },
  // Library Plaza
  { id: 'bench_lib_1', zone: 'library_central', position: { x: 192.5, z: 127.0 }, rotationYDeg: 75 },
  { id: 'bench_lib_2', zone: 'library_central', position: { x: 203.0, z: 123.5 }, rotationYDeg: -105 },
  // Life River West & East Promenade
  { id: 'bench_river_1', zone: 'canteens_service_river', position: { x: 215.0, z: -120.0 }, rotationYDeg: 72 },
  { id: 'bench_river_2', zone: 'canteens_service_river', position: { x: 203.0, z: -20.0 }, rotationYDeg: 72 },
  { id: 'bench_river_3', zone: 'canteens_service_river', position: { x: 188.0, z: 72.0 }, rotationYDeg: 72 },
  { id: 'bench_river_4', zone: 'canteens_service_river', position: { x: 256.0, z: -10.0 }, rotationYDeg: -108 },
  // Zhongke East Gate Welcome Plaza
  { id: 'bench_gate_e1', zone: 'zhongke_gate_garage', position: { x: 461.5, z: -235.5 }, rotationYDeg: 0 },
  { id: 'bench_gate_e2', zone: 'zhongke_gate_garage', position: { x: 461.5, z: -223.3 }, rotationYDeg: 180 },
];

// ============================================================================
// Zone Lookup Helper
// ============================================================================

export function inferCampusZone(x: number, z: number): CampusZoneId {
  const libLocal = libraryWorldToLocal(x, 0, z);
  if (
    (libLocal.x >= -46.8 && libLocal.x <= -28.0 && libLocal.z >= -39.5 && libLocal.z <= -20.5) ||
    (libLocal.x >= -28.5 && libLocal.x <= 28.5 && libLocal.z >= -42.5 && libLocal.z <= -1.5)
  ) {
    return 'library_interior';
  }
  if (z < -235) return 'north_research';
  if (x > 330 && z >= -240 && z <= -195) return 'zhongke_gate_garage';
  if (x > 290 && z > -195) return 'sports_dorm';
  if (x >= 175 && z >= -235 && z <= 105) return 'canteens_service_river';
  if (z >= 105 && x >= -140 && x <= 310) return 'library_central';
  if (x < 0) return 'teaching_west';
  return 'teaching_east';
}
