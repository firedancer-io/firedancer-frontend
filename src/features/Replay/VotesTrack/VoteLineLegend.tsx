import clsx from "clsx";
import type { PropsWithChildren } from "react";
import { Flex, Text } from "@radix-ui/themes";
import styles from "../trackControls.module.css";
import {
  LINE_WIDTH_PX,
  YOUR_VOTE_LINE_ALPHA,
  YOUR_VOTE_OUTLINE_PX,
  YOUR_VOTE_TRIANGLE_PX,
  DASH_PERIOD_PX,
  voteLineColors,
  yourVoteStyles,
  getVoteLineDashPx,
  type VoteLine,
} from "./consts";

const items: { line: VoteLine; label: string }[] = [
  { line: "notar", label: "Notar" },
  { line: "notarFallback", label: "Notar + fallback" },
  { line: "skip", label: "Skip + fallback" },
  { line: "finalize", label: "Finalize" },
];

const SAMPLE_WIDTH_PX = 22;
const LINE_SAMPLE_HEIGHT_PX = 6;
const LINE_SAMPLE_Y_PX = LINE_SAMPLE_HEIGHT_PX / 2;
const YOUR_VOTE_SAMPLE_HEIGHT_PX = 14;
// the sample line is too short to show a full dash period, so use dots
const FALLBACK_SAMPLE_DASH_ARRAY = "1 2";

function getDashArray(dashPx: number) {
  return dashPx ? `${dashPx} ${DASH_PERIOD_PX - dashPx}` : undefined;
}

interface VoteLineLegendProps {
  showYourVotes: boolean;
}

export default function VoteLineLegend({ showYourVotes }: VoteLineLegendProps) {
  return (
    <Flex direction="column">
      <Text className={styles.sectionHeader}>Lines</Text>
      <Flex direction="column" className={styles.legendItems}>
        {items.map(({ line, label }) => (
          <LegendItem key={line} label={label}>
            <LineSample line={line} />
          </LegendItem>
        ))}
        {showYourVotes &&
          yourVoteStyles.map(({ line, fallback, label }) => (
            <LegendItem key={label} label={label}>
              <YourVoteSample
                color={voteLineColors[line]}
                fallback={fallback}
              />
            </LegendItem>
          ))}
      </Flex>
    </Flex>
  );
}

function LegendItem({ label, children }: PropsWithChildren<{ label: string }>) {
  return (
    <div className={clsx(styles.option, styles.legendItem, styles.static)}>
      {children}
      {label}
    </div>
  );
}

function LineSample({ line }: { line: VoteLine }) {
  return (
    <svg width={SAMPLE_WIDTH_PX} height={LINE_SAMPLE_HEIGHT_PX} aria-hidden>
      <line
        x1={0}
        x2={SAMPLE_WIDTH_PX}
        y1={LINE_SAMPLE_Y_PX}
        y2={LINE_SAMPLE_Y_PX}
        stroke={voteLineColors[line]}
        strokeWidth={LINE_WIDTH_PX}
        strokeDasharray={getDashArray(getVoteLineDashPx(line))}
      />
    </svg>
  );
}

function YourVoteSample({
  color,
  fallback,
}: {
  color: string;
  fallback: boolean;
}) {
  const insetPx = fallback ? YOUR_VOTE_OUTLINE_PX / 2 : 0;
  const leftPx = (SAMPLE_WIDTH_PX - YOUR_VOTE_TRIANGLE_PX) / 2 + insetPx;
  const rightPx = (SAMPLE_WIDTH_PX + YOUR_VOTE_TRIANGLE_PX) / 2 - insetPx;
  const centerPx = SAMPLE_WIDTH_PX / 2;
  const tipPx = YOUR_VOTE_TRIANGLE_PX - insetPx * 2;
  return (
    <svg
      width={SAMPLE_WIDTH_PX}
      height={YOUR_VOTE_SAMPLE_HEIGHT_PX}
      aria-hidden
    >
      <polygon
        points={`${leftPx},${insetPx} ${rightPx},${insetPx} ${centerPx},${tipPx}`}
        fill={fallback ? "none" : color}
        stroke={fallback ? color : undefined}
        strokeWidth={fallback ? YOUR_VOTE_OUTLINE_PX : undefined}
      />
      <line
        x1={centerPx}
        x2={centerPx}
        y1={YOUR_VOTE_TRIANGLE_PX}
        y2={YOUR_VOTE_SAMPLE_HEIGHT_PX}
        stroke={color}
        strokeOpacity={YOUR_VOTE_LINE_ALPHA}
        strokeDasharray={fallback ? FALLBACK_SAMPLE_DASH_ARRAY : undefined}
      />
    </svg>
  );
}
