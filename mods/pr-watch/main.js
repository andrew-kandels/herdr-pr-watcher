// PR Watch: a panel that follows GitHub pull requests through `gh`. Each tracked pull request is a row
// with a dot: gray until something needs a look, then red, orange or green (logic.js). Clicking a row
// opens it on GitHub and clears the dot; the checkbox stops tracking it.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, layout, notify, checking, readTextFile, writeTextFile, watchFolder, exec, home, appHome } from "herdr";
import * as fs from "fs/promises";
import { fetchSnapshot, fetchViewer } from "./github.js";
import { parsePrRef, dotFor, statusLabel, notifyStep, reasonFor, LEVEL, ago, groupRows, parseConfig, pollDue, isShown, hostBlockId, prUrl, notificationTitle, notificationBody, parseQueueEntry, SIGN_IN } from "./logic.js";
import { AGENTS, agentStatus, enable, disable } from "./agents.js";

const MOD = "pr-watch";
const TICK_MS = 3000;            // a cheap look at visibility and the poll clock (no gh)
const ITEMS_KEY = "pr-watch.items";
const VIEWER_KEY = "pr-watch.viewer";
const ORANGE = "#f08a24";
const MERGED = "#8957e5";
const queueDir = () => `${appHome()}/data/${MOD}/queue`;
const SOURCE_LABEL = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };

// The agents' config files, through Herdr's file functions (the installer in agents.js writes through this).
const agentsIO = {
  dirExists: async (path) => (await exec("test", ["-d", path])).code === 0,
  read: (path) => readTextFile(path),
  write: (path, text, expected) => writeTextFile(path, text, expected),
  remove: async (path) => {
    const r = await exec("rm", ["-f", path]);
    if (r.code !== 0) throw new Error((r.stderr || "").trim() || `could not remove ${path}`);
  },
};

const message = (e) => String(e?.message || e);
const authFailure = (e) => e?.auth === true;

