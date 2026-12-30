import { Text } from "@radix-ui/themes";
import PctBar from "./PctBar";
import styles from "./detailedSlotStats.module.css";
import ConditionalTooltip from "../../../components/ConditionalTooltip";

interface PctBarRowProps {
  label: string;
  value: number | null;
  total: number;
  valueColor: string;
  labelWidth?: string;
  numeratorColor?: boolean;
  pctColor?: boolean;
}

export default function PctBarRow({
  label,
  value,
  total,
  valueColor,
  labelWidth,
  numeratorColor = true,
  pctColor = false,
}: PctBarRowProps) {
  const pct = Math.round(total ? ((value ?? 0) / total) * 100 : 0);

  return (
    <>
      <ConditionalTooltip content={labelWidth ? label : undefined}>
        <Text className={styles.label} truncate style={{ width: labelWidth }}>
          {label}
        </Text>
      </ConditionalTooltip>
      <Text
        className={styles.value}
        style={{ color: numeratorColor ? valueColor : undefined }}
        align="right"
      >
        {value?.toLocaleString() ?? "-"}
      </Text>
      <Text className={styles.value}>/</Text>
      <Text className={styles.value} align="right">
        {total.toLocaleString()}
      </Text>
      <Text
        className={styles.value}
        style={{ color: pctColor ? valueColor : undefined }}
        align="right"
      >
        {value === null ? "-" : `${pct}%`}
      </Text>
      <PctBar
        value={value ?? 0}
        total={total}
        valueColor={valueColor}
        showBackground
      />
    </>
  );
}
