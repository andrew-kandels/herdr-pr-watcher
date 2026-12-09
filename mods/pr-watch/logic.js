// Pure logic for PR Watch: references, snapshots, dot colors, notifications, sorting and the layout
// check. No imports, so the Node tests and the Herdr runtime load the same code.

const URL_RE = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i;
const SHORT_RE = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;

// "https://github.com/o/r/pull/12", "o/r#12" -> { repo: "o/r", number: 12, key: "o/r#12" }, or null.
export function parsePrRef(text) {
  const s = String(text ?? "").trim();
  const m = s.match(URL_RE) ?? s.match(SHORT_RE);
  if (!m) return null;
  const number = Number(m[3]);
  if (!Number.isInteger(number) || number < 1) return null;
  const repo = `${m[1]}/${m[2]}`;
  return { repo, number, key: `${repo}#${number}`.toLowerCase() };
}

export const prUrl = (ref) => `https://github.com/${ref.repo}/pull/${ref.number}`;

const FAILED_CHECK = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"]);
const FAILED_STATUS = new Set(["FAILURE", "ERROR"]);
const PENDING_STATUS = new Set(["PENDING", "EXPECTED"]);

// One CheckRun or StatusContext from a commit's rollup, reduced to what matters for the dot.
function contextInfo(c) {
  if (!c) return null;
  const isStatus = c.__typename ? c.__typename === "StatusContext" : "context" in c;
  if (isStatus) return { name: c.context, failed: FAILED_STATUS.has(c.state), pending: PENDING_STATUS.has(c.state), at: c.createdAt ?? "" };
  return { name: c.name, failed: c.status === "COMPLETED" && FAILED_CHECK.has(c.conclusion), pending: c.status !== "COMPLETED", at: c.startedAt ?? "" };
}

// Each check name counts once, by its latest run (a re-run replaces the earlier attempt).
// ci: "failing" when any check failed (failure supersedes), "running" while any is unfinished,
// "passed" once everything has finished without a failure, "none" when there are no checks.
export function ciSummary(contexts) {
  const latest = new Map();
  for (const c of contexts ?? []) {
    const info = contextInfo(c);
    if (!info) continue;
    const seen = latest.get(info.name);
    if (!seen || info.at >= seen.at) latest.set(info.name, info);
  }
  const runs = [...latest.values()];
  const failed = runs.filter((r) => r.failed).map((r) => r.name).sort();
  const pending = runs.filter((r) => r.pending).length;
  const ci = failed.length ? "failing" : pending ? "running" : runs.length ? "passed" : "none";
  return { failed, pending, ci };
}

// The snapshot of one pull request: the fields the dot and the row read. `pr` is GitHub's
// pullRequest node (see github.js); `behind` is how many commits the base has that the branch lacks.
// Bump when the snapshot's counts change meaning: stored baselines from another version are reset once.
export const SNAPSHOT_VERSION = 2;

const isViewer = (login, viewer) => Boolean(viewer) && String(login ?? "").toLowerCase() === String(viewer).toLowerCase();
const fromOthers = (nodes, viewer) => (nodes ?? []).filter((n) => !isViewer(n?.author?.login, viewer));

// The snapshot of one pull request: the fields the dot and the row read. `pr` is GitHub's pullRequest node
// (see github.js); `behind` is how many commits the base has that the branch lacks; `viewer` is your login.
// Your own comments, reviews and review comments are not counted, so they never change the dot.
export function buildSnapshot(pr, behind, viewer = "") {
  const contexts = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  const ci = ciSummary(contexts);
  const threads = (pr.reviewThreads?.nodes ?? [])
    .map((t) => fromOthers(t.comments?.nodes, viewer))
    .filter((list) => list.length > 0);
  return {
    v: SNAPSHOT_VERSION,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state,
    isDraft: Boolean(pr.isDraft),
    reviewDecision: pr.reviewDecision ?? null,
    author: pr.author?.login ?? "ghost",
    base: pr.baseRefName,
    headOid: pr.headRefOid,
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    reviews: fromOthers(pr.reviews?.nodes, viewer).length,
    threads: threads.length,
    inline: threads.reduce((n, list) => n + list.length, 0),
    comments: fromOthers(pr.comments?.nodes, viewer).length,
    failed: ci.failed,
    pending: ci.pending,
    ci: ci.ci,
    behind: Number.isInteger(behind) ? behind : null,
  };
}

// The baseline to compare a new snapshot with: the stored one when it is the current version, otherwise the new
// snapshot (so an upgrade does not compare old counts against new ones, and does not notify).
export function baselineAfterPoll(baseline, snap) {
  return baseline?.v === SNAPSHOT_VERSION ? baseline : snap;
}

