// server/index.ts
import express from "express";

// server/routes.ts
import { createServer } from "node:http";

// server/routes/ai.ts
import { Router } from "express";

// server/ai-client.ts
import { GoogleGenAI } from "@google/genai";
if (!process.env.AI_INTEGRATIONS_GEMINI_API_KEY) {
  console.warn(
    "[AI Client] WARNING: AI_INTEGRATIONS_GEMINI_API_KEY is not set"
  );
}
if (!process.env.GEMINI_DIRECT_API_KEY) {
  console.warn(
    "[AI Client] WARNING: GEMINI_DIRECT_API_KEY is not set \u2014 Files API uploads will fail"
  );
}
var ai = new GoogleGenAI({
  apiKey: process.env.AI_INTEGRATIONS_GEMINI_API_KEY,
  httpOptions: {
    apiVersion: "",
    baseUrl: process.env.AI_INTEGRATIONS_GEMINI_BASE_URL
  }
});
var directAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_DIRECT_API_KEY
});

// server/routes/capture-language.ts
var ENGLISH_CAPTURE_PROMPT = "Transcribe the English speech in this recording accurately and verbatim in English. Do not translate, paraphrase, summarize, or invent speech. Preserve construction terms, lot numbers, company names, and references as spoken. Only output the transcription, nothing else.";
var ENGLISH_DQE_PROMPT = ENGLISH_CAPTURE_PROMPT + " This is an architect's construction-site video narration. Transcribe the spoken observations, including defects; do not add observations inferred from the video images.";

// server/routes/ai-helpers.ts
async function transcribeAudio(audioBase64, mimeType = "audio/mp4") {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: ENGLISH_CAPTURE_PROMPT
          },
          {
            inlineData: {
              mimeType,
              data: audioBase64
            }
          }
        ]
      }
    ]
  });
  return response.text || "";
}

// server/routes/archidoc-helpers.ts
var ARCHIDOC_TIMEOUT_MS = 15e3;
function archidocFetch(url, options = {}) {
  const timeoutMs = options.timeout || ARCHIDOC_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, {
    ...options,
    signal: controller.signal
  }).then((response) => {
    clearTimeout(timeoutId);
    return response;
  }).catch((error) => {
    clearTimeout(timeoutId);
    if (error.name === "AbortError") {
      throw new Error(
        `ARCHIDOC request timed out after ${timeoutMs / 1e3}s: ${url}`
      );
    }
    throw error;
  });
}
function isTimeoutError(error) {
  return error instanceof Error && (error.message.includes("timed out") || error.name === "AbortError");
}
function formatServerError(error, context) {
  if (isTimeoutError(error)) {
    console.error(`[${context}] Timeout:`, error);
    return {
      status: 504,
      message: `ARCHIDOC server took too long to respond. Please retry.`
    };
  }
  if (error instanceof TypeError && (error.message.includes("fetch") || error.message.includes("network"))) {
    console.error(`[${context}] Network error:`, error);
    return {
      status: 503,
      message: `Cannot reach ARCHIDOC server. Please retry shortly.`
    };
  }
  console.error(`[${context}] Error:`, error);
  return { status: 500, message: `${context} failed. Please retry.` };
}
function requireArchidocUrl(req, res, next) {
  const archidocApiUrl = process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
  if (!archidocApiUrl) {
    return res.status(503).json({
      success: false,
      error: "ARCHIDOC API URL not configured. Service unavailable."
    });
  }
  res.locals.archidocApiUrl = archidocApiUrl;
  next();
}
function archidocAuthHeaders(context) {
  const apiKey = process.env.OUVRO_API_KEY;
  if (!apiKey) {
    console.error(
      `[${context}] Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC`
    );
    return null;
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`
  };
}
async function archidocJsonPost(url, body, context, timeout) {
  const headers = {
    "Content-Type": "application/json"
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    console.error(
      `[${context}] Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC`
    );
    return {
      error: "Server misconfigured: missing ARCHIDOC credentials",
      status: 500
    };
  }
  const response = await archidocFetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    timeout
  });
  if (!response.ok) {
    const errorText = await response.text();
    console.error(`[${context}] ARCHIDOC error:`, errorText);
    const looksLikeFirewallBlock = response.status === 403 && /<\s*(?:!doctype|html)/i.test(errorText);
    if (looksLikeFirewallBlock) {
      return {
        error: "Blocked by the ARCHIDOC firewall (403). The ARCHIDOC team must allow this request \u2014 see server logs for details.",
        status: response.status
      };
    }
    return {
      error: `Failed to ${context.toLowerCase()}`,
      status: response.status
    };
  }
  const data = await response.json();
  return { data };
}
function buildArchidocObservationPayload(fields) {
  return {
    projectId: fields.projectId,
    observedBy: fields.observedBy || "OUVRO Field User",
    summary: fields.title + (fields.description ? `: ${fields.description}` : ""),
    observedAt: fields.observedAt || (/* @__PURE__ */ new Date()).toISOString(),
    classification: "general",
    status: "pending",
    priority: "normal",
    transcription: fields.transcription || void 0,
    translatedText: fields.translatedText || void 0
  };
}

// server/routes/ai.ts
var aiRouter = Router();
aiRouter.post("/transcribe", async (req, res) => {
  try {
    const { audioBase64, mimeType = "audio/mp4" } = req.body;
    if (!audioBase64) {
      return res.status(400).json({ error: "Audio data is required" });
    }
    const transcription = await transcribeAudio(audioBase64, mimeType);
    return res.json({ transcription });
  } catch (error) {
    console.error("Error transcribing audio:", error);
    const { status: status2, message } = formatServerError(error, "Transcribe Audio");
    return res.status(status2).json({ error: message });
  }
});
aiRouter.post("/translate", async (req, res) => {
  try {
    const { text, targetLanguage = "French" } = req.body;
    if (!text) {
      return res.status(400).json({ error: "Text is required" });
    }
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Translate the following text to ${targetLanguage}. Only output the translation, nothing else:

${text}`
            }
          ]
        }
      ]
    });
    const translation = response.text || "";
    return res.json({ translation });
  } catch (error) {
    console.error("Error translating text:", error);
    const { status: status2, message } = formatServerError(error, "Translate Text");
    return res.status(status2).json({ error: message });
  }
});

// server/routes/archidoc.ts
import { Router as Router4 } from "express";

// server/oauth/router.ts
import { Router as Router3 } from "express";
import { randomBytes as randomBytes2, createHash as createHash3, timingSafeEqual } from "node:crypto";
import { z as z3 } from "zod";

// shared/project-rooms.ts
function parseProjectRooms(value, requestedProjectId) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid ARCHIDOC room response");
  }
  const body = value;
  if (body.projectId !== requestedProjectId || !Array.isArray(body.rooms)) {
    throw new Error("Invalid ARCHIDOC room project");
  }
  const seen = /* @__PURE__ */ new Set();
  const rooms = [];
  for (const room of body.rooms) {
    if (!room || typeof room !== "object" || typeof room.reference !== "string" || !room.reference.trim() || typeof room.name !== "string" || typeof room.floor !== "string" || typeof room.roomNumber !== "string") {
      throw new Error("Invalid ARCHIDOC room item");
    }
    if (!seen.has(room.reference)) {
      seen.add(room.reference);
      rooms.push({
        reference: room.reference,
        name: room.name,
        floor: room.floor,
        roomNumber: room.roomNumber
      });
    }
  }
  return rooms;
}

// server/oauth/store.ts
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash
} from "node:crypto";
import pg from "pg";
var digest = (value) => createHash("sha256").update(value).digest("hex");
function seal(value, id, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(value)),
    cipher.final(),
    cipher.getAuthTag()
  ]).toString("base64");
}
function unseal(value, id, key) {
  const data = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(
    Buffer.concat([
      cipher.update(data.subarray(12, -16)),
      cipher.final()
    ]).toString()
  );
}
var PostgresSessionStore = class {
  constructor(url, key, profile = "production") {
    this.url = url;
    this.key = key;
    this.profile = profile;
  }
  pool;
  async lock(rawId, fn) {
    this.pool ??= new pg.Pool({
      connectionString: this.url,
      max: 10,
      connectionTimeoutMillis: 5e3
    });
    const client = await this.pool.connect();
    const id = digest(`${this.profile}:${rawId}`);
    let locked = false;
    let discard = false;
    try {
      await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [
        id
      ]);
      locked = true;
      const save = async (target, session) => {
        await client.query(
          "INSERT INTO ouvro_oauth_sessions(id, payload, expires_at) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=$2, expires_at=$3",
          [target, seal(session, target, this.key), new Date(session.expires)]
        );
      };
      const remove = async () => {
        await client.query("DELETE FROM ouvro_oauth_sessions WHERE id=$1", [
          id
        ]);
      };
      return await fn({
        load: async () => {
          const result = await client.query(
            "SELECT payload FROM ouvro_oauth_sessions WHERE id=$1 AND expires_at > now()",
            [id]
          );
          return result.rows[0] ? unseal(result.rows[0].payload, id, this.key) : void 0;
        },
        save: (session) => save(id, session),
        remove,
        rotate: async (newId, session) => {
          await remove();
          await save(digest(`${this.profile}:${newId}`), session);
        }
      });
    } finally {
      if (locked) {
        try {
          await client.query(
            "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
            [id]
          );
        } catch {
          discard = true;
        }
      }
      client.release(discard || !locked);
    }
  }
};

// server/oauth/protocol.ts
import { z as z2 } from "zod";

// server/oauth/pilot-policy.ts
import { createHash as createHash2 } from "node:crypto";
function readPilotPolicy(env = process.env) {
  const subject2 = env.ARCHIDOC_OAUTH_PILOT_SUBJECT;
  const projectId = env.ARCHIDOC_OAUTH_PILOT_PROJECT_ID;
  const valid = (value) => !!value && value.length <= 200 && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
  if (env.ARCHIDOC_OAUTH_PILOT_ENABLED !== "true" || !valid(subject2) || !valid(projectId))
    return { enabled: false };
  return {
    enabled: true,
    subject: subject2,
    projectId,
    fingerprint: createHash2("sha256").update(JSON.stringify(["ouvro-production-pilot-v1", subject2, projectId])).digest("hex")
  };
}
function requirePilotProject(policy, projectId) {
  if (!policy?.enabled) throw new OAuthError(503, "PILOT_NOT_AVAILABLE");
  if (policy.projectId !== projectId)
    throw new OAuthError(403, "PILOT_PROJECT_FORBIDDEN");
}

