import type { CampusRegistry } from '../core/CampusRegistry';
import type { EventBus } from '../core/EventBus';
import type {
  BuildingSpec,
  FacilityStatus,
  LandmarkContent,
  RoadSpec,
  TimeOfDayState,
  Vec3,
  WaterSpec,
} from '../types/campus';
import { renderSvgIcon, type SvgIconName } from './SvgIcons';

export type MapFilterCategory = 'all' | 'academic' | 'life' | 'landmark';

export interface MapDrawerOptions {
  container: HTMLElement;
  registry: CampusRegistry;
  eventBus: EventBus;
  getTimeState: () => TimeOfDayState;
  onTeleport: (landmark: LandmarkContent) => void;
  onOpenChange?: (open: boolean) => void;
  roads?: readonly RoadSpec[];
  waters?: readonly WaterSpec[];
  getPlayerPosition?: () => Vec3;
}

interface SchematicPin {
  landmark: LandmarkContent;
  status: FacilityStatus;
  sx: number;
  sy: number;
  matchesFilter: boolean;
}

interface SchematicBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const FILTER_TABS: Array<{ key: MapFilterCategory; label: string; icon: SvgIconName }> = [
  { key: 'all', label: '全部', icon: 'filter-all' },
  { key: 'academic', label: '教学科研', icon: 'building' },
  { key: 'life', label: '餐饮生活', icon: 'food' },
  { key: 'landmark', label: '景观门户', icon: 'tree' },
];

const STATUS_COLORS: Record<FacilityStatus['statusCode'], string> = {
  open: '#34D399',
  closing_soon: '#F59E0B',
  closed: '#6B7280',
};

const SCHEMATIC_HEIGHT_PX = 214;

export class MapDrawer {
  private readonly registry: CampusRegistry;
  private readonly eventBus: EventBus;
  private readonly getTimeState: () => TimeOfDayState;
  private readonly onTeleport: (landmark: LandmarkContent) => void;
  private readonly onOpenChange?: (open: boolean) => void;
  private readonly roads: readonly RoadSpec[];
  private readonly waters: readonly WaterSpec[];
  private readonly getPlayerPosition?: () => Vec3;

  private readonly root: HTMLDivElement;
  private readonly schematicWrap: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly tooltipEl: HTMLDivElement;
  private readonly tooltipDotEl: HTMLSpanElement;
  private readonly tooltipTextEl: HTMLSpanElement;
  private readonly tabsEl: HTMLDivElement;
  private readonly gridEl: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;

  private activeFilter: MapFilterCategory = 'all';
  private hoveredLandmarkId: string | null = null;
  private pins: SchematicPin[] = [];
  private canvasCssWidth = 534;
  private opened = false;
  private lastRefreshMinute = -1;
  private readonly unsubs: Array<() => void> = [];

  private readonly onResizeBound: () => void;

