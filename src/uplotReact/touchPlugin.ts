// derived from https://github.com/leeoniya/uPlot/blob/master/demos/zoom-touch.html

import type uPlot from "uplot";
import { clamp } from "./utils";

interface Position {
  x: number;
  dx: number;
}

function storePos(event: TouchEvent, pos: Position, rect: DOMRect) {
  const t0 = event.touches[0];
  const t0x = t0.clientX - rect.left;

  if (event.touches.length === 1) {
    pos.x = t0x;
    pos.dx = 1;
  } else {
    const t1 = event.touches[1];
    const t1x = t1.clientX - rect.left;

    const xMin = Math.min(t0x, t1x);
    const xMax = Math.max(t0x, t1x);

    // midpoint
    pos.x = (xMin + xMax) / 2;

    pos.dx = xMax - xMin;
  }
}

export function touchPlugin(): uPlot.Plugin {
  let rect: DOMRect;
  let oxRange: number;
  let fxRange: number;
  let xMin: number;
  let xMax: number;
  let xVal: number;
  const fromPos: Position = { x: 0, dx: 0 };
  const toPos: Position = { x: 0, dx: 0 };
  let rafPending = false;

  return {
    hooks: {
      ready: (u) => {
        const xScale = u.series[0].scale ?? "x";
        xMin = u.scales[xScale].min ?? 0;
        xMax = u.scales[xScale].max ?? 0;
        fxRange = xMax - xMin;

        function zoom() {
          const xFactor = fromPos.dx / toPos.dx;
          const leftPct = toPos.x / rect.width;

          const nxRange = oxRange * xFactor;
          let nxMin = xVal - leftPct * nxRange;
          let nxMax = nxMin + nxRange;

          [nxMin, nxMax] = clamp(nxRange, nxMin, nxMax, fxRange, xMin, xMax);

          u.batch(() => {
            u.setScale(xScale, {
              min: nxMin,
              max: nxMax,
            });
          });

          rafPending = false;
        }

        function touchmove(e: TouchEvent) {
          storePos(e, toPos, rect);

          if (!rafPending) {
            rafPending = true;
            requestAnimationFrame(zoom);
          }
        }

        u.over.addEventListener("touchstart", function (e) {
          if (
            u.scales[xScale].max === undefined ||
            u.scales[xScale].min === undefined
          )
            return;

          rect = u.over.getBoundingClientRect();
          oxRange = u.scales[xScale].max - u.scales[xScale].min;
          xVal = u.posToVal(fromPos.x, xScale);

          storePos(e, fromPos, rect);

          document.addEventListener("touchmove", touchmove, { passive: true });
        });

        u.over.addEventListener("touchend", function (e) {
          document.removeEventListener("touchmove", touchmove);
        });
      },
    },
  };
}
