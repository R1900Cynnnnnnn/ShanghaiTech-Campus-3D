import type { BuildingSpec, LandmarkContent, RoadSpec, WaterSpec } from '../types/campus';

export interface MiniMapNpcPos {
  id: string;
  x: number;
  y?: number;
  z: number;
}

export interface MiniMapOptions {
  container: HTMLElement;
  buildings?: readonly BuildingSpec[];
  landmarks?: readonly LandmarkContent[];
  roads?: readonly RoadSpec[];
  waters?: readonly WaterSpec[];
  metersPerPixel?: number;
  onClick?: () => void;
}

const RADAR_SIZE = 128;
const RADAR_RADIUS = RADAR_SIZE / 2;
const DEFAULT_METERS_PER_PX = 2.6; // ~166 m visible radius
const NPC_REDRAW_INTERVAL_MS = 220;

export class MiniMap {
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly metersPerPx: number;

  private buildings: readonly BuildingSpec[];
  private landmarks: readonly LandmarkContent[];
  private roads: readonly RoadSpec[];
  private waters: readonly WaterSpec[];

  private lastPlayerX = Number.NaN;
  private lastPlayerZ = Number.NaN;
  private lastYaw = Number.NaN;
  private lastDrawTimeMs = 0;

  constructor(options: MiniMapOptions) {
    this.buildings = options.buildings ?? [];
    this.landmarks = options.landmarks ?? [];
    this.roads = options.roads ?? [];
    this.waters = options.waters ?? [];
    this.metersPerPx = options.metersPerPixel ?? DEFAULT_METERS_PER_PX;

    this.root = document.createElement('div');
    this.root.className = 'minimap-shell';
    this.root.setAttribute('aria-label', '校园小地图雷达');
    this.root.setAttribute('data-ui-interactive', 'true');
    this.root.title = '点击打开校园导览地图 [M]';
    if (options.onClick) {
      this.root.addEventListener('click', () => options.onClick?.());
    }

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap-canvas';
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.canvas.width = RADAR_SIZE * dpr;
    this.canvas.height = RADAR_SIZE * dpr;
    this.ctx = this.canvas.getContext('2d');
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    this.root.appendChild(this.canvas);

    for (const [cls, label] of [
      ['minimap-cardinal-n', 'N'],
      ['minimap-cardinal-s', 'S'],
      ['minimap-cardinal-e', 'E'],
      ['minimap-cardinal-w', 'W'],
    ] as const) {
      const span = document.createElement('span');
      span.className = `minimap-cardinal ${cls}`;
      span.textContent = label;
      this.root.appendChild(span);
    }

    options.container.appendChild(this.root);
  }

  setData(data: {
    buildings?: readonly BuildingSpec[];
    landmarks?: readonly LandmarkContent[];
    roads?: readonly RoadSpec[];
    waters?: readonly WaterSpec[];
  }): void {
    if (data.buildings) this.buildings = data.buildings;
    if (data.landmarks) this.landmarks = data.landmarks;
    if (data.roads) this.roads = data.roads;
    if (data.waters) this.waters = data.waters;
    this.lastPlayerX = Number.NaN;
  }

