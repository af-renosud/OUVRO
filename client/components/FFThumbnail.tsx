import React, { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { fetchFFFile } from "@/lib/ff-api";
import type { FFFile } from "@/shared/ff";

/** URLs live only in mounted component state, never query cache or storage. */
type ThumbnailProps = {
  projectId: string;
  itemId: number;
  file?: FFFile;
  label: string;
  variant?: "card" | "detail";
  onOpen: () => void;
  opening?: boolean;
};
export function FFThumbnail(props: ThumbnailProps) {
  const { projectId, itemId, file } = props;
  return (
    <ThumbnailPreview
      key={`${projectId}:${itemId}:${file?.id}:${file?.available}`}
      {...props}
    />
  );
}

function ThumbnailPreview({
  projectId,
  itemId,
  file,
  label,
  variant = "card",
  onOpen,
  opening = false,
}: ThumbnailProps) {
  const { theme } = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const renewals = useRef(0);
  useEffect(() => {
    let active = true;
    if (file?.available) {
      fetchFFFile(projectId, itemId, file.id)
        .then((access) => {
          if (active) setUri(access.url);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    }
    return () => {
      active = false;
    };
  }, [projectId, itemId, file?.id, file?.available, attempt]);
  const onImageError = () => {
    setUri(null);
    setFailed(false);
    if (renewals.current < 1) {
      renewals.current += 1;
      setAttempt((value) => value + 1);
    } else setFailed(true);
  };
  const openLabel = `Voir l’image de ${label}`;
  const image = uri ? (
    <Image
      accessible={false}
      source={{ uri }}
      style={styles.image}
      resizeMode="contain"
      onError={onImageError}
    />
  ) : null;
  return (
    <View style={styles.container}>
      <View
        style={[
          styles.frame,
          {
            height: variant === "detail" ? 240 : 164,
            backgroundColor: theme.backgroundTertiary,
          },
        ]}
      >
        {image ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={openLabel}
            accessibilityState={{ disabled: opening, busy: opening }}
            disabled={opening}
            onPress={onOpen}
            style={styles.image}
          >
            {image}
          </Pressable>
        ) : (
          <View style={styles.placeholder}>
            <Feather
              name={failed ? "alert-circle" : "image"}
              size={28}
              color={theme.textSecondary}
            />
            <ThemedText
              type="small"
              style={styles.status}
              accessibilityLiveRegion="polite"
            >
              {!file
                ? "Aucune image de l’article"
                : !file.available
                  ? "Image indisponible dans ARCHIDOC"
                  : failed
                    ? "L’aperçu n’a pas pu être chargé."
                    : "Chargement de l’aperçu…"}
            </ThemedText>
            {failed ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Réessayer l’aperçu de ${label}`}
                onPress={() => {
                  renewals.current = 0;
                  setFailed(false);
                  setAttempt((value) => value + 1);
                }}
                style={styles.action}
              >
                <Feather name="refresh-cw" size={18} color={theme.primary} />
                <ThemedText type="small" style={{ color: theme.primary }}>
                  Réessayer l’aperçu
                </ThemedText>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
      {file?.available ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={openLabel}
          accessibilityState={{ disabled: opening, busy: opening }}
          disabled={opening}
          onPress={onOpen}
          style={styles.action}
        >
          <Feather name="maximize-2" size={17} color={theme.primary} />
          <ThemedText
            type="small"
            style={{ color: theme.primary, flexShrink: 1 }}
          >
            {opening ? "Obtention d’un nouvel accès…" : "Voir l’image"}
          </ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { gap: 4 },
  frame: {
    width: "100%",
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  image: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  placeholder: { padding: 12, gap: 8, alignItems: "center" },
  status: { textAlign: "center" },
  action: {
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
});
