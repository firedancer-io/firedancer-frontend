import { createStore } from "jotai";
import { expect, it, vi } from "vitest";
import {
  currentSlotAtom,
  epochAtom,
  getEpochStakeForIdentityAtom,
  currentEpochTotalStakeAtom,
  myStakeAmountAtom,
  myStakePctAtom,
  peerStatsAtom,
  removePeersAtom,
  updatePeersAtom,
} from "../atoms";
import { identityKeyAtom } from "../api/atoms";
import type { Epoch, Peer } from "../api/types";

const epoch = {
  epoch: 10,
  start_time_nanos: null,
  end_time_nanos: null,
  start_slot: 0,
  end_slot: 99,
  epoch_schedule: null,
  staked_pubkeys: ["A", "B", "A"],
  staked_lamports: [5n, 3n, 2n],
  leader_slots: [],
} as Epoch;

it("sums stake across an identity's vote accounts", () => {
  const store = createStore();
  store.set(epochAtom, epoch);
  const getStake = store.get(getEpochStakeForIdentityAtom);

  expect(getStake(10, "A")).toBe(7n);
  expect(getStake(10, "B")).toBe(3n);
  expect(getStake(10, "C")).toBe(0n);
  expect(getStake(11, "A")).toBeUndefined();
  store.set(currentSlotAtom, 0);
  expect(store.get(currentEpochTotalStakeAtom)).toBe(10n);
});

const peer = (identity: string, delinquent?: boolean) =>
  ({
    identity_pubkey: identity,
    gossip: {},
    vote:
      delinquent === undefined
        ? []
        : [{ vote_account: `${identity}-vote`, delinquent }],
    info: null,
  }) as unknown as Peer;

it("splits stake by delinquency and leaves unknown stake unattributed", () => {
  const store = createStore();
  store.set(epochAtom, {
    ...epoch,
    staked_pubkeys: ["Active", "Delinquent", "NoPeer", "NoVote"],
    staked_lamports: [40n, 30n, 20n, 10n],
  });
  store.set(currentSlotAtom, 0);
  store.set(updatePeersAtom, [
    peer("Active", false),
    peer("Delinquent", true),
    peer("NoVote"),
    peer("Rpc"),
    { ...peer("NoGossip", false), gossip: null },
  ]);

  expect(store.get(peerStatsAtom)).toEqual({
    rpcCount: 1,
    validatorCount: 4,
    activeStake: 40n,
    delinquentStake: 30n,
  });
});

it("skips removed peers", () => {
  vi.useFakeTimers();
  const store = createStore();
  store.set(epochAtom, {
    ...epoch,
    staked_pubkeys: ["Staked"],
    staked_lamports: [40n],
  });
  store.set(currentSlotAtom, 0);
  store.set(updatePeersAtom, [
    peer("Staked", false),
    peer("Rpc"),
    peer("Other"),
  ]);
  store.set(removePeersAtom, [
    { identity_pubkey: "Staked" },
    { identity_pubkey: "Rpc" },
  ]);

  expect(store.get(peerStatsAtom)).toEqual({
    rpcCount: 1,
    validatorCount: 1,
    activeStake: 0n,
    delinquentStake: 0n,
  });
  vi.useRealTimers();
});

it("counts a peer as non-delinquent if any vote account is not delinquent", () => {
  const store = createStore();
  store.set(epochAtom, {
    ...epoch,
    staked_pubkeys: ["Mixed"],
    staked_lamports: [40n],
  });
  store.set(currentSlotAtom, 0);
  store.set(updatePeersAtom, [
    {
      ...peer("Mixed"),
      vote: [
        { vote_account: "V1", delinquent: true },
        { vote_account: "V2", delinquent: false },
      ],
    },
  ]);

  expect(store.get(peerStatsAtom)?.activeStake).toBe(40n);
  expect(store.get(peerStatsAtom)?.delinquentStake).toBe(0n);
});

it("has only the validator count until peers arrive", () => {
  const store = createStore();
  store.set(epochAtom, epoch);
  store.set(currentSlotAtom, 0);

  expect(store.get(peerStatsAtom)).toEqual({ validatorCount: 2 });
});

it("reports my stake from the current epoch", () => {
  const store = createStore();
  store.set(epochAtom, epoch);
  store.set(identityKeyAtom, "A");

  expect(store.get(myStakeAmountAtom)).toBeUndefined();
  expect(store.get(myStakePctAtom)).toBeUndefined();

  store.set(currentSlotAtom, 0);
  expect(store.get(myStakeAmountAtom)).toBe(7n);
  expect(store.get(myStakePctAtom)).toBe(70);

  store.set(identityKeyAtom, "Unstaked");
  expect(store.get(myStakeAmountAtom)).toBe(0n);
  expect(store.get(myStakePctAtom)).toBe(0);
});
