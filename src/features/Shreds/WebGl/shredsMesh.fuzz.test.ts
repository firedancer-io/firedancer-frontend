import { expect, it } from "vitest";
import * as THREE from "three";
import { ShredEvent } from "../../../api/entities";
import type { DrawableSlot } from "../chartUtils";
import {
  createSlotHighlight,
  getRelativeHighlightSlot,
} from "../../Replay/slotHighlight";
import { createRectMesh, type TsRange } from "../../WebGl/webglUtils";
import { RECT_ATTRIBUTE_NAME, RECT_ITEM_SIZE } from "../../WebGl/const";
import { slotsPerLeader } from "../../../consts";
import { drawSingleSlotShreds, getShredRowHeight } from "./drawUtils";
import {
  SHREDS_COLOR_SLOT_ATTRIBUTE,
  createShredsMeshes,
  drawShredsMeshes,
  hasSettleableSlot,
  hasShredsMesh,
  setCanvasElWidth,
  type ShredsMeshes,
} from "./shredsMesh";

const SEED_COUNT = 100;
const DRAWS_PER_SEED = 60;
const INCOMPLETE_RIGHT_EDGE = 5000;
const SELECTED_RENDER_ORDER = 1e15;

type ShredsMesh = NonNullable<ShredsMeshes["selectedMesh"]>;

function createRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 2 ** 31;
  };
}

let dataVersion = 0;

// Each call returns different timings, so reused stale instances show up as wrong rects.
function createSlot(
  slotNumber: number,
  isFec: boolean,
  isComplete: boolean,
  isSkipped: boolean,
  shredCount: number,
): DrawableSlot {
  const shiftMs = (dataVersion++ % 7) * 3;
  const startMs = slotNumber - 1000 + shiftMs;
  const shreds = Array.from({ length: shredCount }, (_, i) => {
    const shred: number[] = [];
    shred[ShredEvent.shred_received_turbine] = startMs + i;
    return shred;
  });
  return {
    slotNumber,
    isFec,
    skipped: isSkipped,
    slot: {
      shreds,
      minEventTsDelta: startMs,
      completionTsDelta: isComplete ? startMs + 100 : undefined,
    },
  };
}

class InvariantError extends Error {}

function check(isOk: boolean, message: string) {
  if (!isOk) throw new InvariantError(message);
}

const isSameArray = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.prototype.every.call(a, (v, i) => v === b[i]);

function getSlotsPerMesh(isFec: boolean) {
  return isFec ? slotsPerLeader * 8 : slotsPerLeader;
}

function getBucketStartSlot(slotNumber: number, isFec: boolean) {
  const slotsPerMesh = getSlotsPerMesh(isFec);
  return Math.floor(slotNumber / slotsPerMesh) * slotsPerMesh;
}

function isSettledAt(
  { slotNumber, skipped, slot }: DrawableSlot,
  root?: number,
) {
  return (
    root !== undefined &&
    slotNumber <= root &&
    (skipped || slot.completionTsDelta != null)
  );
}

/**
 * Written from the batching rule, not the code: a slot batches if it's settled and so
 * is every input slot before it in its bucket, at the same granularity.
 */
function getExpectedSingles(sortedSlots: DrawableSlot[], root?: number) {
  const singles = new Set<number>();
  sortedSlots.forEach((drawSlot, idx) => {
    const bucketStart = getBucketStartSlot(drawSlot.slotNumber, drawSlot.isFec);
    let isBatched = isSettledAt(drawSlot, root);
    for (
      let prevIdx = idx - 1;
      isBatched &&
      prevIdx >= 0 &&
      sortedSlots[prevIdx].slotNumber >= bucketStart;
      prevIdx--
    ) {
      const prev = sortedSlots[prevIdx];
      isBatched = prev.isFec === drawSlot.isFec && isSettledAt(prev, root);
    }
    if (!isBatched) singles.add(drawSlot.slotNumber);
  });
  return singles;
}

const SEEDS = Array.from({ length: SEED_COUNT }, (_, idx) => idx + 1);

