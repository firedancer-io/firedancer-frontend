import { getDefaultStore } from "jotai";
import type { TsRange } from "../../WebGl/webglUtils";
import { getWholePxRange } from "../../WebGl/webglUtils";
import { getDrawInfo } from "../../Shreds/chartUtils";
import {
  getIncompleteSlotRightEdge,
  updateCameraXRange,
} from "../../Shreds/WebGl/drawUtils";
import {
  clearShredsMeshes,
  drawShredsMeshes,
  getSlotDrawOrder,
  setHoveredShred,
  setCanvasElWidth,
} from "../../Shreds/WebGl/shredsMesh";
import { getShredAtPosition as sharedGetShredAtPosition } from "../../Shreds/WebGl/shredHover";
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
import { rootSlotAtom } from "../../../api/atoms";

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
    (slotNumber) => getSlotDrawOrder(resources.shredsMeshes, slotNumber),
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

  return changed;
}

export function getSlotKey(
  granularity: ShredsGranularity,
  slotNumber: number,
): string {
  return `${granularity}:${slotNumber}`;
}

export function updateHoveredShred(resources: NonAggRendererResources) {
  setHoveredShred(
    resources.shredsMeshes,
    resources.highlight,
    store.get(hoveredShredAtom),
  );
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

  const canvasElWidthPx = rendererObj.renderer.domElement.width;
  const drawnRange = getWholePxRange(visibleRange, canvasElWidthPx);
  setCanvasElWidth(resources.shredsMeshes, canvasElWidthPx);
  resources.shredsMeshes.material.uniforms.uEdgeOpacity.value =
    granularity === ShredsGranularityEnum.fec
      ? getFecEdgeOpacity(visibleRange[1] - visibleRange[0])
      : SHRED_EDGE_OPACITY;

  const shredsDrawRange: TsRange = [
    calcRelativeMs(referenceNs, BigInt(firstTile) * tileSizeNs),
    calcRelativeMs(referenceNs, BigInt(lastTile + 1) * tileSizeNs),
  ];

  const slotRange = getSlotRangeForDrawRange(granularity, shredsDrawRange);
  if (!slotRange) {
    // nothing to draw
    clearShredsMeshes(resources.shredsMeshes, resources.scene);
    resources.staleSlotKeys.clear();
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
    clearShredsMeshes(resources.shredsMeshes, resources.scene);
    resources.staleSlotKeys.clear();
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
    const isStale = resources.staleSlotKeys.has(key);
    if (isStale) dirtySlots.add(slotNumber);

    if (slot.completionTsDelta != null || skipped) continue;

    // incomplete unskipped slot, check if right edge needs to be extended.
    // A stale slot redraws against the current edge, not its old one
    const prevEdge = isStale ? undefined : prevIncompleteEdges.get(key);

    if (prevEdge == null || prevEdge < currentIncompleteRightEdge) {
      dirtySlots.add(slotNumber);
      newIncompleteRightEdges.set(key, currentIncompleteRightEdge);
    } else {
      // keep previous edge and skip redraw
      newIncompleteRightEdges.set(key, prevEdge);
    }
  }
  // undrawn stale slots were released, and new meshes always write, so
  // nothing is left to redraw
  resources.staleSlotKeys.clear();
  resources.lastDrawInfo = {
    slots: drawSlots,
    incompleteRightEdges: newIncompleteRightEdges,
  };

  drawShredsMeshes(resources.shredsMeshes, {
    visibleTsRange: drawnRange,
    // pad bottom so the tallest column lands at MAX_HEIGHT_RATIO
    maxShreds: maxShreds > 0 ? maxShreds / MAX_HEIGHT_RATIO : maxShreds,
    slots: drawSlots,
    scene: resources.scene,
    highlight: resources.highlight,
    camera: resources.camera,
    cameraReferenceMs: resources.cameraReferenceMs,
    isSlotDirty: (slotNumber) => dirtySlots.has(slotNumber),
    // the edge recorded for hit-testing
    getIncompleteRightEdge: (drawSlot) =>
      newIncompleteRightEdges.get(getDrawSlotKey(drawSlot)) ??
      currentIncompleteRightEdge,
    selectedSlot: store.get(selectedSlotAtom),
    rootSlot: store.get(rootSlotAtom),
  });

  return maxShreds;
}

function getDrawSlotKey(drawSlot: DrawableSlot): string {
  return getSlotKey(
    drawSlot.isFec ? ShredsGranularityEnum.fec : ShredsGranularityEnum.shred,
    drawSlot.slotNumber,
  );
}
