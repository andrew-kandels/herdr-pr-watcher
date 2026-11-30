import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MARK, hasEntry, withEntry, withoutEntry, hookCommand, agentStatus, enable, disable, AGENTS } from "../agents.js";

// Herdr's own settings, as Herdr writes them, and a Codex hooks.json with Herdr's SessionStart entry.
const claudeSettings = {
  hooks: {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "bash '/home/me/.claude/hooks/engineering-dbt.sh'", timeout: 10 }] }],
    SessionStart: [{ matcher: "^(startup|resume)$", hooks: [{ type: "command", command: "bash '/home/me/.claude/hooks/herdr-agent-state.sh' session", timeout: 10 }] }],
  },
  model: "sonnet",
};
const codexHooks = {
  hooks: {
    SessionStart: [{ hooks: [{ command: "bash '/home/me/.codex/herdr-agent-state.sh' session", timeout: 10, type: "command" }] }],
  },
};
const NODE = "/usr/bin/node";
const RECORD = "/home/me/.config/herdr-app/mods/pr-watch/capture/record.mjs";
const PLUGIN = "// installed by PR Watch: pr-watch/capture/opencode-plugin.js\nexport default {};\n";

// A temporary home with the agents' folders, and the file access the installer needs.
function fixtureHome({ claude = true, codex = true, opencode = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), "prw-agents-"));
  if (claude) { mkdirSync(join(home, ".claude")); writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify(claudeSettings, null, 2) + "\n"); }
  if (codex) { mkdirSync(join(home, ".codex")); writeFileSync(join(home, ".codex", "hooks.json"), JSON.stringify(codexHooks, null, 2) + "\n"); }
  if (opencode) mkdirSync(join(home, ".config", "opencode", "plugins"), { recursive: true });
  return home;
}

const io = {
  dirExists: async (p) => { try { return statSync(p).isDirectory(); } catch { return false; } },
  read: async (p) => (existsSync(p) ? readFileSync(p, "utf8") : null),
  write: async (p, text, expected) => {
    const now = existsSync(p) ? readFileSync(p, "utf8") : null;
    if (now !== expected) throw new Error(`${p} changed while PR Watch was writing it`);
    writeFileSync(p, text);
  },
  remove: async (p) => rmSync(p),
};

const agent = (id) => AGENTS.find((a) => a.id === id);
const opts = (home) => ({ home, node: NODE, record: RECORD, plugin: PLUGIN });

test("withEntry adds one Bash PostToolUse entry and keeps every existing entry", () => {
  const cmd = hookCommand(NODE, RECORD, "claude");
  const next = withEntry(claudeSettings, cmd);
  assert.deepEqual(next.hooks.PreToolUse, claudeSettings.hooks.PreToolUse);
  assert.deepEqual(next.hooks.SessionStart, claudeSettings.hooks.SessionStart);
  assert.equal(next.model, "sonnet");
  assert.deepEqual(next.hooks.PostToolUse, [{ matcher: "Bash", hooks: [{ type: "command", command: cmd, timeout: 10 }] }]);
  assert.ok(hasEntry(next));
  assert.equal(claudeSettings.hooks.PostToolUse, undefined, "the input is not changed");
});

test("withEntry twice changes nothing", () => {
  const once = withEntry(claudeSettings, hookCommand(NODE, RECORD, "claude"));
  assert.deepEqual(withEntry(once, hookCommand(NODE, RECORD, "claude")), once);
});

test("withoutEntry removes only our hook and returns the settings as they were", () => {
  const added = withEntry(claudeSettings, hookCommand(NODE, RECORD, "claude"));
  assert.deepEqual(withoutEntry(added), claudeSettings);
  assert.equal(hasEntry(withoutEntry(added)), false);
});

