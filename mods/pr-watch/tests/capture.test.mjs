import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createdPullRequest, shellCall, queueEntry, parseQueueEntry } from "../logic.js";

const here = dirname(fileURLToPath(import.meta.url));
const modDir = resolve(here, "..");

const call = (command, response) => ({ tool_name: "Bash", tool_input: { command }, tool_response: response });

test("createdPullRequest reads the URL a successful gh pr create printed", () => {
  const ref = createdPullRequest(call("gh pr create --title x --body y", { stdout: "https://github.com/acme/widgets/pull/42\n", stderr: "" }));
  assert.deepEqual(ref, { repo: "acme/widgets", number: 42, key: "acme/widgets#42" });
  assert.equal(createdPullRequest(call("gh pr create", "https://github.com/acme/widgets/pull/7")).number, 7);
});

test("createdPullRequest ignores every other shell call, even one that prints a PR link", () => {
  assert.equal(createdPullRequest(call("echo https://github.com/acme/widgets/pull/42", "https://github.com/acme/widgets/pull/42")), null);
  assert.equal(createdPullRequest(call("gh pr view 42", "https://github.com/acme/widgets/pull/42")), null);
  assert.equal(createdPullRequest(call("gh pr list", "https://github.com/acme/widgets/pull/42")), null);
});

test("createdPullRequest ignores a create that printed no pull request URL", () => {
  assert.equal(createdPullRequest(call("gh pr create", "GraphQL: Something went wrong")), null);
  assert.equal(createdPullRequest(call("gh pr create", "")), null);
  assert.equal(createdPullRequest(call("gh pr create", undefined)), null);
});

test("createdPullRequest ignores gh's 'already exists' answer, which names a PR that was there before", () => {
  const out = 'a pull request for branch "feat/x" into branch "main" already exists:\nhttps://github.com/acme/widgets/pull/9';
  assert.equal(createdPullRequest(call("gh pr create", out)), null);
});

test("createdPullRequest finds the URL in a JSON tool response too", () => {
  const response = { content: [{ type: "text", text: "https://github.com/acme/widgets/pull/5" }] };
  assert.equal(createdPullRequest(call("gh pr create", response)).number, 5);
});

test("shellCall tolerates missing fields", () => {
  assert.deepEqual(shellCall({}), { command: "", output: "" });
  assert.deepEqual(shellCall({ tool_input: { command: "ls" }, tool_response: "ok" }), { command: "ls", output: "ok" });
});

test("a queue entry round-trips through the panel's reader", () => {
  const ref = { repo: "acme/widgets", number: 42, key: "acme/widgets#42" };
  const text = JSON.stringify(queueEntry(ref, "codex", "2026-11-30T12:00:00.000Z"));
  assert.deepEqual(parseQueueEntry(text), { ref: { repo: "acme/widgets", number: 42, key: "acme/widgets#42" }, source: "codex", at: "2026-11-30T12:00:00.000Z" });
});

test("parseQueueEntry rejects anything that is not a pull request URL", () => {
  assert.equal(parseQueueEntry("not json"), null);
  assert.equal(parseQueueEntry(JSON.stringify({ url: "https://example.com/x" })), null);
  assert.equal(parseQueueEntry("{}"), null);
});

test("record.mjs queues a created pull request in the Herdr home, and nothing for other calls", () => {
  const home = mkdtempSync(join(tmpdir(), "prw-home-"));
  const run = (input) => execFileSync("node", [join(modDir, "capture", "record.mjs"), "claude"], {
    input: JSON.stringify(input),
    env: { ...process.env, HERDR_APP_HOME: home },
  });
  run(call("echo hello", "hello"));
  const queue = join(home, "data", "pr-watch", "queue");
  assert.equal(existsSync(queue), false);
  run(call("gh pr create", { stdout: "https://github.com/acme/widgets/pull/42\n" }));
  const [file] = readdirSync(queue);
  const entry = JSON.parse(readFileSync(join(queue, file), "utf8"));
  assert.equal(entry.url, "https://github.com/acme/widgets/pull/42");
  assert.equal(entry.source, "claude");
  assert.ok(!file.startsWith("."));
});

test("record.mjs never fails the agent's call, even on input it cannot read", () => {
  execFileSync("node", [join(modDir, "capture", "record.mjs"), "codex"], { input: "{not json", env: { ...process.env, HERDR_APP_HOME: mkdtempSync(join(tmpdir(), "prw-bad-")) } });
});
