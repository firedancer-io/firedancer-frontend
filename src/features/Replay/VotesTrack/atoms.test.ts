import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import { voteStateAtom } from "../../../api/atoms";
import { isVotesTrackAvailableAtom } from "./atoms";

describe("isVotesTrackAvailableAtom", () => {
  it("is available on a voting node", () => {
    const store = createStore();
    store.set(voteStateAtom, "voting");
    expect(store.get(isVotesTrackAvailableAtom)).toBe(true);
  });

  it("is unavailable on a non-voting node", () => {
    const store = createStore();
    store.set(voteStateAtom, "non-voting");
    expect(store.get(isVotesTrackAvailableAtom)).toBe(false);
  });
});
