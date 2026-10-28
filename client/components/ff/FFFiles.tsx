import React, { useEffect, useRef, useState } from "react";
import { Image, Linking, Modal, Pressable, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackgroundView } from "@/components/BackgroundView";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { fetchFFFile, FFApiError, isHttpUrl } from "@/lib/ff-api";
import type { FFFile } from "@/shared/ff";
import { FFButton } from "./FFControls";
import { ffFileKinds } from "./ff-display";
import { styles } from "./ff.styles";

/** Ephemeral access only. Each open/retry resolves IDs again; accessUrl is never read. */
export function useFFFileAccess(projectId: string, itemId: number) {
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    file: FFFile;
    url: string | null;
  } | null>(null);
  const retry = useRef<(() => void) | null>(null);
  const active = useRef(true);
  const busy = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      generation.current += 1;
    };
  }, []);
  const openLink = async (url: string) => {
    setError(null);
    retry.current = () => {
      void openLink(url);
    };
    if (!isHttpUrl(url)) {
      setError("Ce lien n’est pas une adresse HTTP(S) valide.");
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      if (active.current)
        setError("Impossible d’ouvrir ce lien sur cet appareil. Réessayez.");
    }
  };
  const openFile = async (file: FFFile) => {
    if (!file.available || busy.current) return;
    busy.current = true;
    const request = ++generation.current;
    setOpening(file.id);
    setError(null);
    retry.current = () => {
      void openFile(file);
    };
    try {
      const access = await fetchFFFile(projectId, itemId, file.id);
      if (!active.current || generation.current !== request) return;
      if (
        access.source === "inline" ||
        file.kind !== "attachment" ||
        /\.(png|jpe?g|gif|webp|bmp)(?:$|\?)/i.test(file.name || "")
      ) {
        setPreview({ file, url: access.url });
      } else await Linking.openURL(access.url);
    } catch (failure) {
      if (active.current && generation.current === request)
        setError(
          failure instanceof FFApiError
            ? failure.message
            : "Impossible d’ouvrir le fichier. Demandez un nouvel accès.",
        );
    } finally {
      if (active.current && generation.current === request) {
        busy.current = false;
        setOpening(null);
      }
    }
  };
  return {
    opening,
    error,
    preview,
    openFile,
    openLink,
    retry: () => retry.current?.(),
    closePreview: () => {
      generation.current += 1;
      busy.current = false;
      setOpening(null);
      setPreview(null);
      setError(null);
      retry.current = null;
    },
    imageFailed: () => {
      setPreview((value) => (value ? { ...value, url: null } : null));
      setError("L’image n’a pas pu être chargée. Demandez un nouvel accès.");
    },
  };
}
export type FFFileAccessController = ReturnType<typeof useFFFileAccess>;
export function FFFiles({
  files,
  access,
  emptyLabel = "Aucun fichier joint.",
}: {
  files: FFFile[];
  access: FFFileAccessController;
  emptyLabel?: string;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {!files.length ? (
        <ThemedText style={{ color: theme.textSecondary }}>
          {emptyLabel}
        </ThemedText>
      ) : (
        files.map((file) => {
          const disabled = !file.available || !!access.opening;
          const size =
            file.size == null
              ? ""
              : file.size < 1024 * 1024
                ? ` · ${Math.ceil(file.size / 1024)} Ko`
                : ` · ${(file.size / (1024 * 1024)).toFixed(1)} Mo`;
          return (
            <Pressable
              key={file.id}
              accessibilityRole="button"
              accessibilityLabel={`${file.name || ffFileKinds[file.kind]}, ${file.available ? "ouvrir" : "indisponible"}`}
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => {
                void access.openFile(file);
              }}
              style={[
                styles.file,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.backgroundDefault,
                },
              ]}
            >
              <Feather
                name={file.kind === "attachment" ? "file-text" : "image"}
                size={22}
                color={file.available ? theme.primary : theme.textTertiary}
              />
              <View style={styles.flex}>
                <ThemedText style={{ fontWeight: "600" }}>
                  {file.name || ffFileKinds[file.kind]}
                </ThemedText>
                <ThemedText
                  type="small"
                  style={{
                    color: file.available ? theme.textSecondary : theme.error,
                  }}
                >
                  {!file.available
                    ? "Indisponible · référence non prise en charge"
                    : access.opening === file.id
                      ? "Obtention d’un nouvel accès…"
                      : `${ffFileKinds[file.kind]} · Disponible${size}`}
                </ThemedText>
              </View>
              {file.available ? (
                <Feather name="external-link" size={17} color={theme.primary} />
              ) : null}
            </Pressable>
          );
        })
      )}
    </View>
  );
}
export function FFFileNotice({ access }: { access: FFFileAccessController }) {
  const { theme } = useTheme();
  return access.error ? (
    <View
      accessibilityRole="alert"
      style={[
        styles.panel,
        {
          borderColor: theme.error,
          backgroundColor: theme.backgroundSecondary,
        },
      ]}
    >
      <ThemedText>{access.error}</ThemedText>
      <FFButton
        secondary
        label={access.opening ? "Obtention d’un nouvel accès…" : "Réessayer"}
        disabled={!!access.opening}
        onPress={access.retry}
      />
    </View>
  ) : null;
}
export function FFPreview({ access }: { access: FFFileAccessController }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={!!access.preview}
      animationType="fade"
      onRequestClose={access.closePreview}
    >
      <BackgroundView
        style={[
          styles.page,
          {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={[styles.header, { borderColor: theme.border }]}>
          <ThemedText style={styles.flex}>
            {access.preview?.file.name || "Aperçu"}
          </ThemedText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Fermer l’aperçu"
            style={styles.icon}
            onPress={access.closePreview}
          >
            <Feather name="x" size={24} color={theme.text} />
          </Pressable>
        </View>
        {access.preview?.url ? (
          <Image
            accessibilityLabel={access.preview.file.name || "Aperçu du fichier"}
            source={{ uri: access.preview.url }}
            style={styles.preview}
            resizeMode="contain"
            onError={access.imageFailed}
          />
        ) : (
          <View style={[styles.content, styles.flex]}>
            <ThemedText>{access.error || "Aperçu indisponible."}</ThemedText>
          </View>
        )}
        <View style={styles.content}>
          <FFButton
            label={
              access.opening
                ? "Obtention d’un nouvel accès…"
                : "Recharger avec un nouvel accès"
            }
            disabled={!!access.opening}
            onPress={() => {
              if (access.preview) void access.openFile(access.preview.file);
            }}
          />
        </View>
      </BackgroundView>
    </Modal>
  );
}
