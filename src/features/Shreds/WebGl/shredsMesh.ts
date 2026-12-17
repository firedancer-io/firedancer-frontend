import * as THREE from "three";
import type { DrawableSlot } from "../chartUtils";
import { SHREDS_PER_FEC_SET } from "../const";
import { SHRED_EVENT_TYPES_COUNT } from "../../../api/entities";
import {
  createInstancedQuadMesh,
  createRectMesh,
  createUnitQuad,
  disposeInstanceBuffers,
  glslFloat,
  growRectInstances,
  rectWorldGlsl,
  type RectMesh,
  type TsRange,
} from "../../WebGl/webglUtils";
import {
  RECT_ATTRIBUTE_NAME,
  RECT_COLOR_ATTRIBUTE,
  RECT_ITEM_SIZE,
  type InstanceColorAttribute,
} from "../../WebGl/const";
import {
  drawSingleSlotShreds,
  getShredRowHeight,
  updateCameraXRange,
  updateCameraYRange,
} from "./drawUtils";
import { SHREDS_OPACITY } from "./const";
import { slotsPerLeader } from "../../../consts";
import { shredHoverHighlightColor } from "../../../colors";
import { convertToWebGlColor } from "../../WebGl/color";
import type { HoveredShred } from "../hoveredShred";
import {
  getRelativeHighlightSlot,
  NO_SLOT,
  slotHighlightGlsl,
  type SlotHighlight,
} from "../../Replay/slotHighlight";

const HOVERED_SHRED_RGB = convertToWebGlColor(shredHoverHighlightColor);

const SHRED_SLOTS_PER_MESH = slotsPerLeader;
const FEC_SLOTS_PER_MESH = slotsPerLeader * 8;

const SELECTED_RENDER_ORDER = 1e15; // render above regular shreds

const EDGE_WIDTH_PX = 1;

const CULL_VISIBLE_FRAC = 0.01;

// Float32 rounds a value to within this fraction of itself.
const FLOAT32_RELATIVE_PRECISION = 2 ** -24;
const MAX_ROUNDING_ERROR_PX = 0.25;
// The stored x and the mesh offset each round once.
const ROUNDINGS_PER_POSITION = 2;

// left over after a draw: ~12 full shred groups; GPU copies take as much again
const MAX_POOLED_INSTANCE_BYTES = 4 * 1024 * 1024;

const AVG_SHREDS_PER_SLOT = 700;
// exclude completion event; add edge per shred
const INITIAL_SHRED_SLOT_CAPACITY =
  AVG_SHREDS_PER_SLOT * (SHRED_EVENT_TYPES_COUNT - 1) + AVG_SHREDS_PER_SLOT;
const INITIAL_FEC_SLOT_CAPACITY = Math.round(
  INITIAL_SHRED_SLOT_CAPACITY / SHREDS_PER_FEC_SET,
);

const vertexShader = /* glsl */ `
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;
uniform float uCanvasElWidthPx;
uniform float uShredOpacity;
uniform float uEdgeOpacity;
uniform float uMeshFirstSlot;
uniform float uDrawnSlotMask[${FEC_SLOTS_PER_MESH}];
uniform float uHoveredShredSlot;
uniform float uHoveredShredY;

attribute vec2 position;
attribute vec4 instanceRect;  // x, y, w, h; w = -px width for an edge mark
attribute vec4 instanceColorSlot;  // rgb, slot index in mesh (normalized bytes)

varying vec3 vColor;
varying float vOpacity;

${rectWorldGlsl}
${slotHighlightGlsl}

const vec3 HOVERED_SHRED_COLOR = vec3(${HOVERED_SHRED_RGB.map(glslFloat).join(", ")});

void main() {
  // per vertex, not interpolated, so float precision holds
  float slotIdx = floor(instanceColorSlot.a * 255.0 + 0.5);
  // Slots that left the input stay in the geometry, and the selected mesh draws the
  // selected slot on top.
  if (uDrawnSlotMask[int(slotIdx)] == 0.0) {
    // clipped whole, so its varyings are never read
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    return;
  }

  mat4 mvp = projectionMatrix * modelViewMatrix;
  bool isEdgeMark = instanceRect.z < 0.0;
  if (isEdgeMark) {
    // snapped to a whole px with a fixed width, so it doesn't shimmer when panning
    float yWorld = instanceRect.y + (position.y + 0.5) * instanceRect.w;
    vec4 clip = mvp * vec4(instanceRect.x, yWorld, 0.0, 1.0);
    float leftPx = floor((clip.x + 1.0) * 0.5 * uCanvasElWidthPx + 0.5);
    float px = position.x < 0.0 ? leftPx : leftPx - instanceRect.z;
    clip.x = px / uCanvasElWidthPx * 2.0 - 1.0;
    gl_Position = clip;
    vOpacity = uEdgeOpacity;
  } else {
    gl_Position = mvp * vec4(getRectWorld(position, instanceRect), 0.0, 1.0);
    vOpacity = uShredOpacity;
  }
  float slot = uMeshFirstSlot + slotIdx;
  vColor = highlightSlot(instanceColorSlot.rgb, slot);

  // later slots still composite above the hovered shred
  if (
    !isEdgeMark &&
    isSameSlot(slot, uHoveredShredSlot) &&
    abs(instanceRect.y - uHoveredShredY) < 0.5
  ) {
    // blend white tint over the shred, both at shred opacity
    float clearFrac = 1.0 - uShredOpacity;
    vOpacity = 1.0 - clearFrac * clearFrac;
    vColor = uShredOpacity * (HOVERED_SHRED_COLOR + clearFrac * vColor) / vOpacity;
  }
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vOpacity;
void main() {
  gl_FragColor = vec4(vColor, vOpacity);
}
`;

