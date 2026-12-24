import { Box, Flex, Grid, Text } from "@radix-ui/themes";
import { useAtomValue } from "jotai";
import { peerStatsAtom } from "../../atoms";
import {
  totalValidatorsColor,
  nonDelinquentColor,
  headerColor,
  failureColor,
} from "../../colors";
import ValidatorStatsChart from "./ValidatorStatsChart";
import { formatNumberLamports } from "../Overview/ValidatorsCard/formatAmt";
import { StatCard } from "./StatCard";
import gossipStyles from "./gossip.module.css";

import {
  gridColumns,
  gridGap,
  gridMinWidth,
  headerGap,
  pieChartMinDiameter,
  statsCardPieChartGap,
} from "./consts";

export default function StakeStatsChart() {
  {
    const peerStats = useAtomValue(peerStatsAtom);
    const activeStake = peerStats?.activeStake;
    const delinquentStake = peerStats?.delinquentStake;

    return (
      <Flex direction="column" gap={headerGap}>
        <Text className={gossipStyles.headerText}>Validator Stats</Text>
        <Flex gap={statsCardPieChartGap} wrap="wrap">
          <Grid
            columns={gridColumns}
            minWidth={gridMinWidth}
            gap={gridGap}
            flexGrow="1"
            flexBasis="0"
          >
            <StatCard
              label="Total Validators"
              value={peerStats?.validatorCount.toLocaleString() ?? "--"}
              valueColor={totalValidatorsColor}
            />
            <StatCard
              label="Non-delinquent Stake"
              value={
                activeStake === undefined
                  ? "--"
                  : formatNumberLamports(activeStake)
              }
              valueColor={nonDelinquentColor}
            />
            <StatCard
              label="RPC Nodes"
              value={peerStats?.rpcCount?.toLocaleString() ?? "--"}
              valueColor={headerColor}
            />
            <StatCard
              label="Delinquent Stake"
              value={
                delinquentStake === undefined
                  ? "--"
                  : formatNumberLamports(delinquentStake)
              }
              valueColor={failureColor}
            />
          </Grid>

          <Box
            minWidth={pieChartMinDiameter}
            minHeight={pieChartMinDiameter}
            flexGrow="1"
            flexBasis="0"
          >
            {activeStake !== undefined && delinquentStake !== undefined && (
              <ValidatorStatsChart
                activeStake={activeStake}
                delinquentStake={delinquentStake}
              />
            )}
          </Box>
        </Flex>
      </Flex>
    );
  }
}
