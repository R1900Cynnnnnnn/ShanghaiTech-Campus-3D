import * as THREE from 'three';
import type { GlobalArtUniforms } from './CelMaterialFactory';

export interface AttachOutlineOptions {
  color?: string;
  width?: number;
  uniforms?: GlobalArtUniforms;
}

const OUTLINE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aSmoothNormal;
uniform float uOutlineWidth;
uniform vec2 uViewportSize;

void main() {
  vec3 n = length(aSmoothNormal) > 0.001 ? normalize(aSmoothNormal) : normalize(normal);

  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
    n = mat3(instanceMatrix) * n;
  #endif

  mvPos = modelViewMatrix * mvPos;
  vec4 clipPos = projectionMatrix * mvPos;

  vec3 clipNormal = mat3(projectionMatrix) * (normalMatrix * n);
  float distScale = clamp(clipPos.w * 0.08, 0.35, 1.8);
  vec2 safeViewport = max(uViewportSize, vec2(1.0));
  vec2 dir2D = length(clipNormal.xy) > 1e-5 ? normalize(clipNormal.xy) : vec2(0.0);

  vec2 offset = dir2D * (distScale * uOutlineWidth / safeViewport.y) * clipPos.w;
  offset.x *= safeViewport.y / safeViewport.x;
  clipPos.xy += offset;

  gl_Position = clipPos;
}
`;

const OUTLINE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uOutlineColor;

void main() {
  gl_FragColor = vec4(uOutlineColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Welds co-located vertex positions within 1e-4 m and stores averaged
 * unit normals in the `aSmoothNormal` vertex attribute so BackSide extrusion
 * never cracks along hard-edged bevels or split UV seams.
 */
export function computeSmoothNormals(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) {
    return geometry;
  }

  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const normAttr = geometry.getAttribute('normal');
  const count = posAttr.count;
  const smooth = new Float32Array(count * 3);

  const buckets = new Map<string, [number, number, number]>();
  const vertexKeys = new Array<string>(count);

  for (let i = 0; i < count; i++) {
    const qx = Math.round(posAttr.getX(i) * 1e4);
    const qy = Math.round(posAttr.getY(i) * 1e4);
    const qz = Math.round(posAttr.getZ(i) * 1e4);
    const key = `${qx},${qy},${qz}`;
    vertexKeys[i] = key;
    if (!buckets.has(key)) {
      buckets.set(key, [0, 0, 0]);
    }
  }

  const indexAttr = geometry.getIndex();
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(count / 3);

  const ax = new THREE.Vector3();
  const bx = new THREE.Vector3();
  const cx = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();

  if (triCount > 0) {
    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

      ax.fromBufferAttribute(posAttr, i0);
      bx.fromBufferAttribute(posAttr, i1);
      cx.fromBufferAttribute(posAttr, i2);

      ab.subVectors(bx, ax);
      ac.subVectors(cx, ax);
      // Area-weighted face normal avoids small-bevel-triangle bias
      faceNormal.crossVectors(ab, ac);

      const indices = [i0, i1, i2];
      for (let k = 0; k < 3; k++) {
        const acc = buckets.get(vertexKeys[indices[k]]);
        if (acc) {
          acc[0] += faceNormal.x;
          acc[1] += faceNormal.y;
          acc[2] += faceNormal.z;
        }
      }
    }
  } else if (normAttr) {
    for (let i = 0; i < count; i++) {
      const acc = buckets.get(vertexKeys[i]);
      if (acc) {
        acc[0] += normAttr.getX(i);
        acc[1] += normAttr.getY(i);
        acc[2] += normAttr.getZ(i);
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const acc = buckets.get(vertexKeys[i]);
    let nx = acc ? acc[0] : 0;
    let ny = acc ? acc[1] : 0;
    let nz = acc ? acc[2] : 0;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else if (normAttr) {
      nx = normAttr.getX(i);
      ny = normAttr.getY(i);
      nz = normAttr.getZ(i);
    } else {
      ny = 1;
    }
    smooth[i * 3] = nx;
    smooth[i * 3 + 1] = ny;
    smooth[i * 3 + 2] = nz;
  }

  geometry.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smooth, 3));
  return geometry;
}

/**
 * Creates and attaches a BackSide Inverted-Hull outline child mesh extruded along
 * `aSmoothNormal` with clip-space distance clamping.
 */
export function attachOutlineMesh(
  mesh: THREE.Mesh,
  opts: AttachOutlineOptions = {}
): THREE.Mesh {
  if (!mesh.geometry.getAttribute('aSmoothNormal')) {
    computeSmoothNormals(mesh.geometry);
  }

  const outlineColor = new THREE.Color(opts.color ?? '#2A1D28');
  const outlineWidth = opts.width ?? 2.6;
  const viewportUniform = opts.uniforms
    ? opts.uniforms.uViewportSize
    : { value: new THREE.Vector2(1280, 720) };

  const outlineMat = new THREE.ShaderMaterial({
    uniforms: {
      uOutlineColor: { value: outlineColor },
      uOutlineWidth: { value: outlineWidth },
      uViewportSize: viewportUniform,
    },
    vertexShader: OUTLINE_VERTEX_SHADER,
    fragmentShader: OUTLINE_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: true,
  });

  const outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
  outlineMesh.name = `${mesh.name || 'mesh'}_outline`;
  outlineMesh.castShadow = false;
  outlineMesh.receiveShadow = false;
  outlineMesh.frustumCulled = mesh.frustumCulled;
  outlineMesh.userData.skipGtao = true;
  // Prevent outline shell from intercepting Three.js raycasts
  outlineMesh.raycast = () => {};

  mesh.add(outlineMesh);
  return outlineMesh;
}
