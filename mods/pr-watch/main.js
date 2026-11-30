// PR Watch: a panel that follows GitHub pull requests through `gh`. Each tracked pull request is a row
// with a dot: gray until something needs a look, then red, orange or green (logic.js). Clicking a row
// opens it on GitHub and clears the dot; the checkbox stops tracking it.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, layout, notify, checking, readTextFile, appHome } from "herdr";
import { fetchSnapshot, fetchViewer } from "./github.js";
import { parsePrRef, dotFor, statusLabel, notifyStep, reasonFor, LEVEL, ago, groupRows, parseConfig, pollDue, isShown, hostBlockId, prUrl, notificationTitle, notificationBody } from "./logic.js";

const MOD = "pr-watch";
const TICK_MS = 3000;            // a cheap look at visibility and the poll clock (no gh)
const ITEMS_KEY = "pr-watch.items";
const VIEWER_KEY = "pr-watch.viewer";
const ORANGE = "#f08a24";
const MERGED = "#8957e5";

const message = (e) => String(e?.message || e);

function loadItems() {
  try { const list = JSON.parse(localStorage.getItem(ITEMS_KEY) ?? "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
}
function saveItems(items) {
  try { localStorage.setItem(ITEMS_KEY, JSON.stringify(items)); } catch { /* not kept */ }
}
const storedViewer = () => { try { return localStorage.getItem(VIEWER_KEY); } catch { return null; } };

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
    this.adding = false;
    this.notice = null;
    this.lastPoll = 0;
    this.shown = false;
    this.blockId = null;
    // `herdr-app check` loads the mod once: no gh, no files, no timers there.
    if (checking()) return;
    this.configReady = readTextFile(`${appHome()}/mods/${MOD}/config.json`).then((text) => {
      const r = parseConfig(text);
      this.config = r.config;
      this.configNote = r.problems.length ? `config.json: ${r.problems.join(", ")}, using defaults` : null;
    }).catch(() => {});
    if (!this.viewer) {
      cx.spawn(async (cx) => {
        try { this.viewer = await fetchViewer(); localStorage.setItem(VIEWER_KEY, this.viewer); cx.notify(); } catch { /* the "you" marker waits */ }
      });
    }
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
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
    if (becameShown || this.due()) this.poll(cx);
  }

  due() {
    const ciRunning = this.items.some((i) => i.latest.state === "OPEN" && i.latest.ci === "running");
    return pollDue({ now: Date.now(), last: this.lastPoll, pollMs: this.config.pollMs, ciMs: this.config.ciPollMs, ciRunning });
  }

  // One poll at a time, pull requests one after another. A failed read keeps the last good snapshot.
  poll(cx) {
    if (this.busy) return;
    this.busy = true;
    this.lastPoll = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      await this.configReady;
      for (const key of this.items.map((i) => i.key)) {
        const item = this.items.find((i) => i.key === key);
        if (!item) continue;
        try { this.apply(item, await fetchSnapshot(item.ref)); }
        catch (e) { item.error = message(e); }
      }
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
    this.adding = true; this.notice = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const snap = await fetchSnapshot(ref);
        if (!this.items.some((i) => i.key === ref.key)) {
          this.items.push({ key: ref.key, ref, repo: ref.repo, number: ref.number, baseline: snap, latest: snap, notified: "gray", error: null });
          this.field.set_value("");
        }
      } catch (e) { this.notice = message(e); }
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
        .child(div().id("pr-watch-refresh").w(28).h(26).flex().items_center().justify_center().rounded(6).cursor_pointer().flex_none()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(this.busy ? "Refreshing…" : "Refresh now")
          .on_click((_e, cx) => this.poll(cx))
          .child("⟳")))
      .child(h_flex().flex_none().px(12).py(8).child(h_flex().flex_1().min_w(0).h(28).px(8).items_center().rounded(6).border_1().border_color(t.border)
        .child(Input.new(this.field).h_full().flex_1().min_w(0).text_size(12).text_color(t.foreground))))
      .when(Boolean(this.adding), (el) => el.child(note(t, "Adding…")))
      .when(Boolean(this.notice), (el) => el.child(note(t, this.notice, t.ansi1)))
      .when(Boolean(this.configNote), (el) => el.child(note(t, this.configNote, t.ansi3)))
      .when(failing.length > 0, (el) => el.child(note(t, `Could not refresh ${failing.length}: ${failing[0].error}`, t.ansi3)))
      .child(rows.length === 0
        ? div().flex_1().min_h(0).p(14).text_size(12).text_color(t.dim).child("No pull requests yet. Paste a URL above.")
        : div().flex_1().min_h(0).overflow_y_scrollbar().px(6).py(4).children(rows.map((r) => r.type === "heading" ? heading(t, r) : row(this, t, r.item))));
  }
}

function note(t, text, color) {
  return div().flex_none().px(14).pb(6).text_size(11.5).text_color(color ?? t.dim).child(text);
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
