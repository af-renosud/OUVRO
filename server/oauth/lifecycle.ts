import { randomUUID } from "node:crypto";
import type { Request, Response, RequestHandler } from "express";

export type CallbackStage =
  | "callback_entry"
  | "request_validation"
  | "session_lookup"
  | "policy_validation"
  | "state_validation"
  | "state_consumption"
  | "token_preparation"
  | "token_transport"
  | "token_body"
  | "token_validation"
  | "identity_validation"
  | "grant_cleanup"
  | "token_persistence"
  | "success";
export type CallbackCategory =
  | "none"
  | "request_rejected"
  | "auth_unavailable"
  | "session_unavailable"
  | "pending_state_unavailable"
  | "state_expired"
  | "state_rejected"
  | "policy_rejected"
  | "state_persistence_failure"
  | "authorization_denied"
  | "authorization_error"
  | "discovery_failure"
  | "token_http_rejection"
  | "token_network_failure"
  | "token_timeout"
  | "token_response_invalid"
  | "identity_validation_failure"
  | "token_persistence_failure"
  | "pkce_verifier_unavailable"
  | "pkce_verifier_invalid"
  | "internal_failure"
  | "response_closed"
  | "callback_incomplete";
export type CallbackOutcome =
  | "success"
  | "rejected"
  | "failure"
  | "interrupted";
export type LifecycleDiagnostic = {
  diagnosticVersion: "oauth-lifecycle-v1";
  timestamp: string;
  requestId: string;
  event: "callback_received" | "token_request_dispatched" | "callback_outcome";
  stage: CallbackStage;
  tokenRequestAttempted: boolean;
  pkceVerifierUnavailable: boolean;
  outcome?: CallbackOutcome;
  category?: CallbackCategory;
  httpStatus?: number;
  tokenHttpStatus?: number;
  responseCompletion?: "finished" | "premature_close";
};
export type LifecycleLogger = (
  diagnostic: LifecycleDiagnostic,
) => void | Promise<void>;

// Never await a logging sink or allow its synchronous/asynchronous failure to
// affect OAuth. Used by the existing discovery diagnostics as well.
export function safeDiagnosticLog<T>(
  logger: (entry: T) => void | Promise<void>,
  entry: T,
): void {
  try {
    void Promise.resolve(logger(entry)).catch(() => {});
  } catch {
    /* best effort */
  }
}
const defaultLogger: LifecycleLogger = (entry) =>
  console.info("oauth_lifecycle", entry);
const status = (value: number | undefined) =>
  Number.isInteger(value) && value! >= 100 && value! <= 599 ? value : undefined;

// Inspect only allowlisted timeout indicators, never messages/stacks/bodies.
// AbortError alone does not establish a timeout.
export function isTimeout(error: unknown, signal?: AbortSignal): boolean {
  try {
    if (signal?.aborted && signal.reason?.name === "TimeoutError") return true;
    let current = error;
    for (let i = 0; i < 3 && current && typeof current === "object"; i++) {
      const item = current as {
        name?: unknown;
        code?: unknown;
        cause?: unknown;
      };
      if (
        item.name === "TimeoutError" ||
        [
          "ETIMEDOUT",
          "UND_ERR_CONNECT_TIMEOUT",
          "UND_ERR_HEADERS_TIMEOUT",
          "UND_ERR_BODY_TIMEOUT",
        ].includes(item.code as string)
      )
        return true;
      current = item.cause;
    }
  } catch {
    /* Untrusted error properties are not diagnostic inputs. */
  }
  return false;
}

export class CallbackLifecycle {
  private readonly requestId = randomUUID();
  private stage: CallbackStage = "callback_entry";
  private category: CallbackCategory = "none";
  private outcome: CallbackOutcome = "failure";
  private attempted = false;
  private missingVerifier = false;
  private tokenStatus?: number;
  private terminal = false;

