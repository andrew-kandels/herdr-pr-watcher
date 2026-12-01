#!/usr/bin/env node
// Takes the README screenshots from the demo window, cropped to the PR Watcher panel.
//
//   node demo/shoot.mjs               every shot listed in demo/demo.json
//   node demo/shoot.mjs panel         one shot by name
//
// Output goes to docs/screenshots/<name>.png. Each shot rebuilds the demo, so the window always shows
// the scene in demo.json. The demo window is closed at the end.
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { SCENE, DEFAULT_HOME, assertDemoHome, stopDemo, demoStatus } from "./build.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "..", "docs", "screenshots");
const PANEL_WIDTH = 340;
const BUILD = join(here, "build.mjs");

const scene = JSON.parse(readFileSync(SCENE, "utf8"));
const home = assertDemoHome(process.env.PRW_DEMO_HOME ?? DEFAULT_HOME);
const wanted = process.argv.slice(2);
const shots = scene.shots.filter((s) => wanted.length === 0 || wanted.includes(s.name));
if (shots.length === 0) {
  console.error(`no shots match ${wanted.join(", ")}; the scene lists ${scene.shots.map((s) => s.name).join(", ")}`);
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
try {
  for (const shot of shots) {
    const args = [BUILD, "--home", home, ...(shot.autoOpen ? ["--auto-open"] : [])];
    execFileSync("node", args, { stdio: "inherit" });
    const status = demoStatus(home);
    if (!status || status.layout !== "demo") throw new Error(`the demo window is not showing the demo layout (${shot.name})`);

    const raw = join(tmpdir(), `prw-${shot.name}.png`);
    execFileSync("herdr-app", ["shot", raw], { env: { ...process.env, HERDR_APP_HOME: home }, stdio: "ignore" });
    const height = execFileSync("magick", ["identify", "-format", "%h", raw], { encoding: "utf8" }).trim();
    const out = join(OUT, `${shot.name}.png`);
    execFileSync("magick", [raw, "-crop", `${PANEL_WIDTH}x${height}+0+0`, "+repage", out]);
    console.log(`wrote ${out}`);
  }
} finally {
  const closed = stopDemo(home);
  console.log(`closed ${closed} demo process(es)`);
}