export const SHREDS_COLOR_SLOT_ATTRIBUTE: InstanceColorAttribute = {
  name: "instanceColorSlot",
  itemSize: 4,
  isNormalized: true,
};

interface MeshSlot {
  slotNumber: number;
  slotIdx: number;
  isFec: boolean;
  isSkipped: boolean;
  isComplete: boolean;
  // false once the slot leaves the input, while its instances stay in the geometry
  isDrawn: boolean;
  minX: number;
  maxX: number;
  // to drop trailing slots without a rewrite
  endInstanceIdx: number;
}

function toMeshSlot(
  { slotNumber, isFec, skipped, slot }: DrawableSlot,
  slotIdx: number,
): MeshSlot {
  return {
    slotNumber,
    slotIdx,
    isFec,
    isSkipped: skipped,
    isComplete: slot.completionTsDelta != null,
    isDrawn: true,
    minX: Infinity,
    maxX: -Infinity,
    endInstanceIdx: 0,
  };
}

interface ShredsMesh {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  orderedSlots: MeshSlot[];
  slotIdxBase: number;
  drawnSlotMask: Float32Array;
  referenceX: number;
  // relative to referenceX
  drawnMinX: number;
  drawnMaxX: number;
}

export interface ShredsMeshes {
  material: THREE.RawShaderMaterial;
  unitQuad: THREE.BufferGeometry;
  batchesByKey: Map<number, ShredsMesh>;
  singlesBySlot: Map<number, ShredsMesh>;
  selectedMesh: ShredsMesh | undefined;
  drawnSelectedSlotNumber: number | undefined;
  drawnRootSlot: number | undefined;
  availableMeshes: ShredsMesh[];
  availableMeshesBytes: number;
  lastVisibleTsRange: TsRange;

  tempSlotRectMesh: RectMesh;
  tempEdgeRectMesh: RectMesh;
}

/**
 * Owned by the renderer, which passes them in on each call.
 */
export interface ShredsRenderResources {
  shredsMeshes: ShredsMeshes;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  highlight: SlotHighlight;
}

export function createShredsMeshes(
  highlightUniforms: SlotHighlight["uniforms"],
): ShredsMeshes {
  const unitQuad = createUnitQuad();
  const material = new THREE.RawShaderMaterial({
    vertexShader,
    fragmentShader,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...highlightUniforms,
      uCanvasElWidthPx: { value: 1 },
      uShredOpacity: { value: SHREDS_OPACITY },
      uEdgeOpacity: { value: 1 },
      uMeshFirstSlot: { value: 0 },
      uDrawnSlotMask: { value: new Float32Array(FEC_SLOTS_PER_MESH) },
      uHoveredShredSlot: { value: NO_SLOT },
      uHoveredShredY: { value: 0 },
    },
  });
  const scratchResources = { unitQuad, rectMaterial: material };
  return {
    material,
    unitQuad,
    batchesByKey: new Map(),
    singlesBySlot: new Map(),
    selectedMesh: undefined,
    drawnSelectedSlotNumber: undefined,
    drawnRootSlot: undefined,
    availableMeshes: [],
    availableMeshesBytes: 0,
    lastVisibleTsRange: [NaN, NaN],
    tempSlotRectMesh: createRectMesh(scratchResources),
    tempEdgeRectMesh: createRectMesh(scratchResources),
  };
}

function forEachMeshInScene(
  shredsMeshes: ShredsMeshes,
  fn: (shredsMesh: ShredsMesh) => void,
) {
  shredsMeshes.batchesByKey.forEach(fn);
  shredsMeshes.singlesBySlot.forEach(fn);
  if (shredsMeshes.selectedMesh) fn(shredsMeshes.selectedMesh);
}

export function disposeShredsMeshes(shredsMeshes: ShredsMeshes) {
  const disposeGeometry = (shredsMesh: ShredsMesh) =>
    shredsMesh.mesh.geometry.dispose();
  forEachMeshInScene(shredsMeshes, disposeGeometry);
  shredsMeshes.availableMeshes.forEach(disposeGeometry);
  shredsMeshes.tempSlotRectMesh.mesh.geometry.dispose();
  shredsMeshes.tempEdgeRectMesh.mesh.geometry.dispose();
  shredsMeshes.unitQuad.dispose();
  shredsMeshes.material.dispose();
}

// Helps size edge markers
export function setCanvasElWidth(
  shredsMeshes: ShredsMeshes,
  canvasElWidthPx: number,
) {
  if (canvasElWidthPx > 0)
    shredsMeshes.material.uniforms.uCanvasElWidthPx.value = canvasElWidthPx;
}

function getSlotsPerMesh(isFec: boolean) {
  return isFec ? FEC_SLOTS_PER_MESH : SHRED_SLOTS_PER_MESH;
}

