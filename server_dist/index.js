// server/index.ts
import express from "express";

// server/routes.ts
import { createServer } from "node:http";

// server/routes/ai.ts
import { Router } from "express";

// server/ai-client.ts
import { GoogleGenAI } from "@google/genai";
if (!process.env.AI_INTEGRATIONS_GEMINI_API_KEY) {
  console.warn("[AI Client] WARNING: AI_INTEGRATIONS_GEMINI_API_KEY is not set");
}
if (!process.env.GEMINI_DIRECT_API_KEY) {
  console.warn("[AI Client] WARNING: GEMINI_DIRECT_API_KEY is not set \u2014 Files API uploads will fail");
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

// server/routes/ai-helpers.ts
async function transcribeAudio(audioBase64, mimeType = "audio/mp4", language) {
  const instruction = language ? `Please transcribe the following audio accurately, verbatim, in ${language} (the language being spoken). Do not translate. Only output the transcription, nothing else.` : "Please transcribe the following audio accurately into English text. Only output the transcription, nothing else.";
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: instruction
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
      throw new Error(`ARCHIDOC request timed out after ${timeoutMs / 1e3}s: ${url}`);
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
    return { status: 504, message: `ARCHIDOC server took too long to respond. Please retry.` };
  }
  if (error instanceof TypeError && (error.message.includes("fetch") || error.message.includes("network"))) {
    console.error(`[${context}] Network error:`, error);
    return { status: 503, message: `Cannot reach ARCHIDOC server. Please retry shortly.` };
  }
  console.error(`[${context}] Error:`, error);
  return { status: 500, message: `${context} failed. Please retry.` };
}
function requireArchidocUrl(req, res, next) {
  const archidocApiUrl = process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
  if (!archidocApiUrl) {
    return res.status(503).json({ success: false, error: "ARCHIDOC API URL not configured. Service unavailable." });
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
  return { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
}
async function archidocJsonPost(url, body, context, timeout) {
  const headers = { "Content-Type": "application/json" };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    console.error(
      `[${context}] Server misconfigured: OUVRO_API_KEY is not set \u2014 refusing to forward unauthenticated request to ARCHIDOC`
    );
    return { error: "Server misconfigured: missing ARCHIDOC credentials", status: 500 };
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
    return { error: `Failed to ${context.toLowerCase()}`, status: response.status };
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
    const { audioBase64, mimeType = "audio/mp4", language } = req.body;
    if (!audioBase64) {
      return res.status(400).json({ error: "Audio data is required" });
    }
    const transcription = await transcribeAudio(audioBase64, mimeType, language);
    return res.json({ transcription });
  } catch (error) {
    console.error("Error transcribing audio:", error);
    const { status, message } = formatServerError(error, "Transcribe Audio");
    return res.status(status).json({ error: message });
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
    const { status, message } = formatServerError(error, "Translate Text");
    return res.status(status).json({ error: message });
  }
});

// server/routes/archidoc.ts
import { Router as Router2 } from "express";
var archidocRouter = Router2();
archidocRouter.use(requireArchidocUrl);
archidocRouter.post("/archidoc/upload-url", async (req, res) => {
  try {
    const { fileName, contentType } = req.body;
    const archidocApiUrl = res.locals.archidocApiUrl;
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
    const { status, message } = formatServerError(error, "Upload URL request");
    res.status(status).json({ error: message });
  }
});
archidocRouter.post("/archidoc/download-url", async (req, res) => {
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
    const { status, message } = formatServerError(error, "Download URL request");
    res.status(status).json({ error: message });
  }
});
archidocRouter.post("/archidoc/register-asset", async (req, res) => {
  try {
    const { observationId, assetType, mediaCategory, objectPath, fileName, mimeType } = req.body;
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
    const { status, message } = formatServerError(error, "Register asset");
    res.status(status).json({ error: message });
  }
});
archidocRouter.post("/archidoc/create-observation", async (req, res) => {
  try {
    const { projectId, title, description, transcription, translatedText, contractorName } = req.body;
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
    console.log("[CreateObs] Sending to ARCHIDOC:", JSON.stringify(archidocPayload));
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
    const { status, message } = formatServerError(error, "Create observation");
    res.status(status).json({ error: message });
  }
});

