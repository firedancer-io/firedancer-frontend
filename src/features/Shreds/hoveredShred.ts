import type { ShredEventTsDeltas } from "./types";

export interface HoveredShred {
  slot: number;
  isFec: boolean;
  idx: number;
  maxIdx: number;
  shred: ShredEventTsDeltas;
  completeTs: number | undefined;
  skipped: boolean;
}

export function isSameHoveredShred(a: HoveredShred, b: HoveredShred): boolean {
  return (
    a.slot === b.slot &&
    a.isFec === b.isFec &&
    a.idx === b.idx &&
    a.maxIdx === b.maxIdx &&
    a.completeTs === b.completeTs &&
    a.skipped === b.skipped &&
    a.shred.length === b.shred.length &&
    a.shred.every((d, i) => d === b.shred[i])
  );
}
