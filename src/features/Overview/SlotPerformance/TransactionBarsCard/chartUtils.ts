import type { SlotTransactions } from "../../../../api/types";
import type uPlot from "uplot";
import { chartBufferMs } from "../../../../transactionUtils";
import { txnBarsUplotIdPrefix } from "./consts";
import { round } from "../../../../mathUtils";

export function getUplotId(bankIdx: number) {
  return `${txnBarsUplotIdPrefix}${bankIdx}`;
}

export function getSlotStateTs(transactions: SlotTransactions, txnIdx: number) {
  if (txnIdx < 0) return;
  if (transactions.txn_mb_start_timestamps_nanos[txnIdx] === undefined) return;

  const startTs = transactions.start_timestamp_nanos;
  const mbStartTs = Number(
    transactions.txn_mb_start_timestamps_nanos[txnIdx] - startTs,
  );
  const loadStartTs = Number(
    transactions.txn_load_start_timestamps_nanos[txnIdx] - startTs,
  );
  const checkStartTs = Number(
    transactions.txn_check_start_timestamps_nanos[txnIdx] - startTs,
  );
  const executeStartTs = Number(
    transactions.txn_execute_start_timestamps_nanos[txnIdx] - startTs,
  );
  const commitStartTs = Number(
    transactions.txn_commit_start_timestamps_nanos[txnIdx] - startTs,
  );
  const mbEndTs = Number(
    transactions.txn_mb_end_timestamps_nanos[txnIdx] - startTs,
  );

  return {
    mbStartTs,
    loadStartTs,
    checkStartTs,
    executeStartTs,
    commitStartTs,
    mbEndTs,
  };
}

export function getChartData(
  transactions: SlotTransactions,
  bankIdx: number,
  maxTs: number,
  filterFunctions?: ((
    transactions: SlotTransactions,
    txnIdx: number,
  ) => boolean)[],
) {
  const tsToTxnIdx: Record<number, number | null> = {};

  for (let txnIdx = 0; txnIdx < transactions.txn_bank_idx.length; txnIdx++) {
    if (transactions.txn_bank_idx[txnIdx] !== bankIdx) continue;
    const stateTs = getSlotStateTs(transactions, txnIdx);
    if (!stateTs) continue;

    const {
      mbStartTs,
      loadStartTs,
      checkStartTs,
      executeStartTs,
      commitStartTs,
      mbEndTs,
    } = stateTs;
    if (tsToTxnIdx[mbStartTs] != null) {
      // load_start is the first phase boundary after mb_start
      if (
        transactions.txn_load_start_timestamps_nanos[txnIdx] <
        transactions.txn_load_start_timestamps_nanos[tsToTxnIdx[mbStartTs]]
      ) {
        tsToTxnIdx[mbStartTs] = txnIdx;
      }
    } else {
      tsToTxnIdx[mbStartTs] = txnIdx;
    }
    tsToTxnIdx[loadStartTs] = txnIdx;
    tsToTxnIdx[checkStartTs] = txnIdx;
    tsToTxnIdx[executeStartTs] = txnIdx;
    tsToTxnIdx[commitStartTs] = txnIdx;
    tsToTxnIdx[mbEndTs] = null;
  }

  const sortedTs = Object.keys(tsToTxnIdx)
    .map((ts) => +ts)
    .sort((a, b) => a - b);

  const res: (number | null | undefined)[][] = [
    [-chartBufferMs],
    [null],
    [null],
  ];

  for (let i = 0; i < sortedTs.length; i++) {
    const ts = sortedTs[i];
    const txnIdx = tsToTxnIdx[ts];

    res[0].push(ts);

    if (
      txnIdx != null &&
      filterFunctions?.length &&
      filterFunctions.some((func) => !func(transactions, txnIdx))
    ) {
      res[1].push(null);
      res[2].push(null);
    } else {
      res[1].push(txnIdx);
      if (txnIdx === null) {
        res[2].push(null);
      } else {
        const mbId = transactions.txn_microblock_id[txnIdx];
        if (
          res[2][res[2].length - 1] === mbId ||
          res[2][res[2].length - 1] === undefined
        ) {
          res[2].push(undefined);
        } else {
          res[2].push(mbId);
        }
      }
    }
  }

  res[0].push(maxTs);
  for (let i = 1; i < res.length; i++) {
    res[i].push(null);
  }

  return res as uPlot.AlignedData;
}

export function getDurationWithUnits(
  value: bigint | number,
  allowNegatives = true,
  maximumFractionDigits = 0,
) {
  const roundFn = (n: number) => round(n, maximumFractionDigits);

  let formatted = Number(value);
  if (!allowNegatives) {
    formatted = Math.abs(formatted);
  }

  if (Math.abs(formatted) < 1_000) {
    return { value: roundFn(formatted), unit: "ns" };
  }

  formatted /= 1_000;
  if (Math.abs(formatted) < 1_000) {
    return { value: roundFn(formatted), unit: "µs" };
  }

  formatted /= 1_000;
  if (Math.abs(formatted) < 100_000) {
    return { value: roundFn(formatted), unit: "ms" };
  }

  formatted /= 1_000;
  if (Math.abs(formatted) < 120) {
    return { value: roundFn(formatted), unit: "s" };
  }

  formatted /= 60;
  if (Math.abs(formatted) < 120) {
    return { value: roundFn(formatted), unit: "m" };
  }

  formatted /= 60;
  return { value: roundFn(formatted), unit: "h" };
}