function getBucketStartSlot(slotNumber: number, isFec: boolean) {
  const slotsPerMesh = getSlotsPerMesh(isFec);
  return Math.floor(slotNumber / slotsPerMesh) * slotsPerMesh;
}

// Both granularities can have a batch starting at the same slot.
function getBatchKey(slotNumber: number, isFec: boolean) {
  return getBucketStartSlot(slotNumber, isFec) * 2 + (isFec ? 1 : 0);
}

/**
 * Max count if all later slots are appended
 */
function getMaxBucketSlotsCount({
  slotNumber: minSlotNumber,
  isFec,
}: DrawableSlot) {
  const slotsPerMesh = getSlotsPerMesh(isFec);
  return slotsPerMesh - (minSlotNumber % slotsPerMesh);
}

function isSettled(
  slotNumber: number,
  isSkipped: boolean,
  isComplete: boolean,
  rootSlot: number | undefined,
) {
  return (
    rootSlot !== undefined &&
    slotNumber <= rootSlot &&
    // completion event may be delayed
    (isSkipped || isComplete)
  );
}

/**
 * A selected slot alone in its mesh raises that mesh. Otherwise its group hides it and
 * the selected mesh draws a copy on top.
 */
type SelectedSlotAction = "raise" | "copy";

/**
 * Each bucket batches its settled slots up to the first break (an unsettled slot, or a
 * slot at the other granularity). All later slots in that bucket draw as singles.
 * E.g. with slots 1000-1003 in one bucket, where 1001 is unsettled:
 *   batch for the bucket: [1000], singles: 1001, 1002, 1003.
 * The selected slot stays where it is, and the selected mesh draws it on top.
 */
function categorizeSlots(
  sortedSlots: DrawableSlot[],
  selectedSlot: number | undefined,
  rootSlot: number | undefined,
) {
  const batchSlotsByKey = new Map<number, DrawableSlot[]>();
  const singleSlotsBySlot = new Map<number, DrawableSlot[]>();
  let selectedDrawSlot: DrawableSlot | undefined;
  let selectedGroup: DrawableSlot[] | undefined;
  // the batch the previous slot joined, which the next slot can extend
  let openBatch: DrawableSlot[] | undefined;
  let openBatchKey: number | undefined;
  let prevSlotNumber: number | undefined;
  for (const drawSlot of sortedSlots) {
    const { slotNumber, isFec } = drawSlot;
    let batch: DrawableSlot[] | undefined;
    let batchKey: number | undefined;
    if (
      isSettled(
        slotNumber,
        drawSlot.skipped,
        drawSlot.slot.completionTsDelta != null,
        rootSlot,
      )
    ) {
      const key = getBatchKey(slotNumber, isFec);
      if (openBatch && openBatchKey === key) {
        batch = openBatch;
        batch.push(drawSlot);
      } else if (
        // no earlier slot in this bucket broke it
        prevSlotNumber === undefined ||
        prevSlotNumber < getBucketStartSlot(slotNumber, isFec)
      ) {
        batch = [drawSlot];
        batchSlotsByKey.set(key, batch);
      }
      if (batch) batchKey = key;
    }
    openBatch = batch;
    openBatchKey = batchKey;
    const group = batch ?? [drawSlot];
    if (!batch) singleSlotsBySlot.set(slotNumber, group);
    if (slotNumber === selectedSlot) {
      selectedDrawSlot = drawSlot;
      selectedGroup = group;
    }
    prevSlotNumber = slotNumber;
  }
  let selectedSlotAction: SelectedSlotAction | undefined;
  if (selectedGroup) {
    selectedSlotAction = selectedGroup.length === 1 ? "raise" : "copy";
  }
  return {
    batchSlotsByKey,
    singleSlotsBySlot,
    selectedDrawSlot,
    selectedSlotAction,
  };
}

function createShredsMesh(
  shredsMeshes: ShredsMeshes,
  highlight: SlotHighlight,
  instanceCapacity: number,
): ShredsMesh {
  const { unitQuad, material } = shredsMeshes;
  const mesh = createInstancedQuadMesh(unitQuad, material);
  const shredsMesh: ShredsMesh = {
    mesh,
    orderedSlots: [],
    slotIdxBase: 0,
    drawnSlotMask: new Float32Array(FEC_SLOTS_PER_MESH),
    referenceX: 0,
    drawnMinX: Infinity,
    drawnMaxX: -Infinity,
  };

  growRectInstances(
    mesh.geometry,
    new Float32Array(0),
    new Uint8Array(0),
    SHREDS_COLOR_SLOT_ATTRIBUTE,
    instanceCapacity,
  );

  mesh.onBeforeRender = () => {
    const { uniforms } = material;
    uniforms.uMeshFirstSlot.value = getRelativeHighlightSlot(
      highlight,
      shredsMesh.slotIdxBase,
    );
    uniforms.uDrawnSlotMask.value = shredsMesh.drawnSlotMask;
    material.uniformsNeedUpdate = true;
  };
  return shredsMesh;
}

function getRectArray({ mesh }: ShredsMesh) {
  return mesh.geometry.getAttribute(RECT_ATTRIBUTE_NAME).array as Float32Array;
}

