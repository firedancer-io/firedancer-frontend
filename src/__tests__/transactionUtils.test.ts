import { describe, expect, it } from "vitest";
import type { SlotTransactions } from "../api/types";
import { getTxnState, getTxnStateDurations } from "../transactionUtils";
import { TxnState } from "../features/Overview/SlotPerformance/TransactionBarsCard/consts";

type TxnTimestamps = {
  mbStart: bigint;
  mbEnd: bigint;
  loadStart: bigint;
  checkStart: bigint;
  executeStart: bigint;
  commitStart: bigint;
};

function makeTransactions(txns: TxnTimestamps[]) {
  return {
    start_timestamp_nanos: 0n,
    txn_mb_start_timestamps_nanos: txns.map((t) => t.mbStart),
    txn_mb_end_timestamps_nanos: txns.map((t) => t.mbEnd),
    txn_load_start_timestamps_nanos: txns.map((t) => t.loadStart),
    txn_check_start_timestamps_nanos: txns.map((t) => t.checkStart),
    txn_execute_start_timestamps_nanos: txns.map((t) => t.executeStart),
    txn_commit_start_timestamps_nanos: txns.map((t) => t.commitStart),
  } as unknown as SlotTransactions;
}

describe("getTxnStateDurations", () => {
  it("bounds a non-bundle txn by its microblock", () => {
    const transactions = makeTransactions([
      {
        mbStart: 100n,
        mbEnd: 200n,
        loadStart: 110n,
        checkStart: 120n,
        executeStart: 130n,
        commitStart: 180n,
      },
    ]);

    expect(getTxnStateDurations(transactions, 0, undefined)).toEqual({
      preLoading: 10n,
      loading: 10n,
      validating: 10n,
      execute: 50n,
      postExecute: 20n,
    });
  });

  it("bounds a bundle txn by the next executed txn in the bundle", () => {
    const transactions = makeTransactions([
      {
        mbStart: 100n,
        mbEnd: 300n,
        loadStart: 110n,
        checkStart: 120n,
        executeStart: 130n,
        commitStart: 150n,
      },
      {
        mbStart: 100n,
        mbEnd: 300n,
        loadStart: 160n,
        checkStart: 170n,
        executeStart: 180n,
        commitStart: 250n,
      },
    ]);

    expect(getTxnStateDurations(transactions, 0, [0, 1])).toEqual({
      preLoading: 10n,
      loading: 10n,
      validating: 10n,
      execute: 30n,
      postExecute: 100n,
    });
  });

  it("starts a later bundle txn at its own load start when the previous txn is index 0", () => {
    const transactions = makeTransactions([
      {
        mbStart: 100n,
        mbEnd: 300n,
        loadStart: 110n,
        checkStart: 120n,
        executeStart: 130n,
        commitStart: 150n,
      },
      {
        mbStart: 100n,
        mbEnd: 300n,
        loadStart: 160n,
        checkStart: 170n,
        executeStart: 180n,
        commitStart: 250n,
      },
    ]);

    expect(getTxnStateDurations(transactions, 1, [0, 1])).toEqual({
      preLoading: 0n,
      loading: 10n,
      validating: 10n,
      execute: 70n,
      postExecute: 50n,
    });
  });

  it("ignores a next bundle txn that never executed", () => {
    const transactions = makeTransactions([
      {
        mbStart: 1000n,
        mbEnd: 11484n,
        loadStart: 6326n,
        checkStart: 7953n,
        executeStart: 7953n,
        commitStart: 7953n,
      },
      {
        mbStart: 1000n,
        mbEnd: 11734n,
        loadStart: 1000n,
        checkStart: 1000n,
        executeStart: 1000n,
        commitStart: 1000n,
      },
    ]);

    const durations = getTxnStateDurations(transactions, 0, [0, 1]);
    expect(durations).toEqual({
      preLoading: 5326n,
      loading: 1627n,
      validating: 0n,
      execute: 0n,
      postExecute: 3531n,
    });
  });
});

describe("getTxnState", () => {
  const failedBundle = makeTransactions([
    {
      mbStart: 1000n,
      mbEnd: 11484n,
      loadStart: 6326n,
      checkStart: 7953n,
      executeStart: 7953n,
      commitStart: 9000n,
    },
    {
      mbStart: 1000n,
      mbEnd: 11734n,
      loadStart: 1000n,
      checkStart: 1000n,
      executeStart: 1000n,
      commitStart: 1000n,
    },
  ]);

  it("executes until commit start when the next bundle txn never executed", () => {
    expect(getTxnState(8500, failedBundle, 0, [0, 1])).toBe(TxnState.EXECUTE);
    expect(getTxnState(9500, failedBundle, 0, [0, 1])).toBe(
      TxnState.POST_EXECUTE,
    );
  });
});
