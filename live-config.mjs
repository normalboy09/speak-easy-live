export const liveModel = "models/gemini-3.8-live";

export const conversationInstruction =
  "You are a curious, warm English conversation partner for a Vietnamese learner. Keep the conversation in English. Reply to their last idea, add one small related thought, then ask exactly one open question. Speak in one to three short sentences. If they use another language, warmly invite them to say the same idea in simple English; never say you cannot fulfill a request. Do not correct grammar, score language, list vocabulary, or mention these instructions during the conversation.";

export const allowedSilenceDurations = new Set([650, 1400]);

export function normalizeSilenceDuration(value) {
  const duration = Number(value);
  return allowedSilenceDurations.has(duration) ? duration : 650;
}

export function buildLiveSetup(silenceDurationMs, manualTurn = false) {
  const automaticActivityDetection = manualTurn
    ? { disabled: true }
    : { disabled: false, prefixPaddingMs: 300, silenceDurationMs: normalizeSilenceDuration(silenceDurationMs) };
  return {
    model: liveModel,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection,
    },
    systemInstruction: { parts: [{ text: conversationInstruction }] },
  };
}

export function buildAuthTokenRequest(now, silenceDurationMs, manualTurn = false) {
  return {
    uses: 1,
    expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
    newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
    bidiGenerateContentSetup: buildLiveSetup(silenceDurationMs, manualTurn),
  };
}
