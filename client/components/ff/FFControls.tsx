import React, { useState } from "react";
import { FlatList, Modal, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { BackgroundView } from "@/components/BackgroundView";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { foldFF, type FFFacet } from "@/lib/ff-filters";
import { styles } from "./ff.styles";

export function FFButton({
  label,
  onPress,
  disabled = false,
  secondary = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={
        secondary
          ? styles.link
          : [
              styles.button,
              { backgroundColor: theme.primary, opacity: disabled ? 0.45 : 1 },
            ]
      }
    >
      <ThemedText
        style={{
          color: secondary ? theme.primary : theme.buttonText,
          fontWeight: "600",
        }}
      >
        {label}
      </ThemedText>
    </Pressable>
  );
}
export function FFAccordion({
  title,
  summary,
  children,
}: {
  title: string;
  summary?: string;
  children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  return (
    <View
      style={[
        styles.accordion,
        { backgroundColor: theme.backgroundDefault, borderColor: theme.border },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}${summary ? `, ${summary}` : ""}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={styles.accordionHeader}
      >
        <View style={styles.flex}>
          <ThemedText style={{ fontWeight: "700" }}>{title}</ThemedText>
          {summary ? (
            <ThemedText type="small" style={{ color: theme.textSecondary }}>
              {summary}
            </ThemedText>
          ) : null}
        </View>
        <Feather
          name={expanded ? "chevron-up" : "chevron-down"}
          size={20}
          color={theme.primary}
        />
      </Pressable>
      {expanded ? <View style={styles.accordionBody}>{children}</View> : null}
    </View>
  );
}
export function FFSelector({
  title,
  label,
  onPress,
}: {
  title: string;
  label: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title} : ${label}. Ouvrir la sélection`}
      onPress={onPress}
      style={[
        styles.selector,
        { borderColor: theme.border, backgroundColor: theme.backgroundDefault },
      ]}
    >
      <View style={styles.flex}>
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          {title}
        </ThemedText>
        <ThemedText style={{ fontWeight: "600" }}>{label}</ThemedText>
      </View>
      <Feather name="chevron-down" size={22} color={theme.primary} />
    </Pressable>
  );
}
export function FFSelectionSheet({
  title,
  allLabel,
  totalCount,
  options,
  selectedKey,
  onSelect,
  onClose,
}: {
  title: string;
  allLabel: string;
  totalCount: number;
  options: FFFacet[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const rows = [
    { key: null, label: allLabel, count: totalCount },
    ...options,
  ].filter(
    (option) => !search.trim() || foldFF(option.label).includes(foldFF(search)),
  );
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <BackgroundView style={styles.page}>
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + 8,
              paddingLeft: insets.left + 16,
              paddingRight: insets.right + 16,
              borderColor: theme.border,
            },
          ]}
        >
          <ThemedText type="h3" accessibilityRole="header" style={styles.flex}>
            {title}
          </ThemedText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Fermer la sélection"
            onPress={onClose}
            style={styles.icon}
          >
            <Feather name="x" size={24} color={theme.text} />
          </Pressable>
        </View>
        <View style={[styles.content, { paddingBottom: 0 }]}>
          <View style={[styles.search, { borderColor: theme.border }]}>
            <Feather name="search" size={20} color={theme.textSecondary} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Rechercher dans les choix…"
              placeholderTextColor={theme.textTertiary}
              accessibilityLabel={`Rechercher : ${title}`}
              style={[styles.input, { color: theme.text }]}
              autoCorrect={false}
            />
          </View>
          <ThemedText type="small" style={{ color: theme.textSecondary }}>
            Nombre d’articles avec les autres critères actuels.
          </ThemedText>
        </View>
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={rows}
          keyExtractor={(option) => option.key ?? "all"}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: insets.bottom + 24 },
          ]}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: item.key === selectedKey }}
              accessibilityLabel={`${item.label}, ${item.count} articles`}
              onPress={() => {
                onSelect(item.key);
                onClose();
              }}
              style={[
                styles.selector,
                {
                  borderColor:
                    item.key === selectedKey ? theme.primary : theme.border,
                  backgroundColor: theme.backgroundDefault,
                },
              ]}
            >
              <ThemedText style={styles.flex}>{item.label}</ThemedText>
              <ThemedText>{item.count}</ThemedText>
              <Feather
                name={item.key === selectedKey ? "check-circle" : "circle"}
                size={20}
                color={theme.primary}
              />
            </Pressable>
          )}
          ListEmptyComponent={
            <ThemedText>
              Aucun choix correspondant. Modifiez la recherche.
            </ThemedText>
          }
        />
      </BackgroundView>
    </Modal>
  );
}
