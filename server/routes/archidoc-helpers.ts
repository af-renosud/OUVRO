import type { Request, Response, NextFunction } from "express";

const ARCHIDOC_TIMEOUT_MS = 15000;
export const ARCHIDOC_UPLOAD_TIMEOUT_MS = 60000;

export function archidocFetch(
  url: string,
  options: RequestInit & { timeout?: number } = {},
): Promise<globalThis.Response> {
  const timeoutMs = options.timeout || ARCHIDOC_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  return fetch(url, {
    ...options,
    signal: controller.signal,
  })
    .then((response) => {
      clearTimeout(timeoutId);
      return response;
    })
    .catch((error) => {
      clearTimeout(timeoutId);
      if (error.name === "AbortError") {
        throw new Error(
          `ARCHIDOC request timed out after ${timeoutMs / 1000}s: ${url}`,
        );
      }
      throw error;
    });
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("timed out") || error.name === "AbortError")
  );
}

export function formatServerError(
  error: unknown,
  context: string,
): { status: number; message: string } {
  if (isTimeoutError(error)) {
    console.error(`[${context}] Timeout:`, error);
    return {
      status: 504,
      message: `ARCHIDOC server took too long to respond. Please retry.`,
    };
  }
  if (
    error instanceof TypeError &&
    (error.message.includes("fetch") || error.message.includes("network"))
  ) {
    console.error(`[${context}] Network error:`, error);
    return {
      status: 503,
      message: `Cannot reach ARCHIDOC server. Please retry shortly.`,
    };
  }
  console.error(`[${context}] Error:`, error);
  return { status: 500, message: `${context} failed. Please retry.` };
}

export function requireArchidocUrl(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const archidocApiUrl = process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
  if (!archidocApiUrl) {
    return res.status(503).json({
      success: false,
      error: "ARCHIDOC API URL not configured. Service unavailable.",
    });
  }
  res.locals.archidocApiUrl = archidocApiUrl;
  next();
}

export type ArchidocHttpResult<T> =
  | { data: T }
  | { error: string; status: number };

/**
 * Builds the standard headers for any request to ARCHIDOC, including the
 * mandatory Bearer key (their intake endpoints reject unauthenticated
 * requests). Returns null when OUVRO_API_KEY is missing — callers must fail
 * closed instead of forwarding an unauthenticated request (ARCHIDOC would
 * 401 it anyway).
 */
export function archidocAuthHeaders(
  context: string,
): Record<string, string> | null {
  const apiKey = process.env.OUVRO_API_KEY;
  if (!apiKey) {
    console.error(
      `[${context}] Server misconfigured: OUVRO_API_KEY is not set — refusing to forward unauthenticated request to ARCHIDOC`,
    );
    return null;
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
}

export async function archidocJsonPost<T = unknown>(
  url: string,
  body: object,
  context: string,
  timeout?: number,
): Promise<ArchidocHttpResult<T>> {
  // ARCHIDOC now enforces authentication on all intake endpoints (security
  // hardening on their side, ~2026-07-16). Every archidocJsonPost call targets
  // the ARCHIDOC API, so the Bearer key is attached centrally here — matching
  // the pattern already used by the dqe/snags/uploads/contractors routers.
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    console.error(
      `[${context}] Server misconfigured: OUVRO_API_KEY is not set — refusing to forward unauthenticated request to ARCHIDOC`,
    );
    return {
      error: "Server misconfigured: missing ARCHIDOC credentials",
      status: 500,
    };
  }

  const response = await archidocFetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    timeout,
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error(`[${context}] ARCHIDOC error:`, errorText);
    // ARCHIDOC's edge firewall returns a 403 Forbidden HTML page (not JSON)
    // when a request trips a WAF rule. Surface a clear, actionable message
    // instead of leaking the raw HTML so the field team understands this is an
    // ARCHIDOC-side block, not an app bug.
    const looksLikeFirewallBlock =
      response.status === 403 && /<\s*(?:!doctype|html)/i.test(errorText);
    if (looksLikeFirewallBlock) {
      return {
        error:
          "Blocked by the ARCHIDOC firewall (403). The ARCHIDOC team must allow this request — see server logs for details.",
        status: response.status,
      };
    }
    return {
      error: `Failed to ${context.toLowerCase()}`,
      status: response.status,
    };
  }

  const data = await response.json();
  return { data };
}

export function buildArchidocObservationPayload(fields: {
  projectId: string;
  title: string;
  description?: string | null;
  observedBy?: string;
  observedAt?: string;
  transcription?: string | null;
  translatedText?: string | null;
}) {
  return {
    projectId: fields.projectId,
    observedBy: fields.observedBy || "OUVRO Field User",
    summary:
      fields.title + (fields.description ? `: ${fields.description}` : ""),
    observedAt: fields.observedAt || new Date().toISOString(),
    classification: "general",
    status: "pending",
    priority: "normal",
    transcription: fields.transcription || undefined,
    translatedText: fields.translatedText || undefined,
  };
}
