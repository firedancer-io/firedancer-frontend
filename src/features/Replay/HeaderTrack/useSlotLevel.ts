import { useAtomValue } from "jotai";
import {
  completedSlotAtom,
  finalizedSlotAtom,
  notarizedSlotAtom,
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

  const isFinalized = finalizedSlot !== undefined && slot <= finalizedSlot;
  if (skipped) return isFinalized ? "skipped" : "skip_notarized";
  if (isFinalized) return "rooted";
  if (notarizedSlot !== undefined && slot <= notarizedSlot) {
    return "notarized";
  }
  if (completedSlot !== undefined && slot <= completedSlot) {
    return "completed";
  }
  return "incomplete";
}
