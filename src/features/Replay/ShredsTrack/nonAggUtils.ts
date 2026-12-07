import { getDefaultStore } from "jotai";
import type { RectMesh, TsRange } from "../../WebGl/webglUtils";
import { createRectMesh, getWholePxRange } from "../../WebGl/webglUtils";
import {
  updateEdgeViewWidth,
  EDGE_RENDER_ORDER_OFFSET,
} from "../../Shreds/WebGl/edgeUtils";
import {
  FEC_MESH_CAPACITY,
  SHRED_MESH_CAPACITY,
} from "../../Shreds/WebGl/const";
import {
  createSlotEdgeMaterial,
  createSlotMaterial,
} from "../../Shreds/WebGl/slotMaterials";
import { getDrawInfo } from "../../Shreds/chartUtils";
import {
  drawSlotShreds,
  getIncompleteSlotRightEdge,
  releaseMesh,
  updateCameraXRange,
} from "../../Shreds/WebGl/drawUtils";
import {
  getShredAtPosition as sharedGetShredAtPosition,
  drawHoveredShred as sharedDrawHoveredShred,
} from "../../Shreds/WebGl/shredHover";
import type { HoveredShred } from "../../Shreds/hoveredShred";
import type { ShredsGranularity } from "../../../api/types";
import { ShredsGranularityEnum } from "../../../api/entities";
import {
  calcAbsoluteNs,
  calcRelativeMs,
  getTileIdxRangeWithOverscan,
} from "../utils";
import { CHART_NOW_DELAY_MS, AGG_SLOT_SHRED_THRESHOLD_MS } from "../const";
import { getNonAggAtoms } from "./atoms";
import { getSlotInfo, timelineSlotsAtom } from "../HeaderTrack/nonAggAtoms";
import { OVERSCAN_TILES_COUNT, tileSizeNs } from "./useNonAggShredsQuery";
import {
  MAX_HEIGHT_RATIO,
  type NonAggRendererResources,
  type RendererObj,
} from "./const";
import type { DrawableSlot } from "../../Shreds/chartUtils";
import { hoveredShredAtom, selectedSlotAtom } from "../atoms";
import { setMeshSlot } from "../slotHighlight";

const store = getDefaultStore();

const NON_AGG_FEC_THRESHOLD_MS = 30_000;

// alpha = 1 at the FEC<->shred boundary, alpha = 0 at the FEC<->agg boundary.
// drop off exponentially, faster near shred boundary
const SHRED_EDGE_OPACITY = 1;
const FEC_EDGE_FALLOFF = 3;

function getFecEdgeOpacity(windowSizeMs: number): number {
  const t =
    (windowSizeMs - NON_AGG_FEC_THRESHOLD_MS) /
    (AGG_SLOT_SHRED_THRESHOLD_MS - NON_AGG_FEC_THRESHOLD_MS);
  const clamped = Math.min(1, Math.max(0, t));
  return Math.pow(1 - clamped, FEC_EDGE_FALLOFF);
}

/**
 * Hide slots that we know will be complete but we don't
 * have the completion event for, if they are behind by this threshold.
 * The threshold prevents live data from flashing in late.
 */
const STALE_INCOMPLETE_THRESHOLD_MS = 3_000;

export function getNonAggGranularity(windowSizeMs: number) {
  return windowSizeMs > NON_AGG_FEC_THRESHOLD_MS
    ? ShredsGranularityEnum.fec
    : ShredsGranularityEnum.shred;
}

function getOtherGranularity(
  granularity: ShredsGranularity,
): ShredsGranularity {
  return granularity === ShredsGranularityEnum.fec
    ? ShredsGranularityEnum.shred
    : ShredsGranularityEnum.fec;
}

/**
 * Find the topmost drawn shred at the given position. Returns undefined if no shred is found.
 */
export function getShredAtPosition(
  ts: number,
  worldY: number,
  resources: NonAggRendererResources,
): HoveredShred | undefined {
  const drawInfo = resources.lastDrawInfo;
  if (!drawInfo) return undefined;

  return sharedGetShredAtPosition(
    ts,
    worldY,
    drawInfo,
    getDrawSlotKey,
    createSlotDrawOrder(),
  );
}

