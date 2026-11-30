// Turns on and off PR Watch's auto-add hooks in each agent's own config. The JSON edits are pure; the file
// access is passed in as `io` (see main.js for Herdr's, and tests/agents.test.mjs for a temporary folder).
// Every change backs up the file first, keeps the entries that were already there, and is found again by
// the capture script's path, so Disable removes only what Enable added.

export const MARK = "pr-watch/capture/";
export const PLUGIN_NAME = "pr-watch-capture.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

const isOurs = (hook) => typeof hook?.command === "string" && hook.command.includes(MARK);
const hasOurs = (group) => (group?.hooks ?? []).some(isOurs);

export function hasEntry(settings) {
  return (settings?.hooks?.PostToolUse ?? []).some(hasOurs);
}

// Adds one PostToolUse entry for Bash that runs `command`. Adding it twice changes nothing.
export function withEntry(settings, command) {
  const next = clone(settings ?? {});
  next.hooks = next.hooks ?? {};
  const groups = next.hooks.PostToolUse ?? [];
  if (groups.some(hasOurs)) return next;
  next.hooks.PostToolUse = [...groups, { matcher: "Bash", hooks: [{ type: "command", command, timeout: 10 }] }];
  return next;
}

// Removes our hook. A group that held only our hook goes, and so does an event left with no groups.
export function withoutEntry(settings) {
  if (!settings?.hooks?.PostToolUse) return settings;
  const next = clone(settings);
  const groups = next.hooks.PostToolUse.flatMap((group) => {
    if (!hasOurs(group)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    return hooks.length ? [{ ...group, hooks }] : [];
  });
  if (groups.length) next.hooks.PostToolUse = groups;
  else delete next.hooks.PostToolUse;
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

const quote = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

// The command an agent runs for each shell call: Node, the capture script, and the agent's name.
export const hookCommand = (node, record, source) => `${quote(node)} ${quote(record)} ${source}`;

export const AGENTS = [
  { id: "claude", label: "Claude Code", dir: (home) => `${home}/.claude`, file: (home) => `${home}/.claude/settings.json`, kind: "json" },
  { id: "codex", label: "Codex", dir: (home) => `${home}/.codex`, file: (home) => `${home}/.codex/hooks.json`, kind: "json" },
  { id: "opencode", label: "OpenCode", dir: (home) => `${home}/.config/opencode`, file: (home) => `${home}/.config/opencode/plugins/${PLUGIN_NAME}`, kind: "plugin" },
];

// "missing" (the agent has no config folder), "on", or "off".
export async function agentStatus(io, agent, home) {
  if (!(await io.dirExists(agent.dir(home)))) return "missing";
  const text = await io.read(agent.file(home));
  if (text == null) return "off";
  if (agent.kind === "plugin") return text.includes(MARK) ? "on" : "off";
  return hasEntry(parseSettings(text, agent.file(home))) ? "on" : "off";
}

function parseSettings(text, file) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; it was left unchanged`);
  }
}

const stamp = () => `${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${Math.random().toString(36).slice(2, 6)}`;

// Turns auto-add on for one agent. `node` and `record` are absolute paths; `plugin` is the OpenCode plugin's text.
export async function enable(io, agent, { home, node, record, plugin }) {
  const file = agent.file(home);
  const text = await io.read(file);
  if (agent.kind === "plugin") {
    if (text != null && !text.includes(MARK)) throw new Error(`${file} already exists and is not PR Watch's; it was left unchanged`);
    if (text != null) return;
    await io.write(file, plugin, null);
    return;
  }
  const settings = text == null ? {} : parseSettings(text, file);
  if (hasEntry(settings)) return;
  const next = json(withEntry(settings, hookCommand(node, record, agent.id)));
  if (text != null) await io.write(`${file}.bak-prwatch-${stamp()}`, text, null);
  await io.write(file, next, text);
}

// Turns auto-add off for one agent, keeping a backup of the file as it was.
export async function disable(io, agent, { home }) {
  const file = agent.file(home);
  const text = await io.read(file);
  if (text == null) return;
  if (agent.kind === "plugin") {
    if (!text.includes(MARK)) return;
    await io.write(`${file}.bak-prwatch-${stamp()}`, text, null);
    await io.remove(file);
    return;
  }
  const settings = parseSettings(text, file);
  if (!hasEntry(settings)) return;
  const next = json(withoutEntry(settings));
  await io.write(`${file}.bak-prwatch-${stamp()}`, text, null);
  await io.write(file, next, text);
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
