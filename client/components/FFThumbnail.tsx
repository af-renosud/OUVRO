import React, { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTheme } from "@/hooks/useTheme";
import { fetchFFFile } from "@/lib/ff-api";
import type { FFFile } from "@/shared/ff";

/** URLs live only in mounted component state, never query cache or storage. */
export function FFThumbnail({
  projectId,
  itemId,
  file,
}: {
  projectId: string;
  itemId: number;
  file?: FFFile;
}) {
  return (
    <ThumbnailPreview
      key={`${projectId}:${itemId}:${file?.id}:${file?.available}`}
      projectId={projectId}
      itemId={itemId}
      file={file}
    />
  );
}

function ThumbnailPreview({
  projectId,
  itemId,
  file,
}: {
  projectId: string;
  itemId: number;
  file?: FFFile;
}) {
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
  return (
    <View style={[styles.frame, { backgroundColor: theme.backgroundTertiary }]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={styles.image}
          resizeMode="cover"
          onError={onImageError}
        />
      ) : failed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Réessayer l’aperçu"
          onPress={() => {
            renewals.current = 0;
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
          style={styles.image}
        >
          <Feather name="refresh-cw" size={21} color={theme.textSecondary} />
        </Pressable>
      ) : (
        <Feather
          name={file?.available ? "image" : "box"}
          size={25}
          color={theme.textTertiary}
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  frame: {
    width: 76,
    height: 88,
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
});
