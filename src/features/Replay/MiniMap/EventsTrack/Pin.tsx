import type { ComponentType, ReactNode, SVGProps } from "react";
import { Box, Flex } from "@radix-ui/themes";
import clsx from "clsx";
import { TimelineEventType } from "../../../../api/entities.ts";
import styles from "./eventsTrack.module.css";
import chartStyles from "../../chart.module.css";
import FlagIcon from "../../../../assets/flag.svg?react";
import BootIcon from "../../../../assets/event_boot.svg?react";
import EpochStartIcon from "../../../../assets/event_epoch_start.svg?react";
import IdentityFailedIcon from "../../../../assets/event_identity_failed.svg?react";
import IdentityHandoffIcon from "../../../../assets/event_identity_handoff.svg?react";
import IdentityPromoteIcon from "../../../../assets/event_identity_promote.svg?react";
import IdentitySetIcon from "../../../../assets/event_identity_set.svg?react";
import IdentityTakeoverIcon from "../../../../assets/event_identity_takeover.svg?react";
import LeaderSkipIcon from "../../../../assets/event_leader_skip.svg?react";

interface PinFrameProps {
  count?: number;
  className: string;
  children: ReactNode;
  fullHeightBar?: boolean;
}

function PinFrame({
  count,
  className,
  children,
  fullHeightBar,
}: PinFrameProps) {
  return (
    <Flex
      width="100%"
      height="100%"
      direction="column"
      align="center"
      justify="end"
      className={clsx(chartStyles.noChartExplore, className)}
    >
      <Flex
        position="relative"
        className={clsx(fullHeightBar && styles.pinStretch)}
      >
        {children}
        {count && <span className={styles.pinCount}>{count}</span>}
      </Flex>
    </Flex>
  );
}

export const PIN_TRIANGLE_WIDTH_PX = 10;
export const PIN_TRIANGLE_HEIGHT_PX = 7;
export const PIN_TRIANGLE_PATH = "M1 0.5H9L5 5.5L1 0.5Z";

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

interface PinConfig {
  className: string;
  Icon: IconComponent;
  noBar?: boolean;
}

const pinConfigByType: Record<TimelineEventType, PinConfig> = {
  [TimelineEventType.LeaderSkip]: {
    className: styles.pinSkipped,
    Icon: LeaderSkipIcon,
  },
  [TimelineEventType.IdentitySet]: {
    className: styles.pinIdentity,
    Icon: IdentitySetIcon,
  },
  [TimelineEventType.IdentityPromote]: {
    className: styles.pinIdentity,
    Icon: IdentityPromoteIcon,
  },
  [TimelineEventType.IdentityTakeover]: {
    className: styles.pinIdentity,
    Icon: IdentityTakeoverIcon,
  },
  [TimelineEventType.IdentityHandoff]: {
    className: styles.pinIdentityHandoff,
    Icon: IdentityHandoffIcon,
  },
  [TimelineEventType.EpochStart]: {
    className: styles.pinEpochStart,
    Icon: EpochStartIcon,
  },
  [TimelineEventType.Boot]: {
    className: styles.pinBoot,
    Icon: BootIcon,
    noBar: true,
  },
  [TimelineEventType.CatchUp]: {
    className: styles.pinCatchUp,
    Icon: FlagIcon,
    noBar: true,
  },
};

const failedIdentityPinConfig: PinConfig = {
  className: styles.pinIdentityFailed,
  Icon: IdentityFailedIcon,
};

interface PinProps {
  eventType: TimelineEventType;
  count?: number;
  isFailedIdentity?: boolean;
}

export function Pin({ eventType, count, isFailedIdentity }: PinProps) {
  const { className, Icon, noBar } = isFailedIdentity
    ? failedIdentityPinConfig
    : pinConfigByType[eventType];

  return (
    <PinFrame className={className} count={count}>
      <Flex direction="column" align="center">
        <Icon className={styles.pinIcon} />
        <Box className={clsx(styles.pinBar, noBar && styles.pinBarHidden)} />
      </Flex>
    </PinFrame>
  );
}

export function EpochTrianglePin() {
  return (
    <PinFrame className={styles.pinEpochStart} fullHeightBar>
      <Flex direction="column" align="center" className={styles.pinStretch}>
        <svg
          className={styles.pinTriangle}
          xmlns="http://www.w3.org/2000/svg"
          width={PIN_TRIANGLE_WIDTH_PX}
          height={PIN_TRIANGLE_HEIGHT_PX}
          viewBox={`0 0 ${PIN_TRIANGLE_WIDTH_PX} ${PIN_TRIANGLE_HEIGHT_PX}`}
          fill="none"
        >
          <path d={PIN_TRIANGLE_PATH} stroke="black" />
        </svg>
        <Box className={clsx(styles.pinBar, styles.pinBarFull)} />
      </Flex>
    </PinFrame>
  );
}