/**
 * Repaint the highlight mesh to cover the hovered shred's drawn segments in white,
 * or clear it when nothing is hovered.
 */
export function drawHoveredShred(
  resources: NonAggRendererResources,
  hovered: HoveredShred | undefined,
  visibleRange: TsRange,
) {
  sharedDrawHoveredShred(
    resources.highlightMesh,
    resources.cameraReferenceMs,
    hovered,
    visibleRange,
    CHART_NOW_DELAY_MS,
  );
}

export function moveNonAggCamera(
  resources: NonAggRendererResources,
  visibleRange: TsRange,
  viewWidthPx: number,
) {
  const { camera } = resources;

  const cameraRange = getWholePxRange(visibleRange, viewWidthPx);
  const cameraReferenceMs = cameraRange[0];
  resources.cameraReferenceMs = cameraReferenceMs;

  const changed = updateCameraXRange(
    [0, cameraRange[1] - cameraReferenceMs],
    camera,
  );

  // Move meshes to match camera reference change
  for (const mesh of resources.meshes.values()) {
    mesh.mesh.position.x =
      (mesh.referenceX ?? cameraReferenceMs) - cameraReferenceMs;
  }
  for (const mesh of resources.edgeMeshes.values()) {
    mesh.mesh.position.x =
      (mesh.referenceX ?? cameraReferenceMs) - cameraReferenceMs;
  }

  resources.highlightMesh.mesh.position.x =
    (resources.highlightMesh.referenceX ?? cameraReferenceMs) -
    cameraReferenceMs;

  return changed;
}

export function getSlotMeshKey(
  granularity: ShredsGranularity,
  slotNumber: number,
): string {
  return `${granularity}:${slotNumber}`;
}

function getMeshKeySlot(key: string) {
  return Number(key.slice(key.indexOf(":") + 1));
}

const FRONT_RENDER_ORDER_STEP = 1e10;

// higher draws on top: the selected slot, then bigger slot numbers
function createSlotDrawOrder() {
  const selectedSlot = store.get(selectedSlotAtom);
  return (slot: number) =>
    slot + (slot === selectedSlot ? FRONT_RENDER_ORDER_STEP : 0);
}

// each mesh draws its key's slot; the selected slot's shreds on top
export function updateSlotMeshes(resources: NonAggRendererResources) {
  const getRenderOrder = createSlotDrawOrder();

  const update = (meshes: Map<string, RectMesh>, renderOrderOffset: number) => {
    for (const [key, slotMesh] of meshes) {
      const slot = getMeshKeySlot(key);
      slotMesh.mesh.renderOrder = getRenderOrder(slot) + renderOrderOffset;
      setMeshSlot(resources.highlight, slotMesh, slot);
    }
  };
  update(resources.meshes, 0);
  update(resources.edgeMeshes, EDGE_RENDER_ORDER_OFFSET);

  const hoveredShred = store.get(hoveredShredAtom);
  if (hoveredShred) {
    resources.highlightMesh.mesh.renderOrder =
      getRenderOrder(hoveredShred.slot) + EDGE_RENDER_ORDER_OFFSET;
  }
}

/**
 * Get min and max slot numbers whose rendered span intersects the draw range.
 */
function getSlotRangeForDrawRange(
  granularity: ShredsGranularity,
  [drawStart, drawEnd]: TsRange,
): { min: number; max: number } | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (const g of [granularity, getOtherGranularity(granularity)]) {
    const slotsShreds = store.get(getNonAggAtoms(g).slotsShreds);
    if (!slotsShreds) continue;
    for (const [slotNumber, slot] of slotsShreds.slots) {
      if (slot.minEventTsDelta == null || slot.minEventTsDelta > drawEnd) {
        continue;
      }
      if (
        slot.completionTsDelta != null &&
        slot.completionTsDelta < drawStart
      ) {
        continue;
      }
      if (slotNumber < min) min = slotNumber;
      if (slotNumber > max) max = slotNumber;
    }
  }

  if (min === Infinity) return undefined;
  return { min, max };
}

/**
 * Draw shreds at active granularity, or the fallback if available. Returns the
 * tallest drawn slot's shred count, or 0 when nothing is drawn.
 */
