import React, { useEffect, useState } from "react";
import {
  View,
  StyleSheet,
  Pressable,
  TextInput,
  ActivityIndicator,
  Alert,
  Image,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation, useRoute, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useQuery } from "@tanstack/react-query";
import { ThemedText } from "@/components/ThemedText";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { OuvroScreenHeader } from "@/components/OuvroScreenHeader";
import { ArchidocRoomPicker } from "@/components/ArchidocRoomPicker";
import { useTheme } from "@/hooks/useTheme";
import { Spacing, BorderRadius, BrandColors } from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import type { RoomSelection } from "@/lib/archidoc-types";
import {
  getProjectRoomsOfflineFirst,
  type ProjectRoomListResult,
} from "@/lib/offline-rooms";
import {
  offlinePlanChangeService,
  type PendingPlanChange,
} from "@/lib/offline-plan-changes";
import {
  PLAN_CHANGE_MAX_DESCRIPTION,
  PLAN_CHANGE_MAX_MEDIA,
  PLAN_CHANGE_MAX_TITLE,
  isPlanChangeVideo,
  normalizePlanChangeMime,
  planChangeRoomLabel,
  validatePlanChangeContent,
  validatePlanChangeMedia,
} from "@shared/plan-change";

type DraftMedia = {
  uri: string;
  mimeType: string;
  fileName?: string;
  fileSize?: number;
  /** Video duration in milliseconds, when the picker reports it. */
  duration?: number;
  annotated?: boolean;
};

/** Recordings are capped so they stay well under ARCHIDOC's 100 MB video limit. */
const MAX_RECORDING_SECONDS = 180;

