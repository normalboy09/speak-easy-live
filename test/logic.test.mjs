import assert from "node:assert/strict";
import test from "node:test";
import { SilenceTimer, STATES, decodeLiveMessage, latencyMs, setState, silencePrompt, summary } from "../logic.mjs";

test("T1EL: only approved states can be entered", () => {
  assert.equal(setState("idle", "connecting"), "connecting");
  assert.throws(() => setState("idle", "unknown"));
  assert.throws(() => setState("stopped", "speaking"));
  assert.deepEqual(STATES, ["idle", "connecting", "listening", "speaking", "thinkingPaused", "stopped"]);
});
test("T3EL and T5EL: variants ask differently", () => {
  assert.match(silencePrompt("gentle"), /open question/i);
  assert.match(silencePrompt("easier"), /sentence starter or an easier question/i);
});
test("T5EL: timer waits exactly eight seconds and respects thinking pause", () => {
  let callback; let scheduledDelay; let clears = 0;
  const clock = { setTimeout: (fn, delay) => { callback = fn; scheduledDelay = delay; return 1; }, clearTimeout: () => { clears += 1; } };
  let calls = 0; const timer = new SilenceTimer(() => { calls += 1; }, 8000, clock);
  timer.start(); assert.equal(scheduledDelay, 8000); assert.equal(calls, 0); // 7.999 seconds has not invoked the clock callback.
  callback(); assert.equal(calls, 1); // At 8 seconds the callback fires once.
  timer.pause(); timer.start(); assert.equal(clears, 1); assert.equal(calls, 1);
});
test("T7EL: latency is non-negative and p50/p95 needs ten turns", () => {
  assert.deepEqual(latencyMs({ userEndMs: 10, firstResponseMs: 14, firstAudioMs: 17 }), { response: 4, audio: 7 });
  assert.equal(summary([1, 2, 3]).enough, false);
  assert.deepEqual(summary([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), { enough: true, p50: 5, p95: 10 });
});
test("Live messages may arrive as text, Blob, or ArrayBuffer", async () => {
  const json = JSON.stringify({ setupComplete: {} });
  assert.deepEqual(await decodeLiveMessage(json), { setupComplete: {} });
  assert.deepEqual(await decodeLiveMessage(new Blob([json])), { setupComplete: {} });
  const bytes = new TextEncoder().encode(json);
  assert.deepEqual(await decodeLiveMessage(bytes.buffer), { setupComplete: {} });
});
