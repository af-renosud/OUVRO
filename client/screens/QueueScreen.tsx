import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  FlatList,
  StyleSheet,
  RefreshControl,
  Pressable,
  ActivityIndicator,
  Alert,
  Platform,
  Image,
  Linking,
  Modal,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { Card } from "@/components/Card";
import { HeaderTitle } from "@/components/HeaderTitle";
import { useTheme } from "@/hooks/useTheme";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { useOfflineTasks } from "@/hooks/useOfflineTasks";
import { useOfflineAnnotations } from "@/hooks/useOfflineAnnotations";
import { useDQESync } from "@/hooks/useDQESync";
import { useSnagSync } from "@/hooks/useSnagSync";
import {
  Colors,
  Spacing,
  BorderRadius,
  Typography,
  BrandColors,
} from "@/constants/theme";
import type {
  RootStackParamList,
  MediaItem,
} from "@/navigation/RootStackNavigator";
import type {
  OfflineObservation,
  ObservationSyncState,
} from "@/lib/offline-sync";
import type { OfflineTask, TaskSyncState } from "@/lib/offline-tasks";
import type {
  OfflineAnnotation,
  AnnotationSyncState,
} from "@/lib/offline-annotations";
import { isMissingProjectId } from "@/lib/project-guard";
import { offlineSyncService } from "@/lib/offline-sync";
import { offlineTaskService } from "@/lib/offline-tasks";
import { offlineAnnotationService } from "@/lib/offline-annotations";
import { offlineDQEService } from "@/lib/offline-dqe";
import { offlineSnagService } from "@/lib/offline-snags";
import {
  offlineNoteService,
  type OfflineNote,
  type NoteSyncState,
} from "@/lib/offline-notes";
import {
  offlineVoiceCommandService,
  type PendingVoiceCommand,
} from "@/lib/offline-voice-commands";
import { useQuery } from "@tanstack/react-query";
import { fetchArchidocProjects, type MappedProject } from "@/lib/archidoc-api";
import type {
  PendingDQECapture,
  DQESyncState,
  PendingSnagCapture,
  SnagSyncState,
} from "@/lib/archidoc-types";
import { composeSnagLocation } from "../../shared/snag-location";

const DQE_AMBER = "#D97706";

function snagLocationLabel(item: PendingSnagCapture): string {
  try {
    return (
      composeSnagLocation(item.location, item.roomSelection, item.projectId) ||
      "Localisation indisponible"
    );
  } catch {
    // Persisted captures may predate the room-reference contract or be malformed.
    return "Localisation indisponible";
  }
}

function SyncProgressBar({
  progress,
  isActive,
}: {
  progress: number;
  isActive: boolean;
}) {
  const { theme } = useTheme();

  if (!isActive) return null;

  return (
    <View style={styles.progressContainer}>
      <View
        style={[
          styles.progressBarBg,
          { backgroundColor: theme.backgroundSecondary },
        ]}
      >
        <View
          style={[
            styles.progressBarFill,
            {
              width: `${Math.max(progress, 0)}%`,
              backgroundColor: BrandColors.primary,
            },
          ]}
        />
      </View>
      <ThemedText style={[styles.progressText, { color: theme.textSecondary }]}>
        {progress}% complete
      </ThemedText>
    </View>
  );
}

function MediaProgress({ observation }: { observation: OfflineObservation }) {
  const { theme } = useTheme();

  const completedMedia = observation.media.filter(
    (m) => m.syncState === "complete",
  ).length;
  const totalMedia = observation.media.length;
  const uploadingMedia = observation.media.find(
    (m) => m.syncState === "uploading",
  );

  if (totalMedia === 0) return null;

  return (
    <View style={styles.mediaProgressContainer}>
      <View style={styles.mediaProgressRow}>
        <ThemedText
          style={[styles.mediaProgressText, { color: theme.textTertiary }]}
        >
          Files: {completedMedia}/{totalMedia}
        </ThemedText>
        {uploadingMedia ? (
          <View style={styles.uploadingIndicator}>
            <ActivityIndicator size="small" color={BrandColors.primary} />
            <ThemedText
              style={[styles.uploadingText, { color: BrandColors.primary }]}
            >
              {uploadingMedia.uploadProgress}%
            </ThemedText>
          </View>
        ) : null}
      </View>
      <View
        style={[
          styles.miniProgressBg,
          { backgroundColor: theme.backgroundSecondary },
        ]}
      >
        <View
          style={[
            styles.miniProgressFill,
            {
              width: `${totalMedia > 0 ? (completedMedia / totalMedia) * 100 : 0}%`,
              backgroundColor: BrandColors.success,
            },
          ]}
        />
      </View>
    </View>
  );
}

function SyncSuccessBanner({
  count,
  onClear,
}: {
  count: number;
  onClear: () => void;
}) {
  const { theme } = useTheme();

  if (count === 0) return null;

  return (
    <View
      style={[
        styles.successBanner,
        { backgroundColor: `${BrandColors.success}15` },
      ]}
    >
      <View style={styles.successBannerContent}>
        <Feather name="check-circle" size={18} color={BrandColors.success} />
        <ThemedText
          style={[styles.successBannerText, { color: BrandColors.success }]}
        >
          {count} item{count > 1 ? "s" : ""} synced successfully
        </ThemedText>
      </View>
      <Pressable
        style={[
          styles.clearButton,
          { backgroundColor: `${BrandColors.success}20` },
        ]}
        onPress={onClear}
      >
        <ThemedText
          style={[styles.clearButtonText, { color: BrandColors.success }]}
        >
          Clear
        </ThemedText>
      </Pressable>
    </View>
  );
}

