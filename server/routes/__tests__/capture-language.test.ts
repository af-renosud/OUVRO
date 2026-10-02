import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ENGLISH_CAPTURE_PROMPT,
  ENGLISH_DQE_PROMPT,
} from "../capture-language";

const source = (path: string) => readFileSync(path, "utf8");

test("audio and video capture instructions explicitly require verbatim English without translation", () => {
  for (const prompt of [ENGLISH_CAPTURE_PROMPT, ENGLISH_DQE_PROMPT]) {
    assert.match(prompt, /verbatim in English/);
    assert.match(prompt, /Do not translate, paraphrase, summarize/);
    assert.doesNotMatch(prompt, /French|Transcris/);
  }
  assert.match(ENGLISH_DQE_PROMPT, /do not add observations inferred/);
});

test("all audio entry points use the server-enforced transcription route without language overrides", () => {
  for (const file of [
    "client/components/DictationButton.tsx",
    "client/lib/voice-agent.ts",
    "client/screens/ObservationDetailsScreen.tsx",
    "client/screens/TaskCaptureScreen.tsx",
  ]) {
    const code = source(file);
    assert.match(code, /apiRequest\("POST", "\/api\/transcribe"/, file);
    const payload = code.match(
      /apiRequest\("POST", "\/api\/transcribe",\s*\{([^}]+)\}/,
    )?.[1];
    assert.ok(payload, file);
    assert.doesNotMatch(payload, /\blanguage\b/, file);
  }
  for (const file of [
    "client/screens/ObservationDetailsScreen.tsx",
    "client/screens/SnagDetailsScreen.tsx",
  ])
    assert.match(source(file), /<DictationButton/);
  for (const file of [
    "client/screens/VoiceCommandScreen.tsx",
    "client/lib/offline-voice-commands.ts",
  ])
    assert.match(source(file), /await transcribeVoiceCommand\(/);
});

test("stale client language cannot override the central helper, including queued tasks", () => {
  const route = source("server/routes/ai.ts").split(
    'aiRouter.post("/translate"',
  )[0];
  assert.match(route, /transcribeAudio\(audioBase64, mimeType\)/);
  assert.doesNotMatch(
    route,
    /req\.body\.language|\{[^}]*\blanguage\b[^}]*\}\s*=\s*req.body/,
  );
  const helper = source("server/routes/ai-helpers.ts");
  assert.match(helper, /text: ENGLISH_CAPTURE_PROMPT/);
  assert.doesNotMatch(helper, /language\??\s*:|\$\{language\}/);
  assert.match(
    source("server/routes/sync.ts"),
    /await transcribeAudio\(audioBase64\)/,
  );
  assert.match(source("server/routes/dqe.ts"), /text: ENGLISH_DQE_PROMPT/);
});

test("settings show fixed English while contractor translation remains explicit", () => {
  const settings = source("client/screens/SettingsScreen.tsx");
  assert.match(settings, /label: "Capture Language"/);
  assert.match(settings, /value: "English \(fixed\)"/);
  assert.doesNotMatch(settings, /setDefaultLanguage|Select Language/);
  assert.match(
    source("client/screens/ObservationDetailsScreen.tsx"),
    /targetLanguage: "French"/,
  );
  assert.match(source("server/routes/ai.ts"), /targetLanguage = "French"/);
});
