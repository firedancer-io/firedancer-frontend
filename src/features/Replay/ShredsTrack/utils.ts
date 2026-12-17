import { setUpRendererResources } from "../../Shreds/WebGl/setupUtils";
import type { ContextHelpers } from "../../WebGl/useWebGlEventHandlers";
import { createRenderer } from "../../WebGl/webglUtils";
import { type RendererObj } from "./const";
import { omit } from "../../../utils";
import { createSmoothPass } from "../../WebGl/smoothPass";
import { setUpAggResources } from "./aggUtils";

export function setUpRenderers(
  setUpContextListeners: ContextHelpers["setUpContextListeners"],
  getWasContextLost: ContextHelpers["getWasContextLost"],
): RendererObj | undefined {
  const rendererObj = createRenderer(setUpContextListeners, getWasContextLost);
  if (!rendererObj) return;

  const { renderer, cleanUpRenderer } = rendererObj;

  const baseNonAggResources = setUpRendererResources(getWasContextLost);

  const nonAggResources = {
    ...baseNonAggResources,
    cameraReferenceMs: 0,
    staleSlotKeys: new Set<string>(),
    smoothPass: createSmoothPass(),
  };
  const aggResources = setUpAggResources(getWasContextLost);

  const cleanUp = () => {
    aggResources.cleanUpResources();
    if (!getWasContextLost()) {
      nonAggResources.smoothPass.dispose();
    }
    nonAggResources.cleanUpResources();
    cleanUpRenderer();
  };

  return {
    renderer,
    nonAggResources: omit(nonAggResources, "cleanUpResources"),
    aggResources: omit(aggResources, "cleanUpResources"),
    cleanUp,
  };
}
