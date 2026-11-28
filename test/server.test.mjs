import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const fakeSecret = "fake-secret-must-not-be-served";

function send(port, path, method = "GET") {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path, method }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("T7TB local server only serves the web files", async (t) => {
  const copy = await mkdtemp(join(tmpdir(), "speak-easy-server-"));
  for (const name of ["server.mjs", "live-config.mjs", "live-config-core.mjs", "logic.mjs", "app.js", "index.html", "styles.css", "package.json"]) {
    await cp(join(root, name), join(copy, name));
  }
  await cp(join(root, "token-broker"), join(copy, "token-broker"), { recursive: true });
  await mkdir(join(copy, "test"));
  await mkdir(join(copy, ".git"));
  await writeFile(join(copy, ".env"), `GEMINI_API_KEY=${fakeSecret}\n`);
  await writeFile(join(copy, ".git", "config"), fakeSecret);
  await writeFile(join(copy, "config.js"), fakeSecret);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, PORT: String(port) };
  delete env.GEMINI_API_KEY;
  const child = spawn(process.execPath, ["server.mjs"], { cwd: copy, env, stdio: ["ignore", "pipe", "inherit"] });
  t.after(async () => { child.kill(); await rm(copy, { recursive: true, force: true }); });
  await once(child.stdout, "data");

  for (const path of ["/", "/index.html", "/styles.css", "/app.js?v=x", "/logic.mjs", "/live-config-core.mjs"]) {
    assert.equal((await send(port, path)).status, 200, path);
  }
  for (const path of ["/.env", "/.env?x", "/%2eenv", "//.env", "/test/../.env", "/..%2f.env", "/server.mjs", "/live-config.mjs", "/package.json", "/token-broker/worker.mjs", "/.git/config", "/config.js"]) {
    const response = await send(port, path);
    assert.equal(response.status, 404, path);
    assert.equal(response.body.includes(fakeSecret), false, path);
  }
  assert.equal((await send(port, "/api/live-token", "POST")).status, 503);
});