function loadItems() {
  try { const list = JSON.parse(localStorage.getItem(ITEMS_KEY) ?? "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
}
function saveItems(items) {
  try { localStorage.setItem(ITEMS_KEY, JSON.stringify(items)); } catch { /* not kept */ }
}
const storedViewer = () => { try { return localStorage.getItem(VIEWER_KEY); } catch { return null; } };
const AUTO_OPEN_KEY = "pr-watch.autoOpen";
const storedAutoOpen = () => { try { return localStorage.getItem(AUTO_OPEN_KEY) === "1"; } catch { return false; } };

function dotColor(t, color) {
  if (color === "red") return t.ansi1;
  if (color === "green") return t.ansi2;
  if (color === "orange") return ORANGE;
  if (color === "merged") return MERGED;
  return t.dim;
}

export default class PrWatch extends View {
  init(_props, cx) {
    this.field = InputState.new({ placeholder: "Paste a pull request URL" });
    this.field.on("submit", (_e, cx) => this.add(cx));
    this.items = loadItems();
    this.viewer = storedViewer();
    this.config = parseConfig(null).config;
    this.configNote = null;
    this.configReady = Promise.resolve();
    this.busy = false;
    this.authNeeded = false;
    this.adding = false;
    this.notice = null;
    this.lastPoll = 0;
    this.shown = false;
    this.blockId = null;
    this.info = null;
    this.autoStatus = {};
    this.autoOpen = storedAutoOpen();
    this.autoBusy = null;
    this.autoNote = null;
    this.nodePath = null;
    // `herdr-app check` loads the mod once: no gh, no files, no timers there.
    if (checking()) return;
    this.configReady = readTextFile(`${appHome()}/mods/${MOD}/config.json`).then((text) => {
      const r = parseConfig(text);
      this.config = r.config;
      this.configNote = r.problems.length ? `config.json: ${r.problems.join(", ")}, using defaults` : null;
    }).catch(() => {});
    if (!this.viewer) {
      cx.spawn(async (cx) => {
        try { this.viewer = await fetchViewer(); this.authNeeded = false; localStorage.setItem(VIEWER_KEY, this.viewer); cx.notify(); }
        catch (e) { if (authFailure(e)) this.needSignIn(cx); }
      });
    }
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
    this.refreshAuto(cx);
    this.watchQueue(cx);
  }

  // Pull requests that an agent's hook queued (see capture/record.mjs). Event-driven: the folder is watched,
  // not polled. The queue is read once first, for entries written while the panel was not running.
  watchQueue(cx) {
    cx.spawn(async (cx) => {
      await fs.mkdir(queueDir(), { recursive: true }).catch(() => {});
      for (;;) {
        await this.drainQueue(cx);
        try { await watchFolder(queueDir()); }
        catch (e) { this.notice = `Agent auto-add stopped: ${message(e)}`; cx.notify(); return; }
      }
    });
  }

  async drainQueue(cx) {
    let names;
    try { names = (await fs.readdir(queueDir())).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort(); }
    catch { return; }
    for (const name of names) {
      const path = `${queueDir()}/${name}`;
      let text;
      try { text = await readTextFile(path); } catch { continue; }
      if (text == null) continue;
      await exec("rm", ["-f", path]).catch(() => {});
      const entry = parseQueueEntry(text);
      if (!entry) { this.notice = `Ignored a queued entry that was not a pull request (${name})`; cx.notify(); continue; }
      await this.trackFromAgent(entry, cx);
    }
  }

  async trackFromAgent({ ref, source }, cx) {
    const label = SOURCE_LABEL[source] ?? source;
    try {
      if (await this.track(ref)) { this.info = `Added ${ref.repo} #${ref.number} from ${label}`; this.notice = null; }
    } catch (e) {
      this.notice = authFailure(e) ? SIGN_IN : `Could not add ${ref.repo} #${ref.number} from ${label}: ${message(e)}`;
      if (authFailure(e)) this.needSignIn(cx);
    }
    saveItems(this.items);
    cx.notify();
  }

  // Reads the snapshot and adds the pull request, unless it is already tracked. Resolves true when it was added.
  async track(ref) {
    if (this.items.some((i) => i.key === ref.key)) return false;
    const snap = await fetchSnapshot(ref);
    if (this.items.some((i) => i.key === ref.key)) return false;
    this.items.push({ key: ref.key, ref, repo: ref.repo, number: ref.number, baseline: snap, latest: snap, notified: "gray", error: null });
    this.authNeeded = false;
    return true;
  }

  // The status of each agent's auto-add, from its files (on start, on show, and after a change).
  refreshAuto(cx) {
    cx.spawn(async (cx) => {
      const next = {};
      try {
        for (const agent of AGENTS) next[agent.id] = await agentStatus(agentsIO, agent, home());
        this.autoStatus = next;
      } catch (e) { this.autoNote = message(e); }
      cx.notify();
    });
  }

  // Sign-in is needed: say so in the panel, and once as a toast (not again until a gh call works).
  needSignIn(cx) {
    if (this.authNeeded) return;
    this.authNeeded = true;
    notify({ title: "PR Watcher", body: "Sign in to GitHub to use PR Watcher: run `gh auth login` in a terminal.", level: "warning" });
    cx.notify();
  }

  // The gear: opens or closes the auto-add section. Opening it re-reads each agent's status.
  toggleAutoSection(cx) {
    this.autoOpen = !this.autoOpen;
    try { localStorage.setItem(AUTO_OPEN_KEY, this.autoOpen ? "1" : "0"); } catch { /* not kept */ }
    if (this.autoOpen) this.refreshAuto(cx);
    cx.notify();
  }

  // Enable or Disable for one agent. Enabling reads Node's path once (the hooks run it by that path).
  toggleAuto(agent, cx) {
    if (this.autoBusy) return;
    this.autoBusy = agent.id; this.autoNote = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const at = home();
        if (this.autoStatus[agent.id] === "on") await disable(agentsIO, agent, { home: at });
        else {
          if (!this.nodePath) {
            const r = await exec("node", ["-p", "process.execPath"]);
            if (r.code !== 0) throw new Error("Node.js was not found, so the hooks cannot run");
            this.nodePath = r.stdout.trim();
          }
          const plugin = agent.kind === "plugin" ? await readTextFile(`${appHome()}/mods/${MOD}/capture/opencode-plugin.js`) : null;
          if (agent.kind === "plugin" && plugin == null) throw new Error("the capture files are missing from the mod folder");
          await enable(agentsIO, agent, { home: at, node: this.nodePath, record: `${appHome()}/mods/${MOD}/capture/record.mjs`, plugin });
        }
      } catch (e) { this.autoNote = message(e); }
      this.autoBusy = null;
      this.refreshAuto(cx);
      cx.notify();
    });
  }

  // Polls only while the panel is on screen: once when it is shown (or first starts), then on the
  // poll clock. Hidden: no gh at all.
  tick(cx) {
    const layoutTree = layout();
    const shown = isShown(layoutTree, MOD);
    this.blockId = hostBlockId(layoutTree, MOD);
    const becameShown = shown && !this.shown;
    this.shown = shown;
    if (!shown) return;
    if (becameShown) this.refreshAuto(cx);
    if (becameShown || this.due()) this.poll(cx);
  }

  due() {
    const ciRunning = this.items.some((i) => i.latest.state === "OPEN" && i.latest.ci === "running");
    return pollDue({ now: Date.now(), last: this.lastPoll, pollMs: this.config.pollMs, ciMs: this.config.ciPollMs, ciRunning });
  }

  // The refresh button: checks every tracked PR now, or says why there is nothing to check.
  reload(cx) {
    if (this.items.length === 0) {
      notify({ title: "PR Watcher", body: "No pull requests to refresh yet. Paste a pull request URL first.", level: "info" });
      return;
    }
    this.poll(cx);
  }

  // One poll at a time, pull requests one after another. A failed read keeps the last good snapshot.
  poll(cx) {
    if (this.busy) return;
    this.busy = true;
    this.lastPoll = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      await this.configReady;
      let signIn = false;
      for (const key of this.items.map((i) => i.key)) {
        const item = this.items.find((i) => i.key === key);
        if (!item) continue;
        try { this.apply(item, await fetchSnapshot(item.ref)); }
        catch (e) { item.error = message(e); if (authFailure(e)) signIn = true; }
      }
      if (signIn) this.needSignIn(cx);
      else if (this.items.length) this.authNeeded = false;
      this.busy = false;
      saveItems(this.items);
      cx.notify();
    });
  }

  // Stores the new snapshot and notifies when the dot changes into a new color.
  apply(item, snap) {
    item.latest = snap;
    item.error = null;
    const color = dotFor(item.baseline, snap);
    const step = notifyStep(item.notified, color);
    item.notified = step.next;
    if (!step.notify || !this.config.notifications) return;
    notify({
      title: notificationTitle(reasonFor(color, item.baseline, snap)),
      body: notificationBody(item.repo, item.number, snap.title),
      level: LEVEL[color],
      action: this.blockId ? { name: "layout.show", args: { id: this.blockId } } : undefined,
    });
  }

  add(cx) {
    const ref = parsePrRef(this.field.value());
    if (!ref) { this.notice = "Not a pull request: paste https://github.com/owner/repo/pull/123 or owner/repo#123"; cx.notify(); return; }
    if (this.items.some((i) => i.key === ref.key)) { this.notice = `${ref.repo} #${ref.number} is already tracked`; cx.notify(); return; }
    this.adding = true; this.notice = null; this.info = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (await this.track(ref)) this.field.set_value("");
      } catch (e) {
        this.notice = authFailure(e) ? SIGN_IN : message(e);
        if (authFailure(e)) this.needSignIn(cx);
      }
      this.adding = false;
      saveItems(this.items);
      cx.notify();
    });
  }

  // A click opens the pull request and makes its snapshot the baseline: the dot goes gray.
  open(item, cx) {
    cx.open_url(item.latest.url);
    item.baseline = item.latest;
    item.notified = "gray";
    saveItems(this.items);
    cx.notify();
  }

  stop(item, cx) {
    this.items = this.items.filter((i) => i.key !== item.key);
    saveItems(this.items);
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const rows = groupRows(this.items);
    const failing = this.items.filter((i) => i.error);
    return v_flex().id("pr-watch").size_full().min_h(0).overflow_hidden().rounded(10).border_1().border_color(t.border).bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("PR Watcher"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(this.items.length ? `${this.items.length} tracked` : ""))
        .child(div().id("pr-watch-auto-gear").w(28).h(26).flex().items_center().justify_center().rounded(6).cursor_pointer().flex_none()
          .text_color(Object.values(this.autoStatus ?? {}).includes("on") ? t.accent : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(this.autoOpen ? "Hide agent auto-add" : "Agent auto-add")
          .on_click((_e, cx) => this.toggleAutoSection(cx))
          .child(svg("mods/pr-watch/icons/gear.svg").size(16).flex_none()))
        .child(div().id("pr-watch-refresh").w(28).h(26).flex().items_center().justify_center().rounded(6).cursor_pointer().flex_none()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(this.busy ? "Refreshing…" : "Refresh now")
          .on_click((_e, cx) => this.reload(cx))
          .child(svg("mods/pr-watch/icons/refresh.svg").size(16).flex_none())))
      .child(h_flex().flex_none().px(12).py(8).child(h_flex().flex_1().min_w(0).h(28).px(8).items_center().rounded(6).border_1().border_color(t.border)
        .child(Input.new(this.field).h_full().flex_1().min_w(0).text_size(12).text_color(t.foreground))))
      .when(this.autoOpen, (el) => el.child(autoSection(this, t)))
      .when(this.authNeeded, (el) => el.child(note(t, SIGN_IN, t.ansi3)))
      .when(Boolean(this.adding), (el) => el.child(note(t, "Adding…")))
      .when(Boolean(this.info), (el) => el.child(note(t, this.info)))
      .when(Boolean(this.notice), (el) => el.child(note(t, this.notice, t.ansi1)))
      .when(Boolean(this.configNote), (el) => el.child(note(t, this.configNote, t.ansi3)))
      .when(failing.length > 0 && !this.authNeeded, (el) => el.child(note(t, `Could not refresh ${failing.length}: ${failing[0].error}`, t.ansi3)))
      .child(rows.length === 0
        ? div().flex_1().min_h(0).p(14).text_size(12).text_color(t.dim).child("No pull requests yet. Paste a URL above.")
        : div().flex_1().min_h(0).overflow_y_scrollbar().px(6).py(4).children(rows.map((r) => r.type === "heading" ? heading(t, r) : row(this, t, r.item))));
  }
}