function getColorSlotArray({ mesh }: ShredsMesh) {
  return mesh.geometry.getAttribute(SHREDS_COLOR_SLOT_ATTRIBUTE.name)
    .array as Uint8Array;
}

function getInstanceBytes(shredsMesh: ShredsMesh) {
  return (
    getRectArray(shredsMesh).byteLength +
    getColorSlotArray(shredsMesh).byteLength
  );
}

function ensureShredsMeshCapacity(shredsMesh: ShredsMesh, needed: number) {
  growRectInstances(
    shredsMesh.mesh.geometry,
    getRectArray(shredsMesh),
    getColorSlotArray(shredsMesh),
    SHREDS_COLOR_SLOT_ATTRIBUTE,
    needed,
  );
}

// writes always run to the end, so pending ranges merge into one
function uploadShredsMesh(shredsMesh: ShredsMesh, fromIdx: number) {
  const { geometry } = shredsMesh.mesh;
  const count = geometry.instanceCount;
  for (const name of [RECT_ATTRIBUTE_NAME, SHREDS_COLOR_SLOT_ATTRIBUTE.name]) {
    const attr = geometry.getAttribute(name) as THREE.InstancedBufferAttribute;
    if (count > fromIdx) {
      const fromOffset = fromIdx * attr.itemSize;
      const start = Math.min(
        fromOffset,
        attr.updateRanges[0]?.start ?? fromOffset,
      );
      attr.clearUpdateRanges();
      attr.addUpdateRange(start, count * attr.itemSize - start);
      attr.needsUpdate = true;
    } else if (fromIdx === 0) {
      // a rewrite that leaves nothing to draw has nothing left to upload
      attr.clearUpdateRanges();
    }
  }
}

function appendFromTempMesh(
  shredsMesh: ShredsMesh,
  meshSlot: MeshSlot,
  tempMesh: RectMesh,
  slotIdx: number,
  isEdge: boolean,
) {
  const { geometry } = shredsMesh.mesh;
  const start = geometry.instanceCount;
  const end = start + tempMesh.count;

  const rectArray = getRectArray(shredsMesh);
  const colorSlotArray = getColorSlotArray(shredsMesh);
  rectArray.set(
    tempMesh.rectArray.subarray(0, tempMesh.count * RECT_ITEM_SIZE),
    start * RECT_ITEM_SIZE,
  );

  const { colorArray, rectArray: tempRectArray } = tempMesh;
  let { minX, maxX } = meshSlot;
  for (let i = 0; i < tempMesh.count; i++) {
    // float rgb to bytes, plus the slot index
    const to = (start + i) * SHREDS_COLOR_SLOT_ATTRIBUTE.itemSize;
    const from = i * RECT_COLOR_ATTRIBUTE.itemSize;
    colorSlotArray[to] = Math.round(colorArray[from] * 255);
    colorSlotArray[to + 1] = Math.round(colorArray[from + 1] * 255);
    colorSlotArray[to + 2] = Math.round(colorArray[from + 2] * 255);
    colorSlotArray[to + 3] = slotIdx;

    if (isEdge) {
      // Negative to distinguish from regular rects. Edge marks sit at the left
      // end of their row's bars, so they never widen the slot's bounds.
      rectArray[(start + i) * RECT_ITEM_SIZE + 2] = -EDGE_WIDTH_PX;
    } else {
      const x = tempRectArray[i * RECT_ITEM_SIZE];
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x + tempRectArray[i * RECT_ITEM_SIZE + 2]);
    }
  }
  meshSlot.minX = minX;
  meshSlot.maxX = maxX;
  geometry.instanceCount = end;
}

function updateDrawnXRange(shredsMesh: ShredsMesh) {
  shredsMesh.drawnMinX = Infinity;
  shredsMesh.drawnMaxX = -Infinity;
  for (const { isDrawn, minX, maxX } of shredsMesh.orderedSlots) {
    if (!isDrawn) continue;
    shredsMesh.drawnMinX = Math.min(shredsMesh.drawnMinX, minX);
    shredsMesh.drawnMaxX = Math.max(shredsMesh.drawnMaxX, maxX);
  }
}

/** Returns whether the mask changed */
function updateDrawnSlotMask(
  { orderedSlots, drawnSlotMask }: ShredsMesh,
  hiddenSlotNumber: number | undefined,
): boolean {
  let isChanged = false;
  for (const { slotIdx, slotNumber, isDrawn } of orderedSlots) {
    const value = isDrawn && slotNumber !== hiddenSlotNumber ? 1 : 0;
    if (drawnSlotMask[slotIdx] !== value) {
      drawnSlotMask[slotIdx] = value;
      isChanged = true;
    }
  }
  return isChanged;
}

function isSameMeshSlot(meshSlot: MeshSlot, drawSlot: DrawableSlot) {
  return (
    meshSlot.slotNumber === drawSlot.slotNumber &&
    meshSlot.isFec === drawSlot.isFec &&
    meshSlot.isSkipped === drawSlot.skipped
  );
}

function resetMeshContents(shredsMesh: ShredsMesh) {
  shredsMesh.orderedSlots = [];
  shredsMesh.mesh.geometry.instanceCount = 0;
  shredsMesh.drawnMinX = Infinity;
  shredsMesh.drawnMaxX = -Infinity;
}