export default function QueueScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const previousSyncingRef = useRef(false);

  const {
    observations,
    pendingCount,
    syncProgress,
    isSyncing,
    isNetworkAvailable,
    startSync,
    cancelSync,
    retryObservation,
    retryAllFailed,
    removeObservation,
    clearCompleted,
    failedCount: failedObsCount,
  } = useOfflineSync();

  const {
    tasks,
    pendingCount: taskPendingCount,
    removeTask,
    retryTask,
    retryAllFailed: retryAllTasks,
    syncTask,
    syncAllPending: syncAllTasks,
    clearCompleted: clearCompletedTasks,
    failedCount: failedTaskCount,
  } = useOfflineTasks();

  const {
    annotations,
    pendingCount: annotationPendingCount,
    removeAnnotation,
    retryAnnotation,
    retryAllFailed: retryAllAnnotations,
    syncAllPending: syncAllAnnotations,
    clearCompleted: clearCompletedAnnotations,
    failedCount: failedAnnotationCount,
  } = useOfflineAnnotations();

  const {
    captures: dqeCaptures,
    pendingCount: dqePendingCount,
    isSyncing: isDQESyncing,
    retryCapture: retryDQECapture,
    retryAllFailed: retryAllDQE,
    removeCapture: removeDQECapture,
    clearCompleted: clearCompletedDQE,
    syncNow: syncAllDQE,
    refresh: refreshDQECaptures,
    failedCount: failedDQECount,
  } = useDQESync();

  const {
    captures: snagCaptures,
    pendingCount: snagPendingCount,
    isSyncing: isSnagSyncing,
    retryCapture: retrySnagCapture,
    retryAllFailed: retryAllSnags,
    removeCapture: removeSnagCapture,
    clearCompleted: clearCompletedSnags,
    syncNow: syncAllSnags,
    refresh: refreshSnagCaptures,
    failedCount: failedSnagCount,
  } = useSnagSync();

  const [refreshing, setRefreshing] = useState(false);

  // --- Notes du projet queue (text-only, waits on ARCHIDOC endpoint) ---
  const [notes, setNotes] = useState<OfflineNote[]>([]);
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let mounted = true;
    (async () => {
      await offlineNoteService.initialize();
      if (!mounted) return;
      setNotes(offlineNoteService.getNotes());
      unsubscribe = offlineNoteService.subscribe(() => {
        setNotes(offlineNoteService.getNotes());
      });
    })();
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  // --- Voice commands recorded offline (raw audio awaiting processing) ---
  const [voiceCommands, setVoiceCommands] = useState<PendingVoiceCommand[]>([]);
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let mounted = true;
    (async () => {
      await offlineVoiceCommandService.initialize();
      if (!mounted) return;
      setVoiceCommands(offlineVoiceCommandService.getCommands());
      unsubscribe = offlineVoiceCommandService.subscribe(() => {
        setVoiceCommands(offlineVoiceCommandService.getCommands());
      });
    })();
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  // --- "Assign project" repair flow for items stuck without a projectId ---
  type AssignKind =
    | "observation"
    | "task"
    | "annotation"
    | "dqe"
    | "snag"
    | "note";
  const [assignTarget, setAssignTarget] = useState<{
    kind: AssignKind;
    localId: string;
  } | null>(null);
  const { data: assignableProjects = [], isLoading: projectsLoading } =
    useQuery<MappedProject[]>({
      queryKey: ["archidoc-projects"],
      queryFn: fetchArchidocProjects,
      enabled: assignTarget !== null,
      staleTime: 1000 * 60 * 5,
    });

  const handleAssignProject = useCallback(
    async (project: MappedProject) => {
      if (!assignTarget) return;
      if (isMissingProjectId(project.id)) {
        Alert.alert(
          "Projet invalide",
          "Ce projet n'a pas d'identifiant valide. Choisissez-en un autre.",
        );
        return;
      }
      const assignment = { projectId: project.id, projectName: project.name };
      try {
        switch (assignTarget.kind) {
          case "observation":
            await offlineSyncService.assignProject(
              assignTarget.localId,
              assignment,
            );
            break;
          case "task":
            await offlineTaskService.assignProject(
              assignTarget.localId,
              assignment,
            );
            break;
          case "annotation":
            await offlineAnnotationService.assignProject(
              assignTarget.localId,
              assignment,
            );
            break;
          case "dqe":
            await offlineDQEService.assignProject(
              assignTarget.localId,
              assignment,
            );
            refreshDQECaptures();
            break;
          case "snag":
            await offlineSnagService.assignProject(
              assignTarget.localId,
              assignment,
            );
            refreshSnagCaptures();
            break;
          case "note":
            await offlineNoteService.assignProject(
              assignTarget.localId,
              assignment,
            );
            break;
        }
        setAssignTarget(null);
        if (Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Impossible d'assigner le projet";
        Alert.alert("Erreur", msg);
      }
    },
    [assignTarget, refreshDQECaptures, refreshSnagCaptures],
  );

  const renderAssignProjectButton = (kind: AssignKind, localId: string) => (
    <Pressable
      style={[styles.actionButton, { backgroundColor: "#D97706" }]}
      onPress={() => setAssignTarget({ kind, localId })}
    >
      <Feather name="folder-plus" size={16} color="#FFFFFF" />
      <ThemedText style={styles.actionButtonText}>Assign project</ThemedText>
    </Pressable>
  );

  useFocusEffect(
    useCallback(() => {
      refreshSnagCaptures();
    }, [refreshSnagCaptures]),
  );

  useFocusEffect(
    useCallback(() => {
      refreshDQECaptures();
    }, [refreshDQECaptures]),
  );

  const completedObservations = observations.filter(
    (obs) => obs.syncState === "complete",
  );
  const pendingObservations = observations.filter(
    (obs) => obs.syncState !== "complete",
  );

  const pendingTasks = tasks.filter((t) => t.syncState !== "complete");
  const completedTasks = tasks.filter((t) => t.syncState === "complete");

  const pendingAnnotations = annotations.filter(
    (a) => a.syncState !== "complete",
  );
  const completedAnnotations = annotations.filter(
    (a) => a.syncState === "complete",
  );

  const pendingDQECaptures = dqeCaptures.filter(
    (c) => c.syncState !== "complete",
  );
  const completedDQECaptures = dqeCaptures.filter(
    (c) => c.syncState === "complete",
  );

  const pendingSnagCaptures = snagCaptures.filter(
    (c) => c.syncState !== "complete",
  );
  const completedSnagCaptures = snagCaptures.filter(
    (c) => c.syncState === "complete",
  );

  const pendingNotes = notes.filter((n) => n.syncState !== "complete");
  const completedNotes = notes.filter((n) => n.syncState === "complete");
  const notePendingCount = pendingNotes.length;
  const failedNoteCount = notes.filter((n) => n.syncState === "failed").length;

  useEffect(() => {
    if (
      previousSyncingRef.current &&
      !isSyncing &&
      pendingCount === 0 &&
      completedObservations.length > 0
    ) {
      if (Platform.OS !== "web") {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    }
    previousSyncingRef.current = isSyncing;
  }, [isSyncing, pendingCount, completedObservations.length]);

  const handleSync = useCallback(
    async (observation: OfflineObservation) => {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      if (observation.syncState === "failed") {
        await retryObservation(observation.localId);
      } else {
        await startSync();
      }
    },
    [retryObservation, startSync],
  );

  const handleSyncAll = useCallback(async () => {
    if (!isNetworkAvailable) {
      Alert.alert("No Connection", "Please connect to the internet to sync.");
      return;
    }
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    // Sync All must also include items whose retry ceiling was reached, so we go
    // through retryAllFailed() (revive exhausted items, then sync everything
    // pending). Several services gate syncAllPending by retryCount, which would
    // otherwise leave capped items behind.
    await Promise.all([
      retryAllFailed(),
      retryAllTasks(),
      retryAllAnnotations(),
      retryAllDQE(),
      retryAllSnags(),
      offlineNoteService.retryAllFailed(),
    ]);
  }, [
    isNetworkAvailable,
    retryAllFailed,
    retryAllTasks,
    retryAllAnnotations,
    retryAllDQE,
    retryAllSnags,
  ]);

  const handleRetryAllFailed = useCallback(async () => {
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    // Revive + resync every stuck/failed item across all queues. Safe offline:
    // revived items are simply re-queued and upload on the next connection.
    await Promise.all([
      retryAllFailed(),
      retryAllTasks(),
      retryAllAnnotations(),
      retryAllDQE(),
      retryAllSnags(),
      offlineNoteService.retryAllFailed(),
    ]);
  }, [
    retryAllFailed,
    retryAllTasks,
    retryAllAnnotations,
    retryAllDQE,
    retryAllSnags,
  ]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await handleRetryAllFailed();
    } finally {
      setRefreshing(false);
    }
  }, [handleRetryAllFailed]);

  const handleCancelSync = useCallback(() => {
    Alert.alert(
      "Cancel Sync",
      "Are you sure you want to cancel the current sync?",
      [
        { text: "Continue Syncing", style: "cancel" },
        { text: "Cancel Sync", style: "destructive", onPress: cancelSync },
      ],
    );
  }, [cancelSync]);

  const handleDelete = useCallback(
    (localId: string) => {
      Alert.alert(
        "Delete Observation",
        "This will permanently delete the observation and its media from your device. This cannot be undone.",
        [
          { text: "Keep", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              if (Platform.OS !== "web") {
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              }
              removeObservation(localId);
            },
          },
        ],
      );
    },
    [removeObservation],
  );

  const handleDeleteAnnotation = useCallback(
    (localId: string) => {
      Alert.alert(
        "Delete Annotation",
        "This will permanently delete the annotation from your device. This cannot be undone.",
        [
          { text: "Keep", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              if (Platform.OS !== "web") {
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              }
              removeAnnotation(localId);
            },
          },
        ],
      );
    },
    [removeAnnotation],
  );

  const handleRetryAnnotation = useCallback(
    async (localId: string) => {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      await retryAnnotation(localId);
    },
    [retryAnnotation],
  );

  const handleClearCompleted = useCallback(() => {
    const totalCompleted =
      completedObservations.length +
      completedTasks.length +
      completedAnnotations.length +
      completedDQECaptures.length +
      completedSnagCaptures.length +
      completedNotes.length;
    Alert.alert(
      "Clear Synced Items",
      `Remove ${totalCompleted} synced item${totalCompleted > 1 ? "s" : ""} from this list? They are safely stored in ARCHIDOC.`,
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Clear",
          onPress: () => {
            clearCompleted();
            clearCompletedTasks();
            clearCompletedAnnotations();
            clearCompletedDQE();
            clearCompletedSnags();
            offlineNoteService.clearCompleted();
            if (Platform.OS !== "web") {
              Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
            }
          },
        },
      ],
    );
  }, [
    completedObservations.length,
    completedTasks.length,
    completedAnnotations.length,
    completedDQECaptures.length,
    completedSnagCaptures.length,
    completedNotes.length,
    clearCompleted,
    clearCompletedTasks,
    clearCompletedAnnotations,
    clearCompletedDQE,
    clearCompletedSnags,
  ]);

  const handleDeleteTask = useCallback(
    (localId: string) => {
      Alert.alert(
        "Delete Task",
        "This will permanently delete the task from your device. This cannot be undone.",
        [
          { text: "Keep", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              if (Platform.OS !== "web") {
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              }
              removeTask(localId);
            },
          },
        ],
      );
    },
    [removeTask],
  );

  const handleRetryTask = useCallback(
    async (localId: string) => {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      await retryTask(localId);
    },
    [retryTask],
  );

  const handleSyncTask = useCallback(
    async (localId: string) => {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      await syncTask(localId);
    },
    [syncTask],
  );

  const getTaskStateInfo = (
    state: TaskSyncState,
  ): { color: string; icon: keyof typeof Feather.glyphMap; label: string } => {
    switch (state) {
      case "pending":
        return { color: BrandColors.warning, icon: "clock", label: "Pending" };
      case "transcribing":
        return { color: BrandColors.info, icon: "cpu", label: "Transcribing" };
      case "review":
        return { color: BrandColors.info, icon: "edit-3", label: "Review" };
      case "accepted":
        return { color: BrandColors.primary, icon: "check", label: "Accepted" };
      case "uploading":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Syncing...",
        };
      case "complete":
        return {
          color: BrandColors.success,
          icon: "check-circle",
          label: "Synced",
        };
      case "failed":
        return {
          color: BrandColors.error,
          icon: "alert-circle",
          label: "Failed",
        };
      default:
        return { color: theme.textTertiary, icon: "clock", label: "Unknown" };
    }
  };

  const handleShare = useCallback(
    (observation: OfflineObservation) => {
      const mediaItems: MediaItem[] = observation.media.map((m) => ({
        type: m.type,
        uri: m.localUri,
        duration: undefined,
      }));

      navigation.navigate("ShareModal", {
        observation: {
          id: parseInt(observation.localId.replace(/\D/g, "")) || 0,
          title: observation.title,
          description: observation.description,
          transcription: observation.transcription,
          translatedText: observation.translatedText,
          mediaItems,
        },
        projectName: observation.projectName,
        contractorName: observation.contractorName,
      });
    },
    [navigation],
  );

  const getSyncStateInfo = (
    state: ObservationSyncState,
  ): { color: string; icon: keyof typeof Feather.glyphMap; label: string } => {
    switch (state) {
      case "pending":
        return { color: BrandColors.warning, icon: "clock", label: "Pending" };
      case "uploading_metadata":
      case "uploading_media":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Syncing...",
        };
      case "partial":
        return {
          color: BrandColors.warning,
          icon: "alert-triangle",
          label: "Partial",
        };
      case "complete":
        return {
          color: BrandColors.success,
          icon: "check-circle",
          label: "Synced",
        };
      case "failed":
        return {
          color: BrandColors.error,
          icon: "alert-circle",
          label: "Failed",
        };
      default:
        return { color: theme.textTertiary, icon: "clock", label: "Unknown" };
    }
  };

  const renderObservation = ({ item }: { item: OfflineObservation }) => {
    const stateInfo = getSyncStateInfo(item.syncState);
    const isCurrentlySyncing =
      item.syncState === "uploading_metadata" ||
      item.syncState === "uploading_media";
    const isComplete = item.syncState === "complete";

    return (
      <Card
        style={
          isComplete
            ? { ...styles.observationCard, ...styles.completedCard }
            : styles.observationCard
        }
      >
        <View style={styles.observationHeader}>
          <View
            style={[
              styles.thumbnailPlaceholder,
              isComplete && { backgroundColor: `${BrandColors.success}15` },
            ]}
          >
            <Feather
              name={isComplete ? "check-circle" : "file-text"}
              size={24}
              color={isComplete ? BrandColors.success : BrandColors.primary}
            />
          </View>
          <View style={styles.observationInfo}>
            <ThemedText style={styles.observationTitle}>
              {item.title}
            </ThemedText>
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
            >
              {item.projectName} -{" "}
              {new Date(item.createdAt).toLocaleDateString()}
            </ThemedText>
            {item.media.length > 0 ? (
              <ThemedText
                style={[styles.mediaCount, { color: theme.textTertiary }]}
              >
                {item.media.length} attachment{item.media.length > 1 ? "s" : ""}
              </ThemedText>
            ) : null}
            {isComplete && item.syncCompletedAt ? (
              <ThemedText
                style={[styles.syncTimestamp, { color: BrandColors.success }]}
              >
                Synced {new Date(item.syncCompletedAt).toLocaleString()}
              </ThemedText>
            ) : null}
          </View>
          <View
            style={[styles.syncBadge, { backgroundColor: stateInfo.color }]}
          >
            {isCurrentlySyncing ? (
              <ActivityIndicator size={14} color="#FFFFFF" />
            ) : (
              <Feather name={stateInfo.icon} size={14} color="#FFFFFF" />
            )}
          </View>
        </View>

        {isCurrentlySyncing ? <MediaProgress observation={item} /> : null}

        {item.description ? (
          <ThemedText
            style={[styles.description, { color: theme.textSecondary }]}
            numberOfLines={2}
          >
            {item.description}
          </ThemedText>
        ) : null}

        {item.lastSyncError && !isComplete ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: `${BrandColors.error}20` },
            ]}
          >
            <Feather name="alert-circle" size={14} color={BrandColors.error} />
            <ThemedText
              style={[styles.errorText, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastSyncError}
            </ThemedText>
          </View>
        ) : null}

        {item.retryCount > 0 && !isComplete ? (
          <ThemedText
            style={[styles.retryCountText, { color: theme.textTertiary }]}
          >
            Retry attempts: {item.retryCount}/10
          </ThemedText>
        ) : null}

        <View style={styles.actionButtons}>
          {!isComplete ? (
            <>
              {isMissingProjectId(item.projectId)
                ? renderAssignProjectButton("observation", item.localId)
                : null}
              <Pressable
                style={[styles.actionButton, { backgroundColor: "#10B981" }]}
                onPress={() => handleShare(item)}
              >
                <Feather name="share-2" size={16} color="#FFFFFF" />
                <ThemedText style={styles.actionButtonText}>Share</ThemedText>
              </Pressable>

              {item.syncState === "failed" || item.syncState === "partial" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleSync(item)}
                  disabled={!isNetworkAvailable}
                >
                  <Feather name="refresh-cw" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>Retry</ThemedText>
                </Pressable>
              ) : item.syncState === "pending" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleSync(item)}
                  disabled={!isNetworkAvailable || isSyncing}
                >
                  <Feather name="upload-cloud" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>Sync</ThemedText>
                </Pressable>
              ) : isCurrentlySyncing ? (
                <View
                  style={[
                    styles.actionButton,
                    { backgroundColor: theme.backgroundSecondary },
                  ]}
                >
                  <ActivityIndicator size="small" color={BrandColors.primary} />
                  <ThemedText
                    style={[
                      styles.actionButtonText,
                      { color: BrandColors.primary },
                    ]}
                  >
                    Syncing...
                  </ThemedText>
                </View>
              ) : null}

              <Pressable
                style={[
                  styles.actionButtonIcon,
                  { backgroundColor: theme.backgroundSecondary },
                ]}
                onPress={() => handleDelete(item.localId)}
              >
                <Feather name="trash-2" size={18} color={BrandColors.error} />
              </Pressable>
            </>
          ) : (
            <Pressable
              style={[styles.actionButton, { backgroundColor: "#10B981" }]}
              onPress={() => handleShare(item)}
            >
              <Feather name="share-2" size={16} color="#FFFFFF" />
              <ThemedText style={styles.actionButtonText}>Share</ThemedText>
            </Pressable>
          )}
        </View>
      </Card>
    );
  };

  const renderTask = ({ item }: { item: OfflineTask }) => {
    const stateInfo = getTaskStateInfo(item.syncState);
    const isComplete = item.syncState === "complete";
    const isUploading = item.syncState === "uploading";

    return (
      <Card
        style={
          isComplete
            ? { ...styles.observationCard, ...styles.completedCard }
            : styles.observationCard
        }
      >
        <View style={styles.observationHeader}>
          <View
            style={[
              styles.thumbnailPlaceholder,
              { backgroundColor: `${BrandColors.accent}15` },
              isComplete && { backgroundColor: `${BrandColors.success}15` },
            ]}
          >
            <Feather
              name={isComplete ? "check-circle" : "clipboard"}
              size={24}
              color={isComplete ? BrandColors.success : BrandColors.accent}
            />
          </View>
          <View style={styles.observationInfo}>
            <View style={styles.taskBadgeRow}>
              <View style={styles.taskTypeBadge}>
                <ThemedText style={styles.taskTypeBadgeText}>TASK</ThemedText>
              </View>
            </View>
            <ThemedText style={styles.observationTitle} numberOfLines={2}>
              {item.editedTranscription ||
                item.transcription ||
                "Audio task (not yet transcribed)"}
            </ThemedText>
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
            >
              {item.projectName} -{" "}
              {new Date(item.createdAt).toLocaleDateString()}
            </ThemedText>
            {isComplete && item.syncCompletedAt ? (
              <ThemedText
                style={[styles.syncTimestamp, { color: BrandColors.success }]}
              >
                Synced {new Date(item.syncCompletedAt).toLocaleString()}
              </ThemedText>
            ) : null}
          </View>
          <View
            style={[styles.syncBadge, { backgroundColor: stateInfo.color }]}
          >
            {isUploading ? (
              <ActivityIndicator size={14} color="#FFFFFF" />
            ) : (
              <Feather name={stateInfo.icon} size={14} color="#FFFFFF" />
            )}
          </View>
        </View>

        {item.lastSyncError && !isComplete ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: `${BrandColors.error}20` },
            ]}
          >
            <Feather name="alert-circle" size={14} color={BrandColors.error} />
            <ThemedText
              style={[styles.errorText, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastSyncError}
            </ThemedText>
          </View>
        ) : null}

        {item.retryCount > 0 && !isComplete ? (
          <ThemedText
            style={[styles.retryCountText, { color: theme.textTertiary }]}
          >
            Retry attempts: {item.retryCount}/10
          </ThemedText>
        ) : null}

        <View style={styles.actionButtons}>
          {!isComplete ? (
            <>
              {isMissingProjectId(item.projectId)
                ? renderAssignProjectButton("task", item.localId)
                : null}
              {item.syncState === "accepted" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleSyncTask(item.localId)}
                  disabled={!isNetworkAvailable}
                >
                  <Feather name="upload-cloud" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>Sync</ThemedText>
                </Pressable>
              ) : item.syncState === "failed" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleRetryTask(item.localId)}
                >
                  <Feather name="refresh-cw" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>Retry</ThemedText>
                </Pressable>
              ) : isUploading ? (
                <View
                  style={[
                    styles.actionButton,
                    { backgroundColor: theme.backgroundSecondary },
                  ]}
                >
                  <ActivityIndicator size="small" color={BrandColors.primary} />
                  <ThemedText
                    style={[
                      styles.actionButtonText,
                      { color: BrandColors.primary },
                    ]}
                  >
                    Syncing...
                  </ThemedText>
                </View>
              ) : null}
              <Pressable
                style={[
                  styles.actionButtonIcon,
                  { backgroundColor: theme.backgroundSecondary },
                ]}
                onPress={() => handleDeleteTask(item.localId)}
              >
                <Feather name="trash-2" size={18} color={BrandColors.error} />
              </Pressable>
            </>
          ) : null}
        </View>
      </Card>
    );
  };

  const handleRetryDQECapture = useCallback(
    async (localId: string) => {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      await retryDQECapture(localId);
    },
    [retryDQECapture],
  );

  const handleDeleteDQECapture = useCallback(
    (localId: string) => {
      Alert.alert(
        "Delete DQE Capture",
        "This will permanently delete the DQE video from your device. This cannot be undone.",
        [
          { text: "Keep", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              if (Platform.OS !== "web") {
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              }
              removeDQECapture(localId);
            },
          },
        ],
      );
    },
    [removeDQECapture],
  );

  const getDQEStateInfo = (
    state: DQESyncState,
  ): { color: string; icon: keyof typeof Feather.glyphMap; label: string } => {
    switch (state) {
      case "pending":
        return { color: BrandColors.warning, icon: "clock", label: "Pending" };
      case "uploading":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Uploading...",
        };
      case "complete":
        return {
          color: BrandColors.success,
          icon: "check-circle",
          label: "Synced",
        };
      case "failed":
        return {
          color: BrandColors.error,
          icon: "alert-circle",
          label: "Failed",
        };
      default:
        return { color: theme.textTertiary, icon: "clock", label: "Unknown" };
    }
  };

  function formatCaptureDuration(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }

  const QUALITY_LABELS: Record<string, string> = {
    efficient: "720p",
    standard: "1080p",
    maximum: "4K",
  };

  const renderDQECapture = ({ item }: { item: PendingDQECapture }) => {
    const stateInfo = getDQEStateInfo(item.syncState);
    const isComplete = item.syncState === "complete";
    const isUploading = item.syncState === "uploading";

    return (
      <Card
        style={
          isComplete
            ? { ...styles.observationCard, ...styles.completedCard }
            : styles.observationCard
        }
      >
        <View style={styles.observationHeader}>
          <View
            style={[
              styles.thumbnailPlaceholder,
              { backgroundColor: `${DQE_AMBER}15` },
              isComplete && { backgroundColor: `${BrandColors.success}15` },
            ]}
          >
            <Feather
              name={isComplete ? "check-circle" : "film"}
              size={24}
              color={isComplete ? BrandColors.success : DQE_AMBER}
            />
          </View>
          <View style={styles.observationInfo}>
            <View style={styles.taskBadgeRow}>
              <View
                style={[
                  styles.taskTypeBadge,
                  { backgroundColor: `${DQE_AMBER}20` },
                ]}
              >
                <ThemedText
                  style={[styles.taskTypeBadgeText, { color: DQE_AMBER }]}
                >
                  DQE
                </ThemedText>
              </View>
              <ThemedText
                style={[styles.dqeQualityLabel, { color: theme.textTertiary }]}
              >
                {QUALITY_LABELS[item.qualityTier] ?? item.qualityTier} —{" "}
                {formatCaptureDuration(item.videoDuration)}
              </ThemedText>
            </View>
            <ThemedText style={styles.observationTitle} numberOfLines={1}>
              {item.projectName}
            </ThemedText>
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
            >
              {new Date(item.capturedAt).toLocaleString()}
            </ThemedText>
            {isComplete && item.syncCompletedAt ? (
              <ThemedText
                style={[styles.syncTimestamp, { color: BrandColors.success }]}
              >
                Synced {new Date(item.syncCompletedAt).toLocaleString()}
              </ThemedText>
            ) : null}
          </View>
          <View style={styles.dqeStateBadgeColumn}>
            <View
              style={[styles.syncBadge, { backgroundColor: stateInfo.color }]}
            >
              {isUploading ? (
                <ActivityIndicator size={14} color="#FFFFFF" />
              ) : (
                <Feather name={stateInfo.icon} size={14} color="#FFFFFF" />
              )}
            </View>
            <ThemedText
              style={[styles.dqeStateLabel, { color: stateInfo.color }]}
            >
              {stateInfo.label}
            </ThemedText>
          </View>
        </View>

        {item.architectNotes ? (
          <ThemedText
            style={[styles.description, { color: theme.textSecondary }]}
            numberOfLines={2}
          >
            {item.architectNotes}
          </ThemedText>
        ) : null}

        {item.lastSyncError && !isComplete ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: `${BrandColors.error}20` },
            ]}
          >
            <Feather name="alert-circle" size={14} color={BrandColors.error} />
            <ThemedText
              style={[styles.errorText, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastSyncError}
            </ThemedText>
          </View>
        ) : null}

        {item.retryCount > 0 && !isComplete ? (
          <ThemedText
            style={[styles.retryCountText, { color: theme.textTertiary }]}
          >
            Retry attempts: {item.retryCount}/20
          </ThemedText>
        ) : null}

        <View style={styles.actionButtons}>
          {!isComplete ? (
            <>
              {isMissingProjectId(item.projectId)
                ? renderAssignProjectButton("dqe", item.localId)
                : null}
              {item.syncState === "failed" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleRetryDQECapture(item.localId)}
                >
                  <Feather name="refresh-cw" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>
                    {isNetworkAvailable ? "Retry" : "Re-queue"}
                  </ThemedText>
                </Pressable>
              ) : item.syncState === "pending" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleRetryDQECapture(item.localId)}
                  disabled={isDQESyncing}
                >
                  <Feather name="upload-cloud" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>
                    {isNetworkAvailable ? "Sync" : "Queued"}
                  </ThemedText>
                </Pressable>
              ) : isUploading ? (
                <View
                  style={[
                    styles.actionButton,
                    { backgroundColor: theme.backgroundSecondary },
                  ]}
                >
                  <ActivityIndicator size="small" color={BrandColors.primary} />
                  <ThemedText
                    style={[
                      styles.actionButtonText,
                      { color: BrandColors.primary },
                    ]}
                  >
                    Uploading...
                  </ThemedText>
                </View>
              ) : null}
              <Pressable
                style={[
                  styles.actionButtonIcon,
                  { backgroundColor: theme.backgroundSecondary },
                ]}
                onPress={() => handleDeleteDQECapture(item.localId)}
              >
                <Feather name="trash-2" size={18} color={BrandColors.error} />
              </Pressable>
            </>
          ) : null}
        </View>
      </Card>
    );
  };

  const getAnnotationStateInfo = (
    state: AnnotationSyncState,
  ): { color: string; icon: keyof typeof Feather.glyphMap; label: string } => {
    switch (state) {
      case "pending":
        return { color: BrandColors.warning, icon: "clock", label: "Pending" };
      case "uploading":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Uploading...",
        };
      case "complete":
        return {
          color: BrandColors.success,
          icon: "check-circle",
          label: "Synced",
        };
      case "failed":
        return {
          color: BrandColors.error,
          icon: "alert-circle",
          label: "Failed",
        };
      default:
        return { color: theme.textTertiary, icon: "clock", label: "Unknown" };
    }
  };

  const renderAnnotation = ({ item }: { item: OfflineAnnotation }) => {
    const stateInfo = getAnnotationStateInfo(item.syncState);
    const isComplete = item.syncState === "complete";
    const isUploading = item.syncState === "uploading";

    const hasLocalImage = item.localUri && !isComplete;

    return (
      <Card
        style={
          isComplete
            ? { ...styles.observationCard, ...styles.completedCard }
            : styles.observationCard
        }
      >
        <View style={styles.observationHeader}>
          {hasLocalImage ? (
            <Image
              source={{ uri: item.localUri }}
              style={styles.annotationThumbnail}
              resizeMode="cover"
            />
          ) : (
            <View
              style={[
                styles.thumbnailPlaceholder,
                { backgroundColor: "#FFF7ED" },
                isComplete && { backgroundColor: `${BrandColors.success}15` },
              ]}
            >
              <Feather
                name={isComplete ? "check-circle" : "edit-3"}
                size={24}
                color={isComplete ? BrandColors.success : BrandColors.warning}
              />
            </View>
          )}
          <View style={styles.observationInfo}>
            <View style={styles.taskBadgeRow}>
              <View
                style={[
                  styles.taskTypeBadge,
                  { backgroundColor: `${BrandColors.warning}20` },
                ]}
              >
                <ThemedText
                  style={[
                    styles.taskTypeBadgeText,
                    { color: BrandColors.warning },
                  ]}
                >
                  ANNOTATION
                </ThemedText>
              </View>
            </View>
            <ThemedText style={styles.observationTitle} numberOfLines={1}>
              {item.originalFileName}
            </ThemedText>
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
            >
              {item.projectName} -{" "}
              {new Date(item.createdAt).toLocaleDateString()}
            </ThemedText>
            {isComplete && item.syncCompletedAt ? (
              <ThemedText
                style={[styles.syncTimestamp, { color: BrandColors.success }]}
              >
                Synced {new Date(item.syncCompletedAt).toLocaleString()}
              </ThemedText>
            ) : null}
          </View>
          <View
            style={[styles.syncBadge, { backgroundColor: stateInfo.color }]}
          >
            {isUploading ? (
              <ActivityIndicator size={14} color="#FFFFFF" />
            ) : (
              <Feather name={stateInfo.icon} size={14} color="#FFFFFF" />
            )}
          </View>
        </View>

        {item.lastSyncError && !isComplete ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: `${BrandColors.error}20` },
            ]}
          >
            <Feather name="alert-circle" size={14} color={BrandColors.error} />
            <ThemedText
              style={[styles.errorText, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastSyncError}
            </ThemedText>
          </View>
        ) : null}

        {item.retryCount > 0 && !isComplete ? (
          <ThemedText
            style={[styles.retryCountText, { color: theme.textTertiary }]}
          >
            Retry attempts: {item.retryCount}/10
          </ThemedText>
        ) : null}

        <View style={styles.actionButtons}>
          {!isComplete ? (
            <>
              {isMissingProjectId(item.projectId)
                ? renderAssignProjectButton("annotation", item.localId)
                : null}
              {item.syncState === "failed" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleRetryAnnotation(item.localId)}
                  disabled={!isNetworkAvailable}
                >
                  <Feather name="refresh-cw" size={16} color="#FFFFFF" />
                  <ThemedText style={styles.actionButtonText}>Retry</ThemedText>
                </Pressable>
              ) : isUploading ? (
                <View
                  style={[
                    styles.actionButton,
                    { backgroundColor: theme.backgroundSecondary },
                  ]}
                >
                  <ActivityIndicator size="small" color={BrandColors.primary} />
                  <ThemedText
                    style={[
                      styles.actionButtonText,
                      { color: BrandColors.primary },
                    ]}
                  >
                    Uploading...
                  </ThemedText>
                </View>
              ) : null}
              <Pressable
                style={[
                  styles.actionButtonIcon,
                  { backgroundColor: theme.backgroundSecondary },
                ]}
                onPress={() => handleDeleteAnnotation(item.localId)}
              >
                <Feather name="trash-2" size={18} color={BrandColors.error} />
              </Pressable>
            </>
          ) : null}
        </View>
      </Card>
    );
  };

  const handleRetrySnagCapture = async (localId: string) => {
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    await retrySnagCapture(localId);
  };

  const handleDeleteSnagCapture = (localId: string) => {
    Alert.alert(
      "Delete Snag",
      "Permanently delete this snag and its media from your device?",
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            if (Platform.OS !== "web") {
              Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
            }
            removeSnagCapture(localId);
          },
        },
      ],
    );
  };

  const getSnagStateInfo = (
    state: SnagSyncState,
  ): { color: string; icon: keyof typeof Feather.glyphMap; label: string } => {
    switch (state) {
      case "pending":
        return { color: BrandColors.warning, icon: "clock", label: "Pending" };
      case "uploading_media":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Uploading media…",
        };
      case "uploading_metadata":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Submitting…",
        };
      case "complete":
        return {
          color: BrandColors.success,
          icon: "check-circle",
          label: "Synced",
        };
      case "failed":
        return {
          color: BrandColors.error,
          icon: "alert-circle",
          label: "Failed",
        };
      default:
        return { color: theme.textTertiary, icon: "clock", label: "Unknown" };
    }
  };

  const renderSnagCapture = ({ item }: { item: PendingSnagCapture }) => {
    const stateInfo = getSnagStateInfo(item.syncState);
    const isComplete = item.syncState === "complete";
    const needsReconciliation =
      !!item.normalWriteSubject && !!item.lastSyncAttempt && !isComplete;
    const isUploading =
      item.syncState === "uploading_media" ||
      item.syncState === "uploading_metadata";
    const accent = item.type === "defaut" ? "#B91C1C" : "#92400E";
    const accentBg = item.type === "defaut" ? "#FEE2E2" : "#FEF3C7";
    const typeLabel = item.type === "defaut" ? "DÉFAUT" : "RÉSERVE";

    return (
      <Card
        style={
          isComplete
            ? { ...styles.observationCard, ...styles.completedCard }
            : styles.observationCard
        }
      >
        <View style={styles.observationHeader}>
          <View
            style={[
              styles.thumbnailPlaceholder,
              { backgroundColor: accentBg },
              isComplete && { backgroundColor: `${BrandColors.success}15` },
            ]}
          >
            <Feather
              name={
                isComplete
                  ? "check-circle"
                  : item.type === "defaut"
                    ? "alert-triangle"
                    : "flag"
              }
              size={24}
              color={isComplete ? BrandColors.success : accent}
            />
          </View>
          <View style={styles.observationInfo}>
            <View style={styles.taskBadgeRow}>
              <View
                style={[
                  styles.taskTypeBadge,
                  { backgroundColor: `${accent}20` },
                ]}
              >
                <ThemedText
                  style={[styles.taskTypeBadgeText, { color: accent }]}
                >
                  {typeLabel}
                </ThemedText>
              </View>
              {item.media.length > 0 ? (
                <View style={styles.snagMediaIconsRow}>
                  {item.media.slice(0, 4).map((m, idx) => (
                    <Feather
                      key={`${m.localUri}-${idx}`}
                      name={
                        m.type === "photo"
                          ? "image"
                          : m.type === "video"
                            ? "video"
                            : "mic"
                      }
                      size={12}
                      color={theme.textTertiary}
                    />
                  ))}
                  {item.media.length > 4 ? (
                    <ThemedText
                      style={[
                        styles.snagMediaMore,
                        { color: theme.textTertiary },
                      ]}
                    >
                      +{item.media.length - 4}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}
            </View>
            <ThemedText style={styles.observationTitle} numberOfLines={2}>
              {item.title}
            </ThemedText>
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
            >
              {item.projectName} -{" "}
              {new Date(item.createdAt).toLocaleDateString()}
            </ThemedText>
            <ThemedText
              style={[styles.snagLocationText, { color: theme.textSecondary }]}
            >
              Localisation : {snagLocationLabel(item)}
            </ThemedText>
            {item.contractorName ? (
              <ThemedText
                style={[styles.mediaCount, { color: theme.textTertiary }]}
              >
                {item.contractorName}
              </ThemedText>
            ) : null}
            {isComplete && item.syncCompletedAt ? (
              <ThemedText
                style={[styles.syncTimestamp, { color: BrandColors.success }]}
              >
                {item.duplicate ? "Déjà synchronisé" : "Synchronisé"}{" "}
                {new Date(item.syncCompletedAt).toLocaleString()}
              </ThemedText>
            ) : null}
          </View>
          <View
            style={[styles.syncBadge, { backgroundColor: stateInfo.color }]}
          >
            {isUploading ? (
              <ActivityIndicator size={14} color="#FFFFFF" />
            ) : (
              <Feather name={stateInfo.icon} size={14} color="#FFFFFF" />
            )}
          </View>
        </View>

        {item.lastSyncError && !isComplete ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: `${BrandColors.error}20` },
            ]}
          >
            <Feather name="alert-circle" size={14} color={BrandColors.error} />
            <ThemedText
              style={[styles.errorText, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastSyncError}
            </ThemedText>
          </View>
        ) : null}

        {item.retryCount > 0 && !isComplete ? (
          <ThemedText
            style={[styles.retryCountText, { color: theme.textTertiary }]}
          >
            {needsReconciliation
              ? "Paused — ARCHIDOC verification required"
              : `Retry attempts: ${item.retryCount}/20`}
          </ThemedText>
        ) : null}

        {isComplete && item.remoteId ? (
          <View style={styles.snagSuccessRow}>
            <Feather name="hash" size={12} color={theme.textTertiary} />
            <ThemedText
              style={[styles.snagRemoteIdText, { color: theme.textSecondary }]}
              numberOfLines={1}
            >
              ARCHIDOC: {item.remoteId}
              {item.duplicate ? " (doublon)" : ""}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.actionButtons}>
          {!isComplete ? (
            <>
              {isMissingProjectId(item.projectId)
                ? renderAssignProjectButton("snag", item.localId)
                : null}
              {item.syncState === "failed" || item.syncState === "pending" ? (
                <Pressable
                  style={[
                    styles.actionButton,
                    { backgroundColor: BrandColors.primary },
                  ]}
                  onPress={() => handleRetrySnagCapture(item.localId)}
                  disabled={isSnagSyncing || needsReconciliation}
                >
                  <Feather
                    name={
                      item.syncState === "failed"
                        ? "refresh-cw"
                        : "upload-cloud"
                    }
                    size={16}
                    color="#FFFFFF"
                  />
                  <ThemedText style={styles.actionButtonText}>
                    {needsReconciliation
                      ? "Paused"
                      : item.syncState === "failed"
                        ? "Retry"
                        : isNetworkAvailable
                          ? "Sync"
                          : "Queued"}
                  </ThemedText>
                </Pressable>
              ) : isUploading ? (
                <View
                  style={[
                    styles.actionButton,
                    { backgroundColor: theme.backgroundSecondary },
                  ]}
                >
                  <ActivityIndicator size="small" color={BrandColors.primary} />
                  <ThemedText
                    style={[
                      styles.actionButtonText,
                      { color: BrandColors.primary },
                    ]}
                  >
                    Syncing…
                  </ThemedText>
                </View>
              ) : null}
              <Pressable
                style={[
                  styles.actionButtonIcon,
                  { backgroundColor: theme.backgroundSecondary },
                ]}
                onPress={() => handleDeleteSnagCapture(item.localId)}
              >
                <Feather name="trash-2" size={18} color={BrandColors.error} />
              </Pressable>
            </>
          ) : item.deepLink ? (
            <Pressable
              style={[
                styles.actionButton,
                { backgroundColor: BrandColors.primary },
              ]}
              onPress={() => {
                if (item.deepLink) {
                  Linking.openURL(item.deepLink).catch(() => {
                    Alert.alert(
                      "Lien indisponible",
                      "Impossible d'ouvrir le lien ARCHIDOC.",
                    );
                  });
                }
              }}
            >
              <Feather name="external-link" size={16} color="#FFFFFF" />
              <ThemedText style={styles.actionButtonText}>
                Voir dans ARCHIDOC
              </ThemedText>
            </Pressable>
          ) : null}
        </View>
      </Card>
    );
  };

  const handleDeleteVoiceCommand = (localId: string) => {
    if (
      offlineVoiceCommandService.getCommand(localId)?.status === "processing"
    ) {
      Alert.alert(
        "Commande vocale",
        "Traitement en cours — réessayez dans un instant.",
      );
      return;
    }
    Alert.alert(
      "Supprimer la commande vocale",
      "L'enregistrement sera définitivement supprimé sans être traité.",
      [
        { text: "Garder", style: "cancel" },
        {
          text: "Supprimer",
          style: "destructive",
          onPress: async () => {
            if (Platform.OS !== "web") {
              Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
            }
            const removed =
              await offlineVoiceCommandService.removeIfNotProcessing(localId);
            if (!removed) {
              Alert.alert(
                "Commande vocale",
                "Traitement en cours — réessayez dans un instant.",
              );
            }
          },
        },
      ],
    );
  };

  const renderVoiceCommand = ({ item }: { item: PendingVoiceCommand }) => (
    <Card style={styles.observationCard}>
      <View style={styles.observationHeader}>
        <View
          style={[styles.thumbnailPlaceholder, { backgroundColor: "#EDE9FE" }]}
        >
          <Feather name="mic" size={24} color="#7C3AED" />
        </View>
        <View style={styles.observationInfo}>
          <View style={styles.taskBadgeRow}>
            <View
              style={[styles.taskTypeBadge, { backgroundColor: "#7C3AED20" }]}
            >
              <ThemedText
                style={[styles.taskTypeBadgeText, { color: "#7C3AED" }]}
              >
                COMMANDE VOCALE
              </ThemedText>
            </View>
          </View>
          <ThemedText style={styles.observationTitle} numberOfLines={1}>
            {item.status === "not_understood"
              ? `Enregistrement de ${Math.max(1, Math.round(item.audioDuration))} s — non comprise`
              : item.status === "processing"
                ? `Enregistrement de ${Math.max(1, Math.round(item.audioDuration))} s — traitement…`
                : `Enregistrement de ${Math.max(1, Math.round(item.audioDuration))} s en attente`}
          </ThemedText>
          <ThemedText
            style={[styles.observationDate, { color: theme.textSecondary }]}
          >
            {item.projectName} - {new Date(item.recordedAt).toLocaleString()}
          </ThemedText>
          {item.status === "not_understood" ? (
            <ThemedText
              style={[styles.observationDate, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastError ||
                "L'IA n'a pas compris la commande — traitez-la manuellement."}
            </ThemedText>
          ) : item.lastError && item.retryCount > 0 ? (
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
              numberOfLines={1}
            >
              Nouvel essai automatique prévu ({item.retryCount})
            </ThemedText>
          ) : null}
        </View>
      </View>
      <View style={styles.actionButtons}>
        <Pressable
          style={[
            styles.actionButton,
            { backgroundColor: BrandColors.primary },
          ]}
          onPress={() =>
            navigation.navigate("VoiceCommand", {
              projectId: item.projectId,
              projectName: item.projectName,
              autoProcessCommandId: item.localId,
            })
          }
        >
          <Feather name="play" size={16} color="#FFFFFF" />
          <ThemedText style={styles.actionButtonText}>Traiter</ThemedText>
        </Pressable>
        <Pressable
          style={[
            styles.actionButtonIcon,
            { backgroundColor: theme.backgroundSecondary },
          ]}
          onPress={() => handleDeleteVoiceCommand(item.localId)}
        >
          <Feather name="trash-2" size={18} color={BrandColors.error} />
        </Pressable>
      </View>
    </Card>
  );

  const getNoteStateInfo = (
    state: NoteSyncState,
  ): { color: string; icon: keyof typeof Feather.glyphMap; label: string } => {
    switch (state) {
      case "pending":
        return { color: BrandColors.warning, icon: "clock", label: "Pending" };
      case "uploading":
        return {
          color: BrandColors.info,
          icon: "upload-cloud",
          label: "Sending…",
        };
      case "waiting_endpoint":
        return {
          color: "#D97706",
          icon: "pause-circle",
          label: "En attente d'ARCHIDOC",
        };
      case "complete":
        return {
          color: BrandColors.success,
          icon: "check-circle",
          label: "Synced",
        };
      case "failed":
        return {
          color: BrandColors.error,
          icon: "alert-circle",
          label: "Failed",
        };
      default:
        return { color: theme.textTertiary, icon: "clock", label: "Unknown" };
    }
  };

  const handleDeleteNote = (localId: string) => {
    Alert.alert(
      "Supprimer la note",
      "Cette note sera définitivement supprimée de l'appareil.",
      [
        { text: "Garder", style: "cancel" },
        {
          text: "Supprimer",
          style: "destructive",
          onPress: () => {
            if (Platform.OS !== "web") {
              Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
            }
            offlineNoteService.removeNote(localId);
          },
        },
      ],
    );
  };

  const renderNote = ({ item }: { item: OfflineNote }) => {
    const stateInfo = getNoteStateInfo(item.syncState);
    const isComplete = item.syncState === "complete";
    const isWaiting = item.syncState === "waiting_endpoint";
    const isUploading = item.syncState === "uploading";

    return (
      <Card
        style={
          isComplete
            ? { ...styles.observationCard, ...styles.completedCard }
            : styles.observationCard
        }
      >
        <View style={styles.observationHeader}>
          <View
            style={[
              styles.thumbnailPlaceholder,
              { backgroundColor: "#E0E7FF" },
              isComplete && { backgroundColor: `${BrandColors.success}15` },
            ]}
          >
            <Feather
              name={isComplete ? "check-circle" : "file-text"}
              size={24}
              color={isComplete ? BrandColors.success : BrandColors.accent}
            />
          </View>
          <View style={styles.observationInfo}>
            <View style={styles.taskBadgeRow}>
              <View
                style={[
                  styles.taskTypeBadge,
                  { backgroundColor: `${BrandColors.accent}20` },
                ]}
              >
                <ThemedText
                  style={[
                    styles.taskTypeBadgeText,
                    { color: BrandColors.accent },
                  ]}
                >
                  NOTE
                </ThemedText>
              </View>
            </View>
            <ThemedText style={styles.observationTitle} numberOfLines={2}>
              {item.content}
            </ThemedText>
            <ThemedText
              style={[styles.observationDate, { color: theme.textSecondary }]}
            >
              {item.projectName} -{" "}
              {new Date(item.createdAt).toLocaleDateString()}
            </ThemedText>
            {isComplete && item.syncCompletedAt ? (
              <ThemedText
                style={[styles.syncTimestamp, { color: BrandColors.success }]}
              >
                Synchronisé {new Date(item.syncCompletedAt).toLocaleString()}
              </ThemedText>
            ) : null}
          </View>
          <View
            style={[styles.syncBadge, { backgroundColor: stateInfo.color }]}
          >
            {isUploading ? (
              <ActivityIndicator size={14} color="#FFFFFF" />
            ) : (
              <Feather name={stateInfo.icon} size={14} color="#FFFFFF" />
            )}
          </View>
        </View>

        {isWaiting ? (
          <View style={[styles.errorBanner, { backgroundColor: "#FEF3C7" }]}>
            <Feather name="pause-circle" size={14} color="#D97706" />
            <ThemedText
              style={[styles.errorText, { color: "#92400E" }]}
              numberOfLines={2}
            >
              ARCHIDOC n&apos;a pas encore activé les Notes du projet — envoi
              automatique dès activation.
            </ThemedText>
          </View>
        ) : item.lastSyncError && !isComplete ? (
          <View
            style={[
              styles.errorBanner,
              { backgroundColor: `${BrandColors.error}20` },
            ]}
          >
            <Feather name="alert-circle" size={14} color={BrandColors.error} />
            <ThemedText
              style={[styles.errorText, { color: BrandColors.error }]}
              numberOfLines={2}
            >
              {item.lastSyncError}
            </ThemedText>
          </View>
        ) : null}

        {!isComplete ? (
          <View style={styles.actionButtons}>
            {isMissingProjectId(item.projectId)
              ? renderAssignProjectButton("note", item.localId)
              : null}
            {item.syncState === "failed" || item.syncState === "pending" ? (
              <Pressable
                style={[
                  styles.actionButton,
                  { backgroundColor: BrandColors.primary },
                ]}
                onPress={() => offlineNoteService.retryNote(item.localId)}
              >
                <Feather
                  name={
                    item.syncState === "failed" ? "refresh-cw" : "upload-cloud"
                  }
                  size={16}
                  color="#FFFFFF"
                />
                <ThemedText style={styles.actionButtonText}>
                  {item.syncState === "failed"
                    ? "Retry"
                    : isNetworkAvailable
                      ? "Sync"
                      : "Queued"}
                </ThemedText>
              </Pressable>
            ) : null}
            <Pressable
              style={[
                styles.actionButtonIcon,
                { backgroundColor: theme.backgroundSecondary },
              ]}
              onPress={() => handleDeleteNote(item.localId)}
            >
              <Feather name="trash-2" size={18} color={BrandColors.error} />
            </Pressable>
          </View>
        ) : null}
      </Card>
    );
  };

  type QueueItem =
    | { type: "observation"; data: OfflineObservation }
    | { type: "task"; data: OfflineTask }
    | { type: "annotation"; data: OfflineAnnotation }
    | { type: "dqe"; data: PendingDQECapture }
    | { type: "snag"; data: PendingSnagCapture }
    | { type: "note"; data: OfflineNote }
    | { type: "voicecmd"; data: PendingVoiceCommand }
    | { type: "section"; title: string };

  const buildQueueItems = (): QueueItem[] => {
    const items: QueueItem[] = [];

    if (pendingDQECaptures.length > 0) {
      items.push({
        type: "section",
        title: `Pending DQE Captures (${pendingDQECaptures.length})`,
      });
      pendingDQECaptures.forEach((c) => items.push({ type: "dqe", data: c }));
    }

    if (pendingSnagCaptures.length > 0) {
      items.push({
        type: "section",
        title: `Pending Snags (${pendingSnagCaptures.length})`,
      });
      pendingSnagCaptures.forEach((s) => items.push({ type: "snag", data: s }));
    }

    if (pendingAnnotations.length > 0) {
      items.push({
        type: "section",
        title: `Pending Annotations (${pendingAnnotations.length})`,
      });
      pendingAnnotations.forEach((a) =>
        items.push({ type: "annotation", data: a }),
      );
    }

    if (pendingTasks.length > 0) {
      items.push({
        type: "section",
        title: `Pending Tasks (${pendingTasks.length})`,
      });
      pendingTasks.forEach((t) => items.push({ type: "task", data: t }));
    }

    if (pendingObservations.length > 0) {
      items.push({
        type: "section",
        title: `Pending Observations (${pendingObservations.length})`,
      });
      pendingObservations.forEach((o) =>
        items.push({ type: "observation", data: o }),
      );
    }

    if (voiceCommands.length > 0) {
      items.push({
        type: "section",
        title: `Commandes vocales à traiter (${voiceCommands.length})`,
      });
      voiceCommands.forEach((c) => items.push({ type: "voicecmd", data: c }));
    }

    if (pendingNotes.length > 0) {
      items.push({
        type: "section",
        title: `Notes du projet (${pendingNotes.length})`,
      });
      pendingNotes.forEach((n) => items.push({ type: "note", data: n }));
    }

    const totalCompleted =
      completedObservations.length +
      completedTasks.length +
      completedAnnotations.length +
      completedDQECaptures.length +
      completedSnagCaptures.length +
      completedNotes.length;
    if (totalCompleted > 0) {
      items.push({ type: "section", title: `Synced (${totalCompleted})` });
      completedNotes.forEach((n) => items.push({ type: "note", data: n }));
      completedDQECaptures.forEach((c) => items.push({ type: "dqe", data: c }));
      completedSnagCaptures.forEach((s) =>
        items.push({ type: "snag", data: s }),
      );
      completedAnnotations.forEach((a) =>
        items.push({ type: "annotation", data: a }),
      );
      completedTasks.forEach((t) => items.push({ type: "task", data: t }));
      completedObservations.forEach((o) =>
        items.push({ type: "observation", data: o }),
      );
    }

    return items;
  };

  const queueItems = buildQueueItems();
  const totalPending =
    pendingCount +
    taskPendingCount +
    annotationPendingCount +
    dqePendingCount +
    snagPendingCount +
    notePendingCount +
    voiceCommands.length;
  const totalCompleted =
    completedObservations.length +
    completedTasks.length +
    completedAnnotations.length +
    completedDQECaptures.length +
    completedSnagCaptures.length +
    completedNotes.length;

  const renderQueueItem = ({ item }: { item: QueueItem }) => {
    if (item.type === "section") {
      return (
        <ThemedText
          style={[styles.sectionTitle, { color: theme.textSecondary }]}
        >
          {item.title}
        </ThemedText>
      );
    }
    if (item.type === "dqe") {
      return renderDQECapture({ item: item.data });
    }
    if (item.type === "snag") {
      return renderSnagCapture({ item: item.data });
    }
    if (item.type === "note") {
      return renderNote({ item: item.data });
    }
    if (item.type === "voicecmd") {
      return renderVoiceCommand({ item: item.data });
    }
    if (item.type === "task") {
      return renderTask({ item: item.data });
    }
    if (item.type === "annotation") {
      return renderAnnotation({ item: item.data });
    }
    return renderObservation({ item: item.data });
  };

  const totalFailed =
    failedObsCount +
    failedTaskCount +
    failedAnnotationCount +
    failedDQECount +
    failedSnagCount +
    failedNoteCount;

  return (
    <BackgroundView style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + Spacing.lg }]}>
        <HeaderTitle />

        {!isNetworkAvailable ? (
          <View
            style={[
              styles.networkBanner,
              { backgroundColor: `${BrandColors.warning}20` },
            ]}
          >
            <Feather name="wifi-off" size={16} color={BrandColors.warning} />
            <ThemedText
              style={[styles.networkText, { color: BrandColors.warning }]}
            >
              Offline - items will sync when connected
            </ThemedText>
          </View>
        ) : null}

        <SyncProgressBar
          progress={syncProgress.overallProgress}
          isActive={isSyncing}
        />

        <SyncSuccessBanner
          count={totalCompleted}
          onClear={handleClearCompleted}
        />

        {totalPending > 0 ? (
          <View style={styles.headerActions}>
            {isSyncing ? (
              <Pressable
                style={[
                  styles.syncAllButton,
                  { backgroundColor: BrandColors.error },
                ]}
                onPress={handleCancelSync}
              >
                <Feather name="x" size={18} color="#FFFFFF" />
                <ThemedText style={styles.syncAllText}>Cancel</ThemedText>
              </Pressable>
            ) : (
              <Pressable
                style={[
                  styles.syncAllButton,
                  {
                    backgroundColor: isNetworkAvailable
                      ? BrandColors.primary
                      : theme.backgroundSecondary,
                  },
                ]}
                onPress={handleSyncAll}
                disabled={!isNetworkAvailable}
              >
                <Feather
                  name="upload-cloud"
                  size={18}
                  color={isNetworkAvailable ? "#FFFFFF" : theme.textTertiary}
                />
                <ThemedText
                  style={[
                    styles.syncAllText,
                    {
                      color: isNetworkAvailable
                        ? "#FFFFFF"
                        : theme.textTertiary,
                    },
                  ]}
                >
                  Sync All ({totalPending})
                </ThemedText>
              </Pressable>
            )}
            {!isSyncing && totalFailed > 0 ? (
              <Pressable
                style={[
                  styles.retryAllButton,
                  { borderColor: BrandColors.warning },
                ]}
                onPress={handleRetryAllFailed}
              >
                <Feather
                  name="refresh-cw"
                  size={16}
                  color={BrandColors.warning}
                />
                <ThemedText
                  style={[styles.retryAllText, { color: BrandColors.warning }]}
                >
                  {isNetworkAvailable
                    ? `Retry all failed (${totalFailed})`
                    : `Re-queue failed (${totalFailed})`}
                </ThemedText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <FlatList
        data={queueItems}
        renderItem={renderQueueItem}
        keyExtractor={(item, index) => {
          if (item.type === "section") return `section_${item.title}_${index}`;
          return item.data.localId;
        }}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: tabBarHeight + Spacing.xl + 80, flexGrow: 1 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather
              name="check-circle"
              size={96}
              color={BrandColors.success}
            />
            <ThemedText style={[styles.emptyTitle, { color: theme.text }]}>
              All synced!
            </ThemedText>
            <ThemedText
              style={[styles.emptyText, { color: theme.textSecondary }]}
            >
              No pending observations, tasks, or DQE captures
            </ThemedText>
          </View>
        }
      />

      <Modal
        visible={assignTarget !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setAssignTarget(null)}
      >
        <View style={styles.assignModalOverlay}>
          <View
            style={[
              styles.assignModalContent,
              {
                backgroundColor: theme.backgroundRoot,
                paddingBottom: insets.bottom + Spacing.lg,
              },
            ]}
          >
            <View style={styles.assignModalHeader}>
              <ThemedText style={styles.assignModalTitle}>
                Assign a project
              </ThemedText>
              <Pressable onPress={() => setAssignTarget(null)}>
                <Feather name="x" size={22} color={BrandColors.primary} />
              </Pressable>
            </View>
            <ThemedText
              style={[styles.assignModalHint, { color: theme.textSecondary }]}
            >
              This item was saved without a project and cannot sync. Pick the
              project it belongs to, then it will retry automatically.
            </ThemedText>
            <FlatList
              data={assignableProjects.filter((p) => !isMissingProjectId(p.id))}
              keyExtractor={(p) => p.id}
              ListEmptyComponent={
                <ThemedText
                  style={[
                    styles.assignModalEmpty,
                    { color: theme.textSecondary },
                  ]}
                >
                  {projectsLoading
                    ? "Loading projects…"
                    : "No projects available. Check your connection and try again."}
                </ThemedText>
              }
              renderItem={({ item: project }) => (
                <Pressable
                  onPress={() => handleAssignProject(project)}
                  style={[
                    styles.assignProjectRow,
                    { borderBottomColor: theme.border },
                  ]}
                >
                  <Feather
                    name="folder"
                    size={18}
                    color={BrandColors.primary}
                  />
                  <ThemedText
                    style={styles.assignProjectName}
                    numberOfLines={1}
                  >
                    {project.name || project.id}
                  </ThemedText>
                  <Feather
                    name="chevron-right"
                    size={18}
                    color={theme.textTertiary}
                  />
                </Pressable>
              )}
            />
          </View>
        </View>
      </Modal>
    </BackgroundView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  assignModalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  assignModalContent: {
    maxHeight: "70%",
    borderTopLeftRadius: BorderRadius.lg,
    borderTopRightRadius: BorderRadius.lg,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
  },
  assignModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.sm,
  },
  assignModalTitle: {
    ...Typography.h3,
  },
  assignModalHint: {
    ...Typography.bodySmall,
    marginBottom: Spacing.md,
  },
  assignModalEmpty: {
    ...Typography.bodySmall,
    paddingVertical: Spacing.lg,
    textAlign: "center",
  },
  assignProjectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  assignProjectName: {
    flex: 1,
  },
  header: {
    alignItems: "center",
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  headerActions: {
    marginTop: Spacing.md,
  },
  networkBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.sm,
    marginTop: Spacing.md,
    width: "100%",
  },
  networkText: {
    ...Typography.bodySmall,
    flex: 1,
  },
  progressContainer: {
    width: "100%",
    marginTop: Spacing.md,
  },
  progressBarBg: {
    height: 8,
    borderRadius: BorderRadius.full,
    overflow: "hidden",
  },
  progressBarFill: {
    height: "100%",
    borderRadius: BorderRadius.full,
  },
  progressText: {
    ...Typography.bodySmall,
    textAlign: "center",
    marginTop: Spacing.xs,
  },
  successBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.sm,
    marginTop: Spacing.md,
    width: "100%",
  },
  successBannerContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    flex: 1,
  },
  successBannerText: {
    ...Typography.bodySmall,
    fontWeight: "600",
  },
  clearButton: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: BorderRadius.sm,
    marginLeft: Spacing.sm,
  },
  clearButtonText: {
    ...Typography.label,
    fontWeight: "600",
  },
  syncAllButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
  },
  syncAllText: {
    ...Typography.label,
    color: "#FFFFFF",
  },
  retryAllButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    marginTop: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
  },
  retryAllText: {
    ...Typography.label,
  },
  listContent: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
  },
  observationCard: {
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  completedCard: {
    opacity: 0.85,
  },
  observationHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.md,
    marginBottom: Spacing.sm,
  },
  thumbnailPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: BorderRadius.sm,
    backgroundColor: "#EFF6FF",
    alignItems: "center",
    justifyContent: "center",
  },
  annotationThumbnail: {
    width: 48,
    height: 48,
    borderRadius: BorderRadius.sm,
  },
  observationInfo: {
    flex: 1,
  },
  observationTitle: {
    ...Typography.h3,
    marginBottom: 2,
  },
  observationDate: {
    ...Typography.bodySmall,
  },
  mediaCount: {
    ...Typography.bodySmall,
    marginTop: 2,
  },
  syncTimestamp: {
    ...Typography.caption,
    marginTop: 2,
  },
  syncBadge: {
    width: 28,
    height: 28,
    borderRadius: BorderRadius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  mediaProgressContainer: {
    marginBottom: Spacing.sm,
  },
  mediaProgressRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.xs,
  },
  mediaProgressText: {
    ...Typography.bodySmall,
  },
  uploadingIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  uploadingText: {
    ...Typography.bodySmall,
    fontWeight: "600",
  },
  miniProgressBg: {
    height: 4,
    borderRadius: BorderRadius.full,
    overflow: "hidden",
  },
  miniProgressFill: {
    height: "100%",
    borderRadius: BorderRadius.full,
  },
  description: {
    ...Typography.bodySmall,
    marginBottom: Spacing.md,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderRadius: BorderRadius.sm,
    marginBottom: Spacing.sm,
  },
  errorText: {
    ...Typography.bodySmall,
    flex: 1,
  },
  retryCountText: {
    ...Typography.caption,
    marginBottom: Spacing.xs,
  },
  actionButtons: {
    flexDirection: "row",
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.sm,
  },
  actionButtonText: {
    ...Typography.label,
    color: "#FFFFFF",
  },
  actionButtonIcon: {
    padding: Spacing.sm,
    borderRadius: BorderRadius.sm,
  },
  emptyContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.md,
  },
  emptyTitle: {
    ...Typography.h2,
  },
  snagMediaIconsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginLeft: Spacing.xs,
  },
  snagMediaMore: {
    fontSize: 11,
    fontWeight: "600",
    marginLeft: 2,
  },
  snagLocationText: {
    ...Typography.bodySmall,
    marginTop: Spacing.xs,
  },
  snagSuccessRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: Spacing.xs,
  },
  snagRemoteIdText: {
    fontSize: 12,
    fontWeight: "500",
    flex: 1,
  },
  emptyText: {
    ...Typography.body,
  },
  sectionTitle: {
    ...Typography.label,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: Spacing.md,
    marginBottom: Spacing.sm,
  },
  taskBadgeRow: {
    flexDirection: "row",
    marginBottom: 2,
  },
  taskTypeBadge: {
    backgroundColor: `${BrandColors.accent}20`,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
  },
  taskTypeBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    color: BrandColors.accent,
    letterSpacing: 0.5,
  },
  dqeQualityLabel: {
    fontSize: 11,
    fontWeight: "500",
    marginLeft: Spacing.xs,
    alignSelf: "center",
  },
  dqeStateBadgeColumn: {
    alignItems: "center",
    gap: 4,
  },
  dqeStateLabel: {
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
});
