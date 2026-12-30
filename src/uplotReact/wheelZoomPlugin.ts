import type uPlot from "uplot";
import { banksXScaleKey } from "../features/Overview/SlotPerformance/ComputeUnitsCard/consts";
import { clamp } from "./utils";

export function wheelZoomPlugin(opts: { factor: number }): uPlot.Plugin {
  const factor = opts.factor || 0.75;
  const panFactor = 0.1;

  let xMin: number | undefined, xMax: number | undefined, xRange: number;

  let resizeObserver: ResizeObserver | undefined;

  return {
    hooks: {
      ready(u) {
        const xScaleKey = u.series[0].scale ?? "x";

        xMin = u.scales[xScaleKey].min ?? 0;
        xMax = u.scales[xScaleKey].max ?? 0;

        xRange = xMax - xMin;

        const over = u.over;
        let rect = over.getBoundingClientRect();

        // So that the onWheel calcs with the most recent rect size after window resizing
        resizeObserver = new ResizeObserver(() => {
          rect = over.getBoundingClientRect();
        });
        resizeObserver.observe(over);

        over.addEventListener("wheel", (e) => {
          if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;

          e.preventDefault();

          if (e.ctrlKey || e.metaKey) {
            const left = u.cursor.left ?? 0;

            const leftPct = left / rect.width;
            const xVal = u.posToVal(left, banksXScaleKey);
            const oxRange =
              (u.scales[xScaleKey].max ?? 0) - (u.scales[xScaleKey].min ?? 0);

            const nxRange = e.deltaY < 0 ? oxRange * factor : oxRange / factor;
            let nxMin = xVal - leftPct * nxRange;
            let nxMax = nxMin + nxRange;

            [nxMin, nxMax] = clamp(
              nxRange,
              nxMin,
              nxMax,
              xRange,
              xMin ?? 0,
              xMax ?? 0,
            );

            requestAnimationFrame(() =>
              u.setScale(banksXScaleKey, {
                min: nxMin,
                max: nxMax,
              }),
            );
          } else if (e.shiftKey) {
            const nxRange =
              (u.scales[xScaleKey].max ?? 0) - (u.scales[xScaleKey].min ?? 0);
            let panDistance = nxRange * panFactor;
            if (e.deltaY >= 0) {
              panDistance *= -1;
            }

            const [min, max] = clamp(
              nxRange,
              (u.scales[xScaleKey].min ?? 0) + panDistance,
              (u.scales[xScaleKey].max ?? 0) + panDistance,
              nxRange,
              xMin ?? 0,
              xMax ?? 0,
            );

            requestAnimationFrame(() =>
              u.setScale(banksXScaleKey, {
                min,
                max,
              }),
            );
          }
        });
      },
      destroy(u) {
        resizeObserver?.disconnect();
      },
    },
  };
}
