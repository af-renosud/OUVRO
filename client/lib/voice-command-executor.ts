import { offlineTaskService } from "./offline-tasks";
import { offlineSnagService } from "./offline-snags";
import { offlineNoteService } from "./offline-notes";
import type { VoiceIntent } from "../../shared/voice-intent-types";

/**
 * Warning appended to every record created automatically from a voice
 * command (no on-site confirmation): it syncs to ARCHIDOC inside the
 * record's text so the architect can spot it and verify the AI's
 * interpretation later.
 */
export const VOICE_ORIGIN_MARKER = "⚠ Créé par commande vocale — à vérifier";

export interface ExecuteVoiceIntentParams {
  intent: VoiceIntent;
  transcript: string;
  title: string;
  description?: string;
  projectId: string;
  projectName: string;
  /** Raw recording backing the command (required for the task path). */
  audio?: { uri: string; duration: number };
  /** Append VOICE_ORIGIN_MARKER to the synced text (auto-created records). */
  markVoiceOrigin?: boolean;
  /** Provenance stored on the created record (local metadata only) so an
   * interrupted hand-off can be reconciled instead of re-executed. */
  sourceVoiceCommandId?: string;
  /** Fresh explicit consent from the manual confirmation flow only. */
  normalWriteSubject?: string;
}

export interface ExecuteVoiceIntentResult {
  /** Local id of the created offline task, when intent.action === "task". */
  createdTaskLocalId: string | null;
}

/**
 * Creates the record described by an interpreted voice intent through the
 * normal offline queues (task / fault / reserve / note). Shared by the
 * manual confirmation path and the background processor.
 */
export async function executeVoiceIntent(
  params: ExecuteVoiceIntentParams,
): Promise<ExecuteVoiceIntentResult> {
  const {
    intent,
    transcript,
    projectId,
    projectName,
    audio,
    markVoiceOrigin,
    sourceVoiceCommandId,
  } = params;
  const title = params.title.trim();
  const description = (params.description || "").trim();
  if (!title) throw new Error("Le titre est requis.");

  const withMarker = (text: string) =>
    markVoiceOrigin ? `${text}\n\n${VOICE_ORIGIN_MARKER}` : text;

  let createdTaskLocalId: string | null = null;

  if (intent.action === "task") {
    if (!audio)
      throw new Error("Audio de la commande introuvable — réessayez.");
    // Background execution may run before any screen mounted the service.
    await offlineTaskService.initialize();
    const fullText = withMarker(
      description ? `${title}\n${description}` : title,
    );
    // Single atomic, strict creation: transcription + accepted state are
    // persisted in one durable write, so a crash or storage failure can
    // never leave a half-finalized task after the source command is gone.
    const localId = await offlineTaskService.addTask({
      projectId,
      projectName,
      audioUri: audio.uri,
      audioDuration: audio.duration,
      priority: intent.priority,
      sourceVoiceCommandId,
      transcription: transcript,
      acceptedTranscription: fullText,
    });
    createdTaskLocalId = localId;
    offlineTaskService.syncAllPending().catch(() => {});
  } else if (intent.action === "fault" || intent.action === "reserve") {
    const desc = description
      ? withMarker(description)
      : markVoiceOrigin
        ? VOICE_ORIGIN_MARKER
        : undefined;
    await offlineSnagService.initialize();
    await offlineSnagService.addCapture({
      projectId,
      projectName,
      type: intent.action === "fault" ? "defaut" : "reserve",
      title,
      description: desc,
      severity: intent.severity,
      contractorName: intent.contractorName,
      location: intent.location,
      media: [],
      sourceVoiceCommandId,
      normalWriteSubject: params.normalWriteSubject,
    });
    offlineSnagService.syncAllPending().catch(() => {});
  } else {
    await offlineNoteService.initialize();
    await offlineNoteService.addNote({
      projectId,
      projectName,
      content: withMarker(description ? `${title}\n${description}` : title),
      sourceVoiceCommandId,
    });
  }

  return { createdTaskLocalId };
}
