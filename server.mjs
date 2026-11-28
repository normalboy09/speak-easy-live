import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAuthTokenRequest, normalizeSilenceDuration } from "./live-config.mjs";

const host = "127.0.0.1";
const port = Number(process.env.PORT || 8788);
const root = fileURLToPath(new URL(".", import.meta.url));
const publicFiles = new Set(["index.html", "styles.css", "app.js", "logic.mjs", "live-config-core.mjs"]);
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
};

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

async function createEphemeralToken(silenceDurationMs, manualTurn) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const error = new Error("GEMINI_API_KEY is not set in the local server environment.");
    error.code = "MISSING_API_KEY";
    throw error;
  }

  const now = Date.now();
  const response = await fetch("https://generativelanguage.googleapis.com/v1alpha/auth_tokens", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(buildAuthTokenRequest(now, silenceDurationMs, manualTurn)),
  });

  const payload = await response.json();
  if (!response.ok || !payload.name) {
    const error = new Error("Gemini could not issue an ephemeral token.");
    error.code = "TOKEN_REQUEST_FAILED";
    error.detail = payload.error?.message || payload.error?.status || `Gemini returned HTTP ${response.status}.`;
    throw error;
  }
  return payload.name;
}

async function readTokenOptions(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024) throw new Error("Token options are too large.");
  }
  if (!body) return { silenceDurationMs: 650, manualTurn: false };
  try {
    const options = JSON.parse(body);
    return { silenceDurationMs: normalizeSilenceDuration(options.silenceDurationMs), manualTurn: options.manualTurn === true };
  } catch {
    const error = new Error("Token options must be valid JSON.");
    error.code = "INVALID_TOKEN_OPTIONS";
    throw error;
  }
}

async function serveStatic(request, response) {
  const pathName = request.url.split("?")[0];
  const fileName = pathName === "/" ? "index.html" : pathName.slice(1);
  if (!publicFiles.has(fileName)) {
    sendJson(response, 404, { error: "Not found" });
    return;
  }
  const filePath = join(root, fileName);
  try {
    const body = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
      "Cross-Origin-Opener-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(body);
  } catch {
    sendJson(response, 404, { error: "Not found" });
  }
}

createServer(async (request, response) => {
  if (request.method === "POST" && request.url === "/api/live-token") {
    try {
      const { silenceDurationMs, manualTurn } = await readTokenOptions(request);
      const token = await createEphemeralToken(silenceDurationMs, manualTurn);
      sendJson(response, 200, { token });
    } catch (error) {
      const status = error.code === "MISSING_API_KEY" ? 503 : error.code === "INVALID_TOKEN_OPTIONS" ? 400 : 502;
      sendJson(response, status, { error: error.code || "TOKEN_REQUEST_FAILED", message: error.message, detail: error.detail });
    }
    return;
  }
  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Method not allowed" });
    return;
  }
  await serveStatic(request, response);
}).listen(port, host, () => {
  console.log(`English voice POC: http://${host}:${port}`);
});
