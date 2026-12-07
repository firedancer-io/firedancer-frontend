import { useAtomValue } from "jotai";
import RowSeparator from "../../../components/RowSeparator";
import { targetSlotMsAtom } from "../../../atoms";
import {
  votesColor,
  votesNotarColor,
  votesSkippedColor,
} from "../../../colors";
import ReplayCursorTooltip, {
  CursorTimestampRow,
  SlotLeaderRow,
  TooltipHeader,
  TooltipRow,
} from "../Tooltip";
import { hoveredVotesAtom } from "../atoms";
import { formatSignedMs } from "../Tooltip/utils";
import { slotVotesAtom } from "./atoms";
import {
  CertKind,
  VoteKind,
  latencyLineColors,
  latencyLineLabels,
  ownVoteLabels,
  voteLineColors,
  type VoteLine,
} from "./consts";
import { getCertTs, getSlotStartTs } from "./latency";

const certRows: { cert: CertKind; label: string; color: string }[] = [
  {
    cert: CertKind.Notar,
    label: latencyLineLabels.notarized,
    color: latencyLineColors.notarized,
  },
  {
    cert: CertKind.NotarFallback,
    label: "Notarized + fallback (60%)",
    color: votesNotarColor,
  },
  {
    cert: CertKind.FastFinalize,
    label: latencyLineLabels.fast,
    color: latencyLineColors.fast,
  },
  {
    cert: CertKind.Finalize,
    label: latencyLineLabels.slow,
    color: latencyLineColors.slow,
  },
  {
    cert: CertKind.Skip,
    label: "Skipped (60%)",
    color: votesSkippedColor,
  },
];

// tooltip row order
const ownVoteRows: { kind: VoteKind; color: string }[] = [
  { kind: VoteKind.Notar, color: votesNotarColor },
  { kind: VoteKind.NotarFallback, color: votesNotarColor },
  { kind: VoteKind.Skip, color: votesSkippedColor },
  { kind: VoteKind.SkipFallback, color: votesSkippedColor },
  { kind: VoteKind.Finalize, color: votesColor },
];

const stakeRows: { line: VoteLine; label: string }[] = [
  { line: "notar", label: "Voted to notarize" },
  { line: "notarFallback", label: "Voted to notarize + fallback" },
  { line: "skip", label: "Voted to skip + fallback" },
  { line: "finalize", label: "Voted to finalize" },
];

function formatStakePct(frac: number) {
  const pct = frac * 100;
  if (pct >= 1) return String(Math.round(pct));
  return pct >= 0.1 ? pct.toFixed(1) : "<0.1";
}

function formatOffsetMs(ts: number | undefined, startTs: number | undefined) {
  if (ts === undefined || startTs === undefined) return;
  return formatSignedMs(ts - startTs);
}

export default function VotesTooltip() {
  const hovered = useAtomValue(hoveredVotesAtom);
  if (hovered == null) return null;
  return (
    <ReplayCursorTooltip>
      <SlotVotesTooltipContent slot={hovered.slot} />
    </ReplayCursorTooltip>
  );
}

function SlotVotesTooltipContent({ slot }: { slot: number }) {
  const slotVotes = useAtomValue(slotVotesAtom);
  const targetSlotMs = useAtomValue(targetSlotMsAtom);
  const startTs = getSlotStartTs(slotVotes, slot, targetSlotMs);

  const votes = slotVotes.get(slot);
  const certTimes = certRows.flatMap(({ cert, label, color }) => {
    const ts = votes && getCertTs(votes.certs, cert);
    return ts === undefined ? [] : [{ cert, label, color, ts }];
  });
  const ownVotes = ownVoteRows.flatMap(({ kind, color }) => {
    const ts = votes?.ownVotes.get(kind);
    return ts === undefined
      ? []
      : [{ kind, label: ownVoteLabels[kind], color, ts }];
  });
  // each line's final fraction of stake
  const stakes = stakeRows.flatMap(({ line, label }) => {
    const frac = votes?.[line]?.frac.at(-1);
    return frac ? [{ line, label, frac }] : [];
  });

  return (
    <>
      <TooltipHeader>Slot {slot}</TooltipHeader>

      <RowSeparator />
      <SlotLeaderRow slot={slot} />

      {certTimes.length > 0 && (
        <>
          <RowSeparator />
          {certTimes.map(({ cert, label, color, ts }) => (
            <TooltipRow
              key={cert}
              label={label}
              value={formatOffsetMs(ts, startTs)}
              unit="ms"
              valueColor={color}
            />
          ))}
        </>
      )}

      {ownVotes.length > 0 && (
        <>
          <RowSeparator />
          {ownVotes.map(({ kind, label, color, ts }) => (
            <TooltipRow
              key={kind}
              label={label}
              value={formatOffsetMs(ts, startTs)}
              unit="ms"
              valueColor={color}
            />
          ))}
        </>
      )}

      {stakes.length > 0 && (
        <>
          <RowSeparator />
          {stakes.map(({ line, label, frac }) => (
            <TooltipRow
              key={line}
              label={label}
              value={formatStakePct(frac)}
              unit="%"
              valueColor={voteLineColors[line]}
            />
          ))}
        </>
      )}

      <RowSeparator />
      <CursorTimestampRow />
    </>
  );
}
