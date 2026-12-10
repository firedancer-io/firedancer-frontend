import { Flex, Tooltip } from "@radix-ui/themes";
import { useAtomValue } from "jotai";
import { memo, useRef, useState } from "react";
import { getSlotStatus, slotDurationAtom } from "../atoms";
import { buildStyles, CircularProgressbar } from "react-circular-progressbar";
import { useRafLoop } from "react-use";

import processedIcon from "../assets/check_outline.svg";
import finalizedIcon from "../assets/finalized.svg";
import finalizedSkippedIcon from "../assets/finalized_skipped.svg";
import notarizedIcon from "../assets/notarized.svg";
import notarizedSkippedIcon from "../assets/notarized_skipped.svg";

import {
  circularProgressPathColor,
  circularProgressTrailColor,
} from "../colors";

import styles from "./statusIcon.module.css";
import clsx from "clsx";
import type { SlotLevel } from "../api/types";

type IconSize = "xsmall" | "small" | "large";
type IconInfo = { src: string; alt: string };

interface SlotStatusIconProps {
  slot: number;
  isCurrent: boolean;
  size: IconSize;
}

export function SlotStatusIcon({ slot, isCurrent, size }: SlotStatusIconProps) {
  const status = useAtomValue(getSlotStatus(slot));

  return <StatusIcon status={status} isCurrent={isCurrent} size={size} />;
}

function getIconInfo(status: SlotLevel): IconInfo | null {
  switch (status) {
    case "incomplete":
      return null;
    case "completed":
      return { src: processedIcon, alt: "Slot was replayed" };
    case "notarized":
      return { src: notarizedIcon, alt: "Slot was notarized" };
    case "skip_notarized":
      return { src: notarizedSkippedIcon, alt: "Slot was notarized (skipped)" };
    case "rooted":
      return { src: finalizedIcon, alt: "Slot was finalized" };
    case "skipped":
      return { src: finalizedSkippedIcon, alt: "Slot was finalized (skipped)" };
  }
}

interface StatusIconProps {
  status: SlotLevel;
  isCurrent: boolean;
  size: IconSize;
}

export const StatusIcon = memo(function StatusIcon({
  status,
  isCurrent,
  size,
}: StatusIconProps) {
  if (isCurrent) return <LoadingIcon size={size} />;

  const info = getIconInfo(status);
  if (!info) return <PlaceholderIcon size={size} />;

  return (
    <Tooltip content={info.alt}>
      <img src={info.src} alt={info.alt} className={styles[`${size}Icon`]} />
    </Tooltip>
  );
});

export function PlaceholderIcon({ size }: { size: IconSize }) {
  return <div className={styles[`${size}Icon`]} />;
}

export function LoadingIcon({ size }: { size: IconSize }) {
  const startRef = useRef(performance.now());
  const slotDuration = useAtomValue(slotDurationAtom);
  const [progress, setProgress] = useState(0);

  useRafLoop(() => {
    if (progress >= 100) return;

    const diff = performance.now() - startRef.current;
    const newProgress = Math.min(Math.floor((diff / slotDuration) * 100), 100);
    setProgress(newProgress);
  });

  return (
    <Flex
      className={clsx(styles[`${size}Icon`])}
      align="center"
      justify="center"
    >
      <CircularProgressbar
        className={clsx(styles[`${size}Loading`])}
        value={progress}
        styles={buildStyles({
          trailColor: circularProgressTrailColor,
          pathColor: circularProgressPathColor,
          pathTransition: "none",
        })}
        strokeWidth={25}
        maxValue={100}
      />
    </Flex>
  );
}
