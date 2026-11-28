import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../token-broker/worker.mjs";
import { buildAuthTokenRequest, conversationInstruction } from "../live-config-core.mjs";

const origin = "https://normalboy09.github.io";
const endpoint = "https://broker.invalid/api/live-token";
const fakeKey = "fake-gemini-key-for-test";
const fakeCode = "fake-access-code-0123456789";
const googleText = "fake-google-error-text";
const frozenNow = Date.UTC(2026, 10, 28, 0, 0, 0);

function setup(t, { google = () => Response.json({ name: "auth_tokens/fake" }), success = true, env = {} } = {}) {
  const calls = { google: [], limiter: [], console: 0 };
  t.mock.method(globalThis, "fetch", async (url, options) => { calls.google.push({ url, options }); return google(); });
  t.mock.method(Date, "now", () => frozenNow);
  for (const name of ["log", "info", "warn", "error", "debug", "trace"]) t.mock.method(console, name, () => { calls.console += 1; });
  const fullEnv = { GEMINI_API_KEY: fakeKey, ACCESS_CODE: fakeCode, TOKEN_LIMITER: { limit: async (input) => { calls.limiter.push(input); return { success }; } }, ...env };
  return { calls, env: fullEnv };
}

function request({ method = "POST", url = endpoint, from = origin, authorization = `Bearer ${fakeCode}`, body } = {}) {
  const headers = {};
  if (from !== null) headers.Origin = from;
  if (authorization !== null) headers.Authorization = authorization;
  return new Request(url, { method, headers, body });
}

async function assertSafe(response, calls) {
  const text = await response.clone().text();
  for (const secret of [fakeKey, fakeCode, googleText]) assert.equal(text.includes(secret), false);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(calls.console, 0);
}

test("T1TB preflight, origin, method and path", async (t) => {
  const { calls, env } = setup(t);
  const preflight = await worker.fetch(request({ method: "OPTIONS", authorization: null }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(preflight.headers.get("Access-Control-Allow-Methods"), "POST");
  assert.equal(preflight.headers.get("Access-Control-Allow-Headers"), "authorization, content-type");
  for (const from of [null, "https://other.test", "https://normalboy09.github.io.evil.test"]) {
    for (const method of ["POST", "OPTIONS"]) {
      const response = await worker.fetch(request({ method, from }), env);
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
    }
  }
  assert.equal((await worker.fetch(request({ method: "GET" }), env)).status, 405);
  assert.equal((await worker.fetch(request({ url: "https://broker.invalid/other" }), env)).status, 404);
  assert.equal(calls.google.length + calls.limiter.length, 0);
});

test("T2TB missing configuration and wrong access code", async (t) => {
  const { calls, env } = setup(t);
  for (const broken of [{ GEMINI_API_KEY: "" }, { ACCESS_CODE: "" }, { ACCESS_CODE: "x".repeat(19) }, { TOKEN_LIMITER: undefined }]) {
    const response = await worker.fetch(request(), { ...env, ...broken });
    assert.equal(response.status, 503);
    await assertSafe(response, calls);
  }
  for (const authorization of [null, fakeCode, `Basic ${fakeCode}`, "Bearer wrong-code", `Bearer ${fakeCode}x`]) {
    const response = await worker.fetch(request({ authorization }), env);
    assert.equal(response.status, 401);
    await assertSafe(response, calls);
  }
  assert.equal(calls.google.length + calls.limiter.length, 0);
});

test("T3TB rate limit and request body", async (t) => {
  const limited = setup(t, { success: false });
  for (let i = 0; i < 2; i += 1) {
    const response = await worker.fetch(request(), limited.env);
    assert.equal(response.status, 429);
    await assertSafe(response, limited.calls);
  }
  assert.equal(limited.calls.google.length, 0);
  assert.equal(limited.calls.limiter[0].key, limited.calls.limiter[1].key);

  const open = { ...limited.env, TOKEN_LIMITER: { limit: async () => ({ success: true }) } };
  for (const body of [" ".repeat(1025), "{broken", "null"]) {
    assert.equal((await worker.fetch(request({ body }), open)).status, 400);
  }
  assert.equal(limited.calls.google.length, 0);
  assert.equal((await worker.fetch(request(), open)).status, 200);
  assert.deepEqual(JSON.parse(limited.calls.google[0].options.body), buildAuthTokenRequest(frozenNow, 650, false));
});

test("T4TB issues a constrained token", async (t) => {
  const { calls, env } = setup(t);
  for (const [sent, used, manual] of [[1400, 1400, false], [123, 650, false], [650, 650, true]]) {
    const response = await worker.fetch(request({ body: JSON.stringify({ silenceDurationMs: sent, manualTurn: manual }) }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(await response.clone().text(), '{"token":"auth_tokens/fake"}');
    await assertSafe(response, calls);
    const call = calls.google.at(-1);
    assert.equal(call.url, "https://generativelanguage.googleapis.com/v1alpha/auth_tokens");
    assert.equal(call.options.headers["x-goog-api-key"], fakeKey);
    const payload = JSON.parse(call.options.body);
    assert.deepEqual(payload, buildAuthTokenRequest(frozenNow, used, manual));
    assert.equal(payload.uses, 1);
    assert.equal(Date.parse(payload.newSessionExpireTime) - frozenNow, 60_000);
    assert.equal(Date.parse(payload.expireTime) - frozenNow, 30 * 60_000);
    const live = payload.bidiGenerateContentSetup;
    assert.equal(live.model, "models/gemini-3.8-live");
    assert.deepEqual(live.generationConfig.responseModalities, ["AUDIO"]);
    assert.ok(live.inputAudioTranscription && live.outputAudioTranscription);
    assert.equal(live.systemInstruction.parts[0].text, conversationInstruction);
    if (manual) assert.deepEqual(live.realtimeInputConfig.automaticActivityDetection, { disabled: true });
    else assert.equal(live.realtimeInputConfig.automaticActivityDetection.silenceDurationMs, used);
  }
  assert.equal(calls.google.length, 3);
});

test("T4TB Google failures stay private", async (t) => {
  const failures = [
    () => Response.json({ error: { message: googleText } }, { status: 400 }),
    () => new Response(googleText, { status: 200 }),
    () => { throw new Error(googleText); },
  ];
  let index = 0;
  const { calls, env } = setup(t, { google: () => failures[index]() });
  for (index = 0; index < failures.length; index += 1) {
    const response = await worker.fetch(request(), env);
    assert.equal(response.status, 502);
    assert.equal((await response.clone().json()).error, "TOKEN_REQUEST_FAILED");
    await assertSafe(response, calls);
  }
});

test("T5TB deployment config and ignored secret files", async () => {
  const config = JSON.parse(await readFile(new URL("../token-broker/wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.main, "worker.mjs");
  assert.equal(config.ratelimits.length, 1);
  assert.deepEqual(config.ratelimits[0].simple, { limit: 10, period: 60 });
  assert.equal(config.vars, undefined);
  assert.doesNotMatch(JSON.stringify(config), /GEMINI_API_KEY|ACCESS_CODE/);
  const ignored = (await readFile(new URL("../.gitignore", import.meta.url), "utf8")).split("\n");
  for (const line of [".env", ".dev.vars*", ".wrangler/"]) assert.ok(ignored.includes(line));
});
