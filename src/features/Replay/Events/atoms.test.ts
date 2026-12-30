import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai";
import { TimelineEventType, timelineEventsSchema } from "../../../api/entities";
import { startupTimeBaseAtom } from "../../../api/atoms";
import { appendTimelineEventsAtom, eventsByTypeFamily } from "./atoms";

const nsPerMs = 1_000_000;

interface ReplyRow {
  event: number;
  slot: number;
  tsMs: number;
  identity?: [result: string, from: string, to: string, notes: string];
}

/** Parses a reply built from rows and appends it to a fresh store */
function appendReply(rows: ReplyRow[]) {
  const identityRows = rows.flatMap((row) =>
    row.identity ? [row.identity] : [],
  );
  const reply = timelineEventsSchema.parse({
    available_start_ns: "0",
    available_end_ns: String(1_000 * nsPerMs),
    event: rows.map((row) => row.event),
    slot: rows.map((row) => row.slot),
    ts: rows.map((row) => String(row.tsMs * nsPerMs)),
    identity_result: identityRows.map(([result]) => result),
    identity_from: identityRows.map(([, from]) => from),
    identity_to: identityRows.map(([, , to]) => to),
    identity_notes: identityRows.map(([, , , notes]) => notes),
  });

  const store = createStore();
  store.set(startupTimeBaseAtom, { startupTimeNanos: 0n });
  store.set(appendTimelineEventsAtom, reply);
  return (type: TimelineEventType) => store.get(eventsByTypeFamily(type));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("appendTimelineEventsAtom", () => {
  it("gives each identity event its own identity details", () => {
    const eventsOf = appendReply([
      { event: TimelineEventType.LeaderSkip, slot: 100, tsMs: 1 },
      {
        event: TimelineEventType.IdentityPromote,
        slot: 101,
        tsMs: 2,
        identity: ["failed", "keyA", "staked", "Nothing changed"],
      },
      { event: TimelineEventType.EpochStart, slot: 102, tsMs: 3 },
      {
        event: TimelineEventType.IdentitySet,
        slot: 103,
        tsMs: 4,
        identity: ["success", "keyB", "keyC", "Set at boot"],
      },
    ]);

    expect(eventsOf(TimelineEventType.IdentityPromote)).toEqual([
      {
        slot: 101,
        ts: 2,
        identity_result: "failed",
        identity_from: "keyA",
        identity_to: "staked",
        identity_notes: "Nothing changed",
      },
    ]);
    expect(eventsOf(TimelineEventType.IdentitySet)).toEqual([
      {
        slot: 103,
        ts: 4,
        identity_result: "success",
        identity_from: "keyB",
        identity_to: "keyC",
        identity_notes: "Set at boot",
      },
    ]);
    // non-identity events carry no identity details
    expect(eventsOf(TimelineEventType.LeaderSkip)).toEqual([
      { slot: 100, ts: 1 },
    ]);
    expect(eventsOf(TimelineEventType.EpochStart)).toEqual([
      { slot: 102, ts: 3 },
    ]);
  });

  it("keeps identity details aligned when unknown event types are dropped", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const eventsOf = appendReply([
      { event: 99, slot: 100, tsMs: 1 },
      {
        event: TimelineEventType.IdentityHandoff,
        slot: 101,
        tsMs: 2,
        identity: ["success", "staked", "keyB", "1.3M -> 0"],
      },
      { event: 99, slot: 102, tsMs: 3 },
      {
        event: TimelineEventType.IdentityTakeover,
        slot: 103,
        tsMs: 4,
        identity: ["failed", "keyA", "staked", ""],
      },
    ]);

    expect(
      eventsOf(TimelineEventType.IdentityHandoff).map((e) => e.identity_notes),
    ).toEqual(["1.3M -> 0"]);
    expect(
      eventsOf(TimelineEventType.IdentityTakeover).map(
        (e) => e.identity_result,
      ),
    ).toEqual(["failed"]);
  });

  it("drops unknown event types", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const eventsOf = appendReply([
      { event: 99, slot: 100, tsMs: 1 },
      { event: TimelineEventType.EpochStart, slot: 101, tsMs: 2 },
    ]);
    expect(eventsOf(TimelineEventType.EpochStart)).toEqual([
      { slot: 101, ts: 2 },
    ]);
  });
});