  update(
    playerX: number,
    playerZ: number,
    playerYaw: number,
    npcPositions?: readonly MiniMapNpcPos[]
  ): void {
    if (!this.ctx) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const playerMoved =
      !Number.isFinite(this.lastPlayerX) ||
      Math.abs(playerX - this.lastPlayerX) >= 0.12 ||
      Math.abs(playerZ - this.lastPlayerZ) >= 0.12 ||
      Math.abs(playerYaw - this.lastYaw) >= 0.015;
    const npcRefreshDue =
      Boolean(npcPositions && npcPositions.length > 0) &&
      nowMs - this.lastDrawTimeMs >= NPC_REDRAW_INTERVAL_MS;

    if (!playerMoved && !npcRefreshDue) {
      return;
    }

    this.lastPlayerX = playerX;
    this.lastPlayerZ = playerZ;
    this.lastYaw = playerYaw;
    this.lastDrawTimeMs = nowMs;

    const ctx = this.ctx;
    const scale = 1 / this.metersPerPx;
    const viewRadiusMeters = RADAR_RADIUS * this.metersPerPx + 80;

    ctx.clearRect(0, 0, RADAR_SIZE, RADAR_SIZE);

    ctx.save();
    ctx.beginPath();
    ctx.arc(RADAR_RADIUS, RADAR_RADIUS, RADAR_RADIUS - 1, 0, Math.PI * 2);
    ctx.clip();

    // Subtle concentric range ring
    ctx.strokeStyle = 'rgba(245, 242, 235, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(RADAR_RADIUS, RADAR_RADIUS, 34, 0, Math.PI * 2);
    ctx.stroke();

    // 1. Waterways (muted slate-teal)
    ctx.strokeStyle = 'rgba(58, 92, 108, 0.58)';
    ctx.fillStyle = 'rgba(58, 92, 108, 0.44)';
    for (const water of this.waters) {
      if (water.polygon && water.polygon.length >= 3) {
        ctx.beginPath();
        for (let i = 0; i < water.polygon.length; i++) {
          const [wx, wz] = water.polygon[i];
          const sx = RADAR_RADIUS + (wx - playerX) * scale;
          const sy = RADAR_RADIUS + (wz - playerZ) * scale;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
      } else if (water.polyline && water.polyline.length >= 2) {
        ctx.lineWidth = Math.max(2, (water.width ?? 12) * scale);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let i = 0; i < water.polyline.length; i++) {
          const [wx, wz] = water.polyline[i];
          const sx = RADAR_RADIUS + (wx - playerX) * scale;
          const sy = RADAR_RADIUS + (wz - playerZ) * scale;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
    }

    // 2. Campus Roads & Bridges
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of this.roads) {
      if (road.points.length < 2) continue;
      ctx.strokeStyle =
        road.kind === 'bridge'
          ? 'rgba(212, 175, 106, 0.42)'
          : 'rgba(245, 242, 235, 0.16)';
      ctx.lineWidth = Math.max(1.2, road.width * scale * 0.7);
      ctx.beginPath();
      for (let i = 0; i < road.points.length; i++) {
        const [rx, rz] = road.points[i];
        const sx = RADAR_RADIUS + (rx - playerX) * scale;
        const sy = RADAR_RADIUS + (rz - playerZ) * scale;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }

    // 3. Oblique Buildings
    ctx.fillStyle = 'rgba(245, 242, 235, 0.2)';
    ctx.strokeStyle = 'rgba(245, 242, 235, 0.34)';
    ctx.lineWidth = 0.8;

    for (const b of this.buildings) {
      const dx = b.center.x - playerX;
      const dz = b.center.z - playerZ;
      if (Math.abs(dx) > viewRadiusMeters || Math.abs(dz) > viewRadiusMeters) continue;

      if (b.polygon && b.polygon.length >= 3) {
        ctx.beginPath();
        for (let i = 0; i < b.polygon.length; i++) {
          const [px, pz] = b.polygon[i];
          const sx = RADAR_RADIUS + (px - playerX) * scale;
          const sy = RADAR_RADIUS + (pz - playerZ) * scale;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const sx = RADAR_RADIUS + dx * scale;
        const sy = RADAR_RADIUS + dz * scale;
        const w = Math.max(2, b.size[0] * scale);
        const d = Math.max(2, b.size[1] * scale);
        const rad = (-b.rotationYDeg * Math.PI) / 180;

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(rad);
        ctx.fillRect(-w * 0.5, -d * 0.5, w, d);
        ctx.strokeRect(-w * 0.5, -d * 0.5, w, d);
        ctx.restore();
      }
    }

    // 4. Live Nearby NPC Pips (subtle ivory/emerald dots)
    if (npcPositions && npcPositions.length > 0) {
      const maxNpcPxSq = (RADAR_RADIUS - 6) * (RADAR_RADIUS - 6);
      for (let i = 0; i < npcPositions.length; i++) {
        const npc = npcPositions[i];
        const px = (npc.x - playerX) * scale;
        const py = (npc.z - playerZ) * scale;
        if (px * px + py * py > maxNpcPxSq) continue;

        const sx = RADAR_RADIUS + px;
        const sy = RADAR_RADIUS + py;
        ctx.fillStyle = 'rgba(52, 211, 153, 0.86)';
        ctx.beginPath();
        ctx.arc(sx, sy, 1.7, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(245, 242, 235, 0.8)';
        ctx.beginPath();
        ctx.arc(sx, sy, 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Nearby Landmarks & Edge Pointers for Nearest 3
    const nearest: Array<{ lx: number; lz: number; distSq: number; isLib: boolean }> = [];
    for (const lm of this.landmarks) {
      const lx = lm.teleportPos[0] - playerX;
      const lz = lm.teleportPos[2] - playerZ;
      const distSq = lx * lx + lz * lz;
      nearest.push({ lx, lz, distSq, isLib: lm.id === 'library' });
    }
    nearest.sort((a, b) => a.distSq - b.distSq);

    const maxInnerPx = RADAR_RADIUS - 10;
    for (let i = 0; i < nearest.length; i++) {
      const item = nearest[i];
      const px = item.lx * scale;
      const py = item.lz * scale;
      const len = Math.hypot(px, py);

      if (len <= maxInnerPx) {
        ctx.fillStyle = item.isLib ? '#A6192E' : '#D4AF6A';
        ctx.beginPath();
        ctx.arc(RADAR_RADIUS + px, RADAR_RADIUS + py, item.isLib ? 3 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (i < 3 && len > 0.001) {
        const clampedX = RADAR_RADIUS + (px / len) * maxInnerPx;
        const clampedY = RADAR_RADIUS + (py / len) * maxInnerPx;
        ctx.fillStyle = '#D4AF6A';
        ctx.beginPath();
        ctx.arc(clampedX, clampedY, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // 6. Player Directional Arrow (#A6192E) at Radar Center
    ctx.save();
    ctx.translate(RADAR_RADIUS, RADAR_RADIUS);
    ctx.rotate(-playerYaw);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fillStyle = '#A6192E';
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = '#F5F2EB';
    ctx.stroke();
    ctx.restore();
  }

  getElement(): HTMLElement {
    return this.root;
  }

  dispose(): void {
    this.root.remove();
  }
}