  constructor(options: MapDrawerOptions) {
    this.registry = options.registry;
    this.eventBus = options.eventBus;
    this.getTimeState = options.getTimeState;
    this.onTeleport = options.onTeleport;
    this.onOpenChange = options.onOpenChange;
    this.roads = options.roads ?? [];
    this.waters = options.waters ?? [];
    this.getPlayerPosition = options.getPlayerPosition;

    this.root = document.createElement('div');
    this.root.className = 'drawer-panel ui-hidden';
    this.root.setAttribute('data-ui-interactive', 'true');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', '校园导览地图');

    // Header
    const header = document.createElement('div');
    header.className = 'drawer-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'drawer-title-group';
    titleGroup.innerHTML = `${renderSvgIcon('map', 16)}<span>张江校园导览</span>`;

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'inspect-close-btn';
    this.closeBtn.setAttribute('aria-label', '关闭导览地图');
    this.closeBtn.innerHTML = `<span>M / Esc</span>${renderSvgIcon('close', 12)}`;
    this.closeBtn.addEventListener('click', () => this.close());

    header.append(titleGroup, this.closeBtn);

    // Interactive Campus Schematic Canvas
    this.schematicWrap = document.createElement('div');
    this.schematicWrap.className = 'map-schematic-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-schematic-canvas';
    this.canvas.setAttribute('aria-label', '校园交互式矢量导览图');
    this.ctx = this.canvas.getContext('2d');

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'map-schematic-tooltip ui-hidden';
    this.tooltipDotEl = document.createElement('span');
    this.tooltipDotEl.className = 'status-dot';
    this.tooltipTextEl = document.createElement('span');
    this.tooltipEl.append(this.tooltipDotEl, this.tooltipTextEl);

    this.schematicWrap.append(this.canvas, this.tooltipEl);

    // Category filter icon tabs
    this.tabsEl = document.createElement('div');
    this.tabsEl.className = 'drawer-tabs';
    for (const tab of FILTER_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `drawer-tab-btn${tab.key === this.activeFilter ? ' is-active' : ''}`;
      btn.dataset.filter = tab.key;
      btn.innerHTML = `${renderSvgIcon(tab.icon, 13)}<span>${tab.label}</span>`;
      btn.addEventListener('click', () => {
        this.activeFilter = tab.key;
        this.syncTabButtons();
        this.renderAll();
      });
      this.tabsEl.appendChild(btn);
    }

    // Compact Wrapping Chip Grid
    this.gridEl = document.createElement('div');
    this.gridEl.className = 'map-chip-grid';

    this.root.append(header, this.schematicWrap, this.tabsEl, this.gridEl);
    options.container.appendChild(this.root);

    // Schematic Canvas Pointer Interaction
    this.canvas.addEventListener('pointermove', (e: PointerEvent) => {
      const pin = this.hitTestPin(e);
      const nextId = pin ? pin.landmark.id : null;
      if (nextId !== this.hoveredLandmarkId) {
        this.setHoveredLandmark(nextId);
      }
      if (pin) {
        this.positionTooltip(pin.sx, pin.sy);
      }
    });

    this.canvas.addEventListener('pointerleave', () => {
      if (this.hoveredLandmarkId !== null) {
        this.setHoveredLandmark(null);
      }
    });

    this.canvas.addEventListener('click', (e: MouseEvent) => {
      const pin = this.hitTestPin(e);
      if (pin) {
        this.onTeleport(pin.landmark);
        this.close();
      }
    });

    this.onResizeBound = () => {
      if (this.opened) {
        this.resizeCanvas();
        this.renderSchematic();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.onResizeBound);
    }

    this.unsubs.push(
      this.eventBus.on('time:tick', (time) => {
        if (!this.opened) return;
        const minuteBucket = Math.floor(time.minutes);
        if (minuteBucket !== this.lastRefreshMinute) {
          this.lastRefreshMinute = minuteBucket;
          this.renderAll();
        }
      })
    );
  }

  private resizeCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(260, Math.round(rect.width || 534));
    this.canvasCssWidth = cssW;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(SCHEMATIC_HEIGHT_PX * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private computeBounds(buildings: readonly BuildingSpec[], landmarks: readonly LandmarkContent[]): SchematicBounds {
    let minX = -320;
    let maxX = 520;
    let minZ = -300;
    let maxZ = 330;

    for (const b of buildings) {
      if (b.center.x < minX) minX = b.center.x;
      if (b.center.x > maxX) maxX = b.center.x;
      if (b.center.z < minZ) minZ = b.center.z;
      if (b.center.z > maxZ) maxZ = b.center.z;
    }
    for (const lm of landmarks) {
      const [x, , z] = lm.teleportPos;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    return {
      minX: minX - 24,
      maxX: maxX + 24,
      minZ: minZ - 24,
      maxZ: maxZ + 24,
    };
  }

  private hitTestPin(e: MouseEvent): SchematicPin | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    let best: SchematicPin | null = null;
    let bestDistSq = 15 * 15;
    for (const pin of this.pins) {
      const dx = pin.sx - px;
      const dy = pin.sy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        best = pin;
      }
    }
    return best;
  }

