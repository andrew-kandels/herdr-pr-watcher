#!/usr/bin/env node
// Builds a demo Herdr home for screenshots, from demo/demo.json. It never touches your real Herdr home:
// the demo gets its own folder (default /tmp/prw-demo) with a copy of the mod, a panel-only layout, a
// saved list of fictional pull requests, and stubs for gh and the agents' config files.
//
//   node demo/build.mjs                  build the demo and open its window
//   node demo/build.mjs --auto-open      same, with the auto-add section open
//   node demo/build.mjs --no-launch      build the files only
//   node demo/build.mjs --stop           close the demo window
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { dotFor } from "../mods/pr-watch/logic.js";

const here = dirname(fileURLToPath(import.meta.url));
const MOD = resolve(here, "..", "mods", "pr-watch");
const SHIMS = join(here, "shims");
export const SCENE = join(here, "demo.json");
export const DEFAULT_HOME = "/tmp/prw-demo";
const REAL_HOME = resolve(homedir(), ".config", "herdr-app");

const ageIso = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();

// Refuses any home that is, or is inside, your real Herdr home or your user folder.
export function assertDemoHome(home) {
  const target = resolve(home);
  const inside = (dir) => {
    const rel = relative(dir, target);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  };
  if (inside(REAL_HOME) || inside(resolve(homedir())) || target === "/") {
    throw new Error(`refusing to use ${target}: it is (or holds) your real Herdr or home folder`);
  }
  if (REAL_HOME.startsWith(target + "/")) {
    throw new Error(`refusing to use ${target}: it contains your real Herdr home`);
  }
  return target;
}

// The baseline (what the person last saw) that makes the dot come out as the scene asks.
function baselineFor(dot, latest, override) {
  if (override) return { ...latest, ...override };
  if (dot === "red") return { ...latest, failed: [], ci: "running", pending: Math.max(1, latest.pending) };
  if (dot === "orange") return { ...latest, comments: Math.max(0, latest.comments - 2) };
  if (dot === "green") return { ...latest, failed: [], ci: "running", pending: 1 };
  return { ...latest };
}

// One scene item to the panel's stored item and its snapshot. Throws when the dot would not come out right.
export function buildItem(raw) {
  const latest = {
    number: raw.number,
    title: raw.title,
    url: `https://github.com/${raw.repo}/pull/${raw.number}`,
    state: raw.state ?? "OPEN",
    isDraft: Boolean(raw.isDraft),
    reviewDecision: raw.reviewDecision ?? null,
    author: raw.author,
    base: "main",
    headOid: `head-${raw.number}`,
    createdAt: ageIso(raw.createdHoursAgo),
    updatedAt: ageIso(raw.updatedHoursAgo),
    reviews: raw.reviews ?? 0,
    threads: raw.threads ?? 0,
    inline: raw.inline ?? 0,
    comments: raw.comments ?? 0,
    failed: raw.failed ?? [],
    pending: raw.pending ?? 0,
    ci: raw.ci ?? "none",
    behind: raw.behind ?? 0,
  };
  const baseline = baselineFor(raw.dot, latest, raw.baseline);
  const got = dotFor(baseline, latest);
  if (got !== raw.dot) throw new Error(`${raw.repo} #${raw.number}: the dot would be ${got}, the scene says ${raw.dot}`);
  const key = `${raw.repo}#${raw.number}`.toLowerCase();
  return {
    snapshot: latest,
    key,
    item: {
      key,
      ref: { repo: raw.repo, number: raw.number, key },
      repo: raw.repo,
      number: raw.number,
      baseline,
      latest,
      // Set to the dot's own color, so the first poll does not send a notification for it.
      notified: raw.dot,
      error: null,
      labels: raw.labels ?? [],
    },
  };
}

export function buildScene(scene, { autoOpen = false } = {}) {
  const built = scene.items.map(buildItem);
  const keys = new Set();
  for (const b of built) {
    if (keys.has(b.key)) throw new Error(`duplicate pull request in the scene: ${b.key}`);
    keys.add(b.key);
  }
  const store = {
    "pr-watch.viewer": scene.viewer,
    "pr-watch.items": JSON.stringify(built.map((b) => b.item)),
  };
  if (autoOpen) store["pr-watch.autoOpen"] = "1";
  return {
    store,
    snapshots: Object.fromEntries(built.map((b) => [b.key, b.snapshot])),
    agentStatus: scene.agents ?? {},
  };
}

const REAL_LAYOUT = {
  id: "root", type: "row", titlebar: "none", background: "canvas", terminal_padding: [0, 0],
  children: [{ id: "prwatch", type: "block", size: { px: 340 }, content: { mod: "pr-watch" } }],
};