function truncateSlots(shredsMesh: ShredsMesh, slotCount: number) {
  const { orderedSlots } = shredsMesh;
  orderedSlots.length = slotCount;
  shredsMesh.mesh.geometry.instanceCount =
    orderedSlots[slotCount - 1].endInstanceIdx;
}

function releaseMesh(
  mesh: ShredsMesh,
  scene: THREE.Scene,
  shredsMeshes: ShredsMeshes,
) {
  scene.remove(mesh.mesh);
  resetMeshContents(mesh);
  shredsMeshes.availableMeshesBytes += getInstanceBytes(mesh);
  shredsMeshes.availableMeshes.push(mesh);
}

/**
 * Run after a draw, so meshes released by a jump or zoom are reused first.
 * Disposes the oldest releases first so panning can reuse recent ones.
 */
function trimAvailableMeshes(shredsMeshes: ShredsMeshes) {
  const { availableMeshes } = shredsMeshes;
  let evictedCount = 0;
  while (
    shredsMeshes.availableMeshesBytes > MAX_POOLED_INSTANCE_BYTES &&
    evictedCount < availableMeshes.length
  ) {
    const mesh = availableMeshes[evictedCount++];
    shredsMeshes.availableMeshesBytes -= getInstanceBytes(mesh);
    disposeInstanceBuffers(mesh.mesh.geometry);
  }
  if (evictedCount) availableMeshes.splice(0, evictedCount);
}

export function clearShredsMeshes({
  shredsMeshes,
  scene,
}: ShredsRenderResources) {
  forEachMeshInScene(shredsMeshes, (shredsMesh) =>
    releaseMesh(shredsMesh, scene, shredsMeshes),
  );
  shredsMeshes.batchesByKey.clear();
  shredsMeshes.singlesBySlot.clear();
  shredsMeshes.selectedMesh = undefined;
  shredsMeshes.drawnSelectedSlotNumber = undefined;
  trimAvailableMeshes(shredsMeshes);
}

interface WriteArgs {
  resources: ShredsRenderResources;
  isSlotDirty: (slotNumber: number) => boolean;
  getIncompleteRightEdge: (drawSlot: DrawableSlot) => number;
  cameraReferenceMs: number;
  maxReferenceDriftMs: number;
}

function acquireShredsMesh(
  shredsMeshes: ShredsMeshes,
  { resources: { scene, highlight } }: WriteArgs,
  isFec: boolean,
  slotCount: number,
) {
  const slotCapacity = isFec
    ? INITIAL_FEC_SLOT_CAPACITY
    : INITIAL_SHRED_SLOT_CAPACITY;
  const instanceCapacity = slotCapacity * slotCount;
  const shredsMesh =
    takeBestFitMesh(shredsMeshes, instanceCapacity) ??
    createShredsMesh(shredsMeshes, highlight, instanceCapacity);
  scene.add(shredsMesh.mesh);
  return shredsMesh;
}

/**
 * The smallest pooled mesh that already fits, so reuse never grows a mesh:
 * growing replaces its buffers, and three.js only frees them on dispose
 */
function takeBestFitMesh(shredsMeshes: ShredsMeshes, instanceCapacity: number) {
  const { availableMeshes } = shredsMeshes;
  let bestIdx = -1;
  let bestCapacity = Infinity;
  for (let i = 0; i < availableMeshes.length; i++) {
    const capacity = getRectArray(availableMeshes[i]).length / RECT_ITEM_SIZE;
    if (capacity >= instanceCapacity && capacity < bestCapacity) {
      bestIdx = i;
      bestCapacity = capacity;
      if (capacity === instanceCapacity) break;
    }
  }
  if (bestIdx === -1) return;

  // keeps release order for trimming
  const [bestMesh] = availableMeshes.splice(bestIdx, 1);
  shredsMeshes.availableMeshesBytes -= getInstanceBytes(bestMesh);
  return bestMesh;
}

/**
 * Keeps unchanged slots and appends the rest. Slots no longer in `updatedSlots` stay in
 * the geometry but stop drawing, until truncated by a write before them.
 * Returns whether anything changed.
 */
