import test from "node:test";
import assert from "node:assert/strict";
import { buildAuthTokenRequest, buildLiveSetup, normalizeSilenceDuration } from "../live-config.mjs";
import { parsePublicGeminiKey } from "../public-config.mjs";

test("auth token body follows the v1alpha AuthToken schema", () => {
  const body = buildAuthTokenRequest(Date.UTC(2026, 10, 28, 0, 0, 0), 1400);
  assert.equal(body.uses, 1);
  assert.equal(body.liveConnectConstraints, undefined);
  assert.deepEqual(body.bidiGenerateContentSetup.generationConfig.responseModalities, ["AUDIO"]);
  assert.equal(body.bidiGenerateContentSetup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Puck");
  assert.equal(body.bidiGenerateContentSetup.realtimeInputConfig.automaticActivityDetection.disabled, false);
  assert.equal(body.bidiGenerateContentSetup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs, 1400);
  assert.match(body.expireTime, /2026-11-28T00:30:00.000Z/);
  assert.match(body.newSessionExpireTime, /2026-11-28T00:01:00.000Z/);
});

test("manual turn mode disables server automatic activity detection", () => {
  const body = buildAuthTokenRequest(Date.UTC(2026, 10, 28, 0, 0, 0), 650, true);
  assert.equal(body.bidiGenerateContentSetup.realtimeInputConfig.automaticActivityDetection.disabled, true);
  assert.equal(body.bidiGenerateContentSetup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs, undefined);
  assert.equal(body.bidiGenerateContentSetup.realtimeInputConfig.automaticActivityDetection.prefixPaddingMs, undefined);
});

test("only the two UI VAD wait settings may reach Gemini", () => {
  assert.equal(normalizeSilenceDuration(650), 650);
  assert.equal(normalizeSilenceDuration(1400), 1400);
  assert.equal(normalizeSilenceDuration(123), 650);
  assert.equal(buildLiveSetup(123).realtimeInputConfig.automaticActivityDetection.silenceDurationMs, 650);
});

test("public config parser accepts only the expected assignment", () => {
  assert.equal(parsePublicGeminiKey('window.SPEAK_EASY_GEMINI_API_KEY = "AQ.test";'), "AQ.test");
  assert.equal(parsePublicGeminiKey('window.OTHER_KEY = "AQ.test";'), "");
});
