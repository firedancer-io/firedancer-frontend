import { max } from "./mathUtils";
import type { SlotTransactions } from "./api/types";
import { TxnState } from "./features/Overview/SlotPerformance/TransactionBarsCard/consts";

export const chartBufferMs = 2_000_000;

export function getMaxTs(
  transactions: SlotTransactions,
  includeBuffer: boolean = false,
) {
  if (!transactions) return 0;

  const txnTs = transactions.txn_mb_end_timestamps_nanos.map((ts) =>
    Number(ts - transactions.start_timestamp_nanos),
  );
  txnTs.push(
    Number(
      transactions.target_end_timestamp_nanos -
        transactions.start_timestamp_nanos,
    ),
  );
  const maxTxnTs = max(txnTs) ?? 0;
  return includeBuffer ? maxTxnTs + chartBufferMs : maxTxnTs;
}

/**
 * Returns the next txn in the same bundle, or undefined if the txn is not in a
 * bundle, is the last txn of its bundle, or the next txn never executed.
 */
function getNextExecutedBundleTxnIdx(
  transactions: SlotTransactions,
  txnIdx: number,
  bundleTxnIdxs: number[] | undefined,
) {
  if (!bundleTxnIdxs) return;

  const bundleIdx = bundleTxnIdxs.indexOf(txnIdx);
  if (bundleIdx === -1) return;

  const nextTxnIdx = bundleTxnIdxs[bundleIdx + 1];
  if (nextTxnIdx === undefined) return;

  // unexecuted txn timestamps collapse to the microblock start
  const nextTxnNeverExecuted =
    transactions.txn_load_start_timestamps_nanos[nextTxnIdx] <
    transactions.txn_execute_start_timestamps_nanos[txnIdx];
  if (nextTxnNeverExecuted) return;

  return nextTxnIdx;
}

function getTxnExecuteEndTs(
  transactions: SlotTransactions,
  txnIdx: number,
  nextBundleTxnIdx: number | undefined,
) {
  return nextBundleTxnIdx === undefined
    ? transactions.txn_commit_start_timestamps_nanos[txnIdx]
    : transactions.txn_load_start_timestamps_nanos[nextBundleTxnIdx];
}

export function getTxnStateDurations(
  transactions: SlotTransactions,
  txnIdx: number,
  bundleTxnIdxs: number[] | undefined,
) {
  if (txnIdx < 0)
    return {
      preLoading: 0n,
      validating: 0n,
      loading: 0n,
      execute: 0n,
      postExecute: 0n,
    };
  // Chronological order:
  //   load_start < check_start < execute_start < commit_start
  //
  // There are 5 phases:
  //   Pre-Loading, Loading, Validating, Execute, Post-Execute
  const loadStart = transactions.txn_load_start_timestamps_nanos[txnIdx];
  const checkStart = transactions.txn_check_start_timestamps_nanos[txnIdx];
  const executeStart = transactions.txn_execute_start_timestamps_nanos[txnIdx];
  const commitStart = transactions.txn_commit_start_timestamps_nanos[txnIdx];

  const hasPrevBundleTxn =
    bundleTxnIdxs !== undefined && bundleTxnIdxs.indexOf(txnIdx) > 0;
  const preLoading = hasPrevBundleTxn
    ? 0n
    : loadStart - transactions.txn_mb_start_timestamps_nanos[txnIdx];
  const loading = checkStart - loadStart;
  const validating = executeStart - checkStart;

  const nextTxnIdx = getNextExecutedBundleTxnIdx(
    transactions,
    txnIdx,
    bundleTxnIdxs,
  );
  const execute =
    getTxnExecuteEndTs(transactions, txnIdx, nextTxnIdx) - executeStart;
  const postExecute =
    nextTxnIdx === undefined
      ? // non-bundle txn or last executed txn in bundle
        transactions.txn_mb_end_timestamps_nanos[txnIdx] - commitStart
      : // bundle txn followed by another executed txn in bundle
        transactions.txn_commit_start_timestamps_nanos[nextTxnIdx] -
        commitStart;

  return {
    preLoading,
    validating,
    loading,
    execute,
    postExecute,
  };
}

export function getTxnState(
  ts: number,
  transactions: SlotTransactions,
  txnIdx: number,
  bundleTxnIdxs: number[] | undefined,
): TxnState {
  // Helper function to calculate relative timestamp
  const relativeTime = (timestamp: bigint): number => {
    return Number(timestamp - transactions.start_timestamp_nanos);
  };

  // Check transaction stages in chronological order:
  //   load_start < check_start < execute_start   (Pre-Loading, Loading, Validate)
  if (ts < relativeTime(transactions.txn_load_start_timestamps_nanos[txnIdx])) {
    return TxnState.PRELOADING;
  }
  if (
    ts < relativeTime(transactions.txn_check_start_timestamps_nanos[txnIdx])
  ) {
    return TxnState.LOADING;
  }
  if (
    ts < relativeTime(transactions.txn_execute_start_timestamps_nanos[txnIdx])
  ) {
    return TxnState.VALIDATE;
  }

  const nextTxnIdx = getNextExecutedBundleTxnIdx(
    transactions,
    txnIdx,
    bundleTxnIdxs,
  );
  if (ts < relativeTime(getTxnExecuteEndTs(transactions, txnIdx, nextTxnIdx))) {
    return TxnState.EXECUTE;
  }

  return TxnState.POST_EXECUTE;
}
