import { SilenceTimer, decodeLiveMessage, latencyMs, setState, silencePrompt, summary } from "./logic.mjs";
import { buildAuthTokenRequest } from "./live-config-core.mjs";

const dom = {
  start: document.querySelector("#start-button"), stop: document.querySelector("#stop-button"), think: document.querySelector("#think-button"), manualEnd: document.querySelector("#manual-end-button"), vadLabel: document.querySelector("#vad-label"),
  stateDot: document.querySelector("#state-dot"), stateText: document.querySelector("#state-text"), detail: document.querySelector("#status-detail"),
  transcript: document.querySelector("#transcript"), responseLatency: document.querySelector("#response-latency"),
  accessField: document.querySelector("#access-code-field"), accessCode: document.querySelector("#access-code"),
  audioLatency: document.querySelector("#audio-latency"), sample: document.querySelector("#sample-summary"), silenceNote: document.querySelector("#silence-note"),
};
// Public address of the Cloudflare Worker (token-broker/). It is not a secret; the access code and API key never go here.
const tokenBrokerUrl = "https://speak-easy-token-broker.minhnguyendinh86.workers.dev/api/live-token";
const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
const brokerErrors = { 401: "Wrong access code.", 429: "Too many requests. Try again in a minute.", 502: "Gemini could not issue a session token.", 503: "The token server is not configured." };
dom.accessField.hidden = isLocal;

let state = "idle";
let socket; let stream; let audioContext; let processor; let source; let activeTurn; let lastSpeechTimer; let nextAudioTime = 0; let clientActivityOpen = false; let sessionUsesManualTurn = false;
const playing = new Set(); const audioSamples = []; let modelTurnComplete = false;
const silenceTimer = new SilenceTimer(sendNudge, 8000);

