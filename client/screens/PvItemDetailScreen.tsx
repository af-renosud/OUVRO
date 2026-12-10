import React, { useEffect, useState } from "react";
import {
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation, useRoute, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { ThemedText } from "@/components/ThemedText";
import { OuvroScreenHeader } from "@/components/OuvroScreenHeader";
import {
  SeverityBadge,
  StatusBadge,
  pvLotText,
} from "@/components/PvItemBadges";
import { useTheme } from "@/hooks/useTheme";
import { Spacing, BorderRadius, BrandColors } from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { fetchPvMediaUrl } from "@/lib/pv-items-api";
import type { PvItemMedia } from "@shared/pv-items";

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return value;
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Fetches a fresh link every time it is called; nothing is stored. */
function useFreshLink(
  projectId: string,
  itemId: number,
  index: number,
  enabled: boolean,
) {
  const [state, setState] = useState<{
    url: string | null;
    error: string | null;
  }>({ url: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    fetchPvMediaUrl(projectId, itemId, index).then(
      (url) => active && setState({ url, error: null }),
      (e: Error) => active && setState({ url: null, error: e.message }),
    );
    return () => {
      active = false;
    };
  }, [projectId, itemId, index, enabled, attempt]);
  return {
    ...state,
    retry: () => {
      setState({ url: null, error: null });
      setAttempt((a) => a + 1);
    },
  };
}

function VideoPlayer({ url }: { url: string }) {
  const player = useVideoPlayer(url, (p) => p.play());
  return (
    <VideoView
      player={player}
      style={styles.video}
      contentFit="contain"
      nativeControls
    />
  );
}

function AudioPlayer({ url, duration }: { url: string; duration: string }) {
  const player = useAudioPlayer(url);
  const status = useAudioPlayerStatus(player);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        if (status.playing) player.pause();
        else {
          if (status.didJustFinish) player.seekTo(0);
          player.play();
        }
      }}
      style={styles.mediaButton}
    >
      <Feather
        name={status.playing ? "pause" : "play"}
        size={18}
        color="#FFFFFF"
      />
      <ThemedText style={styles.mediaButtonText}>
        {status.playing ? "Pause" : "Écouter"} {duration}
      </ThemedText>
    </Pressable>
  );
}

function MediaBlock({
  projectId,
  itemId,
  media,
}: {
  projectId: string;
  itemId: number;
  media: PvItemMedia;
}) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  // Photos load immediately; video/audio only when the user asks to play.
  const [requested, setRequested] = useState(media.mediaType === "photo");
  const { url, error, retry } = useFreshLink(
    projectId,
    itemId,
    media.index,
    requested,
  );
  const sizeMb =
    media.sizeBytes != null
      ? ` · ${Math.max(1, Math.round(media.sizeBytes / 1024 / 1024))} Mo`
      : "";

  if (error)
    return (
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        style={[styles.mediaError, { borderColor: theme.border }]}
      >
        <Feather name="alert-circle" size={18} color={theme.textTertiary} />
        <ThemedText style={{ color: theme.textSecondary, flex: 1 }}>
          Fichier indisponible. Toucher pour réessayer.
        </ThemedText>
      </Pressable>
    );

  if (media.mediaType === "photo")
    return url ? (
      <Image
        source={{ uri: url }}
        style={[styles.photo, { width: width - Spacing.lg * 2 }]}
        contentFit="contain"
        cachePolicy="none"
        accessibilityLabel={media.fileName ?? "Photo"}
      />
    ) : (
      <View
        style={[
          styles.photo,
          styles.placeholder,
          { backgroundColor: theme.backgroundSecondary },
        ]}
      >
        <ActivityIndicator color={BrandColors.accent} />
      </View>
    );

  if (!requested)
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => setRequested(true)}
        style={styles.mediaButton}
      >
        <Feather
          name={media.mediaType === "video" ? "video" : "mic"}
          size={18}
          color="#FFFFFF"
        />
        <ThemedText style={styles.mediaButtonText}>
          {media.mediaType === "video" ? "Lire la vidéo" : "Charger l’audio"}{" "}
          {formatDuration(media.durationSeconds)}
          {sizeMb}
        </ThemedText>
      </Pressable>
    );

  if (!url) return <ActivityIndicator color={BrandColors.accent} />;
  return media.mediaType === "video" ? (
    <VideoPlayer url={url} />
  ) : (
    <AudioPlayer url={url} duration={formatDuration(media.durationSeconds)} />
  );
}

