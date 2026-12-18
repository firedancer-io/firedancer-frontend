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
  type SlotHighlight,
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

const renderResourcesByMeshes = new WeakMap<
  ShredsMeshes,
  {
    scene: THREE.Scene;
    highlight: SlotHighlight;
    camera: THREE.OrthographicCamera;
  }
>();

function setUp() {
  const scene = new THREE.Scene();
  const highlight = createSlotHighlight();
  getRelativeHighlightSlot(highlight, 1000);
  const shredsMeshes = createShredsMeshes(highlight);
  renderResourcesByMeshes.set(shredsMeshes, {
    scene,
    highlight,
    camera: new THREE.OrthographicCamera(),
  });
  return { scene, shredsMeshes };
}

function draw(
  shredsMeshes: ShredsMeshes,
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
  return drawShredsMeshes(shredsMeshes, {
    visibleTsRange,
    maxShreds: 1,
    slots,
    // shared, so a draw that changes nothing returns false
    ...renderResourcesByMeshes.get(shredsMeshes)!,
    cameraReferenceMs,
    isSlotDirty,
    getIncompleteRightEdge: () => incompleteRightEdge,
    selectedSlot,
    rootSlot: rootSlot ?? undefined,
  });
}

function getSettled(shredsMeshes: ShredsMeshes, minSlot: number) {
  const shredsMesh = shredsMeshes.settledMeshesByMinSlot.get(minSlot);
  if (!shredsMesh) throw new Error(`no settled mesh from slot ${minSlot}`);
  return shredsMesh;
}

function getUnsettled(shredsMeshes: ShredsMeshes, slotNumber: number) {
  const shredsMesh = shredsMeshes.unsettledMeshesBySlot.get(slotNumber);
  if (!shredsMesh) throw new Error(`no unsettled mesh for ${slotNumber}`);
  return shredsMesh;
}

