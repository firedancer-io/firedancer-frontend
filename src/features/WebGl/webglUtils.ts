import * as THREE from "three";
import type { ContextHelpers } from "./useWebGlEventHandlers";
import { isWebgl2SupportedAtom } from "./atoms";
import { getDefaultStore } from "jotai";
import {
  RECT_ATTRIBUTE_NAME,
  RECT_COLOR_ATTRIBUTE,
  RECT_ITEM_SIZE,
  type InstanceColorAttribute,
} from "./const";

export type TsRange = [startTs: number, endTs: number];
export type NsTsRange = [startTs: bigint, endTs: bigint];
export type RgbColor = [r: number, g: number, b: number];

export type RectMesh = {
  mesh: THREE.Mesh;
  rectArray: Float32Array;
  colorArray: Float32Array;
  rectAttr: THREE.InstancedBufferAttribute;
  colorAttr: THREE.InstancedBufferAttribute;
  capacity: number;
  count: number;
  /** optionally store mesh positions relative to referenceX. This allows GPU to see small coordinates */
  referenceX: number | undefined;
};

// position: unit quad in [-0.5, 0.5]; rect: x, y (bottom left), w, h
export const rectWorldGlsl = /* glsl */ `
vec2 getRectWorld(vec2 position, vec4 rect) {
  return position * rect.zw + rect.xy + rect.zw * 0.5;
}
`;

const vertexShader = /* glsl */ `
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;

attribute vec2 position;
attribute vec4 instanceRect;  // x, y, w, h in world space
attribute vec3 instanceColor;

varying vec3 vColor;

${rectWorldGlsl}

void main() {
  vec2 world = getRectWorld(position, instanceRect);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  vColor = instanceColor;
}
`;

const fragmentShader = /* glsl */ `
precision mediump float;
uniform float uOpacity;
varying vec3 vColor;

void main() {
  gl_FragColor = vec4(vColor, uOpacity);
}
`;

const store = getDefaultStore();

export function createRenderer(
  setUpContextListeners: ContextHelpers["setUpContextListeners"],
  getWasContextLost: ContextHelpers["getWasContextLost"],
  antialias = true,
) {
  try {
    const renderer = new THREE.WebGLRenderer({ antialias, alpha: true });
    renderer.setClearColor(0x000000, 0);

    const clearContextListeners = setUpContextListeners(renderer.domElement);
    const cleanUpRenderer = () => {
      // If context was lost at some point, its GPU objects are already gone so skip objects disposal,
      // to prevent warnings e.g. WebGL: INVALID_OPERATION: delete: object does not belong to this context
      // Three doesn't restore GPU objects for restored contexts unless there's a render.
      // Remount on restore to reset the context listeners state
      if (!getWasContextLost()) {
        renderer.dispose();
      }

      // release currently live context (may be the restored one)
      // make sure context listeners are removed beforehand
      clearContextListeners();
      if (!renderer.getContext().isContextLost()) {
        renderer.forceContextLoss();
      }
    };

    return {
      renderer,
      cleanUpRenderer,
    };
  } catch {
    // context creation can still fail despite the probe (e.g. too many live
    // contexts, driver crash). Mark as unsupported to trigger fallback to canvas chart
    store.set(isWebgl2SupportedAtom, false);
  }
}

/**
 * Resources shared by all rect meshes of a single chart / renderer.
 * Compiled shaders / uploaded buffers are bound to a specific GL
 * context, so a fresh renderer (e.g. after a context loss) needs its own copy.
 */
export type RectResources = {
  unitQuad: THREE.BufferGeometry;
  rectMaterial: THREE.RawShaderMaterial;
};

// The visible range moved to a whole device px, so content pans without resampling
export function getWholePxRange(
  visibleRangeMs: TsRange,
  viewWidthPx: number,
): TsRange {
  if (!viewWidthPx) return visibleRangeMs;
  const windowSizeMs = visibleRangeMs[1] - visibleRangeMs[0];
  const msPerPx = windowSizeMs / viewWidthPx;
  const startMs = Math.round(visibleRangeMs[0] / msPerPx) * msPerPx;
  return [startMs, startMs + windowSizeMs];
}

export const fullscreenVertexShader = /* glsl */ `
  in vec2 position; // unit quad in [-0.5, 0.5]

  void main() {
    gl_Position = vec4(position * 2.0, 0.0, 1.0);
  }
`;

export function createUnitQuad() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]),
      2,
    ),
  );
  geometry.setIndex([0, 1, 2, 1, 3, 2]);
  geometry.boundingSphere = new THREE.Sphere();
  return geometry;
}

// a custom fragment shader gets uOpacity and vColor
export function createRectMaterial(
  opacity: number,
  customFragmentShader = fragmentShader,
  uniforms: Record<string, THREE.IUniform> = {},
) {
  return new THREE.RawShaderMaterial({
    vertexShader,
    fragmentShader: customFragmentShader,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpacity: { value: opacity },
      ...uniforms,
    },
  });
}

export function createRectResources(opacity = 1): RectResources {
  return {
    unitQuad: createUnitQuad(),
    rectMaterial: createRectMaterial(opacity),
  };
}

