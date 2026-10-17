import { apiRequest, getApiUrl } from "./query-client";
import { legacyCaptureDispatchAllowed } from "./capture-dispatch-policy";
import { normalWriteCredentials } from "./archidoc-auth";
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

/** Only explicit manual processing can use a current normal-write grant. */
export async function voiceCredentials(projectId?: string) {
  if (await legacyCaptureDispatchAllowed()) return undefined;
  if (!projectId) throw new Error("Sélectionnez le projet de la commande.");
  try {
    return await normalWriteCredentials(projectId);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    throw new Error(
      code === "NORMAL_WRITES_NOT_READY"
        ? "L’envoi ARCHIDOC n’est pas encore activé. Votre enregistrement est conservé."
        : "Autorisez l’envoi pour ce projet dans ARCHIDOC, puis réessayez. Votre enregistrement est conservé.",
    );
  }
}

/** Transcribes a local audio recording through the existing BFF endpoint. */
export async function transcribeVoiceCommand(
  audioUri: string,
  projectId?: string,
): Promise<string> {
  const write = await voiceCredentials(projectId);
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

  const payload = {
    audioBase64: base64,
    mimeType: "audio/mp4",
    projectId,
  };
  const res = write
    ? await fetch(new URL("/api/transcribe", getApiUrl()), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...write.headers },
        credentials: "include",
        body: JSON.stringify(payload),
      })
    : await apiRequest("POST", "/api/transcribe", payload);
  const result = (await res.json()) as {
    transcription?: string;
    error?: string;
  };
  if (result.error) throw new Error(result.error);
  if (!res.ok) throw new Error(`Transcription indisponible (${res.status})`);
  return (result.transcription || "").trim();
}

/** Interprets a transcript into a structured intent via the BFF. */
export async function interpretVoiceCommand(
  transcript: string,
  projectName?: string,
  projectId?: string,
): Promise<VoiceIntent> {
  const write = await voiceCredentials(projectId);
  // apiRequest throws a generic Error on any non-2xx before the body can be
  // read, which would turn the server's definitive 422 COMMAND_NOT_UNDERSTOOD
  // into a "transient" failure that gets retried forever. Fetch directly so
  // the JSON body is always inspected.
  const res = await fetch(new URL("/api/voice/interpret", getApiUrl()), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...write?.headers },
    body: JSON.stringify({ transcript, projectName, projectId }),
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
