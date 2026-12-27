import { EventBus } from '../core/EventBus';
import type { BroadcastId, DayPhase, TimeOfDayState } from '../types/campus';

const MINUTES_PER_DAY = 1440;

interface BroadcastSlot {
  id: BroadcastId;
  triggerMin: number;
  lastPlayedDay: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function formatHHMM(minutes: number): string {
  const norm = ((Math.floor(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hh = Math.floor(norm / 60);
  const mm = norm % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function computePhase(minutes: number): DayPhase {
  if (minutes >= 300 && minutes < 420) return 'dawn';
  if (minutes >= 420 && minutes < 660) return 'morning';
  if (minutes >= 660 && minutes < 990) return 'noon';
  if (minutes >= 990 && minutes < 1110) return 'sunset';
  if (minutes >= 1110 && minutes < 1200) return 'dusk';
  return 'night';
}

function parseTimeInput(minutesOrHHMM: number | string): number {
  if (typeof minutesOrHHMM === 'number') {
    if (!Number.isFinite(minutesOrHHMM)) return 0;
    return ((minutesOrHHMM % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  }
  const parts = String(minutesOrHHMM).trim().split(':');
  if (parts.length !== 2) return 0;
  const h = Number.parseFloat(parts[0]);
  const m = Number.parseFloat(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  const total = h * 60 + m;
  return ((total % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

export class CampusClock {
  private readonly eventBus: EventBus;
  private minutes: number;
  private day = 1;
  private dayOfWeek = 1; // 1 = Monday
  private timeScale = 60; // 1 real sec = 1 game min
  private paused = false;

  private readonly broadcastSlots: BroadcastSlot[] = [
    { id: 'noon_chime', triggerMin: 720, lastPlayedDay: -1 },
    { id: 'evening_chime', triggerMin: 1080, lastPlayedDay: -1 },
  ];

  private lastLibOpen: boolean;
  private lastLibPreClose: boolean;

  constructor(eventBus: EventBus, initialMinutes = 510) {
    this.eventBus = eventBus;
    this.minutes =
      ((initialMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const lib = this.evalLibraryState(this.minutes);
    this.lastLibOpen = lib.isOpen;
    this.lastLibPreClose = lib.preClose;
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      this.eventBus.emit('time:tick', this.getState());
      return;
    }

    if (!this.paused) {
      const prevMin = this.minutes;
      const deltaMinutes = (dt * this.timeScale) / 60;
      const rawNext = prevMin + deltaMinutes;

      if (rawNext < MINUTES_PER_DAY) {
        this.checkForwardBroadcasts(prevMin, rawNext, this.day);
        this.minutes = rawNext;
      } else {
        // Crossed midnight (possibly multiple days at extreme timeScale)
        this.checkForwardBroadcasts(prevMin, MINUTES_PER_DAY, this.day);
        const daysElapsed = Math.floor(rawNext / MINUTES_PER_DAY);
        for (let d = 1; d < daysElapsed; d++) {
          const midDay = this.day + d;
          this.checkForwardBroadcasts(-1, MINUTES_PER_DAY, midDay);
        }
        this.day += daysElapsed;
        this.dayOfWeek = (this.dayOfWeek + daysElapsed) % 7;
        const wrappedMin = rawNext % MINUTES_PER_DAY;
        this.checkForwardBroadcasts(-1, wrappedMin, this.day);
        this.minutes = wrappedMin;
      }

      this.emitLibraryStateIfChanged();
    }

    this.eventBus.emit('time:tick', this.getState());
  }

  setTimeOfDay(minutesOrHHMM: number | string): void {
    const newMinutes = parseTimeInput(minutesOrHHMM);

    // Re-arm any broadcast slot whose trigger time lies strictly after the new time
    for (const slot of this.broadcastSlots) {
      if (slot.triggerMin > newMinutes) {
        slot.lastPlayedDay = -1;
      }
    }

    this.minutes = newMinutes;
    this.emitLibraryStateIfChanged();
    this.eventBus.emit('time:tick', this.getState());
  }

  setTimeScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    this.timeScale = Math.max(0, scale);
  }

  setDayOfWeek(dayOfWeek: number): void {
    if (!Number.isFinite(dayOfWeek)) return;
    this.dayOfWeek = ((Math.floor(dayOfWeek) % 7) + 7) % 7;
    this.eventBus.emit('time:tick', this.getState());
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.eventBus.emit('time:tick', this.getState());
  }

  togglePause(): boolean {
    this.paused = !this.paused;
    this.eventBus.emit('time:tick', this.getState());
    return this.paused;
  }

  getState(): TimeOfDayState {
    return {
      minutes: this.minutes,
      formatted: formatHHMM(this.minutes),
      day: this.day,
      dayOfWeek: this.dayOfWeek,
      timeScale: this.timeScale,
      paused: this.paused,
      phase: computePhase(this.minutes),
    };
  }

  private checkForwardBroadcasts(prevMin: number, currMin: number, day: number): void {
    for (const slot of this.broadcastSlots) {
      if (
        prevMin < slot.triggerMin &&
        currMin >= slot.triggerMin &&
        slot.lastPlayedDay !== day
      ) {
        slot.lastPlayedDay = day;
        this.eventBus.emit('broadcast:trigger', {
          id: slot.id,
          day,
          minutes: clamp(currMin, 0, MINUTES_PER_DAY - 1e-4),
        });
      }
    }
  }

  private evalLibraryState(min: number): { isOpen: boolean; preClose: boolean } {
    // 07:30 (450) to 23:00 (1380); pre-close warning 22:45 (1365) to 23:00 (1380)
    const isOpen = min >= 450 && min < 1380;
    const preClose = min >= 1365 && min < 1380;
    return { isOpen, preClose };
  }

  private emitLibraryStateIfChanged(): void {
    const next = this.evalLibraryState(this.minutes);
    if (next.isOpen !== this.lastLibOpen || next.preClose !== this.lastLibPreClose) {
      this.lastLibOpen = next.isOpen;
      this.lastLibPreClose = next.preClose;
      this.eventBus.emit('facility:library_state', next);
    }
  }
}
