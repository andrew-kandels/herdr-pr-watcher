#!/usr/bin/env node
// PR Watch's capture: run by an agent's shell-call hook (argument: claude or codex). It reads the hook's JSON on
// stdin and, only when the call was a successful `gh pr create`, queues the new pull request for the panel.
// Nothing else from the output is kept, and it never fails the agent's call.
import { readFileSync } from "node:fs";
import { createdPullRequest } from "../logic.js";
import { enqueue } from "./queue.mjs";

try {
  const ref = createdPullRequest(JSON.parse(readFileSync(0, "utf8")));
  if (ref) enqueue(ref, process.argv[2] ?? "unknown");
} catch {
  // A capture that cannot read or write its queue is dropped; the agent's call is never affected.
}
