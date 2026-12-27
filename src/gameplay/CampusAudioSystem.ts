import { EventBus } from '../core/EventBus';
import type {
  AudioBroadcastState,
  BroadcastId,
  StrikePropArchetype,
} from '../types/campus';

const NOON_CHIME_FREQS = [392.0, 493.88, 587.33, 783.99]; // G4 - B4 - D5 - G5
const NOON_MELODY_NOTES = [
  523.25, 659.25, 783.99, 659.25, 880.0, 783.99, 659.25, 587.33,
  523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25,
];
const NOON_BASS_NOTES = [261.63, 196.0, 220.0, 196.0]; // C4 - G3 - A3 - G3

const EVENING_CHIME_FREQS = [329.63, 415.3, 493.88, 659.25]; // E4 - G#4 - B4 - E5
const EVENING_MELODY_NOTES = [
  440.0, 523.25, 659.25, 587.33, 523.25, 493.88, 440.0, 349.23,
  440.0, 523.25, 587.33, 523.25, 493.88, 440.0,
];
const EVENING_BASS_NOTES = [220.0, 196.0, 174.61, 164.81]; // A3 - G3 - F3 - E3

const PENTATONIC_BELL_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0];

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof AudioContext !== 'undefined') return AudioContext;
  if (typeof window !== 'undefined') {
    const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
    if (typeof w.webkitAudioContext !== 'undefined') {
      return w.webkitAudioContext;
    }
  }
  return null;
}

export class CampusAudioSystem {
  private readonly eventBus: EventBus;
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private unlocked = false;
  private muted = false;
  private isPlaying = false;
  private activeBroadcastId: BroadcastId | null = null;
  private pendingBroadcastId: BroadcastId | null = null;
  private triggerCount = 0;
  private readonly history: Array<{
    id: BroadcastId;
    day: number;
    gameMinutes: number;
  }> = [];

  private broadcastRemainingSeconds = 0;
  private bellNoteCursor = 0;
  private readonly unsubscribers: Array<() => void> = [];
  private readonly unlockHandler: () => void;

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;

    this.unsubscribers.push(
      this.eventBus.on('broadcast:trigger', ({ id, day, minutes }) => {
        this.handleBroadcastTrigger(id, day, minutes);
      }),
      this.eventBus.on('gate:state_change', ({ state }) => {
        if (state === 'OPENING' || state === 'CLOSING') {
          this.playGateServo();
        }
      })
    );

