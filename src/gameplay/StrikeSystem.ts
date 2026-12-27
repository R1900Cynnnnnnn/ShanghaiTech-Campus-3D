import * as THREE from 'three';
import { CampusRegistry } from '../core/CampusRegistry';
import { EventBus } from '../core/EventBus';
import type { GlobalArtUniforms } from '../engine';
import type {
  StrikeResultSnapshot,
  StrikeablePropSpec,
} from '../types/campus';
import { CampusAudioSystem } from './CampusAudioSystem';
import { PlayerController } from './PlayerController';

const STRIKE_COOLDOWN = 0.34;
const STRIKE_ACTIVE_DURATION = 0.24;
const STRIKE_RANGE = 2.35;
const STRIKE_CONE_COS = Math.cos((65 * Math.PI) / 180);
const SOCIAL_REACTION_RADIUS = 2.4;
const QUICK_TAP_MAX_MS = 210;
const QUICK_TAP_MAX_PX = 6;
const SPARK_POOL_SIZE = 12;

export interface StrikePropHandler {
  triggerPropHit(id: string): boolean;
}

export interface StrikeNpcQuery {
  getNpcPositions(): Array<{ id: string; x: number; y: number; z: number }>;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  spin: number;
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

/**
 * Builds a razor-tapered Genshin-style crescent slash ribbon in XZ plane
 * centered at angle 0 (+X, rotated by caller toward player forward -Z).
 */
function createTaperedCrescentGeometry(
  innerRadius: number,
  outerRadius: number,
  arcAngle: number,
  segments = 28
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfArc = arcAngle * 0.5;
  const midRadius = (innerRadius + outerRadius) * 0.5;
  const halfSpan = (outerRadius - innerRadius) * 0.5;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = -halfArc + t * arcAngle;
    const taper = Math.pow(Math.sin(t * Math.PI), 0.72);
    const rIn = midRadius - halfSpan * taper * 0.88 + (1 - taper) * 0.14;
    const rOut = midRadius + halfSpan * (0.25 + 0.75 * taper);

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    // Subtle vertical wave on outer blade edge
    const lift = Math.sin(t * Math.PI) * 0.035;

    positions.push(cosA * rIn, 0, -sinA * rIn);
    uvs.push(t, 0);

    positions.push(cosA * rOut, lift, -sinA * rOut);
    uvs.push(t, 1);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2 + 1;
    const d = (i + 1) * 2;
    indices.push(a, b, c, a, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createBloomVfxMaterial(
  emissiveHex: string,
  emissiveIntensity: number,
  opacity: number,
  uniforms?: GlobalArtUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#000000',
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.0,
    emissive: new THREE.Color(emissiveHex),
    emissiveIntensity,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  uniforms?.registerCsmMaterial?.(mat);
  return mat;
}

export class StrikeSystem {
  private readonly scene: THREE.Scene;
  private readonly player: PlayerController;
  private readonly registry: CampusRegistry;
  private readonly eventBus: EventBus;
  private readonly propHandler: StrikePropHandler;
  private readonly npcQuery: StrikeNpcQuery;
  private readonly audio: CampusAudioSystem;
  private onImpactShake: ((intensity?: number) => void) | null = null;

  private cooldownTimer = 0;
  private arcTimer = 0;
  private inputSuppressed = false;

  private readonly slashGroup = new THREE.Group();
  private readonly outerArcMat: THREE.MeshStandardMaterial;
  private readonly innerArcMat: THREE.MeshStandardMaterial;
  private readonly crimsonArcMat: THREE.MeshStandardMaterial;
  private readonly outerArcGeo: THREE.BufferGeometry;
  private readonly innerArcGeo: THREE.BufferGeometry;
  private readonly crimsonArcGeo: THREE.BufferGeometry;

  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly sparks: SparkParticle[] = [];

  private lastResult: StrikeResultSnapshot = {
    timestamp: 0,
    hitPropId: null,
    nearbyNpcIds: [],
    npcDamageApplied: 0,
  };

  private pointerDownTime = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private trackingTap = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;

  constructor(
    scene: THREE.Scene,
    player: PlayerController,
    registry: CampusRegistry,
    eventBus: EventBus,
    propHandler: StrikePropHandler,
    npcQuery: StrikeNpcQuery,
    audio: CampusAudioSystem
  ) {
    this.scene = scene;
    this.player = player;
    this.registry = registry;
    this.eventBus = eventBus;
    this.propHandler = propHandler;
    this.npcQuery = npcQuery;
    this.audio = audio;

    const uniforms = (
      player as { getArtUniforms?: () => GlobalArtUniforms }
    ).getArtUniforms?.();

    // Stylized golden-crimson Genshin-grade crescent energy arc slash (emissiveIntensity > 1.5 for UnrealBloomPass)
    this.outerArcGeo = createTaperedCrescentGeometry(0.62, 1.50, Math.PI * 0.90, 28);
    this.outerArcMat = createBloomVfxMaterial('#FFD782', 1.85, 0.88, uniforms);

    this.innerArcGeo = createTaperedCrescentGeometry(0.98, 1.40, Math.PI * 0.74, 24);
    this.innerArcMat = createBloomVfxMaterial('#FFF8E4', 2.25, 0.96, uniforms);

    this.crimsonArcGeo = createTaperedCrescentGeometry(1.16, 1.60, Math.PI * 0.82, 26);
    this.crimsonArcMat = createBloomVfxMaterial('#E83A3E', 1.75, 0.82, uniforms);

    const outerMesh = new THREE.Mesh(this.outerArcGeo, this.outerArcMat);
    const innerMesh = new THREE.Mesh(this.innerArcGeo, this.innerArcMat);
    const crimsonMesh = new THREE.Mesh(this.crimsonArcGeo, this.crimsonArcMat);
    outerMesh.userData.skipGtao = true;
    innerMesh.userData.skipGtao = true;
    crimsonMesh.userData.skipGtao = true;
    innerMesh.position.y = 0.025;
    crimsonMesh.position.y = -0.02;
    crimsonMesh.rotation.z = 0.08;
    this.slashGroup.add(outerMesh, innerMesh, crimsonMesh);
    this.slashGroup.userData.skipGtao = true;
    this.slashGroup.visible = false;
    this.scene.add(this.slashGroup);

    // Pre-allocated hit spark / petal burst VFX pool (zero runtime heap allocations)
    this.sparkGeo = new THREE.PlaneGeometry(0.11, 0.075);
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const mat = createBloomVfxMaterial('#FFD782', 1.9, 0, uniforms);
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.userData.skipGtao = true;
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparks.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.42,
        spin: 0,
      });
    }

    this.onKeyDown = (e: KeyboardEvent) => {
      if (this.inputSuppressed || isTypingTarget(e.target)) return;
      if (e.code === 'KeyF' && !e.repeat) {
        this.triggerStrike();
      }
    };

    this.onPointerDown = (e: PointerEvent) => {
      if (this.inputSuppressed || e.button !== 0 || isInteractiveUIElement(e.target)) {
        this.trackingTap = false;
        return;
      }
      // Instant Genshin-style LMB strike when pointer-locked!
      if (typeof document !== 'undefined' && document.pointerLockElement !== null) {
        this.trackingTap = false;
        this.triggerStrike();
        return;
      }
      this.trackingTap = true;
      this.pointerDownTime = performance.now();
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
    };

    this.onPointerUp = (e: PointerEvent) => {
      if (this.inputSuppressed || e.button !== 0 || !this.trackingTap) return;
      this.trackingTap = false;
      // If this click just engaged pointer lock, don't fire an accidental strike on the focus click
      if (
        (e as PointerEvent & { __campusPointerLockEngage?: boolean }).__campusPointerLockEngage ||
        (typeof document !== 'undefined' && document.pointerLockElement !== null)
      ) {
        return;
      }
      const elapsed = performance.now() - this.pointerDownTime;
      const moveDist = Math.hypot(
        e.clientX - this.pointerDownX,
        e.clientY - this.pointerDownY
      );
      if (elapsed < QUICK_TAP_MAX_MS && moveDist < QUICK_TAP_MAX_PX) {
        this.triggerStrike();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('pointerdown', this.onPointerDown);
      window.addEventListener('pointerup', this.onPointerUp);
    }
  }

  setImpactShakeHandler(handler: ((intensity?: number) => void) | null): void {
    this.onImpactShake = handler;
  }

  setInputSuppressed(suppressed: boolean): void {
    this.inputSuppressed = suppressed;
    if (suppressed) {
      this.trackingTap = false;
    }
  }

  update(dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

    if (this.cooldownTimer > 0) {
      this.cooldownTimer = Math.max(0, this.cooldownTimer - safeDt);
    }

    if (this.arcTimer > 0) {
      this.arcTimer = Math.max(0, this.arcTimer - safeDt);
      const progress = 1 - this.arcTimer / STRIKE_ACTIVE_DURATION;
      const pPos = this.player.getPosition();
      const pYaw = this.player.getYaw();

      // Orient arc centered toward player forward (-Z local rotated by pYaw)
      // Tapered crescent angle 0 is +X; forward -Z is at +PI/2 in XZ
      this.slashGroup.position.set(pPos.x, pPos.y + 1.02, pPos.z);
      this.slashGroup.rotation.y = pYaw + Math.PI / 2 + (progress - 0.5) * 0.85;
      this.slashGroup.rotation.z = -0.14;
      const scale = 0.85 + progress * 0.40;
      this.slashGroup.scale.set(scale, 1, scale);

      const fade = Math.max(0, 1 - progress);
      this.outerArcMat.opacity = 0.88 * fade;
      this.innerArcMat.opacity = 0.96 * fade;
      this.crimsonArcMat.opacity = 0.82 * fade;

      if (this.arcTimer <= 0) {
        this.slashGroup.visible = false;
      }
    }

    // Update pooled spark / petal burst particles
    if (safeDt > 0) {
      for (let i = 0; i < this.sparks.length; i++) {
        const sp = this.sparks[i];
        if (sp.life <= 0) continue;
        sp.life -= safeDt;
        if (sp.life <= 0) {
          sp.mesh.visible = false;
          continue;
        }
        sp.vy -= 5.5 * safeDt;
        sp.mesh.position.x += sp.vx * safeDt;
        sp.mesh.position.y += sp.vy * safeDt;
        sp.mesh.position.z += sp.vz * safeDt;
        sp.mesh.rotation.x += sp.spin * safeDt;
        sp.mesh.rotation.y += sp.spin * 0.7 * safeDt;
        const norm = sp.life / sp.maxLife;
        sp.mat.opacity = Math.min(1, norm * 1.4);
        sp.mesh.scale.setScalar(0.55 + norm * 0.65);
      }
    }
  }

  triggerStrike(): void {
    if (this.cooldownTimer > 0) return;

    this.cooldownTimer = STRIKE_COOLDOWN;

    const p = this.player.getPosition();
    // Aim toward camera yaw if stationary (Genshin freelook attack aim), otherwise player facing yaw
    const aimYaw = this.player.isMovingInputHeld?.()
      ? this.player.getYaw()
      : (this.player.getCameraYaw?.() ?? this.player.getYaw());
    let fwdX = -Math.sin(aimYaw);
    let fwdZ = -Math.cos(aimYaw);

    // 1. Query STRICTLY CollisionLayer.STRIKEABLE_PROP candidates (never NPCs/Player)
    const candidates: Array<{ prop: StrikeablePropSpec; dist: number; score: number }> = [];
    const props = this.registry.getStrikeableProps();
    for (let i = 0; i < props.length; i++) {
      const prop = props[i];
      const dx = prop.position.x - p.x;
      const dy = prop.position.y - p.y;
      const dz = prop.position.z - p.z;
      const distXZ = Math.hypot(dx, dz);

      if (distXZ > STRIKE_RANGE + prop.radius) continue;
      if (Math.abs(dy) > Math.max(2.0, prop.height)) continue;

      let dot = 1.0;
      if (distXZ > 0.65) {
        dot = (dx / distXZ) * fwdX + (dz / distXZ) * fwdZ;
        // Soft auto-target magnet within 1.55m even if slightly off-axis
        if (distXZ > 1.55 && dot < STRIKE_CONE_COS) continue;
        if (distXZ <= 1.55 && dot < -0.25) continue;
      }

      candidates.push({ prop, dist: distXZ, score: distXZ - dot * 0.65 });
    }

    candidates.sort((a, b) => a.score - b.score);

    let hitProp: StrikeablePropSpec | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i].prop;
      if (this.propHandler.triggerPropHit(candidate.id)) {
        hitProp = candidate;
        this.player.faceToward?.(candidate.position.x, candidate.position.z);
        this.audio.playStrikeProp(candidate.archetype);
        this.onImpactShake?.(0.065);
        break;
      }
    }

