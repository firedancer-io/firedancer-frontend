import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ShredEvent } from "../../../api/entities";
import type { DrawableSlot } from "../chartUtils";
import type { TsRange } from "../../WebGl/webglUtils";
import { RECT_ATTRIBUTE_NAME, RECT_ITEM_SIZE } from "../../WebGl/const";
import { slotsPerLeader } from "../../../consts";
import { SHREDS_PER_FEC_SET } from "../const";
import {
  NO_SLOT,
  createSlotHighlight,
  getRelativeHighlightSlot,
  updateSlotHighlightForSlots,
} from "../../Replay/slotHighlight";
import {
  SHREDS_COLOR_SLOT_ATTRIBUTE,
  clearShredsMeshes,
  createShredsMeshes,
  disposeShredsMeshes,
  drawShredsMeshes,
  getSlotDrawOrder,
  hasSettleableSlot,
  hasShredsMesh,
  isSelectionRedrawNeeded,
  setCanvasElWidth,
  setHoveredShred,
  type ShredsMeshes,
  type ShredsRenderResources,
} from "./shredsMesh";
import { colors } from "./const";

// one shred per slot, received at startMs and complete 100ms later
function drawableSlot(
  slotNumber: number,
  startMs = slotNumber - 1000,
  isFec = false,
): DrawableSlot {
  const shred = [];
  shred[ShredEvent.shred_received_turbine] = startMs;
  return {
    slotNumber,
    isFec,
    skipped: false,
    slot: {
      shreds: [shred],
      minEventTsDelta: startMs,
      completionTsDelta: startMs + 100,
    },
  };
}

function setUp(): ShredsRenderResources {
  const highlight = createSlotHighlight();
  getRelativeHighlightSlot(highlight, 1000);
  return {
    shredsMeshes: createShredsMeshes(highlight.uniforms),
    scene: new THREE.Scene(),
    camera: new THREE.OrthographicCamera(),
    highlight,
  };
}

function draw(
  resources: ShredsRenderResources,
  slots: DrawableSlot[],
  {
    isSlotDirty = () => false,
    incompleteRightEdge = 2050,
    selectedSlot,
    // above every test slot, so they're settled unless a test says otherwise
    rootSlot = 10_000,
    visibleTsRange = [0, 1000] as TsRange,
    cameraReferenceMs = 0,
  }: {
    isSlotDirty?: (slotNumber: number) => boolean;
    incompleteRightEdge?: number;
    selectedSlot?: number;
    // null: not known yet
    rootSlot?: number | null;
    visibleTsRange?: TsRange;
    cameraReferenceMs?: number;
  } = {},
) {
  return drawShredsMeshes(resources, {
    visibleTsRange,
    maxShreds: 1,
    slots,
    cameraReferenceMs,
    isSlotDirty,
    getIncompleteRightEdge: () => incompleteRightEdge,
    selectedSlot,
    rootSlot: rootSlot ?? undefined,
  });
}

type ShredsMesh = NonNullable<ShredsMeshes["selectedMesh"]>;

const drawsSlot = (
  shredsMesh: ShredsMesh,
  slotNumber: number,
  isFec: boolean,
) =>
  shredsMesh.orderedSlots.some(
    (s) => s.slotNumber === slotNumber && s.isFec === isFec && s.isDrawn,
  );

function getBatch(
  shredsMeshes: ShredsMeshes,
  slotNumber: number,
  isFec = false,
) {
  const shredsMesh = [...shredsMeshes.batchesByKey.values()].find((m) =>
    drawsSlot(m, slotNumber, isFec),
  );
  if (!shredsMesh) throw new Error(`no batch draws slot ${slotNumber}`);
  return shredsMesh;
}

function getSingle(shredsMeshes: ShredsMeshes, slotNumber: number) {
  const shredsMesh = shredsMeshes.singlesBySlot.get(slotNumber);
  if (!shredsMesh) throw new Error(`no single mesh for ${slotNumber}`);
  return shredsMesh;
}

const byNumber = (a: number, b: number) => a - b;

// slot indices in the geometry that the shader skips
function getMaskedSlotIdxs(shredsMeshes: ShredsMeshes, shredsMesh: ShredsMesh) {
  const { material } = shredsMeshes;
  // meshes share the material, so each must flag its uniforms for upload
  material.uniformsNeedUpdate = false;
  (shredsMesh.mesh.onBeforeRender as () => void)();
  expect(material.uniformsNeedUpdate).toBe(true);
  const mask = material.uniforms.uDrawnSlotMask.value as Float32Array;
  return shredsMesh.orderedSlots
    .map(({ slotIdx }) => slotIdx)
    .filter((slotIdx) => mask[slotIdx] === 0);
}

// each batch's first drawn slot
const batchStarts = (shredsMeshes: ShredsMeshes) =>
  [...shredsMeshes.batchesByKey.values()]
    .map((m) => m.orderedSlots.find((s) => s.isDrawn)!.slotNumber)
    .sort(byNumber);

const singleSlots = (shredsMeshes: ShredsMeshes) =>
  [...shredsMeshes.singlesBySlot.keys()].sort(byNumber);

// every slot in the geometry, drawn or not
const slotNumbers = (shredsMesh: ShredsMesh) =>
  shredsMesh.orderedSlots.map((s) => s.slotNumber);

const rectArray = (shredsMesh: { mesh: THREE.Mesh }) =>
  shredsMesh.mesh.geometry.getAttribute(RECT_ATTRIBUTE_NAME).array;

const colorSlotArray = (shredsMesh: { mesh: THREE.Mesh }) =>
  shredsMesh.mesh.geometry.getAttribute(SHREDS_COLOR_SLOT_ATTRIBUTE.name).array;

const rectAttr = (shredsMesh: { mesh: THREE.Mesh }) =>
  shredsMesh.mesh.geometry.getAttribute(
    RECT_ATTRIBUTE_NAME,
  ) as THREE.InstancedBufferAttribute;

const getPooledBytes = (shredsMeshes: ShredsMeshes) =>
  shredsMeshes.availableMeshes.reduce(
    (sum, shredsMesh) =>
      sum +
      rectArray(shredsMesh).byteLength +
      colorSlotArray(shredsMesh).byteLength,
    0,
  );

const order = (shredsMeshes: ShredsMeshes, slot: number) =>
  getSlotDrawOrder(shredsMeshes, slot);