test("withoutEntry keeps a group that also holds someone else's hook", () => {
  const shared = structuredClone(claudeSettings);
  shared.hooks.PostToolUse = [{ matcher: "Bash", hooks: [{ type: "command", command: "echo mine", timeout: 5 }, { type: "command", command: hookCommand(NODE, RECORD, "claude") }] }];
  assert.deepEqual(withoutEntry(shared).hooks.PostToolUse, [{ matcher: "Bash", hooks: [{ type: "command", command: "echo mine", timeout: 5 }] }]);
});

test("the marker is in every command the installer writes", () => {
  assert.ok(hookCommand(NODE, RECORD, "codex").includes(MARK));
  assert.equal(hookCommand("/a b/node", "/x'y/record.mjs", "claude"), "'/a b/node' '/x'\\''y/record.mjs' claude");
});

test("status: on after enable, off before, and missing when the agent has no folder", async () => {
  const home = fixtureHome({ claude: true, codex: false, opencode: false });
  assert.equal(await agentStatus(io, agent("claude"), home), "off");
  assert.equal(await agentStatus(io, agent("codex"), home), "missing");
  await enable(io, agent("claude"), opts(home));
  assert.equal(await agentStatus(io, agent("claude"), home), "on");
});

test("enable backs up the file, keeps the other entries, and a second enable is a no-op", async () => {
  const home = fixtureHome();
  const file = join(home, ".claude", "settings.json");
  const before = readFileSync(file, "utf8");
  const backupsIn = () => readdirSync(join(home, ".claude")).filter((f) => f.includes(".bak-prwatch-"));
  await enable(io, agent("claude"), opts(home));
  assert.equal(backupsIn().length, 1);
  assert.equal(readFileSync(join(home, ".claude", backupsIn()[0]), "utf8"), before);
  const once = readFileSync(file, "utf8");
  await enable(io, agent("claude"), opts(home));
  assert.equal(readFileSync(file, "utf8"), once);
  assert.equal(backupsIn().length, 1);
});

test("disable removes exactly what enable added, and leaves a backup", async () => {
  const home = fixtureHome();
  const file = join(home, ".codex", "hooks.json");
  await enable(io, agent("codex"), opts(home));
  await disable(io, agent("codex"), { home });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), codexHooks);
  assert.equal(await agentStatus(io, agent("codex"), home), "off");
});

test("enable writes the OpenCode plugin, and disable removes it", async () => {
  const home = fixtureHome();
  const file = join(home, ".config", "opencode", "plugins", "pr-watch-capture.js");
  await enable(io, agent("opencode"), opts(home));
  assert.equal(readFileSync(file, "utf8"), PLUGIN);
  assert.equal(await agentStatus(io, agent("opencode"), home), "on");
  await disable(io, agent("opencode"), { home });
  assert.equal(existsSync(file), false);
  assert.equal(await agentStatus(io, agent("opencode"), home), "off");
});

test("enable never overwrites a plugin file that is not PR Watch's", async () => {
  const home = fixtureHome();
  const file = join(home, ".config", "opencode", "plugins", "pr-watch-capture.js");
  writeFileSync(file, "export default { mine: true };\n");
  await assert.rejects(enable(io, agent("opencode"), opts(home)), /not PR Watch's/);
  assert.equal(readFileSync(file, "utf8"), "export default { mine: true };\n");
  await disable(io, agent("opencode"), { home });
  assert.equal(existsSync(file), true, "disable leaves a file it did not write");
});

test("invalid JSON is reported and left unchanged", async () => {
  const home = fixtureHome();
  const file = join(home, ".claude", "settings.json");
  writeFileSync(file, "{ broken");
  await assert.rejects(enable(io, agent("claude"), opts(home)), /not valid JSON; it was left unchanged/);
  assert.equal(readFileSync(file, "utf8"), "{ broken");
});

test("an agent with no config folder is not touched", async () => {
  const home = fixtureHome({ claude: false, codex: false, opencode: false });
  assert.equal(await agentStatus(io, agent("claude"), home), "missing");
  await disable(io, agent("claude"), { home });
  assert.equal(existsSync(join(home, ".claude")), false);
});
