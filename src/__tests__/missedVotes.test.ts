import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import {
  currentSlotAtom,
  epochAtom,
  getIsMissedVoteGroupAtom,
  missedVoteHistoryAtom,
  missedVoteLeaderSlotsAtom,
  missedVoteSlotCountAtom,
} from "../atoms";
import type { Epoch } from "../api/types";

type Store = ReturnType<typeof createStore>;

function makeEpoch(epoch: number, startSlot: number, endSlot: number): Epoch {
  return {
    epoch,
    start_time_nanos: null,
    end_time_nanos: null,
    start_slot: startSlot,
    end_slot: endSlot,
    epoch_schedule: null,
    excluded_stake_lamports: 0n,
    staked_pubkeys: [],
    staked_lamports: [],
    leader_slots: [],
  };
}

function enterEpoch(store: Store, epoch: Epoch) {
  store.set(epochAtom, epoch);
  store.set(currentSlotAtom, epoch.start_slot);
}

function setHistory(store: Store, slots: number[]) {
  store.set(missedVoteHistoryAtom, slots);
}

function getView(store: Store, groupLeaders: number[]) {
  return {
    count: store.get(missedVoteSlotCountAtom),
    leaderSlots: store.get(missedVoteLeaderSlotsAtom),
    highlighted: groupLeaders.filter((leaderSlot) =>
      store.get(getIsMissedVoteGroupAtom(leaderSlot)),
    ),
  };
}

const epoch5 = makeEpoch(5, 1000, 1999);
const epoch6 = makeEpoch(6, 2000, 2999);

describe("missed vote history", () => {
  it("counts slots and finds group leaders from runs", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    setHistory(store, [1001, 1002, 1003, 1005, 1012, 1012]);

    expect(getView(store, [1000, 1004, 1008, 1012])).toEqual({
      count: 6,
      leaderSlots: [1000, 1004, 1012],
      highlighted: [1000, 1004, 1012],
    });
  });

  it("counts a run that spans many groups", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    setHistory(store, [1002, 1013]);

    expect(getView(store, [996, 1000, 1004, 1008, 1012, 1016])).toEqual({
      count: 12,
      leaderSlots: [1000, 1004, 1008, 1012],
      highlighted: [1000, 1004, 1008, 1012],
    });
  });

  it("replaces the previous history", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    setHistory(store, [1001, 1001]);
    setHistory(store, [1500, 1501]);

    expect(getView(store, [1000, 1500])).toEqual({
      count: 2,
      leaderSlots: [1500],
      highlighted: [1500],
    });
  });

  it("clears with an empty history", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    setHistory(store, [1001, 1001]);
    setHistory(store, []);

    expect(getView(store, [1000])).toEqual({
      count: 0,
      leaderSlots: [],
      highlighted: [],
    });
  });

  it("drops the previous epoch's history after a rollover", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    setHistory(store, [1001, 1001]);
    enterEpoch(store, epoch6);

    expect(getView(store, [1000])).toEqual({
      count: 0,
      leaderSlots: [],
      highlighted: [],
    });

    setHistory(store, [2001, 2001]);
    expect(getView(store, [2000])).toEqual({
      count: 1,
      leaderSlots: [2000],
      highlighted: [2000],
    });
  });

  it("ignores a previous epoch's history re-sent after a rollover", () => {
    const store = createStore();
    enterEpoch(store, epoch5);
    enterEpoch(store, epoch6);
    setHistory(store, [1996, 1999]);

    expect(getView(store, [1996])).toEqual({
      count: 0,
      leaderSlots: [],
      highlighted: [],
    });
  });

  it("keeps the current epoch's history when a previous epoch's is re-sent", () => {
    const store = createStore();
    enterEpoch(store, epoch6);
    setHistory(store, [2001, 2001]);
    setHistory(store, [1996, 1999]);

    expect(getView(store, [1996, 2000])).toEqual({
      count: 1,
      leaderSlots: [2000],
      highlighted: [2000],
    });
  });
});
