import React, { useEffect, useState } from "react";
import { View, StyleSheet, ActivityIndicator } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, BrandColors } from "@/constants/theme";
import { fetchPvMediaUrl } from "@/lib/pv-items-api";
import type { PvItemMedia } from "@shared/pv-items";

type Props = {
  projectId: string;
  itemId: number;
  media: PvItemMedia;
  size: number;
};

/**
 * Photo thumbnails request a fresh temporary link each time they mount (so
 * only cards actually rendered by the list fetch links). Links live only in
 * component state and are never cached on disk. Video/audio show an icon.
 */
export function PvMediaThumb({ projectId, itemId, media, size }: Props) {
  const { theme } = useTheme();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isPhoto = media.mediaType === "photo";

  useEffect(() => {
    if (!isPhoto) return;
    let active = true;
    fetchPvMediaUrl(projectId, itemId, media.index).then(
      (u) => active && setUrl(u),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [isPhoto, projectId, itemId, media.index]);

  const box = [
    styles.box,
    { width: size, height: size, backgroundColor: theme.backgroundSecondary },
  ];
  if (isPhoto && url && !failed)
    return (
      <Image
        source={{ uri: url }}
        style={box}
        contentFit="cover"
        cachePolicy="none"
        onError={() => setFailed(true)}
        accessibilityLabel="Photo"
      />
    );
  return (
    <View style={box}>
      {isPhoto && !failed ? (
        <ActivityIndicator size="small" color={BrandColors.accent} />
      ) : (
        <Feather
          name={
            media.mediaType === "video"
              ? "video"
              : media.mediaType === "audio"
                ? "mic"
                : "image"
          }
          size={Math.round(size * 0.4)}
          color={failed ? theme.textTertiary : BrandColors.accent}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: BorderRadius.sm,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
});