// server/oauth/capture-policy.ts
import { z } from "zod";
var CAPTURE_SCOPE = "ouvro:rooms:read ouvro:projects:read ouvro:captures:write";
function captureTestId(value) {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    value
  ) ? value : void 0;
}
function sameScopes(actual, expected) {
  if (typeof actual !== "string") return false;
  const values = actual.split(" ");
  return new Set(values).size === values.length && values.length === expected.split(" ").length && expected.split(" ").every((scope) => values.includes(scope));
}
function capturePilotEnabled(env = process.env) {
  return env.NODE_ENV === "production" && env.ARCHIDOC_OAUTH_PILOT_ENABLED === "true" && env.ARCHIDOC_CAPTURE_PILOT_ENABLED === "true";
}
var photoSchema = z.object({
  localId: z.string().uuid(),
  fileName: z.string().min(1).max(200).regex(/^[^/\\\x00-\x1f\x7f]+$/),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(12 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
var captureSchema = z.object({
  localId: z.string().uuid(),
  type: z.enum(["defaut", "reserve"]),
  title: z.string().min(1).max(500).refine((value) => !!value.trim()),
  description: z.string().max(1e4).optional(),
  severity: z.enum(["minor", "major", "critical"]).optional(),
  contractorName: z.string().max(500).optional(),
  location: z.string().max(500).optional(),
  capturedAt: z.string().datetime({ offset: true })
}).strict();

// shared/archidoc-oauth-profile.ts
var ARCHIDOC_ISSUER = "https://archiouvro.com";
var ARCHIDOC_AUDIENCE = `${ARCHIDOC_ISSUER}/api/ouvro`;
var ARCHIDOC_PRODUCTION_CALLBACK = "https://site-scout--clivegpalmer.replit.app/api/auth/archidoc/callback";
var ARCHIDOC_DEV_ORIGIN = "https://9e7c5f6c-2648-453a-a615-dfd4e879ed8d-00-2o2glazxnwp0u.riker.replit.dev";
var OUVRO_DEV_ORIGIN = "https://1bc12285-51be-45e6-8280-f1108f78c1ea-00-1m5ohoxt9q835.kirk.replit.dev";
var ARCHIDOC_DEV_CALLBACK = `${OUVRO_DEV_ORIGIN}/api/auth/archidoc/callback`;
var OUVRO_DEV_INTEGRATION_PROJECT = "ouvro-dev-integration-project";
var OUVRO_DEV_ROOMS_PATH = "/archidoc-dev-rooms";
function oauthProfile(environment, enabled) {
  return environment === "development" && enabled === "true" ? "development" : "production";
}
function oauthOrigin(profile) {
  return profile === "development" ? ARCHIDOC_DEV_ORIGIN : ARCHIDOC_ISSUER;
}
function oauthCallback(profile) {
  return profile === "development" ? ARCHIDOC_DEV_CALLBACK : ARCHIDOC_PRODUCTION_CALLBACK;
}
var discoveryPaths = {
  authorization_endpoint: "/oauth/authorize",
  device_authorization_endpoint: "/oauth/device_authorization",
  token_endpoint: "/oauth/token",
  introspection_endpoint: "/oauth/introspect",
  revocation_endpoint: "/oauth/revoke"
};
function validateDiscovery(metadata, profile) {
  const origin = oauthOrigin(profile);
  if (!metadata || typeof metadata !== "object" || metadata.issuer !== ARCHIDOC_ISSUER)
    throw new Error("OAUTH_DISCOVERY_INVALID");
  for (const [field, path2] of Object.entries(discoveryPaths)) {
    const value = metadata[field];
    if (typeof value !== "string" || value !== `${origin}${path2}`)
      throw new Error("OAUTH_DISCOVERY_INVALID");
  }
}

// server/oauth/lifecycle.ts
import { randomUUID } from "node:crypto";
function safeDiagnosticLog(logger, entry) {
  try {
    void Promise.resolve(logger(entry)).catch(() => {
    });
  } catch {
  }
}
var defaultLogger = (entry) => console.info("oauth_lifecycle", entry);
var status = (value) => Number.isInteger(value) && value >= 100 && value <= 599 ? value : void 0;
function isTimeout(error, signal) {
  try {
    if (signal?.aborted && signal.reason?.name === "TimeoutError") return true;
    let current = error;
    for (let i = 0; i < 3 && current && typeof current === "object"; i++) {
      const item = current;
      if (item.name === "TimeoutError" || [
        "ETIMEDOUT",
        "UND_ERR_CONNECT_TIMEOUT",
        "UND_ERR_HEADERS_TIMEOUT",
        "UND_ERR_BODY_TIMEOUT"
      ].includes(item.code))
        return true;
      current = item.cause;
    }
  } catch {
  }
  return false;
}
var CallbackLifecycle = class {
  constructor(logger = defaultLogger) {
    this.logger = logger;
    this.emit("callback_received");
  }
  requestId = randomUUID();
  stage = "callback_entry";
  category = "none";
  outcome = "failure";
  attempted = false;
  missingVerifier = false;
  tokenStatus;
  terminal = false;
  emit(event, terminal) {
    safeDiagnosticLog(this.logger, {
      diagnosticVersion: "oauth-lifecycle-v1",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      requestId: this.requestId,
      event,
      stage: this.stage,
      tokenRequestAttempted: this.attempted,
      pkceVerifierUnavailable: this.missingVerifier,
      ...this.tokenStatus === void 0 ? {} : { tokenHttpStatus: this.tokenStatus },
      ...terminal
    });
  }
  at(stage) {
    this.stage = stage;
  }
  result(category, outcome = "failure") {
    this.category = category;
    this.outcome = outcome;
  }
  verifier(unavailable) {
    this.missingVerifier = unavailable;
  }
  dispatched() {
    if (this.attempted) return;
    this.attempted = true;
    this.stage = "token_transport";
    this.emit("token_request_dispatched");
  }
  tokenResponse(httpStatus, ok) {
    this.tokenStatus = status(httpStatus);
    this.at("token_body");
    if (!ok) this.result("token_http_rejection");
  }
  invalidTokenResponse() {
    if (this.category === "none") this.result("token_response_invalid");
  }
  tokenFailure(error, signal) {
    if (this.category !== "none") return;
    this.result(
      !this.attempted ? "internal_failure" : isTimeout(error, signal) ? "token_timeout" : this.stage === "token_validation" ? "token_response_invalid" : "token_network_failure"
    );
  }
  caught(code) {
    if (this.category !== "none") return;
    if (code === "AUTH_NOT_AVAILABLE") return this.result("auth_unavailable");
    if (code === "SESSION_REQUIRED")
      return this.result("session_unavailable", "rejected");
    if (code === "invalid_request")
      return this.result("request_rejected", "rejected");
    if (code === "PILOT_SESSION_INVALID" || code === "PILOT_PROJECT_FORBIDDEN" || code === "PILOT_NOT_AVAILABLE" || code === "PILOT_WEB_ONLY")
      return this.result("policy_rejected", "rejected");
    const categories = {
      session_lookup: "session_unavailable",
      state_validation: "state_rejected",
      state_consumption: "state_persistence_failure",
      identity_validation: "identity_validation_failure",
      token_persistence: "token_persistence_failure"
    };
    this.result(categories[this.stage] || "internal_failure");
  }
  complete(res, finished) {
    if (this.terminal) return;
    this.terminal = true;
    const httpStatus = finished || res.headersSent ? status(res.statusCode) : void 0;
    const entryRejected = this.stage === "callback_entry" && httpStatus !== void 0 && httpStatus >= 400;
    this.emit("callback_outcome", {
      outcome: finished ? entryRejected ? "rejected" : this.outcome : "interrupted",
      category: !finished ? "response_closed" : entryRejected ? "request_rejected" : this.category === "none" && this.stage !== "success" ? "callback_incomplete" : this.category,
      ...httpStatus === void 0 ? {} : { httpStatus },
      responseCompletion: finished ? "finished" : "premature_close"
    });
  }
};
var callbacks = /* @__PURE__ */ new WeakMap();
function callbackLifecycle(req, res, logger) {
  const existing = callbacks.get(req);
  if (existing) return existing;
  const diagnostic = new CallbackLifecycle(logger);
  callbacks.set(req, diagnostic);
  res.once("finish", () => diagnostic.complete(res, true));
  res.once("close", () => diagnostic.complete(res, res.writableFinished));
  return diagnostic;
}
function callbackDiagnostics(logger) {
  return (req, res, next) => {
    if (/^\/api\/auth\/archidoc\/callback\/?$/i.test(req.url.split("?", 1)[0])) {
      callbackLifecycle(req, res, logger);
    }
    next();
  };
}

// server/oauth/discovery.ts
var MAX_BYTES = 65536;
var PATH = "/.well-known/oauth-authorization-server";
var safeCodes = /* @__PURE__ */ new Set([
  "ABORT_ERR",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "AbortError",
  "TimeoutError"
]);
var contentTypes = /* @__PURE__ */ new Set([
  "application/json",
  "application/problem+json",
  "text/html",
  "text/plain",
  "application/octet-stream"
]);
function safeCode(error) {
  let current = error;
  for (let i = 0; i < 3 && current && typeof current === "object"; i++) {
    const candidate = current;
    if (typeof candidate.code === "string" && safeCodes.has(candidate.code))
      return candidate.code;
    if (typeof candidate.name === "string" && safeCodes.has(candidate.name))
      return candidate.name;
    current = candidate.cause;
  }
  return "unknown";
}
function safeUrl(value, pinned) {
  if (!value) return "[redacted]";
  try {
    const url = new URL(value, pinned);
    return !url.username && !url.password && url.origin + url.pathname === pinned ? pinned : "[redacted]";
  } catch {
    return "[redacted]";
  }
}
async function discover(origin, profile, transport, logger) {
  const url = `${origin}${PATH}`;
  const started = performance.now();
  let stage = "network";
  let response;
  let code;
  const signal = AbortSignal.timeout(12e3);
  try {
    response = await transport(url, {
      method: "GET",
      redirect: "manual",
      signal
    });
    stage = "redirect";
    if (response.redirected || response.status >= 300 && response.status < 400)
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
        let part;
        try {
          part = await reader.read();
        } catch (error) {
          code = safeCode(error);
          throw error;
        }
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > MAX_BYTES) {
          void reader.cancel().catch(() => {
          });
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
    const rawType = response?.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    const diagnostic = {
      stage,
      elapsedMs: Math.min(
        12e4,
        Math.max(0, Math.round(performance.now() - started))
      ),
      ...response && Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? { status: response.status } : {},
      ...rawType ? { contentType: contentTypes.has(rawType) ? rawType : "[other]" } : {},
      ...response ? { finalUrl: safeUrl(response.url || url, url) } : {},
      ...stage === "redirect" ? { redirectTarget: safeUrl(response?.headers.get("location"), url) } : {},
      ...code ? { errorCode: code } : {}
    };
    safeDiagnosticLog(logger, diagnostic);
    throw error;
  }
}

// server/oauth/protocol.ts
var ISSUER = ARCHIDOC_ISSUER;
var AUDIENCE = ARCHIDOC_AUDIENCE;
var SCOPE = "ouvro:rooms:read";
var CALLBACK = ARCHIDOC_PRODUCTION_CALLBACK;
var ORIGIN = new URL(CALLBACK).origin;
var opaque = z2.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/);
var project = z2.string().min(1).max(200).refine((v) => v.trim() === v && !/[\x00-\x1f\x7f]/.test(v));
var OAuthError = class extends Error {
  constructor(status2, code, retryAfter) {
    super(code);
    this.status = status2;
    this.code = code;
    this.retryAfter = retryAfter;
  }
};
function configuration(env = process.env) {
  if (env.ARCHIDOC_OAUTH_ENABLED !== "true") return;
  const {
    ARCHIDOC_OAUTH_CLIENT_SECRET: secret,
    ARCHIDOC_OAUTH_ENCRYPTION_KEY: encoded,
    DATABASE_URL: databaseUrl,
    OUVRO_API_KEY: integrationKey
  } = env;
  if (!secret || !encoded || !databaseUrl || !integrationKey || secret === integrationKey)
    return;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return;
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) return;
  return {
    secret,
    key,
    databaseUrl,
    integrationKey,
    profile: oauthProfile(env.NODE_ENV, env.ARCHIDOC_OAUTH_DEV_ENABLED),
    pilot: readPilotPolicy(env),
    captureEnabled: capturePilotEnabled(env),
    captureTestLocalId: captureTestId(env.ARCHIDOC_CAPTURE_TEST_LOCAL_ID),
    singleCaptureLocalId: captureTestId(env.ARCHIDOC_PHOTO_SINGLE_LOCAL_ID),
    normalCaptureEnabled: capturePilotEnabled(env) && env.ARCHIDOC_NORMAL_PHOTO_ENABLED === "true",
    captureDispatchEnabled: capturePilotEnabled(env) && env.ARCHIDOC_CAPTURE_DISPATCH_ENABLED === "true"
  };
}
var tokenSchema = z2.object({
  access_token: opaque,
  refresh_token: opaque,
  token_type: z2.literal("Bearer"),
  expires_in: z2.number().int().positive().max(600),
  scope: z2.string()
});
var Protocol = class {
  constructor(config, transport = fetch, discoveryLogger = (diagnostic) => console.warn("oauth_discovery_failure", diagnostic)) {
    this.config = config;
    this.transport = transport;
    this.discoveryLogger = discoveryLogger;
  }
  get origin() {
    return oauthOrigin(this.config.profile || "production");
  }
  discovery;
  ensureDiscovery() {
    return this.discovery ??= (async () => {
      try {
        await discover(
          this.origin,
          this.config.profile || "production",
          this.transport,
          this.discoveryLogger
        );
      } catch {
        throw new OAuthError(503, "OAUTH_DISCOVERY_INVALID");
      }
    })();
  }
  async request(path2, form, token, diagnostic, onResponse, json, clientVersion) {
    let signal;
    try {
      try {
        await this.ensureDiscovery();
      } catch (error) {
        diagnostic?.result("discovery_failure");
        throw error;
      }
      const url = `${this.origin}${path2}`;
      const init = {
        method: form || json ? "POST" : "GET",
        redirect: "error",
        signal: signal = AbortSignal.timeout(12e3),
        headers: form ? {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${Buffer.from(`ouvro-web:${new URLSearchParams({ v: this.config.secret }).toString().slice(2)}`).toString("base64")}`
        } : {
          Authorization: `Bearer ${token}`,
          "X-OUVRO-API-Key": this.config.integrationKey,
          ...json ? { "Content-Type": "application/json" } : {},
          ...clientVersion ? { "X-OUVRO-Client-Version": clientVersion } : {}
        },
        body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : void 0
      };
      diagnostic?.dispatched();
      const response = await this.transport(url, init);
      onResponse?.(response.status);
      diagnostic?.tokenResponse(response.status, response.ok);
      let text = "";
      const reader = response.body?.getReader();
      if (reader) {
        let size = 0;
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 2e6) {
            diagnostic?.invalidTokenResponse();
            await reader.cancel();
            throw new Error("oversize");
          }
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      }
      diagnostic?.at("token_validation");
      const data = text ? JSON.parse(text) : {};
      if (!response.ok) {
        const allowed = /* @__PURE__ */ new Set([
          "invalid_grant",
          "invalid_token",
          "insufficient_scope",
          "PROJECT_FORBIDDEN",
          "PROJECT_NOT_FOUND",
          "INVALID_INTEGRATION_CREDENTIAL",
          "INTEGRATION_NOT_CONFIGURED",
          "INVALID_ROOM_REFERENCES",
          "ROOMS_READ_FAILED",
          "rate_limited",
          "temporarily_unavailable",
          "CAPTURE_PILOT_DISABLED",
          "IDEMPOTENCY_CONFLICT",
          "UPLOAD_EXPIRED",
          "PHOTO_NOT_UPLOADED",
          "PHOTO_CONTENT_MISMATCH",
          "INVALID_PHOTO",
          "ROOM_NOT_IN_PROJECT",
          "invalid_request",
          "INVALID_REQUEST"
        ]);
        const code = allowed.has(data.error) ? data.error : "AUTH_UPSTREAM_FAILURE";
        const retry = response.headers.get("retry-after");
        throw new OAuthError(
          response.status >= 400 && response.status <= 599 ? response.status : 503,
          code,
          retry && /^\d{1,6}$/.test(retry) ? retry : void 0
        );
      }
      return data;
    } catch (error) {
      diagnostic?.tokenFailure(error, signal);
      if (error instanceof OAuthError) throw error;
      throw new OAuthError(503, "AUTH_UPSTREAM_FAILURE");
    }
  }
  async tokens(form, diagnostic, onResponse, expectedScope = SCOPE) {
    if (form.grant_type === "authorization_code") {
      diagnostic?.at("token_preparation");
      const verifier = form.code_verifier;
      const unavailable = verifier === void 0 || verifier === null || verifier === "";
      diagnostic?.verifier(unavailable);
      if (typeof verifier !== "string" || verifier.length === 0) {
        diagnostic?.result(
          unavailable ? "pkce_verifier_unavailable" : "pkce_verifier_invalid"
        );
        throw new OAuthError(
          400,
          unavailable ? "PKCE_VERIFIER_UNAVAILABLE" : "PKCE_VERIFIER_INVALID"
        );
      }
    }
    const result = tokenSchema.safeParse(
      await this.request(
        "/oauth/token",
        form,
        void 0,
        diagnostic,
        onResponse
      )
    );
    if (!result.success || !sameScopes(result.data.scope, expectedScope)) {
      diagnostic?.invalidTokenResponse();
      throw new OAuthError(503, "AUTH_UPSTREAM_FAILURE");
    }
    return result.data;
  }
  async identity(token, projectId, client, subject2, requiredScope = SCOPE) {
    const data = await this.request("/oauth/introspect", {
      token,
      token_type_hint: "access_token"
    });
    if (data.active !== true || data.client_id !== client || data.aud !== AUDIENCE || typeof data.sub !== "string" || !data.sub || data.sub.length > 200 || subject2 !== void 0 && data.sub !== subject2 || !Number.isSafeInteger(data.exp) || data.exp <= Math.floor(Date.now() / 1e3) || !Number.isSafeInteger(data.iat) || data.iat > Math.floor(Date.now() / 1e3) || !Array.isArray(data.project_ids) || data.project_ids.length !== 1 || data.project_ids[0] !== projectId) {
      throw new OAuthError(401, "invalid_token");
    }
    if (!sameScopes(data.scope, requiredScope) && !(requiredScope === SCOPE && sameScopes(data.scope, CAPTURE_SCOPE)))
      throw new OAuthError(403, "insufficient_scope");
    return {
      subject: data.sub,
      expiresAt: data.exp * 1e3,
      scope: data.scope
    };
  }
  revoke(token, hint = "refresh_token") {
    return this.request("/oauth/revoke", { token, token_type_hint: hint });
  }
  /** A revocation ACK is not evidence that the previously usable access died. */
  async accessTokenInactive(token) {
    const result = await this.request("/oauth/introspect", {
      token,
      token_type_hint: "access_token"
    });
    return result.active === false;
  }
};

// server/oauth/dev-room-page.ts
import { Router as Router2 } from "express";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
function devRoomPageEnabled(env) {
  return oauthProfile(env.NODE_ENV, env.EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED) === "development" && oauthProfile(env.NODE_ENV, env.ARCHIDOC_OAUTH_DEV_ENABLED) === "development";
}
function oauthReturnPath(profile, projectId, env) {
  return profile === "development" && devRoomPageEnabled(env) && projectId === OUVRO_DEV_INTEGRATION_PROJECT ? OUVRO_DEV_ROOMS_PATH : "/";
}
function createDevRoomPageRouter(env = process.env) {
  const router = Router2();
  router.get(OUVRO_DEV_ROOMS_PATH, (_req, res) => {
    if (!devRoomPageEnabled(env)) return res.sendStatus(404);
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    });
    res.type("html").send(
      readFileSync(
        resolve(process.cwd(), "server/templates/archidoc-dev-rooms.html"),
        "utf8"
      )
    );
  });
  return router;
}

// server/oauth/room-recovery.ts
import { randomUUID as randomUUID2 } from "node:crypto";
async function readPilotRooms({
  read,
  recover,
  logger = (event) => console.info("oauth_room_read", event)
}) {
  const requestId = randomUUID2();
  async function stage(event, action) {
    let httpStatus;
    const emit = (outcome, error) => {
      try {
        logger({
          requestId,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          event,
          outcome,
          ...httpStatus === void 0 ? {} : { httpStatus },
          ...outcome === "failed" ? {
            category: error instanceof OAuthError && error.code === "invalid_token" ? "invalid_token" : "request_failed"
          } : {}
        });
      } catch {
      }
    };
    emit("started");
    try {
      const result = await action((status2) => {
        httpStatus = status2;
      });
      emit("succeeded");
      return result;
    } catch (error) {
      emit("failed", error);
      throw error;
    }
  }
  try {
    return await stage("room_initial_read", read);
  } catch (error) {
    if (!recover || !(error instanceof OAuthError) || error.code !== "invalid_token")
      throw error;
    await stage("room_token_refresh", recover);
    return await stage("room_repeat_read", read);
  }
}

// server/oauth/normal-write-policy.ts
function normalWritesEnabled(env = process.env) {
  return env.ARCHIDOC_NORMAL_WRITES_ENABLED === "true";
}
var NORMAL_WRITE_ROUTES = /* @__PURE__ */ new Set([
  "/uploads/request-url",
  "/snags/submit",
  "/archidoc/upload-url"
]);

// shared/normal-write-policy.ts
var NORMAL_WRITE_SCOPE = "ouvro:rooms:read ouvro:projects:read ouvro:captures:write";
function hasNormalWriteScope(scope) {
  return typeof scope === "string" && [...new Set(scope.split(/\s+/).filter(Boolean))].sort().join(" ") === NORMAL_WRITE_SCOPE.split(" ").sort().join(" ");
}

// server/oauth/router.ts
var COOKIE = "__Host-ouvro";
var random = () => randomBytes2(32).toString("base64url");
var equal = (a, b) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
var cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
  maxAge: 30 * 864e5
};
var querySchema = z3.object({ projectId: project }).strict();
function parse(schema, value) {
  const parsed2 = schema.safeParse(value);
  if (!parsed2.success) throw new OAuthError(400, "invalid_request");
  return parsed2.data;
}
function browserId(req) {
  const cookies = (req.headers.cookie || "").split(";").map((v) => v.trim()).filter((v) => v.startsWith(`${COOKIE}=`));
  if (cookies.length > 1) throw new OAuthError(400, "invalid_request");
  const id = cookies[0]?.slice(COOKIE.length + 1);
  if (id && !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(id))
    throw new OAuthError(400, "invalid_request");
  return id;
}
function bearer(req) {
  if (req.rawHeaders.filter(
    (v, i) => i % 2 === 0 && v.toLowerCase() === "authorization"
  ).length > 1)
    throw new OAuthError(400, "invalid_request");
  const auth = req.headers.authorization;
  if (auth === void 0) return;
  if (!/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(auth) || auth.length > 8200)
    throw new OAuthError(401, "invalid_token");
  return auth.slice(7);
}
function csrf(req, session, origin, logout = false) {
  if (req.headers.origin !== origin || typeof req.headers["x-csrf-token"] !== "string" || ![session.csrf, ...logout ? session.logoutCsrf || [] : []].some(
    (token) => equal(req.headers["x-csrf-token"], token)
  ))
    throw new OAuthError(403, "CSRF_INVALID");
}
function createOAuthRouter(options = {}) {
  const router = Router3();
  const starts = /* @__PURE__ */ new Map();
  const persistent = /* @__PURE__ */ new Map();
  const run = (kind) => async (req, res) => {
    const diagnostic = kind === "callback" ? callbackLifecycle(req, res, options.lifecycleLogger) : void 0;
    diagnostic?.at("request_validation");
    res.set({
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer"
    });
    res.set("X-Ouvro-Normal-Writes", normalWritesEnabled() ? "true" : "false");
    let validatedCallback = false;
    let safeOrigin = new URL(oauthCallback("production")).origin;
    let safeReturnPath = "/";
    try {
      const config = (options.config || configuration)();
      if (!config) {
        if (kind === "status" || kind === "pilot")
          return res.json({ enabled: false, connected: false });
        throw new OAuthError(
          503,
          kind === "rooms" ? "ROOM_AUTH_UNAVAILABLE" : "AUTH_NOT_AVAILABLE"
        );
      }
      const protocol = new Protocol(config, options.transport);
      const profile = config.profile || "production";
      const production = profile === "production";
      const pilot = config.pilot;
      const enabled = !production || pilot?.enabled === true;
      if (kind === "start" && req.path === "/auth/archidoc/normal/start" && !normalWritesEnabled())
        throw new OAuthError(503, "NORMAL_WRITES_NOT_READY");
      if (kind === "start" && req.path === "/auth/archidoc/capture/start" && (!production || !config.captureEnabled))
        throw new OAuthError(503, "CAPTURE_NOT_AVAILABLE");
      if (kind === "pilot" && !production)
        throw new OAuthError(404, "PILOT_NOT_AVAILABLE");
      const origin = new URL(oauthCallback(profile)).origin;
      safeOrigin = origin;
      const callbackUrl = oauthCallback(profile);
      if (kind === "callback" && req.path !== "/auth/archidoc/callback")
        throw new OAuthError(400, "invalid_request");
      if (Buffer.byteLength(req.originalUrl) > 12e3 || Buffer.isBuffer(req.rawBody) && req.rawBody.length > 4096)
        throw new OAuthError(400, "invalid_request");
      const allowed = kind === "callback" ? ["code", "state", "error", "iss"] : kind === "status" || kind === "rooms" ? ["projectId"] : [];
      const params = new URL(req.originalUrl, origin).searchParams;
      for (const key of params.keys())
        if (!allowed.includes(key) || params.getAll(key).length !== 1)
          throw new OAuthError(400, "invalid_request");
      const native = bearer(req);
      if (native && production && (!pilot?.enabled || !["status", "rooms"].includes(kind) || typeof req.query.projectId !== "string"))
        throw new OAuthError(403, "PILOT_WEB_ONLY");
      if (native && (kind === "start" || kind === "logout" || kind === "callback"))
        throw new OAuthError(400, "NATIVE_DIRECT_AUTH_REQUIRED");
      const invalidatePolicy = async (session, locked) => {
        if (production && (!pilot?.enabled || session.policyFingerprint !== pilot.fingerprint)) {
          const obsolete = pilot?.enabled ? Object.values(session.grants) : [];
          if (pilot?.enabled) session.grants = {};
          delete session.pending;
          delete session.policyFingerprint;
          await locked.save(session);
          for (const grant of obsolete) {
            try {
              await protocol.revoke(grant.refresh);
            } catch {
            }
            try {
              await protocol.revoke(grant.access, "access_token");
            } catch {
            }
          }
          return true;
        }
        return false;
      };
      const verifiedIdentity = async (token, projectId, client, subject2) => {
        if (production) requirePilotProject(pilot, projectId);
        return protocol.identity(
          token,
          projectId,
          client,
          production && pilot?.enabled ? pilot.subject : subject2
        );
      };
      const verifyIssued = async (tokens, projectId, subject2, scope = SCOPE) => {
        try {
          if (production) requirePilotProject(pilot, projectId);
          return await protocol.identity(
            tokens.access_token,
            projectId,
            "ouvro-web",
            production && pilot?.enabled ? pilot.subject : subject2,
            scope
          );
        } catch (error) {
          for (const [token, hint] of [
            [tokens.refresh_token, "refresh_token"],
            [tokens.access_token, "access_token"]
          ]) {
            try {
              await protocol.revoke(token, hint);
            } catch {
            }
          }
          throw error;
        }
      };
      if (kind === "status" || kind === "rooms" || kind === "pilot") {
        const bootstrap = kind === "status" && !native && req.query.projectId === void 0;
        const projectId = kind === "pilot" ? pilot?.enabled ? pilot.projectId : "" : bootstrap ? "" : parse(querySchema, req.query).projectId;
        if (production && !bootstrap && kind !== "pilot")
          requirePilotProject(pilot, projectId);
        const respond = async (token, client, subject2, session, recover) => {
          const identity = await verifiedIdentity(
            token,
            projectId,
            client,
            subject2
          );
          if (kind === "status" || kind === "pilot")
            return res.json({
              enabled: true,
              connected: true,
              normalWritesEnabled: normalWritesEnabled(),
              writeConnected: normalWritesEnabled() && hasNormalWriteScope(identity.scope) && (!session || session.grants[projectId]?.normalWriteConsent === true && !session.grants[projectId]?.captureTestLocalId),
              projectId,
              ...kind === "pilot" ? {} : identity,
              ...session ? { csrfToken: session.csrf } : {}
            });
          const read = async (onResponse) => {
            const body = await protocol.request(
              `/api/ouvro/projects/${encodeURIComponent(projectId)}/rooms`,
              void 0,
              token,
              void 0,
              onResponse
            );
            try {
              return parseProjectRooms(body, projectId);
            } catch {
              throw new OAuthError(502, "INVALID_ROOM_REFERENCES");
            }
          };
          const rooms = production ? await readPilotRooms({
            read,
            recover: recover ? async (onResponse) => {
              token = await recover(onResponse);
            } : void 0,
            logger: options.roomLogger
          }) : await read();
          return res.json({ projectId, rooms });
        };
        if (native) return await respond(native, "ouvro-expo-go");
        const cookie2 = browserId(req);
        if (!cookie2 && !enabled)
          return res.json({ enabled: false, connected: false });
        const id2 = cookie2?.split(".")[0] || random();
        const store3 = options.store || persistent.get(profile) || new PostgresSessionStore(config.databaseUrl, config.key, profile);
        if (!options.store) persistent.set(profile, store3);
        return await store3.lock(id2, async (locked) => {
          let session = await locked.load();
          if (session && session.profile !== profile)
            throw new OAuthError(401, "SESSION_REQUIRED");
          if (session && !equal(cookie2?.split(".")[1] || "", session.credential))
            throw new OAuthError(401, "SESSION_REQUIRED");
          if (!session) {
            if (kind === "rooms")
              throw new OAuthError(401, "SESSION_REQUIRED");
            if (!enabled)
              return res.json({ enabled: false, connected: false });
            session = {
              profile,
              ...production && pilot?.enabled ? { policyFingerprint: pilot.fingerprint } : {},
              credential: random(),
              csrf: random(),
              expires: Date.now() + 30 * 864e5,
              grants: {}
            };
            const fresh = random();
            await locked.rotate(fresh, session);
            res.cookie(
              COOKIE,
              `${fresh}.${session.credential}`,
              cookieOptions
            );
          }
          const invalidated = await invalidatePolicy(session, locked);
          if (bootstrap || !enabled)
            return res.json({
              enabled,
              connected: false,
              csrfToken: session.csrf
            });
          if (invalidated && kind === "rooms")
            throw new OAuthError(401, "SESSION_REQUIRED");
          const grant = Object.hasOwn(session.grants, projectId) ? session.grants[projectId] : void 0;
          if (!grant) {
            if (kind === "rooms")
              throw new OAuthError(401, "SESSION_REQUIRED");
            return res.json({
              enabled: true,
              connected: false,
              ...kind === "pilot" ? {} : { projectId },
              csrfToken: session.csrf
            });
          }
          const refresh = async (onResponse) => {
            delete session.grants[projectId];
            await locked.save(session);
            const tokens = await protocol.tokens(
              {
                grant_type: "refresh_token",
                refresh_token: grant.refresh
              },
              void 0,
              onResponse,
              grant.scope || SCOPE
            );
            const identity = await verifyIssued(
              tokens,
              projectId,
              grant.subject,
              grant.scope || SCOPE
            );
            Object.assign(grant, {
              access: tokens.access_token,
              refresh: tokens.refresh_token,
              expires: Math.min(
                identity.expiresAt,
                Date.now() + tokens.expires_in * 1e3
              )
            });
            Object.defineProperty(session.grants, projectId, {
              value: grant,
              enumerable: true,
              configurable: true,
              writable: true
            });
            await locked.save(session);
          };
          let refreshed = false;
          try {
            if (production) {
              return await respond(
                grant.access,
                "ouvro-web",
                grant.subject,
                session,
                kind === "rooms" && !grant.pilotRoomRecoveryUsed ? async (onResponse) => {
                  grant.pilotRoomRecoveryUsed = true;
                  await refresh(onResponse);
                  return grant.access;
                } : void 0
              );
            }
            if (grant.expires <= Date.now() + 5e3) {
              await refresh();
              refreshed = true;
            }
            try {
              return await respond(
                grant.access,
                "ouvro-web",
                grant.subject,
                session
              );
            } catch (error) {
              if (!(error instanceof OAuthError) || error.code !== "invalid_token" || refreshed)
                throw error;
              await refresh();
              return await respond(
                grant.access,
                "ouvro-web",
                grant.subject,
                session
              );
            }
          } catch (error) {
            if (error instanceof OAuthError && [401, 403, 404].includes(error.status) && ![
              "INVALID_INTEGRATION_CREDENTIAL",
              "INTEGRATION_NOT_CONFIGURED"
            ].includes(error.code)) {
              delete session.grants[projectId];
              await locked.save(session);
            }
            throw error;
          }
        });
      }
      diagnostic?.at("session_lookup");
      const cookie = browserId(req);
      if (!cookie) throw new OAuthError(401, "SESSION_REQUIRED");
      const [id, credential] = cookie.split(".");
      const store2 = options.store || persistent.get(profile) || new PostgresSessionStore(config.databaseUrl, config.key, profile);
      if (!options.store) persistent.set(profile, store2);
      return await store2.lock(id, async (locked) => {
        const session = await locked.load();
        if (!session || session.profile !== profile)
          throw new OAuthError(401, "SESSION_REQUIRED");
        if (kind !== "logout" && !equal(credential, session.credential))
          throw new OAuthError(401, "SESSION_REQUIRED");
        if (kind !== "callback") {
          csrf(req, session, origin, kind === "logout");
          if (!req.is("application/json"))
            throw new OAuthError(400, "invalid_request");
          if (Buffer.isBuffer(req.rawBody)) {
            const names = [
              ...req.rawBody.toString().matchAll(/("(?:\\.|[^"\\])*")\s*:/g)
            ].map((m) => JSON.parse(m[1]));
            if (new Set(names).size !== names.length)
              throw new OAuthError(400, "invalid_request");
          }
        }
        if (kind === "start") {
          const input = production ? parse(
            z3.object({ projectId: project.optional() }).strict(),
            req.body
          ) : parse(querySchema, req.body);
          const projectId = input.projectId ?? (pilot?.enabled ? pilot.projectId : "");
          if (production) requirePilotProject(pilot, projectId);
          await invalidatePolicy(session, locked);
          if (production && pilot?.enabled) {
            const now = Date.now();
            for (const [key2, value] of starts)
              if (value.until <= now) starts.delete(key2);
            const key = req.ip || req.socket.remoteAddress || "unknown";
            const entry = starts.get(key) || {
              count: 0,
              until: now + 6e4
            };
            if (entry.count >= 5 || !starts.has(key) && starts.size >= 1e4)
              throw new OAuthError(429, "rate_limited", "60");
            entry.count++;
            starts.set(key, entry);
            session.policyFingerprint = pilot.fingerprint;
          }
          await protocol.ensureDiscovery();
          if (Object.keys(session.grants).length >= 50 && !Object.hasOwn(session.grants, projectId))
            throw new OAuthError(429, "rate_limited", "60");
          const state = random(), verifier = random();
          const captureConsent = req.path === "/auth/archidoc/capture/start";
          const normalConsent = req.path === "/auth/archidoc/normal/start";
          if (captureConsent && (!production || !config.captureEnabled))
            throw new OAuthError(503, "CAPTURE_NOT_AVAILABLE");
          const requestedScope = captureConsent || normalConsent ? CAPTURE_SCOPE : SCOPE;
          session.pending = {
            state,
            verifier,
            project: projectId,
            expires: Date.now() + 6e5,
            scope: requestedScope,
            ...normalConsent ? { normalWrite: true } : {}
          };
          await locked.save(session);
          const url = new URL("/oauth/authorize", protocol.origin);
          url.search = new URLSearchParams({
            response_type: "code",
            client_id: "ouvro-web",
            redirect_uri: callbackUrl,
            scope: requestedScope,
            resource: AUDIENCE,
            project_id: projectId,
            state,
            code_challenge: createHash3("sha256").update(verifier).digest("base64url"),
            code_challenge_method: "S256"
          }).toString();
          return res.json({ authorizationUrl: url.toString() });
        }
        if (kind === "logout") {
          parse(z3.object({}).strict(), req.body);
          const grants = Object.values(session.grants);
          await locked.remove();
          res.clearCookie(COOKIE, {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            path: "/"
          });
          let confirmed = true;
          for (const grant of grants) {
            let acknowledged = true;
            try {
              await protocol.revoke(grant.refresh);
            } catch {
              acknowledged = false;
            }
            if (production) {
              try {
                await protocol.revoke(grant.access, "access_token");
              } catch {
                acknowledged = false;
              }
              try {
                if (!await protocol.accessTokenInactive(grant.access))
                  confirmed = false;
              } catch {
                confirmed = false;
              }
            }
            if (!acknowledged) confirmed = false;
          }
          return res.json({ revocationConfirmed: confirmed });
        }
        diagnostic?.at("policy_validation");
        if (await invalidatePolicy(session, locked))
          throw new OAuthError(403, "PILOT_SESSION_INVALID");
        diagnostic?.at("state_validation");
        const callback = parse(
          z3.object({
            iss: z3.literal(ISSUER).optional(),
            state: z3.string().regex(/^[A-Za-z0-9_-]{43}$/),
            code: opaque.optional(),
            error: z3.enum([
              "access_denied",
              "invalid_request",
              "invalid_scope",
              "invalid_target",
              "unsupported_response_type",
              "temporarily_unavailable"
            ]).optional()
          }).strict(),
          req.query
        );
        const pending = session.pending;
        let stateExpired = false;
        if (!pending || (stateExpired = pending.expires <= Date.now()) || !equal(pending.state, callback.state) || Boolean(callback.code) === Boolean(callback.error)) {
          diagnostic?.result(
            !pending ? "pending_state_unavailable" : stateExpired ? "state_expired" : "state_rejected",
            "rejected"
          );
          throw new OAuthError(400, "INVALID_STATE");
        }
        validatedCallback = true;
        const returnPath = pending.normalWrite ? "/" : production ? pending.scope === CAPTURE_SCOPE ? "/photo-capture" : "/archidoc-pilot" : oauthReturnPath(profile, pending.project, process.env);
        safeReturnPath = returnPath;
        delete session.pending;
        diagnostic?.at("state_consumption");
        await locked.save(session);
        diagnostic?.at("policy_validation");
        if (production) requirePilotProject(pilot, pending.project);
        if (callback.error) {
          diagnostic?.result(
            callback.error === "access_denied" ? "authorization_denied" : "authorization_error",
            "rejected"
          );
          return res.redirect(
            303,
            `${origin}${returnPath}?archidocAuth=${callback.error === "access_denied" ? "denied" : "failed"}`
          );
        }
        diagnostic?.at("token_preparation");
        if (pending.normalWrite && !normalWritesEnabled())
          throw new OAuthError(503, "NORMAL_WRITES_NOT_READY");
        if (!pending.normalWrite && pending.scope === CAPTURE_SCOPE && !config.captureEnabled)
          throw new OAuthError(503, "CAPTURE_NOT_AVAILABLE");
        const tokens = await protocol.tokens(
          {
            grant_type: "authorization_code",
            code: callback.code,
            redirect_uri: callbackUrl,
            code_verifier: pending.verifier
          },
          diagnostic,
          void 0,
          pending.scope || SCOPE
        );
        diagnostic?.at("identity_validation");
        const identity = await verifyIssued(
          tokens,
          pending.project,
          void 0,
          pending.scope || SCOPE
        );
        diagnostic?.at("grant_cleanup");
        const replaced = Object.entries(session.grants).filter(
          ([p, g]) => p === pending.project || g.subject !== identity.subject
        );
        for (const [p, grant] of replaced) {
          delete session.grants[p];
          try {
            await protocol.revoke(grant.refresh);
          } catch {
          }
        }
        Object.defineProperty(session.grants, pending.project, {
          value: {
            access: tokens.access_token,
            refresh: tokens.refresh_token,
            subject: identity.subject,
            scope: tokens.scope,
            ...pending.normalWrite ? { normalWriteConsent: true } : {},
            ...pending.scope === CAPTURE_SCOPE && !pending.normalWrite ? { captureTestLocalId: config.captureTestLocalId } : {},
            expires: Math.min(
              identity.expiresAt,
              Date.now() + tokens.expires_in * 1e3
            )
          },
          writable: true,
          configurable: true,
          enumerable: true
        });
        session.logoutCsrf = [
          ...session.logoutCsrf || [],
          session.csrf
        ].slice(-50);
        session.csrf = random();
        session.credential = random();
        diagnostic?.at("token_persistence");
        await locked.save(session);
        res.cookie(COOKIE, `${id}.${session.credential}`, cookieOptions);
        diagnostic?.at("success");
        diagnostic?.result("none", "success");
        return res.redirect(
          303,
          `${origin}${returnPath}?archidocAuth=connected`
        );
      });
    } catch (error) {
      diagnostic?.caught(
        error instanceof OAuthError ? error.code : void 0
      );
      if (validatedCallback)
        return res.redirect(
          303,
          `${safeOrigin}${safeReturnPath}?archidocAuth=failed`
        );
      const safe = error instanceof OAuthError ? error : new OAuthError(503, "AUTH_NOT_AVAILABLE");
      if (safe.retryAfter) res.set("Retry-After", safe.retryAfter);
      if (safe.code === "invalid_token")
        res.set("WWW-Authenticate", 'Bearer error="invalid_token"');
      if (safe.code === "insufficient_scope")
        res.set(
          "WWW-Authenticate",
          `Bearer error="insufficient_scope", scope="${SCOPE}"`
        );
      return res.status(safe.status).json({ error: safe.code });
    }
  };
  router.get("/auth/archidoc/native-rooms", (req, res) => {
    res.set({
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer"
    });
    if (Object.keys(req.query).length || req.headers.authorization)
      return res.status(400).json({ error: "INVALID_REQUEST" });
    const config = (options.config || configuration)();
    if (config?.profile !== "production" || !config.pilot?.enabled)
      return res.json({ enabled: false });
    return res.json({ enabled: true, projectId: config.pilot.projectId });
  });
  router.get("/auth/archidoc/status", run("status"));
  router.get("/auth/archidoc/pilot", run("pilot"));
  router.post("/auth/archidoc/normal/start", run("start"));
  router.post("/auth/archidoc/start", run("start"));
  router.post("/auth/archidoc/capture/start", run("start"));
  router.get("/auth/archidoc/callback", run("callback"));
  router.post("/auth/archidoc/logout", run("logout"));
  router.get("/project-rooms", run("rooms"));
  return router;
}
var oauthRouter = createOAuthRouter();

// server/oauth/normal-write-auth.ts
function createNormalWriteAuthorizer(options) {
  const stores = /* @__PURE__ */ new Map();
  return async (req) => {
    if (!options.ready()) throw new OAuthError(503, "NORMAL_WRITES_NOT_READY");
    const config = (options.config ?? configuration)();
    if (!config) throw new OAuthError(503, "AUTH_NOT_AVAILABLE");
    const parsed2 = project.safeParse(req.body?.projectId);
    if (!parsed2.success) throw new OAuthError(400, "INVALID_PROJECT");
    const projectId = parsed2.data;
    if (config.profile === "production") requirePilotProject(config.pilot, projectId);
    const protocol = new Protocol(config, options.transport);
    const authorize = async (token2, client, subject2) => {
      const identity = await protocol.identity(
        token2,
        projectId,
        client,
        config.profile === "production" && config.pilot?.enabled ? config.pilot.subject : subject2,
        CAPTURE_SCOPE
      );
      if (subject2 && identity.subject !== subject2)
        throw new OAuthError(401, "invalid_token");
      return {
        projectId,
        subject: identity.subject,
        forward: async (path2, payload) => {
          if (!["/api/uploads/request-url", "/api/ouvro/snags", "/api/field-observations/upload-url"].includes(path2) || payload.projectId !== projectId) throw new OAuthError(403, "PROJECT_FORBIDDEN");
          const body = path2 === "/api/ouvro/snags" ? { ...payload, capturedBy: identity.subject } : payload;
          return protocol.request(
            path2,
            void 0,
            token2,
            void 0,
            void 0,
            body,
            req.header("x-ouvro-client-version")
          );
        }
      };
    };
    const token = bearer(req);
    const cookie = browserId(req);
    if (token) {
      if (cookie) throw new OAuthError(400, "AMBIGUOUS_CREDENTIALS");
      return authorize(token, "ouvro-expo-go");
    }
    if (!cookie) throw new OAuthError(401, "SESSION_REQUIRED");
    const profile = config.profile ?? "production";
    const store2 = options.store ?? stores.get(profile) ?? new PostgresSessionStore(config.databaseUrl, config.key, profile);
    stores.set(profile, store2);
    const [id, credential] = cookie.split(".");
    return store2.lock(id, async (locked) => {
      const session = await locked.load();
      if (!session || session.profile !== profile || session.expires <= Date.now() || !equal(session.credential, credential)) throw new OAuthError(401, "SESSION_REQUIRED");
      csrf(req, session, new URL(oauthCallback(profile)).origin);
      const grant = Object.hasOwn(session.grants, projectId) ? session.grants[projectId] : void 0;
      if (!grant || grant.normalWriteConsent !== true || !sameScopes(grant.scope, CAPTURE_SCOPE) || grant.captureTestLocalId) throw new OAuthError(403, "WRITE_CONSENT_REQUIRED");
      return authorize(grant.access, "ouvro-web", grant.subject);
    });
  };
}

// server/oauth/normal-write-runtime.ts
var authorizeNormalWrite = createNormalWriteAuthorizer({ ready: normalWritesEnabled });
function requiresNormalWrite(req) {
  return normalWritesEnabled() || req.headers.authorization !== void 0 || req.headers["x-csrf-token"] !== void 0;
}

// server/routes/archidoc.ts
var archidocRouter = Router4();
archidocRouter.use(requireArchidocUrl);
archidocRouter.post(
  "/archidoc/upload-url",
  async (req, res) => {
    try {
      const { fileName, contentType } = req.body;
      const archidocApiUrl = res.locals.archidocApiUrl;
      if (requiresNormalWrite(req)) {
        const access = await authorizeNormalWrite(req);
        return res.json(await access.forward("/api/field-observations/upload-url", {
          fileName,
          contentType,
          projectId: access.projectId
        }));
      }
      const result = await archidocJsonPost(
        `${archidocApiUrl}/api/field-observations/upload-url`,
        { fileName, contentType },
        "Upload URL request"
      );
      if ("error" in result) {
        return res.status(result.status).json({ error: result.error });
      }
      res.json(result.data);
    } catch (error) {
      if (error instanceof OAuthError)
        return res.status(error.status).json({ error: error.code, code: error.code });
      const { status: status2, message } = formatServerError(
        error,
        "Upload URL request"
      );
      res.status(status2).json({ error: message });
    }
  }
);
archidocRouter.post(
  "/archidoc/download-url",
  async (req, res) => {
    try {
      const { objectPath } = req.body;
      if (!objectPath) {
        return res.status(400).json({ error: "objectPath is required" });
      }
      const archidocApiUrl = res.locals.archidocApiUrl;
      const result = await archidocJsonPost(
        `${archidocApiUrl}/api/field-observations/download-url`,
        { objectPath },
        "Download URL request"
      );
      if ("error" in result) {
        return res.status(result.status).json({ error: result.error });
      }
      res.json(result.data);
    } catch (error) {
      const { status: status2, message } = formatServerError(
        error,
        "Download URL request"
      );
      res.status(status2).json({ error: message });
    }
  }
);
archidocRouter.post(
  "/archidoc/register-asset",
  async (req, res) => {
    try {
      const {
        observationId,
        assetType,
        mediaCategory,
        objectPath,
        fileName,
        mimeType
      } = req.body;
      const archidocApiUrl = res.locals.archidocApiUrl;
      const category = mediaCategory ?? assetType;
      const result = await archidocJsonPost(
        `${archidocApiUrl}/api/field-observations/${observationId}/assets`,
        { mediaCategory: category, objectPath, fileName, mimeType },
        "Register asset"
      );
      if ("error" in result) {
        return res.status(result.status).json({ error: result.error });
      }
      res.json(result.data);
    } catch (error) {
      const { status: status2, message } = formatServerError(error, "Register asset");
      res.status(status2).json({ error: message });
    }
  }
);
archidocRouter.post(
  "/archidoc/create-observation",
  async (req, res) => {
    try {
      const {
        projectId,
        title,
        description,
        transcription,
        translatedText,
        contractorName
      } = req.body;
      const archidocApiUrl = res.locals.archidocApiUrl;
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }
      const archidocPayload = buildArchidocObservationPayload({
        projectId,
        title,
        description,
        observedBy: contractorName,
        transcription,
        translatedText
      });
      console.log(
        "[CreateObs] Sending to ARCHIDOC:",
        JSON.stringify(archidocPayload)
      );
      const result = await archidocJsonPost(
        `${archidocApiUrl}/api/field-observations`,
        archidocPayload,
        "Create observation in ARCHIDOC"
      );
      if ("error" in result) {
        return res.status(500).json({ error: result.error });
      }
      const obsData = result.data;
      console.log("[CreateObs] Created in ARCHIDOC, ID:", obsData.id);
      res.json({ archidocObservationId: obsData.id });
    } catch (error) {
      const { status: status2, message } = formatServerError(
        error,
        "Create observation"
      );
      res.status(status2).json({ error: message });
    }
  }
);

// server/routes/sync.ts
import { Router as Router5 } from "express";
var syncRouter = Router5();
var VALID_PRIORITIES = ["low", "normal", "high", "urgent"];
var VALID_CLASSIFICATIONS = [
  "defect",
  "action",
  "followup",
  "general"
];
syncRouter.post(
  "/tasks/sync",
  requireArchidocUrl,
  async (req, res) => {
    const localId = req.body.localId || "unknown";
    try {
      const {
        projectId,
        projectName: projectName2,
        transcription,
        priority,
        classification,
        audioDuration,
        recordedAt,
        recordedBy
      } = req.body;
      console.log(`[Task Sync] localId=${localId} \u2014 received sync request`);
      if (!localId || localId === "unknown") {
        return res.status(400).json({
          success: false,
          error: "Missing required field: localId",
          localId
        });
      }
      if (!projectId) {
        return res.status(400).json({
          success: false,
          error: "Missing required field: projectId",
          localId
        });
      }
      const audioBase64 = req.body.audioBase64;
      if (!transcription && !audioBase64) {
        return res.status(400).json({
          success: false,
          error: "At least one of transcription or audioBase64 is required",
          localId
        });
      }
      if (transcription && transcription.length > 1e4) {
        return res.status(400).json({
          success: false,
          error: "Transcription exceeds maximum length of 10000 characters",
          localId
        });
      }
      if (priority && !VALID_PRIORITIES.includes(priority)) {
        return res.status(400).json({
          success: false,
          error: `Invalid priority: ${priority}. Must be one of: ${VALID_PRIORITIES.join(", ")}`,
          localId
        });
      }
      if (classification && !VALID_CLASSIFICATIONS.includes(classification)) {
        return res.status(400).json({
          success: false,
          error: `Invalid classification: ${classification}. Must be one of: ${VALID_CLASSIFICATIONS.join(", ")}`,
          localId
        });
      }
      const archidocApiUrl = res.locals.archidocApiUrl;
      let finalTranscription = transcription || "";
      if (!finalTranscription && audioBase64) {
        console.log(
          `[Task Sync] localId=${localId} \u2014 no transcription provided, auto-transcribing audio`
        );
        try {
          finalTranscription = await transcribeAudio(audioBase64);
          console.log(
            `[Task Sync] localId=${localId} \u2014 auto-transcription complete (${finalTranscription.length} chars)`
          );
        } catch (transcribeErr) {
          const errMsg = transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr);
          console.warn(
            `[Task Sync] localId=${localId} \u2014 auto-transcription failed: ${errMsg}. Sending with empty transcription.`
          );
        }
      }
      const titleText = finalTranscription ? finalTranscription.substring(0, 80).replace(/\n/g, " ").trim() + (finalTranscription.length > 80 ? "..." : "") : "Audio task (not yet transcribed)";
      const archidocPayload = {
        localId,
        projectId,
        title: titleText,
        transcription: finalTranscription,
        priority: priority || "normal",
        classification: classification || "general",
        audioDuration: audioDuration || 0,
        recordedAt: recordedAt || (/* @__PURE__ */ new Date()).toISOString(),
        recordedBy: recordedBy || "OUVRO Field User"
      };
      if (audioBase64) {
        archidocPayload.audioBase64 = audioBase64;
      }
      console.log(
        `[Task Sync] localId=${localId} \u2014 posting to ArchiDoc for project ${projectId}`
      );
      const result = await archidocJsonPost(
        `${archidocApiUrl}/api/ouvro/tasks`,
        archidocPayload,
        "Sync task to ArchiDoc"
      );
      if ("error" in result) {
        console.warn(
          `[Task Sync] localId=${localId} \u2014 ArchiDoc returned error: ${result.error} (status ${result.status})`
        );
        return res.status(502).json({
          success: false,
          error: result.error,
          localId
        });
      }
      const archidocData = result.data;
      const archidocTaskId = archidocData.id || archidocData.taskId || archidocData.task_id || `archidoc_${Date.now()}`;
      console.log(
        `[Task Sync] localId=${localId} \u2014 successfully synced, archidocTaskId=${archidocTaskId}`
      );
      return res.status(200).json({
        success: true,
        localId,
        archidocTaskId
      });
    } catch (error) {
      console.error(
        `[Task Sync] localId=${localId} \u2014 unexpected error:`,
        error
      );
      const { status: status2, message } = formatServerError(error, "Task Sync");
      const responseStatus = status2 === 503 || status2 === 504 ? status2 : 502;
      return res.status(responseStatus).json({
        success: false,
        error: message,
        localId
      });
    }
  }
);

// server/routes/dqe.ts
import fs from "node:fs";
import { pipeline } from "stream/promises";
import {
  Router as Router6
} from "express";

// shared/utils.ts
function mimeTypeFromUri(uri) {
  const ext = uri.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
  if (ext === "mov") return "video/quicktime";
  if (ext === "m4v") return "video/x-m4v";
  return "video/mp4";
}

// server/routes/dqe.ts
if (!process.env.OUVRO_API_KEY && process.env.NODE_ENV !== "production") {
  console.warn(
    "[DQE] WARNING: OUVRO_API_KEY is not set \u2014 requests to Archidoc DQE intake will be unauthenticated (development mode)"
  );
}
var MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
var TRANSCRIPTION_DOWNLOAD_TIMEOUT_MS = 12e4;
var GEMINI_POLL_INTERVAL_MS = 5e3;
var GEMINI_MAX_POLL_ATTEMPTS = 60;
async function defaultFetchVideoDownloadUrl(archidocApiUrl, videoObjectPath) {
  const result = await archidocJsonPost(
    `${archidocApiUrl}/api/field-observations/download-url`,
    { objectPath: videoObjectPath },
    "Resolve video download URL",
    15e3
  );
  if ("error" in result) {
    throw new Error(
      `Could not resolve download URL for objectPath: ${result.error}`
    );
  }
  const url = result.data.downloadURL || result.data.downloadUrl || result.data.url;
  if (typeof url !== "string" || !url) {
    throw new Error("Archidoc download-url response missing URL field");
  }
  return url;
}
function normalizeVideoMimeType(rawMimeType) {
  const lower = rawMimeType.toLowerCase();
  if (lower.includes("hvc1") || lower.includes("hevc") || lower.includes("h265") || lower.includes("h.265")) {
    return "video/mp4";
  }
  if (lower.includes("avc1") || lower.includes("h264") || lower.includes("h.264")) {
    return "video/mp4";
  }
  if (lower.includes("quicktime")) {
    return "video/mp4";
  }
  if (lower.startsWith("video/mp4")) {
    return "video/mp4";
  }
  if (lower.startsWith("video/")) {
    return rawMimeType.split(";")[0].trim();
  }
  return "video/mp4";
}
function makeRealTranscribeVideoDeps() {
  return {
    doHead: (url) => archidocFetch(url, { method: "HEAD", timeout: 15e3 }).catch(() => null),
    doGet: (url) => archidocFetch(url, { timeout: TRANSCRIPTION_DOWNLOAD_TIMEOUT_MS }),
    filesUpload: async (path2, mimeType, displayName) => {
      const r = await directAi.files.upload({
        file: path2,
        config: { mimeType, displayName }
      });
      return { name: r.name };
    },
    filesGet: async (name) => {
      const r = await directAi.files.get({ name });
      return { state: r.state, uri: r.uri, mimeType: r.mimeType };
    },
    pollIntervalMs: GEMINI_POLL_INTERVAL_MS,
    maxPollAttempts: GEMINI_MAX_POLL_ATTEMPTS,
    doGenerate: async (fileUri, fileMimeType) => {
      const response = await directAi.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: ENGLISH_DQE_PROMPT
              },
              { fileData: { mimeType: fileMimeType, fileUri } }
            ]
          }
        ]
      });
      return response.text?.trim() || "";
    },
    mkWriteStream: (path2) => fs.createWriteStream(path2),
    runPipeline: pipeline,
    fileExists: fs.existsSync,
    fileUnlink: fs.unlinkSync
  };
}
async function defaultTranscribeVideo(videoDownloadUrl, rawMimeType, deps = makeRealTranscribeVideoDeps()) {
  const mimeType = normalizeVideoMimeType(rawMimeType);
  const headResponse = await deps.doHead(videoDownloadUrl);
  if (headResponse) {
    const cl = headResponse.headers.get("content-length");
    if (cl !== null) {
      const byteSize = parseInt(cl, 10);
      if (!isNaN(byteSize) && byteSize > MAX_VIDEO_BYTES) {
        throw new Error(
          `Video too large for transcription: ${(byteSize / (1024 * 1024 * 1024)).toFixed(1)} GB exceeds 2 GB limit`
        );
      }
    }
  }
  const tempPath = `/tmp/dqe_video_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`;
  try {
    const videoResponse = await deps.doGet(videoDownloadUrl);
    if (!videoResponse.ok) {
      throw new Error(
        `Video download failed with status ${videoResponse.status}`
      );
    }
    if (!videoResponse.body) {
      throw new Error("Video response body is empty");
    }
    await deps.runPipeline(
      videoResponse.body,
      deps.mkWriteStream(tempPath)
    );
    const uploadResult = await deps.filesUpload(
      tempPath,
      mimeType,
      `dqe_narration_${Date.now()}`
    );
    const uploadedFileName = uploadResult.name;
    if (!uploadedFileName) {
      throw new Error("Gemini Files API returned no file name after upload");
    }
    let fileInfo = await deps.filesGet(uploadedFileName);
    let pollAttempts = 0;
    while (fileInfo.state === "PROCESSING") {
      if (pollAttempts >= deps.maxPollAttempts) {
        throw new Error(
          `Gemini video processing timed out after ${deps.maxPollAttempts} attempts`
        );
      }
      await new Promise(
        (resolve5) => setTimeout(resolve5, deps.pollIntervalMs)
      );
      fileInfo = await deps.filesGet(uploadedFileName);
      pollAttempts++;
    }
    if (fileInfo.state === "FAILED") {
      throw new Error("Gemini failed to process the uploaded video");
    }
    const fileUri = fileInfo.uri;
    if (!fileUri) {
      throw new Error("Gemini Files API returned no URI after processing");
    }
    return await deps.doGenerate(fileUri, fileInfo.mimeType ?? mimeType);
  } finally {
    try {
      if (deps.fileExists(tempPath)) deps.fileUnlink(tempPath);
    } catch {
    }
  }
}
async function defaultSubmitToArchidoc(archidocApiUrl, payload) {
  const headers = {
    "Content-Type": "application/json"
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to Archidoc",
      status: 500
    };
  }
  const response = await archidocFetch(
    `${archidocApiUrl}/api/ouvro/dqe/capture`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      timeout: 6e4
    }
  );
  if (!response.ok) {
    const errorText = await response.text();
    console.error(
      "[Submit DQE capture to ArchiDoc] ARCHIDOC error:",
      errorText
    );
    return {
      error: "Failed to submit DQE capture to ArchiDoc",
      status: response.status
    };
  }
  const data = await response.json();
  return { data };
}
function isAllowedVideoUrl(url) {
  try {
    const parsed2 = new URL(url);
    if (parsed2.protocol !== "https:") return false;
    const host = parsed2.hostname.replace(/^\[(.+)]$/, "$1").toLowerCase();
    if (/^127\.\d+\.\d+\.\d+$/.test(host)) return false;
    if (/^10\.\d+\.\d+\.\d+$/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host)) return false;
    if (/^192\.168\.\d+\.\d+$/.test(host)) return false;
    if (/^169\.254\.\d+\.\d+$/.test(host)) return false;
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host))
      return false;
    if (host === "::1") return false;
    if (/^fe[89ab]/i.test(host)) return false;
    if (/^f[cd]/i.test(host)) return false;
    if (/^::ffff:/i.test(host)) return false;
    if (host === "localhost") return false;
    if (host.endsWith(".internal") || host.endsWith(".local")) return false;
    return true;
  } catch {
    return false;
  }
}
function createDQERouter(deps = {}) {
  const effectiveFetchUrl = deps.fetchVideoDownloadUrl ?? defaultFetchVideoDownloadUrl;
  const effectiveTranscribe = deps.transcribeVideo ?? defaultTranscribeVideo;
  const effectiveSubmit = deps.submitToArchidoc ?? defaultSubmitToArchidoc;
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const router = Router6();
  router.post(
    "/dqe/submit",
    effectiveValidate,
    async (req, res) => {
      const localId = req.body.localId || "unknown";
      try {
        const {
          projectId,
          projectName: projectName2,
          videoObjectPath,
          videoUrl: clientVideoUrl,
          videoMimeType,
          architectNotes,
          videoDuration,
          qualityTier,
          capturedAt,
          capturedBy
        } = req.body;
        console.log(
          `[DQE Submit] localId=${localId} \u2014 received DQE submission`
        );
        if (!localId || localId === "unknown") {
          return res.status(400).json({
            success: false,
            error: "Missing required field: localId",
            localId
          });
        }
        if (!projectId) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: projectId",
            localId
          });
        }
        if (!videoObjectPath) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: videoObjectPath",
            localId
          });
        }
        const mimeType = videoMimeType || mimeTypeFromUri(videoObjectPath);
        const archidocApiUrl = res.locals.archidocApiUrl;
        let videoUrl;
        if (clientVideoUrl && isAllowedVideoUrl(clientVideoUrl)) {
          console.log(
            `[DQE Submit] localId=${localId} \u2014 using pre-resolved video URL from client`
          );
          videoUrl = clientVideoUrl;
        } else {
          if (clientVideoUrl) {
            console.warn(
              `[DQE Submit] localId=${localId} \u2014 client-supplied videoUrl rejected by SSRF check, falling back to server-side resolution`
            );
          } else {
            console.log(
              `[DQE Submit] localId=${localId} \u2014 resolving video download URL from Archidoc`
            );
          }
          try {
            videoUrl = await effectiveFetchUrl(archidocApiUrl, videoObjectPath);
          } catch (urlErr) {
            const msg = urlErr instanceof Error ? urlErr.message : "Failed to resolve video URL";
            console.warn(
              `[DQE Submit] localId=${localId} \u2014 download URL resolution failed: ${msg}`
            );
            return res.status(502).json({
              success: false,
              error: `Video URL unavailable: ${msg}`,
              localId
            });
          }
        }
        console.log(
          `[DQE Submit] localId=${localId} \u2014 transcribing video narration via Gemini`
        );
        let transcription;
        try {
          transcription = await effectiveTranscribe(videoUrl, mimeType);
          console.log(
            `[DQE Submit] localId=${localId} \u2014 transcription complete (${transcription.length} chars)`
          );
        } catch (transcribeErr) {
          const msg = transcribeErr instanceof Error ? transcribeErr.message : "Transcription failed";
          console.warn(
            `[DQE Submit] localId=${localId} \u2014 transcription failed: ${msg}`
          );
          return res.status(502).json({
            success: false,
            error: `Transcription failed: ${msg}`,
            localId
          });
        }
        const archidocPayload = {
          localId,
          projectId,
          projectName: projectName2 || "Unknown Project",
          videoObjectPath,
          videoUrl,
          videoMimeType: mimeType,
          transcription,
          videoDuration: videoDuration || 0,
          qualityTier: qualityTier || "standard",
          capturedAt: capturedAt || (/* @__PURE__ */ new Date()).toISOString(),
          capturedBy: capturedBy || "OUVRO Field User",
          ...architectNotes ? { architectNotes } : {}
        };
        console.log(
          `[DQE Submit] localId=${localId} \u2014 posting to ArchiDoc DQE for project ${projectId}`
        );
        const result = await effectiveSubmit(archidocApiUrl, archidocPayload);
        if ("error" in result) {
          console.warn(
            `[DQE Submit] localId=${localId} \u2014 ArchiDoc error: ${result.error} (${result.status ?? "?"})`
          );
          return res.status(result.status ?? 502).json({ success: false, error: result.error, localId });
        }
        const archidocDQEId = result.data?.id || result.data?.dqeId || result.data?.dqe_id || result.data?.captureId || `dqe_archidoc_${Date.now()}`;
        console.log(
          `[DQE Submit] localId=${localId} \u2014 submitted OK, archidocDQEId=${archidocDQEId}`
        );
        return res.status(200).json({ success: true, localId, archidocDQEId, transcription });
      } catch (error) {
        console.error(
          `[DQE Submit] localId=${localId} \u2014 unexpected error:`,
          error
        );
        const { status: status2, message } = formatServerError(error, "DQE Submit");
        const responseStatus = status2 === 503 || status2 === 504 ? status2 : 502;
        return res.status(responseStatus).json({ success: false, error: message, localId });
      }
    }
  );
  return router;
}
var dqeRouter = createDQERouter();

// server/routes/snags.ts
import {
  Router as Router7
} from "express";

// shared/snag-location.ts
function composeSnagLocation(location, roomSelection, projectId) {
  if (location !== void 0 && typeof location !== "string") {
    throw new Error("location must be a string");
  }
  let result = location;
  if (roomSelection) {
    if (roomSelection.projectId !== projectId) {
      throw new Error("roomSelection belongs to a different project");
    }
    if (typeof roomSelection.reference !== "string" || !roomSelection.reference.trim()) {
      throw new Error("ROOM_REFERENCE_UNAVAILABLE");
    }
    const reference = roomSelection.reference;
    if (result !== reference && !result?.startsWith(`${reference} \u2014 `)) {
      result = result ? `${reference} \u2014 ${result}` : reference;
    }
  }
  if (result && result.length > 500) {
    throw new Error("location must not exceed 500 UTF-16 code units");
  }
  return result;
}

// server/routes/snags.ts
if (!process.env.OUVRO_API_KEY && process.env.NODE_ENV !== "production") {
  console.warn(
    "[Snags] WARNING: OUVRO_API_KEY is not set \u2014 requests to Archidoc snag intake will be unauthenticated (development mode)"
  );
}
var SNAG_SUBMIT_TIMEOUT_MS = 3e4;
var CLIENT_VERSION_HEADER = "x-ouvro-client-version";
var ALLOWED_TYPES = /* @__PURE__ */ new Set(["defaut", "reserve"]);
var ALLOWED_SEVERITIES = /* @__PURE__ */ new Set(["minor", "major", "critical"]);
var ALLOWED_MEDIA_TYPES = /* @__PURE__ */ new Set(["photo", "video", "audio"]);
async function defaultForwardToArchidoc(archidocApiUrl, payload, clientVersion) {
  const headers = {
    "Content-Type": "application/json",
    "X-OUVRO-Client-Version": clientVersion
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to Archidoc",
      status: 500,
      code: "MISSING_API_KEY"
    };
  }
  const response = await archidocFetch(`${archidocApiUrl}/api/ouvro/snags`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    timeout: SNAG_SUBMIT_TIMEOUT_MS
  });
  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    console.error(
      `[Snags Submit] ARCHIDOC error (${response.status}):`,
      errorText
    );
    let parsedCode;
    let parsedMessage;
    if (errorText) {
      try {
        const parsed2 = JSON.parse(errorText);
        if (parsed2 && typeof parsed2 === "object") {
          if (typeof parsed2.error === "string") parsedCode = parsed2.error;
          if (typeof parsed2.message === "string")
            parsedMessage = parsed2.message;
        }
      } catch {
      }
    }
    if (response.status === 503) {
      return {
        error: parsedMessage || "Snag intake is not enabled on this Archidoc instance",
        status: 503,
        code: parsedCode || "FEATURE_DISABLED"
      };
    }
    return {
      error: parsedMessage || parsedCode || "Failed to submit snag to ArchiDoc",
      status: response.status,
      code: parsedCode
    };
  }
  const data = await response.json();
  return { data };
}
function validateMediaItem(item) {
  if (!item || typeof item !== "object") return "media item must be an object";
  if (!item.type || !ALLOWED_MEDIA_TYPES.has(item.type)) {
    return `media.type must be one of ${Array.from(ALLOWED_MEDIA_TYPES).join(", ")}`;
  }
  if (!item.objectPath || typeof item.objectPath !== "string") {
    return "media.objectPath is required";
  }
  if (!item.mimeType || typeof item.mimeType !== "string") {
    return "media.mimeType is required";
  }
  if (!item.fileName || typeof item.fileName !== "string") {
    return "media.fileName is required";
  }
  return null;
}
function createSnagsRouter(deps = {}) {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveForward = deps.forwardToArchidoc ?? defaultForwardToArchidoc;
  const router = Router7();
  router.post(
    "/snags/submit",
    effectiveValidate,
    async (req, res) => {
      const body = req.body || {};
      const localId = body.localId || "unknown";
      try {
        if (!localId || localId === "unknown") {
          return res.status(400).json({
            success: false,
            error: "Missing required field: localId",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (!body.projectId) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: projectId",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (!body.type || !ALLOWED_TYPES.has(body.type)) {
          return res.status(400).json({
            success: false,
            error: `Invalid type \u2014 must be one of ${Array.from(ALLOWED_TYPES).join(", ")}`,
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (!body.title || typeof body.title !== "string" || body.title.trim().length === 0) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: title",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (!body.capturedAt) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: capturedAt",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (!body.capturedBy && !deps.authorizeWrite) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: capturedBy",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (!Array.isArray(body.media)) {
          return res.status(400).json({
            success: false,
            error: "media must be an array",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        for (const m of body.media) {
          const err = validateMediaItem(m);
          if (err) {
            return res.status(400).json({
              success: false,
              error: err,
              code: "VALIDATION_FAILED",
              localId
            });
          }
        }
        if (body.severity && !ALLOWED_SEVERITIES.has(body.severity)) {
          return res.status(400).json({
            success: false,
            error: `Invalid severity \u2014 must be one of ${Array.from(ALLOWED_SEVERITIES).join(", ")}`,
            code: "VALIDATION_FAILED",
            localId
          });
        }
        if (body.roomSelection && (typeof body.roomSelection !== "object" || Array.isArray(body.roomSelection))) {
          return res.status(400).json({
            success: false,
            error: "Invalid roomSelection",
            code: "VALIDATION_FAILED",
            localId
          });
        }
        let composedLocation;
        try {
          composedLocation = composeSnagLocation(
            body.location,
            body.roomSelection,
            body.projectId
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "Invalid location";
          return res.status(message === "ROOM_REFERENCE_UNAVAILABLE" ? 503 : 400).json({
            success: false,
            error: message === "ROOM_REFERENCE_UNAVAILABLE" ? "Queued room selection has no reference; keep capture pending until manually resolved" : message,
            code: message === "ROOM_REFERENCE_UNAVAILABLE" ? message : "VALIDATION_FAILED",
            localId
          });
        }
        const archidocApiUrl = res.locals.archidocApiUrl;
        const clientVersion = req.header(CLIENT_VERSION_HEADER) || "unknown";
        const payload = {
          localId,
          projectId: body.projectId,
          projectName: body.projectName || "Unknown Project",
          type: body.type,
          title: body.title,
          capturedAt: body.capturedAt,
          capturedBy: body.capturedBy,
          media: body.media,
          ...body.description ? { description: body.description } : {},
          ...body.severity ? { severity: body.severity } : {},
          ...body.contractorId ? { contractorId: body.contractorId } : {},
          ...body.contractorName ? { contractorName: body.contractorName } : {},
          ...composedLocation ? { location: composedLocation } : {}
        };
        const authorization = deps.authorizeWrite ? await deps.authorizeWrite(req) : void 0;
        const result = authorization ? { data: await authorization.forward("/api/ouvro/snags", payload) } : await effectiveForward(
          archidocApiUrl,
          payload,
          clientVersion
        );
        if ("error" in result) {
          return res.status(result.status).json({
            success: false,
            error: result.error,
            code: result.code,
            localId
          });
        }
        const archidocSnagId = result.data?.id || result.data?.snagId || result.data?.snag_id || `snag_archidoc_${Date.now()}`;
        const deepLink = result.data?.deepLink || result.data?.deep_link || void 0;
        const duplicate = result.data?.duplicate === true;
        return res.status(200).json({
          success: true,
          localId,
          archidocSnagId,
          deepLink,
          duplicate
        });
      } catch (error) {
        if (error instanceof OAuthError)
          return res.status(error.status).json({
            success: false,
            error: error.code,
            code: error.code,
            localId
          });
        const { status: status2, message } = formatServerError(error, "Snag Submit");
        const responseStatus = status2 === 503 || status2 === 504 ? status2 : 502;
        return res.status(responseStatus).json({ success: false, error: message, localId });
      }
    }
  );
  return router;
}
var snagsRouter = createSnagsRouter();

// server/routes/site-reminders.ts
import {
  Router as Router8
} from "express";
var SITE_REMINDERS_TIMEOUT_MS = 15e3;
function getMode() {
  return process.env.SITE_REMINDERS_MODE === "live" ? "live" : "mock";
}
var MOCK_NOW = "2026-06-15T08:00:00.000Z";
var mockStore = /* @__PURE__ */ new Map();
function seedMockStore() {
  if (mockStore.size > 0) return;
  mockStore.set("mock-project-1", [
    {
      id: "rem-1",
      project_id: "mock-project-1",
      body_html: "<p><strong>V\xE9rifier l'\xE9tanch\xE9it\xE9</strong> de la toiture terrasse, notamment aux relev\xE9s et naissances d'eau pluviale.</p>",
      body_text: "V\xE9rifier l'\xE9tanch\xE9it\xE9 de la toiture terrasse, notamment aux relev\xE9s et naissances d'eau pluviale.",
      is_done: false,
      sort_order: 1,
      attachments: [
        {
          object_path: "ouvro/site-reminders/toiture-detail.jpg",
          file_name: "toiture-detail.jpg",
          content_type: "image/jpeg"
        }
      ],
      created_at: MOCK_NOW,
      updated_at: MOCK_NOW
    },
    {
      id: "rem-2",
      project_id: "mock-project-1",
      body_html: "<p>Contr\xF4ler l'aplomb des <em>cloisons</em> du niveau R+2 et la plan\xE9it\xE9 des supports avant pose du carrelage.</p>",
      body_text: "Contr\xF4ler l'aplomb des cloisons du niveau R+2 et la plan\xE9it\xE9 des supports avant pose du carrelage.",
      is_done: false,
      sort_order: 2,
      attachments: [],
      created_at: MOCK_NOW,
      updated_at: MOCK_NOW
    },
    {
      id: "rem-3",
      project_id: "mock-project-1",
      body_html: "<p>R\xE9ception des menuiseries ext\xE9rieures : v\xE9rifier les calfeutrements et le bon fonctionnement des ouvrants.</p>",
      body_text: "R\xE9ception des menuiseries ext\xE9rieures : v\xE9rifier les calfeutrements et le bon fonctionnement des ouvrants.",
      is_done: true,
      sort_order: 3,
      attachments: [
        {
          object_path: "ouvro/site-reminders/menuiserie-1.jpg",
          file_name: "menuiserie-1.jpg",
          content_type: "image/jpeg"
        },
        {
          object_path: "ouvro/site-reminders/menuiserie-2.jpg",
          file_name: "menuiserie-2.jpg",
          content_type: "image/jpeg"
        }
      ],
      created_at: MOCK_NOW,
      updated_at: "2026-06-16T14:30:00.000Z"
    }
  ]);
}
function withFreshMockUrls(reminder) {
  const stamp = Date.now();
  return {
    ...reminder,
    attachments: reminder.attachments.map((a) => ({
      ...a,
      url: `https://picsum.photos/seed/${encodeURIComponent(
        a.object_path
      )}/640/480?sig=${stamp}`
    }))
  };
}
function mockList(projectId) {
  seedMockStore();
  const list = mockStore.get(projectId) ?? mockStore.get("mock-project-1") ?? [];
  return [...list].sort((a, b) => a.sort_order - b.sort_order).map(withFreshMockUrls);
}
function mockToggle(projectId, reminderId, isDone) {
  seedMockStore();
  const list = mockStore.get(projectId) ?? mockStore.get("mock-project-1");
  if (!list) return null;
  const found = list.find((r) => r.id === reminderId);
  if (!found) return null;
  found.is_done = isDone;
  found.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  return withFreshMockUrls(found);
}
function buildAuthHeaders(clientVersion) {
  const headers = {
    "Content-Type": "application/json",
    "X-OUVRO-Client-Version": clientVersion
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    return null;
  }
  return headers;
}
async function defaultListLive(archidocApiUrl, projectId, clientVersion) {
  const headers = buildAuthHeaders(clientVersion);
  if (!headers) {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC",
      status: 500
    };
  }
  const response = await archidocFetch(
    `${archidocApiUrl}/api/ouvro/projects/${encodeURIComponent(
      projectId
    )}/site-reminders`,
    { method: "GET", headers, timeout: SITE_REMINDERS_TIMEOUT_MS }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(
      `[SiteReminders] ARCHIDOC list error (${response.status}):`,
      text
    );
    return { error: "Failed to load site reminders", status: response.status };
  }
  const data = await response.json();
  return { data: { site_reminders: data.site_reminders ?? [] } };
}
async function defaultToggleLive(archidocApiUrl, projectId, reminderId, isDone, clientVersion) {
  const headers = buildAuthHeaders(clientVersion);
  if (!headers) {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC",
      status: 500
    };
  }
  const response = await archidocFetch(
    `${archidocApiUrl}/api/ouvro/projects/${encodeURIComponent(
      projectId
    )}/site-reminders/${encodeURIComponent(reminderId)}`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify({ is_done: isDone }),
      timeout: SITE_REMINDERS_TIMEOUT_MS
    }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(
      `[SiteReminders] ARCHIDOC toggle error (${response.status}):`,
      text
    );
    return { error: "Failed to update site reminder", status: response.status };
  }
  const data = await response.json();
  return { data };
}
function createSiteRemindersRouter(deps = {}) {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveList = deps.listLive ?? defaultListLive;
  const effectiveToggle = deps.toggleLive ?? defaultToggleLive;
  const router = Router8();
  const liveGuards = getMode() === "live" ? [effectiveValidate] : [];
  router.get(
    "/site-reminders/:projectId",
    ...liveGuards,
    async (req, res) => {
      const { projectId } = req.params;
      if (!projectId) {
        return res.status(400).json({ error: "Missing required parameter: projectId" });
      }
      try {
        if (getMode() === "mock") {
          return res.status(200).json({ site_reminders: mockList(projectId) });
        }
        const archidocApiUrl = res.locals.archidocApiUrl;
        const clientVersion = req.header("x-ouvro-client-version") || "unknown";
        const result = await effectiveList(
          archidocApiUrl,
          projectId,
          clientVersion
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status: status2, message } = formatServerError(
          error,
          "Site Reminders List"
        );
        return res.status(status2).json({ error: message });
      }
    }
  );
  router.patch(
    "/site-reminders/:projectId/:reminderId",
    ...liveGuards,
    async (req, res) => {
      const { projectId, reminderId } = req.params;
      const body = req.body || {};
      if (!projectId || !reminderId) {
        return res.status(400).json({
          error: "Missing required parameter: projectId or reminderId"
        });
      }
      if (typeof body.is_done !== "boolean") {
        return res.status(400).json({ error: "Field is_done (boolean) is required" });
      }
      const isDone = body.is_done;
      try {
        if (getMode() === "mock") {
          const updated = mockToggle(projectId, reminderId, isDone);
          if (!updated) {
            return res.status(404).json({ error: "Site reminder not found" });
          }
          return res.status(200).json(updated);
        }
        const archidocApiUrl = res.locals.archidocApiUrl;
        const clientVersion = req.header("x-ouvro-client-version") || "unknown";
        const result = await effectiveToggle(
          archidocApiUrl,
          projectId,
          reminderId,
          isDone,
          clientVersion
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status: status2, message } = formatServerError(
          error,
          "Site Reminders Toggle"
        );
        return res.status(status2).json({ error: message });
      }
    }
  );
  return router;
}
var siteRemindersRouter = createSiteRemindersRouter();

// server/routes/contractors.ts
import {
  Router as Router9
} from "express";
var CONTRACTORS_TIMEOUT_MS = 15e3;
function getMode2() {
  const mode = process.env.CONTRACTORS_MODE;
  if (mode === "live" || mode === "mock") return mode;
  return "auto";
}
var MOCK_CONTRACTORS = [
  {
    id: "ent-1",
    name: "Batim Gros \u0152uvre",
    town: "N\xEEmes",
    postcode: "30000",
    contact_name: "Karim Bela\xEFd"
  },
  {
    id: "ent-2",
    name: "\xC9lectricit\xE9 C\xE9venole",
    town: "Al\xE8s",
    postcode: "30100",
    contact_name: "Sophie Durand"
  },
  {
    id: "ent-3",
    name: "Plomberie Gardoise",
    town: "Uz\xE8s",
    postcode: "30700",
    contact_name: "Marc Reynaud"
  },
  {
    id: "ent-4",
    name: "Menuiseries du Sud",
    town: "Montpellier",
    postcode: "34000",
    contact_name: "Claire Fabre"
  },
  {
    id: "ent-5",
    name: "Ateliers Peinture Provence",
    town: "Avignon",
    postcode: "84000",
    contact_name: "Julien Roux"
  }
];
function mockList2() {
  return [...MOCK_CONTRACTORS];
}
function buildAuthHeaders2() {
  const headers = {
    "Content-Type": "application/json"
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (!apiKey) {
    return null;
  }
  headers["Authorization"] = `Bearer ${apiKey}`;
  return headers;
}
async function defaultListLive2(archidocApiUrl) {
  const headers = buildAuthHeaders2();
  if (!headers) {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC",
      status: 500
    };
  }
  const response = await archidocFetch(
    `${archidocApiUrl}/api/ouvro/contractors`,
    { method: "GET", headers, timeout: CONTRACTORS_TIMEOUT_MS }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(
      `[Contractors] ARCHIDOC list error (${response.status}):`,
      text
    );
    return { error: "Failed to load contractors", status: response.status };
  }
  const data = await response.json();
  const contractors = Array.isArray(data) ? data : data.contractors ?? [];
  return { data: { contractors } };
}
function createContractorsRouter(deps = {}) {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveList = deps.listLive ?? defaultListLive2;
  const router = Router9();
  const guardUnlessMock = (req, res, next) => {
    if (getMode2() === "mock") return next();
    return effectiveValidate(req, res, next);
  };
  router.get(
    "/contractors",
    guardUnlessMock,
    async (_req, res) => {
      try {
        const mode = getMode2();
        if (mode === "mock") {
          return res.status(200).json({ contractors: mockList2() });
        }
        const archidocApiUrl = res.locals.archidocApiUrl;
        const result = await effectiveList(archidocApiUrl);
        if ("error" in result) {
          if (mode === "auto" && result.status === 404) {
            console.warn(
              "[Contractors] ARCHIDOC route missing (404) \u2014 serving seeded fallback list (mode=auto)"
            );
            return res.status(200).json({ contractors: mockList2() });
          }
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status: status2, message } = formatServerError(
          error,
          "Contractors List"
        );
        return res.status(status2).json({ error: message });
      }
    }
  );
  return router;
}
var contractorsRouter = createContractorsRouter();

// server/routes/uploads.ts
import {
  Router as Router10
} from "express";
if (!process.env.OUVRO_API_KEY) {
  if (process.env.NODE_ENV === "production") {
    console.error(
      "[Uploads] FATAL CONFIG: OUVRO_API_KEY is not set in production \u2014 /api/uploads/request-url will refuse all requests with 500 MISSING_API_KEY until the secret is provisioned"
    );
  } else {
    console.warn(
      "[Uploads] WARNING: OUVRO_API_KEY is not set \u2014 requests to Archidoc upload-url will be unauthenticated (development mode)"
    );
  }
}
var UPLOAD_URL_TIMEOUT_MS = 15e3;
var CLIENT_VERSION_HEADER2 = "x-ouvro-client-version";
async function defaultForwardUploadUrl(archidocApiUrl, payload, clientVersion) {
  const headers = {
    "Content-Type": "application/json",
    "X-OUVRO-Client-Version": clientVersion
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated upload-url request to Archidoc",
      status: 500,
      code: "MISSING_API_KEY"
    };
  }
  const response = await archidocFetch(
    `${archidocApiUrl}/api/uploads/request-url`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      timeout: UPLOAD_URL_TIMEOUT_MS
    }
  );
  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    console.error(
      `[Uploads RequestUrl] ARCHIDOC error (${response.status}):`,
      errorText
    );
    let parsedCode;
    let parsedMessage;
    if (errorText) {
      try {
        const parsed2 = JSON.parse(errorText);
        if (parsed2 && typeof parsed2 === "object") {
          if (typeof parsed2.error === "string") parsedCode = parsed2.error;
          if (typeof parsed2.message === "string")
            parsedMessage = parsed2.message;
        }
      } catch {
      }
    }
    return {
      error: parsedMessage || parsedCode || "Failed to obtain upload URL from ArchiDoc",
      status: response.status,
      code: parsedCode
    };
  }
  const data = await response.json();
  return { data };
}
function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}
function createUploadsRouter(deps = {}) {
  const router = Router10();
  const effectiveForward = deps.forwardUploadUrl ?? defaultForwardUploadUrl;
  const validate2 = deps.validateArchidocUrl ?? requireArchidocUrl;
  router.post(
    "/uploads/request-url",
    validate2,
    async (req, res) => {
      try {
        const body = req.body ?? {};
        if (!isNonEmptyString(body.name)) {
          return res.status(400).json({
            error: "Missing required field: name",
            code: "VALIDATION_FAILED"
          });
        }
        if (!isNonEmptyString(body.contentType)) {
          return res.status(400).json({
            error: "Missing required field: contentType",
            code: "VALIDATION_FAILED"
          });
        }
        if (typeof body.size !== "number" || !Number.isFinite(body.size) || body.size < 0) {
          return res.status(400).json({
            error: "size must be a non-negative number",
            code: "VALIDATION_FAILED"
          });
        }
        const archidocApiUrl = res.locals.archidocApiUrl;
        const clientVersion = req.header(CLIENT_VERSION_HEADER2) || "unknown";
        const authorization = deps.authorizeWrite ? await deps.authorizeWrite(req) : void 0;
        const result = authorization ? { data: await authorization.forward("/api/uploads/request-url", {
          name: body.name,
          contentType: body.contentType,
          size: body.size,
          projectId: authorization.projectId
        }) } : await effectiveForward(
          archidocApiUrl,
          {
            name: body.name,
            contentType: body.contentType,
            size: body.size
          },
          clientVersion
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error, code: result.code });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        if (error instanceof OAuthError)
          return res.status(error.status).json({ error: error.code, code: error.code });
        const { status: status2, message } = formatServerError(
          error,
          "Upload URL request"
        );
        const responseStatus = status2 === 503 || status2 === 504 ? status2 : 502;
        return res.status(responseStatus).json({ error: message });
      }
    }
  );
  return router;
}
var uploadsRouter = createUploadsRouter();

// server/routes/voice.ts
import { Router as Router11 } from "express";

// shared/voice-intent-types.ts
var VOICE_ACTIONS = ["task", "fault", "reserve", "note"];
var VOICE_SEVERITIES = ["minor", "major", "critical"];
var VOICE_PRIORITIES = ["low", "normal", "high", "urgent"];
function parseVoiceIntent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  const action = obj.action;
  if (typeof action !== "string" || !VOICE_ACTIONS.includes(action)) {
    return null;
  }
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title) return null;
  const intent = {
    action,
    title: title.slice(0, 200)
  };
  if (typeof obj.description === "string" && obj.description.trim()) {
    intent.description = obj.description.trim().slice(0, 2e3);
  }
  if (typeof obj.severity === "string" && VOICE_SEVERITIES.includes(obj.severity) && (action === "fault" || action === "reserve")) {
    intent.severity = obj.severity;
  }
  if (typeof obj.contractorName === "string" && obj.contractorName.trim()) {
    intent.contractorName = obj.contractorName.trim().slice(0, 200);
  }
  if (typeof obj.location === "string" && obj.location.trim()) {
    intent.location = obj.location.trim().slice(0, 200);
  }
  if (typeof obj.priority === "string" && VOICE_PRIORITIES.includes(obj.priority) && action === "task") {
    intent.priority = obj.priority;
  }
  return intent;
}

// server/routes/voice.ts
var voiceRouter = Router11();
var MAX_TRANSCRIPT_LENGTH = 4e3;
var INTENT_PROMPT = `You are the voice-command interpreter for OUVRO, a construction-site field app used by a French ma\xEEtre d'\u0153uvre. The user spoke a command (French or English, possibly mixed). Map it to EXACTLY ONE structured action.

Supported actions:
- "task": a to-do / action item ("cr\xE9er une t\xE2che", "il faut faire...", "rappelle-moi de...")
- "fault": a d\xE9faut \u2014 a defect in executed work ("d\xE9faut", "malfa\xE7on")
- "reserve": a r\xE9serve \u2014 a reservation raised at handover/inspection ("r\xE9serve")
- "note": a general project note ("note", "noter que", "ajouter une note")

Output STRICT JSON only (no markdown, no commentary) with this shape:
{"action":"task"|"fault"|"reserve"|"note","title":"short title (max ~80 chars, same language as the speaker)","description":"optional details","severity":"minor"|"major"|"critical" (only for fault/reserve, only if clearly stated),"contractorName":"company/lot name if mentioned","location":"place in the building if mentioned","priority":"low"|"normal"|"high"|"urgent" (only for task, only if clearly stated)}

If the command does not map to any supported action, output exactly: {"action":"none"}
Do not invent details that were not spoken.`;
voiceRouter.post("/voice/interpret", async (req, res) => {
  try {
    const { transcript, projectName: projectName2 } = req.body;
    if (typeof transcript !== "string" || !transcript.trim()) {
      return res.status(400).json({
        error: "transcript is required"
      });
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      return res.status(400).json({
        error: `transcript exceeds maximum length of ${MAX_TRANSCRIPT_LENGTH} characters`
      });
    }
    const contextLine = typeof projectName2 === "string" && projectName2.trim() ? `
Current project: ${projectName2.trim().slice(0, 200)}` : "";
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `${INTENT_PROMPT}${contextLine}

Spoken command:
"""${transcript.trim()}"""`
            }
          ]
        }
      ],
      config: {
        responseMimeType: "application/json"
      }
    });
    const rawText = response.text || "";
    let parsedJson;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      console.error(
        "[Voice Interpret] Model returned non-JSON output:",
        rawText.slice(0, 300)
      );
      return res.status(502).json({
        error: "Could not interpret the command (invalid AI output). Please retry."
      });
    }
    const intent = parseVoiceIntent(parsedJson);
    if (!intent) {
      return res.status(422).json({
        error: "Command not understood. Try rephrasing, e.g. \xAB Cr\xE9er une r\xE9serve : prise \xE0 d\xE9placer au RDC \xBB.",
        code: "COMMAND_NOT_UNDERSTOOD"
      });
    }
    return res.json({ intent });
  } catch (error) {
    const { status: status2, message } = formatServerError(error, "Voice Interpret");
    return res.status(status2).json({ error: message });
  }
});

// server/routes/notes.ts
import { Router as Router12 } from "express";
var notesRouter = Router12();
var MAX_CONTENT_LENGTH = 1e4;
function looksLikeRouteNotDeployed(status2, bodyText) {
  if (status2 !== 404) return false;
  return /cannot\s+(get|post)/i.test(bodyText) || /<\s*(?:!doctype|html)/i.test(bodyText);
}
notesRouter.post(
  "/notes/sync",
  requireArchidocUrl,
  async (req, res) => {
    const localId = typeof req.body?.localId === "string" ? req.body.localId : "unknown";
    try {
      const { projectId, projectName: projectName2, content, createdAt, createdBy } = req.body;
      if (!localId || localId === "unknown") {
        return res.status(400).json({
          success: false,
          error: "Missing required field: localId",
          localId
        });
      }
      if (!projectId) {
        return res.status(400).json({
          success: false,
          error: "Missing required field: projectId",
          localId
        });
      }
      if (typeof content !== "string" || !content.trim()) {
        return res.status(400).json({
          success: false,
          error: "Missing required field: content",
          localId
        });
      }
      if (content.length > MAX_CONTENT_LENGTH) {
        return res.status(400).json({
          success: false,
          error: `content exceeds maximum length of ${MAX_CONTENT_LENGTH} characters`,
          localId
        });
      }
      const headers = archidocAuthHeaders("Note Sync");
      if (!headers) {
        return res.status(500).json({
          success: false,
          error: "Server misconfigured: missing ARCHIDOC credentials",
          localId
        });
      }
      const archidocApiUrl = res.locals.archidocApiUrl;
      const response = await archidocFetch(
        `${archidocApiUrl}/api/ouvro/project-notes`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            localId,
            projectId,
            projectName: projectName2 || void 0,
            content: content.trim(),
            createdAt: createdAt || (/* @__PURE__ */ new Date()).toISOString(),
            createdBy: createdBy || "OUVRO Field User"
          })
        }
      );
      if (!response.ok) {
        const bodyText = await response.text();
        if (looksLikeRouteNotDeployed(response.status, bodyText)) {
          console.warn(
            `[Note Sync] localId=${localId} \u2014 ARCHIDOC project-notes route not deployed yet (HTML 404)`
          );
          return res.status(503).json({
            success: false,
            error: "ARCHIDOC n'a pas encore activ\xE9 les Notes du projet. La note reste en attente et sera envoy\xE9e automatiquement.",
            code: "ENDPOINT_NOT_LIVE",
            localId
          });
        }
        console.error(
          `[Note Sync] localId=${localId} \u2014 ARCHIDOC error (${response.status}):`,
          bodyText.slice(0, 300)
        );
        return res.status(502).json({
          success: false,
          error: `Failed to sync note (ARCHIDOC ${response.status})`,
          localId
        });
      }
      const data = await response.json();
      const archidocNoteId = String(
        data.id || data.noteId || data.note_id || `archidoc_${Date.now()}`
      );
      console.log(
        `[Note Sync] localId=${localId} \u2014 synced, archidocNoteId=${archidocNoteId}`
      );
      return res.status(200).json({
        success: true,
        localId,
        archidocNoteId
      });
    } catch (error) {
      const { status: status2, message } = formatServerError(error, "Note Sync");
      const responseStatus = status2 === 503 || status2 === 504 ? status2 : 502;
      return res.status(responseStatus).json({
        success: false,
        error: message,
        localId
      });
    }
  }
);

// server/routes/project-files.ts
import {
  Router as Router13
} from "express";
var PROJECT_FILES_TIMEOUT_MS = 15e3;
function buildAuthHeaders3() {
  const apiKey = process.env.OUVRO_API_KEY;
  if (!apiKey) return null;
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`
  };
}
async function archidocGet(url, context) {
  const headers = buildAuthHeaders3();
  if (!headers) {
    return {
      error: "Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC",
      status: 500
    };
  }
  const response = await archidocFetch(url, {
    method: "GET",
    headers,
    timeout: PROJECT_FILES_TIMEOUT_MS
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(
      `[${context}] ARCHIDOC error (${response.status}):`,
      text.slice(0, 500)
    );
    if (response.status === 404) {
      return { error: "Fichier introuvable", status: 404 };
    }
    return {
      error: "Impossible de charger les fichiers du projet",
      status: response.status
    };
  }
  const data = await response.json();
  return { data };
}
async function defaultListLive3(archidocApiUrl, projectId, category) {
  let url = `${archidocApiUrl}/api/archive/files?projectId=${encodeURIComponent(projectId)}`;
  if (category) url += `&category=${encodeURIComponent(category)}`;
  return archidocGet(url, "ProjectFiles List");
}
async function defaultDownloadUrlLive(archidocApiUrl, objectId) {
  return archidocGet(
    `${archidocApiUrl}/api/archive/files/${encodeURIComponent(objectId)}`,
    "ProjectFiles DownloadUrl"
  );
}
function createProjectFilesRouter(deps = {}) {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveList = deps.listLive ?? defaultListLive3;
  const effectiveDownloadUrl = deps.downloadUrlLive ?? defaultDownloadUrlLive;
  const router = Router13();
  router.get(
    "/project-files",
    effectiveValidate,
    async (req, res) => {
      const projectId = typeof req.query.projectId === "string" ? req.query.projectId : "";
      const category = typeof req.query.category === "string" ? req.query.category : void 0;
      if (!projectId) {
        return res.status(400).json({ error: "Missing required parameter: projectId" });
      }
      try {
        const result = await effectiveList(
          res.locals.archidocApiUrl,
          projectId,
          category
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status: status2, message } = formatServerError(
          error,
          "Project Files List"
        );
        return res.status(status2).json({ error: message });
      }
    }
  );
  router.get(
    "/project-files/:objectId/download-url",
    effectiveValidate,
    async (req, res) => {
      const { objectId } = req.params;
      if (!objectId) {
        return res.status(400).json({ error: "Missing required parameter: objectId" });
      }
      try {
        const result = await effectiveDownloadUrl(
          res.locals.archidocApiUrl,
          objectId
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status: status2, message } = formatServerError(
          error,
          "Project Files DownloadUrl"
        );
        return res.status(status2).json({ error: message });
      }
    }
  );
  return router;
}
var projectFilesRouter = createProjectFilesRouter();

// server/oauth/pilot-boundary.ts
function pilotBoundaryEnabled(env = process.env) {
  return env.NODE_ENV === "production" && (env.ARCHIDOC_OAUTH_PILOT_ENABLED === "true" || env.ARCHIDOC_CAPTURE_PILOT_ENABLED === "true" || env.ARCHIDOC_CAPTURE_DISPATCH_ENABLED === "true");
}
var pilotLegacyBoundary = (_req, res, next) => {
  if (!pilotBoundaryEnabled()) return next();
  res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
  return res.status(403).json({ error: "ACCESS_DENIED" });
};

// server/oauth/dev-capture.ts
import { Router as Router14 } from "express";
import { randomUUID as randomUUID3 } from "node:crypto";
import { mkdir, open, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { z as z4 } from "zod";
var subject = "ouvro-dev-integration-user";
var projectName = "[TEST DEVELOPMENT ONLY] OUVRO OAuth integration";
var directory = join(process.cwd(), ".local", "dev-capture-harness");
var destination = `${ARCHIDOC_DEV_ORIGIN}/api/ouvro/snags`;
var types = ["reserve", "defaut"];
var references = {
  reserve: "RDC.01.Test room",
  defaut: "ETG.02.Test office"
};
var titles = {
  reserve: "[TEST DEVELOPMENT ONLY] R\xE9serve \u2014 room localisation",
  defaut: "[TEST DEVELOPMENT ONLY] D\xE9faut \u2014 room localisation"
};
var payloadSchema = z4.object({
  localId: z4.string().uuid(),
  projectId: z4.literal(OUVRO_DEV_INTEGRATION_PROJECT),
  projectName: z4.literal(projectName),
  type: z4.enum(types),
  title: z4.string(),
  description: z4.literal(
    "Synthetic OUVRO development test. Verify exact room-reference persistence."
  ),
  severity: z4.literal("minor"),
  location: z4.string(),
  media: z4.tuple([]),
  capturedAt: z4.string().datetime({ offset: false }),
  capturedBy: z4.literal(subject)
}).strict();
var entrySchema = z4.object({
  payload: payloadSchema,
  destination: z4.literal(destination),
  phase: z4.enum(["pending", "uncertain", "failed", "success"]),
  httpStatus: z4.number().int().nullable(),
  archidocSnagId: z4.string().nullable(),
  error: z4.string().nullable(),
  replay: z4.enum(["not_requested", "uncertain", "failed", "verified"]).default("not_requested"),
  replayHttpStatus: z4.number().int().nullable().default(null)
}).strict();
var stateSchema = z4.object({ version: z4.literal(1), reserve: entrySchema, defaut: entrySchema }).strict();
function validate(value) {
  const result = stateSchema.parse(value);
  if (result.reserve.payload.localId === result.defaut.payload.localId)
    throw Error("DUPLICATE_IDS");
  for (const kind of types) {
    const entry = result[kind], payload = entry.payload;
    if (payload.type !== kind || payload.title !== titles[kind] || payload.location !== references[kind] || entry.phase === "success" !== (entry.archidocSnagId !== null) || entry.replay !== "not_requested" && entry.phase !== "success")
      throw Error("CORRUPT_FIXTURE");
  }
  return result;
}
function createState() {
  const create = (type) => ({
    payload: {
      localId: randomUUID3(),
      projectId: OUVRO_DEV_INTEGRATION_PROJECT,
      projectName,
      type,
      title: titles[type],
      description: "Synthetic OUVRO development test. Verify exact room-reference persistence.",
      severity: "minor",
      location: composeSnagLocation(
        void 0,
        {
          projectId: OUVRO_DEV_INTEGRATION_PROJECT,
          reference: references[type]
        },
        OUVRO_DEV_INTEGRATION_PROJECT
      ),
      media: [],
      capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
      capturedBy: subject
    },
    destination,
    phase: "pending",
    httpStatus: null,
    archidocSnagId: null,
    error: null,
    replay: "not_requested",
    replayHttpStatus: null
  });
  return validate({
    version: 1,
    reserve: create("reserve"),
    defaut: create("defaut")
  });
}
var DevCaptureStore = class {
  constructor(path2 = directory) {
    this.path = path2;
  }
  queue = Promise.resolve();
  initialized = false;
  serial(fn) {
    const result = this.queue.then(fn, fn);
    this.queue = result.catch(() => {
    });
    return result;
  }
  async load() {
    const file = join(this.path, "state.json");
    let raw;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      try {
        await stat(this.path);
        throw Error("INCOMPLETE_FIXTURE");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (this.initialized) throw Error("MISSING_FIXTURE");
      return void 0;
    }
    this.initialized = true;
    return validate(JSON.parse(raw));
  }
  async save(state) {
    validate(state);
    try {
      await mkdir(this.path);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const tmp = join(this.path, `.${randomUUID3()}.tmp`);
    const handle = await open(tmp, "wx", 384);
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, join(this.path, "state.json"));
    const dir = await open(this.path, "r");
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
    this.initialized = true;
  }
};
var store = new DevCaptureStore();
var safeError = (error) => error instanceof OAuthError ? error : new OAuthError(503, "DEV_CAPTURE_UNAVAILABLE");
function publicState(state) {
  return {
    destination,
    readback: "pending",
    captures: state ? types.map((kind) => {
      const e = state[kind];
      return {
        localId: e.payload.localId,
        type: kind,
        location: e.payload.location,
        capturedAt: e.payload.capturedAt,
        httpStatus: e.httpStatus,
        archidocSnagId: e.archidocSnagId,
        phase: e.phase,
        error: e.error,
        replay: e.replay,
        replayHttpStatus: e.replayHttpStatus
      };
    }) : []
  };
}
function createDevCaptureRouter(options = {}) {
  const router = Router14(), persistence = options.store || store;
  const transport = options.transport || fetch;
  const handler = (action) => async (req, res) => {
    res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
    try {
      const env = (options.environment || (() => process.env))();
      const config = (options.config || configuration)();
      if (env.NODE_ENV !== "development" || env.ARCHIDOC_OAUTH_DEV_ENABLED !== "true" || config?.profile !== "development" || !config.integrationKey || config.secret === config.integrationKey)
        throw new OAuthError(503, "DEV_CAPTURE_DISABLED");
      if (req.query && Object.keys(req.query).length)
        throw new OAuthError(400, "INVALID_REQUEST");
      if (req.headers.cookie || !req.headers.authorization || req.rawHeaders.filter(
        (v, i) => i % 2 === 0 && v.toLowerCase() === "authorization"
      ).length !== 1 || !/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(req.headers.authorization) || req.headers.authorization.length > 8200)
        throw new OAuthError(401, "NATIVE_AUTH_REQUIRED");
      const protocol = new Protocol(config, options.transport);
      const identity = await protocol.identity(
        req.headers.authorization.slice(7),
        OUVRO_DEV_INTEGRATION_PROJECT,
        "ouvro-expo-go"
      );
      if (identity.subject !== subject)
        throw new OAuthError(403, "FIXTURE_SUBJECT_REQUIRED");
      if (action !== "status") {
        let rooms;
        try {
          rooms = parseProjectRooms(
            await protocol.request(
              `/api/ouvro/projects/${encodeURIComponent(OUVRO_DEV_INTEGRATION_PROJECT)}/rooms`,
              void 0,
              req.headers.authorization.slice(7)
            ),
            OUVRO_DEV_INTEGRATION_PROJECT
          );
        } catch {
          throw new OAuthError(503, "FIXTURE_ROOMS_UNAVAILABLE");
        }
        if (types.some(
          (type) => !rooms.some((room) => room.reference === references[type])
        ))
          throw new OAuthError(409, "FIXTURE_ROOMS_MISMATCH");
      }
      if (action !== "status" && (!req.is("application/json") || JSON.stringify(req.body) !== "{}"))
        throw new OAuthError(400, "INVALID_REQUEST");
      const kind = req.params.kind;
      if (action !== "status" && !types.includes(kind))
        throw new OAuthError(400, "INVALID_FIXTURE_TYPE");
      return await persistence.serial(async () => {
        let state = await persistence.load();
        if (action === "status") return res.json(publicState(state));
        if (!state) {
          if (action !== "submit")
            throw new OAuthError(409, "FIXTURE_NOT_INITIALIZED");
          state = createState();
          await persistence.save(state);
        }
        const entry = state[kind];
        if (action === "submit" && entry.phase !== "pending" || action === "retry" && entry.phase !== "uncertain" || action === "replay" && (entry.phase !== "success" || entry.replay !== "not_requested"))
          throw new OAuthError(409, "ACTION_NOT_ALLOWED");
        const replay = action === "replay";
        if (replay) entry.replay = "uncertain";
        else entry.phase = "uncertain";
        entry.error = null;
        await persistence.save(state);
        let response;
        try {
          response = await transport(entry.destination, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(12e3),
            headers: {
              Authorization: `Bearer ${config.integrationKey}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify(entry.payload)
          });
        } catch {
          entry.error = "NETWORK_UNCERTAIN";
          await persistence.save(state);
          return res.json(publicState(state));
        }
        if (replay) entry.replayHttpStatus = response.status;
        else entry.httpStatus = response.status;
        let data;
        try {
          if (!response.headers.get("content-type")?.toLowerCase().includes("application/json"))
            throw Error();
          const text = await response.text();
          if (text.length > 65536) throw Error();
          data = JSON.parse(text);
        } catch {
          entry.error = "INVALID_UPSTREAM_JSON";
          if (replay) entry.replay = "uncertain";
          else entry.phase = "uncertain";
          await persistence.save(state);
          return res.json(publicState(state));
        }
        const body = data;
        if ((replay ? response.status === 200 : response.status === 201 || action === "retry" && response.status === 200) && body && typeof body === "object" && !Array.isArray(body) && (typeof body.archidocSnagId === "string" || typeof body.archidocSnagId === "number" && Number.isSafeInteger(body.archidocSnagId) && body.archidocSnagId > 0) && /^[A-Za-z0-9_-]{1,120}$/.test(String(body.archidocSnagId)) && (!replay || body.duplicate === true && String(body.archidocSnagId) === entry.archidocSnagId) && (response.status !== 200 || body.duplicate === true)) {
          if (replay) entry.replay = "verified";
          else {
            entry.phase = "success";
            entry.archidocSnagId = String(body.archidocSnagId);
          }
        } else {
          entry.error = !response.ok && typeof body?.error === "string" && /^[A-Z_]{1,60}$/.test(body.error) ? body.error : "UPSTREAM_RESPONSE_UNEXPECTED";
          const uncertain = (response.ok || response.status >= 500) && entry.error !== "FEATURE_DISABLED";
          if (replay) entry.replay = uncertain ? "uncertain" : "failed";
          else entry.phase = uncertain ? "uncertain" : "failed";
        }
        await persistence.save(state);
        return res.json(publicState(state));
      });
    } catch (error) {
      const safe = safeError(error);
      return res.status(safe.status).json({ error: safe.code });
    }
  };
  router.get("/dev-captures", handler("status"));
  router.post("/dev-captures/:kind/submit", handler("submit"));
  router.post("/dev-captures/:kind/retry", handler("retry"));
  router.post("/dev-captures/:kind/replay", handler("replay"));
  return router;
}
var devCaptureRouter = createDevCaptureRouter();

// server/oauth/pilot-page.ts
import { Router as Router15 } from "express";
import { readFileSync as readFileSync2 } from "node:fs";
import { resolve as resolve2 } from "node:path";
function createPilotPageRouter() {
  const router = Router15();
  router.get("/archidoc-pilot", (_req, res) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    });
    res.type("html").send(
      readFileSync2(
        resolve2(process.cwd(), "server/templates/archidoc-pilot.html"),
        "utf8"
      )
    );
  });
  return router;
}

// server/oauth/capture-router.ts
import { Router as Router16 } from "express";
import { z as z5 } from "zod";
var projectResponse = z5.object({
  project: z5.object({
    id: z5.string().min(1),
    name: z5.string().min(1),
    location: z5.string(),
    status: z5.string(),
    clientName: z5.string()
  })
});
var uploadResponse = z5.object({
  uploadURL: z5.string().url(),
  uploadTicket: z5.string().min(1).max(16384),
  expiresAt: z5.string().datetime({ offset: true }),
  method: z5.literal("PUT"),
  headers: z5.record(z5.string(), z5.string())
});
var submitResponse = z5.object({
  archidocSnagId: z5.string().min(1).max(200),
  duplicate: z5.boolean()
});
function parsed(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new OAuthError(400, "INVALID_REQUEST");
  return result.data;
}
function validateUpload(value, contentType) {
  const result = uploadResponse.safeParse(value);
  if (!result.success) throw new OAuthError(502, "INVALID_UPLOAD_RESPONSE");
  const upload = result.data;
  const url = new URL(upload.uploadURL);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || Date.parse(upload.expiresAt) <= Date.now() || Date.parse(upload.expiresAt) > Date.now() + 16 * 6e4 || Object.entries(upload.headers).some(
    ([key, value2]) => !/^(content-type|content-md5|x-goog-[a-z0-9-]+)$/i.test(key) || /[\r\n]/.test(value2) || /^content-type$/i.test(key) && value2 !== contentType
  ))
    throw new OAuthError(502, "INVALID_UPLOAD_RESPONSE");
  return upload;
}
function createCaptureRouter(options = {}) {
  const router = Router16();
  let persistent;
  const run = (action) => async (req, res) => {
    res.set({
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer"
    });
    try {
      const config = (options.config || configuration)();
      if (!config?.captureEnabled || config.profile !== "production" || !config.pilot?.enabled) {
        if (action === "status")
          return res.json({ enabled: false, connected: false });
        throw new OAuthError(503, "CAPTURE_NOT_AVAILABLE");
      }
      const policy = config.pilot;
      const normal = req.path.startsWith("/photo-captures/");
      const testLocalId = captureTestId(config.captureTestLocalId);
      const singleCaptureLocalId = captureTestId(config.singleCaptureLocalId);
      const single = normal && !!singleCaptureLocalId && req.body?.localId === singleCaptureLocalId;
      if (action === "uploads" || action === "snags") {
        if (singleCaptureLocalId && !normal)
          throw new OAuthError(403, "CAPTURE_TEST_ONLY");
        if (normal && singleCaptureLocalId && !single)
          throw new OAuthError(403, "CAPTURE_TEST_ONLY");
        if (normal && !config.normalCaptureEnabled && !single)
          throw new OAuthError(503, "NORMAL_CAPTURE_NOT_AVAILABLE");
        if (single && action === "snags" && (req.body?.severity !== "minor" || req.body?.location || req.body?.contractorName))
          throw new OAuthError(400, "INVALID_REQUEST");
        if (!testLocalId)
          throw new OAuthError(503, "CAPTURE_TEST_NOT_CONFIGURED");
        if (!normal && req.body?.localId !== testLocalId)
          throw new OAuthError(403, "CAPTURE_TEST_ONLY");
        if (action === "uploads" && req.body?.contentType !== "image/jpeg")
          throw new OAuthError(400, "CAPTURE_TEST_ONLY");
        if (action === "snags" && (req.body?.type !== "defaut" || typeof req.body?.title !== "string" || !normal && !req.body.title.startsWith("TEST \u2014 ")))
          throw new OAuthError(400, "CAPTURE_TEST_ONLY");
      }
      if (action === "snags" && config.captureDispatchEnabled !== true && !single)
        throw new OAuthError(503, "CAPTURE_DISPATCH_PAUSED");
      if (req.headers.authorization !== void 0)
        throw new OAuthError(403, "PILOT_WEB_ONLY");
      if (Object.keys(req.query).length || Buffer.isBuffer(req.rawBody) && req.rawBody.length > 2e4)
        throw new OAuthError(400, "INVALID_REQUEST");
      if (action !== "status" && req.params.projectId !== policy.projectId)
        throw new OAuthError(403, "PROJECT_FORBIDDEN");
      const cookie = browserId(req);
      if (!cookie) {
        if (action === "status")
          return res.json({ enabled: true, connected: false });
        throw new OAuthError(401, "SESSION_REQUIRED");
      }
      const [id, credential] = cookie.split(".");
      const store2 = options.store || (persistent ??= new PostgresSessionStore(
        config.databaseUrl,
        config.key,
        "production"
      ));
      const protocol = new Protocol(config, options.transport);
      return await store2.lock(id, async (locked) => {
        const session = await locked.load();
        if (!session || session.profile !== "production" || session.expires <= Date.now() || !equal(credential, session.credential) || session.policyFingerprint !== policy.fingerprint)
          throw new OAuthError(401, "SESSION_REQUIRED");
        if (req.method === "POST")
          csrf(req, session, new URL(oauthCallback("production")).origin);
        const grant = Object.hasOwn(session.grants, policy.projectId) ? session.grants[policy.projectId] : void 0;
        if (!grant || !sameScopes(grant.scope, CAPTURE_SCOPE) || !testLocalId || grant.captureTestLocalId !== testLocalId) {
          if (action === "status")
            return res.json({
              enabled: true,
              connected: false,
              requiresConsent: true
            });
          throw new OAuthError(403, "insufficient_scope");
        }
        if (grant.subject !== policy.subject)
          throw new OAuthError(403, "PROJECT_FORBIDDEN");
        await protocol.identity(
          grant.access,
          policy.projectId,
          "ouvro-web",
          policy.subject,
          CAPTURE_SCOPE
        );
        if (action === "status")
          return res.json({
            enabled: true,
            connected: true,
            dispatchEnabled: config.captureDispatchEnabled === true,
            testLocalId: testLocalId ?? null,
            normalCaptureEnabled: config.normalCaptureEnabled === true,
            singleCaptureLocalId: singleCaptureLocalId ?? null,
            projectId: policy.projectId
          });
        const base = `/api/ouvro/capture-pilot/projects/${encodeURIComponent(policy.projectId)}`;
        if (action === "project") {
          const data = projectResponse.safeParse(
            await protocol.request(base, void 0, grant.access)
          );
          if (!data.success || data.data.project.id !== policy.projectId)
            throw new OAuthError(502, "INVALID_PROJECT_RESPONSE");
          return res.json(data.data);
        }
        if (action === "rooms") {
          const data = await protocol.request(
            `/api/ouvro/projects/${encodeURIComponent(policy.projectId)}/rooms`,
            void 0,
            grant.access
          );
          let rooms;
          try {
            rooms = parseProjectRooms(data, policy.projectId);
          } catch {
            throw new OAuthError(502, "INVALID_ROOM_REFERENCES");
          }
          return res.json({ projectId: policy.projectId, rooms });
        }
        session.captureUploads ??= {};
        if (action === "uploads") {
          const photo = parsed(photoSchema, req.body);
          const prior = session.captureUploads[photo.localId];
          if (prior && (prior.projectId !== policy.projectId || prior.subject !== policy.subject || JSON.stringify(prior.photo) !== JSON.stringify(photo)))
            throw new OAuthError(409, "IDEMPOTENCY_CONFLICT");
          if (!prior && Object.keys(session.captureUploads).length >= 100)
            throw new OAuthError(429, "CAPTURE_QUEUE_FULL");
          if (prior && Date.parse(prior.expiresAt) > Date.now() + 5e3)
            return res.json({
              uploadURL: prior.uploadURL,
              expiresAt: prior.expiresAt,
              method: "PUT",
              headers: prior.headers
            });
          const upload2 = validateUpload(
            await protocol.request(
              `${base}/uploads`,
              void 0,
              grant.access,
              void 0,
              void 0,
              photo
            ),
            photo.contentType
          );
          session.captureUploads[photo.localId] = {
            projectId: policy.projectId,
            subject: policy.subject,
            photo,
            ticket: upload2.uploadTicket,
            uploadURL: upload2.uploadURL,
            expiresAt: upload2.expiresAt,
            headers: upload2.headers,
            ...prior?.submitted ? { submitted: prior.submitted } : {}
          };
          await locked.save(session);
          const publicUpload = {
            uploadURL: upload2.uploadURL,
            expiresAt: upload2.expiresAt,
            method: "PUT",
            headers: upload2.headers
          };
          return res.status(201).json(publicUpload);
        }
        const capture = parsed(captureSchema, req.body);
        const upload = session.captureUploads[capture.localId];
        if (!upload) throw new OAuthError(409, "UPLOAD_EXPIRED");
        if (upload.photo.contentType !== "image/jpeg")
          throw new OAuthError(400, "CAPTURE_TEST_ONLY");
        if (upload.subject !== policy.subject || upload.projectId !== policy.projectId)
          throw new OAuthError(403, "PROJECT_FORBIDDEN");
        if (upload.submitted && JSON.stringify(upload.submitted) !== JSON.stringify(capture))
          throw new OAuthError(409, "IDEMPOTENCY_CONFLICT");
        upload.submitted = capture;
        await locked.save(session);
        const result = submitResponse.safeParse(
          await protocol.request(
            `${base}/snags`,
            void 0,
            grant.access,
            void 0,
            void 0,
            { ...capture, uploadTicket: upload.ticket }
          )
        );
        if (!result.success)
          throw new OAuthError(502, "INVALID_CAPTURE_RESPONSE");
        return res.status(result.data.duplicate ? 200 : 201).json(result.data);
      });
    } catch (error) {
      const safe = error instanceof OAuthError ? error : new OAuthError(503, "CAPTURE_UNAVAILABLE");
      if (safe.retryAfter) res.set("Retry-After", safe.retryAfter);
      return res.status(safe.status).json({ error: safe.code });
    }
  };
  router.get("/capture-pilot/status", run("status"));
  router.get("/capture-pilot/projects/:projectId", run("project"));
  router.get("/capture-pilot/projects/:projectId/rooms", run("rooms"));
  router.post("/capture-pilot/projects/:projectId/uploads", run("uploads"));
  router.post("/capture-pilot/projects/:projectId/snags", run("snags"));
  router.use(
    "/capture-pilot",
    (_req, res) => res.status(403).json({ error: "ACCESS_DENIED" })
  );
  router.get("/photo-captures/projects/:projectId", run("project"));
  router.get("/photo-captures/projects/:projectId/rooms", run("rooms"));
  router.post("/photo-captures/projects/:projectId/uploads", run("uploads"));
  router.post("/photo-captures/projects/:projectId/snags", run("snags"));
  router.use(
    "/photo-captures",
    (_req, res) => res.status(403).json({ error: "ACCESS_DENIED" })
  );
  return router;
}
var captureRouter = createCaptureRouter();

// server/routes.ts
async function registerRoutes(app2) {
  app2.use(createDevRoomPageRouter());
  app2.use(createPilotPageRouter());
  app2.get("/api/health", (_req, res) => {
    res.set({
      "X-Ouvro-Pilot-Boundary": pilotBoundaryEnabled() || normalWritesEnabled() ? "true" : "false",
      "Cache-Control": "no-store"
    });
    res.json({
      status: "ok",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      uptime: process.uptime()
    });
  });
  app2.use("/api", oauthRouter);
  app2.use("/api", captureRouter);
  const normalSnags = createSnagsRouter({ authorizeWrite: authorizeNormalWrite });
  const normalUploads = createUploadsRouter({ authorizeWrite: authorizeNormalWrite });
  app2.use("/api", (req, res, next) => {
    if (!requiresNormalWrite(req) || req.method !== "POST" || !NORMAL_WRITE_ROUTES.has(req.path)) return next();
    if (req.path === "/snags/submit") return normalSnags(req, res, next);
    if (req.path === "/uploads/request-url") return normalUploads(req, res, next);
    if (req.path === "/archidoc/upload-url") return archidocRouter(req, res, next);
    next();
  });
  app2.use("/api", pilotLegacyBoundary);
  app2.use("/api", devCaptureRouter);
  app2.use("/api", aiRouter);
  app2.use("/api", archidocRouter);
  app2.use("/api", syncRouter);
  app2.use("/api", dqeRouter);
  app2.use("/api", snagsRouter);
  app2.use("/api", siteRemindersRouter);
  app2.use("/api", uploadsRouter);
  app2.use("/api", contractorsRouter);
  app2.use("/api", voiceRouter);
  app2.use("/api", notesRouter);
  app2.use("/api", projectFilesRouter);
  const httpServer = createServer(app2);
  return httpServer;
}

// server/oauth/capture-page.ts
import { Router as Router17, static as serveStatic } from "express";
import { resolve as resolve3 } from "node:path";
function createCapturePageRouter(env = process.env) {
  const router = Router17();
  router.get("/", (req, res, next) => {
    res.vary("expo-platform");
    const platform = req.header("expo-platform");
    if (platform === "ios" || platform === "android") return next();
    if (!capturePilotEnabled(env)) return next();
    res.set("Cache-Control", "no-store").redirect(302, "/photo-capture");
  });
  router.use(["/capture-pilot", "/photo-capture"], (_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self' https:; worker-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    });
    next();
  });
  router.get(
    ["/capture-pilot", "/photo-capture"],
    (_req, res) => res.sendFile(resolve3("server/templates/capture-pilot/index.html"))
  );
  router.get(
    "/capture-pilot/assets/heic2any.js",
    (_req, res) => res.sendFile(resolve3("node_modules/heic2any/dist/heic2any.min.js"))
  );
  router.use(
    "/capture-pilot/assets",
    serveStatic(resolve3("server/templates/capture-pilot"), {
      index: false,
      etag: false,
      maxAge: 0
    })
  );
  return router;
}

// server/cache-headers.ts
var IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
var MANIFEST_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=2592000";
var MANIFEST_VARY = "expo-platform, Accept";
var DEFAULT_STATIC_CACHE_CONTROL = "public, max-age=86400";
function isImmutableExpoBundlePath(filePath) {
  if (filePath.endsWith(".bundle")) return true;
  if (filePath.includes("/bundles/")) return true;
  if (/\/\d+(?:-\d+)?\/_expo\/static\//.test(filePath)) return true;
  return false;
}
function isContentHashedAsset(filePath) {
  return /\.[0-9a-f]{8,}\./.test(filePath);
}
function applyExpoStaticCacheHeaders(res, filePath) {
  if (filePath.endsWith("manifest.json")) {
    res.setHeader("Cache-Control", MANIFEST_CACHE_CONTROL);
    res.setHeader("Vary", MANIFEST_VARY);
    return;
  }
  if (isImmutableExpoBundlePath(filePath)) {
    res.setHeader("Cache-Control", IMMUTABLE_CACHE_CONTROL);
    return;
  }
  if (isContentHashedAsset(filePath)) {
    res.setHeader("Cache-Control", IMMUTABLE_CACHE_CONTROL);
    return;
  }
  res.setHeader("Cache-Control", DEFAULT_STATIC_CACHE_CONTROL);
}

// server/index.ts
import * as fs2 from "fs";
import * as path from "path";
var app = express();
var log = console.log;
function setupCors(app2) {
  app2.use((req, res, next) => {
    const origins = /* @__PURE__ */ new Set();
    if (process.env.REPLIT_DEV_DOMAIN) {
      origins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
    }
    if (process.env.REPLIT_DOMAINS) {
      process.env.REPLIT_DOMAINS.split(",").forEach((d) => {
        origins.add(`https://${d.trim()}`);
      });
    }
    const origin = req.header("origin");
    if (origin && origins.has(origin)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, DELETE, OPTIONS"
      );
      res.header(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-CSRF-Token"
      );
      res.header("Access-Control-Allow-Credentials", "true");
    }
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });
}
function setupBodyParsing(app2) {
  app2.use(
    "/api/capture-pilot",
    express.json({
      limit: "20kb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app2.use(
    "/api/auth/archidoc",
    express.json({
      limit: "4kb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app2.use(
    express.json({
      limit: "100mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app2.use(express.urlencoded({ extended: false, limit: "100mb" }));
}
function setupRequestLogging(app2) {
  app2.use((req, res, next) => {
    const start = Date.now();
    const path2 = req.path;
    const sensitive = pilotBoundaryEnabled() && path2.startsWith("/api") || path2.startsWith("/api/auth/archidoc") || path2.startsWith("/api/capture-pilot") || path2 === "/api/project-rooms";
    let capturedJsonResponse = void 0;
    const originalResJson = res.json;
    res.json = function(bodyJson, ...args) {
      if (!sensitive) capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };
    res.on("finish", () => {
      if (!path2.startsWith("/api")) return;
      const duration = Date.now() - start;
      let logLine = `${req.method} ${sensitive ? "[delegated-auth]" : path2} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "\u2026";
      }
      log(logLine);
    });
    next();
  });
}
function getAppName() {
  try {
    const appJsonPath = path.resolve(process.cwd(), "app.json");
    const appJsonContent = fs2.readFileSync(appJsonPath, "utf-8");
    const appJson = JSON.parse(appJsonContent);
    return appJson.expo?.name || "App Landing Page";
  } catch {
    return "App Landing Page";
  }
}
function serveExpoManifest(platform, res) {
  const manifestPath = path.resolve(
    process.cwd(),
    "static-build",
    platform,
    "manifest.json"
  );
  if (!fs2.existsSync(manifestPath)) {
    return res.status(404).json({ error: `Manifest not found for platform: ${platform}` });
  }
  res.setHeader("expo-protocol-version", "1");
  res.setHeader("expo-sfv-version", "0");
  res.setHeader("content-type", "application/json");
  res.setHeader("Cache-Control", MANIFEST_CACHE_CONTROL);
  res.setHeader("Vary", MANIFEST_VARY);
  const manifest = fs2.readFileSync(manifestPath, "utf-8");
  res.send(manifest);
}
function serveLandingPage({
  req,
  res,
  landingPageTemplate,
  appName
}) {
  const forwardedProto = req.header("x-forwarded-proto");
  const protocol = forwardedProto || req.protocol || "https";
  const forwardedHost = req.header("x-forwarded-host");
  const host = forwardedHost || req.get("host");
  const baseUrl = `${protocol}://${host}`;
  const expsUrl = `${host}`;
  log(`baseUrl`, baseUrl);
  log(`expsUrl`, expsUrl);
  const html = landingPageTemplate.replace(/BASE_URL_PLACEHOLDER/g, baseUrl).replace(/EXPS_URL_PLACEHOLDER/g, expsUrl).replace(/APP_NAME_PLACEHOLDER/g, appName);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Cache-Control",
    "public, max-age=300, stale-while-revalidate=2592000"
  );
  res.setHeader("Vary", "expo-platform, Accept");
  res.status(200).send(html);
}
function configureExpoAndLanding(app2) {
  const templatePath = path.resolve(
    process.cwd(),
    "server",
    "templates",
    "landing-page.html"
  );
  const landingPageTemplate = fs2.readFileSync(templatePath, "utf-8");
  const appName = getAppName();
  log("Serving static Expo files with dynamic manifest routing");
  app2.use((req, res, next) => {
    if (req.path.startsWith("/api")) {
      return next();
    }
    if (req.path !== "/" && req.path !== "/manifest") {
      return next();
    }
    const platform = req.header("expo-platform");
    if (platform && (platform === "ios" || platform === "android")) {
      return serveExpoManifest(platform, res);
    }
    if (req.path === "/") {
      return serveLandingPage({
        req,
        res,
        landingPageTemplate,
        appName
      });
    }
    next();
  });
  app2.get("/sw.js", (_req, res) => {
    const swPath = path.resolve(process.cwd(), "server", "templates", "sw.js");
    if (fs2.existsSync(swPath)) {
      res.setHeader("Content-Type", "application/javascript");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(swPath);
    } else {
      res.status(404).send("Not found");
    }
  });
  app2.use(
    "/assets",
    express.static(path.resolve(process.cwd(), "assets"), {
      maxAge: "365d",
      immutable: true
    })
  );
  app2.use(
    express.static(path.resolve(process.cwd(), "static-build"), {
      // Cache contract enforced and unit-tested in
      // server/__tests__/cache-headers.test.ts. Content-addressed Expo bundle
      // paths (/<timestamp>/_expo/static/js/<platform>/bundle.js plus the
      // hashed assets under that tree) MUST be served as immutable so Expo Go
      // never re-downloads them on cold launch over poor signal.
      setHeaders: applyExpoStaticCacheHeaders
    })
  );
  log("Expo routing: Checking expo-platform header on / and /manifest");
}
function setupErrorHandler(app2) {
  app2.use((err, _req, res, _next) => {
    if (_req.path.startsWith("/api/auth/archidoc") || _req.path.startsWith("/api/capture-pilot") || _req.path === "/api/project-rooms") {
      const status3 = err.status === 413 ? 413 : 400;
      res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
      if (!res.headersSent)
        res.status(status3).json({ error: "invalid_request" });
      return;
    }
    const error = err;
    const status2 = error.status || error.statusCode || 500;
    const message = error.message || "Internal Server Error";
    console.error(`[ErrorHandler] ${status2}: ${message}`, err);
    if (!res.headersSent) {
      res.status(status2).json({ message });
    }
  });
}
function validateRequiredEnv() {
  if (process.env.NODE_ENV === "production" && !process.env.OUVRO_API_KEY) {
    throw new Error(
      "OUVRO_API_KEY is required in production \u2014 refusing to start. Set OUVRO_API_KEY so requests forwarded to Archidoc are authenticated."
    );
  }
}
(async () => {
  validateRequiredEnv();
  app.use(callbackDiagnostics());
  setupCors(app);
  setupBodyParsing(app);
  setupRequestLogging(app);
  app.get("/status", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  app.use(createCapturePageRouter());
  configureExpoAndLanding(app);
  const server = await registerRoutes(app);
  setupErrorHandler(app);
  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true
    },
    () => {
      log(`express server serving on port ${port}`);
    }
  );
})().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
