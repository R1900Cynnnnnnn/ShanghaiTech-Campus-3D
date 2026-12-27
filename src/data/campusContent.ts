import type {
  DigitalAvatarDescriptor,
  LandmarkContent,
  NpcDialogueSet,
  OpeningHoursRule,
} from '../types/campus';

/**
 * 11 Canonical Opening Hours Rules for ShanghaiTech Zhangjiang Campus.
 * IDs are matched by CampusRegistry.getFacilityStatus() and BuildingSpec.openHoursRuleId.
 */
export const OPENING_HOURS_RULES: OpeningHoursRule[] = [
  {
    id: 'library',
    mode: 'daily_ranges',
    ranges: [{ start: '07:30', end: '23:00' }],
    closingSoonMinutes: 20,
    closedLabel: '已闭馆 (07:30–23:00)',
  },
  {
    id: 'canteen_1',
    mode: 'daily_ranges',
    ranges: [
      { start: '07:00', end: '09:00' },
      { start: '11:00', end: '13:00' },
      { start: '17:00', end: '19:00' },
    ],
    closingSoonMinutes: 15,
    closedLabel: '非供餐时段 (07/11/17点开餐)',
  },
  {
    id: 'canteen_2',
    mode: 'daily_ranges',
    ranges: [
      { start: '07:00', end: '09:00' },
      { start: '11:00', end: '13:00' },
      { start: '17:00', end: '19:00' },
    ],
    closingSoonMinutes: 15,
    closedLabel: '非供餐时段 (全家24H营业)',
  },
  {
    id: 'canteen_3',
    mode: 'daily_ranges',
    ranges: [
      { start: '07:00', end: '09:00' },
      { start: '11:00', end: '13:00' },
      { start: '17:00', end: '19:00' },
    ],
    closingSoonMinutes: 15,
    closedLabel: '非供餐时段 (07/11/17点开餐)',
  },
  {
    id: 'family_mart',
    mode: 'always',
    ranges: [{ start: '00:00', end: '24:00' }],
  },
  {
    id: 'service_center',
    mode: 'weekday_only',
    ranges: [{ start: '08:00', end: '17:00' }],
    closingSoonMinutes: 20,
    closedLabel: '窗口休息 (工作日 08:00–17:00)',
  },
  {
    id: 'gym',
    mode: 'daily_ranges',
    ranges: [{ start: '11:00', end: '22:00' }],
    closingSoonMinutes: 15,
    closedLabel: '已闭馆 (11:00–22:00)',
  },
  {
    id: 'dorm_gate',
    mode: 'daily_ranges',
    ranges: [{ start: '06:00', end: '23:00' }],
    closingSoonMinutes: 15,
    closedLabel: '晚归请刷一卡通通行',
  },
  {
    id: 'gate_east',
    mode: 'always',
    ranges: [{ start: '00:00', end: '24:00' }],
  },
  {
    id: 'garage',
    mode: 'daily_ranges',
    ranges: [{ start: '17:00', end: '09:00' }],
    closingSoonMinutes: 20,
    closedLabel: '仅限授权车辆 (临停 17:00–09:00)',
  },
  {
    id: 'schools_teach',
    mode: 'daily_ranges',
    ranges: [{ start: '07:00', end: '22:30' }],
    closingSoonMinutes: 20,
    closedLabel: '晚间门禁 (实验室刷卡进出)',
  },
];

/**
 * 18 Authentic ShanghaiTech Campus Landmarks.
 * Every tagLine is <= 18 chars; inspectLines is strictly 1-2 concise lines.
 */
