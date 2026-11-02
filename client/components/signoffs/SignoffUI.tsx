import React, { type PropsWithChildren } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { BrandColors } from "@/constants/theme";
import { signoffStyles as s } from "./styles";

export function Action({
  label,
  onPress,
  disabled,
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
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: secondary
            ? theme.backgroundDefault
            : BrandColors.primary,
          borderColor: secondary ? theme.border : BrandColors.primary,
        },
        (disabled || pressed) && s.disabled,
      ]}
    >
      <ThemedText
        style={[s.buttonText, { color: secondary ? theme.text : "#FFFFFF" }]}
      >
        {label}
      </ThemedText>
    </Pressable>
  );
}

export function Section({
  title,
  children,
}: PropsWithChildren<{ title?: string }>) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        s.section,
        { backgroundColor: theme.backgroundDefault, borderColor: theme.border },
      ]}
    >
      {title ? <ThemedText style={s.heading}>{title}</ThemedText> : null}
      {children}
    </View>
  );
}

export function Notice({
  title,
  text,
  error = false,
}: {
  title: string;
  text?: string;
  error?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        s.notice,
        {
          backgroundColor: theme.backgroundSecondary,
          borderLeftColor: error ? BrandColors.error : BrandColors.accent,
        },
      ]}
    >
      <ThemedText style={s.label}>{title}</ThemedText>
      {text ? <ThemedText style={s.small}>{text}</ThemedText> : null}
    </View>
  );
}

export function Sheet({
  visible,
  title,
  onClose,
  children,
}: PropsWithChildren<{
  visible: boolean;
  title: string;
  onClose: () => void;
}>) {
  const { theme } = useTheme();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={s.overlay}>
        <View
          accessibilityViewIsModal
          style={[s.dialog, { backgroundColor: theme.backgroundDefault }]}
        >
          <ThemedText style={s.heading}>{title}</ThemedText>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12 }}
          >
            {children}
          </ScrollView>
          <Action label="Close" secondary onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

export function LoadingRows() {
  const { theme } = useTheme();
  return (
    <View accessibilityLabel="Loading sign-offs" style={{ gap: 10 }}>
      {[0, 1, 2].map((n) => (
        <View key={n} style={[s.skeleton, { backgroundColor: theme.border }]} />
      ))}
    </View>
  );
}

export const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "Unable to complete this action. Your entered content has been retained.";
export const dateLabel = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString() : "Not recorded";
export const receiptDisclaimer =
  "Receipt is not agreement, work completion, client approval or an identity-verified electronic signature. Opening an email is not acknowledgement. Sent means dispatch accepted, not guaranteed inbox delivery.";
