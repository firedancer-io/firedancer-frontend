import type { PropsWithChildren, ReactNode } from "react";
import { memo, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { atom, getDefaultStore, useAtomValue } from "jotai";
import MonoText from "../../../components/MonoText";
import { useSlotInfo } from "../../../hooks/useSlotInfo";
import { containerElAtom } from "../../../atoms";
import { useAtomsSubscription } from "../../../atomUtils";
import {
  hoveredClientPosAtom,
  hoveredMsAtom,
  hoveredSlotInfoAtom,
  referenceNsAtom,
} from "../atoms";
import { getSlotInfo, timelineSlotsAtom } from "../HeaderTrack/nonAggAtoms";
import { calcAbsoluteNs } from "../utils";
import { positionBelowPoint } from "../floatingPosition";
import { formatTooltipTime } from "./utils";
import styles from "./replayCursorTooltip.module.css";

const store = getDefaultStore();

// 16px gap from the cursor
const POINTER_GAP_PX = 16;

/**
 * Tooltip that follows the cursor on the replay page. Mount it only when its
 * content is ready (the consumer gates on that): the box is then never empty,
 * and it mounts hidden (CSS) until positioned, so it never flashes.
 */
export default function ReplayCursorTooltip({ children }: PropsWithChildren) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  const reposition = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;

    const pos = store.get(hoveredClientPosAtom);
    if (pos == null) {
      root.style.visibility = "hidden";
      return;
    }

    void positionBelowPoint(pos, root, POINTER_GAP_PX).then(({ x, y }) => {
      // return if hover was cleared while the promise was pending
      if (store.get(hoveredClientPosAtom) == null) return;

      root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      root.style.visibility = "visible";
    });
  }, []);

  useAtomsSubscription([hoveredClientPosAtom], reposition);

  const setRootRef = useCallback(
    (root: HTMLDivElement | null) => {
      rootRef.current = root;

      observerRef.current?.disconnect();
      if (!root) return;

      reposition();

      // reposition on content size change
      observerRef.current = new ResizeObserver(() => reposition());
      observerRef.current.observe(root);
    },
    [reposition],
  );

  const portalTarget = useAtomValue(containerElAtom);
  if (!portalTarget) return null;

  return createPortal(
    <div ref={setRootRef} className={styles.tooltip}>
      {children}
    </div>,
    portalTarget,
  );
}

interface TooltipHeaderProps {
  color?: string;
}

export const TooltipHeader = memo(function TooltipHeader({
  children,
  color,
}: PropsWithChildren<TooltipHeaderProps>) {
  return (
    <div className={styles.header} style={{ color }}>
      {children}
    </div>
  );
});

interface AggTooltipHeaderProps {
  startNs: bigint;
  endNs: bigint;
  granularity: string;
}

export const AggTooltipHeader = memo(function AggTooltipHeader({
  startNs,
  endNs,
  granularity,
}: AggTooltipHeaderProps) {
  return (
    <TooltipHeader>
      <span className={styles.aggHeader}>
        <span>
          {formatTooltipTime(startNs)} – {formatTooltipTime(endNs)}
        </span>
        <span className={styles.aggHeaderGranularity}>{granularity}</span>
      </span>
    </TooltipHeader>
  );
});

interface TooltipRowProps {
  label: string;
  value: ReactNode;
  /** trailing unit (e.g. "ms", "SOL"), shown after a space */
  unit?: string;
  valueColorClassName?: string;
  valueColor?: string;
  truncateValue?: boolean;
}

export const TooltipRow = memo(function TooltipRow({
  label,
  value,
  unit,
  valueColorClassName,
  valueColor,
  truncateValue,
}: TooltipRowProps) {
  const isMissing = value == null;
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <span
        className={clsx(
          valueColorClassName ?? styles.defaultValueColor,
          truncateValue && styles.truncatedValue,
        )}
        style={{ color: valueColor }}
      >
        {isMissing ? "—" : value}
        {!isMissing && unit != null && (
          <>
            {" "}
            <MonoText>{unit}</MonoText>
          </>
        )}
      </span>
    </div>
  );
});

export function CursorTimestampRow() {
  const cursorMs = useAtomValue(hoveredMsAtom);
  const referenceNs = useAtomValue(referenceNsAtom);

  const time =
    cursorMs == null || referenceNs == null
      ? undefined
      : formatTooltipTime(calcAbsoluteNs(referenceNs, cursorMs));

  return <TooltipRow label="Time" value={time} />;
}

/** How far startMs is into the hovered slot */
export function IntoSlotRow({ startMs }: { startMs: number | undefined }) {
  const slotStartMs = useAtomValue(hoveredSlotInfoAtom)?.startMs;
  const intoSlotMs =
    startMs === undefined || slotStartMs === undefined
      ? undefined
      : Math.round(startMs - slotStartMs);
  return <TooltipRow label="Into slot" value={intoSlotMs} unit="ms" />;
}

export function SlotLeaderRow({ slot }: { slot: number }) {
  const { name } = useSlotInfo(slot);
  const isMine = useAtomValue(
    useMemo(
      () =>
        atom(
          (get) =>
            getSlotInfo(get(timelineSlotsAtom).slotGroups, slot)?.isMine ??
            false,
        ),
      [slot],
    ),
  );
  return <TooltipRow label="Leader" value={isMine ? `You · ${name}` : name} />;
}

export function TimeRow({ startMs }: { startMs: number | undefined }) {
  const referenceNs = useAtomValue(referenceNsAtom);
  const time =
    startMs === undefined || referenceNs == null
      ? undefined
      : formatTooltipTime(calcAbsoluteNs(referenceNs, startMs));
  return <TooltipRow label="Time" value={time} />;
}
