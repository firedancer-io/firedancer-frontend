import { useAtomValue } from "jotai";
import RowSeparator from "../../../components/RowSeparator";
import { headerSkippedSlotBorderColor } from "../../../colors";
import ReplayCursorTooltip, {
  TooltipHeader,
  TooltipRow,
  CursorTimestampRow,
} from "../Tooltip";
import { formatSol, formatTooltipTime, sumLamports } from "../Tooltip/utils";
import { useSlotQueryPublish } from "../../../hooks/useSlotQuery";
import { useSlotInfo } from "../../../hooks/useSlotInfo";
import { useSlotTransactions } from "../tileStates/useSlotTransactions";
import { hoveredSlotInfoAtom, referenceNsAtom } from "../atoms";
import { calcAbsoluteNs } from "../utils";
import type { SlotInfo } from "./nonAggAtoms";
import { useSlotLevel } from "./useSlotLevel";
import styles from "./replaySlotTooltip.module.css";
import type { SlotLevel } from "../../../api/types";

const levelLabels: Record<SlotLevel, string> = {
  incomplete: "Incomplete",
  completed: "Completed",
  notarized: "Notarized",
  skip_notarized: "Skip Notarized",
  rooted: "Finalized",
  skipped: "Skipped",
};

/**
 * General slot info tooltip
 */
export default function ReplaySlotTooltip() {
  const slotInfo = useAtomValue(hoveredSlotInfoAtom);
  const referenceNs = useAtomValue(referenceNsAtom);
  // without a reference ts the slot's timeline can't be anchored
  if (slotInfo == null || referenceNs === undefined) return null;

  return (
    <ReplayCursorTooltip>
      <SlotTooltipContent slotInfo={slotInfo} referenceNs={referenceNs} />
    </ReplayCursorTooltip>
  );
}

interface SlotTooltipContentProps {
  slotInfo: SlotInfo;
  referenceNs: bigint;
}

export function SlotTooltipContent({
  slotInfo,
  referenceNs,
}: SlotTooltipContentProps) {
  const {
    slot,
    startMs,
    endMs,
    isSkipped,
    isMine,
    shredCnt,
    txnFees,
    prioFees,
    tips,
  } = slotInfo;

  const slotStartNs = calcAbsoluteNs(referenceNs, startMs);
  const slotEndNs = calcAbsoluteNs(referenceNs, endMs);

  const { name } = useSlotInfo(slot);
  const level = useSlotLevel(slot, isSkipped);
  const transactions = useSlotTransactions(slot, slotStartNs, slotEndNs, 200);

  // only hit the per-slot publish query when a cache couldn't supply the data
  const isMissingData = transactions == null;
  const { publish } = useSlotQueryPublish(isMissingData ? slot : undefined);

  const startTime = formatTooltipTime(slotStartNs);

  const durationMs = Math.round(endMs - startMs);

  const feesLamports = sumLamports(txnFees, prioFees);
  const tipsLamports = tips ?? undefined;
  const incomeLamports = sumLamports(feesLamports, tipsLamports);

  const successCnt = publish?.success_transaction_cnt;
  const failedCnt = publish?.failed_transaction_cnt;
  const totalTxnCount =
    transactions?.totalCount ??
    (successCnt == null && failedCnt == null
      ? undefined
      : (successCnt ?? 0) + (failedCnt ?? 0));
  const failedTxnCount =
    transactions?.failedCount ?? publish?.failed_transaction_cnt ?? undefined;

  return (
    <>
      <TooltipHeader
        color={isSkipped ? headerSkippedSlotBorderColor : undefined}
      >
        Slot {slot}
      </TooltipHeader>

      <RowSeparator />
      <TooltipRow label="Leader" value={isMine ? `You · ${name}` : name} />
      <TooltipRow
        label="Status"
        value={levelLabels[level]}
        valueColorClassName={
          level === "skipped" || level === "skip_notarized"
            ? styles.skipped
            : undefined
        }
      />

      <RowSeparator />
      <TooltipRow label="Started" value={startTime} />
      <TooltipRow label="Duration" value={durationMs} unit="ms" />

      <RowSeparator />
      <TooltipRow label="Shreds" value={shredCnt} />
      <TooltipRow label="Transactions" value={totalTxnCount} />
      <TooltipRow label="Failed" value={failedTxnCount} />

      <RowSeparator />
      <TooltipRow
        label="Income"
        value={formatSol(incomeLamports)}
        unit="SOL"
        valueColorClassName={styles.income}
      />
      <TooltipRow
        label="Fees"
        value={formatSol(feesLamports)}
        unit="SOL"
        valueColorClassName={styles.fees}
      />
      <TooltipRow
        label="Tips"
        value={formatSol(tipsLamports)}
        unit="SOL"
        valueColorClassName={styles.tips}
      />
      <RowSeparator />
      <CursorTimestampRow />
    </>
  );
}