    this.unlockHandler = () => {
      this.unlock();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.unlockHandler, { passive: true });
      window.addEventListener('keydown', this.unlockHandler, { passive: true });
    }
  }

  unlock(): void {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      this.unlocked = true;
      return;
    }

    try {
      if (!this.audioCtx) {
        this.audioCtx = new Ctor();
        this.masterGain = this.audioCtx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.36;
        this.masterGain.connect(this.audioCtx.destination);
      }

      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().then(() => {
          this.unlocked = true;
          this.flushPendingBroadcast();
        }).catch(() => {
          // Headless/restricted environments may block audio hardware; keep state deterministic
        });
      }

      if (this.audioCtx.state === 'running') {
        this.unlocked = true;
        this.flushPendingBroadcast();
      }
    } catch {
      // Safe no-op in restricted browser/test sandboxes
    }
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (this.isPlaying) {
      this.broadcastRemainingSeconds -= dt;
      if (this.broadcastRemainingSeconds <= 0) {
        this.broadcastRemainingSeconds = 0;
        this.isPlaying = false;
        this.activeBroadcastId = null;
        this.pendingBroadcastId = null;
      }
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.audioCtx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : 0.36,
        this.audioCtx.currentTime,
        0.03
      );
    }
    if (!muted) {
      this.flushPendingBroadcast();
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  getState(): AudioBroadcastState {
    return {
      unlocked: this.unlocked,
      muted: this.muted,
      isPlaying: this.isPlaying,
      activeBroadcastId: this.activeBroadcastId,
      triggerCount: this.triggerCount,
      history: this.history.map((entry) => ({ ...entry })),
    };
  }

  playBellTone(noteIndex?: number): void {
    const idx =
      noteIndex !== undefined
        ? Math.abs(Math.floor(noteIndex)) % PENTATONIC_BELL_FREQS.length
        : this.bellNoteCursor++ % PENTATONIC_BELL_FREQS.length;
    const freq = PENTATONIC_BELL_FREQS[idx];

    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.scheduleCelestaVoice(ctx, freq, now, 1.35, 0.22);
  }

  playGateServo(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playStrikeProp(archetype: StrikePropArchetype): void {
    if (archetype === 'lantern_bell') {
      this.playBellTone();
      return;
    }

    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (archetype === 'crate' || archetype === 'training_dummy') {
      // Crisp wooden thwack
      this.schedulePitchDrop(ctx, 210, 85, now, 0.11, 'triangle', 0.2);
      this.scheduleTone(ctx, 360, now, 0.06, 'sine', 0.08);
    } else if (archetype === 'branch_pile') {
      // Soft leaf scatter whoosh
      this.schedulePitchDrop(ctx, 640, 260, now, 0.14, 'sine', 0.12);
    } else {
      // Elastic bollard / notice pillar bounce
      this.schedulePitchDrop(ctx, 320, 490, now, 0.14, 'sine', 0.15);
    }
  }

  dispose(): void {
    while (this.unsubscribers.length > 0) {
      this.unsubscribers.pop()?.();
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.unlockHandler);
      window.removeEventListener('keydown', this.unlockHandler);
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.masterGain = null;
    }
  }

  private handleBroadcastTrigger(id: BroadcastId, day: number, gameMinutes: number): void {
    this.triggerCount += 1;
    this.history.push({ id, day, gameMinutes });
    this.activeBroadcastId = id;
    this.isPlaying = true;
    this.broadcastRemainingSeconds = id === 'noon_chime' ? 14.0 : 16.0;

    const ctx = this.getReadyContext();
    if (!ctx) {
      // Queue broadcast until first user gesture unlocks AudioContext (or unmuted)
      this.pendingBroadcastId = id;
      return;
    }

    this.pendingBroadcastId = null;
    this.synthesizeBroadcast(ctx, id);
  }

  private flushPendingBroadcast(): void {
    if (!this.pendingBroadcastId || !this.isPlaying) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const queuedId = this.pendingBroadcastId;
    this.pendingBroadcastId = null;
    this.synthesizeBroadcast(ctx, queuedId);
  }

  private synthesizeBroadcast(ctx: AudioContext, id: BroadcastId): void {
    if (id === 'noon_chime') {
      this.synthesizeNoonBroadcast(ctx);
    } else {
      this.synthesizeEveningBroadcast(ctx);
    }
  }

  private synthesizeNoonBroadcast(ctx: AudioContext): void {
    const start = ctx.currentTime + 0.02;
    // 4-note G4-B4-D5-G5 clock chime with celesta shimmer
    NOON_CHIME_FREQS.forEach((freq, idx) => {
      const t = start + idx * 0.45;
      this.scheduleCelestaVoice(ctx, freq, t, 1.15, 0.18);
    });

    // Bright celesta midday melody (112 BPM -> ~0.535s beat) + warm bass pad
    const melodyStart = start + 2.2;
    const step = 0.535;
    NOON_BASS_NOTES.forEach((bassFreq, idx) => {
      const t = melodyStart + idx * step * 4;
      this.scheduleTone(ctx, bassFreq, t, step * 3.8, 'sine', 0.055);
    });

    NOON_MELODY_NOTES.forEach((freq, idx) => {
      const t = melodyStart + idx * step;
      this.scheduleCelestaVoice(ctx, freq, t, 0.62, 0.13);
      if (idx % 4 === 0) {
        this.scheduleTone(ctx, freq * 0.75, t, 0.75, 'sine', 0.045);
      }
    });
  }

  private synthesizeEveningBroadcast(ctx: AudioContext): void {
    const start = ctx.currentTime + 0.02;
    // 4-note E4-G#4-B4-E5 warm cadence
    EVENING_CHIME_FREQS.forEach((freq, idx) => {
      const t = start + idx * 0.55;
      this.scheduleCelestaVoice(ctx, freq, t, 1.4, 0.16);
      this.scheduleTone(ctx, freq * 0.5, t, 1.5, 'sine', 0.07);
    });

    // Warm sunset nocturne (84 BPM -> ~0.714s beat) + gentle pad harmony
    const melodyStart = start + 2.6;
    const step = 0.714;
    EVENING_BASS_NOTES.forEach((bassFreq, idx) => {
      const t = melodyStart + idx * step * 3.5;
      this.scheduleTone(ctx, bassFreq, t, step * 3.3, 'sine', 0.06);
    });

    EVENING_MELODY_NOTES.forEach((freq, idx) => {
      const t = melodyStart + idx * step;
      this.scheduleCelestaVoice(ctx, freq, t, 0.95, 0.12);
      this.scheduleTone(ctx, freq * 0.5, t, 0.9, 'triangle', 0.045);
    });
  }

  private scheduleCelestaVoice(
    ctx: AudioContext,
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number
  ): void {
    // Warm fundamental + octave bell shimmer + soft 3rd harmonic sparkle
    this.scheduleTone(ctx, freq, startTime, duration, 'sine', peakGain);
    this.scheduleTone(ctx, freq * 2.0, startTime, duration * 0.58, 'triangle', peakGain * 0.34);
    this.scheduleTone(ctx, freq * 3.0, startTime, duration * 0.25, 'sine', peakGain * 0.12);
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted || !this.audioCtx || !this.masterGain) return null;
    if (this.audioCtx.state !== 'running') return null;
    return this.audioCtx;
  }

  private scheduleTone(
    ctx: AudioContext,
    freq: number,
    startTime: number,
    duration: number,
    type: OscillatorType,
    peakGain: number
  ): void {
    if (!this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private schedulePitchDrop(
    ctx: AudioContext,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    type: OscillatorType,
    peakGain: number
  ): void {
    if (!this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }
}