function formatDuration(ms?: number): string {
  if (!ms || ms <= 0) return "";
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function statusLabel(c: PendingPlanChange): string {
  switch (c.syncState) {
    case "complete":
      return c.reference
        ? `Envoyé — ${c.reference}`
        : c.duplicate
          ? "Envoyé (déjà reçu par ARCHIDOC)"
          : "Envoyé";
    case "uploading":
      return "Envoi des fichiers…";
    case "sending":
      return "Envoi à ARCHIDOC…";
    case "failed":
      return c.lastSyncError || "Échec de l'envoi";
    default:
      return c.lastSyncError
        ? `En attente — ${c.lastSyncError}`
        : "En file d'attente";
  }
}

function useProjectPlanChanges(projectId: string): PendingPlanChange[] {
  const [captures, setCaptures] = useState<PendingPlanChange[]>(() =>
    offlinePlanChangeService.getCaptures(projectId),
  );
  useEffect(() => {
    const refresh = () =>
      setCaptures(offlinePlanChangeService.getCaptures(projectId));
    refresh();
    return offlinePlanChangeService.subscribe(refresh);
  }, [projectId]);
  return captures;
}

export default function PlanChangeScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "PlanChange">>();
  const { projectId, projectName } = route.params;

  const [media, setMedia] = useState<DraftMedia[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [roomSelection, setRoomSelection] = useState<RoomSelection>();
  const [saving, setSaving] = useState(false);
  const [lastLocalId, setLastLocalId] = useState<string>();
  const captures = useProjectPlanChanges(projectId);

  // The annotation screen returns the edited JPEG for one draft photo. Apply it
  // only if that slot still holds the photo that was opened for annotation.
  const annotatedMedia = route.params.annotatedMedia;
  const [appliedAnnotation, setAppliedAnnotation] =
    useState<typeof annotatedMedia>();
  if (appliedAnnotation !== annotatedMedia) {
    setAppliedAnnotation(annotatedMedia);
    if (annotatedMedia)
      setMedia((prev) =>
        prev.map((m, i) =>
          i === annotatedMedia.index &&
          m.uri === annotatedMedia.sourceUri &&
          !isPlanChangeVideo(m.mimeType)
            ? {
                uri: annotatedMedia.uri,
                mimeType: "image/jpeg",
                fileName: `plan-change-annotated-${Date.now()}.jpg`,
                fileSize: undefined,
                annotated: true,
              }
            : m,
        ),
      );
  }
  useEffect(() => {
    if (annotatedMedia) navigation.setParams({ annotatedMedia: undefined });
  }, [annotatedMedia, navigation]);

  const annotatePhoto = (item: DraftMedia, index: number) => {
    if (isPlanChangeVideo(item.mimeType) || saving) return;
    navigation.navigate("Annotation", {
      file: {
        objectId: `local-plan-change-photo-${index}`,
        objectName: `plan-change-photo-${index}.jpg`,
        originalName: `Photo ${index + 1}`,
        contentType: item.mimeType,
        size: item.fileSize ?? 0,
        projectId,
        category: "photos",
        createdAt: new Date().toISOString(),
      },
      signedUrl: item.uri,
      projectId,
      projectName,
      returnScreen: "PlanChange",
      returnRouteKey: route.key,
      mediaIndex: index,
      mediaSourceUri: item.uri,
    });
  };
  const lastCapture = captures.find((c) => c.localId === lastLocalId);
  const earlier = captures.filter((c) => c.localId !== lastLocalId).slice(0, 5);

  const {
    data: roomsResult,
    isLoading: roomsLoading,
    isError: roomsError,
  } = useQuery<ProjectRoomListResult>({
    queryKey: ["archidoc-project-rooms", projectId],
    queryFn: () => getProjectRoomsOfflineFirst(projectId),
    staleTime: 0,
    retry: false,
  });
  const rooms = roomsError ? [] : (roomsResult?.rooms ?? []);

  const remaining = PLAN_CHANGE_MAX_MEDIA - media.length;

  const addAssets = (assets: ImagePicker.ImagePickerAsset[]) => {
    const accepted: DraftMedia[] = [];
    const problems = new Set<string>();
    for (const asset of assets) {
      const mimeType = normalizePlanChangeMime(
        asset.mimeType ?? asset.type,
        asset.fileName ?? asset.uri,
      );
      const problem = validatePlanChangeMedia(mimeType, asset.fileSize);
      if (problem || !mimeType) {
        problems.add(problem ?? "Fichier invalide.");
        continue;
      }
      accepted.push({
        uri: asset.uri,
        mimeType,
        fileName: asset.fileName ?? undefined,
        fileSize: asset.fileSize ?? undefined,
        duration: asset.duration ?? undefined,
      });
    }
    const room = PLAN_CHANGE_MAX_MEDIA - media.length;
    if (accepted.length > room)
      problems.add(`${PLAN_CHANGE_MAX_MEDIA} photos ou vidéos maximum.`);
    setMedia((prev) => [...prev, ...accepted.slice(0, room)]);
    if (problems.size)
      Alert.alert("Fichier non ajouté", Array.from(problems).join("\n"));
  };

  const openCamera = async (kind: "photo" | "video") => {
    if (remaining <= 0) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Appareil photo désactivé",
        "Autorisez l'appareil photo pour OUVRO dans les Réglages, ou choisissez un fichier dans la bibliothèque.",
      );
      return;
    }
    const result = await ImagePicker.launchCameraAsync(
      kind === "photo"
        ? { mediaTypes: ["images"], quality: 0.85, exif: false }
        : {
            mediaTypes: ["videos"],
            videoMaxDuration: MAX_RECORDING_SECONDS,
            // 640×480 keeps a 3-minute recording far below 100 MB on iOS.
            videoQuality:
              ImagePicker.UIImagePickerControllerQualityType.VGA640x480,
          },
    );
    if (!result.canceled) addAssets(result.assets);
  };

  const pickFromLibrary = async () => {
    if (remaining <= 0) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      quality: 0.85,
      exif: false,
      // iOS re-encodes picked videos to 720p H.264 so most fit under 100 MB.
      videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
    });
    if (!result.canceled) addAssets(result.assets);
  };

  const contentError = validatePlanChangeContent({
    title,
    description,
    mediaCount: media.length,
  });

  const send = async () => {
    if (contentError) {
      Alert.alert("Modification de plan", contentError);
      return;
    }
    setSaving(true);
    try {
      const localId = await offlinePlanChangeService.addCapture({
        projectId,
        projectName,
        title,
        description,
        room: roomSelection ? planChangeRoomLabel(roomSelection) : undefined,
        media,
      });
      setLastLocalId(localId);
      setMedia([]);
      setTitle("");
      setDescription("");
      setRoomSelection(undefined);
    } catch (error) {
      Alert.alert(
        "Enregistrement impossible",
        error instanceof Error ? error.message : "Erreur inconnue",
      );
    } finally {
      setSaving(false);
    }
  };

  const renderStatus = (c: PendingPlanChange, prominent: boolean) => {
    const color =
      c.syncState === "complete"
        ? theme.success
        : c.syncState === "failed"
          ? theme.error
          : theme.textSecondary;
    const icon =
      c.syncState === "complete"
        ? "check-circle"
        : c.syncState === "failed"
          ? "alert-circle"
          : "clock";
    return (
      <View
        key={c.localId}
        testID={`plan-change-status-${c.localId}`}
        style={[
          styles.statusRow,
          {
            borderColor: theme.border,
            backgroundColor: theme.backgroundDefault,
          },
          prominent && { borderColor: color },
        ]}
      >
        <Feather name={icon} size={prominent ? 22 : 18} color={color} />
        <View style={{ flex: 1 }}>
          {!prominent ? (
            <ThemedText style={styles.statusTitle} numberOfLines={1}>
              {c.title || c.description || `${c.media.length} fichier(s)`}
            </ThemedText>
          ) : null}
          <ThemedText
            style={[
              prominent ? styles.statusProminent : styles.statusText,
              { color },
            ]}
          >
            {statusLabel(c)}
          </ThemedText>
        </View>
        {c.syncState === "failed" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Réessayer l'envoi"
            onPress={() => offlinePlanChangeService.retryCapture(c.localId)}
            hitSlop={8}
          >
            <Feather name="refresh-cw" size={18} color={BrandColors.accent} />
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.backgroundRoot }]}>
      <OuvroScreenHeader
        onBack={() => navigation.goBack()}
        projectId={projectId}
        projectName={projectName}
      />
      <KeyboardAwareScrollViewCompat
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + Spacing.xl },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <ThemedText style={styles.heading}>Modification de plan</ThemedText>
        <ThemedText style={[styles.subheading, { color: theme.textTertiary }]}>
          {projectName}
        </ThemedText>

        {lastCapture ? renderStatus(lastCapture, true) : null}

        <View style={styles.sectionHeader}>
          <ThemedText style={styles.label}>Photos et vidéos</ThemedText>
          <ThemedText style={[styles.counter, { color: theme.textTertiary }]}>
            {media.length}/{PLAN_CHANGE_MAX_MEDIA}
          </ThemedText>
        </View>
        {media.length ? (
          <View style={styles.photoGrid}>
            {media.map((p, index) => (
              <View key={`${p.uri}-${index}`} style={styles.thumbWrap}>
                {isPlanChangeVideo(p.mimeType) ? (
                  <View
                    style={[
                      styles.thumb,
                      styles.videoThumb,
                      { backgroundColor: theme.backgroundSecondary },
                    ]}
                  >
                    <Feather
                      name="video"
                      size={22}
                      color={BrandColors.accent}
                    />
                    <ThemedText style={styles.videoMeta}>
                      {[
                        formatDuration(p.duration),
                        p.fileSize
                          ? `${Math.max(1, Math.round(p.fileSize / 1024 / 1024))} Mo`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </ThemedText>
                  </View>
                ) : (
                  <Pressable
                    testID={`plan-change-annotate-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Annoter la photo ${index + 1}`}
                    disabled={saving}
                    onPress={() => annotatePhoto(p, index)}
                  >
                    <Image source={{ uri: p.uri }} style={styles.thumb} />
                    <View
                      style={[
                        styles.annotateBadge,
                        p.annotated && { backgroundColor: BrandColors.accent },
                      ]}
                    >
                      <Feather name="edit-2" size={12} color="#FFFFFF" />
                    </View>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Retirer le fichier ${index + 1}`}
                  style={styles.removeThumb}
                  hitSlop={8}
                  onPress={() =>
                    setMedia((prev) => prev.filter((_, i) => i !== index))
                  }
                >
                  <Feather name="x" size={14} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
        {media.some((m) => !isPlanChangeVideo(m.mimeType)) ? (
          <ThemedText style={[styles.hint, { color: theme.textTertiary }]}>
            Touchez une photo pour l’annoter.
          </ThemedText>
        ) : null}
        <View style={styles.photoButtons}>
          <Pressable
            testID="plan-change-take-photo"
            accessibilityRole="button"
            disabled={remaining <= 0 || saving}
            onPress={() => openCamera("photo")}
            style={[
              styles.secondaryButton,
              {
                borderColor: theme.border,
                backgroundColor: theme.backgroundDefault,
              },
              (remaining <= 0 || saving) && styles.disabled,
            ]}
          >
            <Feather name="camera" size={18} color={BrandColors.accent} />
            <ThemedText style={styles.secondaryText}>Photo</ThemedText>
          </Pressable>
          <Pressable
            testID="plan-change-record-video"
            accessibilityRole="button"
            accessibilityLabel="Filmer une vidéo"
            disabled={remaining <= 0 || saving}
            onPress={() => openCamera("video")}
            style={[
              styles.secondaryButton,
              {
                borderColor: theme.border,
                backgroundColor: theme.backgroundDefault,
              },
              (remaining <= 0 || saving) && styles.disabled,
            ]}
          >
            <Feather name="video" size={18} color={BrandColors.accent} />
            <ThemedText style={styles.secondaryText}>Vidéo</ThemedText>
          </Pressable>
          <Pressable
            testID="plan-change-pick-library"
            accessibilityRole="button"
            disabled={remaining <= 0 || saving}
            onPress={pickFromLibrary}
            style={[
              styles.secondaryButton,
              {
                borderColor: theme.border,
                backgroundColor: theme.backgroundDefault,
              },
              (remaining <= 0 || saving) && styles.disabled,
            ]}
          >
            <Feather name="image" size={18} color={BrandColors.accent} />
            <ThemedText style={styles.secondaryText}>Bibliothèque</ThemedText>
          </Pressable>
        </View>

        <ThemedText style={styles.label}>Titre</ThemedText>
        <TextInput
          testID="plan-change-title"
          value={title}
          onChangeText={setTitle}
          maxLength={PLAN_CHANGE_MAX_TITLE}
          placeholder="Ex. : Déplacement de la cloison cuisine"
          placeholderTextColor={theme.textMuted}
          style={[
            styles.input,
            {
              color: theme.text,
              borderColor: theme.border,
              backgroundColor: theme.backgroundDefault,
            },
          ]}
        />

        <ThemedText style={styles.label}>Description</ThemedText>
        <TextInput
          testID="plan-change-description"
          value={description}
          onChangeText={setDescription}
          maxLength={PLAN_CHANGE_MAX_DESCRIPTION}
          multiline
          textAlignVertical="top"
          placeholder="Décrivez la modification…"
          placeholderTextColor={theme.textMuted}
          style={[
            styles.input,
            styles.multiline,
            {
              color: theme.text,
              borderColor: theme.border,
              backgroundColor: theme.backgroundDefault,
            },
          ]}
        />

        <ThemedText style={styles.label}>Pièce (facultatif)</ThemedText>
        <ArchidocRoomPicker
          projectId={projectId}
          rooms={rooms}
          value={roomSelection}
          onChange={setRoomSelection}
          loading={roomsLoading}
          error={roomsError}
          errorMessage={
            roomsError ? "Liste des pièces indisponible" : undefined
          }
        />

        <Pressable
          testID="plan-change-send"
          accessibilityRole="button"
          disabled={saving || !!contentError}
          onPress={send}
          style={[
            styles.primaryButton,
            (saving || !!contentError) && styles.disabled,
          ]}
        >
          {saving ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Feather name="send" size={18} color="#FFFFFF" />
              <ThemedText style={styles.primaryText}>Envoyer</ThemedText>
            </>
          )}
        </Pressable>
        <ThemedText style={[styles.hint, { color: theme.textTertiary }]}>
          Photos 20 Mo max, vidéos 100 Mo max (3 min en tournage). Hors
          connexion, la capture est conservée et envoyée automatiquement dans
          l’ordre.
        </ThemedText>

        {earlier.length ? (
          <>
            <ThemedText style={[styles.label, { marginTop: Spacing.lg }]}>
              Envois récents
            </ThemedText>
            {earlier.map((c) => renderStatus(c, false))}
          </>
        ) : null}
      </KeyboardAwareScrollViewCompat>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.sm },
  heading: { fontSize: 22, fontWeight: "700" },
  subheading: { fontSize: 14, marginBottom: Spacing.sm },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: Spacing.sm,
  },
  label: { fontSize: 15, fontWeight: "600", marginTop: Spacing.sm },
  counter: { fontSize: 13 },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm },
  thumbWrap: { width: 76, height: 76 },
  thumb: { width: 76, height: 76, borderRadius: BorderRadius.sm },
  videoThumb: { alignItems: "center", justifyContent: "center", gap: 4 },
  videoMeta: { fontSize: 11 },
  removeThumb: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  annotateBadge: {
    position: "absolute",
    bottom: 4,
    left: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  photoButtons: { flexDirection: "row", gap: Spacing.sm },
  secondaryButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: BorderRadius.md,
  },
  secondaryText: { fontSize: 15, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    fontSize: 16,
  },
  multiline: { minHeight: 120 },
  primaryButton: {
    marginTop: Spacing.lg,
    minHeight: 52,
    borderRadius: BorderRadius.md,
    backgroundColor: BrandColors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
  },
  primaryText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  disabled: { opacity: 0.5 },
  hint: { fontSize: 13, textAlign: "center" },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginTop: Spacing.xs,
  },
  statusTitle: { fontSize: 14, fontWeight: "600" },
  statusText: { fontSize: 13 },
  statusProminent: { fontSize: 16, fontWeight: "700" },
});
