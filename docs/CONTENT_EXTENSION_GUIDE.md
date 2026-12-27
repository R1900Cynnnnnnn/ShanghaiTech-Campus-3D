# ShanghaiTech Campus 3D — Content & Digital Avatar Extension Guide
# 上海科技大学数字孪生校园 · 长期运营内容与数字人扩展指南

本指南说明如何在**不修改核心渲染引擎（M1）、世界构建管线（M2）、玩家物理控制（M3）或 NPC 寻路系统（M4）源码**的前提下，持续向校园数字孪生世界追加新建筑、地标导览、校园活动道具、开放时段规则与学生个人数字人。

This guide documents how to extend the ShanghaiTech Zhangjiang Campus 3D Digital Twin with new buildings, landmarks, interactive props, schedules, and student digital avatars without modifying core engine, world, gameplay, or AI modules.

---

## 1. Architecture Overview (插件化注册机制)

所有世界实体与内容数据均通过 `CampusRegistry`（实现了 `CampusContentRegistry` 接口）集中托管，并通过 `EventBus` 自动通知各子系统：

- **`registry.usePlugin(plugin)`**：在 `src/main.ts` 构建 3D 世界前执行，或通过 `registry:building_added` / `registry:prop_added` / `avatar:registered` 事件热插拔注入。
- **单向零侵入依赖**：插件仅依赖 `src/types/campus.ts` 契约，不直接耦合 Three.js 渲染细节或 A* 寻路内部状态。
- **参考实现**：参见 `src/plugins/exampleExpansionPlugin.ts`（`shanghai-tech-spring-booth-demo`）。

---

## 2. Adding New Buildings, Landmarks & Interactive Props via `CampusPlugin`
##    通过 `CampusPlugin` 新增建筑、地标与交互道具

### Step 1: Implement `CampusPlugin` (`src/plugins/myCampusEventPlugin.ts`)

```ts
import type { CampusContentRegistry, CampusPlugin } from '../types/campus';
import type { EventBus } from '../core/EventBus';

export const myCampusEventPlugin: CampusPlugin = {
  id: 'my-campus-event-2026',
  version: '1.0.0',
  register(registry: CampusContentRegistry): void {
    // 1) Opening hours rule (支持 always / daily_ranges / weekday_only，支持跨夜时段)
    registry.registerOpeningHours({
      id: 'autumn_market',
      mode: 'daily_ranges',
      ranges: [{ start: '10:00', end: '21:00' }],
      closingSoonMinutes: 15,
    });

    // 2) Architectural block (使用 SPEC §1 本地米制坐标系: +X 东, +Z 南, 1 unit = 1m)
    registry.registerBuilding({
      id: 'AUTUMN_PAVILION',
      nameZh: '秋日文创市集亭',
      nameEn: 'Autumn Craft Pavilion',
      aliases: ['文创市集'],
      category: 'landmark',
      zone: 'library_central',
      center: { x: 88.0, z: 220.0 },
      size: [7.0, 4.5, 4.2],
      rotationYDeg: -16.5,
      stylePreset: 'gallery_canopy',
      openHoursRuleId: 'autumn_market',
    });

    // 3) MapDrawer & MiniMap landmark entry (tagLine <= 18 字, inspectLines <= 2 行)
    registry.registerLandmarkContent({
      id: 'autumn_market',
      code: 'MKT',
      category: 'landmark',
      iconId: 'tree',
      nameZh: '秋日文创市集',
      tagLine: '大草坪文创与社团展位',
      inspectLines: [
        '汇聚书院文创徽章、学生手绘明信片与科创模型展示。',
        '开放时间 10:00–21:00，欢迎按 [M] 一键传送打卡。',
      ],
      hoursRuleId: 'autumn_market',
      teleportPos: [94.0, 0, 224.0],
      teleportYaw: 0.8,
    });

    // 4) Civilized strikeable prop (无血条、无人物伤害)
    registry.registerStrikeableProp({
      id: 'autumn_market_bell',
      zone: 'library_central',
      position: { x: 92.5, y: 0, z: 220.0 },
      yawRad: 0,
      archetype: 'lantern_bell',
      radius: 0.4,
      height: 2.2,
    });

    // 5) [E] Context Prompt Interactable
    registry.registerInteractable({
      id: 'interact_autumn_market',
      zone: 'library_central',
      position: { x: 92.5, y: 0, z: 220.0 },
      radius: 2.8,
      iconType: 'notice',
      promptLabel: '市集导览',
      facilityId: 'autumn_market',
      onInteract: (ctx) => {
        const status = registry.getFacilityStatus('autumn_market', ctx.worldTimeMinutes, ctx.dayOfWeek);
        const bus = (registry as { eventBus?: EventBus }).eventBus;
        bus?.emit('inspect:open', {
          title: '秋日文创市集',
          iconId: 'notice',
          status,
          lines: ['汇聚书院文创徽章与社团科创成果展示。'],
        });
      },
    });
  },
};
```

### Step 2: Mount Plugin in `src/main.ts`
在 `CampusWorldBuilder` 初始化**之前**注册插件即可自动生成建筑几何体、碰撞体（OBB）、小地图图标与 `[M]` 传送卡片：

```ts
registry.usePlugin(exampleExpansionPlugin);
registry.usePlugin(myCampusEventPlugin);
```

