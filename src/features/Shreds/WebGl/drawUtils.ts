import type * as THREE from "three";
import { ShredEvent } from "../../../api/entities";
import type { ShredEventTsDeltas, Slot } from "../types";
import {
  SHREDS_PER_FEC_SET,
  shredEventDescPriorities,
  SKIPPED_SLOT_DOT_DURATION_MS,
} from "../const";
import { colors } from "./const";
import {
  ensureRectCapacity,
  addRectangleToMesh,
  type TsRange,
  type RectMesh,
  type RgbColor,
} from "../../WebGl/webglUtils";

const EDGE_MARK_COLOR: RgbColor = [1, 1, 1];

interface EdgeMeshCount {
  mesh: RectMesh;
  count: number;
}

const tempEventPositions = new Map<
  Exclude<ShredEvent, ShredEvent.slot_complete>,
  { x: number; w: number }
>();

export function getShredRowHeight(isFec: boolean) {
  return isFec ? SHREDS_PER_FEC_SET : 1;
}

export function getIncompleteSlotRightEdge(
  drawRangeEndMs: number,
  delayMs: number,
): number {
  return drawRangeEndMs + delayMs;
}

/**
 * Write a single slot into CPU scratch meshes that are copied, never rendered
 */
export function drawSingleSlotShreds(
  slot: Slot,
  isSkipped: boolean,
  slotMesh: RectMesh,
  incompleteRightEdge: number,
  rowHeight: number,
  cameraReferenceMs: number,
  edgeMesh: RectMesh,
) {
  const edgeMeshCount: EdgeMeshCount = { mesh: edgeMesh, count: 0 };

  let rectangleIdx = 0;
  for (let shredIdx = 0; shredIdx < slot.shreds.length; shredIdx++) {
    const shred = slot.shreds[shredIdx];
    if (!shred) continue;

    tempEventPositions.clear();
    const rectanglesAdded = addEventsForRow({
      tempEventPositions,
      slotMesh,
      startRectangleIdx: rectangleIdx,
      eventTsDeltas: shred,
      slotCompletionTsDelta: slot.completionTsDelta,
      isSlotSkipped: isSkipped,
      y: -(shredIdx + 1) * rowHeight,
      rowHeight,
      incompleteRightEdge,
      cameraReferenceMs,
      edgeMeshCount,
    });
    rectangleIdx += rectanglesAdded;
  }
  slotMesh.count = rectangleIdx;
  edgeMesh.count = edgeMeshCount.count;
}

export function updateCameraXRange(
  newVisibleTsRange: TsRange,
  camera: THREE.OrthographicCamera,
): boolean {
  if (
    camera.left === newVisibleTsRange[0] &&
    camera.right === newVisibleTsRange[1]
  ) {
    return false;
  }
  camera.left = newVisibleTsRange[0];
  camera.right = newVisibleTsRange[1];
  camera.updateProjectionMatrix();
  return true;
}

export function updateCameraYRange(
  camera: THREE.OrthographicCamera,
  maxShredCount: number,
): boolean {
  if (camera.bottom === -maxShredCount) return false;
  camera.top = 0;
  camera.bottom = -maxShredCount;
  camera.updateProjectionMatrix();
  return true;
}

interface AddEventsForRowArgs {
  tempEventPositions: Map<
    Exclude<ShredEvent, ShredEvent.slot_complete>,
    { x: number; w: number }
  >;
  slotMesh: RectMesh;
  startRectangleIdx: number;
  eventTsDeltas: ShredEventTsDeltas;
  slotCompletionTsDelta: number | undefined;
  isSlotSkipped: boolean;
  y: number;
  rowHeight: number;
  // where an incomplete slot's bars end
  incompleteRightEdge: number;
  cameraReferenceMs?: number;
  // optionally add a left-edge mark on each row
  edgeMeshCount: EdgeMeshCount;
}

