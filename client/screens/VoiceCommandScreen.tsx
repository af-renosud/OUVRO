import React, {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Alert,
  TextInput,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { BrandColors, Spacing, BorderRadius } from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import {
  transcribeVoiceCommand,
  interpretVoiceCommand,
  VoiceInterpretError,
  voiceCredentials,
} from "@/lib/voice-agent";
import type { VoiceIntent, VoiceAction } from "../../shared/voice-intent-types";
import { offlineTaskService } from "@/lib/offline-tasks";
import { offlineNoteService } from "@/lib/offline-notes";
import { executeVoiceIntent } from "@/lib/voice-command-executor";
import {
  offlineVoiceCommandService,
  type PendingVoiceCommand,
} from "@/lib/offline-voice-commands";
import { MissingProjectError } from "@/lib/project-guard";
import { ArchidocConnection } from "@/components/ArchidocConnection";
import { legacyCaptureDispatchAllowed } from "@/lib/capture-dispatch-policy";

type Phase = "idle" | "recording" | "processing" | "confirm" | "executing";

const ACTION_LABELS: Record<VoiceAction, string> = {
  task: "Tâche",
  fault: "Défaut",
  reserve: "Réserve",
  note: "Note du projet",
};

const ACTION_ICONS: Record<VoiceAction, keyof typeof Feather.glyphMap> = {
  task: "check-square",
  fault: "alert-triangle",
  reserve: "flag",
  note: "file-text",
};

const connectionChecked = () => {};

export default function VoiceCommandScreen() {
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "VoiceCommand">>();
  const { projectId, projectName, autoProcessCommandId } = route.params;

  const {
    permissionStatus,
    isRecording,
    recordingDuration,
    recordingUri,
    startRecording,
    stopRecording,
    discardRecording,
    requestPermission,
    formatDuration,
  } = useAudioRecorder({ maxDurationSeconds: 120 });

  const [phase, setPhase] = useState<Phase>("idle");
  const [processingLabel, setProcessingLabel] = useState("");
  const [transcript, setTranscript] = useState("");
  const [intent, setIntent] = useState<VoiceIntent | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [pendingCommands, setPendingCommands] = useState<PendingVoiceCommand[]>(
    [],
  );
  const [processingCommandId, setProcessingCommandId] = useState<string | null>(
    null,
  );
  const pendingStopRef = useRef(false);
  const capturedAudioRef = useRef<{ uri: string; duration: number } | null>(
    null,
  );
  // When confirming a command that was recorded offline, the record must be
  // created under the project it was recorded for — not the currently opened
  // one — and the queued entry is only removed once execution commits.
  const sourceCmdRef = useRef<PendingVoiceCommand | null>(null);
  // Project the confirmed record will be created in — the queued command's
  // original project when reprocessing, otherwise the routed project. Shown
  // on the confirmation card so the user always sees the real target.
  const [targetProject, setTargetProject] = useState<{
    id: string;
    name: string;
  }>({
    id: projectId,
    name: projectName,
  });
  const autoProcessedRef = useRef(false);

  const refreshPending = useCallback(() => {
    setPendingCommands(offlineVoiceCommandService.getCommands());
  }, []);

  const processAudio = useCallback(
    async (
      audioUri: string,
      audioDuration: number,
      sourceCmd?: PendingVoiceCommand,
    ) => {
      capturedAudioRef.current = { uri: audioUri, duration: audioDuration };
      sourceCmdRef.current = sourceCmd ?? null;
      setTargetProject(
        sourceCmd
          ? { id: sourceCmd.projectId, name: sourceCmd.projectName }
          : { id: projectId, name: projectName },
      );
      setPhase("processing");

      // Fire-and-forget: fresh recordings are queued durably right away and
      // processed in the background (the record is created automatically
      // with a voice-origin warning). Nothing blocks on poor signal.
      if (!sourceCmd) {
        try {
          await offlineVoiceCommandService.add({
            projectId,
            projectName,
            audioUri,
            audioDuration,
          });
          discardRecording();
          setPhase("idle");
          const automatic = await legacyCaptureDispatchAllowed();
          Alert.alert(
            "Commande enregistrée",
            automatic
              ? "Traitement en arrière-plan : la tâche, le défaut, la réserve ou la note sera créée automatiquement (marquée « à vérifier »). Suivez l'avancement dans la file d'attente."
              : "L’enregistrement est conservé. Autorisez l’envoi pour ce projet, puis touchez « Traiter » pour vérifier et confirmer la commande. Aucun ancien enregistrement ne sera envoyé automatiquement.",
          );
        } catch (persistError) {
          // Keep the recorder file so the user can retry manually.
          console.error(
            "[VoiceCommand] Failed to queue raw audio:",
            persistError,
          );
          setPhase("idle");
          Alert.alert(
            "Commande vocale",
            "La commande n'a pas pu être mise en attente. Réessayez sans quitter l'écran.",
          );
        }
        return;
      }

      // Manual reprocessing of a queued command ("Traiter"): keep the
      // review/confirmation flow so stuck or not-understood commands can be
      // checked by a human.
      try {
        const online = await offlineVoiceCommandService.isOnline();
        if (!online) {
          setPhase("idle");
          await offlineVoiceCommandService.releaseClaim(sourceCmd.localId);
          Alert.alert(
            "Hors connexion",
            "Toujours pas de réseau — réessayez plus tard.",
          );
          return;
        }

        setProcessingLabel("Transcription…");
        const text = await transcribeVoiceCommand(
          audioUri,
          sourceCmd.projectId,
        );
        if (!text) {
          setPhase("idle");
          discardRecording();
          // Terminal: retrying an empty recording will never succeed.
          await offlineVoiceCommandService.markNotUnderstood(
            sourceCmd.localId,
            "Aucun texte détecté dans l'enregistrement.",
          );
          Alert.alert(
            "Commande vocale",
            "Aucun texte détecté dans cet enregistrement.",
          );
          return;
        }
        setTranscript(text);

        setProcessingLabel("Interprétation…");
        const parsed = await interpretVoiceCommand(
          text,
          sourceCmd.projectName,
          sourceCmd.projectId,
        );
        setIntent(parsed);
        setEditTitle(parsed.title);
        setEditDescription(parsed.description || "");
        setPhase("confirm");
        // The queued raw command (if any) is kept until execution commits.
      } catch (error) {
        setPhase("idle");
        if (error instanceof VoiceInterpretError && error.notUnderstood) {
          discardRecording();
          // Keep the recording, but stop auto-retrying it.
          void offlineVoiceCommandService.markNotUnderstood(
            sourceCmd.localId,
            error.message,
          );
          Alert.alert("Commande non comprise", error.message);
        } else {
          // Already durably queued — release the claim so it stays retryable.
          discardRecording();
          void offlineVoiceCommandService.releaseClaim(sourceCmd.localId);
          const msg =
            error instanceof Error ? error.message : "Erreur inconnue";
          Alert.alert(
            "Commande vocale",
            `${msg}\nLa commande reste en attente — réessayez plus tard.`,
          );
        }
      }
    },
    [projectId, projectName, discardRecording],
  );

  useEffect(() => {
    if (pendingStopRef.current && recordingUri) {
      pendingStopRef.current = false;
      void processAudio(recordingUri, recordingDuration);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingUri]);

  const handleMicPress = async () => {
    if (Platform.OS === "web") {
      Alert.alert(
        "Commande vocale",
        "Ouvrez l'application dans Expo Go pour utiliser la voix.",
      );
      return;
    }
    if (phase === "processing" || phase === "executing") return;

    if (isRecording) {
      pendingStopRef.current = true;
      await stopRecording();
      setPhase("processing");
      setProcessingLabel("Finalisation de l'enregistrement…");
      return;
    }

    if (permissionStatus !== "granted") {
      const granted = await requestPermission();
      if (!granted) {
        Alert.alert(
          "Microphone requis",
          "Autorisez l'accès au microphone pour les commandes vocales.",
        );
        return;
      }
    }
    setTranscript("");
    setIntent(null);
    await startRecording();
    setPhase("recording");
  };

  const resetToIdle = () => {
    // If this confirmation came from a queued offline command, it stays in
    // the queue (cancel must not lose the recording) — release the manual
    // claim so the background worker can pick it up again.
    if (sourceCmdRef.current) {
      void offlineVoiceCommandService.releaseClaim(
        sourceCmdRef.current.localId,
      );
    }
    discardRecording();
    capturedAudioRef.current = null;
    sourceCmdRef.current = null;
    setTargetProject({ id: projectId, name: projectName });
    setTranscript("");
    setIntent(null);
    setPhase("idle");
    refreshPending();
  };

  const executeIntent = async () => {
    if (!intent) return;
    const title = editTitle.trim();
    const description = editDescription.trim();
    if (!title) {
      Alert.alert("Commande vocale", "Le titre est requis.");
      return;
    }
    setPhase("executing");
    // Commands recorded offline execute under the project they were
    // recorded for, not the currently opened one.
    const sourceCmd = sourceCmdRef.current;
    // targetProject was set alongside sourceCmdRef in processAudio and is
    // exactly what the confirmation card displayed.
    const targetProjectId = targetProject.id;
    const targetProjectName = targetProject.name;
    let createdTaskLocalId: string | null = null;
    try {
      const write = await voiceCredentials(targetProjectId);
      if (write && intent.action !== "fault" && intent.action !== "reserve") {
        throw new Error(
          "L’envoi des tâches et notes n’est pas encore disponible avec cette connexion. La commande reste conservée.",
        );
      }
      if (sourceCmd) {
        // Durable pre-execution marker: a crash between record creation and
        // queue cleanup must be reconciled at startup, never re-executed.
        await offlineVoiceCommandService.markExecutionStarted(
          sourceCmd.localId,
        );
      }
      // Human-reviewed here, so no voice-origin warning is appended.
      const result = await executeVoiceIntent({
        intent,
        transcript,
        title,
        description: description || undefined,
        projectId: targetProjectId,
        projectName: targetProjectName,
        audio: capturedAudioRef.current ?? undefined,
        sourceVoiceCommandId: sourceCmd?.localId,
        normalWriteSubject: write?.subject,
      });
      createdTaskLocalId = result.createdTaskLocalId;

      if (sourceCmd) {
        // Execution committed — the queued raw command entry is no longer
        // needed. The task path normally copied the audio into its own
        // durable storage, but that copy is lenient: if the created task
        // still references the queued file (copy failed and fell back to the
        // source URI), the file must be kept alive for the task.
        let taskStillUsesSourceFile = false;
        if (intent.action === "task" && createdTaskLocalId) {
          const createdTask = offlineTaskService.getTask(createdTaskLocalId);
          taskStillUsesSourceFile =
            createdTask?.audioUri === sourceCmd.audioUri;
        }
        try {
          await offlineVoiceCommandService.remove(sourceCmd.localId, {
            keepFile: taskStillUsesSourceFile,
          });
        } catch {
          // Record committed but the queue entry couldn't be removed
          // durably — park it (executionStarted stays true, so it can only
          // be deleted, never re-executed).
          await offlineVoiceCommandService
            .markNotUnderstood(
              sourceCmd.localId,
              "Élément créé, mais la commande n'a pas pu être retirée de la file — supprimez-la manuellement.",
            )
            .catch(() => {});
        }
        sourceCmdRef.current = null;
      }

      Alert.alert(
        `${ACTION_LABELS[intent.action]} créée`,
        "Enregistrée dans la file de synchronisation.",
        [
          { text: "Nouvelle commande", onPress: resetToIdle },
          { text: "Fermer", onPress: () => navigation.goBack() },
        ],
      );
    } catch (error) {
      setPhase("confirm");
      if (sourceCmd) {
        // Target creation is rollback-safe (strict adds clean up before
        // rethrowing), so no record exists — make the command retryable.
        await offlineVoiceCommandService
          .clearExecutionStarted(sourceCmd.localId)
          .catch(() => {});
      }
      const msg =
        error instanceof MissingProjectError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Échec de l'enregistrement";
      Alert.alert("Commande vocale", msg);
      return;
    }
    setPhase("confirm");
  };

  const processPendingCommand = async (cmd: PendingVoiceCommand) => {
    const online = await offlineVoiceCommandService.isOnline();
    if (!online) {
      Alert.alert(
        "Hors connexion",
        "Toujours pas de réseau — réessayez plus tard.",
      );
      return;
    }
    // Atomically claim the command so the background worker skips it while
    // the human reviews it (and vice versa).
    const claimed = await offlineVoiceCommandService.claimForManual(
      cmd.localId,
    );
    if (!claimed) {
      Alert.alert(
        "Commande vocale",
        "Cette commande est déjà en cours de traitement.",
      );
      return;
    }
    setProcessingCommandId(cmd.localId);
    try {
      // The queued entry is only removed once the confirmed record is
      // actually created (see executeIntent); cancelling keeps it queued.
      await processAudio(cmd.audioUri, cmd.audioDuration, cmd);
    } finally {
      setProcessingCommandId(null);
    }
  };
  const processQueuedCommand = useEffectEvent((cmd: PendingVoiceCommand) =>
    processPendingCommand(cmd),
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    (async () => {
      await Promise.all([
        offlineVoiceCommandService.initialize(),
        offlineNoteService.initialize(),
      ]);
      if (!active) return;
      refreshPending();
      unsubscribe = offlineVoiceCommandService.subscribe(refreshPending);
      if (autoProcessCommandId && !autoProcessedRef.current) {
        autoProcessedRef.current = true;
        const cmd = offlineVoiceCommandService
          .getCommands()
          .find((c) => c.localId === autoProcessCommandId);
        if (cmd) void processQueuedCommand(cmd);
      }
    })();
    return () => {
      active = false;
      unsubscribe?.();
      if (sourceCmdRef.current) {
        void offlineVoiceCommandService.releaseClaim(
          sourceCmdRef.current.localId,
        );
        sourceCmdRef.current = null;
      }
    };
  }, [refreshPending, autoProcessCommandId]);

  const deletePendingCommand = (cmd: PendingVoiceCommand) => {
    if (
      offlineVoiceCommandService.getCommand(cmd.localId)?.status ===
      "processing"
    ) {
      Alert.alert(
        "Commande vocale",
        "Traitement en cours — réessayez dans un instant.",
      );
      return;
    }
    Alert.alert("Supprimer", "Supprimer cette commande vocale en attente ?", [
      { text: "Annuler", style: "cancel" },
      {
        text: "Supprimer",
        style: "destructive",
        onPress: async () => {
          const removed =
            await offlineVoiceCommandService.removeIfNotProcessing(cmd.localId);
          if (!removed) {
            Alert.alert(
              "Commande vocale",
              "Traitement en cours — réessayez dans un instant.",
            );
          }
        },
      },
    ]);
  };

  const renderConfirmCard = () => {
    if (!intent) return null;
    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.actionBadge}>
            <Feather
              name={ACTION_ICONS[intent.action]}
              size={16}
              color={BrandColors.accent}
            />
            <ThemedText style={styles.actionBadgeText}>
              {ACTION_LABELS[intent.action]}
            </ThemedText>
          </View>
          <ThemedText style={styles.projectText} numberOfLines={1}>
            {targetProject.name}
          </ThemedText>
        </View>

        <ThemedText style={styles.fieldLabel}>Titre</ThemedText>
        <TextInput
          style={styles.input}
          value={editTitle}
          onChangeText={setEditTitle}
          multiline
        />

        <ThemedText style={styles.fieldLabel}>Description</ThemedText>
        <TextInput
          style={[styles.input, styles.inputMultiline]}
          value={editDescription}
          onChangeText={setEditDescription}
          multiline
          placeholder="(optionnel)"
        />

        {intent.severity ? (
          <ThemedText style={styles.metaText}>
            Sévérité : {intent.severity}
          </ThemedText>
        ) : null}
        {intent.contractorName ? (
          <ThemedText style={styles.metaText}>
            Entreprise : {intent.contractorName}
          </ThemedText>
        ) : null}
        {intent.location ? (
          <ThemedText style={styles.metaText}>
            Localisation : {intent.location}
          </ThemedText>
        ) : null}
        {intent.priority ? (
          <ThemedText style={styles.metaText}>
            Priorité : {intent.priority}
          </ThemedText>
        ) : null}

        <ThemedText style={styles.transcriptLabel}>Transcription</ThemedText>
        <ThemedText style={styles.transcriptText}>{transcript}</ThemedText>

        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.actionButton, styles.cancelButton]}
            onPress={resetToIdle}
            disabled={phase === "executing"}
          >
            <ThemedText style={styles.cancelButtonText}>Annuler</ThemedText>
          </Pressable>
          <Pressable
            style={[styles.actionButton, styles.confirmButton]}
            onPress={executeIntent}
            disabled={phase === "executing"}
          >
            {phase === "executing" ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <ThemedText style={styles.confirmButtonText}>
                Confirmer
              </ThemedText>
            )}
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.headerBar}>
        <Pressable
          style={styles.headerButton}
          onPress={() => navigation.goBack()}
          hitSlop={8}
        >
          <Feather name="x" size={24} color={BrandColors.primary} />
        </Pressable>
        <ThemedText style={styles.headerTitle}>Commande vocale</ThemedText>
        <View style={styles.headerButton} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + Spacing.xl },
        ]}
      >
        <ThemedText style={styles.projectLine} numberOfLines={1}>
          Projet : {projectName}
        </ThemedText>
        <ArchidocConnection
          projectId={targetProject.id}
          writeConsent
          onConnected={connectionChecked}
        />

        {phase === "confirm" || phase === "executing" ? (
          renderConfirmCard()
        ) : (
          <View style={styles.micArea}>
            <ThemedText style={styles.hintText}>
              {isRecording
                ? "Parlez… puis touchez pour arrêter"
                : phase === "processing"
                  ? processingLabel || "Traitement…"
                  : "Touchez le micro puis dictez, par ex. :\n« Créer une réserve pour le lot électricité : prise à déplacer au RDC »"}
            </ThemedText>
            <Pressable
              onPress={handleMicPress}
              disabled={phase === "processing"}
              style={({ pressed }) => [
                styles.micButton,
                isRecording && styles.micButtonRecording,
                (pressed || phase === "processing") && { opacity: 0.7 },
              ]}
            >
              {phase === "processing" ? (
                <ActivityIndicator size="large" color="#FFFFFF" />
              ) : (
                <Feather
                  name={isRecording ? "square" : "mic"}
                  size={40}
                  color="#FFFFFF"
                />
              )}
            </Pressable>
            {isRecording ? (
              <ThemedText style={styles.durationText}>
                {formatDuration(recordingDuration)}
              </ThemedText>
            ) : null}
          </View>
        )}

        {pendingCommands.length > 0 &&
        phase !== "confirm" &&
        phase !== "executing" ? (
          <View style={styles.pendingSection}>
            <ThemedText style={styles.pendingTitle}>
              Commandes en attente ({pendingCommands.length})
            </ThemedText>
            <ThemedText style={styles.pendingHint}>
              Traitées automatiquement en arrière-plan dès que le réseau est
              disponible.
            </ThemedText>
            {pendingCommands.map((cmd) => (
              <View key={cmd.localId} style={styles.pendingRow}>
                <Feather
                  name={
                    cmd.status === "not_understood" ? "alert-triangle" : "mic"
                  }
                  size={18}
                  color={
                    cmd.status === "not_understood"
                      ? BrandColors.error
                      : BrandColors.primary
                  }
                />
                <View style={styles.pendingInfo}>
                  <ThemedText style={styles.pendingProject} numberOfLines={1}>
                    {cmd.projectName}
                  </ThemedText>
                  <ThemedText style={styles.pendingMeta}>
                    {new Date(cmd.recordedAt).toLocaleString("fr-FR")} ·{" "}
                    {formatDuration(cmd.audioDuration)}
                  </ThemedText>
                  <ThemedText
                    style={[
                      styles.pendingMeta,
                      cmd.status === "not_understood" && {
                        color: BrandColors.error,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {cmd.status === "not_understood"
                      ? "Non comprise — traiter manuellement"
                      : cmd.status === "processing"
                        ? "Traitement en cours…"
                        : "En attente de traitement"}
                  </ThemedText>
                </View>
                <Pressable
                  style={styles.pendingAction}
                  onPress={() => processPendingCommand(cmd)}
                  disabled={processingCommandId !== null}
                >
                  {processingCommandId === cmd.localId ? (
                    <ActivityIndicator
                      size="small"
                      color={BrandColors.accent}
                    />
                  ) : (
                    <Feather name="play" size={20} color={BrandColors.accent} />
                  )}
                </Pressable>
                <Pressable
                  style={styles.pendingAction}
                  onPress={() => deletePendingCommand(cmd)}
                  disabled={processingCommandId !== null}
                >
                  <Feather name="trash-2" size={18} color={BrandColors.error} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFFFFF" },
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  headerButton: { width: 40, alignItems: "center" },
  headerTitle: { fontSize: 17, fontWeight: "700", color: BrandColors.primary },
  scrollContent: { paddingHorizontal: Spacing.lg },
  projectLine: {
    fontSize: 14,
    color: "#6B7280",
    marginBottom: Spacing.lg,
    textAlign: "center",
  },
  micArea: { alignItems: "center", paddingVertical: Spacing.xl },
  hintText: {
    fontSize: 15,
    color: "#374151",
    textAlign: "center",
    marginBottom: Spacing.xl,
    lineHeight: 22,
  },
  micButton: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: BrandColors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  micButtonRecording: { backgroundColor: BrandColors.error },
  durationText: {
    marginTop: Spacing.md,
    fontSize: 18,
    fontWeight: "600",
    color: BrandColors.error,
  },
  card: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: BorderRadius.lg,
    padding: Spacing.lg,
    backgroundColor: "#F9FAFB",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.md,
  },
  actionBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: "#EEF2FF",
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  actionBadgeText: {
    fontSize: 13,
    fontWeight: "700",
    color: BrandColors.accent,
  },
  projectText: { fontSize: 12, color: "#6B7280", maxWidth: 160 },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6B7280",
    marginTop: Spacing.sm,
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: BorderRadius.md,
    padding: Spacing.sm,
    fontSize: 15,
    backgroundColor: "#FFFFFF",
    color: "#111827",
  },
  inputMultiline: { minHeight: 70, textAlignVertical: "top" },
  metaText: { fontSize: 13, color: "#374151", marginTop: Spacing.xs },
  transcriptLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#9CA3AF",
    marginTop: Spacing.md,
  },
  transcriptText: {
    fontSize: 13,
    color: "#6B7280",
    fontStyle: "italic",
    marginTop: 2,
  },
  buttonRow: { flexDirection: "row", gap: Spacing.md, marginTop: Spacing.lg },
  actionButton: {
    flex: 1,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButton: { backgroundColor: "#E5E7EB" },
  cancelButtonText: { color: "#374151", fontWeight: "600" },
  confirmButton: { backgroundColor: BrandColors.primary },
  confirmButtonText: { color: "#FFFFFF", fontWeight: "700" },
  pendingSection: { marginTop: Spacing.xl },
  pendingTitle: { fontSize: 15, fontWeight: "700", color: BrandColors.primary },
  pendingHint: { fontSize: 12, color: "#6B7280", marginBottom: Spacing.sm },
  pendingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
  },
  pendingInfo: { flex: 1 },
  pendingProject: { fontSize: 14, fontWeight: "600", color: "#111827" },
  pendingMeta: { fontSize: 12, color: "#6B7280" },
  pendingAction: { padding: Spacing.xs },
});