  constructor(private logger: LifecycleLogger = defaultLogger) {
    this.emit("callback_received");
  }
  private emit(
    event: LifecycleDiagnostic["event"],
    terminal?: Pick<
      LifecycleDiagnostic,
      "outcome" | "category" | "httpStatus" | "responseCompletion"
    >,
  ) {
    // Construct fields explicitly: never spread request, response, or error data.
    safeDiagnosticLog(this.logger, {
      diagnosticVersion: "oauth-lifecycle-v1",
      timestamp: new Date().toISOString(),
      requestId: this.requestId,
      event,
      stage: this.stage,
      tokenRequestAttempted: this.attempted,
      pkceVerifierUnavailable: this.missingVerifier,
      ...(this.tokenStatus === undefined
        ? {}
        : { tokenHttpStatus: this.tokenStatus }),
      ...terminal,
    });
  }
  at(stage: CallbackStage) {
    this.stage = stage;
  }
  result(category: CallbackCategory, outcome: CallbackOutcome = "failure") {
    this.category = category;
    this.outcome = outcome;
  }
  verifier(unavailable: boolean) {
    this.missingVerifier = unavailable;
  }
  dispatched() {
    // Processing may continue after a client disconnect; do not hide a later
    // actual attempt. The already-emitted close outcome remains a snapshot.
    if (this.attempted) return;
    this.attempted = true;
    this.stage = "token_transport";
    this.emit("token_request_dispatched");
  }
  tokenResponse(httpStatus: number, ok: boolean) {
    this.tokenStatus = status(httpStatus);
    this.at("token_body");
    if (!ok) this.result("token_http_rejection");
  }
  invalidTokenResponse() {
    if (this.category === "none") this.result("token_response_invalid");
  }
  tokenFailure(error: unknown, signal?: AbortSignal) {
    if (this.category !== "none") return;
    this.result(
      !this.attempted
        ? "internal_failure"
        : isTimeout(error, signal)
          ? "token_timeout"
          : this.stage === "token_validation"
            ? "token_response_invalid"
            : "token_network_failure",
    );
  }
  caught(code?: string) {
    if (this.category !== "none") return;
    if (code === "AUTH_NOT_AVAILABLE") return this.result("auth_unavailable");
    if (code === "SESSION_REQUIRED")
      return this.result("session_unavailable", "rejected");
    if (code === "invalid_request")
      return this.result("request_rejected", "rejected");
    if (
      code === "PILOT_SESSION_INVALID" ||
      code === "PILOT_PROJECT_FORBIDDEN" ||
      code === "PILOT_NOT_AVAILABLE" ||
      code === "PILOT_WEB_ONLY"
    )
      return this.result("policy_rejected", "rejected");
    const categories: Partial<Record<CallbackStage, CallbackCategory>> = {
      session_lookup: "session_unavailable",
      state_validation: "state_rejected",
      state_consumption: "state_persistence_failure",
      identity_validation: "identity_validation_failure",
      token_persistence: "token_persistence_failure",
    };
    this.result(categories[this.stage] || "internal_failure");
  }
  complete(
    res: Pick<Response, "statusCode" | "headersSent">,
    finished: boolean,
  ) {
    if (this.terminal) return;
    this.terminal = true;
    const httpStatus =
      finished || res.headersSent ? status(res.statusCode) : undefined;
    const entryRejected =
      this.stage === "callback_entry" &&
      httpStatus !== undefined &&
      httpStatus >= 400;
    this.emit("callback_outcome", {
      outcome: finished
        ? entryRejected
          ? "rejected"
          : this.outcome
        : "interrupted",
      category: !finished
        ? "response_closed"
        : entryRejected
          ? "request_rejected"
          : this.category === "none" && this.stage !== "success"
            ? "callback_incomplete"
            : this.category,
      ...(httpStatus === undefined ? {} : { httpStatus }),
      responseCompletion: finished ? "finished" : "premature_close",
    });
  }
}

const callbacks = new WeakMap<Request, CallbackLifecycle>();
export function callbackLifecycle(
  req: Request,
  res: Response,
  logger?: LifecycleLogger,
): CallbackLifecycle {
  const existing = callbacks.get(req);
  if (existing) return existing;
  const diagnostic = new CallbackLifecycle(logger);
  callbacks.set(req, diagnostic);
  res.once("finish", () => diagnostic.complete(res, true));
  res.once("close", () => diagnostic.complete(res, res.writableFinished));
  return diagnostic;
}

// Mounted before body parsers. Query strings are neither parsed nor retained.
// Match Express's default case-insensitive, optional-trailing-slash routing.
export function callbackDiagnostics(logger?: LifecycleLogger): RequestHandler {
  return (req, res, next) => {
    if (
      /^\/api\/auth\/archidoc\/callback\/?$/i.test(req.url.split("?", 1)[0])
    ) {
      callbackLifecycle(req, res, logger);
    }
    next();
  };
}