/**
 * Draw rows for shreds, with rectangles or dots for events.
 * Each row may represent partial or multiple shreds. Use the row shred priorities to determine
 * which shred to draw.
 */
function addEventsForRow({
  tempEventPositions,
  slotMesh,
  startRectangleIdx,
  eventTsDeltas,
  slotCompletionTsDelta,
  isSlotSkipped,
  y,
  rowHeight,
  incompleteRightEdge,
  cameraReferenceMs = 0,
  edgeMeshCount,
}: AddEventsForRowArgs) {
  let endTs: number;
  if (slotCompletionTsDelta != null) {
    endTs = slotCompletionTsDelta - cameraReferenceMs;
  } else if (isSlotSkipped) {
    // fixed-width dots never reach the edge, and a moved edge doesn't redraw
    // skipped slots, so a cutoff would drop dots for good. Matches hit-testing
    endTs = Infinity;
  } else {
    // event goes to max x
    endTs = incompleteRightEdge - cameraReferenceMs;
  }

  // draw events from highest to lowest priority
  for (const eventType of shredEventDescPriorities) {
    const rawStartTs = eventTsDeltas[eventType];
    if (rawStartTs == null) continue;
    const startTs = rawStartTs - cameraReferenceMs;

    // ignore overlapping events with lower priority
    if (startTs >= endTs) continue;

    tempEventPositions.set(eventType, {
      x: startTs,
      w: isSlotSkipped ? SKIPPED_SLOT_DOT_DURATION_MS : endTs - startTs,
    });
    endTs = startTs;
  }

  ensureRectCapacity(slotMesh, startRectangleIdx + tempEventPositions.size);
  let rectanglesAdded = 0;
  // left x of the earliest drawn event rectangle in this row, for the edge mark
  let firstEventX = Infinity;
  for (const [eventType, { x, w }] of tempEventPositions.entries()) {
    const color = getShredEventColor(
      isSlotSkipped,
      eventType,
      tempEventPositions,
    );

    // unknown event type, skip it
    if (color == null) continue;

    addRectangleToMesh(
      slotMesh,
      startRectangleIdx + rectanglesAdded,
      x,
      y,
      w,
      rowHeight,
      color,
    );
    rectanglesAdded++;

    if (x < firstEventX) {
      firstEventX = x;
    }
  }

  // add edge mark for non-skipped slots
  if (!isSlotSkipped && rectanglesAdded > 0) {
    ensureRectCapacity(edgeMeshCount.mesh, edgeMeshCount.count + 1);
    // width is ignored by the edge shader; height matches the event row
    addRectangleToMesh(
      edgeMeshCount.mesh,
      edgeMeshCount.count,
      firstEventX,
      y,
      0,
      rowHeight,
      EDGE_MARK_COLOR,
    );
    edgeMeshCount.count++;
  }
  return rectanglesAdded;
}

function getShredEventColor(
  isSlotSkipped: boolean,
  eventType: Exclude<ShredEvent, ShredEvent.slot_complete>,
  eventPositions: Map<
    Exclude<ShredEvent, ShredEvent.slot_complete>,
    { x: number; w: number }
  >,
): [number, number, number] | undefined {
  if (isSlotSkipped) return colors.skipped;
  switch (eventType) {
    case ShredEvent.shred_repair_request: {
      return colors.repairRequested;
    }
    case ShredEvent.shred_received_turbine: {
      return colors.receivedTurbine;
    }
    case ShredEvent.shred_received_repair: {
      return colors.receivedRepair;
    }
    case ShredEvent.shred_replayed: {
      if (eventPositions.has(ShredEvent.shred_received_repair)) {
        return colors.replayedRepair;
      } else if (eventPositions.has(ShredEvent.shred_received_turbine)) {
        return colors.replayedTurbine;
      } else {
        return colors.replayedNothing;
      }
    }
    case ShredEvent.shred_published: {
      return colors.published;
    }
  }
}
