import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import {
  addMissedVoteSlotAtom,
  currentSlotAtom,
  deleteMissedVoteSlotsBeforeAtom,
  epochAtom,
  missedVoteSlotsAtom,
  setMissedVoteHistoryAtom,
} from "../atoms";
import type { Epoch } from "../api/types";

function makeEpoch(epoch: number, startSlot: number, endSlot: number): Epoch {
  return {
    epoch,
    start_time_nanos: null,
    end_time_nanos: null,
    start_slot: startSlot,
    end_slot: endSlot,
    epoch_schedule: null,
    staked_pubkeys: [],
    staked_lamports: [],
    leader_slots: [],
  };
}

type Store = ReturnType<typeof createStore>;

function enterEpoch(store: Store, epoch: Epoch) {
  store.set(epochAtom, epoch);
  store.set(currentSlotAtom, epoch.start_slot);
}

function getSlots(store: Store) {
  return [...store.get(missedVoteSlotsAtom)].sort((a, b) => a - b);
}

// with the current slot outside every known epoch, missedVoteSlotsAtom is unfiltered
function getStoredSlots(store: Store) {
  store.set(currentSlotAtom, 1_000_000);
  return getSlots(store);
}

const epoch5 = makeEpoch(5, 1000, 1999);
const epoch6 = makeEpoch(6, 2000, 2999);

describe("missed vote slots across epoch rollover", () => {
  it("hides the previous epoch's slots", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    store.set(setMissedVoteHistoryAtom, { slot: [1001, 1001] });
    enterEpoch(store, epoch6);

    expect(getSlots(store)).toEqual([]);
  });

  it("ignores previous epoch slot updates", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteSlotAtom, 1999);
    store.set(addMissedVoteSlotAtom, 2001);

    expect(getStoredSlots(store)).toEqual([2001]);
  });

  it("deletes slots before an epoch's start", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    store.set(setMissedVoteHistoryAtom, { slot: [1001, 1001] });
    store.set(addMissedVoteSlotAtom, 2001);
    store.set(deleteMissedVoteSlotsBeforeAtom, 2000);

    expect(getStoredSlots(store)).toEqual([2001]);
  });

  it("ignores a previous epoch's history", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteSlotAtom, 2001);
    store.set(setMissedVoteHistoryAtom, { slot: [1001, 1001] });

    expect(getSlots(store)).toEqual([2001]);
  });

  it("ignores an empty history", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteSlotAtom, 2001);
    store.set(setMissedVoteHistoryAtom, { slot: [] });

    expect(getSlots(store)).toEqual([2001]);
  });
});
