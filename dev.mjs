import { stat } from "node:fs/promises";
import { spawn } from "node:child_process";

const watchedFiles = ["server.mjs", "live-config.mjs"];
let fingerprint = "";
let child;
let restarting = false;

async function currentFingerprint() {
  const entries = await Promise.all(watchedFiles.map(async (file) => {
    const info = await stat(file);
    return `${file}:${info.mtimeMs}:${info.size}`;
  }));
  return entries.join("|");
}

function startServer() {
  child = spawn(process.execPath, ["server.mjs"], { stdio: "inherit", env: process.env });
  child.on("exit", (code) => {
    if (!restarting && code) console.error(`Server stopped with code ${code}.`);
  });
}

async function restartIfChanged() {
  const next = await currentFingerprint();
  if (next === fingerprint || restarting) return;
  fingerprint = next;
  restarting = true;
  console.log("Code changed. Restarting local server…");
  child.once("exit", () => { restarting = false; startServer(); });
  child.kill("SIGTERM");
}

fingerprint = await currentFingerprint();
startServer();
setInterval(() => { restartIfChanged().catch((error) => console.error("Watch error:", error.message)); }, 800);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { child?.kill(signal); process.exit(0); });
