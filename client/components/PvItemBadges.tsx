import React from "react";
import { View, StyleSheet } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { BorderRadius, BrandColors } from "@/constants/theme";
import {
  PV_SEVERITY_LABELS,
  pvStatusLabel,
  type PvItem,
  type PvItemSeverity,
  type PvStatusGroup,
} from "@shared/pv-items";

const GROUP_COLORS: Record<PvStatusGroup, string> = {
  open: BrandColors.error,
  to_verify: BrandColors.warning,
  lifted: BrandColors.success,
};

const SEVERITY_COLORS: Record<PvItemSeverity, string> = {
  minor: BrandColors.info,
  major: BrandColors.warning,
  critical: BrandColors.error,
};

export function StatusBadge({
  status,
  group,
}: {
  status: string;
  group: PvStatusGroup;
}) {
  return (
    <View style={[styles.badge, { backgroundColor: GROUP_COLORS[group] }]}>
      <ThemedText style={styles.text}>{pvStatusLabel(status)}</ThemedText>
    </View>
  );
}

export function SeverityBadge({ severity }: { severity: PvItemSeverity }) {
  const color = SEVERITY_COLORS[severity];
  return (
    <View style={[styles.badge, styles.outline, { borderColor: color }]}>
      <ThemedText style={[styles.text, { color }]}>
        {PV_SEVERITY_LABELS[severity]}
      </ThemedText>
    </View>
  );
}

export function pvLotText(item: Pick<PvItem, "lotCode" | "lotName">) {
  if (item.lotCode && item.lotName) return `${item.lotCode} – ${item.lotName}`;
  return item.lotCode || item.lotName || null;
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: BorderRadius.full,
  },
  outline: { borderWidth: 1, backgroundColor: "transparent" },
  text: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
});