export function drawNonAggShreds(
  rendererObj: RendererObj,
  granularity: ShredsGranularity,
  referenceNs: bigint,
  visibleRange: TsRange,
  worldRange: TsRange,
): number {
  const { firstTile, lastTile } = getTileIdxRangeWithOverscan(
    [
      calcAbsoluteNs(referenceNs, visibleRange[0]),
      calcAbsoluteNs(referenceNs, visibleRange[1]),
    ],
    [
      calcAbsoluteNs(referenceNs, worldRange[0]),
      calcAbsoluteNs(referenceNs, worldRange[1]),
    ],
    tileSizeNs,
    OVERSCAN_TILES_COUNT,
  );

  const resources = rendererObj.nonAggResources;

  const viewportWidthPx = rendererObj.renderer.domElement.width;
  const drawnRange = getWholePxRange(visibleRange, viewportWidthPx);
  if (viewportWidthPx > 0) {
    updateEdgeViewWidth(resources.edgeResources.rectMaterial, viewportWidthPx);
  }

  const edgeOpacity =
    granularity === ShredsGranularityEnum.fec
      ? getFecEdgeOpacity(visibleRange[1] - visibleRange[0])
      : SHRED_EDGE_OPACITY;
  resources.edgeResources.rectMaterial.uniforms.uOpacity.value = edgeOpacity;

  const releaseSlot = (key: string) => {
    releaseMesh(
      resources.scene,
      resources.meshes,
      resources.availableMeshes,
      key,
    );
    releaseMesh(
      resources.scene,
      resources.edgeMeshes,
      resources.availableEdgeMeshes,
      key,
    );
  };

  const shredsDrawRange: TsRange = [
    calcRelativeMs(referenceNs, BigInt(firstTile) * tileSizeNs),
    calcRelativeMs(referenceNs, BigInt(lastTile + 1) * tileSizeNs),
  ];

  const slotRange = getSlotRangeForDrawRange(granularity, shredsDrawRange);
  if (!slotRange) {
    // nothing to draw: drop the previous window's meshes
    for (const key of resources.meshes.keys()) {
      releaseSlot(key);
    }
    resources.staleMeshKeys.clear();
    resources.lastDrawInfo = undefined;
    return 0;
  }

  const isFecActive = granularity === ShredsGranularityEnum.fec;

  const otherGranularity = getOtherGranularity(granularity);
  const activeShreds = store.get(getNonAggAtoms(granularity).slotsShreds);
  const otherShreds = store.get(getNonAggAtoms(otherGranularity).slotsShreds);

  // draw active, or if unavailable, fallback granularity data
  const otherData = otherShreds
    ? { isFec: !isFecActive, slotsShreds: otherShreds }
    : undefined;

  const primary = activeShreds
    ? { isFec: isFecActive, slotsShreds: activeShreds }
    : otherData;

  const fallback = activeShreds ? otherData : undefined;

  if (!primary) {
    for (const key of resources.meshes.keys()) {
      releaseSlot(key);
    }
    resources.staleMeshKeys.clear();
    resources.lastDrawInfo = undefined;
    return 0;
  }

  const shouldHideStaleIncompleteSlot = (minEventTs: number) => {
    return worldRange[1] - minEventTs >= STALE_INCOMPLETE_THRESHOLD_MS;
  };

  // skipped state comes from query_slots
  const { slotGroups } = store.get(timelineSlotsAtom);
  const { maxShreds, slots: drawSlots } = getDrawInfo(
    slotRange.min,
    slotRange.max,
    primary,
    fallback,
    drawnRange,
    shredsDrawRange,
    (slotNumber) => !!getSlotInfo(slotGroups, slotNumber)?.isSkipped,
    undefined,
    shouldHideStaleIncompleteSlot,
  );

  const orderedSet = new Set(drawSlots.map(getDrawSlotKey));
  // release meshes that are no longer drawn
  for (const key of resources.meshes.keys()) {
    if (!orderedSet.has(key)) {
      releaseSlot(key);
    }
  }

  const currentIncompleteRightEdge = getIncompleteSlotRightEdge(
    shredsDrawRange[1],
    CHART_NOW_DELAY_MS,
  );

  const prevIncompleteEdges =
    resources.lastDrawInfo?.incompleteRightEdges ?? new Map<string, number>();

  // get new set of incomplete right edges
  // extend previous incomplete slots if needed
  const newIncompleteRightEdges = new Map<string, number>();
  const dirtySlots = new Set<number>();
  for (const drawSlot of drawSlots) {
    const { slot, slotNumber, skipped } = drawSlot;
    const key = getDrawSlotKey(drawSlot);

    // slot data changed since the last draw
    const isStale = resources.staleMeshKeys.has(key);
    if (isStale) dirtySlots.add(slotNumber);

    if (slot.completionTsDelta != null || skipped) continue;

    // incomplete unskipped slot, check if right edge needs to be extended.
    // A stale mesh redraws against the current edge, not its old one
    const prevEdge = isStale ? undefined : prevIncompleteEdges.get(key);

    if (prevEdge == null || prevEdge < currentIncompleteRightEdge) {
      dirtySlots.add(slotNumber);
      newIncompleteRightEdges.set(key, currentIncompleteRightEdge);
    } else {
      // keep previous edge and skip redraw
      newIncompleteRightEdges.set(key, prevEdge);
    }
  }
  // undrawn stale keys either have no mesh or were just released, and new
  // meshes always draw, so nothing is left to redraw
  resources.staleMeshKeys.clear();
  resources.lastDrawInfo = {
    slots: drawSlots,
    incompleteRightEdges: newIncompleteRightEdges,
  };

  drawSlotShreds(
    drawnRange,
    shredsDrawRange,
    // pad bottom so the tallest column lands at MAX_HEIGHT_RATIO
    maxShreds > 0 ? maxShreds / MAX_HEIGHT_RATIO : maxShreds,
    drawSlots,
    ({ slotNumber, isFec }) =>
      getSlotMesh(
        resources,
        slotNumber,
        isFec ? ShredsGranularityEnum.fec : ShredsGranularityEnum.shred,
      ),
    resources.camera,
    resources.cameraReferenceMs,
    (slotNumber) => dirtySlots.has(slotNumber),
    ({ slotNumber, isFec }) =>
      getEdgeMesh(
        resources,
        slotNumber,
        isFec ? ShredsGranularityEnum.fec : ShredsGranularityEnum.shred,
      ),
    CHART_NOW_DELAY_MS,
  );

  return maxShreds;
}

