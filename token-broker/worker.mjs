import { buildAuthTokenRequest, normalizeSilenceDuration } from "../live-config-core.mjs";

const allowedOrigin = "https://normalboy09.github.io";
const tokenEndpoint = "https://generativelanguage.googleapis.com/v1alpha/auth_tokens";
const minAccessCodeLength = 20;
const maxBodyLength = 1024;
const corsHeaders = { "Access-Control-Allow-Origin": allowedOrigin, Vary: "Origin" };

function reply(status, value, extraHeaders = corsHeaders) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function sameSecret(left, right) {
  const [a, b] = await Promise.all([digest(left), digest(right)]);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function readTokenOptions(request) {
  const body = await request.text();
  if (body.length > maxBodyLength) throw new Error("Token options are too large.");
  if (!body) return { silenceDurationMs: 650, manualTurn: false };
  const options = JSON.parse(body);
  return { silenceDurationMs: normalizeSilenceDuration(options.silenceDurationMs), manualTurn: options.manualTurn === true };
}

// Nothing here logs, and Google's error text is never forwarded: both could leak details about the key.
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/api/live-token") return reply(404, { error: "NOT_FOUND" }, {});
    if (request.headers.get("Origin") !== allowedOrigin) return reply(403, { error: "FORBIDDEN_ORIGIN" }, {});
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...corsHeaders, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "authorization, content-type" },
      });
    }
    if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });

    const { GEMINI_API_KEY: apiKey, ACCESS_CODE: accessCode, TOKEN_LIMITER: limiter } = env;
    if (!apiKey || !accessCode || accessCode.length < minAccessCodeLength || !limiter) return reply(503, { error: "NOT_CONFIGURED" });

    const authorization = request.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ") || !(await sameSecret(authorization.slice(7), accessCode))) {
      return reply(401, { error: "UNAUTHORIZED" });
    }

    // One shared key, counted only after authentication, so strangers cannot use up the group's allowance.
    const { success } = await limiter.limit({ key: "live-token" });
    if (!success) return reply(429, { error: "RATE_LIMITED" });

    let options;
    try {
      options = await readTokenOptions(request);
    } catch {
      return reply(400, { error: "INVALID_TOKEN_OPTIONS" });
    }

    try {
      const response = await fetch(tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(buildAuthTokenRequest(Date.now(), options.silenceDurationMs, options.manualTurn)),
      });
      const payload = await response.json();
      if (response.ok && payload.name) return reply(200, { token: payload.name });
    } catch {}
    return reply(502, { error: "TOKEN_REQUEST_FAILED" });
  },
};
