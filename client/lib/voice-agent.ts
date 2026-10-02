import { apiRequest, getApiUrl } from "./query-client";
import type {
  VoiceIntent,
  VoiceInterpretSuccessResponse,
  VoiceInterpretErrorResponse,
} from "../../shared/voice-intent-types";

export class VoiceInterpretError extends Error {
  readonly notUnderstood: boolean;
  constructor(message: string, notUnderstood: boolean) {
    super(message);
    this.name = "VoiceInterpretError";
    this.notUnderstood = notUnderstood;
  }
}

/** Transcribes a local audio recording through the existing BFF endpoint. */
export async function transcribeVoiceCommand(
  audioUri: string,
): Promise<string> {
  const response = await fetch(audioUri);
  const blob = await response.blob();
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.onerror = () => reject(new Error("Lecture audio impossible"));
    reader.readAsDataURL(blob);
  });

  const res = await apiRequest("POST", "/api/transcribe", {
    audioBase64: base64,
    mimeType: "audio/mp4",
  });
  const result = (await res.json()) as {
    transcription?: string;
    error?: string;
  };
  if (result.error) throw new Error(result.error);
  return (result.transcription || "").trim();
}

/** Interprets a transcript into a structured intent via the BFF. */
export async function interpretVoiceCommand(
  transcript: string,
  projectName?: string,
): Promise<VoiceIntent> {
  // apiRequest throws a generic Error on any non-2xx before the body can be
  // read, which would turn the server's definitive 422 COMMAND_NOT_UNDERSTOOD
  // into a "transient" failure that gets retried forever. Fetch directly so
  // the JSON body is always inspected.
  const res = await fetch(new URL("/api/voice/interpret", getApiUrl()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript, projectName }),
    credentials: "include",
  });

  let data: VoiceInterpretSuccessResponse | VoiceInterpretErrorResponse | null =
    null;
  try {
    data = (await res.json()) as
      | VoiceInterpretSuccessResponse
      | VoiceInterpretErrorResponse;
  } catch {
    data = null;
  }

  if (res.ok && data && "intent" in data) return data.intent;

  const message =
    (data && "error" in data && data.error) ||
    `Erreur du serveur (${res.status})`;
  throw new VoiceInterpretError(
    message,
    data !== null && "code" in data && data.code === "COMMAND_NOT_UNDERSTOOD",
  );
}