function note(t, text, color) {
  return div().flex_none().px(14).pb(6).text_size(11.5).text_color(color ?? t.dim).child(text);
}

// "Auto-add from agents": one row per agent, with Enable or Disable. Status is read from the agent's files.
function autoSection(p, t) {
  return v_flex().flex_none().px(14).pb(8).gap(4)
    .child(div().text_size(11).font_semibold().text_color(t.dim).child("AUTO-ADD FROM AGENTS"))
    .children(AGENTS.map((agent) => autoRow(p, t, agent)))
    .when(p.autoStatus?.codex === "on", (el) => el.child(div().text_size(11).text_color(t.dim).child("Codex: approve the new hook once in /hooks.")))
    .when(Boolean(p.autoNote), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(p.autoNote)));
}

function autoRow(p, t, agent) {
  const status = p.autoStatus?.[agent.id];
  const busy = p.autoBusy === agent.id;
  const label = busy ? "Working…" : status === "on" ? "On" : status === "missing" ? "Not installed" : status === "off" ? "Off" : "Checking…";
  const action = status === "on" ? "Disable" : "Enable";
  return h_flex().h(24).gap(8).items_center()
    .child(div().w(92).flex_none().text_size(12).child(agent.label))
    .child(div().flex_1().min_w(0).text_size(11.5).text_color(status === "on" ? t.ansi2 : t.dim).child(label))
    .when(status === "on" || status === "off", (el) => el.child(div().id(`pr-watch-auto-${agent.id}`).h(22).px(8).flex().items_center().rounded(6).border_1().border_color(t.border)
      .text_size(11.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { if (!p.autoBusy) p.toggleAuto(agent, cx); })
      .child(action)));
}

