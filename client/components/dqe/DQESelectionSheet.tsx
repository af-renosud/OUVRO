import React, { useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { normalizeDQESearch, type DQEFacet } from "@/lib/dqe-filters";

type Props = {
  title: string;
  allLabel: string;
  options: DQEFacet[];
  selectedKey: string | null;
  totalCount: number;
  onSelect: (key: string | null) => void;
  onClose: () => void;
};

export function DQESelectionSheet({
  title,
  allLabel,
  options,
  selectedKey,
  totalCount,
  onSelect,
  onClose,
}: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const choices = [
    { key: null, label: allLabel, count: totalCount },
    ...options,
  ].filter((option) =>
    normalizeDQESearch(option.label).includes(normalizeDQESearch(search)),
  );
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[
          styles.container,
          {
            backgroundColor: theme.backgroundRoot,
            paddingTop: Math.max(insets.top, 16),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.width} accessibilityViewIsModal>
          <View style={styles.heading}>
            <ThemedText
              type="h2"
              style={styles.flex}
              accessibilityRole="header"
            >
              {title}
            </ThemedText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fermer la sélection"
              onPress={onClose}
              style={styles.close}
            >
              <Feather name="x" size={24} color={theme.text} />
            </Pressable>
          </View>
          <TextInput
            accessibilityLabel={`Rechercher dans ${title}`}
            placeholder="Rechercher un nom ou un code"
            placeholderTextColor={theme.textTertiary}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            returnKeyType="search"
            style={[
              styles.input,
              {
                color: theme.text,
                borderColor: theme.border,
                backgroundColor: theme.backgroundDefault,
              },
            ]}
          />
          <ThemedText
            type="small"
            style={{ color: theme.textSecondary, marginBottom: 12 }}
          >
            Comptages selon votre recherche et l’autre filtre.
          </ThemedText>
          <FlatList
            data={choices}
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item) =>
              item.key === null ? "all" : `option:${item.key}`
            }
            contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: selectedKey === item.key }}
                accessibilityLabel={`${item.label}, ${item.count} articles`}
                onPress={() => {
                  onSelect(item.key);
                  onClose();
                }}
                style={[
                  styles.option,
                  {
                    borderColor: theme.border,
                    backgroundColor:
                      selectedKey === item.key
                        ? theme.backgroundSecondary
                        : theme.backgroundDefault,
                  },
                ]}
              >
                <ThemedText style={styles.flex}>{item.label}</ThemedText>
                <ThemedText type="small" style={{ color: theme.textSecondary }}>
                  {item.count}
                </ThemedText>
                <Feather
                  name={selectedKey === item.key ? "check-circle" : "circle"}
                  size={22}
                  color={theme.primary}
                />
              </Pressable>
            )}
            ListEmptyComponent={
              <View style={styles.empty}>
                <ThemedText>Aucun choix pour « {search} ».</ThemedText>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSearch("")}
                  style={styles.close}
                >
                  <ThemedText type="link">Effacer la recherche</ThemedText>
                </Pressable>
              </View>
            }
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  width: {
    flex: 1,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingHorizontal: 24,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  flex: { flex: 1, flexShrink: 1 },
  close: {
    minHeight: 48,
    minWidth: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    fontSize: 17,
    marginBottom: 12,
  },
  option: {
    minHeight: 64,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 8,
  },
  empty: { paddingVertical: 24, gap: 16 },
});