it.each(SEEDS)(
  "draws every input slot exactly once, in order, from its current data (seed %i)",
  (seed) => {
    // so a seed run alone gets the same slot timings as in the full run
    dataVersion = 0;
    const random = createRandom(seed);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera();
    const highlight = createSlotHighlight();
    getRelativeHighlightSlot(highlight, 1000);
    const shredsMeshes = createShredsMeshes(highlight.uniforms);
    setCanvasElWidth(shredsMeshes, 1600);
    const resources = { shredsMeshes, scene, camera, highlight };
    const scratch = {
      unitQuad: shredsMeshes.unitQuad,
      rectMaterial: shredsMeshes.material,
    };
    const expectedSlotMesh = createRectMesh(scratch);
    const expectedEdgeMesh = createRectMesh(scratch);

    let minSlot = 1000;
    let maxSlot = 1040;
    const otherGranularitySlots = new Set<number>();
    const dataBySlot = new Map<number, DrawableSlot>();
    let visibleTsRange: TsRange = [0, 1000];
    let cameraReferenceMs = 0;

    for (let drawIdx = 0; drawIdx < DRAWS_PER_SEED; drawIdx++) {
      const at = `seed ${seed}, draw ${drawIdx}`;

      // scroll, jump, or stay
      const move = random();
      if (move < 0.3) {
        minSlot += Math.floor(random() * 3);
        maxSlot += Math.floor(random() * 3);
      } else if (move < 0.45) {
        minSlot -= Math.floor(random() * 3);
        maxSlot -= Math.floor(random() * 3);
      } else if (move < 0.55) {
        minSlot = 1000 + Math.floor(random() * 100);
        maxSlot = minSlot + Math.floor(random() * 60);
      }
      maxSlot = Math.max(minSlot, maxSlot);

      const isFecActive = random() < 0.5;
      const dirtySlots = new Set<number>();
      const slots: DrawableSlot[] = [];
      for (let slotNumber = minSlot; slotNumber <= maxSlot; slotNumber++) {
        if (random() < 0.1) {
          // Left out, like a stale incomplete slot. Its data may change without a dirty flag.
          if (random() < 0.5) dataBySlot.delete(slotNumber);
          continue;
        }
        if (random() < 0.1) otherGranularitySlots.add(slotNumber);
        const isFec = otherGranularitySlots.has(slotNumber)
          ? !isFecActive
          : isFecActive;
        const kept = dataBySlot.get(slotNumber);
        const isChanged = !kept || kept.isFec !== isFec || random() < 0.05;
        const drawSlot = isChanged
          ? createSlot(
              slotNumber,
              isFec,
              random() < 0.85,
              random() < 0.05,
              1 + Math.floor(random() * 3),
            )
          : kept;
        // callers only flag drawn slots
        if (isChanged && kept) dirtySlots.add(slotNumber);
        dataBySlot.set(slotNumber, drawSlot);
        slots.push(drawSlot);
      }
      for (const slotNumber of [...dataBySlot.keys()]) {
        if ((slotNumber < minSlot || slotNumber > maxSlot) && random() < 0.3) {
          dataBySlot.delete(slotNumber);
        }
      }
      const rootSlot =
        random() < 0.1
          ? undefined
          : minSlot + Math.floor(random() * (maxSlot - minSlot + 10));
      const selectedSlot =
        random() < 0.4
          ? minSlot + Math.floor(random() * (maxSlot - minSlot + 1))
          : undefined;

      const zoom = random();
      if (zoom < 0.3) {
        const panMs = (random() - 0.5) * 400;
        visibleTsRange = [visibleTsRange[0] + panMs, visibleTsRange[1] + panMs];
      } else if (zoom < 0.55) {
        // down to 1µs, where appends to a group with a distant reference rewrite it
        const widthMs =
          zoom < 0.45 ? 100 + random() * 2000 : 10 ** -(1 + random() * 2);
        const centerMs = (visibleTsRange[0] + visibleTsRange[1]) / 2;
        visibleTsRange = [centerMs - widthMs / 2, centerMs + widthMs / 2];
      }
      const reference = random();
      if (reference < 0.3) cameraReferenceMs = visibleTsRange[0];
      else if (reference < 0.45) {
        cameraReferenceMs = Math.floor(visibleTsRange[0]) + 0.123456789;
      }

      drawShredsMeshes(resources, {
        visibleTsRange,
        cameraReferenceMs,
        maxShreds: 3,
        slots,
        isSlotDirty: (slotNumber) => dirtySlots.has(slotNumber),
        getIncompleteRightEdge: () => INCOMPLETE_RIGHT_EDGE,
        selectedSlot,
        rootSlot,
      });

      const { batchesByKey, singlesBySlot, selectedMesh } = shredsMeshes;
      const meshes = [
        ...batchesByKey.values(),
        ...singlesBySlot.values(),
        ...(selectedMesh ? [selectedMesh] : []),
      ];
      check(scene.children.length === meshes.length, `scene meshes, ${at}`);
      for (const [key, batch] of batchesByKey) {
        const { slotNumber, isFec } = batch.orderedSlots[0];
        const bucketStart = getBucketStartSlot(slotNumber, isFec);
        check(key === bucketStart * 2 + (isFec ? 1 : 0), `batch key, ${at}`);
        check(batch.slotIdxBase === bucketStart, `batch index base, ${at}`);
        for (const meshSlot of batch.orderedSlots) {
          check(
            getBucketStartSlot(meshSlot.slotNumber, meshSlot.isFec) ===
              bucketStart,
            `batch holds another bucket's slot, ${at}`,
          );
        }
      }
      for (const [slotNumber, single] of singlesBySlot) {
        const [meshSlot, ...rest] = single.orderedSlots;
        check(
          !rest.length &&
            meshSlot.slotNumber === slotNumber &&
            meshSlot.isDrawn,
          `single holds only its slot, ${at}`,
        );
      }

      const inputBySlot = new Map(slots.map((s) => [s.slotNumber, s]));
      const ownerBySlot = new Map<number, ShredsMesh>();
      const copiedSlot = selectedMesh?.orderedSlots[0].slotNumber;
      const marginMs = (visibleTsRange[1] - visibleTsRange[0]) * 0.01;
      for (const shredsMesh of meshes) {
        const isCopy = shredsMesh === selectedMesh;
        const { geometry } = shredsMesh.mesh;
        const rects = geometry.getAttribute(RECT_ATTRIBUTE_NAME)
          .array as Float32Array;
        const colorSlots = geometry.getAttribute(
          SHREDS_COLOR_SLOT_ATTRIBUTE.name,
        ).array as Uint8Array;
        (shredsMesh.mesh.onBeforeRender as () => void)();
        const mask = shredsMeshes.material.uniforms.uDrawnSlotMask
          .value as Float32Array;

        let startIdx = 0;
        let prevSlotNumber = -Infinity;
        let drawnMinX = Infinity;
        let drawnMaxX = -Infinity;
        let isVisible = false;
        const fromX = visibleTsRange[0] - marginMs - shredsMesh.referenceX;
        const toX = visibleTsRange[1] + marginMs - shredsMesh.referenceX;
        for (const meshSlot of shredsMesh.orderedSlots) {
          const { slotNumber, slotIdx, endInstanceIdx } = meshSlot;
          check(slotNumber > prevSlotNumber, `geometry slot order, ${at}`);
          prevSlotNumber = slotNumber;
          check(
            slotIdx === slotNumber - shredsMesh.slotIdxBase && slotIdx < 32,
            `slot index, ${at}`,
          );
          check(
            meshSlot.isFec === shredsMesh.orderedSlots[0].isFec,
            `one granularity per mesh, ${at}`,
          );

          let minX = Infinity;
          let maxX = -Infinity;
          for (let i = startIdx; i < endInstanceIdx; i++) {
            check(
              colorSlots[i * 4 + 3] === slotIdx,
              `instance slot index, ${at}`,
            );
            const x = rects[i * RECT_ITEM_SIZE];
            const width = rects[i * RECT_ITEM_SIZE + 2];
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, width < 0 ? x : x + width);
          }
          check(
            meshSlot.minX === minX && meshSlot.maxX === maxX,
            `slot bounds, ${at}`,
          );

          const isHidden = !isCopy && slotNumber === copiedSlot;
          const isMaskedIn = mask[slotIdx] === 1;
          check(
            isMaskedIn === (meshSlot.isDrawn && !isHidden),
            `mask for ${slotNumber}, ${at}`,
          );
          if (isMaskedIn && maxX >= fromX && minX <= toX) isVisible = true;

          if (meshSlot.isDrawn) {
            drawnMinX = Math.min(drawnMinX, minX);
            drawnMaxX = Math.max(drawnMaxX, maxX);
            const input = inputBySlot.get(slotNumber);
            check(
              !!input,
              `drawn slot ${slotNumber} isn't in the input, ${at}`,
            );
            check(
              input!.isFec === meshSlot.isFec &&
                input!.skipped === meshSlot.isSkipped,
              `drawn slot kind, ${at}`,
            );
            drawSingleSlotShreds(
              input!.slot,
              input!.skipped,
              expectedSlotMesh,
              INCOMPLETE_RIGHT_EDGE,
              getShredRowHeight(input!.isFec),
              shredsMesh.referenceX,
              expectedEdgeMesh,
            );
            const shredCount = expectedSlotMesh.count;
            check(
              endInstanceIdx - startIdx === shredCount + expectedEdgeMesh.count,
              `instance count for ${slotNumber}, ${at}`,
            );
            check(
              isSameArray(
                rects.subarray(
                  startIdx * RECT_ITEM_SIZE,
                  (startIdx + shredCount) * RECT_ITEM_SIZE,
                ),
                expectedSlotMesh.rectArray.subarray(
                  0,
                  shredCount * RECT_ITEM_SIZE,
                ),
              ),
              `stale instances for ${slotNumber}, ${at}`,
            );
            if (!isCopy) {
              check(
                !ownerBySlot.has(slotNumber),
                `${slotNumber} drawn twice, ${at}`,
              );
              ownerBySlot.set(slotNumber, shredsMesh);
            }
          }
          startIdx = endInstanceIdx;
        }
        check(startIdx === geometry.instanceCount, `instance count, ${at}`);
        check(
          shredsMesh.drawnMinX === drawnMinX &&
            shredsMesh.drawnMaxX === drawnMaxX,
          `drawn bounds, ${at}`,
        );
        check(shredsMesh.mesh.visible === isVisible, `visibility, ${at}`);
        check(
          shredsMesh.mesh.position.x ===
            shredsMesh.referenceX - cameraReferenceMs,
          `position, ${at}`,
        );
      }

      for (const { slotNumber, isFec } of slots) {
        check(ownerBySlot.has(slotNumber), `${slotNumber} isn't drawn, ${at}`);
        check(
          hasShredsMesh(shredsMeshes, slotNumber, isFec) &&
            !hasShredsMesh(shredsMeshes, slotNumber, !isFec),
          `lookup for ${slotNumber}, ${at}`,
        );
      }
      for (
        let slotNumber = minSlot - 40;
        slotNumber <= maxSlot + 40;
        slotNumber++
      ) {
        if (inputBySlot.has(slotNumber)) continue;
        check(
          !hasShredsMesh(shredsMeshes, slotNumber, false) &&
            !hasShredsMesh(shredsMeshes, slotNumber, true),
          `lookup finds undrawn ${slotNumber}, ${at}`,
        );
      }

      // Meshes drawn in render order must hold ascending, non-overlapping slots.
      const drawnRanges = meshes
        .filter(
          (m) =>
            m !== selectedMesh && m.mesh.renderOrder !== SELECTED_RENDER_ORDER,
        )
        .sort((a, b) => a.mesh.renderOrder - b.mesh.renderOrder)
        .map((m) =>
          m.orderedSlots.filter((s) => s.isDrawn).map((s) => s.slotNumber),
        );
      for (let i = 1; i < drawnRanges.length; i++) {
        check(
          Math.max(...drawnRanges[i - 1]) < Math.min(...drawnRanges[i]),
          `draw order, ${at}`,
        );
      }

      const selectedOwner =
        selectedSlot === undefined ? undefined : ownerBySlot.get(selectedSlot);
      if (selectedOwner) {
        const isAlone =
          selectedOwner.orderedSlots.filter((s) => s.isDrawn).length === 1;
        check(!!selectedMesh === !isAlone, `copied unless alone, ${at}`);
        check(
          (selectedOwner.mesh.renderOrder === SELECTED_RENDER_ORDER) ===
            isAlone,
          `raised when alone, ${at}`,
        );
        if (selectedMesh) {
          check(
            copiedSlot === selectedSlot,
            `copy holds the selected slot, ${at}`,
          );
          check(
            selectedMesh.referenceX === selectedOwner.referenceX,
            `copy shares its batch's reference, ${at}`,
          );
        }
      } else {
        check(!selectedMesh, `copy without a drawn selected slot, ${at}`);
      }

      const expectedSingles = getExpectedSingles(slots, rootSlot);
      check(
        isSameArray(
          [...singlesBySlot.keys()].sort((a, b) => a - b),
          [...expectedSingles].sort((a, b) => a - b),
        ),
        `singles, ${at}`,
      );
      // A root step that would batch a single must request a redraw. A slot settling
      // behind a break may request one that changes nothing.
      const nextRoot = (rootSlot ?? minSlot) + Math.floor(random() * 4);
      const nextSingles = getExpectedSingles(slots, nextRoot);
      if ([...expectedSingles].some((slot) => !nextSingles.has(slot))) {
        check(
          hasSettleableSlot(shredsMeshes, nextRoot),
          `missed settleable at root ${nextRoot}, ${at}`,
        );
      }
    }
    expect(dataVersion).toBeGreaterThan(0);
  },
);
