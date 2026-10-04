import React, { useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { BorderRadius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/useTheme";
import type { ProjectRoom, RoomSelection } from "@/lib/archidoc-types";

export type ArchidocRoomPickerProps = {
  projectId: string;
  rooms: readonly ProjectRoom[];
  value: RoomSelection | undefined;
  onChange: (value: RoomSelection | undefined) => void;
  loading?: boolean;
  error?: boolean;
  disabled?: boolean;
  errorMessage?: string;
};

/** Controlled, in-memory UI only. Authorization and selection belong to the parent. */
export function ArchidocRoomPicker({
  projectId,
  rooms,
  value,
  onChange,
  loading = false,
  error = false,
  disabled = false,
  errorMessage,
}: ArchidocRoomPickerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [openedFor, setOpenedFor] = useState<string>();
  // Compare content, not array identity: parents may supply a fresh [] each render.
  const dataKey = JSON.stringify([projectId, rooms]);
  const unavailable = loading || error || disabled || !projectId;
  const selected =
    !unavailable && value?.projectId === projectId
      ? rooms.find((room) => room.reference === value.reference)
      : undefined;
  const visible = !unavailable && openedFor === dataKey;
  // Discard the open context immediately when access/data changes, including
  // loading transitions. Restoring the same data must not reopen the modal.
  if (openedFor !== undefined && !visible) {
    setOpenedFor(undefined);
  }

  const close = () => setOpenedFor(undefined);
  const select = (room: ProjectRoom) => {
    if (unavailable || openedFor !== dataKey) return;
    // Never trim, normalize, or substitute the production location reference.
    onChange({
      projectId,
      reference: room.reference,
      name: room.name,
      floor: room.floor,
      roomNumber: room.roomNumber,
    });
    close();
  };
  const label = selected?.name.trim() || selected?.reference;

  return (
    <View style={styles.field}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Pièce ARCHIDOC : ${label || "aucune sélection"}`}
        accessibilityHint="Ouvre la liste des pièces autorisées du projet"
        accessibilityState={{
          disabled: unavailable,
          expanded: visible,
          busy: loading,
        }}
        disabled={unavailable}
        onPress={() => setOpenedFor(dataKey)}
        style={({ pressed }) => [
          styles.input,
          {
            borderColor: error ? theme.error : theme.border,
            opacity: unavailable ? 0.6 : pressed ? 0.7 : 1,
          },
        ]}
      >
        <ThemedText
          style={[
            styles.inputLabel,
            { color: selected ? theme.text : theme.textTertiary },
          ]}
        >
          {loading
            ? "Chargement des pièces…"
            : label || "Choisir une pièce ARCHIDOC"}
        </ThemedText>
        <Feather name="chevron-down" size={18} color={theme.textSecondary} />
      </Pressable>
      {error && errorMessage ? (
        <ThemedText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          type="small"
          style={{ color: theme.error }}
        >
          {errorMessage}
        </ThemedText>
      ) : null}
      <Modal
        visible={visible}
        transparent
        animationType="slide"
        onRequestClose={close}
      >
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Fermer la liste des pièces"
          />
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            style={[
              styles.sheet,
              {
                backgroundColor: theme.backgroundDefault,
                paddingBottom: insets.bottom + Spacing.lg,
              },
            ]}
          >
            <View style={styles.header}>
              <ThemedText accessibilityRole="header" style={styles.title}>
                Localisation
              </ThemedText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Fermer la liste des pièces"
                onPress={close}
                style={styles.close}
              >
                <Feather name="x" size={22} color={theme.primary} />
              </Pressable>
            </View>
            <FlatList
              data={unavailable ? [] : rooms}
              keyExtractor={(room) => room.reference}
              extraData={selected?.reference}
              ListHeaderComponent={
                selected ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      onChange(undefined);
                      close();
                    }}
                    style={[styles.row, { borderColor: theme.border }]}
                  >
                    <Feather name="x-circle" size={18} color={theme.primary} />
                    <ThemedText>Effacer la sélection</ThemedText>
                  </Pressable>
                ) : null
              }
              ListEmptyComponent={
                <ThemedText style={styles.empty}>
                  Aucune pièce disponible pour ce projet
                </ThemedText>
              }
              renderItem={({ item }) => {
                const active = selected?.reference === item.reference;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${item.name.trim() || item.reference}, référence ${item.reference}`}
                    onPress={() => select(item)}
                    style={({ pressed }) => [
                      styles.row,
                      {
                        borderColor: theme.border,
                        backgroundColor:
                          active || pressed
                            ? theme.backgroundSecondary
                            : "transparent",
                      },
                    ]}
                  >
                    <View style={styles.roomText}>
                      <ThemedText style={styles.roomName}>
                        {item.name.trim() || item.reference}
                      </ThemedText>
                      {item.name.trim() ? (
                        <ThemedText
                          type="small"
                          style={{ color: theme.textSecondary }}
                        >
                          {item.reference}
                        </ThemedText>
                      ) : null}
                    </View>
                    {active ? (
                      <Feather name="check" size={18} color={theme.primary} />
                    ) : null}
                  </Pressable>
                );
              }}
            />
            <Pressable
              accessibilityRole="button"
              onPress={close}
              style={[styles.cancel, { borderColor: theme.border }]}
            >
              <ThemedText style={{ color: theme.primary }}>Annuler</ThemedText>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: Spacing.sm },
  input: {
    minHeight: Spacing.touchTarget,
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
  },
  inputLabel: { flex: 1, fontSize: 15 },
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  sheet: {
    maxHeight: "80%",
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    padding: Spacing.lg,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.sm,
  },
  title: { fontSize: 18, fontWeight: "700" },
  close: {
    minWidth: Spacing.touchTarget,
    minHeight: Spacing.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  row: {
    minHeight: Spacing.touchTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.sm,
    borderBottomWidth: 1,
  },
  roomText: { flex: 1, gap: Spacing.xs },
  roomName: { fontSize: 15, fontWeight: "600" },
  empty: { paddingVertical: Spacing.lg, textAlign: "center" },
  cancel: {
    minHeight: Spacing.touchTarget,
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.md,
    alignItems: "center",
    justifyContent: "center",
  },
});