### Coordinate & Art Rules (坐标系与美术规范)
- **Origin `(0, 0, 0)`**: `31.1790° N, 121.5898° E`, `+X` East, `+Y` Up, `+Z` South.
- **Anti-AI-Slop UI**: All `tagLine` fields MUST be `<= 18` characters and `inspectLines` strictly `1–2` short lines.
- **Non-Violent Rule**: Props only use `CollisionLayer.STRIKEABLE_PROP`; never attach `hp` or hurtboxes to any entity.

---

## 3. Registering Student Personal Digital Avatars (`DigitalAvatarDescriptor`)
##    学生个人数字人接入说明

学生可以通过三种方式创建并在校园中实时投放个人数字人（自动接入 `NavGraph` 与 A* 寻路，且受 `24` 活跃 LRU 上限保护，确保帧率稳定）：

1. **UI 面板直接创建（`[Tab]` `AvatarDrawer`）**：
   点击右上角人像图标或按 `Tab`，选择所属学院（SIST/SPST/SLST/SCA/SEM/BME）、服装、配饰与日程模板，点击「投放至校园漫游」即刻生效。
2. **插件或配置文件预置（`src/data/campusContent.ts` 或 `CampusPlugin`）**：
   调用 `registry.registerAvatar(descriptor)`。
3. **运行时 API / 未来后端下发（`window.__CAMPUS_DEBUG__.registerAvatar(...)`）**：

```ts
const result = window.__CAMPUS_DEBUG__.registerAvatar({
  schemaVersion: '1.0',
  avatarId: 'stu_2026_zhangsan',
  displayName: '张三 · SIST 26',
  school: 'SIST',
  bioLine: '图书馆二楼天桥与信息学院常驻',
  modelType: 'procedural_anime', // 或 'custom_glb' 配合 customGlbUrl
  homeDormNodeId: 'DORM_01_COURT',
  preferredPoiNodeIds: ['LIB_PLAZA', 'SIST_QUAD', 'CANTEEN_2_DOOR'],
  schedulePreset: 'ACADEMIC_OWL',
  appearance: {
    heightScale: 1.0, // 自动钳位至 [0.9, 1.1]
    hairStyle: 'ponytail',
    hairColor: '#252834',
    outfitStyle: 'hoodie',
    primaryColor: '#3B6496',
    accentColor: '#A6192E',
    accessory: 'headphones',
  },
});
```

### Fault-Tolerance Guarantees (容错校验)
- `CampusRegistry.registerAvatar()` 校验 `schemaVersion === '1.0'` 与必填字段；
- `heightScale` 自动安全钳位到 `[0.9, 1.1]`；
- 若传入未知的 `homeDormNodeId` 或 `preferredPoiNodeIds`，自动安全回退至 `DORM_01_COURT` 与 `LIB_PLAZA` 并输出 `console.warn`，绝不中断主循环；
- 所有数字人均由 `DigitalAvatarLoader` 转换为无血条、无受击框的和平 `NPCSpec`。

---

## 4. Browser-First WebGL2 30–60 FPS Architecture & Engine Fallback Rationale
##    WebGL2 30–60 FPS 性能架构与备用引擎评估说明

### 4.1 Why WebGL2 + Three.js Meets the 30–60 FPS Target
本项目优先采用 **Vite + TypeScript + Three.js (WebGL2)**，通过以下工程预算稳定运行于主流浏览器：
1. **Zone-Merged Static Geometry**：`BuildingBuilder` 按校园分区（`CampusZoneId`）与材质合并静态建筑网格，将全校建筑与环境控制在 `<= 180` Draw Calls。
2. **Single-Pass Cel Shading + Selective Outlines**：仅在角色、NPC、道闸与可击打道具上启用 Inverted-Hull 描边，避免全屏后处理多 Pass 带宽开销；默认档位采用单次前向渲染与解析式水体/路面着色器（零 `PlanarReflection` RT）。
3. **Instanced Foliage & Lamps**：垂柳、樱花、香樟树林与飘落樱花瓣均采用 `THREE.InstancedMesh` + 顶点着色器风场。
4. **Portal-Culled Library Interior**：图书馆高精度 1F/2F 室内仅在玩家入内或接近入口 `24 m` 时可见。
5. **Single Follow Shadow Map + Adaptive DPR Guard**：仅保留 1 盏跟随玩家的动态方向光阴影（`1536×1536` 均衡档），并在 `PerfManager` 检测到连续 3 秒 FPS `< 28` 时自动阶梯下调 DPR（最低 `0.85`）。

### 4.2 Documented Fallback Path (何时迁移至 Godot 4 / Unity URP)
当前校园漫游、单栋可进室内图书馆、30+ 路网 NPC 与自定义 Shader 均在 WebGL2 预算内运行良好。**仅当未来运营规模大幅超出以下边界时**，建议启动备用引擎迁移：
- 同时开启 **10 栋以上多楼层高精度室内** 且需全局实时 GI / 动态多光源烘焙；
- 同屏实时骨骼蒙皮数字人突破 **100+ 并发**（需要 WebGPU Compute Culling 或 GPU VAT 烘焙动画）；
- 需与桌面端 VR/高精度物理仿真深度联动。

**推荐备用引擎**：
1. **Godot 4.3+（Forward+ / Compatibility）**：轻量开源、原生支持 WebAssembly/WebGL2 与桌面端，自带 NavigationServer3D 与自定义三渲二 Spatial Shader，适合高校开源社团长期协同维护。
2. **Unity 6 URP（WebGPU + Desktop）**：具备成熟 SRP Batcher、GPU Resident Drawer 与大规模 Avatar Instancing 管线，适合超大型多楼宇室内精细孪生扩展。