  private setHoveredLandmark(id: string | null): void {
    this.hoveredLandmarkId = id;
    this.canvas.classList.toggle('is-hovering', id !== null);

    const chips = this.gridEl.querySelectorAll<HTMLButtonElement>('.map-chip');
    chips.forEach((chip) => {
      chip.classList.toggle('is-hovered', chip.dataset.landmarkId === id);
    });

    const pin = id ? this.pins.find((p) => p.landmark.id === id) ?? null : null;
    if (pin) {
      this.tooltipDotEl.className = `status-dot is-${pin.status.statusCode}`;
      this.tooltipTextEl.textContent = `${pin.landmark.nameZh} · ${pin.status.label}`;
      this.tooltipEl.classList.remove('ui-hidden');
      this.positionTooltip(pin.sx, pin.sy);
    } else {
      this.tooltipEl.classList.add('ui-hidden');
    }

    this.renderSchematic();
  }

  private positionTooltip(sx: number, sy: number): void {
    const wrapW = this.canvasCssWidth;
    const left = Math.max(16, Math.min(wrapW - 180, sx - 60));
    const top = sy > 48 ? sy - 24 : sy + 20;
    this.tooltipEl.style.left = `${Math.round(left)}px`;
    this.tooltipEl.style.top = `${Math.round(top)}px`;
  }