export default function PvItemDetailScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "PvItemDetail">>();
  const { projectId, projectName, item } = route.params;

  const fields: [string, string | null][] = [
    ["Type", item.type === "reserve" ? "Réserve" : "Défaut"],
    ["Localisation", item.location],
    ["Lot", pvLotText(item)],
    ["Entreprise", item.contractorName || "Non assigné"],
    ["Échéance", formatDate(item.dueDate)],
    ["Délai légal", formatDate(item.legalDeadline)],
    ["Inscrit au PV", item.inFormalPv ? "Oui" : "Non"],
    ["Créé le", formatDate(item.createdAt)],
    ["Mis à jour le", formatDate(item.updatedAt)],
    ["Origine", item.origin === "ouvro" ? "OUVRO" : "ARCHIDOC"],
  ];

  return (
    <View style={[styles.container, { backgroundColor: theme.backgroundRoot }]}>
      <OuvroScreenHeader
        onBack={() => navigation.goBack()}
        projectId={projectId}
        projectName={projectName}
      />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + Spacing.xl },
        ]}
      >
        <ThemedText style={styles.title}>
          {item.title || "Sans titre"}
        </ThemedText>
        <View style={styles.badges}>
          <StatusBadge status={item.status} group={item.statusGroup} />
          {item.severity ? <SeverityBadge severity={item.severity} /> : null}
        </View>
        {item.description ? (
          <ThemedText style={styles.description}>{item.description}</ThemedText>
        ) : null}
        <View
          style={[
            styles.fields,
            {
              backgroundColor: theme.backgroundDefault,
              borderColor: theme.border,
            },
          ]}
        >
          {fields
            .filter(([, v]) => v)
            .map(([label, value]) => (
              <View key={label} style={styles.fieldRow}>
                <ThemedText
                  style={[styles.fieldLabel, { color: theme.textTertiary }]}
                >
                  {label}
                </ThemedText>
                <ThemedText style={styles.fieldValue}>{value}</ThemedText>
              </View>
            ))}
        </View>
        {item.media.length ? (
          <>
            <ThemedText style={styles.section}>
              Médias ({item.media.length})
            </ThemedText>
            {item.media.map((m) => (
              <MediaBlock
                key={m.index}
                projectId={projectId}
                itemId={item.id}
                media={m}
              />
            ))}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md },
  title: { fontSize: 22, fontWeight: "700" },
  badges: { flexDirection: "row", gap: Spacing.sm, flexWrap: "wrap" },
  description: { fontSize: 16, lineHeight: 22 },
  fields: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  fieldRow: { flexDirection: "row", gap: Spacing.md },
  fieldLabel: { width: 110, fontSize: 14 },
  fieldValue: { flex: 1, fontSize: 14, fontWeight: "600" },
  section: { fontSize: 16, fontWeight: "700", marginTop: Spacing.sm },
  photo: { height: 260, borderRadius: BorderRadius.md },
  placeholder: { alignItems: "center", justifyContent: "center" },
  video: { width: "100%", height: 240, borderRadius: BorderRadius.md },
  mediaButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    minHeight: 48,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.md,
    backgroundColor: BrandColors.primary,
  },
  mediaButtonText: { color: "#FFFFFF", fontWeight: "600" },
  mediaError: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
  },
});
