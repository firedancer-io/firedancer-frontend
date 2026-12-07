import {
  transactionDefaultColor,
  transactionExecuteColor,
  transactionExecuteTextColor,
  transactionLoadingColor,
  transactionLoadingTextColor,
  transactionPostExecuteColor,
  transactionPostExecuteTextColor,
  transactionPreloadingColor,
  transactionPreloadingTextColor,
  transactionValidateColor,
} from "../../../../colors";

export const enum TxnState {
  DEFAULT = "All",
  PRELOADING = "Pre-Loading",
  LOADING = "Loading",
  VALIDATE = "Validate",
  EXECUTE = "Execute",
  POST_EXECUTE = "Post-Execute",
}

export const stateColors = {
  [TxnState.DEFAULT]: transactionDefaultColor,
  [TxnState.PRELOADING]: transactionPreloadingColor,
  [TxnState.LOADING]: transactionLoadingColor,
  [TxnState.VALIDATE]: transactionValidateColor,
  [TxnState.EXECUTE]: transactionExecuteColor,
  [TxnState.POST_EXECUTE]: transactionPostExecuteColor,
};

export const stateTextColors = {
  [TxnState.DEFAULT]: transactionDefaultColor,
  [TxnState.PRELOADING]: transactionPreloadingTextColor,
  [TxnState.LOADING]: transactionLoadingTextColor,
  [TxnState.VALIDATE]: transactionValidateColor,
  [TxnState.EXECUTE]: transactionExecuteTextColor,
  [TxnState.POST_EXECUTE]: transactionPostExecuteTextColor,
};

export const enum FilterEnum {
  ERROR,
  MICROBLOCK,
  BUNDLE,
  LANDED,
  SIMPLE,
  FEES,
  TIPS,
  CUS_CONSUMED,
  CUS_REQUESTED,
  INCOME_CUS,
}

export const txnBarsUplotIdPrefix = "bank-";

export const revenueLogBase = 1.7;

/** Buffer of the canvas past the axes of the chart to prevent the first and last tick labels from being cut off */
export const barChartXBuffer = 20;
export const barChartAxisSize = 40;
export const barChartMinRowHeight = 30;
export const barChartMaxHeight = 130;
