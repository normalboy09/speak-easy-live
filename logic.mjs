export const STATES = Object.freeze(["idle", "connecting", "listening", "speaking", "thinkingPaused", "stopped"]);

export function setState(current, next) {
  if (!STATES.includes(next)) throw new Error(`Unknown state: ${next}`);
  if (current === "stopped" && next === "speaking") throw new Error("A stopped session cannot speak.");
  return next;
}

export function silencePrompt(variant, topic = "the current topic") {
  if (variant === "gentle") {
    return `Ask one short open question about ${topic}. Do not answer it yourself.`;
  }
  return `Give one short sentence starter or an easier question about ${topic}. Do not add feedback.`;
}

export function latencyMs(turn) {
  return {
    response: turn.firstResponseMs == null || turn.userEndMs == null ? null : Math.max(0, turn.firstResponseMs - turn.userEndMs),
    audio: turn.firstAudioMs == null || turn.userEndMs == null ? null : Math.max(0, turn.firstAudioMs - turn.userEndMs),
  };
}

export async function decodeLiveMessage(data) {
  if (typeof data === "string") return JSON.parse(data);
  if (data instanceof Blob) return JSON.parse(await data.text());
  if (data instanceof ArrayBuffer) return JSON.parse(new TextDecoder().decode(data));
  throw new Error("Gemini returned an unsupported WebSocket frame.");
}

export function summary(samples) {
  if (samples.length < 10) return { enough: false, p50: null, p95: null };
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (fraction) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
  return { enough: true, p50: at(0.5), p95: at(0.95) };
}

export class SilenceTimer {
  constructor(onElapsed, delay = 8000, clock = {
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
  }) {
    this.onElapsed = onElapsed;
    this.delay = delay;
    this.clock = clock;
    this.timer = null;
    this.paused = false;
  }

  start() {
    this.stop();
    if (!this.paused) this.timer = this.clock.setTimeout(() => this.onElapsed(), this.delay);
  }

  pause() {
    this.paused = true;
    this.stop();
  }

  resume() {
    this.paused = false;
    this.start();
  }

  stop() {
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