function getDrawSlotKey(drawSlot: DrawableSlot): string {
  return getSlotMeshKey(
    drawSlot.isFec ? ShredsGranularityEnum.fec : ShredsGranularityEnum.shred,
    drawSlot.slotNumber,
  );
}

/**
 * Get existing mesh for slot, or set up a new one
 */
function getSlotMesh(
  resources: NonAggRendererResources,
  slotNumber: number,
  granularity: ShredsGranularity,
) {
  const meshKey = getSlotMeshKey(granularity, slotNumber);
  let slotMesh = resources.meshes.get(meshKey);
  const isNewMesh = !slotMesh;
  if (!slotMesh) {
    slotMesh =
      resources.availableMeshes.pop() ??
      createRectMesh(
        resources.resources,
        granularity === ShredsGranularityEnum.fec
          ? FEC_MESH_CAPACITY
          : SHRED_MESH_CAPACITY,
        createSlotMaterial(resources.highlight),
      );
    resources.meshes.set(meshKey, slotMesh);
    resources.scene.add(slotMesh.mesh);
  }
  return { isNewMesh, slotMesh };
}

function getEdgeMesh(
  resources: NonAggRendererResources,
  slotNumber: number,
  granularity: ShredsGranularity,
): RectMesh {
  const meshKey = getSlotMeshKey(granularity, slotNumber);
  let edgeMesh = resources.edgeMeshes.get(meshKey);
  if (!edgeMesh) {
    edgeMesh =
      resources.availableEdgeMeshes.pop() ??
      createRectMesh(
        resources.edgeResources,
        granularity === ShredsGranularityEnum.fec
          ? FEC_MESH_CAPACITY
          : SHRED_MESH_CAPACITY,
        createSlotEdgeMaterial(resources.highlight, resources.edgeResources),
      );
    resources.edgeMeshes.set(meshKey, edgeMesh);
    resources.scene.add(edgeMesh.mesh);
  }
  return edgeMesh;
}
