import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  createInstancedQuadMesh,
  createRectMesh,
  createRectResources,
  ensureRectCapacity,
  getWholePxRange,
  type TsRange,
} from "./webglUtils";
import { RECT_ATTRIBUTE_NAME, RECT_COLOR_ATTRIBUTE } from "./const";

describe("getWholePxRange", () => {
  it("moves the range to a whole px within half a px, keeping its size", () => {
    for (let i = 0; i < 1000; i++) {
      const widthPx = 1 + Math.floor(Math.random() * 4000);
      const startMs = Math.random() * 1e8;
      const range: TsRange = [startMs, startMs + 1 + Math.random() * 600_000];
      const windowSizeMs = range[1] - range[0];
      const msPerPx = windowSizeMs / widthPx;

      const [wholeStartMs, wholeEndMs] = getWholePxRange(range, widthPx);
      const startPx = wholeStartMs / msPerPx;

      expect(Math.abs(startPx - Math.round(startPx))).toBeLessThan(1e-3);
      expect(Math.abs(wholeStartMs - startMs)).toBeLessThanOrEqual(
        msPerPx / 2 + 1e-9 * startMs,
      );
      expect(wholeEndMs - wholeStartMs).toBeCloseTo(windowSizeMs, 6);
    }
  });

  it("moves by whole px when panning by a fraction of a px", () => {
    const widthPx = 1800;
    const windowSizeMs = 300_000;
    const msPerPx = windowSizeMs / widthPx;
    let startMs = 5_000_000;
    const startPx = () =>
      getWholePxRange([startMs, startMs + windowSizeMs], widthPx)[0] / msPerPx;
    let prevPx = startPx();
    for (let frame = 0; frame < 500; frame++) {
      startMs += Math.random() * 3 * msPerPx;
      const px = startPx();
      const step = px - prevPx;
      expect(Math.abs(step - Math.round(step))).toBeLessThan(1e-6);
      prevPx = px;
    }
  });

  it("returns the range unchanged without a width", () => {
    expect(getWholePxRange([12.3, 45.6], 0)).toEqual([12.3, 45.6]);
  });
});

describe("ensureRectCapacity", () => {
  it("frees outgrown instance buffers, keeping the shared quad", () => {
    const resources = createRectResources();
    const rectMesh = createRectMesh(resources, 1);
    const { geometry } = rectMesh.mesh;
    const { index } = geometry;
    const position = geometry.getAttribute("position");
    const oldRectAttr = geometry.getAttribute(RECT_ATTRIBUTE_NAME);

    // the renderer frees whatever the geometry holds when it's disposed
    const disposedAttributes: unknown[] = [];
    geometry.addEventListener("dispose", () => {
      if (geometry.index) disposedAttributes.push(geometry.index);
      disposedAttributes.push(...Object.values(geometry.attributes));
    });
    ensureRectCapacity(rectMesh, 2);

    expect(disposedAttributes).toContain(oldRectAttr);
    expect(disposedAttributes).not.toContain(index);
    expect(disposedAttributes).not.toContain(position);
    expect(geometry.index).toBe(index);
    expect(geometry.getAttribute("position")).toBe(position);
    expect(geometry.getAttribute(RECT_ATTRIBUTE_NAME)).not.toBe(oldRectAttr);
  });

  it("doubles to fit, keeping earlier rects in the arrays the geometry draws", () => {
    const rectMesh = createRectMesh(createRectResources(), 2);
    rectMesh.rectArray.set([1, 2, 3, 4]);
    rectMesh.colorArray.set([0.5, 0.25, 1]);
    const geometry = rectMesh.mesh.geometry as THREE.InstancedBufferGeometry;
    // the renderer caches the instance count its buffers allow
    // @ts-expect-error private field
    geometry._maxInstanceCount = 2;

    // a power of two, so doubling stops exactly at it
    ensureRectCapacity(rectMesh, 4);

    const rectAttr = geometry.getAttribute(RECT_ATTRIBUTE_NAME);
    const colorAttr = geometry.getAttribute(RECT_COLOR_ATTRIBUTE.name);
    expect(rectAttr.array).toBe(rectMesh.rectArray);
    expect(colorAttr.array).toBe(rectMesh.colorArray);
    expect(rectMesh.rectArray.length / rectAttr.itemSize).toBe(4);
    expect(Array.from(rectMesh.rectArray.subarray(0, 4))).toEqual([1, 2, 3, 4]);
    expect(Array.from(rectMesh.colorArray.subarray(0, 3))).toEqual([
      0.5, 0.25, 1,
    ]);
    expect((rectAttr as THREE.BufferAttribute).usage).toBe(
      THREE.DynamicDrawUsage,
    );
    // @ts-expect-error private field
    expect(geometry._maxInstanceCount).toBeUndefined();
  });

  it("keeps its buffers when they already fit", () => {
    const rectMesh = createRectMesh(createRectResources(), 2);
    let disposeCount = 0;
    rectMesh.mesh.geometry.addEventListener("dispose", () => disposeCount++);

    ensureRectCapacity(rectMesh, 2);
    expect(disposeCount).toBe(0);
  });
});

describe("createInstancedQuadMesh", () => {
  it("shares the unit quad and draws no instances until some are added", () => {
    const { unitQuad, rectMaterial } = createRectResources();
    const mesh = createInstancedQuadMesh(unitQuad, rectMaterial);
    const { geometry } = mesh;

    expect(geometry.index).toBe(unitQuad.index);
    expect(geometry.getAttribute("position")).toBe(
      unitQuad.getAttribute("position"),
    );
    expect(geometry.instanceCount).toBe(0);
    // the quad's bounds say nothing about where the instances are
    expect(mesh.frustumCulled).toBe(false);
    expect(geometry.boundingSphere).not.toBeNull();
  });
});