    if (!hitProp && !this.player.isMovingInputHeld?.() && this.player.getCameraYaw) {
      const camY = this.player.getCameraYaw();
      this.player.faceToward?.(p.x - Math.sin(camY), p.z - Math.cos(camY));
    }
    const finalYaw = this.player.getYaw();
    fwdX = -Math.sin(finalYaw);
    fwdZ = -Math.cos(finalYaw);

    // 2. Separate non-damaging SocialReactionQuery (<= 2.2m) for friendly NPC waves
    const nearbyNpcIds: string[] = [];
    const npcs = this.npcQuery.getNpcPositions();
    for (let i = 0; i < npcs.length; i++) {
      const npc = npcs[i];
      const distXZ = Math.hypot(npc.x - p.x, npc.z - p.z);
      if (distXZ <= SOCIAL_REACTION_RADIUS && Math.abs(npc.y - p.y) <= 2.5) {
        nearbyNpcIds.push(npc.id);
        this.eventBus.emit('npc:courtesy_emote', {
          npcId: npc.id,
          position: { x: npc.x, y: npc.y, z: npc.z },
        });
      }
    }

    // Friendly wave instead of aggressive slash when greeting nearby NPCs without hitting a prop
    if (!hitProp && nearbyNpcIds.length > 0) {
      this.slashGroup.visible = false;
      this.arcTimer = 0;
      this.player.playWaveAnim();
      this.spawnBurstVfx(p.x + fwdX * 0.7, p.y + 1.35, p.z + fwdZ * 0.7, '#FFB7CE', 8);
    } else {
      this.arcTimer = STRIKE_ACTIVE_DURATION;
      this.slashGroup.visible = true;
      this.player.playStrikeAnim();
      if (hitProp) {
        const sparkColor =
          hitProp.archetype === 'branch_pile' ? '#FFB7CE' : '#FFD782';
        this.spawnBurstVfx(
          hitProp.position.x,
          hitProp.position.y + Math.min(0.85, hitProp.height * 0.55),
          hitProp.position.z,
          sparkColor,
          SPARK_POOL_SIZE
        );
      } else {
        this.spawnBurstVfx(p.x + fwdX * 1.05, p.y + 1.05, p.z + fwdZ * 1.05, '#FFD782', 6);
      }
    }