const slotNumbers = (shredsMesh: { orderedSlots: { slotNumber: number }[] }) =>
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
    const { scene, shredsMeshes } = setUp();
    draw(
      shredsMeshes,
      [1000, 1001, 1002, 1003, 1004].map((slot) => drawableSlot(slot)),
    );

    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([
      1000, 1004,
    ]);
    expect(getSettled(shredsMeshes, 1000).mesh.geometry.instanceCount).toBe(8);
    // one draw call per mesh
    expect(scene.children).toHaveLength(2);
  });

  it("draws 32 slots per mesh at fec granularity", () => {
    const { shredsMeshes } = setUp();
    draw(
      shredsMeshes,
      [1023, 1024, 1055].map((slot) => drawableSlot(slot, slot - 1000, true)),
    );

    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([
      1023, 1024,
    ]);
    expect(slotNumbers(getSettled(shredsMeshes, 1024))).toEqual([1024, 1055]);
  });

  it("splits groups where granularity changes, keeping slot order", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [
      drawableSlot(1000),
      drawableSlot(1001, 1, true),
      drawableSlot(1002),
    ]);

    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([
      1000, 1001, 1002,
    ]);
    expect(order(shredsMeshes, 1000)).toBeLessThan(order(shredsMeshes, 1001));
    expect(order(shredsMeshes, 1001)).toBeLessThan(order(shredsMeshes, 1002));
    const renderOrders = [1000, 1001, 1002].map(
      (key) => getSettled(shredsMeshes, key).mesh.renderOrder,
    );
    expect(renderOrders).toEqual([...renderOrders].sort((a, b) => a - b));
    expect(new Set(renderOrders).size).toBe(3);
    expect(hasShredsMesh(shredsMeshes, 1001, true)).toBe(true);
    expect(hasShredsMesh(shredsMeshes, 1001, false)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 1002, false)).toBe(true);
  });

  it("groups shred fallback slots by 4 among fec slots", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [
      drawableSlot(992, -8, true),
      ...[1000, 1001, 1002, 1003, 1004].map((slot) => drawableSlot(slot)),
      drawableSlot(1010, 10, true),
    ]);
    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([
      992, 1000, 1004, 1010,
    ]);
    expect(slotNumbers(getSettled(shredsMeshes, 1000))).toHaveLength(4);
  });

  it("draws bigger slots on top, each slot's edge marks right after its shreds", () => {
    const { shredsMeshes } = setUp();
    // 1001 has no data, so slot indices count slot numbers, not positions
    draw(shredsMeshes, [drawableSlot(1000), drawableSlot(1002)]);

    const shredsMesh = getSettled(shredsMeshes, 1000);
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
    const { shredsMeshes } = setUp();
    const slots = [1000, 1004, 1008].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots, { selectedSlot: 1004 });

    expect(order(shredsMeshes, 1008)).toBeGreaterThan(
      order(shredsMeshes, 1000),
    );
    expect(order(shredsMeshes, 1004)).toBeGreaterThan(
      order(shredsMeshes, 1008),
    );
    // what three.js draws by, matching hit-testing
    const first = getSettled(shredsMeshes, 1000).mesh;
    const last = getSettled(shredsMeshes, 1008).mesh;
    expect(last.renderOrder).toBeGreaterThan(first.renderOrder);
    // 1004 is alone in its group, so its own mesh draws on top
    expect(getSettled(shredsMeshes, 1004).mesh.renderOrder).toBeGreaterThan(
      last.renderOrder,
    );
    expect(hasShredsMesh(shredsMeshes, 1004, false)).toBe(true);
    expect(hasShredsMesh(shredsMeshes, 1004, true)).toBe(false);
  });

  it("raises a selected slot's own mesh instead of copying it, when it's alone there", () => {
    const { shredsMeshes } = setUp();
    // 1001 is above the root, e.g. the live slot, so its bars extend every draw
    const slots = [drawableSlot(1000), drawableSlot(1001)];
    const isSlotDirty = (slot: number) => slot === 1001;
    draw(shredsMeshes, slots, { rootSlot: 1000 });
    const liveMesh = getUnsettled(shredsMeshes, 1001);
    const version = rectAttr(liveMesh).version;

    expect(
      draw(shredsMeshes, slots, { rootSlot: 1000, selectedSlot: 1001 }),
    ).toBe(true);
    expect(shredsMeshes.selectedMesh).toBeUndefined();
    expect(rectAttr(liveMesh).version).toBe(version);
    expect(liveMesh.mesh.renderOrder).toBe(order(shredsMeshes, 1001));
    expect(liveMesh.mesh.renderOrder).toBeGreaterThan(
      getSettled(shredsMeshes, 1000).mesh.renderOrder + 1,
    );

    // one write per update, not two
    draw(shredsMeshes, slots, {
      rootSlot: 1000,
      selectedSlot: 1001,
      isSlotDirty,
    });
    expect(rectAttr(liveMesh).version).toBe(version + 1);
    expect(shredsMeshes.selectedMesh).toBeUndefined();

    expect(draw(shredsMeshes, slots, { rootSlot: 1000 })).toBe(true);
    expect(liveMesh.mesh.renderOrder).toBe(1001);
    expect(rectAttr(liveMesh).version).toBe(version + 1);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(false);
  });

  it("packs a selected copy against its group's reference, so its edges match the original", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000, 100), drawableSlot(1001, 300)];
    draw(shredsMeshes, slots);
    const group = getSettled(shredsMeshes, 1000);

    // zoomed in and panned: a new camera reference, but the group keeps its own
    const zoomed = {
      visibleTsRange: [250, 500] as TsRange,
      cameraReferenceMs: 250,
    };
    draw(shredsMeshes, slots, { ...zoomed, selectedSlot: 1001 });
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
    expect(draw(shredsMeshes, slots, { ...zoomed, selectedSlot: 1001 })).toBe(
      false,
    );
    expect(rectAttr(copy).version).toBe(copyVersion);

    // a group rewrite moves its reference, and the copy follows
    draw(shredsMeshes, slots, {
      ...zoomed,
      selectedSlot: 1001,
      isSlotDirty: (slot) => slot === 1000,
    });
    expect(group.referenceX).toBe(250);
    expect(copy.referenceX).toBe(250);
  });

  it("copies a selected slot once its group gains another slot", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1004)], { selectedSlot: 1004 });
    expect(shredsMeshes.selectedMesh).toBeUndefined();

    const slots = [drawableSlot(1004), drawableSlot(1005)];
    draw(shredsMeshes, slots, { selectedSlot: 1004 });
    const group = getSettled(shredsMeshes, 1004);
    expect(slotNumbers(shredsMeshes.selectedMesh!)).toEqual([1004]);
    expect(group.mesh.renderOrder).toBe(1004);
    (group.mesh.onBeforeRender as () => void)();
    expect(shredsMeshes.material.uniforms.uHiddenSlotIdx.value).toBe(0);
  });

  it("needs a selection redraw only to restore or move a drawn slot", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)]);
    expect(isSelectionRedrawNeeded(shredsMeshes, 1004)).toBe(false);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(false);
    expect(isSelectionRedrawNeeded(shredsMeshes, 1000)).toBe(true);

    draw(shredsMeshes, [drawableSlot(1000)], { selectedSlot: 1000 });
    // releases the selected mesh
    expect(isSelectionRedrawNeeded(shredsMeshes, 1004)).toBe(true);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(true);
  });

  it("hides a selected slot in its group, which stays unchanged as the selection moves", () => {
    const { scene, shredsMeshes } = setUp();
    // 1002 has no data, so 1003's index (3) differs from its position (2)
    const slots = [1000, 1001, 1003, 1004].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots);
    const group = getSettled(shredsMeshes, 1000);
    const laterGroup = getSettled(shredsMeshes, 1004);
    const version = rectAttr(group).version;
    const { material } = shredsMeshes;
    const getHiddenSlotIdx = (shredsMesh: { mesh: THREE.Mesh }) => {
      // meshes share the material, so each must flag its uniforms for upload
      material.uniformsNeedUpdate = false;
      (shredsMesh.mesh.onBeforeRender as () => void)();
      expect(material.uniformsNeedUpdate).toBe(true);
      return material.uniforms.uHiddenSlotIdx.value as number;
    };

    // first, middle and last slot of the group
    for (const selectedSlot of [1000, 1001, 1003]) {
      expect(draw(shredsMeshes, slots, { selectedSlot })).toBe(true);
      expect(draw(shredsMeshes, slots, { selectedSlot })).toBe(false);
      expect(getSettled(shredsMeshes, 1000)).toBe(group);
      expect(slotNumbers(shredsMeshes.selectedMesh!)).toEqual([selectedSlot]);
      expect(getHiddenSlotIdx(group)).toBe(selectedSlot - 1000);
      expect(getHiddenSlotIdx(shredsMeshes.selectedMesh!)).toBe(-1);
      expect(hasShredsMesh(shredsMeshes, selectedSlot, false)).toBe(true);
      expect(shredsMeshes.selectedMesh!.mesh.renderOrder).toBeGreaterThan(
        laterGroup.mesh.renderOrder,
      );
    }
    const copyMesh = shredsMeshes.selectedMesh!.mesh;

    expect(draw(shredsMeshes, slots)).toBe(true);
    expect(scene.children).not.toContain(copyMesh);
    expect(draw(shredsMeshes, slots)).toBe(false);
    expect(shredsMeshes.selectedMesh).toBeUndefined();
    expect(getHiddenSlotIdx(group)).toBe(-1);
    expect(group.mesh.geometry.instanceCount).toBe(6);
    expect(rectAttr(group).version).toBe(version);
  });

  it("hides a group whose only visible slot is selected", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    const visibleTsRange: TsRange = [0, 200];
    draw(shredsMeshes, slots, { visibleTsRange });
    const group = getSettled(shredsMeshes, 1000);
    expect(group.mesh.visible).toBe(true);

    draw(shredsMeshes, slots, { visibleTsRange, selectedSlot: 1000 });
    expect(group.mesh.visible).toBe(false);
    expect(shredsMeshes.selectedMesh!.mesh.visible).toBe(true);

    draw(shredsMeshes, slots, { visibleTsRange, selectedSlot: 1001 });
    expect(group.mesh.visible).toBe(true);
  });

  it("culls a group by the slots it still draws once its leading slots scroll out", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    draw(shredsMeshes, slots);
    const group = getSettled(shredsMeshes, 1000);

    draw(shredsMeshes, slots.slice(1), { visibleTsRange: [0, 200] });
    expect(getSettled(shredsMeshes, 1001)).toBe(group);
    expect(group.mesh.visible).toBe(false);
    // the fast bounds check skips it without testing each slot
    expect([group.drawnMinX, group.drawnMaxX]).toEqual([500, 600]);
  });

  it("drops trailing slots without uploading", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots);
    const group = getSettled(shredsMeshes, 1000);
    const attr = rectAttr(group);
    attr.onUploadCallback();
    const version = attr.version;

    expect(draw(shredsMeshes, slots.slice(0, 2))).toBe(true);
    expect(draw(shredsMeshes, slots.slice(0, 2))).toBe(false);
    expect(group.mesh.geometry.instanceCount).toBe(4);
    expect(attr.version).toBe(version);
    expect(hasShredsMesh(shredsMeshes, 1002, false)).toBe(false);

    draw(shredsMeshes, slots);
    expect(attr.updateRanges).toEqual([
      { start: 4 * RECT_ITEM_SIZE, count: 2 * RECT_ITEM_SIZE },
    ]);
  });

  it("culls a group by the slots left after its trailing slots drop", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    draw(shredsMeshes, slots, { visibleTsRange: [0, 200] });
    const group = getSettled(shredsMeshes, 1000);

    draw(shredsMeshes, slots.slice(0, 1), { visibleTsRange: [0, 200] });
    expect(group.mesh.visible).toBe(true);
    expect([group.drawnMinX, group.drawnMaxX]).toEqual([0, 100]);
  });

  it("merges a hidden mesh's pending writes into one range", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    const visibleTsRange: TsRange = [5000, 6000];
    draw(shredsMeshes, slots, { visibleTsRange });
    const group = getSettled(shredsMeshes, 1000);
    expect(group.mesh.visible).toBe(false);
    const attr = rectAttr(group);
    attr.onUploadCallback();

    for (let i = 0; i < 3; i++) {
      draw(shredsMeshes, slots, {
        visibleTsRange,
        isSlotDirty: (slot) => slot === 1001,
      });
    }
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
  });

  it("keeps a hidden mesh's pending writes when its trailing slots drop", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    const visibleTsRange: TsRange = [5000, 6000];
    draw(shredsMeshes, slots.slice(0, 1), { visibleTsRange });
    const group = getSettled(shredsMeshes, 1000);
    const attr = rectAttr(group);
    attr.onUploadCallback();
    draw(shredsMeshes, slots, { visibleTsRange });

    draw(shredsMeshes, slots.slice(0, 2), { visibleTsRange });
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
  });

  it("culls a group when the visible range falls between its slots", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000, 0), drawableSlot(1001, 500)];
    draw(shredsMeshes, slots, { visibleTsRange: [200, 400] });
    expect(getSettled(shredsMeshes, 1000).mesh.visible).toBe(false);
  });

  it("rewrites a group from its first changed slot", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots);
    const group = getSettled(shredsMeshes, 1000);
    const attr = rectAttr(group);
    attr.onUploadCallback();

    draw(shredsMeshes, slots, { isSlotDirty: (slot) => slot === 1001 });
    expect(slotNumbers(group)).toEqual([1000, 1001, 1002]);
    expect(group.mesh.geometry.instanceCount).toBe(6);
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 4 * RECT_ITEM_SIZE },
    ]);
  });

  it("clears pending uploads when a rewrite leaves nothing to draw", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)]);
    const group = getSettled(shredsMeshes, 1000);
    expect(rectAttr(group).updateRanges).not.toEqual([]);

    const emptySlot = drawableSlot(1000);
    emptySlot.slot.shreds = [];
    draw(shredsMeshes, [emptySlot], { isSlotDirty: () => true });
    expect(group.mesh.geometry.instanceCount).toBe(0);
    expect(rectAttr(group).updateRanges).toEqual([]);
  });

  it("rewrites only meshes with a dirty or changed slot", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1004].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots);
    const versions = () =>
      [1000, 1004].map(
        (key) => rectAttr(getSettled(shredsMeshes, key)).version,
      );
    const [first, second] = versions();

    draw(shredsMeshes, slots, { isSlotDirty: (slot) => slot === 1004 });
    expect(versions()).toEqual([first, second + 1]);

    draw(shredsMeshes, [slots[0], drawableSlot(1001), slots[1]]);
    expect(versions()).toEqual([first + 1, second + 1]);
  });

  it("keeps each slot above the root in its own mesh, so settled slots aren't rewritten with it", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots, { rootSlot: 1000 });
    expect(slotNumbers(getSettled(shredsMeshes, 1000))).toEqual([1000]);
    expect([...shredsMeshes.unsettledMeshesBySlot.keys()]).toEqual([
      1001, 1002,
    ]);

    const settled = rectAttr(getSettled(shredsMeshes, 1000));
    const unsettled = rectAttr(getUnsettled(shredsMeshes, 1002));
    const versions = () => [settled.version, unsettled.version];
    const [settledVersion, unsettledVersion] = versions();
    draw(shredsMeshes, slots, {
      rootSlot: 1000,
      isSlotDirty: (slot) => slot === 1002,
    });
    expect(versions()).toEqual([settledVersion, unsettledVersion + 1]);

    draw(shredsMeshes, slots, { rootSlot: 1002 });
    expect(shredsMeshes.unsettledMeshesBySlot.size).toBe(0);
    expect(slotNumbers(getSettled(shredsMeshes, 1000))).toHaveLength(3);
  });

  it("treats every slot as unsettled until the root slot is known", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000), drawableSlot(1001)], {
      rootSlot: null,
    });
    expect(shredsMeshes.settledMeshesByMinSlot.size).toBe(0);
    expect([...shredsMeshes.unsettledMeshesBySlot.keys()]).toEqual([
      1000, 1001,
    ]);
  });

  it("splits settled slots around an unsettled slot, so the slots after it draw on top", () => {
    const { shredsMeshes } = setUp();
    // rooted, but its completion event hasn't arrived
    const incomplete = drawableSlot(1002);
    delete incomplete.slot.completionTsDelta;
    const slots = [drawableSlot(1000), drawableSlot(1001), incomplete];
    draw(shredsMeshes, [...slots, drawableSlot(1003)]);

    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([
      1000, 1003,
    ]);
    expect(order(shredsMeshes, 1001)).toBeLessThan(order(shredsMeshes, 1002));
    expect(order(shredsMeshes, 1002)).toBeLessThan(order(shredsMeshes, 1003));
    expect(getSettled(shredsMeshes, 1000).mesh.renderOrder).toBeLessThan(
      getUnsettled(shredsMeshes, 1002).mesh.renderOrder,
    );
    expect(getUnsettled(shredsMeshes, 1002).mesh.renderOrder).toBeLessThan(
      getSettled(shredsMeshes, 1003).mesh.renderOrder,
    );

    // once complete, they rejoin
    draw(shredsMeshes, [
      ...slots.slice(0, 2),
      drawableSlot(1002),
      drawableSlot(1003),
    ]);
    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([1000]);
    expect(slotNumbers(getSettled(shredsMeshes, 1000))).toHaveLength(4);
  });

  it("reports drawn slots a newer root would batch", () => {
    const { shredsMeshes } = setUp();
    const incomplete = {
      ...drawableSlot(1002),
      slot: { ...drawableSlot(1002).slot, completionTsDelta: undefined },
    };
    draw(shredsMeshes, [drawableSlot(1000), drawableSlot(1001), incomplete], {
      rootSlot: 1000,
    });

    expect(hasSettleableSlot(shredsMeshes, 1000)).toBe(false);
    expect(hasSettleableSlot(shredsMeshes, 1001)).toBe(true);
    // incomplete slots stay unsettled past the root
    draw(shredsMeshes, [drawableSlot(1000), drawableSlot(1001), incomplete], {
      rootSlot: 1001,
    });
    expect(hasSettleableSlot(shredsMeshes, 1005)).toBe(false);
  });

  it("appends a slot settling into its mesh, uploading only that slot", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000), drawableSlot(1001)];
    draw(shredsMeshes, slots, { rootSlot: 1000 });
    const attr = rectAttr(getSettled(shredsMeshes, 1000));
    // the renderer's first upload, which sends the whole buffer
    attr.onUploadCallback();

    draw(shredsMeshes, slots, { rootSlot: 1001 });
    expect(getSettled(shredsMeshes, 1000).mesh.geometry.instanceCount).toBe(4);
    expect(attr.updateRanges).toEqual([
      { start: 2 * RECT_ITEM_SIZE, count: 2 * RECT_ITEM_SIZE },
    ]);
  });

  it("appends at the mesh's own reference after the camera reference moves", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000, 100), drawableSlot(1001, 300)];
    draw(shredsMeshes, slots, { rootSlot: 1000 });

    // pan, then 1001 settles into 1000's group
    const cameraReferenceMs = 250;
    const visibleTsRange: TsRange = [cameraReferenceMs, 1000];
    draw(shredsMeshes, slots, {
      rootSlot: 1001,
      cameraReferenceMs,
      visibleTsRange,
    });
    const shredsMesh = getSettled(shredsMeshes, 1000);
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
      draw(shredsMeshes, slots, {
        rootSlot: 1001,
        cameraReferenceMs,
        visibleTsRange: [startMs, 1000],
      });
      return shredsMesh.mesh.visible;
    };
    expect(isVisibleFrom(395)).toBe(true);
    expect(isVisibleFrom(420)).toBe(false);
  });

  it("keeps pending appends when a hidden mesh becomes visible", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots, { rootSlot: 1000 });
    const shredsMesh = getSettled(shredsMeshes, 1000);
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
      draw(shredsMeshes, slots, { rootSlot, visibleTsRange });
      expect(shredsMesh.mesh.visible).toBe(false);
    }
    draw(shredsMeshes, slots, { rootSlot: 1002 });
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
    const { shredsMeshes } = setUp();
    draw(
      shredsMeshes,
      [1000, 1001].map((slot) => drawableSlot(slot)),
      { rootSlot: 1000 },
    );

    expect(
      rectArray(getUnsettled(shredsMeshes, 1001)).length * slotsPerLeader,
    ).toBe(rectArray(getSettled(shredsMeshes, 1000)).length);
  });

  it("sizes a settled group for the slots left in its bucket", () => {
    const { shredsMeshes } = setUp();
    draw(
      shredsMeshes,
      [1002, 1003, 1004].map((slot) => drawableSlot(slot)),
      { rootSlot: 1003 },
    );
    const singleSlotLength = rectArray(getUnsettled(shredsMeshes, 1004)).length;

    expect(rectArray(getSettled(shredsMeshes, 1002)).length).toBe(
      2 * singleSlotLength,
    );
  });

  it("doesn't upload when a write adds no instances", () => {
    const { shredsMeshes } = setUp();
    const empty = {
      ...drawableSlot(1001),
      slot: { shreds: [], minEventTsDelta: 1, completionTsDelta: 101 },
    };
    draw(shredsMeshes, [drawableSlot(1000), empty], { rootSlot: 1000 });
    const version = rectAttr(getSettled(shredsMeshes, 1000)).version;

    // the empty slot settles into the mesh
    draw(shredsMeshes, [drawableSlot(1000), empty], { rootSlot: 1001 });
    expect(slotNumbers(getSettled(shredsMeshes, 1000))).toHaveLength(2);
    expect(rectAttr(getSettled(shredsMeshes, 1000)).version).toBe(version);
  });

  it("stores each instance's color as normalized bytes", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)]);
    const shredsMesh = getSettled(shredsMeshes, 1000);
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
    const { shredsMeshes } = setUp();
    draw(
      shredsMeshes,
      [1000, 1001, 1002].map((slot) => drawableSlot(slot)),
    );
    const { highlight } = renderResourcesByMeshes.get(shredsMeshes)!;
    const shredsMesh = getSettled(shredsMeshes, 1000);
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
    const { shredsMeshes } = setUp();
    const { highlight } = renderResourcesByMeshes.get(shredsMeshes)!;
    draw(shredsMeshes, [drawableSlot(1004), drawableSlot(1040, 40, true)]);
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
    const { shredsMeshes } = setUp();
    const skippedSlot = drawableSlot(1000, 0);
    skippedSlot.skipped = true;
    skippedSlot.slot.completionTsDelta = undefined;
    const lateShred = [];
    lateShred[ShredEvent.shred_received_turbine] = 3000;
    skippedSlot.slot.shreds.push(lateShred);

    draw(shredsMeshes, [skippedSlot], { incompleteRightEdge: 2050 });
    // one dot per row, no edge marks for skipped slots
    expect(getSettled(shredsMeshes, 1000).mesh.geometry.instanceCount).toBe(2);
  });

  it("ends an incomplete slot's bars at its given right edge", () => {
    const { shredsMeshes } = setUp();
    const incomplete = drawableSlot(1000, 0);
    delete incomplete.slot.completionTsDelta;
    draw(shredsMeshes, [incomplete], { incompleteRightEdge: 700 });

    const rects = rectArray(getUnsettled(shredsMeshes, 1000));
    // the bar: x + w, relative to the mesh's reference (0 here)
    expect(rects[0] + rects[2]).toBe(700);
  });

  it("needs a render when a pan moves the range and camera reference together", () => {
    const { shredsMeshes } = setUp();
    const slots = [drawableSlot(1000)];
    draw(shredsMeshes, slots);
    expect(draw(shredsMeshes, slots)).toBe(false);

    // same relative camera bounds
    expect(
      draw(shredsMeshes, slots, {
        visibleTsRange: [100, 1100],
        cameraReferenceMs: 100,
      }),
    ).toBe(true);
    // the kept mesh shifts with the camera reference
    expect(getSettled(shredsMeshes, 1000).mesh.position.x).toBe(-100);
    const { camera } = renderResourcesByMeshes.get(shredsMeshes)!;
    expect([camera.left, camera.right]).toEqual([0, 1000]);
    expect(
      draw(shredsMeshes, slots, {
        visibleTsRange: [100, 1100],
        cameraReferenceMs: 100,
      }),
    ).toBe(false);
  });

  it("hides meshes outside the visible range", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000, 0), drawableSlot(1004, 500)], {
      visibleTsRange: [300, 1000],
    });

    expect(getSettled(shredsMeshes, 1000).mesh.visible).toBe(false);
    expect(getSettled(shredsMeshes, 1004).mesh.visible).toBe(true);
  });

  it("culls by the mesh's own reference, with a margin of 1% of the visible range", () => {
    const { shredsMeshes } = setUp();
    // drawn from 10_000 to 10_100, packed against reference 10_000
    const slots = [drawableSlot(1000, 10_000)];
    const cameraReferenceMs = 10_000;
    draw(shredsMeshes, slots, {
      cameraReferenceMs,
      visibleTsRange: [9000, 9980],
    });
    const shredsMesh = getSettled(shredsMeshes, 1000);
    expect(shredsMesh.referenceX).toBe(10_000);
    expect(shredsMesh.mesh.visible).toBe(false);

    draw(shredsMeshes, slots, {
      cameraReferenceMs,
      visibleTsRange: [9000, 9995],
    });
    expect(shredsMesh.mesh.visible).toBe(true);
  });

  it("grows a mesh at most once per slot, reserving its bars and edge marks together", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)], { rootSlot: null });
    const shredsMesh = getUnsettled(shredsMeshes, 1000);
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
    draw(shredsMeshes, [bigSlot], { rootSlot: null, isSlotDirty: () => true });
    expect(shredsMesh.mesh.geometry.instanceCount).toBe(2 * (capacity + 1));
    expect(growCount).toBe(1);
    const rects = rectArray(shredsMesh);
    const firstBarY = rects[1];
    expect(rects[capacity * RECT_ITEM_SIZE + 1]).toBe(
      firstBarY * (capacity + 1),
    );
  });

  it("keeps earlier slots' instances when an append grows the mesh", () => {
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000), drawableSlot(1001)], {
      rootSlot: 1000,
    });
    const group = getSettled(shredsMeshes, 1000);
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
    draw(shredsMeshes, [drawableSlot(1000), bigSlot], {
      rootSlot: 1001,
      isSlotDirty: (slot) => slot === 1001,
    });

    expect(getSettled(shredsMeshes, 1000)).toBe(group);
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
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)], { rootSlot: 999 });
    const singleSlotMesh = getUnsettled(shredsMeshes, 1000).mesh;

    // a 4-slot group doesn't fit in the pooled single-slot mesh
    draw(
      shredsMeshes,
      [1000, 1001].map((slot) => drawableSlot(slot)),
    );
    const groupMesh = getSettled(shredsMeshes, 1000).mesh;
    expect(groupMesh).not.toBe(singleSlotMesh);

    // both are pooled: a single slot takes the smallest that fits
    draw(shredsMeshes, [drawableSlot(1004)], { rootSlot: 1003 });
    expect(getUnsettled(shredsMeshes, 1004).mesh).toBe(singleSlotMesh);
  });

  it("reuses the smallest pooled mesh that fits, wherever it sits in the pool", () => {
    const { shredsMeshes } = setUp();
    // sized for the slots left in each group's bucket: 4, 2 and 3 slots
    draw(
      shredsMeshes,
      [1000, 1006, 1009].map((slot) => drawableSlot(slot)),
    );
    const twoSlotMesh = getSettled(shredsMeshes, 1006).mesh;
    draw(shredsMeshes, []);
    expect(shredsMeshes.availableMeshes.map(({ mesh }) => mesh)[1]).toBe(
      twoSlotMesh,
    );

    // no pooled mesh fits a single slot exactly
    draw(shredsMeshes, [drawableSlot(2000)], { rootSlot: 1999 });
    expect(getUnsettled(shredsMeshes, 2000).mesh).toBe(twoSlotMesh);
    expect(shredsMeshes.availableMeshesBytes).toBe(
      getPooledBytes(shredsMeshes),
    );
  });

  it("reuses a bigger pooled mesh for a single slot", () => {
    const { shredsMeshes } = setUp();
    draw(
      shredsMeshes,
      [1000, 1001].map((slot) => drawableSlot(slot)),
    );
    const groupMesh = getSettled(shredsMeshes, 1000).mesh;

    draw(shredsMeshes, [drawableSlot(1004)], { rootSlot: 1003 });
    expect(getUnsettled(shredsMeshes, 1004).mesh).toBe(groupMesh);
  });

  it("disposes released meshes past the pool's byte cap", () => {
    const { shredsMeshes } = setUp();
    const slots = Array.from({ length: 100 }, (_, i) => drawableSlot(1000 + i));
    // one mesh per slot until the root is known
    draw(shredsMeshes, slots, { rootSlot: null });
    let disposedCount = 0;
    for (const { mesh } of shredsMeshes.unsettledMeshesBySlot.values()) {
      mesh.geometry.addEventListener("dispose", () => disposedCount++);
    }

    draw(shredsMeshes, slots);

    const pooledBytes = getPooledBytes(shredsMeshes);
    expect(shredsMeshes.availableMeshesBytes).toBe(pooledBytes);
    expect(pooledBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(disposedCount).toBe(100 - shredsMeshes.availableMeshes.length);
    expect(disposedCount).toBeGreaterThan(0);
  });

  it("evicts the oldest pooled meshes first, keeping recent releases for panning back", () => {
    const { shredsMeshes } = setUp();
    const singleSlots = Array.from({ length: 100 }, (_, i) =>
      drawableSlot(1000 + i),
    );
    draw(shredsMeshes, singleSlots, { rootSlot: null });
    // the group needs a new mesh, and the single-slot meshes fill the pool
    draw(
      shredsMeshes,
      [2000, 2001, 2002, 2003].map((s) => drawableSlot(s)),
    );
    const groupMesh = getSettled(shredsMeshes, 2000);
    let isGroupDisposed = false;
    groupMesh.mesh.geometry.addEventListener(
      "dispose",
      () => (isGroupDisposed = true),
    );

    draw(shredsMeshes, []);
    expect(shredsMeshes.availableMeshes.at(-1)).toBe(groupMesh);
    expect(isGroupDisposed).toBe(false);
  });

  it("reuses every released mesh when the view jumps, past the pool's byte cap", () => {
    const { shredsMeshes } = setUp();
    // 25 full shred groups, over the cap
    const slotsAt = (firstSlot: number) =>
      Array.from({ length: 100 }, (_, i) => drawableSlot(firstSlot + i));
    draw(shredsMeshes, slotsAt(1000));
    const meshes = new Set(
      [...shredsMeshes.settledMeshesByMinSlot.values()].map(({ mesh }) => mesh),
    );

    draw(shredsMeshes, slotsAt(2000));

    for (const { mesh } of shredsMeshes.settledMeshesByMinSlot.values()) {
      expect(meshes.has(mesh)).toBe(true);
    }
  });

  it("reuses a settling slot's own mesh when it starts a group", () => {
    const { shredsMeshes } = setUp();
    const incomplete = {
      ...drawableSlot(1002),
      slot: { ...drawableSlot(1002).slot, completionTsDelta: undefined },
    };
    const slots = [drawableSlot(1000), drawableSlot(1001), incomplete];
    slots.push(drawableSlot(1003));
    draw(shredsMeshes, slots, { rootSlot: 1002 });
    const unsettledMesh = getUnsettled(shredsMeshes, 1003).mesh;

    // 1003 settles after the still-incomplete 1002, at the end of its bucket
    draw(shredsMeshes, slots, { rootSlot: 1003 });
    expect(getSettled(shredsMeshes, 1003).mesh).toBe(unsettledMesh);
  });

  it("keeps a group's mesh as its leading slots scroll out of the draw window", () => {
    const { shredsMeshes } = setUp();
    const slots = [1000, 1001, 1002, 1003].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots);
    const shredsMesh = getSettled(shredsMeshes, 1000);
    const version = rectAttr(shredsMesh).version;

    draw(shredsMeshes, slots.slice(1));
    expect(getSettled(shredsMeshes, 1001)).toBe(shredsMesh);
    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([1001]);
    // nothing rewritten or uploaded
    expect(rectAttr(shredsMesh).version).toBe(version);
    expect(hasShredsMesh(shredsMeshes, 1000, false)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 1001, false)).toBe(true);

    draw(shredsMeshes, slots.slice(3));
    expect(getSettled(shredsMeshes, 1003)).toBe(shredsMesh);

    // released once every slot is out, then reused by the next group
    draw(shredsMeshes, [drawableSlot(1004)]);
    expect([...shredsMeshes.settledMeshesByMinSlot.keys()]).toEqual([1004]);
    expect(getSettled(shredsMeshes, 1004)).toBe(shredsMesh);
    expect(slotNumbers(shredsMesh)).toEqual([1004]);
  });

  it("cuts off scrolled-out slots in the shader by slot number, across gaps", () => {
    const { shredsMeshes } = setUp();
    // 1001 and 1002 have no data, so 1003 is the group's second slot but 3 slots in
    const slots = [drawableSlot(1000), drawableSlot(1003)];
    draw(shredsMeshes, slots);
    const shredsMesh = getSettled(shredsMeshes, 1000);
    const getFirstDrawnSlotIdx = () => {
      (shredsMesh.mesh.onBeforeRender as () => void)();
      return shredsMeshes.material.uniforms.uFirstDrawnSlotIdx.value as number;
    };
    expect(getFirstDrawnSlotIdx()).toBe(0);

    draw(shredsMeshes, slots.slice(1));
    expect(getSettled(shredsMeshes, 1003)).toBe(shredsMesh);
    expect(getFirstDrawnSlotIdx()).toBe(3);
  });

  it("appends after a scroll with slot indices from the geometry's first slot", () => {
    const { shredsMeshes } = setUp();
    // 1002 has no data, so 1003's index (3) differs from its position (2)
    const slots = [1000, 1001, 1003].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots, { rootSlot: 1001 });
    const shredsMesh = getSettled(shredsMeshes, 1000);
    const attr = rectAttr(shredsMesh);
    attr.onUploadCallback();

    // 1000 scrolls out as 1003 settles
    draw(shredsMeshes, slots.slice(1), { rootSlot: 1003 });
    expect(getSettled(shredsMeshes, 1001)).toBe(shredsMesh);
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
    const { shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)]);
    expect(getSettled(shredsMeshes, 1000).orderedSlots).toEqual([
      {
        slotNumber: 1000,
        isFec: false,
        isSkipped: false,
        isComplete: true,
        minX: 0,
        maxX: 100,
        endInstanceIdx: 2,
      },
    ]);
  });

  it("clears every mesh from the scene, so the next draw starts over", () => {
    const { scene, shredsMeshes } = setUp();
    const singleSlots = Array.from({ length: 100 }, (_, i) =>
      drawableSlot(1000 + i),
    );
    // enough single-slot meshes to fill the pool past its cap
    draw(shredsMeshes, singleSlots, { rootSlot: null, selectedSlot: 1000 });
    // a settled group with a selected copy, and an unsettled slot
    const slots = [1000, 1001, 1002].map((slot) => drawableSlot(slot));
    draw(shredsMeshes, slots, { rootSlot: 1001, selectedSlot: 1001 });

    clearShredsMeshes(shredsMeshes, scene);
    expect(scene.children).toEqual([]);
    expect(hasShredsMesh(shredsMeshes, 1000, false)).toBe(false);
    expect(isSelectionRedrawNeeded(shredsMeshes, undefined)).toBe(false);
    expect(shredsMeshes.availableMeshesBytes).toBeLessThanOrEqual(
      4 * 1024 * 1024,
    );

    expect(draw(shredsMeshes, slots, { rootSlot: 1001 })).toBe(true);
    expect(scene.children).toEqual([
      getSettled(shredsMeshes, 1000).mesh,
      getUnsettled(shredsMeshes, 1002).mesh,
    ]);
    expect(shredsMeshes.selectedMesh).toBeUndefined();
  });

  it("disposes every mesh, pooled or drawn, and the shared resources", () => {
    const { shredsMeshes } = setUp();
    // a settled group with a selected copy, and unsettled slots
    const slots = [1004, 1005, 1006, 1007].map((slot) => drawableSlot(slot));
    const drawArgs = { rootSlot: 1005, selectedSlot: 1004 };
    draw(shredsMeshes, slots, drawArgs);
    const pooledMesh = getUnsettled(shredsMeshes, 1007);
    draw(shredsMeshes, slots.slice(0, 3), drawArgs);
    expect(shredsMeshes.availableMeshes).toContain(pooledMesh);
    const disposables = [
      pooledMesh.mesh.geometry,
      getSettled(shredsMeshes, 1004).mesh.geometry,
      getUnsettled(shredsMeshes, 1006).mesh.geometry,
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
    const { scene, shredsMeshes } = setUp();
    draw(shredsMeshes, [drawableSlot(1000)]);
    const mesh = getSettled(shredsMeshes, 1000).mesh;

    draw(shredsMeshes, [drawableSlot(1004)]);
    expect(shredsMeshes.settledMeshesByMinSlot.has(1000)).toBe(false);
    expect(hasShredsMesh(shredsMeshes, 1000, false)).toBe(false);
    expect(getSettled(shredsMeshes, 1004).mesh).toBe(mesh);
    expect(scene.children).toEqual([mesh]);
  });
});