function heading(t, r) {
  return h_flex().h(26).flex_none().px(10).pb(4).gap(6).items_end()
    .child(div().text_size(11).font_semibold().text_color(t.dim).child(r.repo))
    .child(div().text_size(11).text_color(t.dim).child(String(r.count)));
}

function row(p, t, item) {
  const s = item.latest;
  const color = dotFor(item.baseline, s);
  const mine = Boolean(p.viewer) && s.author.toLowerCase() === p.viewer.toLowerCase();
  const attention = color === "red" || color === "orange" || color === "green";
  const chipColor = s.state === "MERGED" ? MERGED : s.reviewDecision === "CHANGES_REQUESTED" ? ORANGE : s.reviewDecision === "APPROVED" ? t.ansi2 : t.dim;
  return h_flex().id(`pr-watch-row-${item.key}`).px(6).gap(4).items_center().rounded(7).hover((st) => st.bg(t.hover))
    .child(h_flex().id(`pr-watch-open-${item.key}`).flex_1().min_w(0).px(4).py(6).gap(9).items_center().rounded(7).cursor_pointer()
      .tooltip(prUrl(item.ref))
      .on_click((_e, cx) => p.open(item, cx))
      .child(div().size(8).flex_none().rounded(4).bg(dotColor(t, color)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().child(s.title))
        .child(h_flex().min_w(0).gap(6).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_none().child(`#${item.number}`))
          .child(div().flex_none().truncate().child(mine ? `@${s.author} · you` : `@${s.author}`))
          .child(div().flex_none().child(ago(s.createdAt)))
          .child(div().flex_none().text_color(chipColor).child(statusLabel(s)))
          .when(attention, (el) => el.child(div().flex_none().truncate().child(`last activity ${ago(s.updatedAt)}`))))))
    .child(div().id(`pr-watch-stop-${item.key}`).w(14).h(14).flex_none().flex().items_center().justify_center().rounded(3).border_1().border_color(t.accent)
      .text_size(10).text_color(t.accent).cursor_pointer()
      .tooltip("Stop tracking")
      .on_click((_e, cx) => p.stop(item, cx))
      .child("✓"));
}