  private syncTabButtons(): void {
    const btns = this.tabsEl.querySelectorAll<HTMLButtonElement>('.drawer-tab-btn');
    btns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.filter === this.activeFilter);
    });
  }

  renderAll(): void {
    this.renderGrid();
    this.renderSchematic();
  }

  renderGrid(): void {
    const time = this.getTimeState();
    const landmarks = this.registry.getLandmarkContents();
    const filtered =
      this.activeFilter === 'all'
        ? landmarks
        : landmarks.filter((lm) => lm.category === this.activeFilter);

    this.gridEl.innerHTML = '';
    for (const lm of filtered) {
      const status = this.registry.getFacilityStatus(
        lm.hoursRuleId,
        time.minutes,
        time.dayOfWeek
      );

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `map-chip${this.hoveredLandmarkId === lm.id ? ' is-hovered' : ''}`;
      chip.dataset.landmarkId = lm.id;
      chip.title = `${lm.nameZh} · ${status.label} (${lm.tagLine})`;

      chip.innerHTML = renderSvgIcon(lm.iconId, 14);
      const nameSpan = document.createElement('span');
      nameSpan.className = 'map-chip-name';
      nameSpan.textContent = lm.nameZh;
      const dotSpan = document.createElement('span');
      dotSpan.className = `status-dot is-${status.statusCode}`;
      chip.append(nameSpan, dotSpan);

      chip.addEventListener('pointerenter', () => {
        this.setHoveredLandmark(lm.id);
      });
      chip.addEventListener('pointerleave', () => {
        if (this.hoveredLandmarkId === lm.id) {
          this.setHoveredLandmark(null);
        }
      });
      chip.addEventListener('click', () => {
        this.onTeleport(lm);
        this.close();
      });

      this.gridEl.appendChild(chip);
    }
  }

  renderSchematic(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const w = this.canvasCssWidth;
    const h = SCHEMATIC_HEIGHT_PX;

    const buildings = this.registry.getBuildings();
    const landmarks = this.registry.getLandmarkContents();
    const time = this.getTimeState();
    const bounds = this.computeBounds(buildings, landmarks);

    const padX = 18;
    const padY = 14;
    const worldW = Math.max(1, bounds.maxX - bounds.minX);
    const worldH = Math.max(1, bounds.maxZ - bounds.minZ);
    const scale = Math.min((w - padX * 2) / worldW, (h - padY * 2) / worldH);
    const offsetX = (w - worldW * scale) * 0.5;
    const offsetY = (h - worldH * scale) * 0.5;

    const toSX = (wx: number) => offsetX + (wx - bounds.minX) * scale;
    const toSY = (wz: number) => offsetY + (wz - bounds.minZ) * scale;

    ctx.clearRect(0, 0, w, h);

    // Subtle architectural grid
    ctx.strokeStyle = 'rgba(245, 242, 235, 0.04)';
    ctx.lineWidth = 1;
    const gridStep = 100;
    for (let gx = Math.ceil(bounds.minX / gridStep) * gridStep; gx <= bounds.maxX; gx += gridStep) {
      const sx = toSX(gx);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    for (let gz = Math.ceil(bounds.minZ / gridStep) * gridStep; gz <= bounds.maxZ; gz += gridStep) {
      const sy = toSY(gz);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
    }

    // Waterways
    ctx.strokeStyle = 'rgba(58, 92, 108, 0.72)';
    ctx.fillStyle = 'rgba(58, 92, 108, 0.48)';
    for (const water of this.waters) {
      if (water.polygon && water.polygon.length >= 3) {
        ctx.beginPath();
        for (let i = 0; i < water.polygon.length; i++) {
          const [wx, wz] = water.polygon[i];
          if (i === 0) ctx.moveTo(toSX(wx), toSY(wz));
          else ctx.lineTo(toSX(wx), toSY(wz));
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
          if (i === 0) ctx.moveTo(toSX(wx), toSY(wz));
          else ctx.lineTo(toSX(wx), toSY(wz));
        }
        ctx.stroke();
      }
    }

    // Roads & Bridges
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of this.roads) {
      if (road.points.length < 2) continue;
      ctx.strokeStyle =
        road.kind === 'bridge'
          ? 'rgba(212, 175, 106, 0.48)'
          : road.kind === 'arterial'
            ? 'rgba(245, 242, 235, 0.22)'
            : 'rgba(245, 242, 235, 0.14)';
      ctx.lineWidth = Math.max(1, road.width * scale * 0.75);
      ctx.beginPath();
      for (let i = 0; i < road.points.length; i++) {
        const [rx, rz] = road.points[i];
        if (i === 0) ctx.moveTo(toSX(rx), toSY(rz));
        else ctx.lineTo(toSX(rx), toSY(rz));
      }
      ctx.stroke();
    }

    // Oblique Campus Buildings
    for (const b of buildings) {
      const isHighlight =
        b.stylePreset === 'library_grc' || b.stylePreset === 'tower_steel';
      ctx.fillStyle = isHighlight
        ? 'rgba(166, 25, 46, 0.34)'
        : 'rgba(245, 242, 235, 0.16)';
      ctx.strokeStyle = isHighlight
        ? 'rgba(212, 175, 106, 0.65)'
        : 'rgba(245, 242, 235, 0.28)';
      ctx.lineWidth = 0.8;

      if (b.polygon && b.polygon.length >= 3) {
        ctx.beginPath();
        for (let i = 0; i < b.polygon.length; i++) {
          const [px, pz] = b.polygon[i];
          if (i === 0) ctx.moveTo(toSX(px), toSY(pz));
          else ctx.lineTo(toSX(px), toSY(pz));
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const sx = toSX(b.center.x);
        const sy = toSY(b.center.z);
        const bw = Math.max(2, b.size[0] * scale);
        const bd = Math.max(2, b.size[1] * scale);
        const rad = (-b.rotationYDeg * Math.PI) / 180;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(rad);
        ctx.fillRect(-bw * 0.5, -bd * 0.5, bw, bd);
        ctx.strokeRect(-bw * 0.5, -bd * 0.5, bw, bd);
        ctx.restore();
      }
    }

    // Player live marker
    if (this.getPlayerPosition) {
      const pos = this.getPlayerPosition();
      const px = toSX(pos.x);
      const py = toSY(pos.z);
      ctx.fillStyle = '#A6192E';
      ctx.strokeStyle = '#F5F2EB';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Landmark Interactive Icon-Pins
    this.pins = [];
    for (const lm of landmarks) {
      const sx = toSX(lm.teleportPos[0]);
      const sy = toSY(lm.teleportPos[2]);
      const status = this.registry.getFacilityStatus(
        lm.hoursRuleId,
        time.minutes,
        time.dayOfWeek
      );
      const matchesFilter =
        this.activeFilter === 'all' || lm.category === this.activeFilter;
      this.pins.push({ landmark: lm, status, sx, sy, matchesFilter });
    }

    // Draw inactive/dimmed pins first, then matching pins, then hovered pin on top
    const drawPin = (pin: SchematicPin, isHovered: boolean) => {
      const alpha = pin.matchesFilter || isHovered ? 1 : 0.28;
      const r = isHovered ? 8.5 : 6.5;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Chamfered architectural pin disc
      ctx.fillStyle = isHovered ? '#A6192E' : 'rgba(16, 19, 25, 0.92)';
      ctx.strokeStyle = isHovered ? '#F5F2EB' : '#D4AF6A';
      ctx.lineWidth = isHovered ? 1.5 : 1.1;
      ctx.beginPath();
      ctx.arc(pin.sx, pin.sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Mini crisp glyph inside pin
      ctx.strokeStyle = '#F5F2EB';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      const iconId = pin.landmark.iconId;
      if (iconId === 'book') {
        ctx.rect(pin.sx - 2.6, pin.sy - 2.2, 5.2, 4.4);
        ctx.moveTo(pin.sx, pin.sy - 2.2);
        ctx.lineTo(pin.sx, pin.sy + 2.2);
      } else if (iconId === 'food') {
        ctx.arc(pin.sx, pin.sy, 2.5, 0, Math.PI * 2);
      } else if (iconId === 'gate') {
        ctx.moveTo(pin.sx - 2.8, pin.sy + 2);
        ctx.lineTo(pin.sx - 2.8, pin.sy - 2);
        ctx.lineTo(pin.sx + 2.8, pin.sy - 2);
        ctx.lineTo(pin.sx + 2.8, pin.sy + 2);
      } else if (iconId === 'tree') {
        ctx.moveTo(pin.sx, pin.sy - 3);
        ctx.lineTo(pin.sx - 2.6, pin.sy + 2);
        ctx.lineTo(pin.sx + 2.6, pin.sy + 2);
        ctx.closePath();
      } else {
        ctx.rect(pin.sx - 2.4, pin.sy - 2.8, 4.8, 5.6);
      }
      ctx.stroke();

      // Live open-status dot at top-right of pin
      ctx.fillStyle = STATUS_COLORS[pin.status.statusCode];
      ctx.strokeStyle = '#101319';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(pin.sx + r * 0.72, pin.sy - r * 0.72, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    };

    for (const pin of this.pins) {
      if (!pin.matchesFilter && pin.landmark.id !== this.hoveredLandmarkId) {
        drawPin(pin, false);
      }
    }
    for (const pin of this.pins) {
      if (pin.matchesFilter && pin.landmark.id !== this.hoveredLandmarkId) {
        drawPin(pin, false);
      }
    }
    if (this.hoveredLandmarkId) {
      const hovered = this.pins.find((p) => p.landmark.id === this.hoveredLandmarkId);
      if (hovered) drawPin(hovered, true);
    }

    // North compass badge in top-left of schematic
    ctx.fillStyle = 'rgba(212, 175, 106, 0.85)';
    ctx.font = '600 9px system-ui, sans-serif';
    ctx.fillText('N', 8, 13);
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    this.lastRefreshMinute = Math.floor(this.getTimeState().minutes);
    this.root.classList.remove('ui-hidden');
    this.resizeCanvas();
    this.renderAll();
    this.onOpenChange?.(true);
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.hoveredLandmarkId = null;
    this.tooltipEl.classList.add('ui-hidden');
    this.root.classList.add('ui-hidden');
    this.onOpenChange?.(false);
  }

  toggle(): boolean {
    if (this.opened) {
      this.close();
    } else {
      this.open();
    }
    return this.opened;
  }

  isOpen(): boolean {
    return this.opened;
  }

  dispose(): void {
    for (const unsub of this.unsubs) unsub();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onResizeBound);
    }
    this.root.remove();
  }
}
