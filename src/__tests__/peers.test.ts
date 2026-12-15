import { createStore } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { peersAtom, removePeersAtom, updatePeersAtom } from "../atoms";
import type { Peer } from "../api/types";

const peer = (vote: Peer["vote"]) =>
  ({ identity_pubkey: "A", gossip: null, vote, info: null }) as unknown as Peer;
const v = (delinquent: boolean) => ({
  vote_account: "V",
  last_vote: null,
  root_slot: null,
  epoch_credits: 0,
  commission: 0,
  delinquent,
  activated_stake: 1n,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("re-added peer survives the old removal timer and is not stale", () => {
  const store = createStore();
  store.set(updatePeersAtom, [peer([v(false)])]);
  store.set(removePeersAtom, [{ identity_pubkey: "A" }]);
  expect(store.get(peersAtom).A.removed).toBe(true);
  store.set(updatePeersAtom, [peer([])]);
  expect(store.get(peersAtom).A.removed).toBeUndefined();
  expect(store.get(peersAtom).A.vote).toEqual([]);
  vi.advanceTimersByTime(5 * 60_000);
  expect(store.get(peersAtom).A).toBeDefined();
});

it("removed peer is still deleted after the delay", () => {
  const store = createStore();
  store.set(updatePeersAtom, [peer([v(false)])]);
  store.set(removePeersAtom, [{ identity_pubkey: "A" }]);
  vi.advanceTimersByTime(5 * 60_000);
  expect(store.get(peersAtom).A).toBeUndefined();
});
