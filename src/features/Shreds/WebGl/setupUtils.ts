import * as THREE from "three";
import { createRenderer } from "../../WebGl/webglUtils";
import type { ContextHelpers } from "../../WebGl/useWebGlEventHandlers";
import type { RendererObj } from "../types";
import { createSlotHighlight } from "../../Replay/slotHighlight";
import { createShredsMeshes, disposeShredsMeshes } from "./shredsMesh";

export function setUpRendererResources(
  getWasContextLost: ContextHelpers["getWasContextLost"],
) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, 1, 0.5, 10);
  camera.position.z = 1;

  const highlight = createSlotHighlight();
  const shredsMeshes = createShredsMeshes(highlight.uniforms);
  const cleanUpResources = () => {
    // If context was lost at some point, its GPU objects are already gone so skip objects disposal,
    // to prevent warnings e.g. WebGL: INVALID_OPERATION: delete: object does not belong to this context
    // Three doesn't restore GPU objects for restored contexts unless there's a render.
    // Remount on restore to reset the context listeners state
    if (!getWasContextLost()) disposeShredsMeshes(shredsMeshes);
  };

  return { camera, scene, highlight, shredsMeshes, cleanUpResources };
}

export function setUpLiveRenderer(
  setUpContextListeners: ContextHelpers["setUpContextListeners"],
  getWasContextLost: ContextHelpers["getWasContextLost"],
): RendererObj | undefined {
  const rendererObj = createRenderer(setUpContextListeners, getWasContextLost);
  if (!rendererObj) return;

  const { renderer, cleanUpRenderer } = rendererObj;
  const { camera, scene, highlight, shredsMeshes, cleanUpResources } =
    setUpRendererResources(getWasContextLost);

  renderer.render(scene, camera);

  return {
    renderer,
    camera,
    scene,
    highlight,
    shredsMeshes,
    cleanUp: () => {
      cleanUpResources();
      cleanUpRenderer();
    },
  };
}