// server/routes/sync.ts
import { Router as Router3 } from "express";
var syncRouter = Router3();
var VALID_PRIORITIES = ["low", "normal", "high", "urgent"];
var VALID_CLASSIFICATIONS = ["defect", "action", "followup", "general"];
syncRouter.post("/tasks/sync", requireArchidocUrl, async (req, res) => {
  const localId = req.body.localId || "unknown";
  try {
    const { projectId, projectName, transcription, priority, classification, audioDuration, recordedAt, recordedBy } = req.body;
    console.log(`[Task Sync] localId=${localId} \u2014 received sync request`);
    if (!localId || localId === "unknown") {
      return res.status(400).json({ success: false, error: "Missing required field: localId", localId });
    }
    if (!projectId) {
      return res.status(400).json({ success: false, error: "Missing required field: projectId", localId });
    }
    const audioBase64 = req.body.audioBase64;
    if (!transcription && !audioBase64) {
      return res.status(400).json({ success: false, error: "At least one of transcription or audioBase64 is required", localId });
    }
    if (transcription && transcription.length > 1e4) {
      return res.status(400).json({ success: false, error: "Transcription exceeds maximum length of 10000 characters", localId });
    }
    if (priority && !VALID_PRIORITIES.includes(priority)) {
      return res.status(400).json({ success: false, error: `Invalid priority: ${priority}. Must be one of: ${VALID_PRIORITIES.join(", ")}`, localId });
    }
    if (classification && !VALID_CLASSIFICATIONS.includes(classification)) {
      return res.status(400).json({ success: false, error: `Invalid classification: ${classification}. Must be one of: ${VALID_CLASSIFICATIONS.join(", ")}`, localId });
    }
    const archidocApiUrl = res.locals.archidocApiUrl;
    let finalTranscription = transcription || "";
    if (!finalTranscription && audioBase64) {
      console.log(`[Task Sync] localId=${localId} \u2014 no transcription provided, auto-transcribing audio`);
      try {
        finalTranscription = await transcribeAudio(audioBase64);
        console.log(`[Task Sync] localId=${localId} \u2014 auto-transcription complete (${finalTranscription.length} chars)`);
      } catch (transcribeErr) {
        const errMsg = transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr);
        console.warn(`[Task Sync] localId=${localId} \u2014 auto-transcription failed: ${errMsg}. Sending with empty transcription.`);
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
    console.log(`[Task Sync] localId=${localId} \u2014 posting to ArchiDoc for project ${projectId}`);
    const result = await archidocJsonPost(
      `${archidocApiUrl}/api/ouvro/tasks`,
      archidocPayload,
      "Sync task to ArchiDoc"
    );
    if ("error" in result) {
      console.warn(`[Task Sync] localId=${localId} \u2014 ArchiDoc returned error: ${result.error} (status ${result.status})`);
      return res.status(502).json({ success: false, error: result.error, localId });
    }
    const archidocData = result.data;
    const archidocTaskId = archidocData.id || archidocData.taskId || archidocData.task_id || `archidoc_${Date.now()}`;
    console.log(`[Task Sync] localId=${localId} \u2014 successfully synced, archidocTaskId=${archidocTaskId}`);
    return res.status(200).json({ success: true, localId, archidocTaskId });
  } catch (error) {
    console.error(`[Task Sync] localId=${localId} \u2014 unexpected error:`, error);
    const { status, message } = formatServerError(error, "Task Sync");
    const responseStatus = status === 503 || status === 504 ? status : 502;
    return res.status(responseStatus).json({ success: false, error: message, localId });
  }
});

// server/routes/dqe.ts
import fs from "node:fs";
import { pipeline } from "stream/promises";
import {
  Router as Router4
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
                text: "Transcris la narration de cet architecte sur le chantier. Concentre-toi sur les observations de construction, d\xE9fauts, num\xE9ros de lot, r\xE9f\xE9rences aux entreprises. Reproduis le texte tel quel, sans reformulation ni r\xE9sum\xE9."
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
        (resolve2) => setTimeout(resolve2, deps.pollIntervalMs)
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
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.replace(/^\[(.+)]$/, "$1").toLowerCase();
    if (/^127\.\d+\.\d+\.\d+$/.test(host)) return false;
    if (/^10\.\d+\.\d+\.\d+$/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host)) return false;
    if (/^192\.168\.\d+\.\d+$/.test(host)) return false;
    if (/^169\.254\.\d+\.\d+$/.test(host)) return false;
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host)) return false;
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
  const router = Router4();
  router.post(
    "/dqe/submit",
    effectiveValidate,
    async (req, res) => {
      const localId = req.body.localId || "unknown";
      try {
        const {
          projectId,
          projectName,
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
          projectName: projectName || "Unknown Project",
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
        const { status, message } = formatServerError(error, "DQE Submit");
        const responseStatus = status === 503 || status === 504 ? status : 502;
        return res.status(responseStatus).json({ success: false, error: message, localId });
      }
    }
  );
  return router;
}
var dqeRouter = createDQERouter();

