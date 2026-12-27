import * as THREE from 'three';

export type PbrSurfaceMaterialKind =
  | 'brick'
  | 'stone'
  | 'libraryGrc'
  | 'bronze'
  | 'plazaGranite'
  | 'bamboo'
  | 'asphalt'
  | 'bark'
  | 'turf'
  | 'track';

export type FoliageCardKind = 'sakuraCluster' | 'willowFrond' | 'camphorLeaf';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

const pbrCache = new Map<PbrSurfaceMaterialKind, PbrTextureSet>();
const foliageCache = new Map<FoliageCardKind, THREE.Texture>();
let cachedWaterRippleTexture: THREE.Texture | null = null;
const fallbackTextures: THREE.DataTexture[] = [];

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2i(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function tileableValueNoise(u: number, v: number, period: number, seed: number): number {
  const fx = u * period;
  const fy = v * period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const n00 = hash2i(x0, y0, period, seed);
  const n10 = hash2i(x0 + 1, y0, period, seed);
  const n01 = hash2i(x0, y0 + 1, period, seed);
  const n11 = hash2i(x0 + 1, y0 + 1, period, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileableFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += tileableValueNoise(u, v, p, seed + o * 101) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function clampByte(val: number): number {
  return val <= 0 ? 0 : val >= 255 ? 255 : Math.round(val);
}

function makeFallbackDataTexture(
  r: number,
  g: number,
  b: number,
  a: number,
  colorSpace: THREE.ColorSpace
): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  fallbackTextures.push(tex);
  return tex;
}

function canvasFromRgba(size: number, pixels: Uint8ClampedArray): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    img.data.set(pixels);
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

function createCanvasTexture(
  size: number,
  pixels: Uint8ClampedArray,
  colorSpace: THREE.ColorSpace
): THREE.CanvasTexture {
  const canvas = canvasFromRgba(size, pixels);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function buildNormalPixelsFromHeight(
  size: number,
  heights: Float32Array,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & (size - 1);
    const yp = (y + 1) & (size - 1);
    const row = y * size;
    const rowM = ym * size;
    const rowP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & (size - 1);
      const xp = (x + 1) & (size - 1);

      const dX = (heights[row + xp] - heights[row + xm]) * strength;
      const dY = (heights[rowP + x] - heights[rowM + x]) * strength;

      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;

      const idx = (row + x) * 4;
      out[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

function generatePbrMaps1024(kind: PbrSurfaceMaterialKind): PbrTextureSet {
  if (typeof document === 'undefined') {
    const albedoColor =
      kind === 'brick'
        ? [158, 47, 44]
        : kind === 'stone'
          ? [232, 224, 209]
          : kind === 'libraryGrc'
            ? [240, 236, 227]
            : kind === 'bronze'
              ? [42, 47, 56]
              : kind === 'plazaGranite'
                ? [215, 206, 190]
                : kind === 'bamboo'
                  ? [197, 147, 93]
                  : kind === 'asphalt'
                    ? [50, 56, 66]
                    : kind === 'bark'
                      ? [92, 74, 62]
                      : kind === 'track'
                        ? [184, 59, 46]
                        : [96, 160, 74];
    return {
      map: makeFallbackDataTexture(albedoColor[0], albedoColor[1], albedoColor[2], 255, THREE.SRGBColorSpace),
      normalMap: makeFallbackDataTexture(128, 128, 255, 255, THREE.NoColorSpace),
      roughnessMap: makeFallbackDataTexture(200, 200, 200, 255, THREE.NoColorSpace),
    };
  }

  // For kinds with procedural fallback + 2K GPU-baked WebP upgrade, synthesize crisp 512x512 immediate boot fallback
  // and asynchronously hot-swap 2048x2048 RTX 5060 CUDA baked maps from ./textures/<kind>_*.webp!
  const size = 512;
  const total = size * size;
  const albedo = new Uint8ClampedArray(total * 4);
  const rough = new Uint8ClampedArray(total * 4);
  const heights = new Float32Array(total);

  // Precompute a small tileable noise grid (256x256) and bilinearly sample for 1024x1024 speed
  const nSize = 256;
  const nGridA = new Float32Array(nSize * nSize);
  const nGridB = new Float32Array(nSize * nSize);
  const seedBase =
    kind === 'brick'
      ? 11
      : kind === 'stone'
        ? 23
        : kind === 'libraryGrc'
          ? 29
          : kind === 'bronze'
            ? 37
            : kind === 'plazaGranite'
              ? 53
              : kind === 'bamboo'
                ? 61
                : kind === 'asphalt'
                  ? 71
                  : kind === 'bark'
                    ? 89
                    : kind === 'track'
                      ? 97
                      : 103;

  for (let y = 0; y < nSize; y++) {
    const v = y / nSize;
    for (let x = 0; x < nSize; x++) {
      const u = x / nSize;
      const i = y * nSize + x;
      nGridA[i] = tileableFbm(u, v, 8, 4, seedBase);
      nGridB[i] = tileableFbm(u, v, 32, 3, seedBase + 509);
    }
  }

  const sampleGrid = (grid: Float32Array, u: number, v: number): number => {
    const fx = ((u % 1) + 1) % 1 * nSize;
    const fy = ((v % 1) + 1) % 1 * nSize;
    const x0 = Math.floor(fx) & (nSize - 1);
    const y0 = Math.floor(fy) & (nSize - 1);
    const x1 = (x0 + 1) & (nSize - 1);
    const y1 = (y0 + 1) & (nSize - 1);
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const a = grid[y0 * nSize + x0];
    const b = grid[y0 * nSize + x1];
    const c = grid[y1 * nSize + x0];
    const d = grid[y1 * nSize + x1];
    return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
  };

  let normalStrength = 3.2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;
      const nA = sampleGrid(nGridA, u, v);
      const nB = sampleGrid(nGridB, u, v);
      const grain = hash2i(x, y, size, seedBase + 997);

      let r = 200;
      let g = 200;
      let b = 200;
      let h = 0.5;
      let rg = 0.75;

      if (kind === 'brick') {
        // 12 courses x 6 bricks per tile -> realistic MRY red terracotta running bond
        const cols = 6;
        const rows = 14;
        const rowF = v * rows;
        const rowIdx = Math.floor(rowF);
        const colF = u * cols + (rowIdx & 1) * 0.5;
        const colIdx = Math.floor(colF);
        const fx = colF - colIdx;
        const fy = rowF - rowIdx;

        const mortarX = fx < 0.045 || fx > 0.955;
        const mortarY = fy < 0.09 || fy > 0.91;
        const bevelX = Math.min(fx, 1 - fx);
        const bevelY = Math.min(fy, 1 - fy);
        const edgeDist = Math.min(bevelX / 0.06, bevelY / 0.12);
        const isMortar = mortarX || mortarY;

        const brickSeed = hash2i(colIdx, rowIdx, 64, 701);
        const brickWarmth = (brickSeed - 0.5) * 24;

        if (isMortar) {
          r = 194 + (nB - 0.5) * 18;
          g = 186 + (nB - 0.5) * 18;
          b = 176 + (nB - 0.5) * 16;
          h = 0.18 + nB * 0.10;
          rg = 0.93;
        } else {
          const kiln = (nA - 0.5) * 28 + (nB - 0.5) * 16 + (grain - 0.5) * 12;
          r = 166 + brickWarmth + kiln;
          g = 56 + brickWarmth * 0.45 + kiln * 0.55;
          b = 48 + brickWarmth * 0.30 + kiln * 0.45;
          const chamfer = Math.min(1, edgeDist);
          h = 0.52 + chamfer * 0.32 + nB * 0.14 + (grain - 0.5) * 0.05;
          rg = 0.68 + (1 - nA) * 0.16;
        }
        normalStrength = 4.6;
      } else if (kind === 'stone') {
        // Warm cream travertine / limestone ashlar blocks
        const cols = 4;
        const rows = 8;
        const rowF = v * rows;
        const rowIdx = Math.floor(rowF);
        const colF = u * cols + (rowIdx & 1) * 0.5;
        const colIdx = Math.floor(colF);
        const fx = colF - colIdx;
        const fy = rowF - rowIdx;
        const joint = fx < 0.018 || fx > 0.982 || fy < 0.032 || fy > 0.968;
        const blockRnd = hash2i(colIdx, rowIdx, 64, 307);
        const strata = sampleGrid(nGridA, u * 0.5, v * 2.5);

        if (joint) {
          r = 172;
          g = 164;
          b = 152;
          h = 0.22;
          rg = 0.90;
        } else {
          const delta = (blockRnd - 0.5) * 12 + (strata - 0.5) * 18 + (grain - 0.5) * 7;
          r = 232 + delta;
          g = 223 + delta * 0.95;
          b = 208 + delta * 0.88;
          h = 0.64 + strata * 0.22 + nB * 0.10;
          rg = 0.62 + (1 - strata) * 0.20;
        }
        normalStrength = 3.6;
      } else if (kind === 'bronze') {
        // Anodized dark architectural bronze with brushed vertical micro-streaks
        const brush = sampleGrid(nGridB, u * 8.0, v * 0.35);
        const patina = nA;
        const base = 44 + (brush - 0.5) * 16 + (patina - 0.5) * 10 + (grain - 0.5) * 5;
        r = base * 1.02;
        g = base * 1.04;
        b = base * 1.12;
        h = 0.5 + (brush - 0.5) * 0.28 + (patina - 0.5) * 0.14;
        rg = 0.28 + (1 - brush) * 0.18 + patina * 0.08;
        normalStrength = 2.0;
      } else if (kind === 'plazaGranite') {
        // Refined 4x4 mottled granite paving slabs with chamfered mortar seams
        const tiles = 4;
        const colF = u * tiles;
        const rowF = v * tiles;
        const colIdx = Math.floor(colF);
        const rowIdx = Math.floor(rowF);
        const fx = colF - colIdx;
        const fy = rowF - rowIdx;
        const seam = fx < 0.016 || fx > 0.984 || fy < 0.016 || fy > 0.984;
        const tileRnd = hash2i(colIdx, rowIdx, 64, 821);
        const speckle = grain > 0.82 ? 18 : grain < 0.16 ? -22 : 0;

        if (seam) {
          r = 148;
          g = 141;
          b = 132;
          h = 0.20;
          rg = 0.90;
        } else {
          const base = 212 + (tileRnd - 0.5) * 14 + (nA - 0.5) * 14 + speckle * 0.6;
          r = base * 1.02;
          g = base * 0.98;
          b = base * 0.91;
          h = 0.62 + nB * 0.22 + (grain - 0.5) * 0.08;
          rg = 0.44 + (1 - nA) * 0.24;
        }
        normalStrength = 3.2;
      } else if (kind === 'asphalt') {
        // Aggregate speckle + subtle wet-puddle roughness modulation
        const puddleMask = Math.max(0, Math.min(1, (nA - 0.54) * 4.5));
        const agg = (grain - 0.5) * 24 + (nB - 0.5) * 18;
        const base = 52 + agg;
        const darken = 1.0 - puddleMask * 0.24;
        r = base * darken;
        g = (base + 4) * darken;
        b = (base + 11) * darken;
        h = 0.5 + (nB - 0.5) * 0.35 + (grain - 0.5) * 0.18;
        h = h * (1 - puddleMask * 0.65) + 0.38 * (puddleMask * 0.65);
        rg = 0.82 * (1 - puddleMask) + 0.14 * puddleMask;
        normalStrength = 3.5;
      } else if (kind === 'libraryGrc') {
        const joint = (u * 4) % 1 < 0.015 || (v * 6) % 1 < 0.02;
        const val = joint ? 168 : 236 + (nA - 0.5) * 10 + (grain - 0.5) * 6;
        r = val;
        g = val * 0.99;
        b = val * 0.96;
        h = joint ? 0.2 : 0.72 + nB * 0.1;
        rg = joint ? 0.88 : 0.46;
        normalStrength = 3.0;
      } else if (kind === 'bamboo') {
        const slat = (v * 16) % 1;
        const groove = slat < 0.07 || slat > 0.93;
        r = groove ? 52 : 192 + (nA - 0.5) * 22;
        g = groove ? 36 : 142 + (nA - 0.5) * 18;
        b = groove ? 24 : 86 + (nA - 0.5) * 12;
        h = groove ? 0.12 : 0.78 + nB * 0.12;
        rg = groove ? 0.92 : 0.44;
        normalStrength = 4.0;
      } else if (kind === 'track') {
        r = 182 + (grain - 0.5) * 22 + (nB - 0.5) * 14;
        g = 60 + (grain - 0.5) * 10;
        b = 48 + (grain - 0.5) * 10;
        h = 0.5 + (grain - 0.5) * 0.35;
        rg = 0.68;
        normalStrength = 3.6;
      } else if (kind === 'bark') {
        // Organic vertical tree bark ridges with lenticel knots
        const ridge = sampleGrid(nGridA, u * 4.5, v * 0.45);
        const fine = sampleGrid(nGridB, u * 3.0, v * 0.7);
        const furrow = Math.pow(ridge, 1.35);
        const moss = Math.max(0, nA - 0.64) * 2.2;
        r = 66 + furrow * 52 + (fine - 0.5) * 18 - moss * 14;
        g = 52 + furrow * 42 + (fine - 0.5) * 14 + moss * 18;
        b = 44 + furrow * 34 + (fine - 0.5) * 12 - moss * 10;
        h = furrow * 0.72 + fine * 0.28;
        rg = 0.92 - furrow * 0.14;
        normalStrength = 5.4;
      } else {
        // 'turf': seamless lush meadow soil & grass blade micro-texture (zero low-freq tile seams)
        const patch = nA - 0.5;
        const blades = nB - 0.5;
        r = 78 + patch * 12 + blades * 18 + (grain - 0.5) * 8;
        g = 152 + patch * 16 + blades * 22 + (grain - 0.5) * 10;
        b = 60 + patch * 8 + blades * 12;
        h = 0.5 + blades * 0.42 + (grain - 0.5) * 0.14;
        rg = 0.84 - blades * 0.14;
        normalStrength = 2.4;
      }

      albedo[p4] = clampByte(r);
      albedo[p4 + 1] = clampByte(g);
      albedo[p4 + 2] = clampByte(b);
      albedo[p4 + 3] = 255;

      const rgByte = clampByte(rg * 255);
      rough[p4] = rgByte;
      rough[p4 + 1] = rgByte;
      rough[p4 + 2] = rgByte;
      rough[p4 + 3] = 255;

      heights[idx] = h;
    }
  }

  const normalPixels = buildNormalPixelsFromHeight(size, heights, normalStrength);

  const texSet: PbrTextureSet = {
    map: createCanvasTexture(size, albedo, THREE.SRGBColorSpace),
    normalMap: createCanvasTexture(size, normalPixels, THREE.NoColorSpace),
    roughnessMap: createCanvasTexture(size, rough, THREE.NoColorSpace),
  };

  // Asynchronously hot-swap 2048x2048 RTX 5060 GPU-baked WebP maps into the cached Texture instances.
  // CRITICAL WebGL2 fix: call target.dispose() BEFORE swapping 512->2048 image so Three.js deallocates
  // the immutable gl.texStorage2D(512, 512) handle and allocates full 2048x2048 12-level mipmaps!
  const gpuBakedKinds = new Set<PbrSurfaceMaterialKind>([
    'brick',
    'stone',
    'libraryGrc',
    'bronze',
    'plazaGranite',
    'bamboo',
    'asphalt',
    'bark',
    'turf',
    'track',
  ]);
  if (typeof window !== 'undefined' && typeof Image !== 'undefined' && gpuBakedKinds.has(kind)) {
    const upgradeTexture = (target: THREE.Texture, url: string) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        target.dispose();
        target.image = img;
        target.anisotropy = 16;
        target.generateMipmaps = true;
        target.needsUpdate = true;
      };
      img.src = url;
    };
    const baseUrl =
      typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
        ? import.meta.env.BASE_URL
        : './';
    const texPrefix = baseUrl.endsWith('/') ? `${baseUrl}textures` : `${baseUrl}/textures`;
    upgradeTexture(texSet.map, `${texPrefix}/${kind}_albedo.webp`);
    upgradeTexture(texSet.normalMap, `${texPrefix}/${kind}_normal.webp`);
    upgradeTexture(texSet.roughnessMap, `${texPrefix}/${kind}_roughness.webp`);
  }

  return texSet;
}

/**
 * Bleeds RGB of opaque neighbors into transparent pixels so alpha-tested foliage cards
 * never develop dark border fringes during GPU mipmapping.
 */
function dilateTransparentBorders(ctx: CanvasRenderingContext2D, size: number, passes = 4): void {
  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  const copy = new Uint8ClampedArray(data);

  for (let pass = 0; pass < passes; pass++) {
    copy.set(data);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        if (copy[idx + 3] > 20) continue;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= size) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= size) continue;
            const nIdx = (ny * size + nx) * 4;
            if (copy[nIdx + 3] > 20) {
              rSum += copy[nIdx];
              gSum += copy[nIdx + 1];
              bSum += copy[nIdx + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          data[idx] = Math.round(rSum / count);
          data[idx + 1] = Math.round(gSum / count);
          data[idx + 2] = Math.round(bSum / count);
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

function generateFoliageCardTexture(kind: FoliageCardKind): THREE.Texture {
  if (typeof document === 'undefined') {
    const col =
      kind === 'sakuraCluster'
        ? [255, 200, 222]
        : kind === 'willowFrond'
          ? [105, 194, 82]
          : [68, 148, 72];
    return makeFallbackDataTexture(col[0], col[1], col[2], 255, THREE.SRGBColorSpace);
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const rng = createSeededRng(
      kind === 'sakuraCluster' ? 4019 : kind === 'willowFrond' ? 7331 : 9187
    );

    if (kind === 'sakuraCluster') {
      // Subtle twig stems at center
      ctx.strokeStyle = '#5B3D44';
      ctx.lineCap = 'round';
      for (let t = 0; t < 7; t++) {
        ctx.lineWidth = 4 + rng() * 3;
        const ang = (t / 7) * Math.PI * 2 + rng() * 0.4;
        ctx.beginPath();
        ctx.moveTo(256, 256);
        ctx.quadraticCurveTo(
          256 + Math.cos(ang + 0.3) * 75,
          256 + Math.sin(ang + 0.3) * 75,
          256 + Math.cos(ang) * 155,
          256 + Math.sin(ang) * 155
        );
        ctx.stroke();
      }

      // Rich layered 5-petal sakura blossoms with inner self-shadowed depth cluster + bright sunlit crown blossoms
      const blossomCount = 78;
      for (let b = 0; b < blossomCount; b++) {
        const layerT = b / blossomCount;
        const radius = Math.sqrt(rng()) * (layerT < 0.35 ? 145 : 192);
        const theta = rng() * Math.PI * 2;
        const cx = 256 + Math.cos(theta) * radius;
        const cy = 256 + Math.sin(theta) * radius;
        const scale = (layerT < 0.35 ? 24 : 18) + rng() * 17;
        const rot = rng() * Math.PI * 2;
        const tone = rng();
        const petalOuter = layerT < 0.3
          ? '#D96D95'
          : tone > 0.52 ? '#FFEAF2' : tone > 0.22 ? '#FFC4DA' : '#F49BBC';
        const petalInner = layerT < 0.3 ? '#AD436D' : tone > 0.52 ? '#FFAEC9' : '#DF6894';

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);

        for (let p = 0; p < 5; p++) {
          ctx.save();
          ctx.rotate((p / 5) * Math.PI * 2);
          const grad = ctx.createRadialGradient(0, -scale * 0.35, 2, 0, -scale * 0.55, scale);
          grad.addColorStop(0, petalInner);
          grad.addColorStop(0.55, petalOuter);
          grad.addColorStop(1, '#FFF3F8');
          ctx.fillStyle = grad;

          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(-scale * 0.55, -scale * 0.35, -scale * 0.45, -scale * 1.05, -scale * 0.12, -scale);
          ctx.lineTo(0, -scale * 0.84);
          ctx.lineTo(scale * 0.12, -scale);
          ctx.bezierCurveTo(scale * 0.45, -scale * 1.05, scale * 0.55, -scale * 0.35, 0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Golden-rose stamen core
        ctx.fillStyle = '#FFE48C';
        ctx.beginPath();
        ctx.arc(0, 0, scale * 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (kind === 'willowFrond') {
      // Soft upper-crown leaf cluster ONLY in top 24% of card so distant crowns stay full while lower 76% hangs as airy separate strands!
      for (let bg = 0; bg < 8; bg++) {
        const bx = 110 + rng() * 292;
        const by = 24 + rng() * 78;
        const brx = 42 + rng() * 32;
        const bry = 32 + rng() * 24;
        const bGrad = ctx.createRadialGradient(bx, by, 4, bx, by, Math.max(brx, bry));
        bGrad.addColorStop(0, 'rgba(52, 118, 52, 0.82)');
        bGrad.addColorStop(0.6, 'rgba(78, 150, 62, 0.45)');
        bGrad.addColorStop(1, 'rgba(98, 172, 70, 0.0)');
        ctx.fillStyle = bGrad;
        ctx.beginPath();
        ctx.ellipse(bx, by, brx, bry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Airy cascading weeping willow strands with distinct strand-to-strand shade depth & sky gaps
      const strandCount = 12;
      for (let s = 0; s < strandCount; s++) {
        const startX = 38 + (s / (strandCount - 1)) * 436 + (rng() - 0.5) * 14;
        const startY = 8 + rng() * 24;
        const lenY = 365 + rng() * 125;
        const swayX = (rng() - 0.5) * 34;
        const isShadowStrand = s % 3 === 0;

        ctx.strokeStyle = isShadowStrand ? '#3D6630' : '#58853C';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(startX + swayX * 0.5, startY + lenY * 0.5, startX + swayX, startY + lenY);
        ctx.stroke();

        const leafPairs = 19;
        for (let i = 0; i < leafPairs; i++) {
          const t = (i + 0.5) / leafPairs;
          const omt = 1 - t;
          const px = omt * omt * startX + 2 * omt * t * (startX + swayX * 0.5) + t * t * (startX + swayX);
          const py = startY + t * lenY;
          const side = i % 2 === 0 ? 1 : -1;
          const leafLen = 27 + (1 - Math.abs(t - 0.42)) * 16;
          const leafW = 6.8 + rng() * 2.8;
          const angle = Math.PI * 0.5 + side * (0.28 + rng() * 0.25);

          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(angle);
          const grad = ctx.createLinearGradient(0, 0, leafLen, 0);
          if (isShadowStrand) {
            grad.addColorStop(0, '#24582C');
            grad.addColorStop(1, '#529842');
          } else {
            grad.addColorStop(0, t < 0.45 ? '#31743B' : '#46943F');
            grad.addColorStop(1, t > 0.55 ? '#94D854' : '#72BD48');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(leafLen * 0.45, -leafW, leafLen, 0);
          ctx.quadraticCurveTo(leafLen * 0.45, leafW, 0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
    } else {
      // 'camphorLeaf': dense layered glossy elliptical leaves in natural rosette cluster
      ctx.strokeStyle = '#5B4C3E';
      ctx.lineWidth = 4;
      for (let b = 0; b < 6; b++) {
        const ang = (b / 6) * Math.PI * 2 + rng() * 0.3;
        ctx.beginPath();
        ctx.moveTo(256, 256);
        ctx.lineTo(256 + Math.cos(ang) * 145, 256 + Math.sin(ang) * 145);
        ctx.stroke();
      }

      const leafCount = 92;
      for (let l = 0; l < leafCount; l++) {
        const layerT = l / leafCount;
        const r = Math.sqrt(rng()) * (layerT < 0.35 ? 142 : 194);
        const th = rng() * Math.PI * 2;
        const cx = 256 + Math.cos(th) * r;
        const cy = 256 + Math.sin(th) * r;
        const len = (layerT < 0.35 ? 54 : 42) + rng() * 28;
        const wid = 18 + rng() * 11;
        const rot = th + (rng() - 0.5) * 1.15;
        const shade = rng();

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);

        const grad = ctx.createLinearGradient(-len * 0.4, 0, len * 0.6, 0);
        if (layerT < 0.34) {
          grad.addColorStop(0, '#183F22');
          grad.addColorStop(0.7, '#24592F');
          grad.addColorStop(1, '#367A3C');
        } else {
          grad.addColorStop(0, shade > 0.5 ? '#265E31' : '#1F4F29');
          grad.addColorStop(0.62, shade > 0.5 ? '#3E8D42' : '#337A38');
          grad.addColorStop(1, shade > 0.65 ? '#78CB58' : '#5DAE49');
        }
        ctx.fillStyle = grad;

        ctx.beginPath();
        ctx.moveTo(-len * 0.35, 0);
        ctx.bezierCurveTo(-len * 0.1, -wid, len * 0.35, -wid * 0.75, len * 0.65, 0);
        ctx.bezierCurveTo(len * 0.35, wid * 0.75, -len * 0.1, wid, -len * 0.35, 0);
        ctx.closePath();
        ctx.fill();

        // Crisp midrib vein
        ctx.strokeStyle = 'rgba(182, 236, 134, 0.48)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-len * 0.3, 0);
        ctx.lineTo(len * 0.56, 0);
        ctx.stroke();

        ctx.restore();
      }
    }

    dilateTransparentBorders(ctx, size, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createWaterRippleNormalTexture(size = 256): THREE.DataTexture {
  const heights = new Float32Array(size * size);
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      heights[y * size + x] =
        Math.sin(twoPi * (u * 2 + v * 1)) * 0.30 +
        Math.cos(twoPi * (u * 3 - v * 2) + 0.8) * 0.22 +
        Math.sin(twoPi * (u * 5 + v * 4) + 1.9) * 0.17 +
        Math.cos(twoPi * (u * 1 - v * 6) + 2.4) * 0.13 +
        Math.sin(twoPi * (u * 7 - v * 3) + 0.3) * 0.10 +
        Math.cos(twoPi * (u * 11 + v * 9) + 1.1) * 0.08;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const strength = 3.2;

  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;

      const dX = (heights[y * size + xNext] - heights[y * size + xPrev]) * strength;
      const dY = (heights[yNext * size + x] - heights[yPrev * size + x]) * strength;

      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function getProceduralPbrTextures(kind: PbrSurfaceMaterialKind): PbrTextureSet {
  let cached = pbrCache.get(kind);
  if (!cached) {
    cached = generatePbrMaps1024(kind);
    pbrCache.set(kind, cached);
  }
  return cached;
}

export function getFoliageCardTexture(kind: FoliageCardKind): THREE.Texture {
  let cached = foliageCache.get(kind);
  if (!cached) {
    cached = generateFoliageCardTexture(kind);
    foliageCache.set(kind, cached);
  }
  return cached;
}

export function getWaterRippleNormalTexture(): THREE.Texture {
  if (!cachedWaterRippleTexture) {
    cachedWaterRippleTexture = createWaterRippleNormalTexture(256);
  }
  return cachedWaterRippleTexture;
}

export function disposeProceduralTextures(): void {
  for (const set of pbrCache.values()) {
    set.map.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
  }
  pbrCache.clear();

  for (const tex of foliageCache.values()) {
    tex.dispose();
  }
  foliageCache.clear();

  if (cachedWaterRippleTexture) {
    cachedWaterRippleTexture.dispose();
    cachedWaterRippleTexture = null;
  }

  for (const fb of fallbackTextures) {
    fb.dispose();
  }
  fallbackTextures.length = 0;
}
