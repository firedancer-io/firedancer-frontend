import { useCallback, useEffect, useReducer, useRef } from "react";
import { socketStateAtom } from "./ws/atoms";
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from "jotai";
import type {
  EmaObjectItem,
  FromWorkerMessage,
  HistoryArrayKey,
  KeyedValuesWithHistory,
  WsEntity,
} from "./worker/types";
import { isEmaObjectKey } from "./worker/types";
import { tpsBuffer } from "../features/Overview/TransactionsCard/tpsBuffer";
import { DateTime } from "luxon";
import { useInterval } from "react-use";
import {
  useThrottledCallbackIfVisible,
  useDebouncedCallbackIfVisible,
} from "./useDebounceIfVisible";
import type z from "zod";
import {
  skipRateAtom,
  setSlotResponseAtom,
  epochAtom,
  setSlotStatusAtom,
  updatePeersAtom,
  removePeersAtom,
  addSkippedClusterSlotsAtom,
  currentSlotAtom,
  deleteSkippedClusterSlotAtom,
  addMissedVoteHistoryAtom,
  addMissedVoteSlotAtom,
  deleteMissedVoteSlotAtom,
  resetMissedVoteSlotsAtom,
  deleteSkippedClusterSlotsRangeAtom,
  deleteSlotResponseBoundsAtom,
  deleteSlotStatusBoundsAtom,
  deletePreviousEpochsAtom,
  supermajorityEpochAtom,
  updateSupermajorityOnlinePeersAtom,
  deleteSupermajorityDeltaEntriesAtom,
  resetSupermajorityAtom,
} from "../atoms";
import { shredsAtoms } from "../features/Overview/ShredsProgression/atoms";
import { setDirtySlotOnSkippedChangeAtom } from "../features/Shreds/atoms";
import { xRangeMs } from "../features/Shreds/const";
import { rateLiveWaterfallAtom } from "../features/Overview/SlotPerformance/atoms";
import {
  addTurbineSlotsAtom,
  addRepairSlotsAtom,
  resetRepairSlotsAtom,
  resetTurbineSlotsAtom,
} from "../features/StartupProgress/CatchingUp/atoms";
import { hasMissedVote, slowDateTimeNow } from "../utils";
import {
  versionAtom,
  clusterAtom,
  commitHashAtom,
  identityKeyAtom,
  tilesAtom,
  identityBalanceAtom,
  voteBalanceAtom,
  voteKeyAtom,
  scheduleStrategyAtom,
  startupTimeAtom,
  estimatedSlotDurationAtom,
  estimatedTpsAtom,
  liveNetworkMetricsAtom,
  liveSystemResourcesAtom,
  networkMetricsEmaIngressAtom,
  networkMetricsEmaEgressAtom,
  gossipHealthEmaAtom,
  liveTileMetricsAtom,
  liveTilePrimaryMetricAtom,
  liveTxnWaterfallAtom,
  tileTimerAtom,
  tileTimerHistoryAtom,
  bootProgressAtom,
  voteStateAtom,
  skippedSlotsAtom,
  slotRankingsAtom,
  gossipNetworkStatsAtom,
  gossipPeersSizeAtom,
  gossipPeersRowsUpdateAtom,
  gossipPeersCellUpdateAtom,
  blockEngineAtom,
  completedSlotAtom,
  serverTimeNanosAtom,
  turbineSlotAtom,
  repairSlotAtom,
  resetSlotAtom,
  storageSlotAtom,
  voteSlotAtom,
  rootSlotAtom,
  notarizedSlotAtom,
  liveProgramCacheAtom,
  slotCaughtUpAtom,
  healthAtom,
  accountsStatsAtom,
  voteCommissionAtom,
  finalizedSlotAtom,
} from "./atoms";
import { setStartupTimeAtom } from "../features/Replay/resetReplayState";
import {
  tpsSampleIntervalMs,
  liveNetworkMetricsDebounceMs,
  liveSystemResourcesDebounceMs,
  liveTileMetricsDebounceMs,
  liveMetricsDebounceMs,
  waterfallDebounceMs,
  tileTimerDebounceMs,
  gossipNetworkDebounceMs,
  gossipPeerSizeDebounceMs,
} from "./consts";
import type { peersSchema } from "./entities";
import { BootPhaseEnum } from "./entities";
import type {
  EstimatedSlotDuration,
  EstimatedTps,
  LiveNetworkMetrics,
  TileMetrics,
  LiveTilePrimaryMetric,
  LiveTxnWaterfall,
  GossipNetworkStats,
  GossipPeersSize,
  SlotResponse,
  TurbineSlot,
  RepairSlot,
  Peer,
  PeerRemove,
  SystemLive,
} from "./types";
import { SocketState } from "./ws/types";
import { useServerMessages } from "./ws/utils";
import {
  showStartupProgressAtom,
  bootProgressPhaseAtom,
} from "../features/StartupProgress/atoms";

