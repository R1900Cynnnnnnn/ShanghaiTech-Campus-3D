import type * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { PerformanceMetricsSnapshot, QualityTier } from '../types/campus';

interface TierConfig {
  dprCap: number;
  shadowMapSize: number;
  shadowHalfExtent: number;
}

const TIER_CONFIGS: Record<QualityTier, TierConfig> = {
  performance: {
    dprCap: 1.0,
    shadowMapSize: 1024,
    shadowHalfExtent: 40,
  },
  balanced: {
    dprCap: 2.0,
    shadowMapSize: 2048,
    shadowHalfExtent: 60,
  },
  high: {
    dprCap: 2.0,
    shadowMapSize: 4096,
    shadowHalfExtent: 82,
  },
};

const ROLLING_WINDOW = 60;
const MIN_ADAPTIVE_DPR = 0.85;
const DPR_STEP_DOWN = 0.15;
const LOW_FPS_THRESHOLD = 31;
const LOW_FPS_DURATION_SEC = 1.5;

export class PerfManager {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly eventBus: EventBus;

  private tier: QualityTier;
  private currentDpr: number;

  private readonly frameMsBuffer = new Float64Array(ROLLING_WINDOW);
  private writeIndex = 0;
  private sampleCount = 0;
  private sumFrameMs = 0;

  private avgFrameMs = 16.67;
  private fps = 60;
  private lowFpsAccumSec = 0;

  private hasMainPassMetrics = false;
  private mainPassDrawCalls = 0;
  private mainPassTriangles = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    eventBus: EventBus,
    initialTier: QualityTier = 'balanced'
  ) {
    this.renderer = renderer;
    this.eventBus = eventBus;
    this.tier = initialTier;
    this.currentDpr = this.computeInitialDpr(initialTier);
    this.applyPixelRatio();
  }

  private computeInitialDpr(tier: QualityTier): number {
    const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const cap = TIER_CONFIGS[tier].dprCap;
    return Math.min(deviceDpr, cap);
  }

  private applyPixelRatio(): void {
    this.renderer.setPixelRatio(this.currentDpr);
  }

  setQualityTier(tier: QualityTier): void {
    const changed = this.tier !== tier;
    this.tier = tier;
    this.currentDpr = this.computeInitialDpr(tier);
    this.lowFpsAccumSec = 0;
    this.applyPixelRatio();
    if (changed) {
      this.eventBus.emit('perf:tier_change', tier);
    }
  }

  getQualityTier(): QualityTier {
    return this.tier;
  }

  getShadowMapSize(): number {
    return TIER_CONFIGS[this.tier].shadowMapSize;
  }

  getShadowHalfExtent(): number {
    return TIER_CONFIGS[this.tier].shadowHalfExtent;
  }

  getDpr(): number {
    return this.currentDpr;
  }

  setMainPassMetrics(drawCalls: number, triangles: number): void {
    this.hasMainPassMetrics = true;
    this.mainPassDrawCalls = drawCalls;
    this.mainPassTriangles = triangles;
  }

  update(dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) {
      return;
    }

    const clampedDt = Math.min(dt, 0.25);
    const frameMs = clampedDt * 1000;

    if (this.sampleCount < ROLLING_WINDOW) {
      this.frameMsBuffer[this.writeIndex] = frameMs;
      this.sumFrameMs += frameMs;
      this.sampleCount++;
    } else {
      this.sumFrameMs -= this.frameMsBuffer[this.writeIndex];
      this.frameMsBuffer[this.writeIndex] = frameMs;
      this.sumFrameMs += frameMs;
    }
    this.writeIndex = (this.writeIndex + 1) % ROLLING_WINDOW;

    this.avgFrameMs = this.sumFrameMs / this.sampleCount;
    this.fps = this.avgFrameMs > 0 ? Math.min(240, 1000 / this.avgFrameMs) : 60;

    // Adaptive DPR step-down if rolling FPS stays below 28 FPS for 3.0s
    if (this.sampleCount >= 30 && this.fps < LOW_FPS_THRESHOLD) {
      this.lowFpsAccumSec += clampedDt;
      if (this.lowFpsAccumSec >= LOW_FPS_DURATION_SEC) {
        this.lowFpsAccumSec = 0;
        if (this.currentDpr > MIN_ADAPTIVE_DPR + 1e-4) {
          this.currentDpr = Math.max(MIN_ADAPTIVE_DPR, Number((this.currentDpr - DPR_STEP_DOWN).toFixed(2)));
          this.applyPixelRatio();
        }
      }
    } else if (this.fps >= LOW_FPS_THRESHOLD + 4) {
      this.lowFpsAccumSec = 0;
    }
  }

  getMetrics(): PerformanceMetricsSnapshot {
    const info = this.renderer.info?.render;
    const drawCalls = this.hasMainPassMetrics ? this.mainPassDrawCalls : info ? info.calls : 0;
    const triangles = this.hasMainPassMetrics ? this.mainPassTriangles : info ? info.triangles : 0;
    return {
      fps: Number(this.fps.toFixed(1)),
      avgFrameMs: Number(this.avgFrameMs.toFixed(2)),
      drawCalls,
      triangles,
      tier: this.tier,
      dpr: Number(this.currentDpr.toFixed(2)),
    };
  }

  dispose(): void {
    this.sampleCount = 0;
    this.sumFrameMs = 0;
    this.lowFpsAccumSec = 0;
  }
}
