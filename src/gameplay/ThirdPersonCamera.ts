import * as THREE from 'three';
import {
  CollisionLayer,
  type CameraStateSnapshot,
  type IPhysicsCollider,
  type Vec3,
} from '../types/campus';

const CAMERA_COLLISION_MASK =
  CollisionLayer.BUILDING |
  CollisionLayer.INTERIOR_WALL |
  CollisionLayer.GATE_BARRIER;

const PITCH_MIN = -0.22;
const PITCH_MAX = 1.15;
const DIST_MIN = 2.6;
const DIST_MAX = 10.0;
const DEFAULT_DISTANCE = 5.5;
const DEFAULT_YAW = -Math.PI * 0.45;
const DEFAULT_PITCH = 0.28;

const BASE_FOV = 52.0;
const SPRINT_FOV = 57.0;
const FOV_LERP_LAMBDA = 8.5;

const MOUSE_SENSITIVITY = 0.0022;
const KEY_YAW_SPEED = 1.8;
const KEY_PITCH_SPEED = 1.2;
const DAMP_XZ = 16.0;
const DAMP_Y = 11.0;
const PULL_OUT_SPEED = 6.0;
const PIVOT_HEIGHT = 1.42;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function expApproach(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  const alpha = 1 - Math.exp(-lambda * dt);
  return current + (target - current) * alpha;
}

