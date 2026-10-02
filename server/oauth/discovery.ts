import {
  validateDiscovery,
  type OAuthProfile,
} from "../../shared/archidoc-oauth-profile";
import type { Transport } from "./protocol";
import { safeDiagnosticLog } from "./lifecycle";

export type DiscoveryStage =
  | "network"
  | "http"
  | "redirect"
  | "body"
  | "json"
  | "contract";
export type DiscoveryDiagnostic = {
  stage: DiscoveryStage;
  elapsedMs: number;
  status?: number;
  contentType?: string;
  finalUrl?: string;
  redirectTarget?: string;
  errorCode?: string;
};
export type DiscoveryLogger = (
  diagnostic: DiscoveryDiagnostic,
) => void | Promise<void>;

const MAX_BYTES = 65536;
const PATH = "/.well-known/oauth-authorization-server";
const safeCodes = new Set([
  "ABORT_ERR",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "AbortError",
  "TimeoutError",
]);
const contentTypes = new Set([
  "application/json",
  "application/problem+json",
  "text/html",
  "text/plain",
  "application/octet-stream",
]);

function safeCode(error: unknown): string {
  let current = error;
  for (let i = 0; i < 3 && current && typeof current === "object"; i++) {
    const candidate = current as {
      code?: unknown;
      name?: unknown;
      cause?: unknown;
    };
    if (typeof candidate.code === "string" && safeCodes.has(candidate.code))
      return candidate.code;
    if (typeof candidate.name === "string" && safeCodes.has(candidate.name))
      return candidate.name;
    current = candidate.cause;
  }
  return "unknown";
}

// A URL supplied by an upstream may embed credentials even in its path or host.
// Only the exact pinned destination is safe to print; all other URLs are redacted.
function safeUrl(value: string | null | undefined, pinned: string): string {
  if (!value) return "[redacted]";
  try {
    const url = new URL(value, pinned);
    return !url.username &&
      !url.password &&
      url.origin + url.pathname === pinned
      ? pinned
      : "[redacted]";
  } catch {
    return "[redacted]";
  }
}

export async function discover(
  origin: string,
  profile: OAuthProfile,
  transport: Transport,
  logger: DiscoveryLogger,
): Promise<void> {
  const url = `${origin}${PATH}`;
  const started = performance.now();
  let stage: DiscoveryStage = "network";
  let response: Response | undefined;
  let code: string | undefined;
  const signal = AbortSignal.timeout(12000);
  try {
    response = await transport(url, {
      method: "GET",
      redirect: "manual",
      signal,
    });
    stage = "redirect";
    if (
      response.redirected ||
      (response.status >= 300 && response.status < 400)
    )
      throw new Error();
    stage = "http";
    if (!response.ok) throw new Error();
    stage = "body";
    if (Number(response.headers.get("content-length")) > MAX_BYTES)
      throw new Error();
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    if (reader) {
      while (true) {
        let part: ReadableStreamReadResult<Uint8Array>;
        try {
          part = await reader.read();
        } catch (error) {
          code = safeCode(error);
          throw error;
        }
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > MAX_BYTES) {
          void reader.cancel().catch(() => {});
          throw new Error();
        }
        text += decoder.decode(part.value, { stream: true });
      }
      text += decoder.decode();
    }
    if (text.length > MAX_BYTES) throw new Error();
    stage = "json";
    const data = JSON.parse(text);
    stage = "contract";
    validateDiscovery(data, profile);
  } catch (error) {
    if (stage === "network") code = safeCode(error);
    const rawType = response?.headers
      .get("content-type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    const diagnostic: DiscoveryDiagnostic = {
      stage,
      elapsedMs: Math.min(
        120000,
        Math.max(0, Math.round(performance.now() - started)),
      ),
      ...(response &&
      Number.isInteger(response.status) &&
      response.status >= 100 &&
      response.status <= 599
        ? { status: response.status }
        : {}),
      ...(rawType
        ? { contentType: contentTypes.has(rawType) ? rawType : "[other]" }
        : {}),
      ...(response ? { finalUrl: safeUrl(response.url || url, url) } : {}),
      ...(stage === "redirect"
        ? { redirectTarget: safeUrl(response?.headers.get("location"), url) }
        : {}),
      ...(code ? { errorCode: code } : {}),
    };
    safeDiagnosticLog(logger, diagnostic);
    throw error;
  }
}
