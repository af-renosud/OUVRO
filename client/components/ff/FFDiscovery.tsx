import React from "react";
import { Keyboard, Pressable, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { ffCategories, hasFFFilters, type FFFilters } from "@/lib/ff-filters";
import { FFButton, FFSelector } from "./FFControls";
import { styles } from "./ff.styles";

export function FFDiscovery({
  filters,
  roomLabel,
  count,
  total,
  onEdit,
  onSelectCategory,
  onSelectRoom,
  onApply,
  onReset,
  onViewAll,
}: {
  filters: FFFilters;
  roomLabel: string;
  count: number;
  total: number;
  onEdit: (change: Partial<FFFilters>) => void;
  onSelectCategory: () => void;
  onSelectRoom: () => void;
  onApply: () => void;
  onReset: () => void;
  onViewAll: () => void;
}) {
  const { theme } = useTheme();
  return (
    <>
      <ThemedText type="h1" accessibilityRole="header">
        Trouver un article F&F
      </ThemedText>
      <ThemedText style={{ color: theme.textSecondary }}>
        Un produit, une référence ou une pièce. Combinez les critères, puis
        consultez les documents utiles sur place.
      </ThemedText>
      <View style={{ gap: 8 }}>
        <ThemedText type="small">Produit ou référence</ThemedText>
        <View
          style={[
            styles.search,
            {
              borderColor: theme.border,
              backgroundColor: theme.backgroundDefault,
            },
          ]}
        >
          <Feather name="search" size={20} color={theme.textSecondary} />
          <TextInput
            accessibilityLabel="Rechercher un produit, une référence ou un fabricant F&F"
            placeholder="Produit, référence, fabricant…"
            placeholderTextColor={theme.textTertiary}
            value={filters.search}
            onChangeText={(search) => onEdit({ search })}
            style={[styles.input, { color: theme.text }]}
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={Keyboard.dismiss}
          />
          {filters.search ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Effacer la recherche"
              style={styles.icon}
              onPress={() => onEdit({ search: "" })}
            >
              <Feather name="x" size={20} color={theme.primary} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <FFSelector
        title="Catégorie"
        label={
          filters.category
            ? ffCategories[filters.category]
            : "Toutes les catégories"
        }
        onPress={onSelectCategory}
      />
      <FFSelector title="Pièce" label={roomLabel} onPress={onSelectRoom} />
      <ThemedText type="small" style={{ color: theme.textSecondary }}>
        Les articles affectés à tout le projet sont inclus dans chaque pièce.
        Brouillons et articles non confirmés restent visibles.
      </ThemedText>
      <FFButton
        label={`Afficher les résultats (${count})`}
        disabled={!hasFFFilters(filters)}
        onPress={onApply}
      />
      {!hasFFFilters(filters) ? (
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          Ajoutez un critère ou choisissez « Voir tout ».
        </ThemedText>
      ) : (
        <FFButton
          secondary
          label="Réinitialiser les filtres"
          onPress={onReset}
        />
      )}
      <FFButton
        secondary
        label={`Voir tout (${total} articles)`}
        onPress={onViewAll}
      />
    </>
  );
}
