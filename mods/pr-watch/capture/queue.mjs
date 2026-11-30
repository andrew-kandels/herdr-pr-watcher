// Writes one queued pull request for the panel. Shared by the hook script (record.mjs) and the OpenCode plugin,
// so the queue file is the same whichever agent made it. Written under a temporary name and renamed into place,
// so the panel never reads half a file.
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { queueEntry } from "../logic.js";

export function appHome() {
  return process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
}

export function enqueue(ref, source) {
  const dir = join(appHome(), "data", "pr-watch", "queue");
  mkdirSync(dir, { recursive: true });
  const name = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.json`;
  const tmp = join(dir, `.${name}`);
  writeFileSync(tmp, JSON.stringify(queueEntry(ref, source, new Date().toISOString())));
  renameSync(tmp, join(dir, name));
}