export function disposeRectResources(resources: RectResources) {
  resources.unitQuad.dispose();
  resources.rectMaterial.dispose();
}

export const DEFAULT_RECT_CAPACITY = 2 ** 10;

/**
 * Instanced mesh on the shared unit quad, with no instance attributes yet
 */
export function createInstancedQuadMesh(
  unitQuad: THREE.BufferGeometry,
  material: THREE.RawShaderMaterial,
) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = unitQuad.index;
  geometry.setAttribute("position", unitQuad.getAttribute("position"));
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Create a mesh to draw 2D rectangles
 */
export function createRectMesh(
  resources: RectResources,
  initialCapacity = DEFAULT_RECT_CAPACITY,
): RectMesh {
  const rectArray = new Float32Array(initialCapacity * RECT_ITEM_SIZE);
  const colorArray = new Float32Array(
    initialCapacity * RECT_COLOR_ATTRIBUTE.itemSize,
  );

  const mesh = createInstancedQuadMesh(
    resources.unitQuad,
    resources.rectMaterial,
  );
  const { geometry } = mesh;
  const rectAttr = setDynamicInstancedAttribute(
    geometry,
    RECT_ATTRIBUTE_NAME,
    rectArray,
    RECT_ITEM_SIZE,
  );
  const colorAttr = setDynamicInstancedAttribute(
    geometry,
    RECT_COLOR_ATTRIBUTE.name,
    colorArray,
    RECT_COLOR_ATTRIBUTE.itemSize,
  );

  return {
    mesh,
    rectArray,
    colorArray,
    rectAttr,
    colorAttr,
    capacity: initialCapacity,
    count: 0,
    referenceX: undefined,
  };
}

/**
 * Bump up capacity for rectangles as needed
 */
export function ensureRectCapacity(rectMesh: RectMesh, needed: number) {
  const grown = growRectInstances(
    rectMesh.mesh.geometry as THREE.InstancedBufferGeometry,
    rectMesh.rectArray,
    rectMesh.colorArray,
    RECT_COLOR_ATTRIBUTE,
    needed,
  );
  if (!grown) return;
  rectMesh.rectArray = grown.rectArray;
  rectMesh.colorArray = grown.colorArray;
  rectMesh.rectAttr = grown.rectAttr;
  rectMesh.colorAttr = grown.colorAttr;
  rectMesh.capacity = grown.capacity;
}

/**
 * Grows arrays until they fit and rebinds them on the geometry.
 * Returns undefined if no growth was needed.
 */
export function growRectInstances<C extends Float32Array | Uint8Array>(
  geometry: THREE.InstancedBufferGeometry,
  rectArray: Float32Array,
  colorArray: C,
  color: InstanceColorAttribute,
  needed: number,
) {
  const prevCapacity = rectArray.length / RECT_ITEM_SIZE;
  if (needed <= prevCapacity) return;
  let capacity = prevCapacity || needed;
  while (capacity < needed) capacity *= 2;

  disposeInstanceBuffers(geometry);
  const grownRectArray = growArray(rectArray, capacity * RECT_ITEM_SIZE);
  const grownColorArray = growArray(colorArray, capacity * color.itemSize);
  return {
    capacity,
    rectArray: grownRectArray,
    colorArray: grownColorArray,
    rectAttr: setDynamicInstancedAttribute(
      geometry,
      RECT_ATTRIBUTE_NAME,
      grownRectArray,
      RECT_ITEM_SIZE,
    ),
    colorAttr: setDynamicInstancedAttribute(
      geometry,
      color.name,
      grownColorArray,
      color.itemSize,
      color.isNormalized,
    ),
  };
}

/**
 * Clear replaced instance buffers by disposing them.
 * Detach the shared unit quad first so its buffers survive for the other meshes.
 */
export function disposeInstanceBuffers(
  geometry: THREE.InstancedBufferGeometry,
) {
  const { index } = geometry;
  const sharedAttributes = Object.entries(geometry.attributes).filter(
    ([, attribute]) => !("isInstancedBufferAttribute" in attribute),
  );
  geometry.setIndex(null);
  for (const [name] of sharedAttributes) geometry.deleteAttribute(name);
  geometry.dispose();
  geometry.setIndex(index);
  for (const [name, attribute] of sharedAttributes) {
    geometry.setAttribute(name, attribute);
  }
}

function growArray<T extends Float32Array | Uint8Array>(
  array: T,
  length: number,
): T {
  const grown = new (array.constructor as new (length: number) => T)(length);
  grown.set(array);
  return grown;
}

function setDynamicInstancedAttribute(
  geometry: THREE.InstancedBufferGeometry,
  name: string,
  array: Float32Array | Uint8Array,
  itemSize: number,
  isNormalized = false,
) {
  const attr = new THREE.InstancedBufferAttribute(
    array,
    itemSize,
    isNormalized,
  );
  attr.setUsage(THREE.DynamicDrawUsage);
  attr.onUpload(() => attr.clearUpdateRanges());
  geometry.setAttribute(name, attr);
  // recomputed for the new buffer, avoiding a new geometry
  // @ts-expect-error private field
  geometry._maxInstanceCount = undefined;
  return attr;
}