export const LANDMARK_CONTENTS: LandmarkContent[] = [
  {
    id: 'library',
    code: 'LIB',
    category: 'academic',
    iconId: 'book',
    nameZh: '图书馆',
    nickname: '临水书卷',
    tagLine: '临水书卷 · 可进室内',
    inspectLines: [
      '1F 设建校十年展厅与静音舱，2–4F 为静谧阅览区与玻璃讨论室。',
      '开放时间 07:30–23:00，2F 连廊天桥可俯瞰中庭与窗外人工湖。',
    ],
    hoursRuleId: 'library',
    teleportPos: [198.5, 0, 125.0],
    teleportYaw: -0.7,
    hasInterior: true,
  },
  {
    id: 'teaching_center',
    code: 'TC',
    category: 'academic',
    iconId: 'building',
    nameZh: '公共教学中心',
    nickname: '教中',
    tagLine: '公共阶梯教室与报告厅',
    inspectLines: [
      '早八铃声最先响起的新月东翼教学楼，承载通识大课与学术讲座。',
      '穿过连廊可直抵图书馆北桥与校前大草坪。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [107.0, 0, 118.0],
    teleportYaw: 0.0,
  },
  {
    id: 'sist',
    code: 'SIST',
    category: 'academic',
    iconId: 'building',
    nameZh: '信息学院',
    nickname: '信息科学与技术学院',
    tagLine: 'GeekPie与算力摇篮',
    inspectLines: [
      '算法、芯片与开源社区在此生长，1A/1B/1C 主楼夜间常与星光同亮。',
      '2F 驻扎 GeekPie 极客社团，下沉广场连廊直通各科研楼翼。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [-16.0, 0, -52.0],
    teleportYaw: -Math.PI * 0.45,
  },
  {
    id: 'spst',
    code: 'SPST',
    category: 'academic',
    iconId: 'building',
    nameZh: '物质学院',
    nickname: '物质科学与技术学院',
    tagLine: '探微物质本源科研群',
    inspectLines: [
      '暖红砖与预制石材勾勒斜向翼楼，分子与光子在超净间内交织。',
      '首层架空连廊与西侧水景共同构成校园西翼科研轴线。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [-32.0, 0, -55.0],
    teleportYaw: Math.PI * 0.5,
  },
  {
    id: 'slst',
    code: 'SLST',
    category: 'academic',
    iconId: 'building',
    nameZh: '生命学院 · L楼',
    nickname: '生命科学与技术学院',
    tagLine: '解码生命律动实验群',
    inspectLines: [
      '标志性 L 型双翼坐落于北区海科路一侧，毗邻 iHuman 研究所。',
      '跨学科实验室昼夜运转，探索细胞、基因与生命健康的未知边界。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [30.0, 0, -230.0],
    teleportYaw: Math.PI,
  },
  {
    id: 'sca',
    code: 'SCA',
    category: 'academic',
    iconId: 'building',
    nameZh: '创意与艺术学院',
    nickname: '创艺学院',
    tagLine: '科艺融合工坊与影棚',
    inspectLines: [
      '陶土红砖与展厅落地玻璃错落相接，声音与交互装置在此诞生。',
      '与校史馆、人文学院环抱中央庭院，为理工校园注入柔和弧度。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [-32.0, 0, 72.0],
    teleportYaw: Math.PI * 0.5,
  },
  {
    id: 'sem',
    code: 'SEM',
    category: 'academic',
    iconId: 'building',
    nameZh: '创业与管理学院',
    nickname: '创管学院',
    tagLine: '科技与商业思维交汇',
    inspectLines: [
      '半月形合院与圆形报告鼓楼相映，硬核科研在此对接产业创新。',
      '向西接科苑路林荫中轴，向南可望见校前大草坪。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [25.5, 0, 68.0],
    teleportYaw: -1.48,
  },
  {
    id: 'bme',
    code: 'BME',
    category: 'academic',
    iconId: 'building',
    nameZh: '生医工学院',
    nickname: '生物医学工程学院',
    tagLine: '智能医学影像与仪器',
    inspectLines: [
      '医工交叉前沿阵地，精密医学仪器与智能算法直接服务生命关怀。',
      '紧邻信息学院东翼与生命河畔跨河暖廊。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [134.0, 0, -82.0],
    teleportYaw: Math.PI,
  },
  {
    id: 'service_center',
    code: 'H1',
    category: 'life',
    iconId: 'building',
    nameZh: '校园服务中心',
    nickname: 'H1楼',
    tagLine: '一卡通与场地预约窗口',
    inspectLines: [
      '1F 大厅办理一卡通补卡、教室预约与后勤事务（工作日 08:00–17:00）。',
      '跨过东侧生命河景观人行桥，即可抵达一食堂与二食堂美食广场。',
    ],
    hoursRuleId: 'service_center',
    teleportPos: [238.0, 0, -87.0],
    teleportYaw: Math.PI * 0.5,
  },
  {
    id: 'canteen_1',
    code: 'C1',
    category: 'life',
    iconId: 'food',
    nameZh: '一食堂 · 丝路',
    nickname: '丝路餐厅',
    tagLine: '清真大盘鸡拌面与烘焙',
    inspectLines: [
      '丝路风味、清真大盘鸡拌面与耐思烘焙常年人气爆棚。',
      '供餐时段 07:00–09:00 / 11:00–13:00 / 17:00–19:00。',
    ],
    hoursRuleId: 'canteen_1',
    teleportPos: [288.0, 0, -142.0],
    teleportYaw: -Math.PI * 0.5,
  },
  {
    id: 'canteen_2',
    code: 'C2',
    category: 'life',
    iconId: 'food',
    nameZh: '二食堂 · 尚科',
    nickname: '尚科美食广场',
    tagLine: '麻辣香锅与24H全家',
    inspectLines: [
      '1F 汇集自选快餐、麻辣香锅与 24 小时营业的全家便利店。',
      '2F 设风味档口与西餐厅，是早八补给与夜宵续命的核心驿站。',
    ],
    hoursRuleId: 'canteen_2',
    teleportPos: [302.0, 0, -52.5],
    teleportYaw: Math.PI * 0.5,
  },
  {
    id: 'canteen_3',
    code: 'C3',
    category: 'life',
    iconId: 'food',
    nameZh: '三食堂 · 白玉兰',
    nickname: '白玉兰餐厅',
    tagLine: '白玉兰大众餐与教工餐',
    inspectLines: [
      '1F 提供家常小炒与各地面点，2F 设教工餐厅与安静聚餐席位。',
      '毗邻五号、六号学生公寓与生命河东岸步行街。',
    ],
    hoursRuleId: 'canteen_3',
    teleportPos: [218.5, 0, 54.5],
    teleportYaw: -1.55,
  },
  {
    id: 'gym',
    code: 'GYM',
    category: 'life',
    iconId: 'building',
    nameZh: '上科大体育馆',
    nickname: '活力游鱼',
    tagLine: '双心椭圆游鱼流线场馆',
    inspectLines: [
      '地埋一层搭配流线斜屋面，俯瞰如一尾游鱼延伸至 400m 田径场。',
      '开放时间 11:00–22:00，东侧室外网球与篮球场夜间配高杆照明。',
    ],
    hoursRuleId: 'gym',
    teleportPos: [324.0, 0, 42.0],
    teleportYaw: -Math.PI * 0.5,
  },
  {
    id: 'admin_center',
    code: 'ADM',
    category: 'academic',
    iconId: 'building',
    nameZh: '行政中心',
    nickname: '校部',
    tagLine: '校务统筹与书院协同枢纽',
    inspectLines: [
      '新月西翼弧形柱廊面朝校前大草坪，践行「立志、成才、报国、裕民」校训。',
      '联动科道、大道、上道三大本科生书院，支撑小规模精品育人。',
    ],
    hoursRuleId: 'schools_teach',
    teleportPos: [-58.0, 0, 148.0],
    teleportYaw: 0.0,
  },
  {
    id: 'tower',
    code: 'TOWER',
    category: 'landmark',
    iconId: 'building',
    nameZh: '景观塔 · 物质塔',
    nickname: '物质塔',
    tagLine: '87.3m · 校前精神地标',
    inspectLines: [
      '9 层逐层悬挑钢构重构中国古塔意象，全校最高 87.3 米地标。',
      '矗立于图书馆南侧人工湖畔，柔和塔灯守护每一次深夜归途。',
    ],
    hoursRuleId: 'gate_east',
    teleportPos: [175.0, 0, 279.0],
    teleportYaw: -Math.PI * 0.5,
  },
  {
    id: 'gate_east',
    code: 'GATE 1',
    category: 'landmark',
    iconId: 'gate',
    nameZh: '东门 · 中科门',
    nickname: '中科路1号',
    tagLine: '中科路1号 · 智慧道闸',
    inspectLines: [
      '中科路 1 号核心门户，配备自动升降道闸与行人刷卡闸机。',
      '校内道路限速 20km/h，出东门沿中科路跨向阳河即达地铁 13 号线。',
    ],
    hoursRuleId: 'gate_east',
    teleportPos: [458.0, 0, -229.4],
    teleportYaw: -Math.PI * 0.5,
  },
  {
    id: 'sakura_avenue',
    code: 'SAKURA',
    category: 'landmark',
    iconId: 'tree',
    nameZh: '科苑路樱花大道',
    nickname: '樱花大道',
    tagLine: '花瓣微风与学术林荫轴',
    inspectLines: [
      '科苑路贯穿南北科研主轴，两侧樱花与香樟随微风轻摇落瓣。',
      '每日 12:00 与 18:00 可在此聆听 VOT 校园广播钟声回响。',
    ],
    hoursRuleId: 'gate_east',
    teleportPos: [-12.0, 0, -45.0],
    teleportYaw: 0.0,
  },
  {
    id: 'riverside',
    code: 'RIVER',
    category: 'landmark',
    iconId: 'tree',
    nameZh: '生命河垂柳岸',
    nickname: '生命河畔',
    tagLine: '黑天鹅栖息地 · 听风赏柳',
    inspectLines: [
      '生命河蜿蜒分隔教学科研区与东侧生活区，岸边垂柳与木栈道相连。',
      '驻足河畔桥梁常能偶遇黑天鹅巡游，傍晚 18:00 落日倒映水面。',
    ],
    hoursRuleId: 'gate_east',
    teleportPos: [215.0, 0, -12.5],
    teleportYaw: -Math.PI * 0.5,
  },
];

/**
 * 23 Canonical NPC Dialogue Sets matching every dialogueId in src/data/npcSchedules.ts.
 */
export const NPC_DIALOGUE_SETS: NpcDialogueSet[] = [
  // ---- 6 Staff ----
  {
    id: 'staff_gate_east',
    archetype: 'admin',
    name: '陈师傅',
    roleTag: '东门值守 · 中科路1号',
    defaultLines: [
      '同学你好，刷一卡通即可通过闸机，校内车速限 20km/h。',
      '出东门直走跨过向阳河桥，就是地铁 13 号线中科路站。',
    ],
    timeOverrides: [
      {
        from: '11:55',
        to: '12:20',
        line: '听，VOT 午间广播响啦！快去一、二食堂赶热乎饭菜吧。',
      },
      {
        from: '22:30',
        to: '05:30',
        line: '夜深了，回宿舍注意来车，晚归刷一卡通照常进门。',
      },
    ],
    topics: [
      {
        key: 'gate_rule',
        label: '道闸通行',
        line: '车辆靠近 8 米自动识别抬杆，也可以按 [E] 手动刷卡放行。',
      },
    ],
    strikeSafetyLine: '文明校园，咱们不兴动手脚哈，有精力去体育馆挥拍！',
  },
  {
    id: 'staff_gate_south',
    archetype: 'admin',
    name: '赵师傅',
    roleTag: '南门值守 · 华夏中路393号',
    defaultLines: [
      '欢迎来到华夏中路 393 号正门，正前方就是校前大草坪与物质塔。',
      '进出车辆请留意广场礼仪通行线，慢行礼让行人。',
    ],
    timeOverrides: [
      {
        from: '17:55',
        to: '18:20',
        line: '傍晚六点广播准时响起，大草坪和人工湖边的晚霞正好。',
      },
    ],
    strikeSafetyLine: '南门岗位讲究文明礼貌，安全栏杆可不是沙包哦。',
  },
  {
    id: 'staff_librarian',
    archetype: 'admin',
    name: '林老师',
    roleTag: '图书馆馆员',
    defaultLines: [
      '图书馆每日 07:30–23:00 开放，1F 设临水书卷展厅与单人静音舱。',
      '接听语音或小组讨论请预约玻璃讨论室，阅览区请保持轻声。',
    ],
    timeOverrides: [
      {
        from: '22:35',
        to: '23:10',
        line: '即将到达 23:00 闭馆时间，请带好水杯与电脑有序离馆。',
      },
    ],
    topics: [
      {
        key: 'floors',
        label: '楼层导览',
        line: '1F 展厅与借还总台，2F 连廊天桥两侧设安静阅览席与湖景研习桌。',
      },
    ],
    strikeSafetyLine: '馆内禁止打闹与挥击动作，请大家共同守护安静的自习环境。',
  },
  {
    id: 'staff_service',
    archetype: 'admin',
    name: '周老师',
    roleTag: '校园服务中心 · H1',
    defaultLines: [
      '一卡通补办、教室与场馆预约在工作日 08:00–17:00 均可办理。',
      '宿舍报修或非工作时间事务，直接走线上 24 小时后勤响应即可。',
    ],
    timeOverrides: [
      {
        from: '12:00',
        to: '13:00',
        line: '午休时间我先去过桥对面的食堂吃口热饭，下午两点继续值班。',
      },
    ],
    topics: [
      {
        key: 'card',
        label: '一卡通与门禁',
        line: '门禁权限、体育馆预约和全家结算都绑定在一卡通里，丢卡记得及时挂失。',
      },
    ],
    strikeSafetyLine: '爱护办公窗口和同学，有需要请正常对话联系我哦。',
  },
  {
    id: 'staff_canteen',
    archetype: 'admin',
    name: '王阿姨',
    roleTag: '尚科美食广场 · 二食堂',
    defaultLines: [
      '二食堂今日热菜刚出锅！早午晚三餐分别在 07:00、11:00、17:00 开餐。',
      '错峰也别饿着，楼下全家便利店 24 小时都有热腾腾的关东煮。',
    ],
    timeOverrides: [
      {
        from: '11:30',
        to: '13:00',
        line: '正值午饭高峰，二楼麻辣香锅和一食堂大盘鸡拌面都很抢手！',
      },
      {
        from: '17:30',
        to: '19:00',
        line: '晚饭窗口全开啦，刚做完实验的同学多夹两勺菜补补体力。',
      },
    ],
    strikeSafetyLine: '哎哟小同学，食堂里可不能乱挥手脚，小心打翻餐盘！',
  },
  {
    id: 'staff_patrol',
    archetype: 'admin',
    name: '吴队长',
    roleTag: '校园安全巡逻队',
    defaultLines: [
      '例行巡逻中——生命河桥梁、地下车库坡道与各学院连廊秩序正常。',
      '地下车库临停时段为 17:00 至次日 09:00，夜晚坡道照明全天候开启。',
    ],
    timeOverrides: [
      {
        from: '19:00',
        to: '06:00',
        line: '夜间巡逻已开启照明检查，晚自习回宿舍记得走灯光明亮的林荫道。',
      },
    ],
    strikeSafetyLine: '禁止攻击校园人员，保持友善互动是张江校区的底线。',
  },

  // ---- 5 Professors ----
  {
    id: 'prof_sist',
    archetype: 'professor',
    name: '陆教授',
    roleTag: '信息科学与技术学院 · SIST',
    defaultLines: [
      '写代码和搭系统一样，先把边界和接口契约对齐再动工。',
      'CourseBench 上的选课吐槽别全信，欢迎亲自来教中听一次实操课。',
    ],
    timeOverrides: [
      {
        from: '17:55',
        to: '19:00',
        line: '六点钟声响了，先停下 Debug 去食堂吃顿好的，服务器不会跑。',
      },
    ],
    topics: [
      {
        key: 'research',
        label: '科研入门',
        line: '大二就可以联系实验室参加组会，工程直觉和数学基础一样关键。',
      },
    ],
    strikeSafetyLine: '系统鲁棒性测试请对准木箱或沙袋，别拿导师做压力测试。',
  },
  {
    id: 'prof_spst',
    archetype: 'professor',
    name: '沈教授',
    roleTag: '物质科学与技术学院 · SPST',
    defaultLines: [
      '每次抬头望见 87.3 米的物质塔，都会想起做晶体材料时的笨功夫。',
      '结构越简洁、对称性越干净，往往越经得起时间的检验。',
    ],
    timeOverrides: [
      {
        from: '11:55',
        to: '13:00',
        line: '上午表征实验告一段落，正准备去白玉兰餐厅用午餐。',
      },
    ],
    strikeSafetyLine: '超净间里讲究轻拿轻放，户外散步也要保持绅士风度。',
  },
  {
    id: 'prof_slst',
    archetype: 'professor',
    name: '陈教授',
    roleTag: '生命科学与技术学院 · SLST',
    defaultLines: [
      '北区 L 楼和人字楼的实验周期长，偶尔出来走走科苑路很解压。',
      '生命河里的黑天鹅每天准时巡游，比我的细胞培养箱还守时。',
    ],
    timeOverrides: [
      {
        from: '20:00',
        to: '23:00',
        line: '晚上收尾完显微镜成像，再去图书馆借两本新近文献综述。',
      },
    ],
    strikeSafetyLine: '生命可贵，校园里禁止任何攻击人物的行为哦。',
  },
  {
    id: 'prof_sca',
    archetype: 'professor',
    name: '顾老师',
    roleTag: '创意与艺术学院 · SCA',
    defaultLines: [
      '上科大建筑大多采用锐利的斜向折线，唯独河畔垂柳与樱花是柔和的。',
      '光影、留白与三渲二色调放在一起，校园本身就是一座立体展馆。',
    ],
    topics: [
      {
        key: 'design',
        label: '校园美学',
        line: '夕阳五点四十五分洒在图书馆玻璃幕墙上时，整栋楼就像发光的书卷。',
      },
    ],
    strikeSafetyLine: '保持优雅！交互装置可以轻触，人物只适合交流与致意。',
  },
  {
    id: 'prof_sem',
    archetype: 'professor',
    name: '何教授',
    roleTag: '创业与管理学院 · SEM',
    defaultLines: [
      '张江科学城最迷人的地方，就是硬核技术与商业逻辑的近距离碰撞。',
      '刚从教中下课，12 点广播一响，各路干饭人流就精准收敛到三大食堂了。',
    ],
    strikeSafetyLine: '合作共赢才是最优博弈策略，在校园里请保持友好互动。',
  },

  // ---- 12 Students ----
  {
    id: 'student_sist_1',
    archetype: 'student',
    name: '林小科',
    roleTag: 'SIST 本科生',
    defaultLines: [
      '今天在教中上完数据结构，正准备过桥去图书馆 2F 抢靠窗插座。',
      '只要跑通了全部单元测试，生命河吹过来的风都是甜的！',
    ],
    timeOverrides: [
      {
        from: '11:55',
        to: '12:40',
        line: '午间广播一响我就从信息学院冲去二食堂，麻辣香锅加肥牛安排！',
      },
    ],
    strikeSafetyLine: '别闹别闹，我电脑包里还有待提交的 Lab 呢！',
  },
  {
    id: 'student_spst_1',
    archetype: 'student',
    name: '沈同学',
    roleTag: 'SPST 本科生',
    defaultLines: [
      '上午在物质学院做完光学测试，下午五点约了同学去体育馆打羽毛球。',
      '一食堂的清真大盘鸡拌面永远是高数考完后的最佳慰藉。',
    ],
    strikeSafetyLine: '要切磋球技的话，咱们去体育馆球场约一场！',
  },
  {
    id: 'student_slst_1',
    archetype: 'student',
    name: '叶同学',
    roleTag: 'SLST 本科生',
    defaultLines: [
      '从北区 L 楼走科苑路南下，一路樱花和香樟正好散散实验的疲惫。',
      '傍晚六点听着广播走过生命河木桥，黑天鹅经常在桥洞下转悠。',
    ],
    strikeSafetyLine: '小心点呀，我手里刚记完的实验笔记差点飞出去。',
  },
  {
    id: 'student_sca_1',
    archetype: 'student',
    name: '许同学',
    roleTag: 'SCA 设计学子',
    defaultLines: [
      '我正在收集校园不同时段的色彩：清晨暖粉、正午天蓝、傍晚琥珀金。',
      '图书馆 1F 展厅和跨河暖廊的透视线条，怎么画都很有层次感。',
    ],
    strikeSafetyLine: '喂喂，动作轻一点，别把我的速写本碰掉了！',
  },
  {
    id: 'student_sem_1',
    archetype: 'student',
    name: '陆同学',
    roleTag: 'SEM 本科生',
    defaultLines: [
      '刚顺路去 H1 服务中心预约了小组讨论室，下午还要做市场调研汇报。',
      '白玉兰二楼环境清静，很适合约小组队友边吃边对 Slides。',
    ],
    strikeSafetyLine: '文明沟通！我们学院更擅长用数据与方案说服彼此。',
  },
  {
    id: 'student_bme_1',
    archetype: 'student',
    name: '温同学',
    roleTag: 'BME 本科生',
    defaultLines: [
      '上午在生医工楼处理医学影像分割，下午准备去图书馆查几篇参考资料。',
      '连接教学区与食堂的人行桥风景很赞，每天走几趟步数直接达标。',
    ],
    strikeSafetyLine: '校园安全第一，禁止向同学挥拳哦！',
  },
  {
    id: 'student_library_owl',
    archetype: 'student',
    name: '夜读小周',
    roleTag: 'IMS 研一 · 图书馆常驻',
    defaultLines: [
      '图书馆 2F 临湖阅览桌视野最好，抬头就能看到 87.3 米的物质塔。',
      '我通常待到 22:45 闭馆提示响起再回八号楼科道书院。',
    ],
    timeOverrides: [
      {
        from: '22:40',
        to: '23:10',
        line: '快闭馆了，收拾好电脑和雨伞，迎着塔灯慢慢走回宿舍。',
      },
    ],
    strikeSafetyLine: '嘘——图书馆附近请保持安静与文明距离哦。',
  },
  {
    id: 'student_geekpie',
    archetype: 'student',
    name: '小陈',
    roleTag: 'GeekPie_ 社团 · SIST',
    defaultLines: [
      '刚从 SIST 2F 社团活动室出来，Open-Source 镜像站和校内导航刚发新版。',
      '选课季记得上 CourseBench 看看真实课程评价，少走弯路。',
    ],
    topics: [
      {
        key: 'coursebench',
        label: 'CourseBench',
        line: '“To be the best bench”——大家把作业量、给分和收获都写在上面了。',
      },
      {
        key: 'geekpie',
        label: 'GeekPie_',
        line: 'HPC 集群、CTF 战队和校园黑客松常年招新，欢迎来信息学院串门！',
      },
    ],
    strikeSafetyLine: '攻击判定已过滤 NPC 层——程序员之间只用 PR 交流！',
  },
  {
    id: 'student_sports',
    archetype: 'student',
    name: '小程',
    roleTag: '运动社团 · 大三',
    defaultLines: [
      '每天清晨和傍晚沿着生命河慢跑一圈，再去游鱼体育馆和 400m 跑道拉练。',
      '跑完步喝一口二食堂冰美式，整个人神清气爽！',
    ],
    strikeSafetyLine: '手痒想活动筋骨？前面操场跑两圈比空挥过瘾多啦！',
  },
  {
    id: 'student_riverside',
    archetype: 'student',
    name: '小苏',
    roleTag: '河岸写生社 · SCA',
    defaultLines: [
      '三月的樱花飘落和岸边垂柳简直是上科大限定皮肤！',
      '12 点和 18 点的 VOT 广播一响，整条生命河都有日系青春番的氛围。',
    ],
    strikeSafetyLine: '风铃和樱花枝可以轻轻拂动，但不能欺负路过的同学呀。',
  },
  {
    id: 'student_freshman',
    archetype: 'student',
    name: '小夏',
    roleTag: '大一新生 · 科道书院',
    defaultLines: [
      '早八人全靠二食堂全家饭团和现磨咖啡续命，连廊抄近道能省两分钟！',
      '刚来学校还在摸索图书馆、服务大厅和三大书院的捷径。',
    ],
    timeOverrides: [
      {
        from: '07:30',
        to: '08:30',
        line: '早八要迟到了！借过借过，先去教中阶梯教室占个前排！',
      },
    ],
    strikeSafetyLine: '吓我一跳！新生报到手册第一条可是文明友好相处呢。',
  },
  {
    id: 'student_grad',
    archetype: 'student',
    name: '顾学长',
    roleTag: 'SIST 研究生 · 科道书院',
    defaultLines: [
      '实验组会刚结束，顺路去图书馆查两篇文献，晚点回科道书院。',
      '张江校区的斜向建筑连廊下雨天特别友好，不打伞也能串联半个校园。',
    ],
    strikeSafetyLine: '科研压力再大也要保持淡定，校园安全守则不可逾越。',
  },
];

/**
 * Default preloaded Student Digital Avatars (for DigitalAvatarLoader & AvatarDrawer).
 */
export const DEFAULT_DIGITAL_AVATARS: DigitalAvatarDescriptor[] = [
  {
    schemaVersion: '1.0',
    avatarId: 'avatar_sist_linx',
    displayName: '星澜 · SIST 24',
    school: 'SIST',
    bioLine: '写完图形学 Shader 就去二食堂买关东煮',
    modelType: 'procedural_anime',
    homeDormNodeId: 'DORM_01_COURT',
    preferredPoiNodeIds: ['LIB_PLAZA', 'SIST_QUAD', 'CANTEEN_2_DOOR'],
    schedulePreset: 'ACADEMIC_OWL',
    appearance: {
      heightScale: 1.0,
      hairStyle: 'ponytail',
      hairColor: '#2B3042',
      outfitStyle: 'hoodie',
      primaryColor: '#3B6496',
      accentColor: '#A6192E',
      accessory: 'headphones',
    },
  },
  {
    schemaVersion: '1.0',
    avatarId: 'avatar_sca_yuqing',
    displayName: '知夏 · SCA 25',
    school: 'SCA',
    bioLine: '常驻生命河木桥与图书馆 2F 湖景位',
    modelType: 'procedural_anime',
    homeDormNodeId: 'DORM_04_COURT',
    preferredPoiNodeIds: ['WILLOW_BANK_MID', 'LIB_PLAZA', 'SCA_QUAD'],
    schedulePreset: 'RIVERSIDE_WANDERER',
    appearance: {
      heightScale: 0.96,
      hairStyle: 'bob',
      hairColor: '#4A322C',
      outfitStyle: 'casual',
      primaryColor: '#D97B4A',
      accentColor: '#F5F2EB',
      accessory: 'backpack',
    },
  },
  {
    schemaVersion: '1.0',
    avatarId: 'avatar_spst_chenmo',
    displayName: '墨言 · SPST 23',
    school: 'SPST',
    bioLine: '白大褂常驻物质学院与体育馆羽毛球场',
    modelType: 'procedural_anime',
    homeDormNodeId: 'DORM_03_COURT',
    preferredPoiNodeIds: ['SPST_QUAD', 'GYM_PLAZA', 'CANTEEN_1_DOOR'],
    schedulePreset: 'LAB_RESEARCHER',
    appearance: {
      heightScale: 1.04,
      hairStyle: 'short',
      hairColor: '#1E222B',
      outfitStyle: 'lab_coat',
      primaryColor: '#ECE9E2',
      accentColor: '#7C5899',
      accessory: 'glasses',
    },
  },
];
