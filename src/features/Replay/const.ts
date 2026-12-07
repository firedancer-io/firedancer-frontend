import type TypedEmitter from "typed-emitter";
import type { AggGranularity } from "../../api/types";
import type { TimelineAggQueryKey } from "./atoms";
import type { TsRange } from "../WebGl/webglUtils";
import { nsPerMs } from "../../consts";

export const drawEventType = "draw";
export const dataChangeEventType = "dataChange";

export type DrawEmitter = TypedEmitter<{
  [drawEventType]: () => void;
  [dataChangeEventType]: () => void;
}>;

export const skippedChangeEventType = "skippedChange";

export type SlotsEmitter = TypedEmitter<{
  [drawEventType]: () => void;
  /** slots whose skipped state changed */
  [skippedChangeEventType]: (slotNumbers: number[]) => void;
}>;

export const DEFAULT_WINDOW_MS = 12_000;
export const MIN_VISIBLE_MS = 0.001;
export const CHART_NOW_DELAY_MS = 500;

export const AGG_SLOT_SHRED_THRESHOLD_MS = 360_000;

export function isSlotShredAggregate(rangeMs: TsRange) {
  return rangeMs[1] - rangeMs[0] > AGG_SLOT_SHRED_THRESHOLD_MS;
}

export const playbackRates = [0.25, 0.5, 1, 2, 4, 8, 16, 32] as const;
export type PlaybackRate = (typeof playbackRates)[number];

/**
 * At most, how many agg slot buckets should be visible
 */
export const AGG_BUCKET_COUNT_THRESHOLD = 2000;

export const msBucketSizes: Record<AggGranularity, number> = {
  "25ms": 25,
  "50ms": 50,
  "100ms": 100,
  "250ms": 250,
  "500ms": 500,
  "1s": 1_000,
  "2s": 2_000,
  "4s": 4_000,
  "8s": 8_000,
  "15s": 15_000,
  "30s": 30_000,
  "1m": 60_000,
  "2m": 120_000,
  "4m": 240_000,
  "8m": 480_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "8h": 28_800_000,
  "12h": 43_200_000,
  "1d": 86_400_000,
};

export const nsBucketSizes = Object.fromEntries(
  Object.entries(msBucketSizes).map(([granularity, ms]) => [
    granularity,
    BigInt(ms * nsPerMs),
  ]),
) as Record<AggGranularity, bigint>;

export const ascBucketGranularities = Object.keys(msBucketSizes).sort(
  (a, b) =>
    msBucketSizes[a as AggGranularity] - msBucketSizes[b as AggGranularity],
) as AggGranularity[];

/** Finest granularity the server supports for each agg query */
export const minAggGranularities: Record<TimelineAggQueryKey, AggGranularity> =
  {
    query_agg_cpu: "25ms",
    query_agg_revenue: "100ms",
    query_agg_shreds: "250ms",
    query_agg_slots: "250ms",
    query_agg_tile_states: "250ms",
    // 250ms buckets are sometimes empty at 200ms slots, breaking the lines
    query_agg_votes: "500ms",
  };