// A GraphQL answer from `gh api graphql`: the pull request node, or a readable Error.
export function graphqlPr(json, ref) {
  if (json?.errors?.length) throw new Error(json.errors[0].message);
  const pr = json?.data?.repository?.pullRequest;
  if (!pr) throw new Error(`${ref.repo} #${ref.number} not found, or no access`);
  return pr;
}

export function statusLabel(s) {
  if (s.state === "MERGED") return "Merged";
  if (s.state === "CLOSED") return "Closed";
  if (s.isDraft) return "Draft";
  if (s.reviewDecision === "CHANGES_REQUESTED") return "Changes requested";
  if (s.reviewDecision === "APPROVED") return "Approved";
  return "In review";
}

const ATTENTION_DECISIONS = new Set(["APPROVED", "CHANGES_REQUESTED"]);

// The dot, from the baseline (what the person last saw) and the latest snapshot, highest first:
// red (a check failed that did not fail in the baseline), orange (new reviews, threads, inline or
// conversation comments, or a review decision that now approves or requests changes), green (CI has
// all finished without a failure, or the branch fell further behind its base), otherwise gray.
// Merged and closed pull requests keep their own colors and never need attention.
export function dotFor(baseline, latest) {
  if (latest.state === "MERGED") return "merged";
  if (latest.state === "CLOSED") return "closed";
  if (!baseline) return "gray";
  if (latest.failed.some((name) => !baseline.failed.includes(name))) return "red";
  const commented = latest.reviews > baseline.reviews || latest.threads > baseline.threads
    || latest.inline > baseline.inline || latest.comments > baseline.comments;
  const decided = latest.reviewDecision !== baseline.reviewDecision && ATTENTION_DECISIONS.has(latest.reviewDecision);
  if (commented || decided) return "orange";
  const finishedNow = latest.ci === "passed";
  const finishedBefore = baseline.ci === "passed" && baseline.headOid === latest.headOid;
  if ((finishedNow && !finishedBefore) || (latest.behind ?? 0) > (baseline.behind ?? 0)) return "green";
  return "gray";
}

export const NOTIFY_COLORS = new Set(["red", "orange", "green"]);
export const LEVEL = { red: "error", orange: "warning", green: "success" };

// The notification: the title names the reason; the body names the pull request.
export const notificationTitle = (reason) => `PR Activity: ${reason}`;
export const notificationBody = (repo, number, title) => `${repo} #${number} ${title}`;

// Whether a color change notifies: once per change into red, orange or green. `notified` is the
// color last notified (kept per item, so a restart does not repeat it). Going back to gray lets the
// next change notify again.
export function notifyStep(notified, color) {
  if (!NOTIFY_COLORS.has(color)) return { notify: false, next: color };
  if (color === notified) return { notify: false, next: notified };
  return { notify: true, next: color };
}

// Why the dot changed, for the notification's title.
export function reasonFor(color, baseline, latest) {
  if (color === "red") {
    const fresh = latest.failed.filter((name) => !baseline.failed.includes(name));
    return `CI failed: ${fresh.join(", ")}`;
  }
  if (color === "orange") return "New review or comment";
  if (color === "green") {
    return (latest.behind ?? 0) > (baseline?.behind ?? 0) ? `Branch is behind ${latest.base}` : "CI finished";
  }
  return "";
}

