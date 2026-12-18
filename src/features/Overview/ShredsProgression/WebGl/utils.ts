import type { MutableRefObject } from "react";
import type { RendererObj } from "../../../Shreds/types";
import type { LabelsState } from "../utils";
import { skippedClusterSlotsAtom } from "../../../../atoms";
import { rootSlotAtom } from "../../../../api/atoms";
import { delayMs } from "../../../Shreds/const";
import { getIncompleteSlotRightEdge } from "../../../Shreds/WebGl/drawUtils";
import { getDrawInfo } from "../../../Shreds/chartUtils";
import { getLeaderSlotsRange, overviewHoveredSlotAtom } from "../atoms";
import { updateLabels } from "../shredsProgressionPlugin";
import {
  drawShredsMeshes,
  setCanvasElWidth,
} from "../../../Shreds/WebGl/shredsMesh";
import { minDirtySlotByChartAtom } from "../../../Shreds/atoms";
import {
  getShredsState,
  getVisibleTsRange,
  isShredsPausedAtom,
} from "../pauseAtoms";
import { getDefaultStore } from "jotai";
import { updateSlotHighlightForSlots } from "../../../Replay/slotHighlight";

const store = getDefaultStore();

const EMPTY_INCOMPLETE_RIGHT_EDGES: ReadonlyMap<string, number> = new Map();

export function drawLive(
  chartId: string,
  rendererObj: RendererObj,
  labelsRef: MutableRefObject<{
    prevLabels: LabelsState;
    tempNewLabels: LabelsState;
  }>,
  scale: number,
  forceDraw: boolean,
  cssRange: [min: number, max: number],
) {
  // frozen while hovered. Not drawn during startup; we may have missed completion
  // events for the first slots, so only draw from min completed.
  const isPaused = store.get(isShredsPausedAtom);
  // paused frames only change on forced draws (pause, hover, resize)
  if (isPaused && !forceDraw) return;

  const state = getShredsState(store.get);
  if (!state) return;
  const { liveShreds, slotRange, minCompletedSlot, rangeAfterStartup } = state;
  const skippedSlotsCluster = store.get(skippedClusterSlotsAtom);
  const visibleTsRange = getVisibleTsRange(state, scale);

  const minSlot = Math.max(slotRange.min, minCompletedSlot);
  const maxSlot = slotRange.max;

  const { maxShreds, slots: drawSlots } = getDrawInfo(
    minSlot,
    maxSlot,
    { isFec: false, slotsShreds: liveShreds },
    undefined,
    visibleTsRange,
    // no draw overscan
    visibleTsRange,
    (slotNumber) => skippedSlotsCluster.has(slotNumber),
  );

  // for hit-testing. Incomplete slots are drawn to the live edge, so no right edges
  rendererObj.lastDrawInfo = {
    slots: drawSlots,
    incompleteRightEdges: EMPTY_INCOMPLETE_RIGHT_EDGES,
  };

  // keep the edge mark 1px wide as the canvas resizes
  setCanvasElWidth(
    rendererObj.shredsMeshes,
    rendererObj.renderer.domElement.width,
  );

  // a paused draw redraws every slot from the snapshot
  const minDirtySlot = isPaused
    ? undefined
    : store.get(minDirtySlotByChartAtom).get(chartId);
  // incomplete slots end at the live edge; hit-testing treats them as open-ended
  const incompleteRightEdge = getIncompleteSlotRightEdge(
    visibleTsRange[1],
    delayMs,
  );
  const needsRender = drawShredsMeshes(rendererObj.shredsMeshes, {
    visibleTsRange,
    maxShreds,
    slots: drawSlots,
    scene: rendererObj.scene,
    highlight: rendererObj.highlight,
    camera: rendererObj.camera,
    isSlotDirty: (slotNumber) =>
      minDirtySlot == null || slotNumber >= minDirtySlot,
    getIncompleteRightEdge: () => incompleteRightEdge,
    rootSlot: store.get(rootSlotAtom),
  });

  if (needsRender || forceDraw) {
    rendererObj.renderer.render(rendererObj.scene, rendererObj.camera);
  }

  // consumed the dirty slots; reset until the next update
  store.set(minDirtySlotByChartAtom, (prev) => {
    prev.set(chartId, Infinity);
    return prev;
  });

  const { prevLabels, tempNewLabels } = labelsRef.current;
  updateLabels(
    rangeAfterStartup,
    liveShreds.slots,
    skippedSlotsCluster,
    visibleTsRange,
    cssRange,
    prevLabels,
    tempNewLabels,
    getLeaderSlotsRange(rangeAfterStartup),
  );
  // switch map for reuse, don't create new maps each render
  labelsRef.current = {
    prevLabels: tempNewLabels,
    tempNewLabels: prevLabels,
  };
  prevLabels.groups.clear();
  prevLabels.slots.clear();
}

// like Replay's shreds track, hover doesn't redraw slot geometry
export function renderOverviewHover(rendererObj: RendererObj) {
  updateSlotHighlightForSlots(
    rendererObj.highlight,
    store.get(overviewHoveredSlotAtom),
  );
  rendererObj.renderer.render(rendererObj.scene, rendererObj.camera);
}