const store = getDefaultStore();

export function useSetAtomWsData() {
  const setSocketState = useSetAtom(socketStateAtom);

  const updateAtoms = useUpdateAtoms();

  const setNetworkMetricsEmaIngress = useSetAtom(networkMetricsEmaIngressAtom);
  const setNetworkMetricsEmaEgress = useSetAtom(networkMetricsEmaEgressAtom);
  const setTileTimerHistory = useSetAtom(tileTimerHistoryAtom);
  const setGossipHealthEma = useSetAtom(gossipHealthEmaAtom);

  const updateEmaHistoryObject = useCallback(
    (item: EmaObjectItem<Record<string, number>, string>) => {
      if (isEmaObjectKey(item, "gossipHealth")) {
        setGossipHealthEma({ value: item.value, history: item.history });
      }
    },
    [setGossipHealthEma],
  );

  const updateHistoryArray = useCallback(
    ({
      key,
      values,
      history,
      deltaOnly,
    }: KeyedValuesWithHistory<HistoryArrayKey>) => {
      switch (key) {
        case "tileTimers":
          setTileTimerHistory({ values, history });
          break;
        case "liveNetworkMetricsIngress":
          setNetworkMetricsEmaIngress({ values, history });
          break;
        case "liveNetworkMetricsEgress":
          setNetworkMetricsEmaEgress({ values, history });
          break;
        case "tps":
          tpsBuffer.update(history, deltaOnly);
          break;
      }
    },
    [
      setNetworkMetricsEmaEgress,
      setNetworkMetricsEmaIngress,
      setTileTimerHistory,
    ],
  );

  const onMessage = useCallback(
    (msg: FromWorkerMessage) => {
      switch (msg.type) {
        case "connected":
          setSocketState(SocketState.Connected);
          break;
        case "connecting":
          setSocketState(SocketState.Connecting);
          break;
        case "disconnected":
          setSocketState(SocketState.Disconnected);
          break;
        case "kvb":
          for (const item of msg.items) {
            updateAtoms(item);
          }
          break;
        case "kv":
          updateAtoms(msg);
          break;
        case "error":
          // currently unused here, handled in component
          break;
        // currently unused, would map to EmaCache object
        case "ema":
          break;
        // currently unused, would map to KeyedValuesWithHistory
        case "emaHistoryArray":
          break;
        case "historyArray":
          for (const item of msg.items) {
            updateHistoryArray(item);
          }
          break;
        case "emaHistoryObject":
          for (const item of msg.items) {
            updateEmaHistoryObject(item);
          }
          break;
      }
    },
    [setSocketState, updateAtoms, updateHistoryArray, updateEmaHistoryObject],
  );

  useServerMessages(onMessage);
}

