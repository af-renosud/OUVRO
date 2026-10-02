/**
 * Shared types for the voice agent: a spoken command is transcribed, then
 * interpreted into one structured VoiceIntent that the client confirms and
 * executes through the existing offline queues.
 */

export const VOICE_ACTIONS = ["task", "fault", "reserve", "note"] as const;
export type VoiceAction = (typeof VOICE_ACTIONS)[number];

export const VOICE_SEVERITIES = ["minor", "major", "critical"] as const;
export type VoiceSeverity = (typeof VOICE_SEVERITIES)[number];

export const VOICE_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type VoicePriority = (typeof VOICE_PRIORITIES)[number];

export interface VoiceIntent {
  action: VoiceAction;
  title: string;
  description?: string;
  /** Only meaningful for fault/reserve */
  severity?: VoiceSeverity;
  contractorName?: string;
  location?: string;
  /** Only meaningful for task */
  priority?: VoicePriority;
}

export interface VoiceInterpretRequest {
  transcript: string;
  projectName?: string;
}

export interface VoiceInterpretSuccessResponse {
  intent: VoiceIntent;
}

export interface VoiceInterpretErrorResponse {
  error: string;
  /** Set when the model could not map the transcript to a supported action */
  code?: "COMMAND_NOT_UNDERSTOOD";
}

/** Note sync (BFF -> ARCHIDOC project-notes intake) */
export interface NoteSyncPayload {
  localId: string;
  projectId: string;
  projectName?: string;
  content: string;
  createdAt: string;
  createdBy?: string;
}

export interface NoteSyncSuccessResponse {
  success: true;
  localId: string;
  archidocNoteId: string;
}

export interface NoteSyncErrorResponse {
  success: false;
  error: string;
  localId: string;
  /** ARCHIDOC has not deployed the notes intake route yet — keep waiting, do not fail */
  code?: "ENDPOINT_NOT_LIVE";
}

/**
 * Validates and normalizes a candidate intent object (e.g. parsed from the
 * model's JSON output). Returns a clean VoiceIntent or null when invalid.
 * Pure — unit-testable without any AI dependency.
 */
export function parseVoiceIntent(raw: unknown): VoiceIntent | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const action = obj.action;
  if (
    typeof action !== "string" ||
    !(VOICE_ACTIONS as readonly string[]).includes(action)
  ) {
    return null;
  }

  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title) return null;

  const intent: VoiceIntent = {
    action: action as VoiceAction,
    title: title.slice(0, 200),
  };

  if (typeof obj.description === "string" && obj.description.trim()) {
    intent.description = obj.description.trim().slice(0, 2000);
  }
  if (
    typeof obj.severity === "string" &&
    (VOICE_SEVERITIES as readonly string[]).includes(obj.severity) &&
    (action === "fault" || action === "reserve")
  ) {
    intent.severity = obj.severity as VoiceSeverity;
  }
  if (typeof obj.contractorName === "string" && obj.contractorName.trim()) {
    intent.contractorName = obj.contractorName.trim().slice(0, 200);
  }
  if (typeof obj.location === "string" && obj.location.trim()) {
    intent.location = obj.location.trim().slice(0, 200);
  }
  if (
    typeof obj.priority === "string" &&
    (VOICE_PRIORITIES as readonly string[]).includes(obj.priority) &&
    action === "task"
  ) {
    intent.priority = obj.priority as VoicePriority;
  }

  return intent;
}
