import type { EventBus } from '../core/EventBus';
import type {
  DayPhase,
  GpuInfoSnapshot,
  InteractableSpec,
  QualityTier,
  TimeOfDayState,
} from '../types/campus';
import { renderSvgIcon, type SvgIconName } from './SvgIcons';

export interface HudOverlayOptions {
  container: HTMLElement;
  eventBus: EventBus;
  initialTime?: TimeOfDayState;
  initialMuted?: boolean;
  initialTier?: QualityTier;
  initialGpuInfo?: GpuInfoSnapshot;
  onToggleMute: () => boolean;
  onToggleMap: () => void;
  onToggleAvatar: () => void;
  onCycleQuality: () => QualityTier;
  onCycleTimePreset?: () => { hhmm: string; label: string } | void;
  onTriggerInteract: () => void;
}

const TIER_BADGES: Record<QualityTier, string> = {
  performance: 'P',
  balanced: 'B',
  high: 'H',
};

const TIER_LABELS: Record<QualityTier, string> = {
  performance: '性能优先',
  balanced: '均衡画质',
  high: '高画质',
};

function resolvePhaseIcon(phase: DayPhase | undefined): SvgIconName {
  if (phase === 'night') return 'moon';
  if (phase === 'dusk' || phase === 'sunset') return 'dusk';
  return 'sun';
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function formatGpuBadgeLabel(info: GpuInfoSnapshot): string {
  if (info.isSoftwareRenderer) return 'SW';
  if (info.isDiscreteGpu) {
    const match = info.renderer.match(
      /\b(RTX\s*\d{3,4}(?:\s*(?:Ti|SUPER|Pro))?|GTX\s*\d{3,4}(?:\s*Ti)?|RX\s*\d{3,4}(?:\s*XTX?)?|Arc\s*[AB]\d{3,4})\b/i
    );
    if (match) {
      return match[1].replace(/\s+/g, ' ').toUpperCase();
    }
    return 'dGPU';
  }
  return info.renderer && info.renderer !== 'Unknown' ? 'iGPU' : 'GPU';
}

export class HudOverlay {
  private readonly eventBus: EventBus;
  private readonly topBar: HTMLDivElement;
  private readonly phaseIconEl: HTMLSpanElement;
  private readonly timeTextEl: HTMLSpanElement;
  private readonly bellWrapEl: HTMLSpanElement;
  private readonly bellLabelEl: HTMLSpanElement;

  private readonly timeCycleBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly mapBtn: HTMLButtonElement;
  private readonly avatarBtn: HTMLButtonElement;
  private readonly tierBtn: HTMLButtonElement;
  private readonly tierBadgeEl: HTMLSpanElement;
  private readonly gpuPillEl: HTMLSpanElement;
  private readonly gpuLabelEl: HTMLSpanElement;

  private readonly promptEl: HTMLButtonElement;
  private readonly promptIconEl: HTMLSpanElement;
  private readonly promptLabelEl: HTMLSpanElement;

  private readonly actionRack: HTMLDivElement;
  private readonly bikeCap: HTMLButtonElement;
  private readonly sprintCap: HTMLDivElement;
  private readonly jumpCap: HTMLDivElement;
  private readonly strikeCap: HTMLDivElement;
  private readonly staminaWrapEl: HTMLDivElement;
  private readonly staminaFgArc: SVGCircleElement;
  private lastStaminaShown = 100;
  private bikeActive = false;
  private projX: number | null = null;
  private projY: number | null = null;

  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;
  private currentPhaseIcon: SvgIconName = 'sun';
  private inspectOpen = false;
  private currentPrompt: InteractableSpec | null = null;
  private readonly unsubs: Array<() => void> = [];

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;

  constructor(options: HudOverlayOptions) {
    this.eventBus = options.eventBus;

    // 1. Top-Right 36px Status Strip
    this.topBar = document.createElement('div');
    this.topBar.className = 'hud-top-bar';
    this.topBar.setAttribute('data-ui-interactive', 'true');

    const clockGroup = document.createElement('div');
    clockGroup.className = 'hud-clock-group';

    this.phaseIconEl = document.createElement('span');
    this.phaseIconEl.className = 'hud-phase-icon';
    this.currentPhaseIcon = resolvePhaseIcon(options.initialTime?.phase);
    this.phaseIconEl.innerHTML = renderSvgIcon(this.currentPhaseIcon, 16);

    this.timeTextEl = document.createElement('span');
    this.timeTextEl.className = 'hud-time-text ui-tabular';
    this.timeTextEl.textContent = options.initialTime?.formatted ?? '08:30';

    this.bellWrapEl = document.createElement('span');
    this.bellWrapEl.className = 'hud-bell-wrap';
    this.bellWrapEl.title = '校园广播 (12:00 / 18:00)';
    this.bellWrapEl.innerHTML = renderSvgIcon('chime', 14);

    this.bellLabelEl = document.createElement('span');
    this.bellLabelEl.className = 'hud-bell-label ui-hidden';
    this.bellLabelEl.textContent = 'VOT';
    this.bellWrapEl.appendChild(this.bellLabelEl);

    clockGroup.append(this.phaseIconEl, this.timeTextEl, this.bellWrapEl);

    const actions = document.createElement('div');
    actions.className = 'hud-icon-actions';

    this.timeCycleBtn = document.createElement('button');
    this.timeCycleBtn.type = 'button';
    this.timeCycleBtn.className = 'hud-icon-btn';
    this.timeCycleBtn.title = '昼夜时段切换 (早/午/夕/暮/夜)';
    this.timeCycleBtn.setAttribute('aria-label', '切换昼夜时段');
    this.timeCycleBtn.setAttribute('data-hud-action', 'time-cycle');
    this.timeCycleBtn.innerHTML = renderSvgIcon('time-cycle', 16);
    this.timeCycleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      const info = options.onCycleTimePreset?.();
      if (info) {
        this.timeCycleBtn.title = `时段切换: ${info.label} (${info.hhmm})`;
      }
    });

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'hud-icon-btn';
    this.muteBtn.title = '静音切换';
    this.muteBtn.setAttribute('aria-label', '静音切换');
    this.setMutedVisual(Boolean(options.initialMuted));
    this.muteBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      const nextMuted = options.onToggleMute();
      this.setMutedVisual(nextMuted);
    });

    this.mapBtn = document.createElement('button');
    this.mapBtn.type = 'button';
    this.mapBtn.className = 'hud-icon-btn';
    this.mapBtn.title = '校园导览地图 [M]';
    this.mapBtn.setAttribute('aria-label', '校园导览地图');
    this.mapBtn.innerHTML = renderSvgIcon('map', 16);
    this.mapBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      options.onToggleMap();
    });

    this.avatarBtn = document.createElement('button');
    this.avatarBtn.type = 'button';
    this.avatarBtn.className = 'hud-icon-btn';
    this.avatarBtn.title = '学生数字人 [Tab]';
    this.avatarBtn.setAttribute('aria-label', '学生数字人');
    this.avatarBtn.innerHTML = renderSvgIcon('avatar', 16);
    this.avatarBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      options.onToggleAvatar();
    });

    const initTier = options.initialTier ?? 'balanced';
    this.tierBtn = document.createElement('button');
    this.tierBtn.type = 'button';
    this.tierBtn.className = 'hud-icon-btn';
    this.tierBtn.title = `画质档位: ${TIER_LABELS[initTier]}`;
    this.tierBtn.setAttribute('aria-label', '切换画质档位');
    this.tierBtn.innerHTML = renderSvgIcon('settings', 16);

    this.tierBadgeEl = document.createElement('span');
    this.tierBadgeEl.className = 'hud-tier-badge';
    this.tierBadgeEl.textContent = TIER_BADGES[initTier];
    this.tierBtn.appendChild(this.tierBadgeEl);
    this.tierBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      const nextTier = options.onCycleQuality();
      this.setQualityVisual(nextTier);
    });

    this.gpuPillEl = document.createElement('span');
    this.gpuPillEl.className = 'hud-gpu-pill';
    this.gpuPillEl.setAttribute('data-hud-gpu', 'true');
    this.gpuPillEl.innerHTML = renderSvgIcon('gpu', 13);

    this.gpuLabelEl = document.createElement('span');
    this.gpuLabelEl.className = 'hud-gpu-label ui-tabular';
    this.gpuLabelEl.textContent = 'GPU';
    this.gpuPillEl.appendChild(this.gpuLabelEl);
    if (options.initialGpuInfo) {
      this.setGpuInfo(options.initialGpuInfo);
    }

    actions.append(
      this.timeCycleBtn,
      this.muteBtn,
      this.mapBtn,
      this.avatarBtn,
      this.tierBtn,
      this.gpuPillEl
    );
    this.topBar.append(clockGroup, actions);
    options.container.appendChild(this.topBar);

    // 2. Bottom-Center Context Prompt Pill ([E])
    this.promptEl = document.createElement('button');
    this.promptEl.type = 'button';
    this.promptEl.className = 'hud-context-prompt ui-hidden';
    this.promptEl.setAttribute('data-ui-interactive', 'true');

    const keyCap = document.createElement('span');
    keyCap.className = 'hud-prompt-key';
    keyCap.textContent = 'E';

    this.promptIconEl = document.createElement('span');
    this.promptIconEl.className = 'hud-prompt-icon';
    this.promptIconEl.innerHTML = renderSvgIcon('interact', 15);

    this.promptLabelEl = document.createElement('span');
    this.promptLabelEl.className = 'hud-prompt-label';

    this.promptEl.append(keyCap, this.promptIconEl, this.promptLabelEl);
    this.promptEl.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      options.onTriggerInteract();
    });
    options.container.appendChild(this.promptEl);

    // 3. Bottom-Right Compact Action Keycaps ([V] Shared Bike + Shift / Space / F)
    this.actionRack = document.createElement('div');
    this.actionRack.className = 'hud-action-rack';

    this.bikeCap = document.createElement('button');
    this.bikeCap.type = 'button';
    this.bikeCap.className = 'hud-action-cap is-clickable';
    this.bikeCap.title = '共享单车 [V]';
    this.bikeCap.setAttribute('aria-label', '共享单车 [V]');
    this.bikeCap.setAttribute('data-ui-interactive', 'true');
    this.bikeCap.setAttribute('data-hud-action', 'toggle-bike');
    this.bikeCap.innerHTML = `${renderSvgIcon('sprint', 16)}<span class="hud-action-keytag">V</span>`;
    this.bikeCap.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement | null)?.blur();
      this.eventBus.emit('player:toggle_bike');
    });

    this.sprintCap = this.createActionCap('sprint', 'Shift', '冲刺');
    this.jumpCap = this.createActionCap('jump', 'Space', '跳跃');
    this.strikeCap = this.createActionCap('strike', 'F/LMB', '互动');

    this.actionRack.append(this.bikeCap, this.sprintCap, this.jumpCap, this.strikeCap);
    options.container.appendChild(this.actionRack);

    // 4. Minimalist Genshin-Style Curved Stamina Arc (visible only while sprinting / regenerating)
    this.staminaWrapEl = document.createElement('div');
    this.staminaWrapEl.className = 'hud-stamina-arc ui-hidden';
    this.staminaWrapEl.setAttribute('aria-hidden', 'true');
    this.staminaWrapEl.innerHTML = `
      <svg class="ui-svg-icon" width="44" height="72" viewBox="0 0 44 72">
        <circle cx="-18" cy="36" r="46" fill="none" stroke="rgba(16,19,25,0.68)" stroke-width="5.2" stroke-dasharray="64 260" stroke-dashoffset="32" stroke-linecap="round" />
        <circle class="hud-stamina-fg" cx="-18" cy="36" r="46" fill="none" stroke="#34D399" stroke-width="3.6" stroke-dasharray="64 260" stroke-dashoffset="32" stroke-linecap="round" />
      </svg>
    `;
    this.staminaFgArc = this.staminaWrapEl.querySelector('.hud-stamina-fg') as SVGCircleElement;
    options.container.appendChild(this.staminaWrapEl);

    // Subscriptions
    this.unsubs.push(
      this.eventBus.on('time:tick', (timeState) => {
        this.updateTime(timeState);
      }),
      this.eventBus.on('broadcast:trigger', () => {
        this.triggerBroadcastPulse();
      }),
      this.eventBus.on('interact:prompt', (spec) => {
        this.updatePrompt(spec);
      }),
      this.eventBus.on('inspect:open', () => {
        this.inspectOpen = true;
        this.refreshPromptVisibility();
      }),
      this.eventBus.on('inspect:close', () => {
        this.inspectOpen = false;
        this.refreshPromptVisibility();
      }),
      this.eventBus.on('perf:tier_change', (tier) => {
        this.setQualityVisual(tier);
      }),
      this.eventBus.on('strike:executed', () => {
        this.strikeCap.classList.add('is-pressed');
        setTimeout(() => this.strikeCap.classList.remove('is-pressed'), 160);
      })
    );

    if (options.initialTime) {
      this.updateTime(options.initialTime);
    }

    this.onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.sprintCap.classList.add('is-pressed');
      } else if (e.code === 'Space') {
        this.jumpCap.classList.add('is-pressed');
      } else if (e.code === 'KeyF') {
        this.strikeCap.classList.add('is-pressed');
      } else if (e.code === 'KeyV') {
        this.bikeCap.classList.add('is-pressed');
      }
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.sprintCap.classList.remove('is-pressed');
      } else if (e.code === 'Space') {
        this.jumpCap.classList.remove('is-pressed');
      } else if (e.code === 'KeyF') {
        this.strikeCap.classList.remove('is-pressed');
      } else if (e.code === 'KeyV') {
        this.bikeCap.classList.remove('is-pressed');
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
    }
  }

  private createActionCap(icon: 'sprint' | 'jump' | 'strike', keyTag: string, title: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'hud-action-cap';
    el.title = `${title} [${keyTag}]`;
    el.innerHTML = `${renderSvgIcon(icon, 16)}<span class="hud-action-keytag">${keyTag}</span>`;
    return el;
  }

  updateTime(timeState: TimeOfDayState): void {
    this.timeTextEl.textContent = timeState.formatted;
    const nextIcon = resolvePhaseIcon(timeState.phase);
    if (nextIcon !== this.currentPhaseIcon) {
      this.currentPhaseIcon = nextIcon;
      this.phaseIconEl.innerHTML = renderSvgIcon(nextIcon, 16);
    }
  }

  triggerBroadcastPulse(): void {
    this.bellWrapEl.classList.add('is-active');
    this.bellLabelEl.classList.remove('ui-hidden');
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
    }
    this.broadcastTimer = setTimeout(() => {
      this.bellWrapEl.classList.remove('is-active');
      this.bellLabelEl.classList.add('ui-hidden');
      this.broadcastTimer = null;
    }, 15000);
  }

  updatePrompt(spec: InteractableSpec | null): void {
    const changed = (spec?.id ?? null) !== (this.currentPrompt?.id ?? null);
    this.currentPrompt = spec;
    if (changed) {
      this.projX = null;
      this.projY = null;
      if (!spec) {
        this.updatePromptWorldProjection(null, null);
      }
    }
    this.refreshPromptVisibility();
  }

  updatePromptWorldProjection(screenX: number | null, screenY: number | null): void {
    if (
      screenX === null ||
      screenY === null ||
      !Number.isFinite(screenX) ||
      !Number.isFinite(screenY)
    ) {
      this.projX = null;
      this.projY = null;
      this.promptEl.classList.remove('is-world-projected');
      this.promptEl.style.left = '';
      this.promptEl.style.top = '';
      return;
    }

    if (this.projX === null || this.projY === null) {
      this.projX = screenX;
      this.projY = screenY;
    } else {
      this.projX += (screenX - this.projX) * 0.48;
      this.projY += (screenY - this.projY) * 0.48;
    }

    this.promptEl.classList.add('is-world-projected');
    this.promptEl.style.left = `${this.projX.toFixed(1)}px`;
    this.promptEl.style.top = `${this.projY.toFixed(1)}px`;
  }

  setBikeActive(active: boolean): void {
    if (this.bikeActive === active) return;
    this.bikeActive = active;
    this.bikeCap.classList.toggle('is-active', active);
  }

  private refreshPromptVisibility(): void {
    if (!this.currentPrompt || this.inspectOpen) {
      this.promptEl.classList.add('ui-hidden');
      return;
    }
    this.promptIconEl.innerHTML = renderSvgIcon(this.currentPrompt.iconType, 15);
    this.promptLabelEl.textContent = this.currentPrompt.promptLabel;
    this.promptEl.classList.remove('ui-hidden');
  }

  setDrawerActive(drawer: 'map' | 'avatar', active: boolean): void {
    const target = drawer === 'map' ? this.mapBtn : this.avatarBtn;
    target.classList.toggle('is-active', active);
  }

  setMutedVisual(muted: boolean): void {
    this.muteBtn.classList.toggle('is-muted', muted);
    this.muteBtn.innerHTML = renderSvgIcon(muted ? 'audio-off' : 'audio-on', 16);
  }

  setQualityVisual(tier: QualityTier): void {
    this.tierBadgeEl.textContent = TIER_BADGES[tier];
    this.tierBtn.title = `画质档位: ${TIER_LABELS[tier]}`;
  }

  setGpuInfo(info: GpuInfoSnapshot): void {
    this.gpuLabelEl.textContent = formatGpuBadgeLabel(info);
    this.gpuPillEl.classList.toggle('is-discrete', info.isDiscreteGpu);
    this.gpuPillEl.classList.toggle('is-software', info.isSoftwareRenderer);
    this.gpuPillEl.dataset.gpuMode = info.isSoftwareRenderer
      ? 'software'
      : info.isDiscreteGpu
        ? 'discrete'
        : 'integrated';
    const modePrefix = info.isSoftwareRenderer
      ? '软件渲染'
      : info.isDiscreteGpu
        ? '独立显卡'
        : '集成显卡';
    this.gpuPillEl.title = `${modePrefix}: ${info.renderer} (MaxTex ${info.maxTextureSize})`;
  }

  updateStamina(stamina: number): void {
    const clamped = Math.max(0, Math.min(100, stamina));
    if (clamped >= 99.6) {
      if (this.lastStaminaShown < 99.6) {
        this.lastStaminaShown = 100;
        this.staminaWrapEl.classList.add('ui-hidden');
      }
      return;
    }
    if (Math.abs(clamped - this.lastStaminaShown) < 0.3) return;
    this.lastStaminaShown = clamped;
    this.staminaWrapEl.classList.remove('ui-hidden');
    if (this.staminaFgArc) {
      const arcLen = (clamped / 100) * 64;
      this.staminaFgArc.setAttribute('stroke-dasharray', `${arcLen.toFixed(1)} 260`);
      const color = clamped < 22 ? '#E84A4A' : clamped < 50 ? '#F59E0B' : '#34D399';
      this.staminaFgArc.setAttribute('stroke', color);
    }
  }

  getVisibleOverlayCount(): number {
    let count = 1; // topBar
    if (!this.promptEl.classList.contains('ui-hidden')) count += 1;
    return count;
  }

  dispose(): void {
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    for (const unsub of this.unsubs) unsub();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
    }
    this.topBar.remove();
    this.promptEl.remove();
    this.actionRack.remove();
    this.staminaWrapEl.remove();
  }
}
