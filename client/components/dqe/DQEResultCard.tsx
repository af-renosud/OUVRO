import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import type { DQEItem } from "@/lib/archidoc-types";

type Props = {
  item: DQEItem;
  contractor: string;
  expanded: boolean;
  onToggle: () => void;
};

export function DQEResultCard({ item, contractor, expanded, onToggle }: Props) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.backgroundDefault, borderColor: theme.border },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${item.description}. ${expanded ? "Réduire" : "Afficher"} les détails`}
        onPress={onToggle}
        style={styles.trigger}
      >
        <View style={styles.top}>
          <ThemedText type="small" style={{ color: theme.primary, flex: 1 }}>
            {item.lotCode ? `Lot ${item.lotCode}` : "Lot non renseigné"}
          </ThemedText>
          <Feather
            name={expanded ? "chevron-up" : "chevron-down"}
            color={theme.textSecondary}
            size={22}
          />
        </View>
        <ThemedText
          style={styles.title}
          numberOfLines={expanded ? undefined : 3}
        >
          {item.description}
        </ThemedText>
        <View style={styles.quantity}>
          <ThemedText type="h3">
            {item.quantity} {item.unit}
          </ThemedText>
          <ThemedText type="small" style={{ color: theme.textSecondary }}>
            Quantité
          </ThemedText>
        </View>
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          {contractor}
        </ThemedText>
        <ThemedText type="small" style={{ color: theme.primary }}>
          {expanded ? "Réduire les détails" : "Description et détails"}
        </ThemedText>
      </Pressable>
      {expanded ? (
        <View style={[styles.details, { borderTopColor: theme.border }]}>
          <Detail label="Référence" value={item.id} />
          {item.zone ? <Detail label="Zone" value={item.zone} /> : null}
          {item.stageCode ? (
            <Detail label="Étape" value={item.stageCode} />
          ) : null}
          <Detail label="Entreprise" value={contractor} />
          {item.notes ? <Detail label="Notes" value={item.notes} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View style={styles.detail}>
      <ThemedText type="small" style={{ color: theme.textSecondary }}>
        {label}
      </ThemedText>
      <ThemedText selectable>{value}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, marginBottom: 12 },
  trigger: { padding: 20, gap: 12, minHeight: 48 },
  top: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { fontWeight: "600" },
  quantity: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: 8,
  },
  details: { borderTopWidth: 1, padding: 20, gap: 16 },
  detail: { gap: 4 },
});