function useUpdateAtoms() {
  const setVersion = useSetAtom(versionAtom);
  const setCluster = useSetAtom(clusterAtom);
  const setCommitHash = useSetAtom(commitHashAtom);
  const setIdentityKey = useSetAtom(identityKeyAtom);
  const setVoteKey = useSetAtom(voteKeyAtom);

  const setTiles = useSetAtom(tilesAtom);

  const setIdentityBalance = useSetAtom(identityBalanceAtom);
  const setVoteCommission = useSetAtom(voteCommissionAtom);
  const setVoteBalance = useSetAtom(voteBalanceAtom);
  const setScheduleStrategy = useSetAtom(scheduleStrategyAtom);

  const startupTime = useAtomValue(startupTimeAtom);
  const setStartupTime = useSetAtom(setStartupTimeAtom);

  const [slotDurationDbMs, updateSlotDurationDbMs] = useReducer(() => {
    const uptimeDuration =
      startupTime !== undefined
        ? slowDateTimeNow.diff(
            DateTime.fromMillis(
              Math.floor(Number(startupTime.startupTimeNanos) / 1_000_000),
            ),
          )
        : undefined;

    const uptimeMins =
      uptimeDuration !== undefined ? uptimeDuration.as("minutes") : undefined;
    return uptimeMins !== undefined && uptimeMins > 5 ? 1_000 * 60 : 1_000;
  }, 1_000);

  useInterval(updateSlotDurationDbMs, 1_000);

  const setEstimatedSlotDuration = useSetAtom(estimatedSlotDurationAtom);
  const setDbEstimatedSlotDuration = useThrottledCallbackIfVisible(
    (value?: EstimatedSlotDuration) => setEstimatedSlotDuration(value),
    slotDurationDbMs,
  );

  const setEstimatedTps = useSetAtom(estimatedTpsAtom);
  const setDbEstimatedTps = useThrottledCallbackIfVisible(
    (value?: EstimatedTps) => {
      setEstimatedTps(value);
    },
    tpsSampleIntervalMs,
  );

  const setLiveNetworkMetrics = useSetAtom(liveNetworkMetricsAtom);
  const setDbLiveNetworkMetrics = useThrottledCallbackIfVisible(
    (value?: LiveNetworkMetrics) => {
      setLiveNetworkMetrics(value);
    },
    liveNetworkMetricsDebounceMs,
  );

  const setLiveSystemResources = useSetAtom(liveSystemResourcesAtom);
  const setDbLiveSystemResources = useThrottledCallbackIfVisible(
    (value?: SystemLive) => {
      setLiveSystemResources(value);
    },
    liveSystemResourcesDebounceMs,
  );

  const setLiveTileMetrics = useSetAtom(liveTileMetricsAtom);
  const setDbLiveTileMetrics = useThrottledCallbackIfVisible(
    (value?: TileMetrics) => {
      setLiveTileMetrics(value);
    },
    liveTileMetricsDebounceMs,
  );

  const setLivePrimaryMetrics = useSetAtom(liveTilePrimaryMetricAtom);
  const setDbLivePrimaryMetrics = useThrottledCallbackIfVisible(
    (value?: LiveTilePrimaryMetric) => {
      setLivePrimaryMetrics(value);
    },
    liveMetricsDebounceMs,
  );

  const setRateLiveTxnWaterfall = useSetAtom(rateLiveWaterfallAtom);
  const setLiveTxnWaterfall = useSetAtom(liveTxnWaterfallAtom);
  const setDbLiveTxnWaterfall = useThrottledCallbackIfVisible(
    (value?: LiveTxnWaterfall) => {
      setLiveTxnWaterfall(value);
      setRateLiveTxnWaterfall(value?.waterfall);
    },
    waterfallDebounceMs,
  );

  const setTileTimer = useSetAtom(tileTimerAtom);
  const setDbTileTimer = useThrottledCallbackIfVisible((value?: number[]) => {
    setTileTimer(value);
  }, tileTimerDebounceMs);

  const setBootProgress = useSetAtom(bootProgressAtom);

  const setSupermajorityEpoch = useSetAtom(supermajorityEpochAtom);

  const setVoteState = useSetAtom(voteStateAtom);
  const setSkipRate = useSetAtom(skipRateAtom);

  const setSkippedSlots = useSetAtom(skippedSlotsAtom);
  const setSlotResponse = useSetAtom(setSlotResponseAtom);
  const setSlotRankings = useSetAtom(slotRankingsAtom);

  const [epoch, setEpoch] = useAtom(epochAtom);

  const setSlotStatus = useSetAtom(setSlotStatusAtom);

  const setGossipNetworkStats = useSetAtom(gossipNetworkStatsAtom);
  const setDbGossipNetworkStats = useThrottledCallbackIfVisible(
    (value?: GossipNetworkStats) => {
      setGossipNetworkStats(value);
    },
    gossipNetworkDebounceMs,
  );

  const setGossipPeersSize = useSetAtom(gossipPeersSizeAtom);
  const setDbGossipPeersSize = useThrottledCallbackIfVisible(
    (value?: GossipPeersSize) => {
      setGossipPeersSize(value);
    },
    gossipPeerSizeDebounceMs,
  );
  const setGossipPeersRows = useSetAtom(gossipPeersRowsUpdateAtom);
  const setGossipPeersCells = useSetAtom(gossipPeersCellUpdateAtom);

  const updatePeers = useSetAtom(updatePeersAtom);
  const removePeers = useSetAtom(removePeersAtom);

  const setBlockEngine = useSetAtom(blockEngineAtom);

  const setCompletedSlot = useSetAtom(completedSlotAtom);
  const setCurrentSlot = useSetAtom(currentSlotAtom);
  const setServerTimeNanos = useSetAtom(serverTimeNanosAtom);

  const addSkippedClusterSlots = useSetAtom(addSkippedClusterSlotsAtom);
  const deleteSkippedClusterSlot = useSetAtom(deleteSkippedClusterSlotAtom);
  const setDirtySlotOnSkippedChange = useSetAtom(
    setDirtySlotOnSkippedChangeAtom,
  );

  const addMissedVoteSlot = useSetAtom(addMissedVoteSlotAtom);
  const deleteMissedVoteSlot = useSetAtom(deleteMissedVoteSlotAtom);
  const addMissedVoteHistory = useSetAtom(addMissedVoteHistoryAtom);

  const handleSlotUpdate = useCallback(
    (value: SlotResponse) => {
      setSlotStatus(value.publish.slot, value.publish.level);

      const slot = value.publish.slot;
      setDirtySlotOnSkippedChange(slot, value.publish.skipped);

      if (value.publish.skipped) {
        addSkippedClusterSlots([slot]);
      } else {
        deleteSkippedClusterSlot(slot);
      }

      if (hasMissedVote(value.publish)) {
        addMissedVoteSlot(value.publish.slot);
      } else {
        deleteMissedVoteSlot(value.publish.slot);
      }

      if (value.publish.mine) {
        if (value.publish.skipped) {
          setSkippedSlots((prev) =>
            [
              ...(prev ?? []).filter((slot) => slot !== value.publish.slot),
              value.publish.slot,
            ].sort(),
          );
        } else {
          setSkippedSlots((prev) => {
            if (prev?.some((slot) => slot === value.publish.slot)) {
              return prev?.filter((slot) => slot !== value.publish.slot);
            } else {
              return prev;
            }
          });
        }
      }
    },
    [
      addMissedVoteSlot,
      addSkippedClusterSlots,
      deleteMissedVoteSlot,
      deleteSkippedClusterSlot,
      setDirtySlotOnSkippedChange,
      setSkippedSlots,
      setSlotStatus,
    ],
  );

  const setTurbineSlot = useSetAtom(turbineSlotAtom);
  const addTurbineSlots = useSetAtom(addTurbineSlotsAtom);
  const addTurbineSlot = useCallback(
    (slot: TurbineSlot) => {
      setTurbineSlot(slot);
      if (slot == null) return;
      addTurbineSlots([slot]);
    },
    [addTurbineSlots, setTurbineSlot],
  );

  const setRepairSlot = useSetAtom(repairSlotAtom);
  const addRepairSlots = useSetAtom(addRepairSlotsAtom);
  const addRepairSlot = useCallback(
    (slot: RepairSlot) => {
      setRepairSlot(slot);
      if (slot == null) return;
      addRepairSlots([slot]);
    },
    [addRepairSlots, setRepairSlot],
  );

  const setResetSlot = useSetAtom(resetSlotAtom);
  const setStorageSlot = useSetAtom(storageSlotAtom);
  const setVoteSlot = useSetAtom(voteSlotAtom);
  const setRootSlot = useSetAtom(rootSlotAtom);
  const setNotarizedSlot = useSetAtom(notarizedSlotAtom);
  const setFinalizedSlot = useSetAtom(finalizedSlotAtom);
  const setSlotCaughtUp = useSetAtom(slotCaughtUpAtom);

  const addLiveShreds = useSetAtom(shredsAtoms.addShredEvents);

  const setLiveProgramCache = useSetAtom(liveProgramCacheAtom);

  const setHealth = useSetAtom(healthAtom);

  const setAccountsStats = useSetAtom(accountsStatsAtom);

  const peersBuffer = useRef(new Map<string, Peer>());
  const removePeersBuffer = useRef(new Map<string, PeerRemove>());

  const dbFlushBuffer = useDebouncedCallbackIfVisible(
    () => {
      updatePeers([...peersBuffer.current.values()]);
      removePeers([...removePeersBuffer.current.values()]);
      peersBuffer.current.clear();
      removePeersBuffer.current.clear();
    },
    1_000,
    { maxWait: 1_000 },
  );

  const addToPeersBuffer = useCallback(
    (value: z.infer<typeof peersSchema>["value"]) => {
      if (value.add) {
        for (const add of value.add) {
          peersBuffer.current.set(add.identity_pubkey, add);
          removePeersBuffer.current.delete(add.identity_pubkey);
        }
      }
      if (value.update) {
        for (const update of value.update) {
          peersBuffer.current.set(update.identity_pubkey, update);
        }
      }
      if (value.remove) {
        for (const remove of value.remove) {
          peersBuffer.current.delete(remove.identity_pubkey);
          removePeersBuffer.current.set(remove.identity_pubkey, remove);
        }
      }

      // only triggers when document is visible
      dbFlushBuffer();
    },
    [dbFlushBuffer],
  );

  const updateSupermajorityOnlinePeers = useSetAtom(
    updateSupermajorityOnlinePeersAtom,
  );
  const supermajorityPeersBuffers = useRef({
    toAdd: new Set<string>(),
    toRemove: new Set<string>(),
  });

  const dbFlushSupermajorityPeersBuffers = useDebouncedCallbackIfVisible(
    () => {
      updateSupermajorityOnlinePeers(
        [...supermajorityPeersBuffers.current.toAdd],
        [...supermajorityPeersBuffers.current.toRemove],
      );
      supermajorityPeersBuffers.current.toAdd.clear();
      supermajorityPeersBuffers.current.toRemove.clear();
    },
    1_000,
    { maxWait: 1_000 },
  );

  const addToSupermajorityPeersBuffers = useCallback(
    (isAdd: boolean, peers: string[]) => {
      if (isAdd) {
        for (const peer of peers) {
          supermajorityPeersBuffers.current.toAdd.add(peer);
          supermajorityPeersBuffers.current.toRemove.delete(peer);
        }
      } else {
        for (const peer of peers) {
          supermajorityPeersBuffers.current.toAdd.delete(peer);
          supermajorityPeersBuffers.current.toRemove.add(peer);
        }
      }

      // only triggers when document is visible
      dbFlushSupermajorityPeersBuffers();
    },
    [dbFlushSupermajorityPeersBuffers],
  );

  const updateAtoms = useCallback(
    (item: WsEntity) => {
      const { topic, key, value } = item;
      switch (topic) {
        case "summary":
          switch (key) {
            case "version": {
              setVersion(value);
              break;
            }
            case "cluster": {
              setCluster(value);
              break;
            }
            case "commit_hash": {
              setCommitHash(value);
              break;
            }
            case "identity_key": {
              setIdentityKey(value);
              break;
            }
            case "vote_key": {
              setVoteKey(value);
              break;
            }
            case "vote_commission": {
              setVoteCommission(value);
              break;
            }
            case "vote_balance": {
              setVoteBalance(value);
              break;
            }
            case "startup_time_nanos": {
              setStartupTime(value);
              break;
            }
            case "tiles": {
              setTiles(value);
              break;
            }
            case "schedule_strategy": {
              setScheduleStrategy(value);
              break;
            }
            case "identity_balance": {
              setIdentityBalance(value);
              break;
            }
            case "estimated_slot_duration_nanos": {
              setDbEstimatedSlotDuration(value);
              break;
            }
            case "estimated_tps": {
              setDbEstimatedTps(value);
              break;
            }
            case "live_tile_primary_metric": {
              setDbLivePrimaryMetrics(value);
              break;
            }
            case "live_txn_waterfall": {
              setDbLiveTxnWaterfall(value);
              break;
            }
            case "live_tile_timers": {
              setDbTileTimer(value);
              break;
            }
            case "boot_progress": {
              setBootProgress(value);
              break;
            }
            case "vote_state": {
              setVoteState(value);
              break;
            }
            case "skip_rate": {
              setSkipRate(value);
              break;
            }
            case "completed_slot": {
              setCompletedSlot(value);
              setCurrentSlot(value + 1);
              break;
            }
            case "turbine_slot": {
              addTurbineSlot(value);
              break;
            }
            case "repair_slot": {
              addRepairSlot(value);
              break;
            }
            case "reset_slot": {
              setResetSlot(value);
              break;
            }
            case "storage_slot": {
              setStorageSlot(value);
              break;
            }
            case "vote_slot": {
              setVoteSlot(value);
              break;
            }
            case "root_slot": {
              setRootSlot(value);
              break;
            }
            case "notarized_slot": {
              setNotarizedSlot(value);
              break;
            }
            case "finalized_slot": {
              setFinalizedSlot(value);
              break;
            }
            case "slot_caught_up":
              setSlotCaughtUp(value);
              break;
            case "catch_up_history": {
              addTurbineSlots(value.turbine);
              addRepairSlots(value.repair);
              break;
            }
            case "server_time_nanos": {
              setServerTimeNanos(value);
              break;
            }
            case "live_network_metrics": {
              setDbLiveNetworkMetrics(value);
              break;
            }
            case "live_system_resources": {
              setDbLiveSystemResources(value);
              break;
            }
            case "live_tile_metrics":
              setDbLiveTileMetrics(value);
              break;
            case "live_program_cache":
              setLiveProgramCache(value);
              break;
            case "health":
              setHealth(value);
              break;
            case "tps_history":
            case "estimated_slot":
            case "ping":
            case "active_fork_count":
            case "is_alpenglow":
              break;
          }
          break;
        case "epoch":
          switch (key) {
            case "new":
              setEpoch(value);
              break;
          }
          break;
        case "gossip":
          switch (key) {
            case "network_stats": {
              setDbGossipNetworkStats(value);
              break;
            }
            case "peers_size_update": {
              setDbGossipPeersSize(value);
              break;
            }
            case "query_scroll":
            case "query_sort": {
              setGossipPeersRows(value);
              break;
            }
            case "view_update": {
              setGossipPeersCells(value);
              break;
            }
          }
          break;
        case "peers":
          addToPeersBuffer(value);
          break;
        case "slot":
          switch (key) {
            case "skipped_history": {
              setSkippedSlots(value.sort());
              break;
            }
            case "skipped_history_cluster": {
              addSkippedClusterSlots(value);
              break;
            }
            case "update":
            case "query":
            case "query_detailed":
            case "query_transactions": {
              if (value) {
                setSlotResponse(value);
                handleSlotUpdate(value);
              }
              break;
            }
            case "query_rankings": {
              setSlotRankings(value);
              break;
            }
            case "live_shreds": {
              addLiveShreds(value);
              break;
            }
            case "missed_vote_history": {
              addMissedVoteHistory(value);
              break;
            }
          }
          break;
        case "block_engine": {
          switch (key) {
            case "update": {
              setBlockEngine(value);
              break;
            }
          }
          break;
        }
        case "timeline": {
          switch (key) {
            case "query_shreds":
            case "query_agg_shreds":
            case "query_agg_cpu":
            case "query_agg_revenue":
            case "query_agg_slots":
            case "query_slots":
            case "query_events":
            case "query_txn_meta":
            case "query_tile_states":
            case "query_agg_tile_states":
            case "query_votes":
            case "query_agg_votes": {
              // listen in component
              break;
            }
          }
          break;
        }
        case "wait_for_supermajority": {
          switch (key) {
            case "stakes": {
              setSupermajorityEpoch(value);
              break;
            }
            case "peer_add": {
              addToSupermajorityPeersBuffers(true, value);
              break;
            }
            case "peer_remove": {
              addToSupermajorityPeersBuffers(false, value);
              break;
            }
          }
          break;
        }
        case "accounts": {
          switch (key) {
            case "stats": {
              setAccountsStats(value);
              break;
            }
          }
          break;
        }
      }
    },
    [
      addToPeersBuffer,
      setSlotCaughtUp,
      setDbLiveTileMetrics,
      setLiveProgramCache,
      setHealth,
      setVersion,
      setCluster,
      setCommitHash,
      setIdentityKey,
      setVoteKey,
      setVoteCommission,
      setVoteBalance,
      setStartupTime,
      setTiles,
      setScheduleStrategy,
      setIdentityBalance,
      setDbEstimatedSlotDuration,
      setDbEstimatedTps,
      setDbLivePrimaryMetrics,
      setDbLiveTxnWaterfall,
      setDbTileTimer,
      setBootProgress,
      setVoteState,
      setSkipRate,
      setCompletedSlot,
      setCurrentSlot,
      addTurbineSlot,
      addRepairSlot,
      setResetSlot,
      setStorageSlot,
      setVoteSlot,
      setRootSlot,
      setNotarizedSlot,
      setFinalizedSlot,
      addTurbineSlots,
      addRepairSlots,
      setServerTimeNanos,
      setDbLiveNetworkMetrics,
      setDbLiveSystemResources,
      setEpoch,
      setDbGossipNetworkStats,
      setDbGossipPeersSize,
      setGossipPeersRows,
      setGossipPeersCells,
      setSkippedSlots,
      addSkippedClusterSlots,
      setSlotResponse,
      handleSlotUpdate,
      setSlotRankings,
      addLiveShreds,
      addMissedVoteHistory,
      setBlockEngine,
      setSupermajorityEpoch,
      addToSupermajorityPeersBuffers,
      setAccountsStats,
    ],
  );

  const deleteSlotStatusBounds = useSetAtom(deleteSlotStatusBoundsAtom);
  const deleteSlotResponseBounds = useSetAtom(deleteSlotResponseBoundsAtom);
  const deleteSkippedClusterSlotsRange = useSetAtom(
    deleteSkippedClusterSlotsRangeAtom,
  );
  const deletePreviousEpochs = useSetAtom(deletePreviousEpochsAtom);

  useInterval(() => {
    deleteSlotStatusBounds();
    deleteSlotResponseBounds();

    if (epoch) {
      setSkippedSlots((prev) => {
        return prev?.filter(
          (slot) => slot >= epoch.start_slot && slot <= epoch.end_slot,
        );
      });
    }
  }, 5_000);

  useEffect(() => {
    if (!epoch) return;
    deleteSkippedClusterSlotsRange(epoch.start_slot, epoch.end_slot);
    deletePreviousEpochs(epoch.epoch);
  }, [deleteSkippedClusterSlotsRange, deletePreviousEpochs, epoch]);

  const isStartup = useAtomValue(showStartupProgressAtom);
  const isSocketDisconnected =
    useAtomValue(socketStateAtom) === SocketState.Disconnected;

  const deleteLiveShreds = useSetAtom(shredsAtoms.deleteSlots);

  useEffect(() => {
    if (isSocketDisconnected) {
      deleteLiveShreds(isSocketDisconnected, isStartup);
    }
  }, [deleteLiveShreds, isSocketDisconnected, isStartup]);

  const resetTurbineSlots = useSetAtom(resetTurbineSlotsAtom);
  const resetRepairSlots = useSetAtom(resetRepairSlotsAtom);
  useEffect(() => {
    if (!isStartup) {
      resetTurbineSlots();
      resetRepairSlots();
    }
  }, [isStartup, resetRepairSlots, resetTurbineSlots]);

  useInterval(
    () => {
      deleteLiveShreds(isSocketDisconnected, isStartup);
    },
    isStartup ? 1_000 : xRangeMs / 4,
  );

  const deleteSupermajorityDeltaEntries = useSetAtom(
    deleteSupermajorityDeltaEntriesAtom,
  );
  const resetSupermajority = useSetAtom(resetSupermajorityAtom);
  const bootPhase = useAtomValue(bootProgressPhaseAtom);

  useEffect(() => {
    if (isSocketDisconnected) {
      dbFlushSupermajorityPeersBuffers.cancel();
      supermajorityPeersBuffers.current.toAdd.clear();
      supermajorityPeersBuffers.current.toRemove.clear();
      resetSupermajority();
    }
  }, [
    dbFlushSupermajorityPeersBuffers,
    isSocketDisconnected,
    resetSupermajority,
  ]);

  const resetMissedVoteSlots = useSetAtom(resetMissedVoteSlotsAtom);
  // subscribed so the reset can't run after and wipe the new connection's history
  useEffect(
    () =>
      store.sub(socketStateAtom, () => {
        if (store.get(socketStateAtom) === SocketState.Connected) {
          resetMissedVoteSlots();
        }
      }),
    [resetMissedVoteSlots],
  );

  useInterval(
    deleteSupermajorityDeltaEntries,
    bootPhase === BootPhaseEnum.waiting_for_supermajority ? 1_000 : null,
  );

  return updateAtoms;
}