// server/routes/snags.ts
import {
  Router as Router5
} from "express";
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
        const parsed = JSON.parse(errorText);
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.error === "string") parsedCode = parsed.error;
          if (typeof parsed.message === "string")
            parsedMessage = parsed.message;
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
  const router = Router5();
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
        if (!body.capturedBy) {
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
            return res.status(400).json({ success: false, error: err, code: "VALIDATION_FAILED", localId });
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
        if (body.roomSelection) {
          const room = body.roomSelection;
          if (room.projectId !== body.projectId || typeof room.id !== "string" || !room.id.trim() || typeof room.reference !== "string" || typeof room.name !== "string") {
            return res.status(400).json({
              success: false,
              error: "Invalid roomSelection",
              code: "VALIDATION_FAILED",
              localId
            });
          }
          const roomField = process.env.ARCHIDOC_SNAG_ROOM_FIELD?.trim();
          const reservedFields = /* @__PURE__ */ new Set([
            "localId",
            "projectId",
            "projectName",
            "type",
            "title",
            "capturedAt",
            "capturedBy",
            "media",
            "description",
            "severity",
            "contractorId",
            "contractorName",
            "location"
          ]);
          if (!roomField || reservedFields.has(roomField)) {
            return res.status(503).json({
              success: false,
              error: "ARCHIDOC room submission contract is not configured yet",
              code: "ROOM_CONTRACT_UNCONFIRMED",
              localId
            });
          }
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
          ...body.location ? { location: body.location } : {},
          ...body.roomSelection && process.env.ARCHIDOC_SNAG_ROOM_FIELD?.trim() ? { [process.env.ARCHIDOC_SNAG_ROOM_FIELD.trim()]: body.roomSelection.id } : {}
        };
        const result = await effectiveForward(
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
        return res.status(200).json({ success: true, localId, archidocSnagId, deepLink, duplicate });
      } catch (error) {
        const { status, message } = formatServerError(error, "Snag Submit");
        const responseStatus = status === 503 || status === 504 ? status : 502;
        return res.status(responseStatus).json({ success: false, error: message, localId });
      }
    }
  );
  return router;
}
var snagsRouter = createSnagsRouter();

// server/routes/site-reminders.ts
import {
  Router as Router6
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
    console.error(`[SiteReminders] ARCHIDOC list error (${response.status}):`, text);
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
    console.error(`[SiteReminders] ARCHIDOC toggle error (${response.status}):`, text);
    return { error: "Failed to update site reminder", status: response.status };
  }
  const data = await response.json();
  return { data };
}
function createSiteRemindersRouter(deps = {}) {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveList = deps.listLive ?? defaultListLive;
  const effectiveToggle = deps.toggleLive ?? defaultToggleLive;
  const router = Router6();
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
        const { status, message } = formatServerError(error, "Site Reminders List");
        return res.status(status).json({ error: message });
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
        return res.status(400).json({ error: "Missing required parameter: projectId or reminderId" });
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
        const { status, message } = formatServerError(
          error,
          "Site Reminders Toggle"
        );
        return res.status(status).json({ error: message });
      }
    }
  );
  return router;
}
var siteRemindersRouter = createSiteRemindersRouter();

// server/routes/contractors.ts
import {
  Router as Router7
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
    console.error(`[Contractors] ARCHIDOC list error (${response.status}):`, text);
    return { error: "Failed to load contractors", status: response.status };
  }
  const data = await response.json();
  const contractors = Array.isArray(data) ? data : data.contractors ?? [];
  return { data: { contractors } };
}
function createContractorsRouter(deps = {}) {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveList = deps.listLive ?? defaultListLive2;
  const router = Router7();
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
        const { status, message } = formatServerError(error, "Contractors List");
        return res.status(status).json({ error: message });
      }
    }
  );
  return router;
}
var contractorsRouter = createContractorsRouter();