function writeIfChanged(
  shredsMeshes: ShredsMeshes,
  shredsMesh: ShredsMesh,
  updatedSlots: DrawableSlot[],
  { isSlotDirty, getIncompleteRightEdge, maxReferenceDriftMs }: WriteArgs,
  slotIdxBase: number,
  rewriteReferenceX: number,
) {
  const { orderedSlots } = shredsMesh;
  let isChanged = false;
  let keptSlotCount = 0;
  let writeFromIdx = 0;
  for (; keptSlotCount < orderedSlots.length; keptSlotCount++) {
    const meshSlot = orderedSlots[keptSlotCount];
    const updatedSlot = updatedSlots[writeFromIdx] as DrawableSlot | undefined;
    const isDrawn = meshSlot.slotNumber === updatedSlot?.slotNumber;
    if (isDrawn) {
      if (
        // dirty flags only cover drawn slots
        !meshSlot.isDrawn ||
        !isSameMeshSlot(meshSlot, updatedSlot) ||
        isSlotDirty(updatedSlot.slotNumber)
      ) {
        break;
      }
      writeFromIdx++;
    } else if (updatedSlot && updatedSlot.slotNumber < meshSlot.slotNumber) {
      // instances draw in slot order
      break;
    }
    if (meshSlot.isDrawn !== isDrawn) {
      meshSlot.isDrawn = isDrawn;
      isChanged = true;
    }
  }

  if (writeFromIdx < updatedSlots.length) {
    // Slots appended against a distant reference would round off by visible pixels
    // at this zoom.
    if (
      Math.abs(shredsMesh.referenceX - rewriteReferenceX) > maxReferenceDriftMs
    ) {
      writeFromIdx = 0;
    }
    if (writeFromIdx === 0) {
      resetMeshContents(shredsMesh);
      shredsMesh.slotIdxBase = slotIdxBase;
      shredsMesh.referenceX = rewriteReferenceX;
    } else if (keptSlotCount < orderedSlots.length) {
      truncateSlots(shredsMesh, keptSlotCount);
    }
    appendSlots(
      shredsMeshes,
      shredsMesh,
      updatedSlots,
      writeFromIdx,
      getIncompleteRightEdge,
    );
    isChanged = true;
  }
  if (isChanged) updateDrawnXRange(shredsMesh);
  return isChanged;
}

function appendSlots(
  { tempSlotRectMesh, tempEdgeRectMesh }: ShredsMeshes,
  shredsMesh: ShredsMesh,
  updatedSlots: DrawableSlot[],
  fromIdx: number,
  getIncompleteRightEdge: WriteArgs["getIncompleteRightEdge"],
) {
  const { geometry } = shredsMesh.mesh;
  const uploadStartIdx = geometry.instanceCount;
  for (let i = fromIdx; i < updatedSlots.length; i++) {
    const updatedSlot = updatedSlots[i];
    const { slot, slotNumber, isFec, skipped } = updatedSlot;
    drawSingleSlotShreds(
      slot,
      skipped,
      tempSlotRectMesh,
      getIncompleteRightEdge(updatedSlot),
      getShredRowHeight(isFec),
      // appends preserve the mesh reference
      shredsMesh.referenceX,
      tempEdgeRectMesh,
    );

    const slotIdx = slotNumber - shredsMesh.slotIdxBase;
    const meshSlot = toMeshSlot(updatedSlot, slotIdx);
    ensureShredsMeshCapacity(
      shredsMesh,
      geometry.instanceCount + tempSlotRectMesh.count + tempEdgeRectMesh.count,
    );
    appendFromTempMesh(shredsMesh, meshSlot, tempSlotRectMesh, slotIdx, false);
    appendFromTempMesh(shredsMesh, meshSlot, tempEdgeRectMesh, slotIdx, true);
    meshSlot.endInstanceIdx = geometry.instanceCount;
    shredsMesh.orderedSlots.push(meshSlot);
  }
  uploadShredsMesh(shredsMesh, uploadStartIdx);
}

/** Returns whether the scene changed */
function releaseUndrawnMeshes(
  shredsMeshes: ShredsMeshes,
  mutableMeshByKey: Map<number, ShredsMesh>,
  updatedSlotsByKey: Map<number, DrawableSlot[]>,
  scene: THREE.Scene,
) {
  let isChanged = false;
  for (const [key, shredsMesh] of mutableMeshByKey) {
    if (updatedSlotsByKey.has(key)) continue;
    mutableMeshByKey.delete(key);
    releaseMesh(shredsMesh, scene, shredsMeshes);
    isChanged = true;
  }
  return isChanged;
}

function syncMeshes(
  shredsMeshes: ShredsMeshes,
  mutableMeshByKey: Map<number, ShredsMesh>,
  updatedSlotsByKey: Map<number, DrawableSlot[]>,
  isSingleSlot: boolean,
  selectedSlotNumber: number | undefined,
  selectedSlotAction: SelectedSlotAction | undefined,
  writeArgs: WriteArgs,
) {
  const hiddenSlotNumber =
    selectedSlotAction === "copy" ? selectedSlotNumber : undefined;
  let isChanged = false;
  for (const [key, updatedSlots] of updatedSlotsByKey) {
    const { slotNumber, isFec } = updatedSlots[0];
    let mesh = mutableMeshByKey.get(key);
    if (!mesh) {
      mesh = acquireShredsMesh(
        shredsMeshes,
        writeArgs,
        isFec,
        isSingleSlot ? 1 : getMaxBucketSlotsCount(updatedSlots[0]),
      );
      mutableMeshByKey.set(key, mesh);
    }
    const isRaised =
      selectedSlotAction === "raise" && slotNumber === selectedSlotNumber;
    const renderOrder = getDrawOrder(slotNumber, isRaised);
    if (mesh.mesh.renderOrder !== renderOrder) {
      mesh.mesh.renderOrder = renderOrder;
      isChanged = true;
    }
    isChanged =
      writeIfChanged(
        shredsMeshes,
        mesh,
        updatedSlots,
        writeArgs,
        isSingleSlot ? slotNumber : getBucketStartSlot(slotNumber, isFec),
        writeArgs.cameraReferenceMs,
      ) || isChanged;
    isChanged = updateDrawnSlotMask(mesh, hiddenSlotNumber) || isChanged;
  }
  return isChanged;
}