describe("drawShredsMeshes", () => {
  it("draws a leader group of shred slots per mesh", () => {
    const resources = setUp();
    const { scene, shredsMeshes } = resources;
    draw(
      resources,
      [1000, 1001, 1002, 1003, 1004].map((slot) => drawableSlot(slot)),
    );

    expect(batchStarts(shredsMeshes)).toEqual([1000, 1004]);
    expect(getBatch(shredsMeshes, 1000).mesh.geometry.instanceCount).toBe(8);
    // one draw call per mesh
    expect(scene.children).toHaveLength(2);
  });

  it("draws 32 slots per mesh at fec granularity", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(
      resources,
      [1023, 1024, 1055].map((slot) => drawableSlot(slot, slot - 1000, true)),
    );

    expect(batchStarts(shredsMeshes)).toEqual([1023, 1024]);
    expect(slotNumbers(getBatch(shredsMeshes, 1024, true))).toEqual([
      1024, 1055,
    ]);
  });

  it("ends a bucket's batch where granularity changes, keeping slot order", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [
      drawableSlot(1000),
      drawableSlot(1001, 1, true),
      drawableSlot(1002),
    ]);

    expect(batchStarts(shredsMeshes)).toEqual([1000]);
    expect(singleSlots(shredsMeshes)).toEqual([1001, 1002]);
    expect(order(shredsMeshes, 1000)).toBeLessThan(order(shredsMeshes, 1001));
    expect(order(shredsMeshes, 1001)).toBeLessThan(order(shredsMeshes, 1002));
    const renderOrders = [
      getBatch(shredsMeshes, 1000),
      getSingle(shredsMeshes, 1001),
      getSingle(shredsMeshes, 1002),
    ].map(({ mesh }) => mesh.renderOrder);
    expect(renderOrders).toEqual([...renderOrders].sort((a, b) => a - b));
    expect(new Set(renderOrders).size).toBe(3);
    expect(hasShredsMesh(shredsMeshes, 1001, true)).toBe(true);
    expect(hasShredsMesh(shredsMeshes, 1001, false)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 1002, false)).toBe(true);
  });

  it("groups shred fallback slots by 4 among fec slots", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [
      drawableSlot(992, -8, true),
      ...[1000, 1001, 1002, 1003, 1004].map((slot) => drawableSlot(slot)),
      drawableSlot(1010, 10, true),
    ]);
    expect(batchStarts(shredsMeshes)).toEqual([992, 1000, 1004]);
    // after the shred slots in its fec bucket
    expect(singleSlots(shredsMeshes)).toEqual([1010]);
    expect(slotNumbers(getBatch(shredsMeshes, 1000))).toHaveLength(4);
  });

  it("draws bigger slots on top, each slot's edge marks right after its shreds", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // 1001 has no data, so slot indices count slot numbers, not positions
    draw(resources, [drawableSlot(1000), drawableSlot(1002)]);

    const shredsMesh = getBatch(shredsMeshes, 1000);
    // shred, edge, shred, edge
    const slotIdxs = [0, 1, 2, 3].map(
      (i) => colorSlotArray(shredsMesh)[i * 4 + 3],
    );
    expect(slotIdxs).toEqual([0, 0, 2, 2]);
    const widths = [0, 1, 2, 3].map(
      (i) => rectArray(shredsMesh)[i * RECT_ITEM_SIZE + 2],
    );
    expect(widths[0]).toBeGreaterThan(0);
    expect(widths[1]).toBeLessThan(0);
    expect(widths[2]).toBeGreaterThan(0);
    expect(widths[3]).toBeLessThan(0);
  });

  it("draws later meshes on top, and the selected slot above all", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1004, 1008].map((slot) => drawableSlot(slot));
    draw(resources, slots, { selectedSlot: 1004 });

    expect(order(shredsMeshes, 1008)).toBeGreaterThan(
      order(shredsMeshes, 1000),
    );
    expect(order(shredsMeshes, 1004)).toBeGreaterThan(
      order(shredsMeshes, 1008),
    );
    // what three.js draws by, matching hit-testing
    const first = getBatch(shredsMeshes, 1000).mesh;
    const last = getBatch(shredsMeshes, 1008).mesh;
    expect(last.renderOrder).toBeGreaterThan(first.renderOrder);
    // 1004 is alone in its group, so its own mesh draws on top
    expect(getBatch(shredsMeshes, 1004).mesh.renderOrder).toBeGreaterThan(
      last.renderOrder,
    );
    expect(hasShredsMesh(shredsMeshes, 1004, false)).toBe(true);
    expect(hasShredsMesh(shredsMeshes, 1004, true)).toBe(false);
  });

  it("raises a selected slot's own mesh instead of copying it, when it's alone there", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // 1001 is above the root, e.g. the live slot, so its bars extend every draw
    const slots = [drawableSlot(1000), drawableSlot(1001)];
    const isSlotDirty = (slot: number) => slot === 1001;
    draw(resources, slots, { rootSlot: 1000 });
    const liveMesh = getSingle(shredsMeshes, 1001);
    const version = rectAttr(liveMesh).version;

    expect(draw(resources, slots, { rootSlot: 1000, selectedSlot: 1001 })).toBe(
      true,
    );
    expect(shredsMeshes.selectedMesh).toBeUndefined();
    expect(rectAttr(liveMesh).version).toBe(version);
    expect(liveMesh.mesh.renderOrder).toBe(order(shredsMeshes, 1001));
    expect(liveMesh.mesh.renderOrder).toBeGreaterThan(
      getBatch(shredsMeshes, 1000).mesh.renderOrder + 1,
    );

    // one write per update, not two
    draw(resources, slots, {
      rootSlot: 1000,
      selectedSlot: 1001,
      isSlotDirty,
    });
    expect(rectAttr(liveMesh).version).toBe(version + 1);
    expect(shredsMeshes.selectedMesh).toBeUndefined();

    expect(draw(resources, slots, { rootSlot: 1000 })).toBe(true);
    expect(liveMesh.mesh.renderOrder).toBe(1001);
    expect(rectAttr(liveMesh).version).toBe(version + 1);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(false);
  });

  it("packs a selected copy against its group's reference, so its edges match the original", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000, 100), drawableSlot(1001, 300)];
    draw(resources, slots);
    const group = getBatch(shredsMeshes, 1000);

    // zoomed in and panned: a new camera reference, but the group keeps its own
    const zoomed = {
      visibleTsRange: [250, 500] as TsRange,
      cameraReferenceMs: 250,
    };
    draw(resources, slots, { ...zoomed, selectedSlot: 1001 });
    const copy = shredsMeshes.selectedMesh!;
    expect(copy.referenceX).toBe(group.referenceX);
    // 1001's bar and edge mark, at instances 2 and 3 of the group
    const groupRects = Array.from(
      rectArray(group).subarray(2 * RECT_ITEM_SIZE, 4 * RECT_ITEM_SIZE),
    );
    expect(Array.from(rectArray(copy).subarray(0, 2 * RECT_ITEM_SIZE))).toEqual(
      groupRects,
    );

    // the camera reference differs from the copy's, yet the copy is kept
    const copyVersion = rectAttr(copy).version;
    expect(draw(resources, slots, { ...zoomed, selectedSlot: 1001 })).toBe(
      false,
    );
    expect(rectAttr(copy).version).toBe(copyVersion);

    // a group rewrite moves its reference, and the copy follows
    draw(resources, slots, {
      ...zoomed,
      selectedSlot: 1001,
      isSlotDirty: (slot) => slot === 1000,
    });
    expect(group.referenceX).toBe(250);
    expect(copy.referenceX).toBe(250);
  });

  it("copies a selected slot once its group gains another slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1004)], { selectedSlot: 1004 });
    expect(shredsMeshes.selectedMesh).toBeUndefined();

    const slots = [drawableSlot(1004), drawableSlot(1005)];
    draw(resources, slots, { selectedSlot: 1004 });
    const group = getBatch(shredsMeshes, 1004);
    expect(slotNumbers(shredsMeshes.selectedMesh!)).toEqual([1004]);
    expect(group.mesh.renderOrder).toBe(1004);
    expect(getMaskedSlotIdxs(shredsMeshes, group)).toEqual([0]);
  });

  it("needs a selection redraw only to restore or move a drawn slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)]);
    expect(isSelectionRedrawNeeded(shredsMeshes, 1004)).toBe(false);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(false);
    expect(isSelectionRedrawNeeded(shredsMeshes, 1000)).toBe(true);

    draw(resources, [drawableSlot(1000)], { selectedSlot: 1000 });
    // releases the selected mesh
    expect(isSelectionRedrawNeeded(shredsMeshes, 1004)).toBe(true);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(true);
  });

  it("hides a selected slot in its group, which stays unchanged as the selection moves", () => {
    const resources = setUp();
    const { scene, shredsMeshes } = resources;
    // 1002 has no data, so 1003's index (3) differs from its position (2)
    const slots = [1000, 1001, 1003, 1004].map((slot) => drawableSlot(slot));
    draw(resources, slots);
    const group = getBatch(shredsMeshes, 1000);
    const laterGroup = getBatch(shredsMeshes, 1004);
    const version = rectAttr(group).version;

    // first, middle and last slot of the group
    for (const selectedSlot of [1000, 1001, 1003]) {
      expect(draw(resources, slots, { selectedSlot })).toBe(true);
      expect(draw(resources, slots, { selectedSlot })).toBe(false);
      expect(getBatch(shredsMeshes, 1000)).toBe(group);
      expect(slotNumbers(shredsMeshes.selectedMesh!)).toEqual([selectedSlot]);
      expect(getMaskedSlotIdxs(shredsMeshes, group)).toEqual([
        selectedSlot - 1000,
      ]);
      expect(
        getMaskedSlotIdxs(shredsMeshes, shredsMeshes.selectedMesh!),
      ).toEqual([]);
      expect(hasShredsMesh(shredsMeshes, selectedSlot, false)).toBe(true);
      expect(shredsMeshes.selectedMesh!.mesh.renderOrder).toBeGreaterThan(
        laterGroup.mesh.renderOrder,
      );
    }
    const copyMesh = shredsMeshes.selectedMesh!.mesh;

    expect(draw(resources, slots)).toBe(true);
    expect(scene.children).not.toContain(copyMesh);
    expect(draw(resources, slots)).toBe(false);
    expect(shredsMeshes.selectedMesh).toBeUndefined();
    expect(getMaskedSlotIdxs(shredsMeshes, group)).toEqual([]);
    expect(group.mesh.geometry.instanceCount).toBe(6);
    expect(rectAttr(group).version).toBe(version);
  });

  it("hides a group whose only visible slot is selected", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    const visibleTsRange: TsRange = [0, 200];
    draw(resources, slots, { visibleTsRange });
    const group = getBatch(shredsMeshes, 1000);
    expect(group.mesh.visible).toBe(true);

    draw(resources, slots, { visibleTsRange, selectedSlot: 1000 });
    expect(group.mesh.visible).toBe(false);
    expect(shredsMeshes.selectedMesh!.mesh.visible).toBe(true);

    draw(resources, slots, { visibleTsRange, selectedSlot: 1001 });
    expect(group.mesh.visible).toBe(true);
  });

  it("culls a group by the slots it still draws once its leading slots scroll out", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    draw(resources, slots);
    const group = getBatch(shredsMeshes, 1000);

    draw(resources, slots.slice(1), { visibleTsRange: [0, 200] });
    expect(getBatch(shredsMeshes, 1001)).toBe(group);
    expect(group.mesh.visible).toBe(false);
    // the fast bounds check skips it without testing each slot
    expect([group.drawnMinX, group.drawnMaxX]).toEqual([500, 600]);
  });

  it("stops drawing trailing slots without uploading, and rewrites one that returns", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(resources, slots);
    const group = getBatch(shredsMeshes, 1000);
    const attr = rectAttr(group);
    attr.onUploadCallback();
    const version = attr.version;

    expect(draw(resources, slots.slice(0, 2))).toBe(true);
    expect(draw(resources, slots.slice(0, 2))).toBe(false);
    expect(attr.version).toBe(version);
    expect(hasShredsMesh(shredsMeshes, 1002, false)).toBe(false);
    expect(getMaskedSlotIdxs(shredsMeshes, group)).toEqual([2]);

    // its data may have changed while undrawn, so it isn't reused
    draw(resources, slots);
    expect(getMaskedSlotIdxs(shredsMeshes, group)).toEqual([]);
    expect(attr.updateRanges).toEqual([
      { start: 4 * RECT_ITEM_SIZE, count: 2 * RECT_ITEM_SIZE },
    ]);
  });

  it("culls a group by the slots left after its trailing slots drop", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    draw(resources, slots, { visibleTsRange: [0, 200] });
    const group = getBatch(shredsMeshes, 1000);

    draw(resources, slots.slice(0, 1), { visibleTsRange: [0, 200] });
    expect(group.mesh.visible).toBe(true);
    expect([group.drawnMinX, group.drawnMaxX]).toEqual([0, 100]);
  });

  it("merges a hidden mesh's pending writes into one range", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    const visibleTsRange: TsRange = [5000, 6000];
    draw(resources, slots, { visibleTsRange });
    const group = getBatch(shredsMeshes, 1000);
    expect(group.mesh.visible).toBe(false);
    const attr = rectAttr(group);
    attr.onUploadCallback();

    for (let i = 0; i < 3; i++) {
      draw(resources, slots, {
        visibleTsRange,
        isSlotDirty: (slot) => slot === 1001,
      });
    }
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
  });

  it("keeps a hidden mesh's pending writes when its trailing slots drop", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    const visibleTsRange: TsRange = [5000, 6000];
    draw(resources, slots.slice(0, 1), { visibleTsRange });
    const group = getBatch(shredsMeshes, 1000);
    const attr = rectAttr(group);
    attr.onUploadCallback();
    draw(resources, slots, { visibleTsRange });

    draw(resources, slots.slice(0, 2), { visibleTsRange });
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
  });

  it("culls a group when the visible range falls between its slots", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    draw(resources, slots, { visibleTsRange: [200, 400] });
    expect(getBatch(shredsMeshes, 1000).mesh.visible).toBe(false);
  });

  it("rewrites a group from its first changed slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(resources, slots);
    const group = getBatch(shredsMeshes, 1000);
    const attr = rectAttr(group);
    attr.onUploadCallback();

    draw(resources, slots, { isSlotDirty: (slot) => slot === 1001 });
    expect(slotNumbers(group)).toEqual([1000, 1001, 1002]);
    expect(group.mesh.geometry.instanceCount).toBe(6);
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
  });

  it("clears pending uploads when a rewrite leaves nothing to draw", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)]);
    const group = getBatch(shredsMeshes, 1000);
    expect(rectAttr(group).updateRanges).not.toEqual([]);

    const emptySlot = drawableSlot(1000);
    emptySlot.slot.shreds = [];
    draw(resources, [emptySlot], { isSlotDirty: () => true });
    expect(group.mesh.geometry.instanceCount).toBe(0);
    expect(rectAttr(group).updateRanges).toEqual([]);
  });

  it("rewrites only meshes with a dirty or changed slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1004].map((slot) => drawableSlot(slot));
    draw(resources, slots);
    const versions = () =>
      [1000, 1004].map((key) => rectAttr(getBatch(shredsMeshes, key)).version);
    const [first, second] = versions();

    draw(resources, slots, { isSlotDirty: (slot) => slot === 1004 });
    expect(versions()).toEqual([first, second + 1]);

    draw(resources, [slots[0], drawableSlot(1001), slots[1]]);
    expect(versions()).toEqual([first + 1, second + 1]);
  });

  it("keeps each slot above the root in its own mesh, so settled slots aren't rewritten with it", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(resources, slots, { rootSlot: 1000 });
    expect(slotNumbers(getBatch(shredsMeshes, 1000))).toEqual([1000]);
    expect(singleSlots(shredsMeshes)).toEqual([1001, 1002]);

    const settled = rectAttr(getBatch(shredsMeshes, 1000));
    const unsettled = rectAttr(getSingle(shredsMeshes, 1002));
    const versions = () => [settled.version, unsettled.version];
    const [settledVersion, unsettledVersion] = versions();
    draw(resources, slots, {
      rootSlot: 1000,
      isSlotDirty: (slot) => slot === 1002,
    });
    expect(versions()).toEqual([settledVersion, unsettledVersion + 1]);

    draw(resources, slots, { rootSlot: 1002 });
    expect(shredsMeshes.singlesBySlot.size).toBe(0);
    expect(slotNumbers(getBatch(shredsMeshes, 1000))).toHaveLength(3);
  });

  it("treats every slot as unsettled until the root slot is known", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000), drawableSlot(1001)], {
      rootSlot: null,
    });
    expect(shredsMeshes.batchesByKey.size).toBe(0);
    expect(singleSlots(shredsMeshes)).toEqual([1000, 1001]);
  });

  it("draws settled slots after an unsettled one as singles, so they draw on top", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // rooted, but its completion event hasn't arrived
    const incomplete = drawableSlot(1002);
    delete incomplete.slot.completionTsDelta;
    const slots = [drawableSlot(1000), drawableSlot(1001), incomplete];
    draw(resources, [...slots, drawableSlot(1003)]);

    expect(batchStarts(shredsMeshes)).toEqual([1000]);
    expect(singleSlots(shredsMeshes)).toEqual([1002, 1003]);
    expect(order(shredsMeshes, 1001)).toBeLessThan(order(shredsMeshes, 1002));
    expect(order(shredsMeshes, 1002)).toBeLessThan(order(shredsMeshes, 1003));
    expect(getBatch(shredsMeshes, 1000).mesh.renderOrder).toBeLessThan(
      getSingle(shredsMeshes, 1002).mesh.renderOrder,
    );
    expect(getSingle(shredsMeshes, 1002).mesh.renderOrder).toBeLessThan(
      getSingle(shredsMeshes, 1003).mesh.renderOrder,
    );

    // once complete, they rejoin
    draw(resources, [
      ...slots.slice(0, 2),
      drawableSlot(1002),
      drawableSlot(1003),
    ]);
    expect(batchStarts(shredsMeshes)).toEqual([1000]);
    expect(slotNumbers(getBatch(shredsMeshes, 1000))).toHaveLength(4);
  });

  it("doesn't report settled singles behind an unsettled slot as settleable", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const incomplete = drawableSlot(1001);
    delete incomplete.slot.completionTsDelta;
    draw(resources, [drawableSlot(1000), incomplete, drawableSlot(1002)], {
      rootSlot: 1002,
    });
    expect(singleSlots(shredsMeshes)).toEqual([1001, 1002]);
    // the incomplete slot can't settle, and 1002 already counted as settled
    expect(hasSettleableSlot(shredsMeshes, 1003)).toBe(false);
  });

  it("reports drawn slots a newer root would batch", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const incomplete = {
      ...drawableSlot(1002),
      slot: { ...drawableSlot(1002).slot, completionTsDelta: undefined },
    };
    draw(resources, [drawableSlot(1000), drawableSlot(1001), incomplete], {
      rootSlot: 1000,
    });

    expect(hasSettleableSlot(shredsMeshes, 1000)).toBe(false);
    expect(hasSettleableSlot(shredsMeshes, 1001)).toBe(true);
    // incomplete slots stay unsettled past the root
    draw(resources, [drawableSlot(1000), drawableSlot(1001), incomplete], {
      rootSlot: 1001,
    });
    expect(hasSettleableSlot(shredsMeshes, 1005)).toBe(false);
  });

  it("appends a slot settling into its mesh, uploading only that slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000), drawableSlot(1001)];
    draw(resources, slots, { rootSlot: 1000 });
    const attr = rectAttr(getBatch(shredsMeshes, 1000));
    // the renderer's first upload, which sends the whole buffer
    attr.onUploadCallback();

    draw(resources, slots, { rootSlot: 1001 });
    expect(getBatch(shredsMeshes, 1000).mesh.geometry.instanceCount).toBe(4);
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 2 * RECT_ITEM_SIZE },
    ]);
  });

  it("appends at the mesh's own reference after the camera reference moves", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000, 100), drawableSlot(1001, 300)];
    draw(resources, slots, { rootSlot: 1000 });

    // pan, then 1001 settles into 1000's group
    const cameraReferenceMs = 250;
    const visibleTsRange: TsRange = [cameraReferenceMs, 1000];
    draw(resources, slots, {
      rootSlot: 1001,
      cameraReferenceMs,
      visibleTsRange,
    });
    const shredsMesh = getBatch(shredsMeshes, 1000);
    expect(slotNumbers(shredsMesh)).toEqual([1000, 1001]);

    // slot rects at instances 0 and 2, each followed by its edge mark
    const toTs = (instanceIdx: number) =>
      shredsMesh.mesh.position.x +
      rectArray(shredsMesh)[instanceIdx * RECT_ITEM_SIZE] +
      cameraReferenceMs;
    expect(toTs(0)).toBe(100);
    expect(toTs(2)).toBe(300);

    // 1001's bar ends at 400
    const isVisibleFrom = (startMs: number) => {
      draw(resources, slots, {
        rootSlot: 1001,
        cameraReferenceMs,
        visibleTsRange: [startMs, 1000],
      });
      return shredsMesh.mesh.visible;
    };
    expect(isVisibleFrom(395)).toBe(true);
    expect(isVisibleFrom(420)).toBe(false);
  });

  it("rewrites a group against the camera reference when an append there would round off at this zoom", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    setCanvasElWidth(shredsMeshes, 1000);
    const slotStartMs = 300.0000123;
    const slots = [drawableSlot(1000, 100), drawableSlot(1001, slotStartMs)];
    draw(resources, slots, { rootSlot: 1000 });

    // zoom to 1µs on 1001, then it settles into 1000's group
    const cameraReferenceMs = 300;
    draw(resources, slots, {
      rootSlot: 1001,
      cameraReferenceMs,
      visibleTsRange: [cameraReferenceMs, cameraReferenceMs + 0.001],
    });
    const shredsMesh = getBatch(shredsMeshes, 1000);
    expect(slotNumbers(shredsMesh)).toEqual([1000, 1001]);
    expect(shredsMesh.referenceX).toBe(cameraReferenceMs);

    // 1001's rect at instance 2, after 1000's rect and edge mark
    const drawnStartMs =
      shredsMesh.mesh.position.x +
      rectArray(shredsMesh)[2 * RECT_ITEM_SIZE] +
      cameraReferenceMs;
    const msPerPx = 0.001 / 1000;
    expect(Math.abs(drawnStartMs - slotStartMs)).toBeLessThan(0.25 * msPerPx);
  });

  it("keeps pending appends when a hidden mesh becomes visible", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(resources, slots, { rootSlot: 1000 });
    const shredsMesh = getBatch(shredsMeshes, 1000);
    expect(shredsMesh.mesh.visible).toBe(true);
    const attrs = [
      rectAttr(shredsMesh),
      shredsMesh.mesh.geometry.getAttribute(
        SHREDS_COLOR_SLOT_ATTRIBUTE.name,
      ) as THREE.InstancedBufferAttribute,
    ];
    // the renderer's first upload, which sends the whole buffer
    for (const attr of attrs) attr.onUploadCallback();
    const visibleTsRange: TsRange = [300, 1000];
    for (const rootSlot of [1000, 1001, 1002]) {
      draw(resources, slots, { rootSlot, visibleTsRange });
      expect(shredsMesh.mesh.visible).toBe(false);
    }
    draw(resources, slots, { rootSlot: 1002 });
    expect(shredsMesh.mesh.visible).toBe(true);
    for (const attr of attrs) {
      for (let i = 2 * attr.itemSize; i < 6 * attr.itemSize; i++) {
        expect(
          attr.updateRanges.some(
            ({ start, count }) => start <= i && i < start + count,
          ),
        ).toBe(true);
      }
    }
  });

  it("sizes an unsettled slot's mesh for one slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(
      resources,
      [1000, 1001].map((slot) => drawableSlot(slot)),
      { rootSlot: 1000 },
    );

    expect(
      rectArray(getSingle(shredsMeshes, 1001)).length * slotsPerLeader,
    ).toBe(rectArray(getBatch(shredsMeshes, 1000)).length);
  });

  it("sizes a settled group for the slots left in its bucket", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(
      resources,
      [1002, 1003, 1004].map((slot) => drawableSlot(slot)),
      { rootSlot: 1003 },
    );
    const singleSlotLength = rectArray(getSingle(shredsMeshes, 1004)).length;

    expect(rectArray(getBatch(shredsMeshes, 1002)).length).toBe(
      2 * singleSlotLength,
    );
  });

  it("doesn't upload when a write adds no instances", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const empty = {
      ...drawableSlot(1001),
      slot: { shreds: [], minEventTsDelta: 1, completionTsDelta: 101 },
    };
    draw(resources, [drawableSlot(1000), empty], { rootSlot: 1000 });
    const version = rectAttr(getBatch(shredsMeshes, 1000)).version;

    // the empty slot settles into the mesh
    draw(resources, [drawableSlot(1000), empty], { rootSlot: 1001 });
    expect(slotNumbers(getBatch(shredsMeshes, 1000))).toHaveLength(2);
    expect(rectAttr(getBatch(shredsMeshes, 1000)).version).toBe(version);
  });

  it("stores each instance's color as normalized bytes", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)]);
    const shredsMesh = getBatch(shredsMeshes, 1000);
    const toBytes = (rgb: readonly number[]) =>
      rgb.map((c) => Math.round(c * 255));

    // the shred's bar, then its white edge mark
    expect(Array.from(colorSlotArray(shredsMesh).subarray(0, 3))).toEqual(
      toBytes(colors.receivedTurbine),
    );
    expect(Array.from(colorSlotArray(shredsMesh).subarray(4, 7))).toEqual([
      255, 255, 255,
    ]);
    expect(
      shredsMesh.mesh.geometry.getAttribute(SHREDS_COLOR_SLOT_ATTRIBUTE.name)
        .normalized,
    ).toBe(true);
  });

  it("blends shreds without writing depth", () => {
    const { material } = setUp().shredsMeshes;
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
  });

  it("keeps the last canvas width while the canvas has none", () => {
    const { shredsMeshes } = setUp();
    setCanvasElWidth(shredsMeshes, 300);
    setCanvasElWidth(shredsMeshes, 0);
    expect(shredsMeshes.material.uniforms.uCanvasElWidthPx.value).toBe(300);
  });

  it("highlights a hovered slot through the shared highlight uniforms", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(
      resources,
      [1000, 1001, 1002].map((slot) => drawableSlot(slot)),
    );
    const { highlight } = resources;
    const shredsMesh = getBatch(shredsMeshes, 1000);
    const { uniforms } = shredsMesh.mesh.material;

    // as the Overview does on hover
    updateSlotHighlightForSlots(highlight, 1002);
    expect(uniforms.uHighlightActive.value).toBe(1);
    expect(uniforms.uFocusSlot.value).toBe(2);

    // the shader's slot: the mesh's first slot plus each instance's index
    shredsMesh.mesh.onBeforeRender(
      ...([] as unknown as Parameters<THREE.Mesh["onBeforeRender"]>),
    );
    const slotIdx = colorSlotArray(shredsMesh)[2 * 2 * 4 + 3];
    expect(uniforms.uMeshFirstSlot.value + slotIdx).toBe(
      uniforms.uFocusSlot.value,
    );
  });

  it("tints the hovered shred's row in its own slot, only at the drawn granularity", () => {
    const resources = setUp();
    const { shredsMeshes, highlight } = resources;
    draw(resources, [drawableSlot(1004), drawableSlot(1040, 40, true)]);
    const { uniforms } = shredsMeshes.material;
    const hover = (slot: number, isFec: boolean, idx: number) =>
      setHoveredShred(shredsMeshes, highlight, {
        slot,
        isFec,
        idx,
        maxIdx: idx,
        shred: [],
        completeTs: undefined,
        skipped: false,
      });

    hover(1004, false, 2);
    expect(uniforms.uHoveredShredSlot.value).toBe(4);
    expect(uniforms.uHoveredShredY.value).toBe(-3);

    // a fec row spans its shreds' rows
    hover(1040, true, 2);
    expect(uniforms.uHoveredShredSlot.value).toBe(40);
    expect(uniforms.uHoveredShredY.value).toBe(-3 * SHREDS_PER_FEC_SET);

    // rows from another granularity would tint the wrong shred
    hover(1004, true, 0);
    expect(uniforms.uHoveredShredSlot.value).toBe(NO_SLOT);

    hover(1004, false, 0);
    setHoveredShred(shredsMeshes, highlight, undefined);
    expect(uniforms.uHoveredShredSlot.value).toBe(NO_SLOT);
  });

  it("draws a skipped slot's dots past the incomplete right edge", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const skippedSlot = drawableSlot(1000, 0);
    skippedSlot.skipped = true;
    skippedSlot.slot.completionTsDelta = undefined;
    const lateShred = [];
    lateShred[ShredEvent.shred_received_turbine] = 3000;
    skippedSlot.slot.shreds.push(lateShred);

    draw(resources, [skippedSlot], { incompleteRightEdge: 2050 });
    // one dot per row, no edge marks for skipped slots
    expect(getBatch(shredsMeshes, 1000).mesh.geometry.instanceCount).toBe(2);
  });

  it("ends an incomplete slot's bars at its given right edge", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const incomplete = drawableSlot(1000, 0);
    delete incomplete.slot.completionTsDelta;
    draw(resources, [incomplete], { incompleteRightEdge: 700 });

    const rects = rectArray(getSingle(shredsMeshes, 1000));
    // the bar: x + w, relative to the mesh's reference (0 here)
    expect(rects[0] + rects[2]).toBe(700);
  });

  it("needs a render when a pan moves the range and camera reference together", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [drawableSlot(1000)];
    draw(resources, slots);
    expect(draw(resources, slots)).toBe(false);

    // same relative camera bounds
    expect(
      draw(resources, slots, {
        visibleTsRange: [100, 1100],
        cameraReferenceMs: 100,
      }),
    ).toBe(true);
    // the kept mesh shifts with the camera reference
    expect(getBatch(shredsMeshes, 1000).mesh.position.x).toBe(-100);
    const { camera } = resources;
    expect([camera.left, camera.right]).toEqual([0, 1000]);
    expect(
      draw(resources, slots, {
        visibleTsRange: [100, 1100],
        cameraReferenceMs: 100,
      }),
    ).toBe(false);
  });

  it("hides meshes outside the visible range", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000, 0), drawableSlot(1004, 500)], {
      visibleTsRange: [300, 1000],
    });

    expect(getBatch(shredsMeshes, 1000).mesh.visible).toBe(false);
    expect(getBatch(shredsMeshes, 1004).mesh.visible).toBe(true);
  });

  it("culls by the mesh's own reference, with a margin of 1% of the visible range", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // drawn from 10_000 to 10_100, packed against reference 10_000
    const slots = [drawableSlot(1000, 10_000)];
    const cameraReferenceMs = 10_000;
    draw(resources, slots, {
      cameraReferenceMs,
      visibleTsRange: [9000, 9980],
    });
    const shredsMesh = getBatch(shredsMeshes, 1000);
    expect(shredsMesh.referenceX).toBe(10_000);
    expect(shredsMesh.mesh.visible).toBe(false);

    draw(resources, slots, {
      cameraReferenceMs,
      visibleTsRange: [9000, 9995],
    });
    expect(shredsMesh.mesh.visible).toBe(true);
  });

  it("grows a mesh at most once per slot, reserving its bars and edge marks together", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)], { rootSlot: null });
    const shredsMesh = getSingle(shredsMeshes, 1000);
    let growCount = 0;
    shredsMesh.mesh.geometry.addEventListener("dispose", () => growCount++);

    // one bar and one edge mark per shred: the bars alone overflow the mesh,
    // and the edge marks would overflow it again once doubled
    const capacity = rectArray(shredsMesh).length / RECT_ITEM_SIZE;
    const bigSlot = drawableSlot(1000);
    bigSlot.slot.shreds = Array.from({ length: capacity + 1 }, () => {
      const shred = [];
      shred[ShredEvent.shred_received_turbine] = 0;
      return shred;
    });
    draw(resources, [bigSlot], { rootSlot: null, isSlotDirty: () => true });
    expect(shredsMesh.mesh.geometry.instanceCount).toBe(2 * (capacity + 1));
    expect(growCount).toBe(1);
    const rects = rectArray(shredsMesh);
    const firstBarY = rects[1];
    expect(rects[capacity * RECT_ITEM_SIZE + 1]).toBe(
      firstBarY * (capacity + 1),
    );
  });

  it("keeps earlier slots' instances when an append grows the mesh", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000), drawableSlot(1001)], {
      rootSlot: 1000,
    });
    const group = getBatch(shredsMeshes, 1000);
    const capacity = rectArray(group).length / RECT_ITEM_SIZE;
    const firstSlotRects = Array.from(
      rectArray(group).subarray(0, 2 * RECT_ITEM_SIZE),
    );
    const firstSlotColors = Array.from(
      colorSlotArray(group).subarray(0, 2 * 4),
    );

    // 1001 settles into the group with more bars and edge marks than fit
    const bigSlot = drawableSlot(1001);
    bigSlot.slot.shreds = Array.from({ length: capacity }, () => {
      const shred = [];
      shred[ShredEvent.shred_received_turbine] = 1;
      return shred;
    });
    draw(resources, [drawableSlot(1000), bigSlot], {
      rootSlot: 1001,
      isSlotDirty: (slot) => slot === 1001,
    });

    expect(getBatch(shredsMeshes, 1000)).toBe(group);
    expect(rectArray(group).length / RECT_ITEM_SIZE).toBeGreaterThan(capacity);
    expect(group.mesh.geometry.instanceCount).toBe(2 + 2 * capacity);
    expect(
      Array.from(rectArray(group).subarray(0, 2 * RECT_ITEM_SIZE)),
    ).toEqual(firstSlotRects);
    expect(Array.from(colorSlotArray(group).subarray(0, 2 * 4))).toEqual(
      firstSlotColors,
    );
    // the appended slot's first bar, after the kept slot
    expect(colorSlotArray(group)[2 * 4 + 3]).toBe(1);
  });

  it("only reuses a pooled mesh that already fits, so reuse never grows it", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)], { rootSlot: 999 });
    const singleSlotMesh = getSingle(shredsMeshes, 1000).mesh;

    // a 4-slot group doesn't fit in the pooled single-slot mesh
    draw(
      resources,
      [1000, 1001].map((slot) => drawableSlot(slot)),
    );
    const groupMesh = getBatch(shredsMeshes, 1000).mesh;
    expect(groupMesh).not.toBe(singleSlotMesh);

    // both are pooled: a single slot takes the smallest that fits
    draw(resources, [drawableSlot(1004)], { rootSlot: 1003 });
    expect(getSingle(shredsMeshes, 1004).mesh).toBe(singleSlotMesh);
  });

  it("reuses the smallest pooled mesh that fits, wherever it sits in the pool", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // sized for the slots left in each group's bucket: 4, 2 and 3 slots
    draw(
      resources,
      [1000, 1006, 1009].map((slot) => drawableSlot(slot)),
    );
    const twoSlotMesh = getBatch(shredsMeshes, 1006).mesh;
    draw(resources, []);
    expect(shredsMeshes.availableMeshes.map(({ mesh }) => mesh)[1]).toBe(
      twoSlotMesh,
    );

    // no pooled mesh fits a single slot exactly
    draw(resources, [drawableSlot(2000)], { rootSlot: 1999 });
    expect(getSingle(shredsMeshes, 2000).mesh).toBe(twoSlotMesh);
    expect(shredsMeshes.availableMeshesBytes).toBe(
      getPooledBytes(shredsMeshes),
    );
  });

  it("reuses a bigger pooled mesh for a single slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(
      resources,
      [1000, 1001].map((slot) => drawableSlot(slot)),
    );
    const groupMesh = getBatch(shredsMeshes, 1000).mesh;

    draw(resources, [drawableSlot(1004)], { rootSlot: 1003 });
    expect(getSingle(shredsMeshes, 1004).mesh).toBe(groupMesh);
  });

  it("disposes released meshes past the pool's byte cap", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = Array.from({ length: 100 }, (_, i) => drawableSlot(1000 + i));
    // one mesh per slot until the root is known
    draw(resources, slots, { rootSlot: null });
    let disposedCount = 0;
    for (const { mesh } of shredsMeshes.singlesBySlot.values()) {
      mesh.geometry.addEventListener("dispose", () => disposedCount++);
    }

    draw(resources, slots);

    const pooledBytes = getPooledBytes(shredsMeshes);
    expect(shredsMeshes.availableMeshesBytes).toBe(pooledBytes);
    expect(pooledBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(disposedCount).toBe(100 - shredsMeshes.availableMeshes.length);
    expect(disposedCount).toBeGreaterThan(0);
  });

  it("evicts the oldest pooled meshes first, keeping recent releases for panning back", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const singleSlots = Array.from({ length: 100 }, (_, i) =>
      drawableSlot(1000 + i),
    );
    draw(resources, singleSlots, { rootSlot: null });
    // the group needs a new mesh, and the single-slot meshes fill the pool
    draw(
      resources,
      [2000, 2001, 2002, 2003].map((s) => drawableSlot(s)),
    );
    const groupMesh = getBatch(shredsMeshes, 2000);
    let isGroupDisposed = false;
    groupMesh.mesh.geometry.addEventListener(
      "dispose",
      () => (isGroupDisposed = true),
    );

    draw(resources, []);
    expect(shredsMeshes.availableMeshes.at(-1)).toBe(groupMesh);
    expect(isGroupDisposed).toBe(false);
  });

  it("reuses every released mesh when the view jumps, past the pool's byte cap", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // 25 full shred groups, over the cap
    const slotsAt = (firstSlot: number) =>
      Array.from({ length: 100 }, (_, i) => drawableSlot(firstSlot + i));
    draw(resources, slotsAt(1000));
    const meshes = new Set(
      [...shredsMeshes.batchesByKey.values()].map(({ mesh }) => mesh),
    );

    draw(resources, slotsAt(2000));

    for (const { mesh } of shredsMeshes.batchesByKey.values()) {
      expect(meshes.has(mesh)).toBe(true);
    }
  });

  it("keeps a slot that settles behind an unsettled one in its own mesh, unwritten", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const incomplete = {
      ...drawableSlot(1002),
      slot: { ...drawableSlot(1002).slot, completionTsDelta: undefined },
    };
    const slots = [drawableSlot(1000), drawableSlot(1001), incomplete];
    slots.push(drawableSlot(1003));
    draw(resources, slots, { rootSlot: 1002 });
    const single = getSingle(shredsMeshes, 1003);
    const version = rectAttr(single).version;

    // 1003 settles after the still-incomplete 1002, which still breaks the batch
    draw(resources, slots, { rootSlot: 1003 });
    expect(getSingle(shredsMeshes, 1003)).toBe(single);
    expect(rectAttr(single).version).toBe(version);
  });

  it("keeps a group's mesh as its leading slots scroll out of the draw window", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002, 1003].map((slot) => drawableSlot(slot));
    draw(resources, slots);
    const shredsMesh = getBatch(shredsMeshes, 1000);
    const version = rectAttr(shredsMesh).version;

    draw(resources, slots.slice(1));
    expect(getBatch(shredsMeshes, 1001)).toBe(shredsMesh);
    expect(batchStarts(shredsMeshes)).toEqual([1001]);
    // nothing rewritten or uploaded
    expect(rectAttr(shredsMesh).version).toBe(version);
    expect(hasShredsMesh(shredsMeshes, 1000, false)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 1001, false)).toBe(true);

    draw(resources, slots.slice(3));
    expect(getBatch(shredsMeshes, 1003)).toBe(shredsMesh);

    // released once every slot is out, then reused by the next group
    draw(resources, [drawableSlot(1004)]);
    expect(batchStarts(shredsMeshes)).toEqual([1004]);
    expect(getBatch(shredsMeshes, 1004)).toBe(shredsMesh);
    expect(slotNumbers(shredsMesh)).toEqual([1004]);
  });

  it("stops drawing a slot dropped from the middle of a batch, without a rewrite", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // e.g. Replay drops an incomplete slot once it's stale, while it's still on screen
    const slots = [1000, 1001, 1002, 1003].map((slot) => drawableSlot(slot));
    draw(resources, slots);
    const batch = getBatch(shredsMeshes, 1000);
    const attr = rectAttr(batch);
    attr.onUploadCallback();
    const version = attr.version;

    const withoutDropped = [slots[0], ...slots.slice(2)];
    expect(draw(resources, withoutDropped)).toBe(true);
    expect(draw(resources, withoutDropped)).toBe(false);
    expect(attr.version).toBe(version);
    expect(getMaskedSlotIdxs(shredsMeshes, batch)).toEqual([1]);
    expect(hasShredsMesh(shredsMeshes, 1001, false)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 1002, false)).toBe(true);

    // its data may have changed while undrawn, so it's rewritten with the slots after it
    draw(resources, slots);
    expect(getBatch(shredsMeshes, 1001)).toBe(batch);
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 6 * RECT_ITEM_SIZE },
    ]);
    expect(getMaskedSlotIdxs(shredsMeshes, batch)).toEqual([]);
  });

  it("rewrites from a slot that arrives before a kept one, so instances stay in slot order", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(resources, [slots[0], slots[2]]);
    const batch = getBatch(shredsMeshes, 1000);
    const attr = rectAttr(batch);
    attr.onUploadCallback();

    draw(resources, slots);
    expect(slotNumbers(batch)).toEqual([1000, 1001, 1002]);
    expect(batch.mesh.geometry.instanceCount).toBe(6);
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
    expect(getMaskedSlotIdxs(shredsMeshes, batch)).toEqual([]);
  });

  it("keeps shred and fec batches that start at the same slot apart", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    const fecSlots = [992, 993].map((slot) => drawableSlot(slot, -8, true));
    draw(resources, fecSlots);

    draw(
      resources,
      [992, 993].map((slot) => drawableSlot(slot, -8)),
    );
    expect(hasShredsMesh(shredsMeshes, 992, true)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 992, false)).toBe(true);
    expect(shredsMeshes.batchesByKey.size).toBe(1);
  });

  it("masks scrolled-out slots in the shader by slot index, across gaps", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // 1001 and 1002 have no data, so 1003 is the group's second slot but 3 slots in
    const slots = [drawableSlot(1000), drawableSlot(1003)];
    draw(resources, slots);
    const shredsMesh = getBatch(shredsMeshes, 1000);
    expect(getMaskedSlotIdxs(shredsMeshes, shredsMesh)).toEqual([]);

    draw(resources, slots.slice(1));
    expect(getBatch(shredsMeshes, 1003)).toBe(shredsMesh);
    expect(getMaskedSlotIdxs(shredsMeshes, shredsMesh)).toEqual([0]);
    const mask = shredsMeshes.material.uniforms.uDrawnSlotMask
      .value as Float32Array;
    expect(mask[3]).toBe(1);
  });

  it("appends after a scroll with slot indices from the geometry's first slot", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // 1002 has no data, so 1003's index (3) differs from its position (2)
    const slots = [1000, 1001, 1003].map((slot) => drawableSlot(slot));
    draw(resources, slots, { rootSlot: 1001 });
    const shredsMesh = getBatch(shredsMeshes, 1000);
    const attr = rectAttr(shredsMesh);
    attr.onUploadCallback();

    // 1000 scrolls out as 1003 settles
    draw(resources, slots.slice(1), { rootSlot: 1003 });
    expect(getBatch(shredsMeshes, 1001)).toBe(shredsMesh);
    expect(slotNumbers(shredsMesh)).toEqual([1000, 1001, 1003]);
    expect(attr.updateRanges).toEqual([
      { start: 4 * RECT_ITEM_SIZE, count: 2 * RECT_ITEM_SIZE },
    ]);
    const slotIdxByte = (instanceIdx: number) =>
      colorSlotArray(shredsMesh)[instanceIdx * 4 + 3];
    expect(slotIdxByte(4)).toBe(3);
    expect(slotIdxByte(5)).toBe(3);
  });

  it("keeps only slot metadata, so evicted shred data can be freed", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)]);
    expect(getBatch(shredsMeshes, 1000).orderedSlots).toEqual([
      {
        slotNumber: 1000,
        slotIdx: 0,
        isFec: false,
        isSkipped: false,
        isComplete: true,
        isDrawn: true,
        minX: 0,
        maxX: 100,
        endInstanceIdx: 2,
      },
    ]);
  });

  it("clears every mesh from the scene, so the next draw starts over", () => {
    const resources = setUp();
    const { scene, shredsMeshes } = resources;
    const singleSlots = Array.from({ length: 100 }, (_, i) =>
      drawableSlot(1000 + i),
    );
    // enough single-slot meshes to fill the pool past its cap
    draw(resources, singleSlots, { rootSlot: null, selectedSlot: 1000 });
    // a settled group with a selected copy, and an unsettled slot
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(resources, slots, { rootSlot: 1001, selectedSlot: 1001 });

    clearShredsMeshes(resources);
    expect(scene.children).toEqual([]);
    expect(hasShredsMesh(shredsMeshes, 1000, false)).toBe(false);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(false);
    expect(shredsMeshes.availableMeshesBytes).toBeLessThanOrEqual(
      4 * 1024 * 1024,
    );

    expect(draw(resources, slots, { rootSlot: 1001 })).toBe(true);
    expect(scene.children).toEqual([
      getBatch(shredsMeshes, 1000).mesh,
      getSingle(shredsMeshes, 1002).mesh,
    ]);
    expect(shredsMeshes.selectedMesh).toBeUndefined();
  });

  it("disposes every mesh, pooled or drawn, and the shared resources", () => {
    const resources = setUp();
    const { shredsMeshes } = resources;
    // a settled group with a selected copy, and unsettled slots
    const slots = [1004, 1005, 1006, 1007].map((slot) => drawableSlot(slot));
    const drawArgs = { rootSlot: 1005, selectedSlot: 1004 };
    draw(resources, slots, drawArgs);
    const pooledMesh = getSingle(shredsMeshes, 1007);
    draw(resources, slots.slice(0, 3), drawArgs);
    expect(shredsMeshes.availableMeshes).toContain(pooledMesh);
    const disposables = [
      pooledMesh.mesh.geometry,
      getBatch(shredsMeshes, 1004).mesh.geometry,
      getSingle(shredsMeshes, 1006).mesh.geometry,
      shredsMeshes.selectedMesh!.mesh.geometry,
      shredsMeshes.tempSlotRectMesh.mesh.geometry,
      shredsMeshes.tempEdgeRectMesh.mesh.geometry,
      shredsMeshes.unitQuad,
      shredsMeshes.material,
    ];
    const disposed = new Set<unknown>();
    for (const disposable of disposables) {
      disposable.addEventListener("dispose", () => disposed.add(disposable));
    }

    disposeShredsMeshes(shredsMeshes);
    expect(disposables.filter((d) => !disposed.has(d))).toEqual([]);
  });

  it("returns undrawn meshes to the pool for reuse", () => {
    const resources = setUp();
    const { scene, shredsMeshes } = resources;
    draw(resources, [drawableSlot(1000)]);
    const mesh = getBatch(shredsMeshes, 1000).mesh;

    draw(resources, [drawableSlot(1004)]);
    expect(batchStarts(shredsMeshes)).not.toContain(1000);
    expect(hasShredsMesh(shredsMeshes, 1000, false)).toBe(false);
    expect(getBatch(shredsMeshes, 1004).mesh).toBe(mesh);
    expect(scene.children).toEqual([mesh]);
  });
});