// server/routes/uploads.ts
import {
  Router as Router8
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
        const parsed = JSON.parse(errorText);
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.error === "string") parsedCode = parsed.error;
          if (typeof parsed.message === "string")
            parsedMessage = parsed.message;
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
  const router = Router8();
  const effectiveForward = deps.forwardUploadUrl ?? defaultForwardUploadUrl;
  const validate = deps.validateArchidocUrl ?? requireArchidocUrl;
  router.post(
    "/uploads/request-url",
    validate,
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
        const result = await effectiveForward(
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
        const { status, message } = formatServerError(
          error,
          "Upload URL request"
        );
        const responseStatus = status === 503 || status === 504 ? status : 502;
        return res.status(responseStatus).json({ error: message });
      }
    }
  );
  return router;
}
var uploadsRouter = createUploadsRouter();

// server/routes/voice.ts
import { Router as Router9 } from "express";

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
var voiceRouter = Router9();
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
    const { transcript, projectName } = req.body;
    if (typeof transcript !== "string" || !transcript.trim()) {
      return res.status(400).json({ error: "transcript is required" });
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      return res.status(400).json({
        error: `transcript exceeds maximum length of ${MAX_TRANSCRIPT_LENGTH} characters`
      });
    }
    const contextLine = typeof projectName === "string" && projectName.trim() ? `
Current project: ${projectName.trim().slice(0, 200)}` : "";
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
      console.error("[Voice Interpret] Model returned non-JSON output:", rawText.slice(0, 300));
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
    const { status, message } = formatServerError(error, "Voice Interpret");
    return res.status(status).json({ error: message });
  }
});

// server/routes/notes.ts
import { Router as Router10 } from "express";
var notesRouter = Router10();
var MAX_CONTENT_LENGTH = 1e4;
function looksLikeRouteNotDeployed(status, bodyText) {
  if (status !== 404) return false;
  return /cannot\s+(get|post)/i.test(bodyText) || /<\s*(?:!doctype|html)/i.test(bodyText);
}
notesRouter.post("/notes/sync", requireArchidocUrl, async (req, res) => {
  const localId = typeof req.body?.localId === "string" ? req.body.localId : "unknown";
  try {
    const { projectId, projectName, content, createdAt, createdBy } = req.body;
    if (!localId || localId === "unknown") {
      return res.status(400).json({ success: false, error: "Missing required field: localId", localId });
    }
    if (!projectId) {
      return res.status(400).json({ success: false, error: "Missing required field: projectId", localId });
    }
    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({ success: false, error: "Missing required field: content", localId });
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      return res.status(400).json({ success: false, error: `content exceeds maximum length of ${MAX_CONTENT_LENGTH} characters`, localId });
    }
    const headers = archidocAuthHeaders("Note Sync");
    if (!headers) {
      return res.status(500).json({ success: false, error: "Server misconfigured: missing ARCHIDOC credentials", localId });
    }
    const archidocApiUrl = res.locals.archidocApiUrl;
    const response = await archidocFetch(`${archidocApiUrl}/api/ouvro/project-notes`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        localId,
        projectId,
        projectName: projectName || void 0,
        content: content.trim(),
        createdAt: createdAt || (/* @__PURE__ */ new Date()).toISOString(),
        createdBy: createdBy || "OUVRO Field User"
      })
    });
    if (!response.ok) {
      const bodyText = await response.text();
      if (looksLikeRouteNotDeployed(response.status, bodyText)) {
        console.warn(`[Note Sync] localId=${localId} \u2014 ARCHIDOC project-notes route not deployed yet (HTML 404)`);
        return res.status(503).json({
          success: false,
          error: "ARCHIDOC n'a pas encore activ\xE9 les Notes du projet. La note reste en attente et sera envoy\xE9e automatiquement.",
          code: "ENDPOINT_NOT_LIVE",
          localId
        });
      }
      console.error(`[Note Sync] localId=${localId} \u2014 ARCHIDOC error (${response.status}):`, bodyText.slice(0, 300));
      return res.status(502).json({ success: false, error: `Failed to sync note (ARCHIDOC ${response.status})`, localId });
    }
    const data = await response.json();
    const archidocNoteId = String(data.id || data.noteId || data.note_id || `archidoc_${Date.now()}`);
    console.log(`[Note Sync] localId=${localId} \u2014 synced, archidocNoteId=${archidocNoteId}`);
    return res.status(200).json({ success: true, localId, archidocNoteId });
  } catch (error) {
    const { status, message } = formatServerError(error, "Note Sync");
    const responseStatus = status === 503 || status === 504 ? status : 502;
    return res.status(responseStatus).json({ success: false, error: message, localId });
  }
});