/** Returns whether the scene changed */
function syncSelectedMesh(
  shredsMeshes: ShredsMeshes,
  selectedCopySlot: DrawableSlot | undefined,
  writeArgs: WriteArgs,
) {
  if (!selectedCopySlot) return false;

  let { selectedMesh } = shredsMeshes;
  selectedMesh ??= acquireShredsMesh(
    shredsMeshes,
    writeArgs,
    selectedCopySlot.isFec,
    1,
  );
  shredsMeshes.selectedMesh = selectedMesh;
  const { slotNumber, isFec } = selectedCopySlot;
  selectedMesh.mesh.renderOrder = getDrawOrder(slotNumber, true);

  // only copy a batch's slots. Raise singles
  const groupReferenceX = shredsMeshes.batchesByKey.get(
    getBatchKey(slotNumber, isFec),
  )!.referenceX;
  if (selectedMesh.referenceX !== groupReferenceX) {
    resetMeshContents(selectedMesh);
  }
  const isWritten = writeIfChanged(
    shredsMeshes,
    selectedMesh,
    [selectedCopySlot],
    writeArgs,
    slotNumber,
    groupReferenceX,
  );
  return updateDrawnSlotMask(selectedMesh, undefined) || isWritten;
}

/** Returns whether the scene needs a render */
export function drawShredsMeshes(
  resources: ShredsRenderResources,
  {
    visibleTsRange,
    maxShreds,
    slots,
    cameraReferenceMs = 0,
    isSlotDirty,
    getIncompleteRightEdge,
    selectedSlot,
    rootSlot,
  }: {
    visibleTsRange: TsRange;
    maxShreds: number;
    // ascending, so bigger slots draw on top
    slots: DrawableSlot[];
    cameraReferenceMs?: number;
    isSlotDirty: (slotNumber: number) => boolean;
    // match edge hit-testing
    getIncompleteRightEdge: (drawSlot: DrawableSlot) => number;
    selectedSlot?: number;
    rootSlot: number | undefined;
  },
): boolean {
  const { shredsMeshes, scene, camera } = resources;
  const isCameraXChanged = updateCameraXRange(
    [
      visibleTsRange[0] - cameraReferenceMs,
      visibleTsRange[1] - cameraReferenceMs,
    ],
    camera,
  );
  const isCameraYChanged = updateCameraYRange(camera, maxShreds);
  const { lastVisibleTsRange } = shredsMeshes;
  const isVisibleRangeChanged =
    lastVisibleTsRange[0] !== visibleTsRange[0] ||
    lastVisibleTsRange[1] !== visibleTsRange[1];
  lastVisibleTsRange[0] = visibleTsRange[0];
  lastVisibleTsRange[1] = visibleTsRange[1];

  const {
    batchSlotsByKey,
    singleSlotsBySlot,
    selectedDrawSlot,
    selectedSlotAction,
  } = categorizeSlots(slots, selectedSlot, rootSlot);
  const selectedSlotNumber = selectedDrawSlot?.slotNumber;
  shredsMeshes.drawnSelectedSlotNumber = selectedSlotNumber;
  shredsMeshes.drawnRootSlot = rootSlot;
  const selectedCopySlot =
    selectedSlotAction === "copy" ? selectedDrawSlot : undefined;

  const writeArgs: WriteArgs = {
    resources,
    isSlotDirty,
    getIncompleteRightEdge,
    cameraReferenceMs,
    maxReferenceDriftMs: getMaxReferenceDriftMs(shredsMeshes, visibleTsRange),
  };
  // release first for reuse
  const isBatchReleased = releaseUndrawnMeshes(
    shredsMeshes,
    shredsMeshes.batchesByKey,
    batchSlotsByKey,
    scene,
  );
  const isSingleReleased = releaseUndrawnMeshes(
    shredsMeshes,
    shredsMeshes.singlesBySlot,
    singleSlotsBySlot,
    scene,
  );
  let isSelectedReleased = false;
  if (!selectedCopySlot && shredsMeshes.selectedMesh) {
    releaseMesh(shredsMeshes.selectedMesh, scene, shredsMeshes);
    shredsMeshes.selectedMesh = undefined;
    isSelectedReleased = true;
  }

  const isBatchChanged = syncMeshes(
    shredsMeshes,
    shredsMeshes.batchesByKey,
    batchSlotsByKey,
    false,
    selectedSlotNumber,
    selectedSlotAction,
    writeArgs,
  );
  const isSingleChanged = syncMeshes(
    shredsMeshes,
    shredsMeshes.singlesBySlot,
    singleSlotsBySlot,
    true,
    selectedSlotNumber,
    selectedSlotAction,
    writeArgs,
  );
  const isSelectedChanged = syncSelectedMesh(
    shredsMeshes,
    selectedCopySlot,
    writeArgs,
  );
  trimAvailableMeshes(shredsMeshes);

  placeMeshes(shredsMeshes, visibleTsRange, cameraReferenceMs);
  return (
    isBatchReleased ||
    isSingleReleased ||
    isSelectedReleased ||
    isBatchChanged ||
    isSingleChanged ||
    isSelectedChanged ||
    isCameraXChanged ||
    isVisibleRangeChanged ||
    isCameraYChanged
  );
}

