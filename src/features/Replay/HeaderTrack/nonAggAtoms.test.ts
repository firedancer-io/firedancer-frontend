import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { atom, getDefaultStore } from "jotai";
import type { TimelineSlots } from "../../../api/types";
import { setStartupTimeAtom } from "../resetReplayState";
import { skippedChangeEventType } from "../const";
import {
  addTimelineSlotsAtom,
  clearTimelineSlotsAtom,
  timelineSlotsEmitterAtom,
} from "./nonAggAtoms";

vi.mock("../../../nowAtoms", () => ({
  smoothedNowNsAtom: atom<bigint | undefined>(undefined),
}));

const store = getDefaultStore();
const msNs = 1_000_000n;

function slotsReply(slotDeltas: number[], skipped: number[]): TimelineSlots {
  const nulls = slotDeltas.map(() => null);
  return {
    reference_slot: 100,
    reference_ts: 1_000n * msNs,
    slot_delta: slotDeltas,
    start_ts_delta: slotDeltas.map(() => 0n),
    end_ts_delta: slotDeltas.map(() => 400n * msNs),
    skipped,
    mine: [],
    shred_cnt: nulls,
    txn_fees: nulls,
    prio_fees: nulls,
    tips: nulls,
  } as unknown as TimelineSlots;
}

describe("addTimelineSlotsAtom skipped changes", () => {
  const onSkippedChange = vi.fn();

  beforeEach(() => {
    store.set(setStartupTimeAtom, 1_000n * msNs);
    store
      .get(timelineSlotsEmitterAtom)
      .addListener(skippedChangeEventType, onSkippedChange);
  });

  afterEach(() => {
    store
      .get(timelineSlotsEmitterAtom)
      .removeListener(skippedChangeEventType, onSkippedChange);
    store.set(clearTimelineSlotsAtom);
    onSkippedChange.mockReset();
  });

  it("emits new skipped slots, but not new unskipped ones", () => {
    store.set(addTimelineSlotsAtom, 0, slotsReply([0, 1, 2], [1]));
    expect(onSkippedChange).toHaveBeenCalledExactlyOnceWith([101]);
  });

  it("emits only slots whose skipped state flipped", () => {
    store.set(addTimelineSlotsAtom, 0, slotsReply([0, 1, 2], [1]));
    onSkippedChange.mockReset();

    store.set(addTimelineSlotsAtom, 0, slotsReply([0, 1, 2], [1]));
    expect(onSkippedChange).not.toHaveBeenCalled();

    store.set(addTimelineSlotsAtom, 0, slotsReply([0, 1, 2], [0]));
    expect(onSkippedChange).toHaveBeenCalledExactlyOnceWith([100, 101]);
  });
});
