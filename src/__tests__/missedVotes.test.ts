import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import {
  addMissedVoteHistoryAtom,
  addMissedVoteSlotAtom,
  currentSlotAtom,
  deleteMissedVoteSlotAtom,
  epochAtom,
  missedVoteSlotsAtom,
  resetMissedVoteSlotsAtom,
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

describe("missed vote slots", () => {
  it("hides the previous epoch's slots", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    store.set(addMissedVoteHistoryAtom, { slot: [1001, 1001] });
    enterEpoch(store, epoch6);

    expect(getSlots(store)).toEqual([]);
  });

  it("evicts previous epoch slot updates", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteSlotAtom, 1999);
    store.set(addMissedVoteSlotAtom, 2001);

    expect(getStoredSlots(store)).toEqual([2001]);
  });

  it("hides next epoch slots until the epoch starts", () => {
    const store = createStore();
    store.set(epochAtom, epoch5);
    store.set(epochAtom, epoch6);
    store.set(currentSlotAtom, 1990);
    store.set(addMissedVoteSlotAtom, 2005);
    expect(getSlots(store)).toEqual([]);

    store.set(currentSlotAtom, 2001);
    expect(getSlots(store)).toEqual([2005]);
  });

  it("evicts previous epochs on the next write after rollover", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    store.set(addMissedVoteHistoryAtom, { slot: [1001, 1001] });
    enterEpoch(store, epoch6);
    store.set(addMissedVoteSlotAtom, 2001);

    expect(getStoredSlots(store)).toEqual([2001]);
  });

  it("merges history with slot updates", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteSlotAtom, 2010);
    store.set(addMissedVoteHistoryAtom, { slot: [2001, 2002] });

    expect(getSlots(store)).toEqual([2001, 2002, 2010]);
  });

  it("reseeds from the next history after a reset", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteHistoryAtom, { slot: [2001, 2002] });
    store.set(resetMissedVoteSlotsAtom);
    store.set(addMissedVoteSlotAtom, 2010);
    store.set(addMissedVoteHistoryAtom, { slot: [2005, 2005] });

    expect(getSlots(store)).toEqual([2005, 2010]);
  });

  it("drops previous epoch slots from a history", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteHistoryAtom, { slot: [1998, 2001] });

    expect(getStoredSlots(store)).toEqual([2000, 2001]);
  });

  it("evicts previous epochs when deleting after rollover", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    store.set(addMissedVoteHistoryAtom, { slot: [1001, 1001, 2001, 2002] });
    enterEpoch(store, epoch6);
    store.set(deleteMissedVoteSlotAtom, 2002);

    expect(getStoredSlots(store)).toEqual([2001]);
  });

  it("deletes a slot", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    store.set(addMissedVoteHistoryAtom, { slot: [2001, 2002] });
    store.set(deleteMissedVoteSlotAtom, 2002);

    expect(getSlots(store)).toEqual([2001]);
  });
});
