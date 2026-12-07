import * as THREE from "three";
import {
  createRectResources,
  disposeRectResources,
  type RectMesh,
  type RectResources,
  addRectangleToMesh,
  ensureRectCapacity,
  updateRectMeshCounts,
  createRectMesh,
  createRenderer,
  type TsRange,
  updateMeshRange,
  type RgbColor,
} from "../../WebGl/webglUtils.ts";
import { convertToWebGlColor } from "../../WebGl/color.ts";
import type { ContextHelpers } from "../../WebGl/useWebGlEventHandlers.ts";
import { msBucketSizes, nsBucketSizes } from "../const.ts";
import type { AggGranularity, AggSlots } from "../../../api/types.ts";
import { calcRelativeMs } from "../utils.ts";
import {
  getBucketColor,
  BucketColorState,
  type ColorInfo,
} from "../slotUtils.ts";
import {
  epochSkippedSlotColor,
  epochSliderProgressColor,
  epochSliderTrackColor,
  mySlotsColor,
  replayMiniMapSkippedColor,
} from "../../../colors.ts";

const bucketColors: Record<BucketColorState, ColorInfo> = {
  [BucketColorState.MyNotSkipped]: {
    color: convertToWebGlColor(mySlotsColor),
  },
  [BucketColorState.MySkipped]: {
    color: convertToWebGlColor(epochSkippedSlotColor),
    minWeight: 0.3,
  },
  [BucketColorState.OtherSkipped]: {
    color: convertToWebGlColor(replayMiniMapSkippedColor),
    minWeight: 0.3,
  },
  [BucketColorState.OtherNotSkipped]: {
    color: convertToWebGlColor(epochSliderProgressColor),
  },
};

const emptyBucketColor: RgbColor = convertToWebGlColor(epochSliderTrackColor);

const opacity = 1;
const minY = 0;
const maxY = 1;

interface MeshReferences {
  granularity: AggGranularity;
  // start ns of the first bucket at current granularity
  bucketReferenceNs: bigint;
}

export type RendererObj = {
  renderer: THREE.WebGLRenderer;
  camera: THREE.OrthographicCamera;
  scene: THREE.Scene;
  resources: RectResources;
  mesh: RectMesh;
  meshReferences: MeshReferences | undefined;
  cleanUp: () => void;
};

/**
 * Draw mini map into a single mesh that grows with ensureRectCapacity as needed
 */
export function setUpRenderer(
  setUpContextListeners: ContextHelpers["setUpContextListeners"],
  getWasContextLost: ContextHelpers["getWasContextLost"],
): RendererObj | undefined {
  const rendererObj = createRenderer(setUpContextListeners, getWasContextLost);
  if (!rendererObj) return;

  const { renderer, cleanUpRenderer } = rendererObj;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, maxY, minY, 0.5, 10);
  camera.position.z = 1;

  const resources = createRectResources(opacity);
  const mesh = createRectMesh(resources);
  scene.add(mesh.mesh);

  const cleanUp = () => {
    // If context was lost at some point, its GPU objects are already gone so skip objects disposal,
    // to prevent warnings e.g. WebGL: INVALID_OPERATION: delete: object does not belong to this context
    // Three doesn't restore GPU objects for restored contexts unless there's a render.
    // Remount on restore to reset the context listeners state
    if (!getWasContextLost()) {
      mesh.mesh.geometry.dispose();
      // dispose this chart's own unitQuad / sharedMaterial
      disposeRectResources(resources);
    }
    cleanUpRenderer();
  };

  return {
    renderer,
    camera,
    scene,
    resources,
    mesh,
    meshReferences: undefined,
    cleanUp,
  };
}

export function render(rendererObj: RendererObj) {
  const { renderer, scene, camera } = rendererObj;
  renderer.render(scene, camera);
}

/**
 * Draw rectangles. Appends data if granularity is the same as in the last draw.
 * The single mesh grows via ensureRectCapacity as more buckets arrive.
 */
export function drawMiniMap(
  rendererObj: RendererObj,
  newData: AggSlots,
  referenceNs: bigint,
) {
  const { mesh } = rendererObj;
  const {
    granularity,
    reference_ts_ns,
    start_slot,
    end_slot,
    skipped,
    mine,
    mine_skipped,
  } = newData;

  if (newData.granularity !== rendererObj.meshReferences?.granularity) {
    // reset mesh on granularity change
    updateRectMeshCounts(mesh, 0);

    // first bucket start ts
    const bucketReferenceNs =
      reference_ts_ns - (reference_ts_ns % nsBucketSizes[granularity]);

    // initialize mesh range
    rendererObj.meshReferences = {
      granularity: newData.granularity,
      bucketReferenceNs,
    };
  }

  const bucketSizeMs = msBucketSizes[granularity];
  const bucketSizeNs = nsBucketSizes[granularity];

  // track the range of rectangle indices updated in this draw
  let minIdx = Infinity;
  let maxIdx = -Infinity;

  const startBucketIdx = Number(
    (reference_ts_ns - rendererObj.meshReferences.bucketReferenceNs) /
      bucketSizeNs,
  );

  // one rectangle per bucket, indexed from the mesh reference
  const endRectIdx = startBucketIdx + start_slot.length;
  ensureRectCapacity(mesh, endRectIdx + 1);

  const startX =
    // use bigint to prevent ms rounding imprecision
    calcRelativeMs(
      referenceNs,
      rendererObj.meshReferences.bucketReferenceNs +
        BigInt(startBucketIdx) * bucketSizeNs,
    );

  const height = maxY - minY;

  for (let i = 0; i < start_slot.length; i++) {
    const startSlot = start_slot[i];
    const endSlot = end_slot[i];
    const slotCount =
      startSlot != null && endSlot != null && endSlot >= startSlot
        ? endSlot - startSlot + 1
        : 0;

    const color = getBucketColor({
      totalCount: slotCount,
      skippedCount: skipped[i],
      mineCount: mine[i],
      mySkippedCount: mine_skipped[i],
      colors: bucketColors,
      emptyColor: emptyBucketColor,
    });

    const x = startX + i * bucketSizeMs;
    const rectIdx = startBucketIdx + i;

    addRectangleToMesh(mesh, rectIdx, x, minY, bucketSizeMs, height, color);

    minIdx = Math.min(minIdx, rectIdx);
    maxIdx = Math.max(maxIdx, rectIdx);
  }

  if (maxIdx < minIdx) return;

  // update mesh count / range
  const newCount = maxIdx + 1;
  if (mesh.count < newCount) {
    updateRectMeshCounts(mesh, newCount);
  }

  updateMeshRange(mesh, [minIdx, maxIdx]);
}

export function moveCamera(rendererObj: RendererObj, worldRangeMs: TsRange) {
  const { camera } = rendererObj;

  camera.left = worldRangeMs[0];
  camera.right = worldRangeMs[1];
  camera.updateProjectionMatrix();
}
