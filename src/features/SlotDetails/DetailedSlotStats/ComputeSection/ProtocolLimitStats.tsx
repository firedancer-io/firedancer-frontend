import { Grid } from "@radix-ui/themes";
import { useAtomValue } from "jotai";
import { computeUnitsColor } from "../../../../colors";
import { useSlotQueryResponseDetailed } from "../../../../hooks/useSlotQuery";
import { selectedSlotAtom } from "../../../Overview/SlotPerformance/atoms";
import PctBarRow from "../PctBarRow";
import { SlotDetailsSubSection } from "../SlotDetailsSubSection";
import { gridGapX, gridGapY } from "../consts";

export default function ProtocolLimitStats() {
  const selectedSlot = useAtomValue(selectedSlotAtom);
  const queryResponse = useSlotQueryResponseDetailed(selectedSlot).response;
  if (!queryResponse) return;
  const { limits } = queryResponse;
  if (!limits) return;

  return (
    <SlotDetailsSubSection title="Protocol Limit Utilization">
      <Grid
        columns="repeat(5, auto) minmax(80px, 100%)"
        gapX={gridGapX}
        gapY={gridGapY}
      >
        <PctBarRow
          label="Block cost"
          value={limits.used_total_block_cost}
          total={limits.max_total_block_cost}
          valueColor={computeUnitsColor}
        />
        <PctBarRow
          label="Bytes"
          value={limits.used_total_bytes}
          total={limits.max_total_bytes}
          valueColor="#A35829"
        />
        <PctBarRow
          label="Microblocks"
          value={limits.used_total_microblocks}
          total={limits.max_total_microblocks}
          valueColor="#9EB1FF"
        />
        <PctBarRow
          label="Allocated bytes"
          value={limits.used_total_allocated_bytes}
          total={limits.max_total_allocated_bytes}
          valueColor="#1FD8A4"
        />
        <PctBarRow
          label="Data shreds"
          value={limits.used_total_data_shreds}
          total={limits.max_total_data_shreds}
          valueColor="#4CCCE6"
        />
      </Grid>
    </SlotDetailsSubSection>
  );
}
