import { apiRequest } from "./query-client";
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
export async function transcribeVoiceCommand(audioUri: string, language = "French"): Promise<string> {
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
    language,
  });
  const result = (await res.json()) as { transcription?: string; error?: string };
  if (result.error) throw new Error(result.error);
  return (result.transcription || "").trim();
}

/** Interprets a transcript into a structured intent via the BFF. */
export async function interpretVoiceCommand(
  transcript: string,
  projectName?: string
): Promise<VoiceIntent> {
  const res = await apiRequest("POST", "/api/voice/interpret", { transcript, projectName });
  const data = (await res.json()) as
    | VoiceInterpretSuccessResponse
    | VoiceInterpretErrorResponse;
  if ("intent" in data) return data.intent;
  throw new VoiceInterpretError(
    data.error || "Commande non comprise",
    data.code === "COMMAND_NOT_UNDERSTOOD"
  );
}