export function writeDemo(home, scene, options = {}) {
  const target = assertDemoHome(home);
  const built = buildScene(scene, options);
  rmSync(target, { recursive: true, force: true });
  const mod = join(target, "mods", "pr-watch");
  mkdirSync(join(mod, "icons"), { recursive: true });
  mkdirSync(join(mod, "capture"), { recursive: true });
  mkdirSync(join(target, "layouts"), { recursive: true });
  mkdirSync(join(target, "data", "pr-watch"), { recursive: true });

  for (const file of ["main.js", "logic.js", "mod.json", "package.json"]) copyFileSync(join(MOD, file), join(mod, file));
  copyFileSync(join(MOD, "agents.js"), join(mod, "agents.real.js"));
  copyFileSync(join(SHIMS, "agents.js"), join(mod, "agents.js"));
  copyFileSync(join(SHIMS, "github.js"), join(mod, "github.js"));
  for (const icon of readdirSync(join(MOD, "icons"))) copyFileSync(join(MOD, "icons", icon), join(mod, "icons", icon));
  for (const file of readdirSync(join(MOD, "capture"))) copyFileSync(join(MOD, "capture", file), join(mod, "capture", file));

  writeFileSync(join(mod, "demo-data.js"), [
    `export const VIEWER = ${JSON.stringify(scene.viewer)};`,
    `export const SNAPSHOTS = ${JSON.stringify(built.snapshots, null, 2)};`,
    `export const AGENT_STATUS = ${JSON.stringify(built.agentStatus)};`,
    "",
  ].join("\n"));
  writeFileSync(join(target, "layouts", "demo.json"), JSON.stringify(REAL_LAYOUT, null, 2) + "\n");
  // frame.welcomed: without it Herdr opens its welcome screen over the panel.
  writeFileSync(join(target, "shared.json"), JSON.stringify({ layout: "demo", "frame.welcomed": "finished", "workspace.panels": [] }) + "\n");
  writeFileSync(join(target, "data", "pr-watch", "store.json"), JSON.stringify(built.store, null, 2) + "\n");
  return target;
}

// The demo window's processes: found by the HERDR_APP_HOME they were started with. Nothing else is touched.
export function demoPids(home) {
  const target = resolve(home);
  const pids = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const env = readFileSync(`/proc/${entry}/environ`, "utf8").split("\0");
      if (env.includes(`HERDR_APP_HOME=${target}`)) pids.push(Number(entry));
    } catch { /* the process ended */ }
  }
  return pids;
}

export function stopDemo(home) {
  const pids = demoPids(home);
  for (const pid of pids) {
    try { process.kill(pid); } catch { /* already gone */ }
  }
  return pids.length;
}

export function demoStatus(home) {
  try {
    return JSON.parse(execFileSync("herdr-app", ["status"], {
      env: { ...process.env, HERDR_APP_HOME: resolve(home) }, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"],
    }));
  } catch {
    return null;
  }
}

export async function launchDemo(home, timeoutMs = 40000) {
  const child = spawn("herdr-app", [], {
    env: { ...process.env, HERDR_APP_HOME: resolve(home) }, detached: true, stdio: "ignore",
  });
  child.unref();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 1000));
    const status = demoStatus(home);
    if (status?.layout === "demo" && (status.errors ?? []).length === 0) return status;
  }
  throw new Error("the demo window did not become ready");
}

function parseArgs(argv) {
  const args = { home: DEFAULT_HOME, autoOpen: false, launch: true, stop: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--home") args.home = argv[++i];
    else if (a === "--auto-open") args.autoOpen = true;
    else if (a === "--no-launch") args.launch = false;
    else if (a === "--stop") args.stop = true;
    else throw new Error(`unknown option ${a}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const home = assertDemoHome(args.home);
  if (args.stop) {
    console.log(`stopped ${stopDemo(home)} demo process(es)`);
    return;
  }
  // Stop a running demo first: it keeps its saved state in memory and would write it back over the new files.
  stopDemo(home);
  const scene = JSON.parse(readFileSync(SCENE, "utf8"));
  writeDemo(home, scene, { autoOpen: args.autoOpen });
  console.log(`demo built in ${home} (${scene.items.length} pull requests${args.autoOpen ? ", auto-add open" : ""})`);
  if (args.launch) {
    const status = await launchDemo(home);
    console.log(`demo window ready: layout ${status.layout}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`build failed: ${e.message}`);
    process.exit(1);
  });
}