function isInteractiveUIElement(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a, input, select, textarea, [role="button"], [data-ui-interactive]'
    )
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export class ThirdPersonCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly physics: IPhysicsCollider;

  private yaw = DEFAULT_YAW;
  private pitch = DEFAULT_PITCH;
  private desiredDistance = DEFAULT_DISTANCE;
  private actualDistance = DEFAULT_DISTANCE;
  private currentFov = BASE_FOV;
  private clipped = false;
  private inputSuppressed = false;

  private readonly pivotPos = new THREE.Vector3(0, PIVOT_HEIGHT, 0);
  private pivotInitialized = false;

  private isDragging = false;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerDownTime = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private altCursorHeld = false;
  private lockAttemptCount = 0;
  private shakeTimer = 0;
  private shakeIntensity = 0;
  private readonly heldKeys = new Set<string>();

  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onPointerLockChange: () => void;
  private readonly onDblClick: (e: MouseEvent) => void;
  private readonly onContextMenu: (e: MouseEvent) => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    physics: IPhysicsCollider
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.physics = physics;

    if (typeof this.camera.updateProjectionMatrix === 'function') {
      this.camera.fov = BASE_FOV;
      this.camera.updateProjectionMatrix();
    }

    this.onPointerDown = (e: PointerEvent) => {
      if (this.inputSuppressed || isInteractiveUIElement(e.target)) return;
      if (e.button !== 0 && e.button !== 2) return;

      this.isDragging = true;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.pointerDownTime = performance.now();
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    };

    this.onDblClick = (e: MouseEvent) => {
      if (this.inputSuppressed || isInteractiveUIElement(e.target)) return;
      if (typeof document === 'undefined') return;

      if (document.pointerLockElement === this.domElement) {
        this.exitLockSafely();
      } else {
        this.requestLockSafely();
      }
    };

    this.onContextMenu = (e: MouseEvent) => {
      if (!this.inputSuppressed && !isInteractiveUIElement(e.target)) {
        e.preventDefault();
      }
    };

    this.onPointerMove = (e: PointerEvent) => {
      if (this.inputSuppressed) return;

      const pointerLocked =
        typeof document !== 'undefined' &&
        document.pointerLockElement === this.domElement;

      let dx = 0;
      let dy = 0;

      if (pointerLocked) {
        dx = e.movementX || 0;
        dy = e.movementY || 0;
      } else if (this.isDragging) {
        dx = e.clientX - this.lastPointerX;
        dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      } else {
        return;
      }

      if (dx !== 0 || dy !== 0) {
        this.yaw -= dx * MOUSE_SENSITIVITY;
        this.pitch = clamp(this.pitch + dy * MOUSE_SENSITIVITY, PITCH_MIN, PITCH_MAX);
      }
    };

    this.onPointerUp = (e: PointerEvent) => {
      const wasDragging = this.isDragging;
      this.isDragging = false;
      if (
        wasDragging &&
        e.button === 0 &&
        !this.inputSuppressed &&
        !this.altCursorHeld &&
        !isInteractiveUIElement(e.target) &&
        typeof document !== 'undefined' &&
        document.pointerLockElement !== this.domElement
      ) {
        const moveDist = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
        const elapsed = performance.now() - this.pointerDownTime;
        if (moveDist < 6 && elapsed < 260) {
          if (this.lockAttemptCount === 0 && typeof this.domElement.requestPointerLock === 'function') {
            (e as PointerEvent & { __campusPointerLockEngage?: boolean }).__campusPointerLockEngage = true;
          }
          this.lockAttemptCount += 1;
          this.requestLockSafely();
        }
      }
    };

    this.onPointerLockChange = () => {
      this.lockAttemptCount = 0;
    };

    this.onWheel = (e: WheelEvent) => {
      if (this.inputSuppressed || isInteractiveUIElement(e.target)) return;
      if (e.deltaY === 0) return;
      this.desiredDistance = clamp(
        this.desiredDistance + Math.sign(e.deltaY) * 0.6,
        DIST_MIN,
        DIST_MAX
      );
    };

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        this.altCursorHeld = true;
        if (
          typeof document !== 'undefined' &&
          document.pointerLockElement === this.domElement
        ) {
          this.exitLockSafely();
        }
      }
      if (this.inputSuppressed || isTypingTarget(e.target)) return;
      if (
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown'
      ) {
        this.heldKeys.add(e.code);
      }
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        this.altCursorHeld = false;
      }
      this.heldKeys.delete(e.code);
    };

    this.onBlur = () => {
      this.isDragging = false;
      this.altCursorHeld = false;
      this.heldKeys.clear();
    };

    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.domElement.addEventListener('dblclick', this.onDblClick);
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerlockchange', this.onPointerLockChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.onPointerMove);
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('pointercancel', this.onPointerUp);
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.onBlur);
    }
  }

  setInputSuppressed(suppressed: boolean): void {
    this.inputSuppressed = suppressed;
    if (suppressed) {
      this.isDragging = false;
      this.heldKeys.clear();
      if (
        typeof document !== 'undefined' &&
        document.pointerLockElement === this.domElement &&
        typeof document.exitPointerLock === 'function'
      ) {
        try {
          document.exitPointerLock();
        } catch {
          // Ignore pointer lock exit failure in headless environments
        }
      }
    }
  }

  update(dt: number, targetPos: Vec3, isSprinting = false): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;

    // Keyboard orbit support (deterministic for headless Playwright & accessibility)
    if (safeDt > 0 && !this.inputSuppressed) {
      if (this.heldKeys.has('ArrowLeft')) this.yaw += KEY_YAW_SPEED * safeDt;
      if (this.heldKeys.has('ArrowRight')) this.yaw -= KEY_YAW_SPEED * safeDt;
      if (this.heldKeys.has('ArrowUp')) {
        this.pitch = clamp(this.pitch + KEY_PITCH_SPEED * safeDt, PITCH_MIN, PITCH_MAX);
      }
      if (this.heldKeys.has('ArrowDown')) {
        this.pitch = clamp(this.pitch - KEY_PITCH_SPEED * safeDt, PITCH_MIN, PITCH_MAX);
      }
    }

    // Subtle Genshin-style sprint FOV kick (52° -> 57°)
    const targetFov = isSprinting ? SPRINT_FOV : BASE_FOV;
    if (safeDt > 0) {
      this.currentFov = expApproach(this.currentFov, targetFov, FOV_LERP_LAMBDA, safeDt);
    } else if (!this.pivotInitialized) {
      this.currentFov = targetFov;
    }
    if (
      Math.abs(this.camera.fov - this.currentFov) > 1e-3 &&
      typeof this.camera.updateProjectionMatrix === 'function'
    ) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    const targetPivotX = targetPos.x;
    const targetPivotY = targetPos.y + PIVOT_HEIGHT;
    const targetPivotZ = targetPos.z;

    if (!this.pivotInitialized || safeDt === 0) {
      this.pivotPos.set(targetPivotX, targetPivotY, targetPivotZ);
      this.pivotInitialized = true;
    } else {
      this.pivotPos.x = expApproach(this.pivotPos.x, targetPivotX, DAMP_XZ, safeDt);
      this.pivotPos.y = expApproach(this.pivotPos.y, targetPivotY, DAMP_Y, safeDt);
      this.pivotPos.z = expApproach(this.pivotPos.z, targetPivotZ, DAMP_XZ, safeDt);
    }

    this.applyCameraTransform(safeDt);
  }

  setOrbit(yaw: number, pitch: number, distance?: number): void {
    if (Number.isFinite(yaw)) {
      this.yaw = yaw;
    }
    if (Number.isFinite(pitch)) {
      this.pitch = clamp(pitch, PITCH_MIN, PITCH_MAX);
    }
    if (distance !== undefined && Number.isFinite(distance)) {
      const clamped = clamp(distance, DIST_MIN, DIST_MAX);
      this.desiredDistance = clamped;
      this.actualDistance = clamped;
    }
    if (this.pivotInitialized) {
      this.applyCameraTransform(0);
    }
  }

  getState(): CameraStateSnapshot {
    return {
      yaw: this.yaw,
      pitch: this.pitch,
      distance: this.actualDistance,
      clipped: this.clipped,
    };
  }

  getYaw(): number {
    return this.yaw;
  }

  isPointerLocked(): boolean {
    return (
      typeof document !== 'undefined' &&
      document.pointerLockElement === this.domElement
    );
  }

  exitPointerLock(): void {
    this.exitLockSafely();
  }

  triggerImpactShake(intensity = 0.055, duration = 0.14): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  private requestLockSafely(): void {
    if (typeof this.domElement.requestPointerLock !== 'function') return;
    try {
      const maybePromise = this.domElement.requestPointerLock() as unknown;
      if (
        maybePromise &&
        typeof (maybePromise as Promise<void>).catch === 'function'
      ) {
        (maybePromise as Promise<void>).catch(() => {});
      }
    } catch {
      // Ignore pointer lock rejection in headless/sandbox environments
    }
  }

  private exitLockSafely(): void {
    if (typeof document === 'undefined' || typeof document.exitPointerLock !== 'function') return;
    try {
      document.exitPointerLock();
    } catch {
      // Ignore pointer lock exit failure in headless environments
    }
  }

  dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.domElement.removeEventListener('dblclick', this.onDblClick);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.domElement.removeEventListener('wheel', this.onWheel);
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerUp);
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
    }
  }

  private applyCameraTransform(dt: number): void {
    if (dt > 0 && this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      if (this.shakeTimer <= 0) {
        this.shakeIntensity = 0;
      }
    }

    const cosPitch = Math.cos(this.pitch);
    const dirX = Math.sin(this.yaw) * cosPitch;
    const dirY = Math.sin(this.pitch);
    const dirZ = Math.cos(this.yaw) * cosPitch;

    // 7-whisker lens-envelope raycast to prevent corner wall & overhead slab clipping
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const whiskerOffsets: Array<[number, number, number]> = [
      [0, 0, 0],
      [rightX * 0.24, 0.04, rightZ * 0.24],
      [-rightX * 0.24, 0.04, -rightZ * 0.24],
      [0, 0.20, 0],
      [0, -0.10, 0],
      [rightX * 0.17, 0.15, rightZ * 0.17],
      [-rightX * 0.17, 0.15, -rightZ * 0.17],
    ];

    let minHitDist = Infinity;
    let anyHit = false;
    const rayDir = { x: dirX, y: dirY, z: dirZ };
    for (let i = 0; i < whiskerOffsets.length; i++) {
      const [ox, oy, oz] = whiskerOffsets[i];
      const rayOrigin = {
        x: this.pivotPos.x + ox,
        y: this.pivotPos.y + oy,
        z: this.pivotPos.z + oz,
      };
      const hit = this.physics.raycast(
        rayOrigin,
        rayDir,
        this.desiredDistance,
        CAMERA_COLLISION_MASK
      );
      if (hit.hit && hit.distance < minHitDist) {
        minHitDist = hit.distance;
        anyHit = true;
      }

      if (dirY > 0.04) {
        const groundHit = this.physics.raycast(
          rayOrigin,
          rayDir,
          this.desiredDistance,
          CollisionLayer.GROUND
        );
        if (
          groundHit.hit &&
          groundHit.distance > 0.05 &&
          this.pivotPos.y + oy + dirY * groundHit.distance > this.pivotPos.y + 0.18 &&
          groundHit.distance < minHitDist
        ) {
          minHitDist = groundHit.distance;
          anyHit = true;
        }
      }
    }

    if (anyHit) {
      const safeDist = Math.max(0.55, minHitDist - 0.30);
      this.clipped = true;
      if (safeDist < this.actualDistance || dt <= 0) {
        this.actualDistance = safeDist;
      } else {
        this.actualDistance = expApproach(this.actualDistance, safeDist, PULL_OUT_SPEED, dt);
      }
    } else {
      this.clipped = false;
      this.actualDistance =
        dt > 0
          ? expApproach(this.actualDistance, this.desiredDistance, PULL_OUT_SPEED, dt)
          : this.desiredDistance;
    }

    let camX = this.pivotPos.x + dirX * this.actualDistance;
    let camY = this.pivotPos.y + dirY * this.actualDistance;
    let camZ = this.pivotPos.z + dirZ * this.actualDistance;

    if (this.shakeTimer > 0 && this.shakeIntensity > 0) {
      const phase = this.shakeTimer * 95.0;
      const decay = Math.min(1, this.shakeTimer / 0.14);
      const amp = this.shakeIntensity * decay;
      camX += Math.sin(phase) * amp * rightX;
      camZ += Math.sin(phase) * amp * rightZ;
      camY += Math.cos(phase * 1.3) * amp * 0.7;
    }

    const groundAtCam = this.physics.sampleGroundY(camX, camZ, this.pivotPos.y, 0.42);
    if (camY < groundAtCam + 0.32) {
      camY = groundAtCam + 0.32;
    }

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.pivotPos);
    this.camera.updateMatrixWorld();
  }
}
