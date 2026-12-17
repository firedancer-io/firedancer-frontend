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

const NO_HIDDEN_SLOT_IDX = -1;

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
uniform float uFirstDrawnSlotIdx;
uniform float uHiddenSlotIdx;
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
  // scrolled-out slots may be drawn by another mesh, and the selected mesh draws the hidden one on top
  if (slotIdx < uFirstDrawnSlotIdx || slotIdx == uHiddenSlotIdx) {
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
  isFec: boolean;
  isSkipped: boolean;
  isComplete: boolean;
  minX: number;
  maxX: number;
  // to drop trailing slots without a rewrite
  endInstanceIdx: number;
}

function toMeshSlot({
  slotNumber,
  isFec,
  skipped,
  slot,
}: DrawableSlot): MeshSlot {
  return {
    slotNumber,
    isFec,
    isSkipped: skipped,
    isComplete: slot.completionTsDelta != null,
    minX: Infinity,
    maxX: -Infinity,
    endInstanceIdx: 0,
  };
}

interface ShredsMesh {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  orderedSlots: MeshSlot[];
  // leading orderedSlots that left the draw window but stay in the geometry
  scrolledOutSlotCount: number;
  referenceX: number;
  // of the slots not scrolled out, relative to referenceX
  drawnMinX: number;
  drawnMaxX: number;
}

export interface ShredsMeshes {
  material: THREE.RawShaderMaterial;
  unitQuad: THREE.BufferGeometry;
  settledMeshesByMinSlot: Map<number, ShredsMesh>;
  unsettledMeshesBySlot: Map<number, ShredsMesh>;
  selectedMesh: ShredsMesh | undefined;
  drawnSelectedSlotNumber: number | undefined;
  meshBySlot: Map<number, ShredsMesh>;
  availableMeshes: ShredsMesh[];
  availableMeshesBytes: number;
  lastVisibleTsRange: TsRange;

  tempSlotRectMesh: RectMesh;
  tempEdgeRectMesh: RectMesh;
}