// "now", "5m", "3h", "4d", "2w", "3mo", "1y": how long ago an ISO time was.
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)}m`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)}h`;
  const d = h / 24;
  if (d < 7) return `${Math.floor(d)}d`;
  if (d < 30) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}y`;
}

const byText = (a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase());

// Rows for the list: a heading per repository (owner/repo, with its count), then its pull requests
// by author (case-insensitive), newest activity first within an author. Items: { repo, number, latest }.
export function groupRows(items) {
  const sorted = [...items].sort((a, b) =>
    byText(a.repo, b.repo)
    || byText(a.latest.author, b.latest.author)
    || Date.parse(b.latest.updatedAt) - Date.parse(a.latest.updatedAt)
    || a.number - b.number);
  const counts = new Map();
  for (const it of sorted) counts.set(it.repo, (counts.get(it.repo) ?? 0) + 1);
  const rows = [];
  let repo = null;
  for (const it of sorted) {
    if (it.repo !== repo) { repo = it.repo; rows.push({ type: "heading", repo, count: counts.get(repo) }); }
    rows.push({ type: "item", item: it });
  }
  return rows;
}

const MIN_SECONDS = 15;
export const DEFAULTS = { pollSeconds: 300, ciPollSeconds: 60, notifications: true };

// config.json, read once at start. Returns the values in milliseconds plus one line for each problem.
export function parseConfig(text) {
  const config = { pollMs: DEFAULTS.pollSeconds * 1000, ciPollMs: DEFAULTS.ciPollSeconds * 1000, notifications: DEFAULTS.notifications };
  const problems = [];
  if (text == null || text.trim() === "") return { config, problems };
  let file;
  try { file = JSON.parse(text); } catch { return { config, problems: ["not valid JSON"] }; }
  if (!file || typeof file !== "object" || Array.isArray(file)) return { config, problems: ["expected an object"] };
  for (const [key, value] of Object.entries(file)) {
    if (key.startsWith("_")) continue;
    if (key === "pollSeconds" || key === "ciPollSeconds") {
      if (Number.isFinite(value) && value >= MIN_SECONDS) config[key === "pollSeconds" ? "pollMs" : "ciPollMs"] = value * 1000;
      else problems.push(`${key} must be a number of seconds, at least ${MIN_SECONDS}`);
    } else if (key === "notifications") {
      if (typeof value === "boolean") config.notifications = value;
      else problems.push("notifications must be true or false");
    } else problems.push(`unknown field ${key}`);
  }
  return { config, problems };
}

// When the panel is polled next: every pollMs, every ciMs while a tracked PR has CI running.
export function pollDue({ now, last, pollMs, ciMs, ciRunning }) {
  return now - last >= (ciRunning ? ciMs : pollMs);
}

// Layout check, as in Roundup: the block that hosts this mod (content.mod is the folder name) and
// whether every node above it is shown (no hidden flag, and the stack's active child).
function hostPaths(node, mod, trail = []) {
  if (!node || typeof node !== "object") return [];
  const here = [...trail, node];
  if (node.content?.mod === mod) return [here];
  return (node.children ?? []).flatMap((child) => hostPaths(child, mod, here));
}

const showing = (path) => path.every((node, i) => {
  if (node.hidden) return false;
  const child = path[i + 1];
  if (node.type !== "stack" || !child) return true;
  return (node.active ?? node.children?.[0]?.id) === child.id;
});

// No host block means the layout is not known: counts as shown, so polling is never blocked.
export function isShown(layoutRoot, mod) {
  const paths = hostPaths(layoutRoot, mod);
  return paths.length === 0 || paths.some(showing);
}

// The id of the block that hosts this mod (for the show and hide key and the notification action).
export function hostBlockId(layoutRoot, mod) {
  const paths = hostPaths(layoutRoot, mod);
  return paths.length ? paths[0][paths[0].length - 1].id ?? null : null;
}

// --- Auto-add from agents: the shell call an agent's hook reports, and the pull request it created.

const CREATE_RE = /\bgh\s+pr\s+create\b/;
const PULL_URL_RE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

// The command and output of one shell call, from a hook's input (Claude Code and Codex send tool_input and
// tool_response; the OpenCode plugin sends the same shape).
export function shellCall(input) {
  const command = typeof input?.tool_input?.command === "string" ? input.tool_input.command : "";
  const response = input?.tool_response;
  const output = typeof response === "string" ? response : response == null ? "" : JSON.stringify(response);
  return { command, output };
}

// The pull request a `gh pr create` made, as a reference, or null. An "already exists" answer is not a new
// pull request (gh prints the existing one's URL), so it is ignored.
export function createdPullRequest(input) {
  const { command, output } = shellCall(input);
  if (!CREATE_RE.test(command) || /already exists/i.test(output)) return null;
  const url = output.match(PULL_URL_RE)?.[0];
  return url ? parsePrRef(url) : null;
}

// The file a capture writes to the queue folder, and what the panel reads back from it.
export function queueEntry(ref, source, at) {
  return { url: prUrl(ref), source, at };
}

export function parseQueueEntry(text) {
  try {
    const entry = JSON.parse(text);
    const ref = parsePrRef(entry?.url);
    return ref ? { ref, source: String(entry.source ?? ""), at: String(entry.at ?? "") } : null;
  } catch {
    return null;
  }
}

export const SIGN_IN = "Sign in to GitHub: run `gh auth login` in a terminal, then choose Refresh in the ⋮ menu.";

// What a failed gh call means. gh exits with 4 when nobody is signed in (its stderr then says to run gh auth login).
export function ghProblem(code, stderr = "") {
  if (code === 4 || /gh auth login|GH_TOKEN/.test(stderr)) return { auth: true, message: SIGN_IN };
  return { auth: false, message: String(stderr).trim() || `gh exited with code ${code}` };
}

// Labels on a pull request: up to LABEL_MAX characters, one of a few colors.
export const LABEL_MAX = 20;
export const LABEL_COLORS = [
  { id: "red", hex: "#e5534b" },
  { id: "orange", hex: "#f08a24" },
  { id: "yellow", hex: "#c69026" },
  { id: "green", hex: "#2da44e" },
  { id: "blue", hex: "#388bfd" },
  { id: "purple", hex: "#8957e5" },
  { id: "gray", hex: "#6e7681" },
];
export const colorHex = (id) => LABEL_COLORS.find((c) => c.id === id)?.hex ?? LABEL_COLORS[0].hex;

// The text as it is saved: spaces collapsed and trimmed, at most LABEL_MAX characters.
export const cleanLabelText = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);

// Adds a label unless its text is empty or already on the pull request (ignoring case).
export function addLabel(labels, { text, color }) {
  const list = labels ?? [];
  const clean = cleanLabelText(text);
  if (!clean) return { labels: list, added: false, reason: "empty" };
  if (list.some((l) => l.text.toLowerCase() === clean.toLowerCase())) return { labels: list, added: false, reason: "exists" };
  return { labels: [...list, { text: clean, color: LABEL_COLORS.some((c) => c.id === color) ? color : LABEL_COLORS[0].id }], added: true };
}

export const removeLabel = (labels, index) => (labels ?? []).filter((_, i) => i !== index);

// A pull request URL, including any path, query or #fragment after the number (for example /files).
const PR_URL_IN_TEXT = /https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?:[/?#][\w./?#=&%-]*)?/gi;

// Every pull request in a paste: URLs and owner/repo#n, separated by spaces, new lines or commas, or run
// together. Returns the unique references in order, and the pieces that were not pull requests.
export function parsePrRefs(text) {
  const spaced = String(text ?? "").replace(PR_URL_IN_TEXT, (url) => ` ${url} `);
  const refs = [];
  const invalid = [];
  for (const token of spaced.split(/[\s,]+/).filter(Boolean)) {
    const ref = parsePrRef(token);
    if (!ref) invalid.push(token);
    else if (!refs.some((r) => r.key === ref.key)) refs.push(ref);
  }
  return { refs, invalid };
}

// Splits the references in a paste into the new ones and the ones already tracked (by key).
export function splitTracked(refs, trackedKeys) {
  const fresh = [];
  const already = [];
  for (const ref of refs) (trackedKeys.has(ref.key) ? already : fresh).push(ref);
  return { fresh, already };
}

// The labels already used on tracked pull requests: one per text (ignoring case), most used first, with the
// color it is used with most often.
export function labelUses(items) {
  const byText = new Map();
  for (const item of items ?? []) {
    for (const label of item.labels ?? []) {
      const key = label.text.toLowerCase();
      const entry = byText.get(key) ?? { text: label.text, count: 0, colors: new Map() };
      entry.count += 1;
      entry.colors.set(label.color, (entry.colors.get(label.color) ?? 0) + 1);
      byText.set(key, entry);
    }
  }
  return [...byText.values()]
    .sort((a, b) => b.count - a.count || a.text.toLowerCase().localeCompare(b.text.toLowerCase()))
    .map((e) => ({ text: e.text, color: [...e.colors].sort((x, y) => y[1] - x[1])[0][0] }));
}

// The label library: every label ever added, one per text (ignoring case), with the color it was added with last.
// It outlives the pull requests that use a label, so the pick list keeps it until it is forgotten.
export function rememberLabel(library, { text, color }) {
  const list = library ?? [];
  const clean = cleanLabelText(text);
  if (!clean) return list;
  const entry = { text: clean, color: LABEL_COLORS.some((c) => c.id === color) ? color : LABEL_COLORS[0].id };
  const key = clean.toLowerCase();
  return list.some((l) => l.text.toLowerCase() === key)
    ? list.map((l) => (l.text.toLowerCase() === key ? entry : l))
    : [...list, entry];
}

// Removes a label from the library (ignoring case). Pull requests that already have it keep it.
export function forgetLabel(library, text) {
  const key = cleanLabelText(text).toLowerCase();
  return (library ?? []).filter((l) => l.text.toLowerCase() !== key);
}

// The library entries that contain what is typed (ignoring case), or all of them when nothing is typed, A to Z.
export function matchLabels(library, query) {
  const q = cleanLabelText(query).toLowerCase();
  return (library ?? [])
    .filter((u) => !q || u.text.toLowerCase().includes(q))
    .sort((a, b) => a.text.toLowerCase().localeCompare(b.text.toLowerCase()));
}
