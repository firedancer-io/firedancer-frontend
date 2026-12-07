import { useCallback, useLayoutEffect, useMemo } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import type { TimelineSlots } from "../../../api/types";
import type { TsRange } from "../../WebGl/webglUtils";
import {
  calcAbsoluteNsRange,
  getVisibleWorldRangeNs,
  useTimelineServerMessage,
} from "../utils";
import { createParallelCache } from "../parallelQueriesCache";
import { SLOTS_QUERY_KEY, useSlotsQuery } from "../useSlotsQuery";
import { bigIntMax } from "../../../mathUtils";
import {
  addTimelineSlotsAtom,
  deleteTimelineSlotTilesAtom,
  timelineSlotsEmitterAtom,
} from "./nonAggAtoms";
import { drawEventType } from "../const";
import {
  NON_AGG_SLOTS_OVERSCAN_TILES_COUNT,
  NON_AGG_SLOTS_TILE_SIZE_NS,
} from "./const";
const granularity = "";

const TILE_EVICTION_HIGH_WATERMARK = 48;
const TILE_EVICTION_LOW_WATERMARK = 40;
const getTileEvictionHighWatermark = () => TILE_EVICTION_HIGH_WATERMARK;
const getTileEvictionLowWatermark = () => TILE_EVICTION_LOW_WATERMARK;

function getTileSizeNs() {
  return NON_AGG_SLOTS_TILE_SIZE_NS;
}

// TODO: temp change until we make the caches singletons
let sharedCache:
  | ReturnType<typeof createParallelCache<typeof granularity>>
  | undefined;

export function useNonAggSlotsQuery() {
  const addTimelineSlots = useSetAtom(addTimelineSlotsAtom);
  const deleteTimelineSlotTiles = useSetAtom(deleteTimelineSlotTilesAtom);
  const emitter = useAtomValue(timelineSlotsEmitterAtom);
  const slotsQuery = useSlotsQuery();

  // only the first call creates the cache. Its send and setter are stable
  const cache = (sharedCache ??= createParallelCache<typeof granularity>({
    chartId: "non-agg-slots",
    getTileSizeNs,
    overscanTilesCount: NON_AGG_SLOTS_OVERSCAN_TILES_COUNT,
    queryKey: SLOTS_QUERY_KEY,
    sendQuery: (queryId, startNs, endNs) =>
      slotsQuery(queryId, [startNs, endNs]),
    getTileEvictionHighWatermark,
    getTileEvictionLowWatermark,
    onEvictTiles: (_granularity, tileIdxs) => deleteTimelineSlotTiles(tileIdxs),
  }));
  const { queryRange, markQueryComplete, getLevel } = cache;

  useLayoutEffect(() => cache.subscribe(), [cache]);

  useTimelineServerMessage(
    SLOTS_QUERY_KEY,
    (message: { id: number; value: TimelineSlots }) => {
      const tileIdx = markQueryComplete(
        message.id,
        message.value.available_end_ns,
        message.value.available_start_ns,
      )?.tileIdx;
      if (tileIdx == null) return;

      addTimelineSlots(tileIdx, message.value);
    },
  );

  // trigger redraw if panning to already fetched data
  const onNothingToFetch = useCallback(() => {
    emitter.emit(drawEventType);
  }, [emitter]);

  /**
   * Skip the redraw when only sending the query early, e.g. before another
   * track's own query (replies follow request order)
   */
  const query = useCallback(
    (
      referenceNs: bigint,
      visibleRange: TsRange,
      worldRange: TsRange,
      redraw = true,
    ) => {
      queryRange(
        calcAbsoluteNsRange(referenceNs, visibleRange),
        calcAbsoluteNsRange(referenceNs, worldRange),
        granularity,
        undefined,
        redraw ? onNothingToFetch : undefined,
      );
    },
    [onNothingToFetch, queryRange],
  );

  const level = useMemo(() => getLevel(granularity, false), [getLevel]);

  /**
   * Whether every in world visible tile has loaded. The server has no slots
   * before the available start, so only the rest of the range needs to load.
   */
  const isVisibleFetched = useCallback(
    (referenceNs: bigint, visibleRange: TsRange, worldRange: TsRange) => {
      const [startNs, endNs] = getVisibleWorldRangeNs(
        referenceNs,
        visibleRange,
        worldRange,
      );
      const availableStartNs = level.getAvailableStartNs?.();
      const fetchStartNs =
        availableStartNs === undefined
          ? startNs
          : bigIntMax(startNs, availableStartNs);
      return (
        fetchStartNs >= endNs || level.isRangeFetched([fetchStartNs, endNs])
      );
    },
    [level],
  );

  return { query, isVisibleFetched };
}
