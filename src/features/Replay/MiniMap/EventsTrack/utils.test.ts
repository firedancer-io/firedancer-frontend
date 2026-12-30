import { describe, expect, it } from "vitest";
import { TimelineEventType } from "../../../../api/entities";
import type { EventInfo } from "../../Events/atoms";
import { groupNearbyEvents, isFailedIdentityEvent } from "./utils";

const promote = TimelineEventType.IdentityPromote;
const succeeded = (ts: number, slot = ts): EventInfo => ({
  slot,
  ts,
  identity_result: "success",
});
const failed = (ts: number, slot = ts): EventInfo => ({
  slot,
  ts,
  identity_result: "failed",
});
const groupedTs = (groups: ReturnType<typeof groupNearbyEvents>) =>
  groups.map((g) => g.events.map((e) => e.ts));

describe("isFailedIdentityEvent", () => {
  it("counts any result other than success as failed", () => {
    expect(isFailedIdentityEvent(promote, succeeded(1))).toBe(false);
    expect(isFailedIdentityEvent(promote, failed(1))).toBe(true);
    expect(isFailedIdentityEvent(promote, { slot: 1, ts: 1 })).toBe(true);
  });

  it("never counts a non-identity event as failed", () => {
    expect(
      isFailedIdentityEvent(TimelineEventType.LeaderSkip, { slot: 1, ts: 1 }),
    ).toBe(false);
  });
});

describe("groupNearbyEvents", () => {
  it("puts failed and successful events at the same ts in separate groups", () => {
    const groups = groupNearbyEvents(
      promote,
      // the store drops duplicate (ts, slot) pairs, so only slots repeat a ts
      [succeeded(0, 1), failed(0, 2), succeeded(0, 3), failed(0, 4)],
      5,
    );
    expect(groupedTs(groups)).toEqual([
      [0, 0],
      [0, 0],
    ]);
    for (const { events } of groups) {
      const statuses = new Set(events.map((e) => e.identity_result));
      expect(statuses.size).toBe(1);
    }
  });

  it("groups interleaved events of the same status across the other status", () => {
    const groups = groupNearbyEvents(
      promote,
      [succeeded(0), failed(1), succeeded(2), failed(3), succeeded(20)],
      5,
    );
    expect(groupedTs(groups)).toEqual([[0, 2], [1, 3], [20]]);
    expect(groups.map((g) => g.ts)).toEqual([1, 2, 20]);
  });

  it("measures each status's distance from its own group's first event", () => {
    // The failed event at 6 is near the success at 4, but too far from the
    // failed group that started at 0.
    const groups = groupNearbyEvents(
      promote,
      [failed(0), succeeded(4), failed(6)],
      5,
    );
    expect(groupedTs(groups)).toEqual([[0], [4], [6]]);
  });

  it("groups all-failed and all-successful runs as usual", () => {
    expect(
      groupedTs(groupNearbyEvents(promote, [0, 1, 2].map(failed), 5)),
    ).toEqual([[0, 1, 2]]);
    expect(
      groupedTs(groupNearbyEvents(promote, [0, 1, 2].map(succeeded), 5)),
    ).toEqual([[0, 1, 2]]);
  });

  it("splits by status for every identity event type", () => {
    for (const type of [
      TimelineEventType.IdentitySet,
      TimelineEventType.IdentityPromote,
      TimelineEventType.IdentityTakeover,
      TimelineEventType.IdentityHandoff,
    ]) {
      expect(
        groupedTs(groupNearbyEvents(type, [succeeded(0), failed(1)], 5)),
      ).toEqual([[0], [1]]);
    }
  });

  it("returns groups in ts order", () => {
    const groups = groupNearbyEvents(
      promote,
      [succeeded(0), failed(1), failed(10), succeeded(12)],
      5,
    );
    expect(groupedTs(groups)).toEqual([[0], [1], [10], [12]]);
  });

  it("groups non-identity events by distance only", () => {
    const groups = groupNearbyEvents(
      TimelineEventType.LeaderSkip,
      [0, 1, 5, 6, 20].map((ts) => ({ slot: ts, ts })),
      5,
    );
    expect(groupedTs(groups)).toEqual([[0, 1, 5], [6], [20]]);
  });
});