// server/routes/project-files.ts
import {
  Router as Router11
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
    console.error(`[${context}] ARCHIDOC error (${response.status}):`, text.slice(0, 500));
    if (response.status === 404) {
      return { error: "Fichier introuvable", status: 404 };
    }
    return { error: "Impossible de charger les fichiers du projet", status: response.status };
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
  const router = Router11();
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
        const result = await effectiveList(res.locals.archidocApiUrl, projectId, category);
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status, message } = formatServerError(error, "Project Files List");
        return res.status(status).json({ error: message });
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
        const result = await effectiveDownloadUrl(res.locals.archidocApiUrl, objectId);
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error) {
        const { status, message } = formatServerError(error, "Project Files DownloadUrl");
        return res.status(status).json({ error: message });
      }
    }
  );
  return router;
}
var projectFilesRouter = createProjectFilesRouter();

// server/routes/project-rooms.ts
import { Router as Router12 } from "express";
function configuredPath(projectId) {
  const template = process.env.ARCHIDOC_ROOMS_PATH_TEMPLATE;
  if (!template || !template.includes("{projectId}")) return null;
  return template.replace("{projectId}", encodeURIComponent(projectId));
}
var projectRoomsRouter = Router12();
projectRoomsRouter.get(
  "/project-rooms",
  requireArchidocUrl,
  async (req, res) => {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId.trim() : "";
    if (!projectId) return res.status(400).json({ error: "projectId is required" });
    const path2 = configuredPath(projectId);
    if (!path2) {
      return res.status(501).json({
        error: "Le contrat des pi\xE8ces ARCHIDOC n'est pas encore configur\xE9. La liste sera disponible d\xE8s confirmation de l'endpoint.",
        code: "ROOM_CONTRACT_UNCONFIRMED"
      });
    }
    const headers = archidocAuthHeaders("Project Rooms");
    if (!headers) return res.status(500).json({ error: "Missing ARCHIDOC credentials" });
    try {
      const response = await archidocFetch(`${res.locals.archidocApiUrl}${path2}`, {
        method: "GET",
        headers
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        return res.status(response.status).json({ error: "error" in body && body.error || "Failed to load project rooms" });
      }
      const rooms = Array.isArray(body) ? body : "rooms" in body ? body.rooms : void 0;
      if (!Array.isArray(rooms)) {
        return res.status(502).json({ error: "Invalid ARCHIDOC room response" });
      }
      for (const room of rooms) {
        if (!room || typeof room.id !== "string" || typeof room.reference !== "string" || typeof room.name !== "string") {
          return res.status(502).json({ error: "Invalid ARCHIDOC room item" });
        }
      }
      return res.json({ rooms });
    } catch (error) {
      const formatted = formatServerError(error, "Project Rooms");
      return res.status(formatted.status).json({ error: formatted.message });
    }
  }
);

// server/routes.ts
async function registerRoutes(app2) {
  app2.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: (/* @__PURE__ */ new Date()).toISOString(), uptime: process.uptime() });
  });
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
  app2.use("/api", projectRoomsRouter);
  const httpServer = createServer(app2);
  return httpServer;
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
      res.header("Access-Control-Allow-Headers", "Content-Type");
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
    let capturedJsonResponse = void 0;
    const originalResJson = res.json;
    res.json = function(bodyJson, ...args) {
      capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };
    res.on("finish", () => {
      if (!path2.startsWith("/api")) return;
      const duration = Date.now() - start;
      let logLine = `${req.method} ${path2} ${res.statusCode} in ${duration}ms`;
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
    const error = err;
    const status = error.status || error.statusCode || 500;
    const message = error.message || "Internal Server Error";
    console.error(`[ErrorHandler] ${status}: ${message}`, err);
    if (!res.headersSent) {
      res.status(status).json({ message });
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
  setupCors(app);
  setupBodyParsing(app);
  setupRequestLogging(app);
  app.get("/status", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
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