export function createShredsMeshes(highlight: SlotHighlight): ShredsMeshes {
  const unitQuad = createUnitQuad();
  const material = new THREE.RawShaderMaterial({
    vertexShader,
    fragmentShader,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...highlight.uniforms,
      uCanvasElWidthPx: { value: 1 },
      uShredOpacity: { value: SHREDS_OPACITY },
      uEdgeOpacity: { value: 1 },
      uMeshFirstSlot: { value: 0 },
      uFirstDrawnSlotIdx: { value: 0 },
      uHiddenSlotIdx: { value: NO_HIDDEN_SLOT_IDX },
      uHoveredShredSlot: { value: NO_SLOT },
      uHoveredShredY: { value: 0 },
    },
  });
  const scratchResources = { unitQuad, rectMaterial: material };
  return {
    material,
    unitQuad,
    settledMeshesByMinSlot: new Map(),
    unsettledMeshesBySlot: new Map(),
    selectedMesh: undefined,
    drawnSelectedSlotNumber: undefined,
    meshBySlot: new Map(),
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
  shredsMeshes.settledMeshesByMinSlot.forEach(fn);
  shredsMeshes.unsettledMeshesBySlot.forEach(fn);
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

function getBucket({ slotNumber, isFec }: DrawableSlot) {
  return Math.floor(slotNumber / getSlotsPerMesh(isFec));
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
 * Settled slots in the same group are consecutive and share a render order.
 * E.g.
 *  If slots 0, 1, 3 are settled but slot 2 is not, we preserve render order with
 *    settled group 0: [0, 1] and settled group 3: [3], unsettled group 2: [2].
 * The selected slot stays in its group and the selected mesh draws it on top.
 */
function categorizeSlots(
  sortedSlots: DrawableSlot[],
  selectedSlot: number | undefined,
  rootSlot: number | undefined,
) {
  const settledGroupsByMinSlot = new Map<number, DrawableSlot[]>();
  const unsettledGroupsBySlot = new Map<number, DrawableSlot[]>();
  let selectedDrawSlot: DrawableSlot | undefined;
  let selectedGroup: DrawableSlot[] | undefined;
  let settledGroup: DrawableSlot[] | undefined;
  for (const drawSlot of sortedSlots) {
    const { slotNumber } = drawSlot;
    const isSelected = slotNumber === selectedSlot;
    if (isSelected) selectedDrawSlot = drawSlot;
    if (
      !isSettled(
        slotNumber,
        drawSlot.skipped,
        drawSlot.slot.completionTsDelta != null,
        rootSlot,
      )
    ) {
      const unsettledGroup = [drawSlot];
      unsettledGroupsBySlot.set(slotNumber, unsettledGroup);
      if (isSelected) selectedGroup = unsettledGroup;
      settledGroup = undefined;
    } else {
      // one granularity per group
      if (
        !settledGroup ||
        settledGroup[0].isFec !== drawSlot.isFec ||
        getBucket(settledGroup[0]) !== getBucket(drawSlot)
      ) {
        settledGroup = [];
        settledGroupsByMinSlot.set(slotNumber, settledGroup);
      }
      settledGroup.push(drawSlot);
      if (isSelected) selectedGroup = settledGroup;
    }
  }
  return {
    settledGroupsByMinSlot,
    unsettledGroupsBySlot,
    selectedDrawSlot,
    isSelectedSlotAlone: selectedGroup?.length === 1,
  };
}

/**
 * The selected slot's group hides the selected slot because the selected mesh
 * draws that slot on top.
 */
function getHiddenSlotNumber({ selectedMesh }: ShredsMeshes) {
  return selectedMesh?.orderedSlots[0].slotNumber;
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
    scrolledOutSlotCount: 0,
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
    const { orderedSlots, scrolledOutSlotCount } = shredsMesh;
    const firstSlotNumber = orderedSlots[0].slotNumber;
    const hiddenSlotNumber = getHiddenSlotNumber(shredsMeshes);
    const { uniforms } = material;
    uniforms.uMeshFirstSlot.value = getRelativeHighlightSlot(
      highlight,
      firstSlotNumber,
    );
    uniforms.uFirstDrawnSlotIdx.value =
      orderedSlots[scrolledOutSlotCount].slotNumber - firstSlotNumber;
    uniforms.uHiddenSlotIdx.value =
      hiddenSlotNumber === undefined || shredsMesh === shredsMeshes.selectedMesh
        ? NO_HIDDEN_SLOT_IDX
        : hiddenSlotNumber - firstSlotNumber;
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
  const { orderedSlots, scrolledOutSlotCount } = shredsMesh;
  shredsMesh.drawnMinX = Infinity;
  shredsMesh.drawnMaxX = -Infinity;
  for (let i = scrolledOutSlotCount; i < orderedSlots.length; i++) {
    shredsMesh.drawnMinX = Math.min(shredsMesh.drawnMinX, orderedSlots[i].minX);
    shredsMesh.drawnMaxX = Math.max(shredsMesh.drawnMaxX, orderedSlots[i].maxX);
  }
}

function isSameMeshSlot(meshSlot: MeshSlot, drawSlot: DrawableSlot) {
  return (
    meshSlot.slotNumber === drawSlot.slotNumber &&
    meshSlot.isFec === drawSlot.isFec &&
    meshSlot.isSkipped === drawSlot.skipped
  );
}

function getDrawnSlotCount({ orderedSlots, scrolledOutSlotCount }: ShredsMesh) {
  return orderedSlots.length - scrolledOutSlotCount;
}

/** Leading drawn slots that are unchanged, so their instances can stay */
function countKeptSlots(
  shredsMesh: ShredsMesh,
  updatedSlots: DrawableSlot[],
  isSlotDirty: (slotNumber: number) => boolean,
) {
  const { orderedSlots, scrolledOutSlotCount } = shredsMesh;
  const comparedCount = Math.min(
    getDrawnSlotCount(shredsMesh),
    updatedSlots.length,
  );
  for (let i = 0; i < comparedCount; i++) {
    const updatedSlot = updatedSlots[i];
    if (
      !isSameMeshSlot(orderedSlots[scrolledOutSlotCount + i], updatedSlot) ||
      isSlotDirty(updatedSlot.slotNumber)
    ) {
      return i;
    }
  }
  return comparedCount;
}

/** Remove the mapping from orderedSlots[fromIdx, toIdx) to this mesh */
function unmapSlots(
  shredsMesh: ShredsMesh,
  meshBySlot: Map<number, ShredsMesh>,
  fromIdx: number,
  toIdx: number,
) {
  for (let i = fromIdx; i < toIdx; i++) {
    const { slotNumber } = shredsMesh.orderedSlots[i];
    if (meshBySlot.get(slotNumber) === shredsMesh)
      meshBySlot.delete(slotNumber);
  }
}

function resetMeshContents(
  shredsMesh: ShredsMesh,
  meshBySlot: Map<number, ShredsMesh>,
) {
  unmapSlots(shredsMesh, meshBySlot, 0, shredsMesh.orderedSlots.length);
  shredsMesh.orderedSlots = [];
  shredsMesh.scrolledOutSlotCount = 0;
  shredsMesh.mesh.geometry.instanceCount = 0;
  shredsMesh.drawnMinX = Infinity;
  shredsMesh.drawnMaxX = -Infinity;
}

function truncateSlots(
  shredsMesh: ShredsMesh,
  meshBySlot: Map<number, ShredsMesh>,
  slotCount: number,
) {
  const { orderedSlots } = shredsMesh;
  unmapSlots(shredsMesh, meshBySlot, slotCount, orderedSlots.length);
  orderedSlots.length = slotCount;
  shredsMesh.mesh.geometry.instanceCount =
    orderedSlots[slotCount - 1].endInstanceIdx;
  updateDrawnXRange(shredsMesh);
}

function releaseMesh(
  mesh: ShredsMesh,
  scene: THREE.Scene,
  shredsMeshes: ShredsMeshes,
) {
  scene.remove(mesh.mesh);
  resetMeshContents(mesh, shredsMeshes.meshBySlot);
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

export function clearShredsMeshes(
  shredsMeshes: ShredsMeshes,
  scene: THREE.Scene,
) {
  forEachMeshInScene(shredsMeshes, (shredsMesh) =>
    releaseMesh(shredsMesh, scene, shredsMeshes),
  );
  shredsMeshes.settledMeshesByMinSlot.clear();
  shredsMeshes.unsettledMeshesBySlot.clear();
  shredsMeshes.selectedMesh = undefined;
  shredsMeshes.drawnSelectedSlotNumber = undefined;
  trimAvailableMeshes(shredsMeshes);
}

interface WriteArgs {
  scene: THREE.Scene;
  highlight: SlotHighlight;
  isSlotDirty: (slotNumber: number) => boolean;
  getIncompleteRightEdge: (drawSlot: DrawableSlot) => number;
  cameraReferenceMs: number;
}

function acquireShredsMesh(
  shredsMeshes: ShredsMeshes,
  { scene, highlight }: WriteArgs,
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
 * Keeps the unchanged leading slots and rewrites the rest.
 * Returns whether anything changed.
 */
function writeIfChanged(
  shredsMeshes: ShredsMeshes,
  shredsMesh: ShredsMesh,
  updatedSlots: DrawableSlot[],
  // the selected mesh draws a copy of a slot its group owns
  isSlotOwner: boolean,
  { isSlotDirty, getIncompleteRightEdge }: WriteArgs,
  rewriteReferenceX: number,
) {
  const drawnSlotCount = getDrawnSlotCount(shredsMesh);
  const keptSlotCount = countKeptSlots(shredsMesh, updatedSlots, isSlotDirty);
  if (
    keptSlotCount === drawnSlotCount &&
    keptSlotCount === updatedSlots.length
  ) {
    return false;
  }

  const { tempSlotRectMesh, tempEdgeRectMesh, meshBySlot } = shredsMeshes;
  if (keptSlotCount === 0) {
    resetMeshContents(shredsMesh, meshBySlot);
    shredsMesh.referenceX = rewriteReferenceX;
  } else if (keptSlotCount < drawnSlotCount) {
    truncateSlots(
      shredsMesh,
      meshBySlot,
      shredsMesh.scrolledOutSlotCount + keptSlotCount,
    );
  }
  const { geometry } = shredsMesh.mesh;
  const uploadStartIdx = geometry.instanceCount;
  const { orderedSlots } = shredsMesh;
  // slot indices count from the geometry's first slot, scrolled out or not
  const firstSlotNumber = (orderedSlots[0] ?? updatedSlots[0]).slotNumber;

  for (let i = keptSlotCount; i < updatedSlots.length; i++) {
    const updatedSlot = updatedSlots[i];
    const { slot, slotNumber, isFec, skipped } = updatedSlot;
    if (isSlotOwner) meshBySlot.set(slotNumber, shredsMesh);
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

    const meshSlot = toMeshSlot(updatedSlot);
    const slotIdx = slotNumber - firstSlotNumber; // fit in one byte of instanceColorSlot
    ensureShredsMeshCapacity(
      shredsMesh,
      geometry.instanceCount + tempSlotRectMesh.count + tempEdgeRectMesh.count,
    );
    appendFromTempMesh(shredsMesh, meshSlot, tempSlotRectMesh, slotIdx, false);
    appendFromTempMesh(shredsMesh, meshSlot, tempEdgeRectMesh, slotIdx, true);
    meshSlot.endInstanceIdx = geometry.instanceCount;
    shredsMesh.drawnMinX = Math.min(shredsMesh.drawnMinX, meshSlot.minX);
    shredsMesh.drawnMaxX = Math.max(shredsMesh.drawnMaxX, meshSlot.maxX);
    orderedSlots.push(meshSlot);
  }
  uploadShredsMesh(shredsMesh, uploadStartIdx);
  return true;
}

/** Returns whether the scene changed */
function releaseUndrawnMeshes(
  shredsMeshes: ShredsMeshes,
  mutableMeshByKey: Map<number, ShredsMesh>,
  updatedSlotsByKey: Map<number, DrawableSlot[]>,
  scene: THREE.Scene,
) {
  let isChanged = false;
  const keptMeshes: { key: number; shredsMesh: ShredsMesh }[] = [];
  for (const [key, shredsMesh] of mutableMeshByKey) {
    if (updatedSlotsByKey.has(key)) continue;

    mutableMeshByKey.delete(key);
    isChanged = true;
    const { orderedSlots, scrolledOutSlotCount } = shredsMesh;
    const firstDrawnIdx = findNextGroupStartIdx(shredsMesh, updatedSlotsByKey);
    if (
      firstDrawnIdx === undefined ||
      // another mesh already draws that group
      mutableMeshByKey.has(orderedSlots[firstDrawnIdx].slotNumber)
    ) {
      releaseMesh(shredsMesh, scene, shredsMeshes);
      continue;
    }
    // slots scrolled out of the draw window; keep their geometry
    unmapSlots(
      shredsMesh,
      shredsMeshes.meshBySlot,
      scrolledOutSlotCount,
      firstDrawnIdx,
    );
    shredsMesh.scrolledOutSlotCount = firstDrawnIdx;
    updateDrawnXRange(shredsMesh);
    keptMeshes.push({
      key: orderedSlots[firstDrawnIdx].slotNumber,
      shredsMesh,
    });
  }
  for (const { key, shredsMesh } of keptMeshes) {
    mutableMeshByKey.set(key, shredsMesh);
  }
  return isChanged;
}

/**
 * Index of the first later drawn slot that starts a group, e.g. 1001 once
 * [1000, 1001, 1002] scrolls to [1001, 1002]
 */
function findNextGroupStartIdx(
  { orderedSlots, scrolledOutSlotCount }: ShredsMesh,
  updatedSlotsByKey: Map<number, DrawableSlot[]>,
) {
  for (let i = scrolledOutSlotCount + 1; i < orderedSlots.length; i++) {
    if (updatedSlotsByKey.has(orderedSlots[i].slotNumber)) return i;
  }
}

function syncMeshes(
  shredsMeshes: ShredsMeshes,
  mutableMeshByKey: Map<number, ShredsMesh>,
  updatedSlotsByKey: Map<number, DrawableSlot[]>,
  isSingleSlot: boolean,
  writeArgs: WriteArgs,
) {
  let isChanged = false;
  for (const [key, updatedSlots] of updatedSlotsByKey) {
    let mesh = mutableMeshByKey.get(key);
    if (!mesh) {
      mesh = acquireShredsMesh(
        shredsMeshes,
        writeArgs,
        updatedSlots[0].isFec,
        isSingleSlot ? 1 : getMaxBucketSlotsCount(updatedSlots[0]),
      );
      mutableMeshByKey.set(key, mesh);
    }
    const isSelectedAlone =
      updatedSlots.length === 1 &&
      updatedSlots[0].slotNumber === shredsMeshes.drawnSelectedSlotNumber;
    const renderOrder = getDrawOrder(
      updatedSlots[0].slotNumber,
      isSelectedAlone,
    );
    if (mesh.mesh.renderOrder !== renderOrder) {
      mesh.mesh.renderOrder = renderOrder;
      isChanged = true;
    }
    isChanged =
      writeIfChanged(
        shredsMeshes,
        mesh,
        updatedSlots,
        true,
        writeArgs,
        writeArgs.cameraReferenceMs,
      ) || isChanged;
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
  selectedMesh.mesh.renderOrder = getDrawOrder(
    selectedCopySlot.slotNumber,
    true,
  );

  const groupReferenceX = shredsMeshes.meshBySlot.get(
    selectedCopySlot.slotNumber,
  )!.referenceX;
  if (selectedMesh.referenceX !== groupReferenceX) {
    resetMeshContents(selectedMesh, shredsMeshes.meshBySlot);
  }
  return writeIfChanged(
    shredsMeshes,
    selectedMesh,
    [selectedCopySlot],
    false,
    writeArgs,
    groupReferenceX,
  );
}

/** Returns whether the scene needs a render */
export function drawShredsMeshes(
  shredsMeshes: ShredsMeshes,
  {
    visibleTsRange,
    maxShreds,
    slots,
    scene,
    highlight,
    camera,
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
    scene: THREE.Scene;
    highlight: SlotHighlight;
    camera: THREE.OrthographicCamera;
    cameraReferenceMs?: number;
    isSlotDirty: (slotNumber: number) => boolean;
    // match edge hit-testing
    getIncompleteRightEdge: (drawSlot: DrawableSlot) => number;
    selectedSlot?: number;
    rootSlot: number | undefined;
  },
): boolean {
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
    settledGroupsByMinSlot,
    unsettledGroupsBySlot,
    selectedDrawSlot,
    isSelectedSlotAlone,
  } = categorizeSlots(slots, selectedSlot, rootSlot);
  shredsMeshes.drawnSelectedSlotNumber = selectedDrawSlot?.slotNumber;
  const selectedCopySlot = isSelectedSlotAlone ? undefined : selectedDrawSlot;

  const writeArgs: WriteArgs = {
    scene,
    highlight,
    isSlotDirty,
    getIncompleteRightEdge,
    cameraReferenceMs,
  };
  // release first for reuse
  const isSettledReleased = releaseUndrawnMeshes(
    shredsMeshes,
    shredsMeshes.settledMeshesByMinSlot,
    settledGroupsByMinSlot,
    scene,
  );
  const isUnsettledReleased = releaseUndrawnMeshes(
    shredsMeshes,
    shredsMeshes.unsettledMeshesBySlot,
    unsettledGroupsBySlot,
    scene,
  );
  let isSelectedReleased = false;
  if (!selectedCopySlot && shredsMeshes.selectedMesh) {
    releaseMesh(shredsMeshes.selectedMesh, scene, shredsMeshes);
    shredsMeshes.selectedMesh = undefined;
    isSelectedReleased = true;
  }

  const isSettledChanged = syncMeshes(
    shredsMeshes,
    shredsMeshes.settledMeshesByMinSlot,
    settledGroupsByMinSlot,
    false,
    writeArgs,
  );
  const isUnsettledChanged = syncMeshes(
    shredsMeshes,
    shredsMeshes.unsettledMeshesBySlot,
    unsettledGroupsBySlot,
    true,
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
    isSettledReleased ||
    isUnsettledReleased ||
    isSelectedReleased ||
    isSettledChanged ||
    isUnsettledChanged ||
    isSelectedChanged ||
    isCameraXChanged ||
    isVisibleRangeChanged ||
    isCameraYChanged
  );
}

/** Offsets every mesh from the camera reference, and culls it */
function placeMeshes(
  shredsMeshes: ShredsMeshes,
  visibleTsRange: TsRange,
  cameraReferenceMs: number,
) {
  const marginMs = (visibleTsRange[1] - visibleTsRange[0]) * CULL_VISIBLE_FRAC;
  const hiddenSlotNumber = getHiddenSlotNumber(shredsMeshes);
  const hiddenSlotOwner =
    hiddenSlotNumber === undefined
      ? undefined
      : shredsMeshes.meshBySlot.get(hiddenSlotNumber);
  forEachMeshInScene(shredsMeshes, (shredsMesh) => {
    shredsMesh.mesh.position.x = shredsMesh.referenceX - cameraReferenceMs;
    const fromX = visibleTsRange[0] - marginMs - shredsMesh.referenceX;
    const toX = visibleTsRange[1] + marginMs - shredsMesh.referenceX;
    shredsMesh.mesh.visible =
      shredsMesh.drawnMaxX >= fromX &&
      shredsMesh.drawnMinX <= toX &&
      // the range can span a gap between slots
      hasVisibleSlot(
        shredsMesh,
        shredsMesh === hiddenSlotOwner ? hiddenSlotNumber : undefined,
        fromX,
        toX,
      );
  });
}

// the selected mesh draws the hidden slot, so it can't keep its group visible
function hasVisibleSlot(
  { orderedSlots, scrolledOutSlotCount }: ShredsMesh,
  hiddenSlotNumber: number | undefined,
  fromX: number,
  toX: number,
) {
  for (let i = scrolledOutSlotCount; i < orderedSlots.length; i++) {
    const { slotNumber, minX, maxX } = orderedSlots[i];
    if (slotNumber !== hiddenSlotNumber && maxX >= fromX && minX <= toX) {
      return true;
    }
  }
  return false;
}

// undefined if the slot is drawn at the other granularity
function findSlotMesh(
  shredsMeshes: ShredsMeshes,
  slotNumber: number,
  isFec: boolean,
) {
  const shredsMesh = shredsMeshes.meshBySlot.get(slotNumber);
  return shredsMesh?.orderedSlots[0].isFec === isFec ? shredsMesh : undefined;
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
  for (const { orderedSlots } of shredsMeshes.unsettledMeshesBySlot.values()) {
    const { slotNumber, isSkipped, isComplete } = orderedSlots[0];
    if (isSettled(slotNumber, isSkipped, isComplete, rootSlot)) return true;
  }
  return false;
}

export function isSelectionRedrawNeeded(
  shredsMeshes: ShredsMeshes,
  selectedSlot: number | undefined,
) {
  return (
    shredsMeshes.drawnSelectedSlotNumber !== undefined ||
    (selectedSlot !== undefined && shredsMeshes.meshBySlot.has(selectedSlot))
  );
}
