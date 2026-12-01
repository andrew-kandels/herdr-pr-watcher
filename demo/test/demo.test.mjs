import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildScene, assertDemoHome, patchMain, SCENE } from "../build.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const modDir = join(here, "..", "..", "mods", "pr-watch");
const shimDir = join(here, "..", "shims");
const scene = JSON.parse(readFileSync(SCENE, "utf8"));
const DOTS = new Set(["gray", "red", "orange", "green", "merged"]);

test("the scene builds, and every dot comes out as the scene asks", () => {
  const built = buildScene(scene);
  assert.equal(Object.keys(built.snapshots).length, scene.items.length);
  const stored = JSON.parse(built.store["pr-watch.items"]);
  assert.equal(stored.length, scene.items.length);
});

test("the scene's dots, keys and labels are well formed", () => {
  const keys = new Set();
  for (const item of scene.items) {
    assert.ok(DOTS.has(item.dot), `unknown dot ${item.dot} on ${item.repo} #${item.number}`);
    const key = `${item.repo}#${item.number}`.toLowerCase();
    assert.ok(!keys.has(key), `duplicate ${key}`);
    keys.add(key);
    for (const label of item.labels ?? []) assert.ok(label.text.length <= 20, `label too long: ${label.text}`);
  }
  for (const shot of scene.shots) assert.ok(/^[a-z-]+$/.test(shot.name), `shot name ${shot.name}`);
});

test("auto-open is stored only when asked for", () => {
  assert.equal(buildScene(scene).store["pr-watch.autoOpen"], undefined);
  assert.equal(buildScene(scene, { autoOpen: true }).store["pr-watch.autoOpen"], "1");
});

test("the demo never uses a folder that is, or holds, your real Herdr or home folder", () => {
  const real = join(homedir(), ".config", "herdr-app");
  assert.throws(() => assertDemoHome(real), /real Herdr/);
  assert.throws(() => assertDemoHome(join(real, "data")), /real Herdr/);
  assert.throws(() => assertDemoHome(homedir()), /home folder/);
  assert.throws(() => assertDemoHome(join(homedir(), ".config")), /home folder/);
  assert.throws(() => assertDemoHome("/"), /home folder/);
  assert.equal(assertDemoHome("/tmp/prw-demo"), "/tmp/prw-demo");
});

// The stubs must export every name the mod imports from them, or the demo window fails at load.
function importedFrom(file, module) {
  const text = readFileSync(join(modDir, file), "utf8");
  const pattern = new RegExp(`import\\s*\\{([^}]+)\\}\\s*from\\s*"\\./${module}"`, "g");
  const names = new Set();
  for (const match of text.matchAll(pattern)) for (const name of match[1].split(",")) names.add(name.trim());
  return names;
}

function exportedBy(file) {
  const text = readFileSync(join(file), "utf8");
  const names = new Set();
  for (const match of text.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+(\w+)/g)) names.add(match[1]);
  for (const match of text.matchAll(/export\s*\{([^}]+)\}/g)) for (const name of match[1].split(",")) names.add(name.trim());
  return names;
}

test("the github stub exports what main.js imports from github.js", () => {
  const exports = exportedBy(join(shimDir, "github.js"));
  for (const name of importedFrom("main.js", "github")) assert.ok(exports.has(name), `github stub is missing ${name}`);
});

test("the agents stub exports what main.js imports from agents.js", () => {
  const exports = exportedBy(join(shimDir, "agents.js"));
  for (const name of importedFrom("main.js", "agents")) assert.ok(exports.has(name), `agents stub is missing ${name}`);
});

test("the label-form patch applies to the real main.js, and fails loudly when main.js changes", () => {
  const main = readFileSync(join(modDir, "main.js"), "utf8");
  const shot = scene.shots.find((x) => x.labelForm);
  const patched = patchMain(main, scene, shot.labelForm);
  assert.match(patched, /demoText/);
  assert.throws(() => patchMain(main.replace("this.watchQueue(cx);", "this.watchQueue2(cx);"), scene, shot.labelForm), /main\.js changed/);
  assert.throws(() => patchMain(main, scene, { item: "nobody/none#1", text: "x", color: "red" }), /not in the scene/);
  assert.throws(() => patchMain(main, scene, { item: shot.labelForm.item, text: "x", color: "chartreuse" }), /unknown label color/);
});

test("every shot uses a crop the screenshot script understands", () => {
  for (const shot of scene.shots) {
    assert.ok(shot.crop === undefined || shot.crop === "center", `crop ${shot.crop} on ${shot.name}`);
  }
});