function pace() { return document.querySelector("input[name='pace']:checked").value === "fast" ? 650 : 1400; }
function manualTurn() { return document.querySelector("input[name='turn-mode']:checked").value === "manual"; }
function nudgeVariant() { return document.querySelector("input[name='nudge']:checked").value; }
function sendTextTurn(text) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } })); }
function beginManualTurn() { if (!sessionUsesManualTurn || clientActivityOpen || socket?.readyState !== WebSocket.OPEN) return; socket.send(JSON.stringify({ realtimeInput: { activityStart: {} } })); clientActivityOpen = true; setUiState("listening", "Your turn. Speak, then click “I'm done speaking.”"); }
function setUiState(next, detail) {
  state = setState(state, next); const active = ["connecting", "listening", "speaking"].includes(next);
  dom.stateDot.className = `status-dot ${next === "stopped" ? "" : active ? "active" : ""}`;
  dom.stateText.textContent = ({ idle: "Ready when you are", connecting: "Connecting safely", listening: "Listening", speaking: "Your partner is speaking", thinkingPaused: "Taking a thinking pause", stopped: "Session ended" })[next];
  dom.detail.textContent = detail; dom.start.disabled = active || next === "thinkingPaused"; dom.stop.disabled = !active && next !== "thinkingPaused"; dom.think.disabled = !(next === "listening" || next === "thinkingPaused"); dom.manualEnd.disabled = !(sessionUsesManualTurn && clientActivityOpen && next === "listening");
}
function showError(message) { state = "idle"; dom.stateDot.className = "status-dot error"; dom.stateText.textContent = "Could not start"; dom.detail.textContent = message; dom.start.disabled = false; dom.stop.disabled = true; dom.think.disabled = true; }
function addTurn(who, text) { if (!text?.trim()) return; const empty = dom.transcript.querySelector(".empty-state"); if (empty) empty.remove(); const wrap = document.createElement("div"); wrap.className = `turn ${who}`; const label = document.createElement("span"); label.textContent = who === "user" ? "You" : "Conversation partner"; const line = document.createElement("p"); line.textContent = text.trim(); wrap.append(label, line); dom.transcript.append(wrap); dom.transcript.scrollTop = dom.transcript.scrollHeight; }
function format(ms) { return ms == null ? "—" : `${Math.round(ms)} ms`; }
function updateMetrics() { const values = latencyMs(activeTurn || {}); dom.responseLatency.textContent = format(values.response); dom.audioLatency.textContent = format(values.audio); const result = summary(audioSamples); dom.sample.textContent = result.enough ? `${Math.round(result.p50)} / ${Math.round(result.p95)} ms` : `${audioSamples.length}/10 turns`; }
function base64FromBytes(bytes) { let output = ""; const step = 0x8000; for (let i = 0; i < bytes.length; i += step) output += String.fromCharCode(...bytes.subarray(i, i + step)); return btoa(output); }
function bytesFromBase64(value) { const binary = atob(value); const out = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i); return out; }
function pcm16(floatData, sourceRate) { const targetLength = Math.round(floatData.length * 16000 / sourceRate); const out = new Int16Array(targetLength); for (let i = 0; i < targetLength; i += 1) { const start = Math.floor(i * sourceRate / 16000); const end = Math.min(floatData.length, Math.floor((i + 1) * sourceRate / 16000)); let sum = 0; for (let index = start; index < Math.max(start + 1, end); index += 1) sum += floatData[index] || 0; out[i] = Math.max(-1, Math.min(1, sum / Math.max(1, end - start))) * 0x7fff; } return new Uint8Array(out.buffer); }
function observeSpeech(samples) { let energy = 0; for (const sample of samples) energy += sample * sample; energy = Math.sqrt(energy / samples.length); if (energy < 0.016) return; if (!activeTurn || activeTurn.firstAudioMs != null) activeTurn = { id: crypto.randomUUID(), userEndMs: null, firstResponseMs: null, firstAudioMs: null }; if (sessionUsesManualTurn) { silenceTimer.stop(); return; } clearTimeout(lastSpeechTimer); lastSpeechTimer = setTimeout(() => { if (activeTurn && activeTurn.userEndMs == null) { activeTurn.userEndMs = performance.now(); updateMetrics(); } }, pace()); silenceTimer.stop(); if (state !== "listening") setUiState("listening", "Listening. Take your time."); }
async function startMicrophone() { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); audioContext = new AudioContext(); source = audioContext.createMediaStreamSource(stream); processor = audioContext.createScriptProcessor(4096, 1, 1); processor.onaudioprocess = (event) => { const data = event.inputBuffer.getChannelData(0); observeSpeech(data); if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ realtimeInput: { audio: { data: base64FromBytes(pcm16(data, audioContext.sampleRate)), mimeType: "audio/pcm;rate=16000" } } })); }; source.connect(processor); processor.connect(audioContext.destination); }
function queueAudio(base64) { const bytes = bytesFromBase64(base64); const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2)); const buffer = audioContext.createBuffer(1, pcm.length, 24000); const channel = buffer.getChannelData(0); for (let i = 0; i < pcm.length; i += 1) channel[i] = pcm[i] / 0x8000; const node = audioContext.createBufferSource(); node.buffer = buffer; node.connect(audioContext.destination); const startAt = Math.max(audioContext.currentTime + .02, nextAudioTime); nextAudioTime = startAt + buffer.duration; node.onended = () => { playing.delete(node); if (modelTurnComplete && playing.size === 0) finishModelTurn(); }; playing.add(node); node.start(startAt); if (activeTurn && activeTurn.firstAudioMs == null) { activeTurn.firstAudioMs = performance.now(); const result = latencyMs(activeTurn); if (result.audio != null) audioSamples.push(result.audio); updateMetrics(); } if (state !== "speaking") setUiState("speaking", "You can interrupt at any time."); }
function stopPlayback(detail) { for (const node of playing) { try { node.stop(); } catch {} } playing.clear(); nextAudioTime = audioContext?.currentTime || 0; modelTurnComplete = false; if (state !== "stopped") setUiState("listening", detail); }
function finishModelTurn() { modelTurnComplete = false; if (state === "stopped") return; if (sessionUsesManualTurn) { beginManualTurn(); dom.silenceNote.textContent = "Click “I'm done speaking” when you finish your answer."; return; } setUiState("listening", "Listening. Take your time."); silenceTimer.start(); dom.silenceNote.textContent = "The bot will offer a nudge after eight seconds of quiet."; }
async function messageReceived(event) { let message; try { message = await decodeLiveMessage(event.data); } catch { showError("Gemini sent a response the browser could not read."); return; } if (message.setupComplete) { setUiState("listening", "Your conversation partner is joining."); sendTextTurn("Start with one warm, short greeting. Ask one easy open question to begin an English conversation."); return; } const content = message.serverContent; if (!content) return; if (activeTurn && activeTurn.firstResponseMs == null) { activeTurn.firstResponseMs = performance.now(); updateMetrics(); } if (content.interrupted) { stopPlayback("The live session detected your interruption."); return; }
  if (content.inputTranscription?.text) addTurn("user", content.inputTranscription.text);
  if (content.outputTranscription?.text) addTurn("assistant", content.outputTranscription.text);
  for (const part of content.modelTurn?.parts || []) if (part.inlineData?.data) queueAudio(part.inlineData.data);
  if (content.turnComplete) { modelTurnComplete = true; if (playing.size === 0) finishModelTurn(); }
}
function sendNudge() { if (state === "thinkingPaused" || socket?.readyState !== WebSocket.OPEN) return; const variant = nudgeVariant(); sendTextTurn(silencePrompt(variant, "the user's last topic")); dom.silenceNote.textContent = variant === "gentle" ? "A short open question was sent." : "A simpler prompt was sent."; }
function manualEndTurn() { if (!sessionUsesManualTurn || !clientActivityOpen || socket?.readyState !== WebSocket.OPEN) return; socket.send(JSON.stringify({ realtimeInput: { activityEnd: {} } })); clientActivityOpen = false; if (!activeTurn || activeTurn.firstAudioMs != null) activeTurn = { id: crypto.randomUUID(), userEndMs: null, firstResponseMs: null, firstAudioMs: null }; activeTurn.userEndMs = performance.now(); updateMetrics(); setUiState("listening", "Your turn was sent. Your partner is preparing a reply."); }
async function requestLiveToken() {
  const headers = { "Content-Type": "application/json" };
  if (!isLocal) {
    if (!tokenBrokerUrl) throw new Error("Token server URL is not configured.");
    const accessCode = dom.accessCode.value.trim();
    if (!accessCode) throw new Error("Enter the access code first.");
    if (!/^[\x21-\x7e]+$/.test(accessCode)) throw new Error(brokerErrors[401]);
    headers.Authorization = `Bearer ${accessCode}`;
  }
  let response;
  try {
    response = await fetch(isLocal ? "/api/live-token" : tokenBrokerUrl, { method: "POST", headers, body: JSON.stringify({ silenceDurationMs: pace(), manualTurn: sessionUsesManualTurn }) });
  } catch {
    throw new Error(isLocal ? "Cannot reach the local server." : "Cannot reach the token server.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token) {
    if (!isLocal) throw new Error(brokerErrors[response.status] || "The token server rejected the request.");
    throw new Error(data.error === "MISSING_API_KEY" ? "Set GEMINI_API_KEY on the local server, then restart it." : data.detail || "The local server could not create a Gemini session token.");
  }
  return data.token;
}
async function start() { sessionUsesManualTurn = manualTurn(); setUiState("connecting", isLocal ? "Asking the local server for a short-lived session token." : "Asking the token server for a short-lived session token."); try { const token = await requestLiveToken(); const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`; await startMicrophone(); socket = new WebSocket(url); const setup = buildAuthTokenRequest(Date.now(), pace(), sessionUsesManualTurn).bidiGenerateContentSetup; socket.onopen = () => socket.send(JSON.stringify({ setup })); socket.onmessage = messageReceived; socket.onerror = () => showError("The secure live connection failed. Check your network and try again."); socket.onclose = (event) => { if (state !== "stopped" && state !== "idle") { const reason = event.reason ? `: ${event.reason}` : ""; stop(`The live session closed (code ${event.code})${reason}.`); } }; dom.vadLabel.textContent = sessionUsesManualTurn ? "Manual turn" : "Server VAD"; setUiState("listening", sessionUsesManualTurn ? "Speak, then click “I'm done speaking.”" : "Listening. Take your time."); dom.start.textContent = "Speaking now"; } catch (error) { stopMedia(); showError(error.message); } }
function stopMedia() { silenceTimer.stop(); clearTimeout(lastSpeechTimer); clientActivityOpen = false; processor?.disconnect(); source?.disconnect(); stream?.getTracks().forEach((track) => track.stop()); if (audioContext && audioContext.state !== "closed") audioContext.close(); processor = source = stream = audioContext = undefined; }
function stop(detail = "Session ended. Nothing was saved.") { socket?.close(); socket = undefined; stopPlayback(detail); stopMedia(); state = "idle"; setUiState("stopped", detail); dom.start.textContent = "Start speaking ↗"; }
dom.start.addEventListener("click", start); dom.stop.addEventListener("click", () => stop()); dom.think.addEventListener("click", () => { if (state === "thinkingPaused") { silenceTimer.resume(); setUiState("listening", "Take your time. The eight-second timer restarted."); dom.think.textContent = "Give me a moment to think"; } else { silenceTimer.pause(); setUiState("thinkingPaused", "No nudge while you are thinking."); dom.think.textContent = "Resume the conversation"; dom.silenceNote.textContent = "The eight-second timer is paused."; } }); dom.manualEnd.addEventListener("click", manualEndTurn);
document.querySelectorAll("input[name='pace']").forEach((input) => input.addEventListener("change", () => { dom.silenceNote.textContent = `Turn wait set to about ${pace()} ms.`; }));
setUiState("idle", "Use headphones. Your microphone stays on this device.");