    const hitPropId = hitProp ? hitProp.id : null;
    this.lastResult = {
      timestamp: Date.now(),
      hitPropId,
      nearbyNpcIds,
      npcDamageApplied: 0,
    };

    this.eventBus.emit('strike:executed', {
      hitPropId,
      nearbyNpcIds,
      position: p,
    });
  }

  getLastResult(): StrikeResultSnapshot {
    return {
      timestamp: this.lastResult.timestamp,
      hitPropId: this.lastResult.hitPropId,
      nearbyNpcIds: [...this.lastResult.nearbyNpcIds],
      npcDamageApplied: 0,
    };
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('pointerdown', this.onPointerDown);
      window.removeEventListener('pointerup', this.onPointerUp);
    }
    this.scene.remove(this.slashGroup);
    this.outerArcGeo.dispose();
    this.innerArcGeo.dispose();
    this.crimsonArcGeo.dispose();
    this.outerArcMat.dispose();
    this.innerArcMat.dispose();
    this.crimsonArcMat.dispose();
    this.sparkGeo.dispose();
    for (let i = 0; i < this.sparks.length; i++) {
      this.scene.remove(this.sparks[i].mesh);
      this.sparks[i].mat.dispose();
    }
    this.sparks.length = 0;
  }

  private spawnBurstVfx(
    cx: number,
    cy: number,
    cz: number,
    hexColor: string,
    count: number
  ): void {
    const limit = Math.min(count, this.sparks.length);
    for (let i = 0; i < limit; i++) {
      const sp = this.sparks[i];
      const angle = (i / limit) * Math.PI * 2 + 0.35;
      const speed = 1.6 + (i % 3) * 0.75;
      sp.mat.emissive.set(hexColor);
      sp.mat.opacity = 0.95;
      sp.mesh.position.set(cx, cy, cz);
      sp.mesh.rotation.set(i * 0.7, angle, 0);
      sp.mesh.scale.setScalar(1.0);
      sp.mesh.visible = true;
      sp.vx = Math.cos(angle) * speed;
      sp.vy = 1.6 + (i % 4) * 0.55;
      sp.vz = Math.sin(angle) * speed;
      sp.maxLife = 0.34 + (i % 3) * 0.06;
      sp.life = sp.maxLife;
      sp.spin = 6.0 + (i % 4) * 2.5;
    }
  }
}
