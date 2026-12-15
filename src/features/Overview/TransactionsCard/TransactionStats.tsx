import { Flex } from "@radix-ui/themes";
import CardStat from "../../../components/CardStat";
import { useAtomValue } from "jotai";
import { estimatedTpsAtom } from "../../../api/atoms";
import { failureColor, headerColor, successColor } from "../../../colors";

const formatTps = (value?: number) =>
  value?.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) ?? "-";

export default function TransactionStats() {
  const tps = useAtomValue(estimatedTpsAtom);
  return (
    <Flex direction="column" gap="2" minWidth="100px">
      <CardStat
        label="Total TPS"
        value={formatTps(tps && tps.success + tps.failed)}
        valueColor={headerColor}
        valueSize="medium"
      />
      <Flex gap="4" wrap="wrap">
        <CardStat
          label="Success"
          value={formatTps(tps?.success)}
          valueColor={successColor}
          valueSize="small"
        />
        <CardStat
          label="Fail"
          value={formatTps(tps?.failed)}
          valueColor={failureColor}
          valueSize="small"
        />
      </Flex>
    </Flex>
  );
}
