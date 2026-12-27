import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusRegistry } from '../core/CampusRegistry';
import {
  CAMPUS_PALETTE,
  createCelMaterial,
  getFoliageCardTexture,
  type GlobalArtUniforms,
} from '../engine';
import {
  degToRad,
  LIBRARY_CENTER,
  LIBRARY_PORTAL,
  LIBRARY_ROTATION_DEG,
  libraryLocalToWorld,
} from '../data/campusMapData';
import {
  CollisionLayer,
  type OBBCollider,
  type TimeOfDayState,
  type Vec3,
} from '../types/campus';

function createExhibitionCanvasTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([24, 28, 36, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Architectural warm ivory backdrop
    ctx.fillStyle = '#181C24';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle crimson & gold ShanghaiTech architectural framing
    ctx.strokeStyle = '#D4AF6A';
    ctx.lineWidth = 6;
    ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);

    ctx.fillStyle = '#A6192E';
    ctx.fillRect(42, 44, 14, 296);

    // Stylized MRY skyline & river silhouette artwork
    ctx.fillStyle = '#263447';
    ctx.fillRect(72, 190, 900, 140);
    ctx.fillStyle = '#3B7898';
    ctx.fillRect(72, 285, 900, 45);
    ctx.fillStyle = '#B64E3B';
    ctx.fillRect(110, 155, 110, 130);
    ctx.fillRect(240, 170, 135, 115);
    ctx.fillStyle = '#F0ECE3';
    ctx.fillRect(410, 130, 160, 155);
    ctx.fillStyle = '#4A8BAE';
    ctx.fillRect(620, 65, 36, 220);

    // Typography
    ctx.fillStyle = '#F5F2EB';
    ctx.font = 'bold 52px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('临水书卷 · 上海科技大学', 82, 115);
    ctx.fillStyle = '#D4AF6A';
    ctx.font = '600 26px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('立志 · 成才 · 报国 · 裕民   |   ZHANGJIANG CAMPUS', 84, 162);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class LibraryInteriorBuilder {
  private readonly group = new THREE.Group();
  private readonly yawRad = degToRad(LIBRARY_ROTATION_DEG);
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly staticBatches = new Map<THREE.Material, THREE.BufferGeometry[]>();

  private leftDoorMesh: THREE.Mesh | null = null;
  private rightDoorMesh: THREE.Mesh | null = null;
  private doorOpenFactor = 0;
  private lastDoorColliderOpen = false;
  private atriumLight: THREE.PointLight | null = null;
  private mezzanineLight: THREE.PointLight | null = null;
  private ficusCardMat: THREE.MeshStandardMaterial | null = null;

  constructor(
    private readonly registry: CampusRegistry,
    private readonly uniforms: GlobalArtUniforms
  ) {
    this.group.name = 'libraryInteriorGroup';
    this.group.position.set(LIBRARY_CENTER.x, 0, LIBRARY_CENTER.z);
    this.group.rotation.y = this.yawRad;
    this.group.visible = false;
  }

  build(): THREE.Group {
    const floorMat = createCelMaterial({
      color: '#CBBFA9',
      shadowTint: '#7A81A2',
      specMask: 0.24,
      gridScale: 0.5,
      gridColor: '#B5A992',
      pbrKind: 'plazaGranite',
      normalScale: 0.35,
      uniforms: this.uniforms,
    });
    const wallMat = createCelMaterial({
      color: '#CFC6B4',
      shadowTint: '#7C82A0',
      specMask: 0.14,
      pbrKind: 'stone',
      normalScale: 0.25,
      uniforms: this.uniforms,
    });
    const bambooMat = createCelMaterial({
      color: CAMPUS_PALETTE.bamboo,
      shadowTint: '#7A5B47',
      specMask: 0.2,
      gridScale: 0.6,
      gridColor: '#A87E51',
      uniforms: this.uniforms,
    });
    const shelfMat = createCelMaterial({
      color: '#B07B4B',
      shadowTint: '#664836',
      specMask: 0.12,
      uniforms: this.uniforms,
    });
    const sofaMat = createCelMaterial({
      color: '#9E3737',
      shadowTint: '#4D1E2E',
      specMask: 0.08,
      uniforms: this.uniforms,
    });
    const ochreSofaMat = createCelMaterial({
      color: '#C78A42',
      shadowTint: '#6E492B',
      specMask: 0.08,
      uniforms: this.uniforms,
    });
    const steelMat = createCelMaterial({
      color: '#343B46',
      shadowTint: '#1B202E',
      specMask: 0.82,
      pbrKind: 'bronze',
      uniforms: this.uniforms,
    });
    const brassMat = createCelMaterial({
      color: '#D4AF6A',
      shadowTint: '#7D6031',
      specMask: 0.85,
      pbrKind: 'bronze',
      uniforms: this.uniforms,
    });
    const camphorLeafTex = getFoliageCardTexture('camphorLeaf');
    const ficusCardMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#E8F5DF'),
      map: camphorLeafTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.62,
      metalness: 0.0,
      envMapIntensity: 0.65,
    });
    this.uniforms.registerCsmMaterial?.(ficusCardMat);
    this.ficusCardMat = ficusCardMat;

    const lampGlowMat = createCelMaterial({
      color: '#FFF0BD',
      shadowTint: '#C99D6C',
      specMask: 0.3,
      emissiveColor: '#FFCA66',
      emissiveIntensity: 1.55,
      nightEmissive: false,
      uniforms: this.uniforms,
    });
    const skylightRimMat = createCelMaterial({
      color: '#E8DFCA',
      shadowTint: '#A69D88',
      specMask: 0.2,
      emissiveColor: '#FFE0A3',
      emissiveIntensity: 0.85,
      nightEmissive: false,
      uniforms: this.uniforms,
    });
    const sandWaterMat = createCelMaterial({
      color: '#4FBBC0',
      shadowTint: '#205B78',
      specMask: 0.9,
      isGlass: true,
      emissiveColor: '#3BA3AD',
      emissiveIntensity: 1.25,
      nightEmissive: false,
      uniforms: this.uniforms,
    });

    // Multi-color book spine materials (5 rich palettes batched cleanly)
    const bookColors = ['#A62C2B', '#2A4B7C', '#4B7F52', '#D49B38', '#E8DFCF'];
    const bookMats = bookColors.map((c) =>
      createCelMaterial({
        color: c,
        shadowTint: '#2B2B3D',
        specMask: 0.14,
        uniforms: this.uniforms,
      })
    );

    const glassMat = new THREE.MeshStandardMaterial({
      color: '#88C8E8',
      transparent: true,
      opacity: 0.32,
      roughness: 0.15,
      metalness: 0.1,
      depthWrite: false,
    });
    this.uniforms.registerCsmMaterial?.(glassMat);

    const doorGlassMat = new THREE.MeshStandardMaterial({
      color: '#A8DCF5',
      transparent: true,
      opacity: 0.44,
      roughness: 0.1,
      metalness: 0.2,
      depthWrite: false,
    });
    this.uniforms.registerCsmMaterial?.(doorGlassMat);

    const exhibTex = createExhibitionCanvasTexture();
    this.textures.push(exhibTex);
    const exhibPanelMat = new THREE.MeshStandardMaterial({
      map: exhibTex,
      emissiveMap: exhibTex,
      emissive: new THREE.Color('#FFF5DF'),
      emissiveIntensity: 0.45,
      roughness: 0.35,
    });
    this.uniforms.registerCsmMaterial?.(exhibPanelMat);

    this.materials.push(
      floorMat,
      wallMat,
      bambooMat,
      shelfMat,
      sofaMat,
      ochreSofaMat,
      steelMat,
      brassMat,
      ficusCardMat,
      lampGlowMat,
      skylightRimMat,
      sandWaterMat,
      ...bookMats,
      glassMat,
      doorGlassMat,
      exhibPanelMat
    );

    // ------------------------------------------------------------------------
    // 1. 1F Floor & Timber Acoustic Slatted Ceiling
    // ------------------------------------------------------------------------
    this.addLocalBox(56, 0.2, 40, 0, -0.1, -22, floorMat);
    this.addLocalBox(18.5, 0.2, 18, -37.25, -0.1, -30, floorMat);
    this.registerLocalOBB('lib_1f_floor', 0, -0.15, -22, 28, 0.15, 20, CollisionLayer.GROUND);
    this.registerLocalOBB('lib_1f_vestibule_floor', -37.25, -0.15, -30, 9.25, 0.15, 9, CollisionLayer.GROUND);

    // Warm timber acoustic ceiling slats (y = 8.45m) framing central skylight well
    for (let x = -26; x <= 26; x += 2.2) {
      if (x >= -10 && x <= 12) {
        // North & South of skylight well
        this.addLocalBox(0.28, 0.32, 9.6, x, 8.42, -37.0, bambooMat);
        this.addLocalBox(0.28, 0.32, 9.6, x, 8.42, -7.0, bambooMat);
      } else {
        this.addLocalBox(0.28, 0.32, 39.6, x, 8.42, -22.0, bambooMat);
      }
    }
    // Soft skylight coffer rim at y = 8.6m (non-blooming so ceiling stays crisp)
    this.addLocalBox(22.4, 0.16, 0.45, 1.0, 8.52, -32.0, skylightRimMat);
    this.addLocalBox(22.4, 0.16, 0.45, 1.0, 8.52, -12.0, skylightRimMat);

    // ------------------------------------------------------------------------
    // 2. Interior Wall Colliders & Vestibule Sliding Doors (y = 0..8.6m)
    // ------------------------------------------------------------------------
    const wallH = 8.6;
    this.addLocalBox(56.4, wallH, 0.4, 0, wallH * 0.5, -42.2, wallMat);
    this.registerLocalOBB('lib_wall_n', 0, wallH * 0.5, -42.2, 28.2, wallH * 0.5, 0.2, CollisionLayer.INTERIOR_WALL);

    this.addLocalBox(56.4, wallH, 0.4, 0, wallH * 0.5, -1.8, wallMat);
    this.registerLocalOBB('lib_wall_s', 0, wallH * 0.5, -1.8, 28.2, wallH * 0.5, 0.2, CollisionLayer.INTERIOR_WALL);

    // East lakeside interior curtain mullions & glass
    this.addLocalBox(0.25, wallH, 40, 28.2, wallH * 0.5, -22, glassMat);
    this.registerLocalOBB('lib_wall_e', 28.2, wallH * 0.5, -22, 0.2, wallH * 0.5, 20, CollisionLayer.INTERIOR_WALL);

    // West wall segments (leaving Z in [-39, -21] open on 1F to NW vestibule, sealed on 2F above y = 4.4m)
    this.addLocalBox(0.4, wallH, 19.0, -28.2, wallH * 0.5, -11.5, wallMat);
    this.registerLocalOBB('lib_wall_w_s', -28.2, wallH * 0.5, -11.5, 0.2, wallH * 0.5, 9.5, CollisionLayer.INTERIOR_WALL);
    this.addLocalBox(0.4, wallH, 3.0, -28.2, wallH * 0.5, -40.5, wallMat);
    this.registerLocalOBB('lib_wall_w_n', -28.2, wallH * 0.5, -40.5, 0.2, wallH * 0.5, 1.5, CollisionLayer.INTERIOR_WALL);
    this.addLocalBox(0.4, 4.2, 18.0, -28.2, 6.5, -30.0, wallMat);
    this.registerLocalOBB('lib_wall_w_2f_upper', -28.2, 6.5, -30.0, 0.2, 2.1, 9.0, CollisionLayer.INTERIOR_WALL);

    // NW Vestibule walls (X in [-46.5, -28], Z in [-39, -21], height 4.6m)
    const vestH = 4.6;
    this.addLocalBox(18.5, vestH, 0.4, -37.25, vestH * 0.5, -39.2, wallMat);
    this.registerLocalOBB('lib_vest_n', -37.25, vestH * 0.5, -39.2, 9.25, vestH * 0.5, 0.2, CollisionLayer.INTERIOR_WALL);
    this.addLocalBox(18.5, vestH, 0.4, -37.25, vestH * 0.5, -20.8, wallMat);
    this.registerLocalOBB('lib_vest_s', -37.25, vestH * 0.5, -20.8, 9.25, vestH * 0.5, 0.2, CollisionLayer.INTERIOR_WALL);
    this.addLocalBox(18.8, 0.3, 18.8, -37.25, vestH + 0.15, -30, bambooMat);
    this.registerLocalOBB('lib_vest_ceiling', -37.25, vestH + 0.15, -30.0, 9.25, 0.15, 9.0, CollisionLayer.BUILDING);

    // Vestibule West entrance facade at X = -46.5 (door opening at Z in [-36.4, -31.6])
    this.addLocalBox(0.35, vestH, 2.8, -46.5, vestH * 0.5, -37.8, glassMat);
    this.registerLocalOBB('lib_vest_w_n', -46.5, vestH * 0.5, -37.8, 0.2, vestH * 0.5, 1.4, CollisionLayer.INTERIOR_WALL);
    this.addLocalBox(0.35, vestH, 10.8, -46.5, vestH * 0.5, -26.2, glassMat);
    this.registerLocalOBB('lib_vest_w_s', -46.5, vestH * 0.5, -26.2, 0.2, vestH * 0.5, 5.4, CollisionLayer.INTERIOR_WALL);
    this.addLocalBox(0.4, 1.1, 4.8, -46.5, 4.05, -34.0, steelMat);

    // Sliding automatic glass doors at local (-46.5, 0, -34.0)
    const leftGeo = new THREE.BoxGeometry(0.14, 3.4, 2.4);
    this.leftDoorMesh = new THREE.Mesh(leftGeo, doorGlassMat);
    this.leftDoorMesh.position.set(-46.5, 1.7, -35.2);
    this.leftDoorMesh.userData.skipGtao = true;
    this.group.add(this.leftDoorMesh);

    const rightGeo = new THREE.BoxGeometry(0.14, 3.4, 2.4);
    this.rightDoorMesh = new THREE.Mesh(rightGeo, doorGlassMat);
    this.rightDoorMesh.position.set(-46.5, 1.7, -32.8);
    this.rightDoorMesh.userData.skipGtao = true;
    this.group.add(this.rightDoorMesh);

    this.registerLocalOBB('lib_glass_door', -46.5, 1.7, -34.0, 0.25, 1.7, 2.4, CollisionLayer.INTERIOR_WALL, {
      enabled: true,
    });

    // ------------------------------------------------------------------------
    // 3. 1F Vestibule Turnstiles, Circulation Desk, Kiosks, Atrium, Grand Staircase
    // ------------------------------------------------------------------------
    // 6 Sleek Card Turnstiles leaving wide walk lane (>= 5.0m clear around Z = -34.0)
    const turnstileZs = [-37.6, -36.4, -31.0, -29.2, -23.6, -22.2];
    for (let ti = 0; ti < turnstileZs.length; ti++) {
      const tz = turnstileZs[ti];
      this.addLocalBox(1.45, 1.0, 0.22, -38.0, 0.5, tz, steelMat);
      this.addLocalBox(1.48, 0.08, 0.25, -38.0, 1.03, tz, brassMat);
      this.addLocalBox(0.22, 0.03, 0.16, -38.45, 1.08, tz, lampGlowMat);
      this.registerLocalOBB(`lib_turnstile_${ti}`, -38.0, 0.55, tz, 0.74, 0.55, 0.16, CollisionLayer.STRIKEABLE_PROP);
    }

    // Curved-edge Timber & Stone Circulation Desk at local (-13.6, 0, -22)
    // Clear of LIB_LOBBY_DESK (-17, 0, -22) & LIB_1F_ATRIUM (0, 0, -22)
    this.addLocalBox(2.2, 1.02, 8.2, -13.6, 0.51, -22.0, bambooMat);
    this.addLocalBox(2.45, 0.12, 8.5, -13.6, 1.08, -22.0, wallMat);
    // 3 Desk computer monitors & 2 brass task lamps
    for (const mz of [-24.5, -22.0, -19.5]) {
      this.addLocalBox(0.08, 0.42, 0.68, -13.5, 1.4, mz, steelMat);
      this.addLocalBox(0.06, 0.34, 0.6, -13.55, 1.42, mz, lampGlowMat);
    }
    this.addLocalBox(0.18, 0.42, 0.18, -13.6, 1.35, -25.6, brassMat);
    this.addLocalBox(0.35, 0.18, 0.35, -13.6, 1.58, -25.6, lampGlowMat);
    this.addLocalBox(0.18, 0.42, 0.18, -13.6, 1.35, -18.4, brassMat);
    this.addLocalBox(0.35, 0.18, 0.35, -13.6, 1.58, -18.4, lampGlowMat);
    this.registerLocalOBB('lib_circ_desk', -13.6, 0.55, -22.0, 1.25, 0.55, 4.2, CollisionLayer.INTERIOR_WALL);

    // 2 Self-Service Book Kiosks (自助借还书终端) beside 1F circulation desk
    const kioskZs = [-27.5, -16.5];
    for (let ki = 0; ki < kioskZs.length; ki++) {
      const kz = kioskZs[ki];
      this.addLocalBox(0.76, 0.08, 0.76, -13.6, 0.04, kz, steelMat);
      this.addLocalBox(0.56, 1.36, 0.62, -13.55, 0.76, kz, steelMat);
      this.addLocalBox(0.64, 0.08, 0.68, -13.58, 1.46, kz, steelMat);
      this.addLocalBox(0.62, 0.04, 0.64, -13.62, 0.94, kz, brassMat);
      // RFID book induction cradle & resting book
      this.addLocalBox(0.36, 0.04, 0.46, -13.78, 0.97, kz, wallMat);
      this.addLocalBox(0.24, 0.05, 0.32, -13.80, 1.01, kz, bookMats[ki % bookMats.length]);
      // Glowing touchscreen panel facing west lobby
      this.addLocalBox(0.06, 0.42, 0.48, -13.84, 1.24, kz, steelMat);
      this.addLocalBox(0.04, 0.36, 0.42, -13.86, 1.24, kz, lampGlowMat);
      this.registerLocalOBB(`lib_self_kiosk_${ki}`, -13.6, 0.75, kz, 0.45, 0.75, 0.45, CollisionLayer.STRIKEABLE_PROP);
    }

    // 8 Tall Atrium Structural Columns (clear of walk lanes)
    const colPositions: Array<[number, number]> = [
      [-10.5, -31.8], [10.5, -31.8], [-10.5, -11.5], [10.5, -11.5],
      [-21.0, -31.8], [-21.0, -11.5], [21.0, -31.8], [21.0, -11.5],
    ];
    for (let ci = 0; ci < colPositions.length; ci++) {
      const [cx, cz] = colPositions[ci];
      this.addLocalBox(0.75, 8.6, 0.75, cx, 4.3, cz, wallMat);
      this.addLocalBox(0.85, 0.4, 0.85, cx, 0.2, cz, steelMat);
      this.registerLocalOBB(`lib_atrium_col_${ci}`, cx, 4.3, cz, 0.42, 4.3, 0.42, CollisionLayer.STRIKEABLE_PROP);
    }

    // 1F Lounge Sofas & Coffee Tables (centered around X = -4.5, Z = -25.5 & -18.5, clear of ATRIUM (0,-22))
    const sofaZs = [-25.5, -18.5];
    for (let si = 0; si < sofaZs.length; si++) {
      const sz = sofaZs[si];
      const backSign = sz < -22 ? -1 : 1;
      const backZ = sz + backSign * 0.5;
      const tableZ = sz - backSign * 1.65;
      this.addLocalBox(3.4, 0.42, 1.25, -4.5, 0.21, sz, sofaMat);
      this.addLocalBox(3.4, 0.46, 0.24, -4.5, 0.62, backZ, sofaMat);
      this.addLocalBox(0.22, 0.64, 1.25, -6.09, 0.32, sz, sofaMat);
      this.addLocalBox(0.22, 0.64, 1.25, -2.91, 0.32, sz, sofaMat);
      // Coffee table + brass tray + stacked art books
      this.addLocalBox(1.6, 0.38, 0.85, -4.5, 0.19, tableZ, bambooMat);
      this.addLocalBox(0.46, 0.03, 0.32, -4.85, 0.40, tableZ, brassMat);
      this.addLocalBox(0.38, 0.08, 0.28, -4.15, 0.42, tableZ, bookMats[(si + 1) % bookMats.length]);
      // U-shaped backrest + armrest colliders so players sit cleanly on cushion without walking through sofa
      this.registerLocalOBB(`lib_1f_sofa_back_${si}`, -4.5, 0.45, sz + backSign * 0.46, 1.72, 0.45, 0.22, CollisionLayer.STRIKEABLE_PROP);
      this.registerLocalOBB(`lib_1f_sofa_arm_l_${si}`, -6.09, 0.45, sz, 0.16, 0.45, 0.63, CollisionLayer.STRIKEABLE_PROP);
      this.registerLocalOBB(`lib_1f_sofa_arm_r_${si}`, -2.91, 0.45, sz, 0.16, 0.45, 0.63, CollisionLayer.STRIKEABLE_PROP);
      this.registerLocalOBB(`lib_1f_coffee_table_${si}`, -4.5, 0.35, tableZ, 0.82, 0.35, 0.44, CollisionLayer.STRIKEABLE_PROP);
    }

    // Ochre reading lounge armchairs & lakeside window bar
    const armchairZs = [-28.0, -24.0];
    for (let ai = 0; ai < armchairZs.length; ai++) {
      const lz = armchairZs[ai];
      this.addLocalBox(1.1, 0.44, 1.1, 24.5, 0.22, lz, ochreSofaMat);
      this.addLocalBox(0.24, 0.45, 1.1, 24.95, 0.62, lz, ochreSofaMat);
      this.registerLocalOBB(`lib_1f_armchair_${ai}`, 24.55, 0.45, lz, 0.58, 0.45, 0.58, CollisionLayer.STRIKEABLE_PROP);
    }
    this.addLocalBox(1.2, 0.92, 8.0, 26.2, 0.46, -32.0, bambooMat);
    this.registerLocalOBB('lib_1f_window_bar', 26.2, 0.46, -32.0, 0.62, 0.46, 4.02, CollisionLayer.STRIKEABLE_PROP);

    // Sculptural Grand Staircase: local (+8, 0, -28), X in [+4, +12], Z in [-34, -22], y: 0 -> +4.4
    const stepCount = 22;
    const treadWidth = 7.72; // Tucked cleanly inside left/right stringers at X = 4.05 & 11.95
    const stairLen = 12.0;
    const stairRise = 4.4;
    const stepDepth = stairLen / stepCount;
    for (let s = 0; s < stepCount; s++) {
      const frac = (s + 0.5) / stepCount;
      const stepH = (s + 1) * (stairRise / stepCount);
      const sz = -34.0 + frac * stairLen;
      this.addLocalBox(treadWidth, stepH, stepDepth, 8.0, stepH * 0.5, sz, bambooMat);
    }
    // Continuous sloped architectural stringer walls, glass balustrades & timber handrails
    const slopeAngle = Math.atan2(stairRise, stairLen);
    const stairHyp = Math.hypot(stairLen, stairRise);
    for (const sx of [4.05, 11.95]) {
      const stringer = new THREE.BoxGeometry(0.18, 0.52, stairHyp).toNonIndexed();
      stringer.rotateX(-slopeAngle);
      stringer.translate(sx, stairRise * 0.5 - 0.14, -28.0);
      this.pushStaticGeo(wallMat, stringer);

      const glassPanel = new THREE.BoxGeometry(0.08, 1.04, stairHyp).toNonIndexed();
      glassPanel.rotateX(-slopeAngle);
      glassPanel.translate(sx, stairRise * 0.5 + 0.56, -28.0);
      this.pushStaticGeo(glassMat, glassPanel);

      const rail = new THREE.BoxGeometry(0.14, 0.1, stairHyp).toNonIndexed();
      rail.rotateX(-slopeAngle);
      rail.translate(sx, stairRise * 0.5 + 1.1, -28.0);
      this.pushStaticGeo(bambooMat, rail);
    }
    this.registerLocalOBB('lib_stair_ramp', 8.0, 2.2, -28.0, 4.0, 2.2, 6.0, CollisionLayer.GROUND, {
      isRamp: true,
      rampSlopeAxis: 'z',
      rampSlopeDir: 1,
      rampMinY: 0.0,
      rampMaxY: 4.4,
    });
    // Left & Right Grand Staircase Side Guardrail Colliders (3.7m clear of X=8 stair centerline)
    this.registerLocalOBB('lib_stair_rail_l', 3.98, 2.7, -27.9, 0.24, 2.7, 6.05, CollisionLayer.INTERIOR_WALL);
    this.registerLocalOBB('lib_stair_rail_r', 12.02, 2.7, -27.9, 0.24, 2.7, 6.05, CollisionLayer.INTERIOR_WALL);

    // ------------------------------------------------------------------------
    // 4. 1F "临水书卷" Exhibition Panel, Campus Sand-Table & Indoor Ficus Trees
    // ------------------------------------------------------------------------
    // Exhibition backdrop wall recessed along Z = -39.2 (100% clear of (-34,-34)->(8,-36) & LIB_1F_EXHIB (-16,-34))
    this.addLocalBox(12.4, 3.2, 0.4, -16.0, 1.6, -39.2, bambooMat);
    this.addLocalBox(11.4, 2.6, 0.08, -16.0, 1.75, -38.94, exhibPanelMat);
    this.registerLocalOBB('lib_exhib_wall', -16.0, 1.6, -39.2, 6.2, 1.6, 0.25, CollisionLayer.INTERIOR_WALL);

    // Illuminated Zhangjiang Campus Sand-Table ("校园沙盘") in open 1F SW atrium at local (-19.5, 0, -14.5)
    // Completely clear of LIB_VESTIBULE <-> LIB_1F_HALL_N NavEdge, LIB_LOBBY_DESK, lib_circ_desk & canonical walk lanes!
    this.addLocalBox(3.4, 0.85, 2.2, -19.5, 0.425, -14.5, wallMat);
    this.addLocalBox(3.2, 0.08, 2.0, -19.5, 0.88, -14.5, sandWaterMat);
    // Miniature campus buildings & 87.3m Tower on sand-table
    this.addLocalBox(0.55, 0.22, 0.35, -20.3, 1.02, -14.8, sofaMat);
    this.addLocalBox(0.65, 0.24, 0.4, -19.3, 1.03, -14.2, bambooMat);
    this.addLocalBox(0.28, 0.65, 0.28, -18.6, 1.24, -14.0, brassMat);
    this.addLocalBox(3.45, 0.65, 2.25, -19.5, 1.22, -14.5, glassMat);
    this.registerLocalOBB('lib_sand_table', -19.5, 0.75, -14.5, 1.75, 0.75, 1.15, CollisionLayer.INTERIOR_WALL);

    // Indoor Ficus Planter Trees (curved TubeGeometry trunks + alpha-tested camphorLeaf foliage cards)
    const ficusSpots: Array<[number, number]> = [
      [-4.0, -14.0],
      [14.5, -27.0],
      [-24.5, -17.0],
    ];
    for (let fi = 0; fi < ficusSpots.length; fi++) {
      const [fx, fz] = ficusSpots[fi];
      this.addLocalBox(1.5, 0.62, 1.5, fx, 0.31, fz, wallMat);
      this.addLocalBox(1.32, 0.65, 1.32, fx, 0.32, fz, shelfMat);
      this.registerLocalOBB(`lib_ficus_planter_${fi}`, fx, 0.9, fz, 0.78, 0.9, 0.78, CollisionLayer.STRIKEABLE_PROP);

      // Curved multi-bough TubeGeometry trunk
      const mainCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(fx, 0.55, fz),
        new THREE.Vector3(fx + 0.06, 1.5, fz - 0.04),
        new THREE.Vector3(fx - 0.05, 2.55, fz + 0.06),
        new THREE.Vector3(fx + 0.04, 3.4, fz - 0.02),
      ]);
      this.pushStaticGeo(bambooMat, new THREE.TubeGeometry(mainCurve, 8, 0.11, 7, false));

      const forkCurveA = new THREE.CatmullRomCurve3([
        new THREE.Vector3(fx + 0.02, 2.0, fz),
        new THREE.Vector3(fx + 0.42, 2.75, fz + 0.28),
        new THREE.Vector3(fx + 0.78, 3.35, fz + 0.45),
      ]);
      this.pushStaticGeo(bambooMat, new THREE.TubeGeometry(forkCurveA, 6, 0.065, 6, false));

      const forkCurveB = new THREE.CatmullRomCurve3([
        new THREE.Vector3(fx - 0.02, 2.15, fz + 0.02),
        new THREE.Vector3(fx - 0.45, 2.85, fz - 0.30),
        new THREE.Vector3(fx - 0.75, 3.42, fz - 0.44),
      ]);
      this.pushStaticGeo(bambooMat, new THREE.TubeGeometry(forkCurveB, 6, 0.065, 6, false));

      // Multi-layered curved alpha-tested camphorLeaf foliage cards (skipGtao = true)
      const cardOffsets: Array<[number, number, number, number, number, number]> = [
        [0, 3.55, 0, 1.65, 0.25, 0.0],
        [0.52, 3.25, 0.38, 1.42, -0.35, 1.05],
        [-0.50, 3.32, -0.36, 1.45, 0.32, 2.15],
        [0.36, 3.82, -0.35, 1.32, -0.45, 3.10],
        [-0.38, 3.78, 0.36, 1.35, 0.42, 4.20],
        [0.0, 4.05, 0.0, 1.25, 0.85, 0.78],
        [0.55, 2.95, -0.12, 1.18, 0.22, 1.62],
        [-0.52, 2.98, 0.14, 1.18, -0.25, 2.68],
      ];
      for (const [ox, oy, oz, sz, rx, ry] of cardOffsets) {
        const card = new THREE.PlaneGeometry(sz, sz, 1, 1);
        card.rotateX(rx);
        card.rotateY(ry + fi * 0.7);
        card.translate(fx + ox, oy, fz + oz);
        this.pushStaticGeo(ficusCardMat, card);
      }
    }

    // ------------------------------------------------------------------------
    // 5. 4 Glass Quiet Study Pods ("静音舱") at local (+14..+26.6, 0, -8.5)
    // ------------------------------------------------------------------------
    for (let p = 0; p < 4; p++) {
      const px = 14.0 + p * 4.2;
      this.addLocalBox(3.4, 2.6, 3.4, px, 1.3, -8.5, glassMat);
      this.addLocalBox(3.55, 0.16, 3.55, px, 2.66, -8.5, bambooMat);
      // Corner mullions
      for (const cxOff of [-1.65, 1.65]) {
        for (const czOff of [-1.65, 1.65]) {
          this.addLocalBox(0.1, 2.6, 0.1, px + cxOff, 1.3, -8.5 + czOff, steelMat);
        }
      }
      // Interior study desk, chair & warm pendant lamp
      this.addLocalBox(1.8, 0.74, 0.8, px, 0.37, -7.8, bambooMat);
      this.addLocalBox(0.65, 0.46, 0.65, px, 0.23, -9.0, sofaMat);
      this.addLocalBox(0.65, 0.5, 0.12, px, 0.68, -9.28, sofaMat);
      this.addLocalBox(0.45, 0.12, 0.45, px, 2.48, -8.3, lampGlowMat);
      this.registerLocalOBB(`lib_pod_${p}`, px, 1.3, -8.5, 1.7, 1.3, 1.7, CollisionLayer.INTERIOR_WALL);
    }

    // ------------------------------------------------------------------------
    // 6. 2F Mezzanine Decks (y = +4.4m), Recessed Downlights, Sealed Balustrades & Carrels
    // ------------------------------------------------------------------------
    this.addLocalBox(56, 0.3, 10, 0, 4.25, -37, floorMat);
    this.registerLocalOBB('lib_2f_north', 0, 4.25, -37, 28, 0.15, 5, CollisionLayer.GROUND);

    this.addLocalBox(56, 0.3, 10, 0, 4.25, -7, floorMat);
    this.registerLocalOBB('lib_2f_south', 0, 4.25, -7, 28, 0.15, 5, CollisionLayer.GROUND);

    this.addLocalBox(18, 0.3, 20, -19, 4.25, -22, floorMat);
    this.registerLocalOBB('lib_2f_west', -19, 4.25, -22, 9, 0.15, 10, CollisionLayer.GROUND);

    this.addLocalBox(16, 0.3, 20, 20, 4.25, -22, floorMat);
    this.registerLocalOBB('lib_2f_east', 20, 4.25, -22, 8, 0.15, 10, CollisionLayer.GROUND);

    // Recessed Warm Architectural Ceiling Downlight Rings under 2F mezzanine soffits (y = 4.09m)
    const downlightSpots: Array<[number, number]> = [
      // 1F North soffit bay
      [-23.0, -36.8], [-15.5, -36.8], [-8.0, -36.8], [-0.5, -36.8], [16.5, -36.8], [23.5, -36.8],
      // 1F South soffit bay
      [-23.0, -6.8], [-15.5, -6.8], [-8.0, -6.8], [-0.5, -6.8], [7.5, -6.8], [16.0, -6.8], [23.5, -6.8],
      // 1F West soffit bay
      [-23.5, -28.0], [-16.5, -28.0], [-23.5, -22.0], [-16.5, -22.0], [-23.5, -16.0], [-16.5, -16.0],
      // 1F East soffit bay
      [16.5, -28.0], [23.5, -28.0], [16.5, -22.0], [23.5, -22.0], [16.5, -16.0], [23.5, -16.0],
      // Under 2F Skybridge soffit
      [-6.0, -20.0], [0.5, -20.0], [7.0, -20.0],
    ];
    for (const [dlx, dlz] of downlightSpots) {
      this.addLocalBox(0.56, 0.03, 0.56, dlx, 4.092, dlz, steelMat);
      this.addLocalBox(0.42, 0.025, 0.42, dlx, 4.085, dlz, brassMat);
      this.addLocalBox(0.30, 0.018, 0.30, dlx, 4.079, dlz, lampGlowMat);
    }

    // 2F Skybridge: local (1.0, +4.4, -20.1) overlapping stair top, west deck & east deck with zero seam gaps
    this.addLocalBox(22.4, 0.3, 4.3, 1.0, 4.25, -20.1, bambooMat);
    this.registerLocalOBB('lib_2f_skybridge', 1.0, 4.25, -20.1, 11.2, 0.15, 2.15, CollisionLayer.GROUND);

    // North Skybridge Guardrail: X in [-10.2, +4.05] (leaving X in [+4.3, +11.7] open onto Grand Staircase top)
    this.addLocalBox(14.25, 1.05, 0.1, -3.075, 4.95, -21.92, glassMat);
    this.addLocalBox(14.25, 0.08, 0.16, -3.075, 5.48, -21.92, bambooMat);
    for (const postX of [-10.0, -6.5, -3.0, 0.5, 3.95]) {
      this.addLocalBox(0.08, 1.08, 0.12, postX, 4.94, -21.92, steelMat);
    }
    this.registerLocalOBB('lib_2f_skybridge_rail_n', -3.075, 4.95, -21.92, 7.125, 0.65, 0.24, CollisionLayer.INTERIOR_WALL);

    // South Skybridge Guardrail: full span X in [-10.2, +12.2] sealing drop ahead of Grand Staircase top landing
    this.addLocalBox(22.4, 1.05, 0.1, 1.0, 4.95, -18.08, glassMat);
    this.addLocalBox(22.4, 0.08, 0.16, 1.0, 5.48, -18.08, bambooMat);
    for (const postX of [-10.0, -6.3, -2.6, 1.0, 4.6, 8.3, 12.0]) {
      this.addLocalBox(0.08, 1.08, 0.12, postX, 4.94, -18.08, steelMat);
    }
    this.registerLocalOBB('lib_2f_skybridge_rail_s', 1.0, 4.95, -18.08, 11.2, 0.65, 0.24, CollisionLayer.INTERIOR_WALL);

    // 2F North & South Atrium Balustrades (Z = -32.0 & Z = -12.0) with timber handrails & full drop protection
    this.addLocalBox(22.4, 1.05, 0.12, 1.0, 4.95, -32.0, glassMat);
    this.addLocalBox(22.4, 0.08, 0.16, 1.0, 5.48, -32.0, bambooMat);
    for (const postX of [-10.0, -5.5, -1.0, 4.0, 8.0, 12.0]) {
      this.addLocalBox(0.08, 1.08, 0.12, postX, 4.94, -32.0, steelMat);
    }
    this.registerLocalOBB('lib_2f_atrium_rail_n', -3.075, 4.95, -32.0, 7.125, 0.65, 0.24, CollisionLayer.INTERIOR_WALL);
    this.registerLocalOBB('lib_2f_stairwell_head_rail', 8.125, 4.95, -32.0, 4.075, 0.65, 0.22, CollisionLayer.STRIKEABLE_PROP);

    this.addLocalBox(22.4, 1.05, 0.12, 1.0, 4.95, -12.0, glassMat);
    this.addLocalBox(22.4, 0.08, 0.16, 1.0, 5.48, -12.0, bambooMat);
    for (const postX of [-10.0, -5.5, -1.0, 3.5, 8.0, 12.0]) {
      this.addLocalBox(0.08, 1.08, 0.12, postX, 4.94, -12.0, steelMat);
    }
    this.registerLocalOBB('lib_2f_atrium_rail_s', 1.0, 4.95, -12.0, 11.2, 0.65, 0.24, CollisionLayer.INTERIOR_WALL);

    // 2F West & East Mezzanine Atrium Drop-Off Edges (X = -10.05 & X = +12.05, leaving Z in [-21.8, -18.2] clear for skybridge)
    this.addLocalBox(0.12, 1.05, 10.2, -10.05, 4.95, -27.0, glassMat);
    this.addLocalBox(0.16, 0.08, 10.2, -10.05, 5.48, -27.0, bambooMat);
    for (const postZ of [-31.8, -28.6, -25.4, -22.1]) {
      this.addLocalBox(0.12, 1.08, 0.08, -10.05, 4.94, postZ, steelMat);
    }
    this.registerLocalOBB('lib_2f_atrium_rail_w_n', -10.05, 4.95, -27.0, 0.24, 0.65, 5.1, CollisionLayer.INTERIOR_WALL);

    this.addLocalBox(0.12, 1.05, 6.2, -10.05, 4.95, -15.0, glassMat);
    this.addLocalBox(0.16, 0.08, 6.2, -10.05, 5.48, -15.0, bambooMat);
    for (const postZ of [-18.0, -15.0, -12.1]) {
      this.addLocalBox(0.12, 1.08, 0.08, -10.05, 4.94, postZ, steelMat);
    }
    this.registerLocalOBB('lib_2f_atrium_rail_w_s', -10.05, 4.95, -15.0, 0.24, 0.65, 3.1, CollisionLayer.INTERIOR_WALL);

    this.addLocalBox(0.12, 1.05, 6.2, 12.05, 4.95, -15.0, glassMat);
    this.addLocalBox(0.16, 0.08, 6.2, 12.05, 5.48, -15.0, bambooMat);
    for (const postZ of [-18.0, -15.0, -12.1]) {
      this.addLocalBox(0.12, 1.08, 0.08, 12.05, 4.94, postZ, steelMat);
    }
    this.registerLocalOBB('lib_2f_atrium_rail_e_s', 12.05, 4.95, -15.0, 0.24, 0.65, 3.1, CollisionLayer.INTERIOR_WALL);

    // Horizontal 2F East stairwell edge balustrade (backed physically by full-height lib_stair_rail_r)
    this.addLocalBox(0.10, 1.05, 10.0, 12.05, 4.95, -27.0, glassMat);
    this.addLocalBox(0.16, 0.08, 10.0, 12.05, 5.48, -27.0, bambooMat);

    // 2F North & South Double-Sided Bookshelves densely stocked with multi-color book clusters
    const shelfXs = [-20, -12, -4, 4, 12];
    for (let i = 0; i < shelfXs.length; i++) {
      const sx = shelfXs[i];
      for (const [tag, sz] of [['n', -37.0], ['s', -7.0]] as const) {
        // Vertical end panels + 4 horizontal shelf boards
        this.addLocalBox(1.05, 2.3, 0.16, sx, 4.4 + 1.15, sz - 3.0, shelfMat);
        this.addLocalBox(1.05, 2.3, 0.16, sx, 4.4 + 1.15, sz + 3.0, shelfMat);
        this.addLocalBox(0.1, 2.3, 6.0, sx, 4.4 + 1.15, sz, steelMat);
        for (let lv = 0; lv < 5; lv++) {
          const ly = 4.4 + 0.12 + lv * 0.52;
          this.addLocalBox(1.05, 0.07, 6.0, sx, ly, sz, shelfMat);
        }
        // Densely populated multi-colored book rows across 4 shelf tiers (both sides!)
        for (let lv = 0; lv < 4; lv++) {
          const by = 4.4 + 0.32 + lv * 0.52;
          for (let seg = 0; seg < 6; seg++) {
            const bz = sz - 2.45 + seg * 0.98;
            const matA = bookMats[(i + lv + seg) % bookMats.length];
            const matB = bookMats[(i + lv * 2 + seg + 2) % bookMats.length];
            const bhA = 0.28 + ((i + seg) % 3) * 0.04;
            const bhB = 0.30 + ((lv + seg) % 3) * 0.035;
            this.addLocalBox(0.42, bhA, 0.88, sx - 0.26, by, bz, matA);
            this.addLocalBox(0.42, bhB, 0.88, sx + 0.26, by, bz, matB);
          }
        }
        this.registerLocalOBB(`lib_2f_shelf_${tag}_${i}`, sx, 4.4 + 1.1, sz, 0.55, 1.1, 3.1, CollisionLayer.INTERIOR_WALL);
      }
    }

    // 2F Digital Literature Search Carrels (lx = -15.5, ly = 4.4, lz = -35.5 & -8.5)
    const carrelZs = [-35.5, -8.5];
    for (let ci = 0; ci < carrelZs.length; ci++) {
      const cz = carrelZs[ci];
      const faceSign = cz < -22 ? 1 : -1; // monitors face atrium side
      // Dual-station timber worktop & steel sled legs
      this.addLocalBox(2.24, 0.08, 0.96, -15.5, 4.4 + 0.75, cz, bambooMat);
      this.addLocalBox(0.10, 0.73, 0.86, -16.54, 4.4 + 0.365, cz, steelMat);
      this.addLocalBox(0.10, 0.73, 0.86, -14.46, 4.4 + 0.365, cz, steelMat);
      // Rear & center acoustic desk dividers with brass capping
      this.addLocalBox(2.26, 0.50, 0.06, -15.5, 4.4 + 1.04, cz - faceSign * 0.44, wallMat);
      this.addLocalBox(2.26, 0.04, 0.07, -15.5, 4.4 + 1.30, cz - faceSign * 0.44, brassMat);
      this.addLocalBox(0.06, 0.44, 0.88, -15.5, 4.4 + 1.01, cz, bambooMat);
      // Twin curved monitors, keyboards & ergonomic chairs
      for (const sideX of [-16.02, -14.98]) {
        // 3-panel faceted curved widescreen monitor
        for (const [segX, segYaw] of [[-0.21, 0.22], [0, 0], [0.21, -0.22]] as const) {
          const mBack = new THREE.BoxGeometry(0.24, 0.34, 0.04).toNonIndexed();
          mBack.rotateY(segYaw * faceSign);
          mBack.translate(sideX + segX, 4.4 + 1.05, cz - faceSign * 0.20 + Math.abs(segX) * 0.08 * faceSign);
          this.pushStaticGeo(steelMat, mBack);

          const mGlow = new THREE.BoxGeometry(0.22, 0.30, 0.02).toNonIndexed();
          mGlow.rotateY(segYaw * faceSign);
          mGlow.translate(sideX + segX, 4.4 + 1.05, cz - faceSign * 0.175 + Math.abs(segX) * 0.08 * faceSign);
          this.pushStaticGeo(lampGlowMat, mGlow);
        }
        // Monitor stand & keyboard
        this.addLocalBox(0.10, 0.18, 0.08, sideX, 4.4 + 0.86, cz - faceSign * 0.24, steelMat);
        this.addLocalBox(0.38, 0.025, 0.14, sideX, 4.4 + 0.80, cz + faceSign * 0.14, steelMat);
        // Ergonomic chair tucked cleanly by carrel
        this.addLocalBox(0.52, 0.44, 0.52, sideX, 4.4 + 0.22, cz + faceSign * 0.72, ochreSofaMat);
        this.addLocalBox(0.52, 0.42, 0.10, sideX, 4.4 + 0.64, cz + faceSign * 0.94, ochreSofaMat);
      }
      this.registerLocalOBB(`lib_2f_carrel_${ci}`, -15.5, 4.95, cz, 1.15, 0.55, 0.55, CollisionLayer.STRIKEABLE_PROP);
    }

    // 2F East Lakeside Reading Tables + Chairs + Open Books + Warm Brass/Amber Study Lamps
    for (let t = 0; t < 4; t++) {
      const tz = -30.0 + t * 5.2;
      // Timber reading desk
      this.addLocalBox(2.6, 0.08, 1.5, 22.5, 4.4 + 0.76, tz, bambooMat);
      this.addLocalBox(0.14, 0.74, 1.3, 21.4, 4.4 + 0.37, tz, steelMat);
      this.addLocalBox(0.14, 0.74, 1.3, 23.6, 4.4 + 0.37, tz, steelMat);
      // Reading chairs on both sides with sculpted backrests
      this.addLocalBox(0.55, 0.44, 0.55, 21.9, 4.4 + 0.22, tz - 1.0, sofaMat);
      this.addLocalBox(0.55, 0.42, 0.10, 21.9, 4.4 + 0.65, tz - 1.24, sofaMat);
      this.addLocalBox(0.55, 0.44, 0.55, 23.1, 4.4 + 0.22, tz + 1.0, sofaMat);
      this.addLocalBox(0.55, 0.42, 0.10, 23.1, 4.4 + 0.65, tz + 1.24, sofaMat);
      // Open books on table
      this.addLocalBox(0.42, 0.05, 0.3, 21.8, 4.4 + 0.82, tz - 0.2, wallMat);
      this.addLocalBox(0.42, 0.05, 0.3, 23.2, 4.4 + 0.82, tz + 0.2, bookMats[t % bookMats.length]);
      // Brass & amber glowing reading lamp
      this.addLocalBox(0.22, 0.06, 0.22, 22.5, 4.4 + 0.83, tz, brassMat);
      this.addLocalBox(0.08, 0.42, 0.08, 22.5, 4.4 + 1.05, tz, brassMat);
      this.addLocalBox(0.48, 0.2, 0.36, 22.5, 4.4 + 1.28, tz, lampGlowMat);
      this.registerLocalOBB(`lib_2f_reading_table_${t}`, 22.5, 4.8, tz, 1.35, 0.45, 0.85, CollisionLayer.STRIKEABLE_PROP);
    }

    // 2F West Seminar Rooms (X = -22, Z = -26 & -18)
    this.addLocalBox(8.0, 2.8, 0.16, -22.0, 4.4 + 1.4, -26.0, glassMat);
    this.addLocalBox(8.0, 2.8, 0.16, -22.0, 4.4 + 1.4, -18.0, glassMat);
    this.addLocalBox(4.2, 0.76, 1.6, -22.0, 4.4 + 0.38, -22.0, bambooMat);
    this.registerLocalOBB('lib_2f_seminar_glass_n', -22.0, 5.8, -26.0, 4.0, 1.4, 0.14, CollisionLayer.STRIKEABLE_PROP);
    this.registerLocalOBB('lib_2f_seminar_glass_s', -22.0, 5.8, -18.0, 4.0, 1.4, 0.14, CollisionLayer.STRIKEABLE_PROP);
    this.registerLocalOBB('lib_2f_seminar_table', -22.0, 4.85, -22.0, 2.12, 0.45, 0.82, CollisionLayer.STRIKEABLE_PROP);

    // ------------------------------------------------------------------------
    // 7. Interior Warm PointLights (activated only when player is inside/near)
    // ------------------------------------------------------------------------
    this.atriumLight = new THREE.PointLight('#FFE3B0', 0, 38, 1.4);
    this.atriumLight.position.set(0, 7.2, -22);
    this.group.add(this.atriumLight);

    this.mezzanineLight = new THREE.PointLight('#FFD796', 0, 34, 1.4);
    this.mezzanineLight.position.set(20, 7.6, -22);
    this.group.add(this.mezzanineLight);

    // ------------------------------------------------------------------------
    // 8. Register Library Interactables
    // ------------------------------------------------------------------------
    this.registry.registerInteractable({
      id: 'lib_portal_door',
      zone: 'library_central',
      position: { ...LIBRARY_PORTAL.worldCenter },
      radius: 3.2,
      iconType: 'door',
      promptLabel: '图书馆入口',
      facilityId: 'library',
      onInteract: (ctx) => {
        const status = this.registry.getFacilityStatus('library', ctx.worldTimeMinutes, ctx.dayOfWeek);
        this.registry.eventBus.emit('inspect:open', {
          title: '上海科技大学图书馆',
          iconId: 'book',
          status,
          lines: [
            status.isOpen
              ? '自动玻璃门已开启，欢迎进入 1F 展厅与 2F 阅览区。'
              : '图书馆当前已闭馆，开放时间为每日 07:30–23:00。',
          ],
        });
      },
    });

    this.registry.registerInteractable({
      id: 'lib_desk_1f',
      zone: 'library_interior',
      position: libraryLocalToWorld(-14.0, 0, -22.0),
      radius: 3.0,
      iconType: 'desk',
      promptLabel: '流通总台',
      facilityId: 'library',
      onInteract: (ctx) => {
        const status = this.registry.getFacilityStatus('library', ctx.worldTimeMinutes, ctx.dayOfWeek);
        this.registry.eventBus.emit('inspect:open', {
          title: '1F 总服务台 · 图书借还',
          iconId: 'book',
          status,
          lines: [
            '1F 设有静音舱与建校十年展厅，沿东侧木阶可登上 2F 空中连桥。',
          ],
        });
      },
    });

    this.registry.registerInteractable({
      id: 'lib_kiosk_1f',
      zone: 'library_interior',
      position: libraryLocalToWorld(-13.6, 0.0, -27.5),
      radius: 2.6,
      iconType: 'desk',
      promptLabel: '自助借还书机',
      facilityId: 'library',
      onInteract: (ctx) => {
        const status = this.registry.getFacilityStatus('library', ctx.worldTimeMinutes, ctx.dayOfWeek);
        this.registry.eventBus.emit('inspect:open', {
          title: 'RFID 自助借还书终端',
          iconId: 'book',
          status,
          lines: [
            '支持校园一卡通感应与多册图书同步秒级借还、馆藏检索。',
          ],
        });
      },
    });

    this.registry.registerInteractable({
      id: 'lib_exhib_1f',
      zone: 'library_interior',
      position: libraryLocalToWorld(-16.0, 0, -34.2),
      radius: 3.0,
      iconType: 'plaque',
      promptLabel: '校史展墙',
      facilityId: 'library',
      onInteract: () => {
        this.registry.eventBus.emit('inspect:open', {
          title: '「临水书卷」建校十年展厅',
          iconId: 'book',
          lines: [
            '2013 至今建校记忆与张江校园沙盘，立志·成才·报国·裕民。',
          ],
        });
      },
    });

    const sofaInteractPos = libraryLocalToWorld(-4.5, 0.0, -25.5);
    const sofaSitPos = libraryLocalToWorld(-4.5, 0.0, -25.42);
    const sofaLookPos = libraryLocalToWorld(-4.5, 0.0, -23.85);
    const sofaSitYaw = Math.atan2(-(sofaLookPos.x - sofaSitPos.x), -(sofaLookPos.z - sofaSitPos.z));
    this.registry.registerInteractable({
      id: 'lib_seat_1f_sofa',
      zone: 'library_interior',
      position: sofaInteractPos,
      radius: 2.6,
      iconType: 'seat',
      promptLabel: '1F 沙发阅读区',
      facilityId: 'library',
      onInteract: () => {
        this.registry.eventBus.emit('player:sit', {
          x: sofaSitPos.x,
          y: 0.0,
          z: sofaSitPos.z,
          yawRad: sofaSitYaw,
          label: '1F 沙发阅读区',
        });
      },
    });

    const lakeSeatPos = libraryLocalToWorld(21.9, 4.4, -24.8 - 1.0);
    const lakeSeatLook = libraryLocalToWorld(22.5, 4.4, -24.8);
    const lakeSeatYaw = Math.atan2(-(lakeSeatLook.x - lakeSeatPos.x), -(lakeSeatLook.z - lakeSeatPos.z));
    this.registry.registerInteractable({
      id: 'lib_seat_2f_lakeside',
      zone: 'library_interior',
      position: lakeSeatPos,
      radius: 2.6,
      iconType: 'seat',
      promptLabel: '2F 临湖阅览席',
      facilityId: 'library',
      onInteract: (ctx) => {
        const status = this.registry.getFacilityStatus('library', ctx.worldTimeMinutes, ctx.dayOfWeek);
        this.registry.eventBus.emit('player:sit', {
          x: lakeSeatPos.x,
          y: 4.4,
          z: lakeSeatPos.z,
          yawRad: lakeSeatYaw,
          label: '2F 临湖阅览席',
        });
        this.registry.eventBus.emit('inspect:open', {
          title: '2F 临湖阅览席 · 东侧水岸窗景',
          iconId: 'book',
          status,
          lines: [
            '凭窗远眺智慧湖与科道书院水岸，暖色黄铜台灯常亮伴读。',
          ],
        });
      },
    });

    // Flush static batched interior meshes per material (~18 draw calls total when visible)
    for (const [mat, geos] of this.staticBatches.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = mat === this.ficusCardMat ? 'LibraryInteriorFicusCards' : 'LibraryInteriorStaticBatch';
      mesh.castShadow = mat !== glassMat && mat !== doorGlassMat && mat !== exhibPanelMat && mat !== this.ficusCardMat;
      mesh.receiveShadow = true;
      if (mat === this.ficusCardMat || mat === glassMat || mat === doorGlassMat) {
        mesh.userData.skipGtao = true;
      }
      this.group.add(mesh);
    }
    this.staticBatches.clear();

    return this.group;
  }

  update(
    dt: number,
    timeState: TimeOfDayState,
    playerPos: Vec3,
    inLibraryInterior: boolean,
    npcPositions: readonly Vec3[] = []
  ): boolean {
    const dx = playerPos.x - LIBRARY_PORTAL.worldCenter.x;
    const dz = playerPos.z - LIBRARY_PORTAL.worldCenter.z;
    const distToPortal = Math.hypot(dx, dz);

    // Interior-only portal culling (exterior shell stays always visible in BuildingBuilder)
    const visible = inLibraryInterior || distToPortal <= 24.0;
    this.group.visible = visible;

    if (this.atriumLight && this.mezzanineLight) {
      this.atriumLight.intensity = visible ? 0.75 : 0;
      this.mezzanineLight.intensity = visible ? 0.65 : 0;
    }

    const status = this.registry.getFacilityStatus('library', timeState.minutes, timeState.dayOfWeek);
    let npcNearDoor = false;
    for (let i = 0; i < npcPositions.length; i++) {
      const np = npcPositions[i];
      if (
        Math.abs(np.y) < 1.5 &&
        Math.hypot(np.x - LIBRARY_PORTAL.worldCenter.x, np.z - LIBRARY_PORTAL.worldCenter.z) <
          LIBRARY_PORTAL.triggerRadius
      ) {
        npcNearDoor = true;
        break;
      }
    }
    const shouldDoorOpen =
      (status.isOpen && (distToPortal < LIBRARY_PORTAL.triggerRadius || npcNearDoor)) ||
      (inLibraryInterior && distToPortal < LIBRARY_PORTAL.triggerRadius) ||
      npcNearDoor;

    // Animate sliding glass doors
    const target = shouldDoorOpen ? 1 : 0;
    const step = Math.min(1, dt * 4.5);
    this.doorOpenFactor += (target - this.doorOpenFactor) * step;

    if (this.leftDoorMesh && this.rightDoorMesh) {
      const slide = this.doorOpenFactor * 1.9;
      this.leftDoorMesh.position.z = -35.2 - slide;
      this.rightDoorMesh.position.z = -32.8 + slide;
    }

    if (shouldDoorOpen !== this.lastDoorColliderOpen) {
      this.lastDoorColliderOpen = shouldDoorOpen;
      this.registry.setColliderEnabled('lib_glass_door', !shouldDoorOpen);
    }

    return visible;
  }

  isVisible(): boolean {
    return this.group.visible;
  }

  private pushStaticGeo(mat: THREE.Material, rawGeo: THREE.BufferGeometry): void {
    const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (!geo.getAttribute('uv')) {
      const c = geo.getAttribute('position').count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c * 2), 2));
    }
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') {
        geo.deleteAttribute(name);
      }
    }
    let arr = this.staticBatches.get(mat);
    if (!arr) {
      arr = [];
      this.staticBatches.set(mat, arr);
    }
    arr.push(geo);
  }

  private addLocalBox(
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    mat: THREE.Material
  ): void {
    const raw = new THREE.BoxGeometry(w, h, d);
    const geo = raw.index ? raw.toNonIndexed() : raw;
    geo.translate(lx, ly, lz);
    let arr = this.staticBatches.get(mat);
    if (!arr) {
      arr = [];
      this.staticBatches.set(mat, arr);
    }
    arr.push(geo);
  }

  private registerLocalOBB(
    id: string,
    lx: number,
    ly: number,
    lz: number,
    halfW: number,
    halfH: number,
    halfD: number,
    layer: CollisionLayer,
    extra?: Partial<OBBCollider>
  ): void {
    const worldCenter = libraryLocalToWorld(lx, ly, lz);
    this.registry.registerCollider({
      id,
      zone: 'library_interior',
      center: worldCenter,
      halfExtents: { x: halfW, y: halfH, z: halfD },
      yawRad: this.yawRad,
      layer,
      ...extra,
    });
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    for (const mat of this.materials) {
      mat.dispose();
    }
    for (const tex of this.textures) {
      tex.dispose();
    }
  }
}