/** Beyond this distance from the camera, a mesh's float32 edges round off visibly */
function getMaxReferenceDriftMs(
  shredsMeshes: ShredsMeshes,
  visibleTsRange: TsRange,
) {
  const msPerPx =
    (visibleTsRange[1] - visibleTsRange[0]) /
    shredsMeshes.material.uniforms.uCanvasElWidthPx.value;
  return (
    (MAX_ROUNDING_ERROR_PX /
      ROUNDINGS_PER_POSITION /
      FLOAT32_RELATIVE_PRECISION) *
    msPerPx
  );
}

/** Offsets every mesh from the camera reference, and culls it */
function placeMeshes(
  shredsMeshes: ShredsMeshes,
  visibleTsRange: TsRange,
  cameraReferenceMs: number,
) {
  const marginMs = (visibleTsRange[1] - visibleTsRange[0]) * CULL_VISIBLE_FRAC;
  forEachMeshInScene(shredsMeshes, (shredsMesh) => {
    shredsMesh.mesh.position.x = shredsMesh.referenceX - cameraReferenceMs;
    const fromX = visibleTsRange[0] - marginMs - shredsMesh.referenceX;
    const toX = visibleTsRange[1] + marginMs - shredsMesh.referenceX;
    shredsMesh.mesh.visible =
      shredsMesh.drawnMaxX >= fromX &&
      shredsMesh.drawnMinX <= toX &&
      // the range can span a gap between slots
      hasVisibleSlot(shredsMesh, fromX, toX);
  });
}

// the selected mesh draws the hidden slot, so it can't keep its batch visible.
function hasVisibleSlot(
  { orderedSlots, drawnSlotMask }: ShredsMesh,
  fromX: number,
  toX: number,
) {
  for (const { slotIdx, minX, maxX } of orderedSlots) {
    if (drawnSlotMask[slotIdx] && maxX >= fromX && minX <= toX) return true;
  }
  return false;
}

function isSlotDrawnBy({ orderedSlots }: ShredsMesh, slotNumber: number) {
  for (const meshSlot of orderedSlots) {
    if (meshSlot.slotNumber === slotNumber) return meshSlot.isDrawn;
  }
  return false;
}

// undefined if the slot is drawn at the other granularity
function findSlotMesh(
  shredsMeshes: ShredsMeshes,
  slotNumber: number,
  isFec: boolean,
) {
  const single = shredsMeshes.singlesBySlot.get(slotNumber);
  if (single)
    return single.orderedSlots[0].isFec === isFec ? single : undefined;
  const batch = shredsMeshes.batchesByKey.get(getBatchKey(slotNumber, isFec));
  return batch && isSlotDrawnBy(batch, slotNumber) ? batch : undefined;
}

export function hasShredsMesh(
  shredsMeshes: ShredsMeshes,
  slotNumber: number,
  isFec: boolean,
) {
  return !!findSlotMesh(shredsMeshes, slotNumber, isFec);
}

function getDrawOrder(slotNumber: number, isSelected: boolean) {
  return isSelected ? SELECTED_RENDER_ORDER : slotNumber;
}

export function getSlotDrawOrder(
  shredsMeshes: ShredsMeshes,
  slotNumber: number,
) {
  return getDrawOrder(
    slotNumber,
    shredsMeshes.drawnSelectedSlotNumber === slotNumber,
  );
}

// call before each render to check remaps and granularity changes
export function setHoveredShred(
  shredsMeshes: ShredsMeshes,
  highlight: SlotHighlight,
  hoveredShred: HoveredShred | undefined,
) {
  const { uniforms } = shredsMeshes.material;
  if (
    !hoveredShred ||
    !hasShredsMesh(shredsMeshes, hoveredShred.slot, hoveredShred.isFec)
  ) {
    uniforms.uHoveredShredSlot.value = NO_SLOT;
    return;
  }
  uniforms.uHoveredShredSlot.value = getRelativeHighlightSlot(
    highlight,
    hoveredShred.slot,
  );
  uniforms.uHoveredShredY.value =
    -(hoveredShred.idx + 1) * getShredRowHeight(hoveredShred.isFec);
}

export function hasSettleableSlot(
  shredsMeshes: ShredsMeshes,
  rootSlot: number,
) {
  const { drawnRootSlot } = shredsMeshes;
  for (const { orderedSlots } of shredsMeshes.singlesBySlot.values()) {
    const { slotNumber, isSkipped, isComplete } = orderedSlots[0];
    if (
      isSettled(slotNumber, isSkipped, isComplete, rootSlot) &&
      // An already settled single waits on a break, which reports itself when it
      // settles.
      !isSettled(slotNumber, isSkipped, isComplete, drawnRootSlot)
    ) {
      return true;
    }
  }
  return false;
}

export function isSelectionRedrawNeeded(
  shredsMeshes: ShredsMeshes,
  selectedSlot: number | undefined,
) {
  return (
    shredsMeshes.drawnSelectedSlotNumber !== undefined ||
    (selectedSlot !== undefined &&
      (hasShredsMesh(shredsMeshes, selectedSlot, false) ||
        hasShredsMesh(shredsMeshes, selectedSlot, true)))
  );
}
