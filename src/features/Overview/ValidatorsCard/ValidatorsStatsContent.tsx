import { Flex, Box } from "@radix-ui/themes";
import { useAtomValue } from "jotai";
import { peerStatsAtom } from "../../../atoms";
import {
  totalValidatorsColor,
  nonDelinquentColor,
  headerColor,
  failureColor,
} from "../../../colors";
import CardStat from "../../../components/CardStat";
import Chart from "../../Gossip/ValidatorStatsChart";
import { formatNumberLamports } from "./formatAmt";
import styles from "./validatorsCard.module.css";

export default function ValidatorsStatsContent() {
  const peerStats = useAtomValue(peerStatsAtom);
  const activeStake = peerStats?.activeStake;
  const delinquentStake = peerStats?.delinquentStake;

  return (
    <Flex gap="2" flexGrow="1">
      <Flex direction="column" gap="2" minWidth="0">
        <div className={styles.statRow}>
          <CardStat
            label="Total Validators"
            value={peerStats?.validatorCount.toString() ?? "--"}
            valueColor={totalValidatorsColor}
            valueSize="medium"
          />
          <CardStat
            label="Non-delinquent Stake"
            value={
              activeStake === undefined
                ? "--"
                : formatNumberLamports(activeStake)
            }
            valueColor={nonDelinquentColor}
            appendValue="SOL"
            valueSize="medium"
          />
        </div>
        <div className={styles.statRow}>
          <CardStat
            label="RPC Nodes"
            value={peerStats?.rpcCount?.toString() ?? "--"}
            valueColor={headerColor}
            valueSize="small"
          />
          <CardStat
            label="Delinquent Stake"
            value={
              delinquentStake === undefined
                ? "--"
                : formatNumberLamports(delinquentStake)
            }
            valueColor={failureColor}
            appendValue="SOL"
            valueSize="small"
          />
        </div>
      </Flex>
      <Box style={{ minWidth: "200px" }}>
        {activeStake !== undefined && delinquentStake !== undefined && (
          <Chart activeStake={activeStake} delinquentStake={delinquentStake} />
        )}
      </Box>
    </Flex>
  );
}
