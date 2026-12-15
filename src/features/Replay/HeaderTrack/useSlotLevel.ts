import { useAtomValue } from "jotai";
import {
  completedSlotAtom,
  finalizedSlotAtom,
  notarizedSlotAtom,
  rootSlotAtom,
} from "../../../api/atoms";
import type { SlotLevel } from "../../../api/types";

/**
 * Derive a slot's confirmation level from the global slot atoms, instead of the
 * slot query.
 */
export function useSlotLevel(slot: number, skipped: boolean): SlotLevel {
  const completedSlot = useAtomValue(completedSlotAtom);
  const notarizedSlot = useAtomValue(notarizedSlotAtom);
  const finalizedSlot = useAtomValue(finalizedSlotAtom);
  const rootSlot = useAtomValue(rootSlotAtom);

  if (skipped) {
    return finalizedSlot !== undefined && slot <= finalizedSlot
      ? "skipped"
      : "skip_notarized";
  }
  if (rootSlot !== undefined && slot <= rootSlot) return "rooted";
  if (notarizedSlot !== undefined && slot <= notarizedSlot) {
    return "notarized";
  }
  if (completedSlot !== undefined && slot <= completedSlot) {
    return "completed";
  }
  return "incomplete";
}
