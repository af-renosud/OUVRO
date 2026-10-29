import React from "react";
import { Pressable, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { FFThumbnail } from "@/components/FFThumbnail";
import { useTheme } from "@/hooks/useTheme";
import { ffPrimaryImage } from "@/lib/ff-primary-image";
import {
  ffCategories,
  ffLocation,
  ffTitle,
  groupFFFiles,
} from "@/lib/ff-filters";
import type { FFItem } from "@/shared/ff";
import { ffReadable } from "./ff-display";
import { FFFileNotice, FFPreview, useFFFileAccess } from "./FFFiles";
import { styles } from "./ff.styles";

export function FFResultCard({
  item,
  projectId,
  onPress,
}: {
  item: FFItem;
  projectId: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const image = ffPrimaryImage(item);
  const access = useFFFileAccess(projectId, item.id);
  const documents = groupFFFiles(item.files).documents;
  const available = documents.filter((file) => file.available).length;
  return (
    <View
      style={[
        styles.card,
        { borderColor: theme.border, backgroundColor: theme.backgroundDefault },
      ]}
    >
      <FFThumbnail
        projectId={projectId}
        itemId={item.id}
        file={image}
        label={ffTitle(item)}
        opening={!!access.opening}
        onOpen={() => {
          if (image) void access.openFile(image);
        }}
      />
      <FFFileNotice access={access} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${ffTitle(item)}. ${item.itemCode || ""}. ${ffLocation(item)}. ${documents.length} documents joints à l’article, ${available} disponibles. Décision : ${ffReadable(item.decisionStatus)}${item.isDraft ? ". Brouillon" : ""}${item.isVerified === false ? ". Non vérifié" : ""}. Ouvrir l’article`}
        onPress={onPress}
        style={({ pressed }) => [
          { gap: 8, minHeight: 48 },
          {
            borderColor: theme.border,
            backgroundColor: theme.backgroundDefault,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <ThemedText style={[styles.eyebrow, { color: theme.primary }]}>
          {ffCategories[item.itemCategory]}
          {item.itemCode ? ` · ${item.itemCode}` : ""}
        </ThemedText>
        <View style={styles.row}>
          <ThemedText style={[styles.cardTitle, styles.flex]}>
            {ffTitle(item)}
          </ThemedText>
          <Feather name="chevron-right" size={20} color={theme.primary} />
        </View>
        {item.manufacturer?.name ? (
          <ThemedText type="small">{item.manufacturer.name}</ThemedText>
        ) : null}
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          {ffLocation(item)}
        </ThemedText>
        <View style={styles.row}>
          <Feather name="file-text" size={16} color={theme.primary} />
          <ThemedText type="small" style={styles.flex}>
            {documents.length
              ? `${documents.length} document${documents.length !== 1 ? "s" : ""} · ${available} disponible${available !== 1 ? "s" : ""}`
              : "Aucun document joint à l’article"}
          </ThemedText>
        </View>
        <View style={styles.chips}>
          <ThemedText style={[styles.badge, { color: theme.primary }]}>
            Décision : {ffReadable(item.decisionStatus)}
          </ThemedText>
          {item.isDraft ? (
            <ThemedText style={styles.badge}>Brouillon</ThemedText>
          ) : null}
          {item.isVerified === false ? (
            <ThemedText style={styles.badge}>Non vérifié</ThemedText>
          ) : null}
        </View>
      </Pressable>
      {access.preview ? <FFPreview access={access} /> : null}
    </View>
  );
}