export function addRectangleToMesh(
  rectMesh: RectMesh,
  rectangleIdx: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RgbColor,
) {
  const ri = rectangleIdx * rectMesh.rectAttr.itemSize;
  rectMesh.rectArray[ri] = x;
  rectMesh.rectArray[ri + 1] = y;
  rectMesh.rectArray[ri + 2] = w;
  rectMesh.rectArray[ri + 3] = h;

  const ci = rectangleIdx * rectMesh.colorAttr.itemSize;
  rectMesh.colorArray[ci] = color[0];
  rectMesh.colorArray[ci + 1] = color[1];
  rectMesh.colorArray[ci + 2] = color[2];
}

export function updateRectMeshCounts(rectMesh: RectMesh, count: number) {
  rectMesh.count = count;
  (rectMesh.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount =
    count;
  // Only upload the used range. This works even if count was reduced, as long as
  // instanceCount is correctly set.
  rectMesh.rectAttr.clearUpdateRanges();
  rectMesh.colorAttr.clearUpdateRanges();
  if (count > 0) {
    rectMesh.rectAttr.addUpdateRange(0, count * rectMesh.rectAttr.itemSize);
    rectMesh.colorAttr.addUpdateRange(0, count * rectMesh.colorAttr.itemSize);
  }
  rectMesh.rectAttr.needsUpdate = true;
  rectMesh.colorAttr.needsUpdate = true;
}

/**
 * Mark a specific range as updated
 */
export function updateMeshRange(
  rectMesh: RectMesh,
  idxRange: [number, number],
) {
  const startIdx = idxRange[0];
  const endIdx = Math.min(rectMesh.count - 1, idxRange[1]);
  const instanceCount = endIdx - startIdx + 1;
  if (instanceCount <= 0) return;

  rectMesh.rectAttr.clearUpdateRanges();
  rectMesh.rectAttr.addUpdateRange(
    startIdx * RECT_ITEM_SIZE,
    instanceCount * RECT_ITEM_SIZE,
  );
  rectMesh.rectAttr.needsUpdate = true;

  rectMesh.colorAttr.clearUpdateRanges();
  rectMesh.colorAttr.addUpdateRange(
    startIdx * RECT_COLOR_ATTRIBUTE.itemSize,
    instanceCount * RECT_COLOR_ATTRIBUTE.itemSize,
  );
  rectMesh.colorAttr.needsUpdate = true;
}

const tmpBufferSize = new THREE.Vector2();

/**
 * Each range's [startPx, endPx) in drawing buffer px, skipping ranges out of
 * view
 */
export function getRangesPx(
  visibleRange: TsRange,
  rangesMs: TsRange[],
  widthPx: number,
): TsRange[] {
  const pxPerMs = widthPx / (visibleRange[1] - visibleRange[0]);
  const rangesPx: TsRange[] = [];
  for (const [startMs, endMs] of rangesMs) {
    const startPx = Math.max(
      0,
      Math.round((startMs - visibleRange[0]) * pxPerMs),
    );
    const endPx = Math.min(
      widthPx,
      Math.round((endMs - visibleRange[0]) * pxPerMs),
    );
    if (endPx > startPx) rangesPx.push([startPx, endPx]);
  }
  return rangesPx;
}

/**
 * Scissor the canvas to each drawing buffer px range and draw in it
 */
export function drawInRangesPx(
  renderer: THREE.WebGLRenderer,
  rangesPx: TsRange[],
  draw: () => void,
) {
  const { y: heightPx } = renderer.getDrawingBufferSize(tmpBufferSize);
  const pixelRatio = renderer.getPixelRatio();
  const toCssPx = (px: number) => (px + 0.25) / pixelRatio;

  renderer.setScissorTest(true);
  for (const [startPx, endPx] of rangesPx) {
    renderer.setScissor(
      toCssPx(startPx),
      0,
      toCssPx(endPx - startPx),
      toCssPx(heightPx),
    );
    draw();
  }
  renderer.setScissorTest(false);
}

/**
 * Render the base scene unclipped, then the overlay scene within its x ranges
 * over it. Use the scene with the most draw calls as the base.
 */
export function renderInRanges(
  renderer: THREE.WebGLRenderer,
  visibleRange: TsRange,
  base: { scene: THREE.Scene; camera: THREE.Camera },
  overlay: { scene: THREE.Scene; camera: THREE.Camera; rangesMs: TsRange[] },
) {
  const { x: widthPx } = renderer.getDrawingBufferSize(tmpBufferSize);
  const rangesPx = getRangesPx(visibleRange, overlay.rangesMs, widthPx);

  renderer.render(base.scene, base.camera);

  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  drawInRangesPx(renderer, rangesPx, () => {
    // clear is scissored too, so only this range's base is cleared
    renderer.clear();
    renderer.render(overlay.scene, overlay.camera);
  });
  renderer.autoClear = autoClear;
}

/** Format a JS number as a GLSL float literal (integers need a trailing `.0`). */
export function glslFloat(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : `${value}`;
}
