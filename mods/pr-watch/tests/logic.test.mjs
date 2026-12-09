import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parsePrRef, prUrl, ciSummary, buildSnapshot, graphqlPr, statusLabel, dotFor, notifyStep, reasonFor,
  ago, groupRows, parseConfig, pollDue, isShown, hostBlockId, notificationTitle, notificationBody, ghProblem, SIGN_IN, buildSnapshot as snapshotOf, baselineAfterPoll, SNAPSHOT_VERSION, LABEL_MAX, LABEL_COLORS, colorHex, cleanLabelText, addLabel, removeLabel, parsePrRefs, splitTracked, labelUses, matchLabels, rememberLabel, forgetLabel,
} from "../logic.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "fixtures", "pr.json"), "utf8"));

const NOW = Date.parse("2026-11-30T12:00:00Z");

// A snapshot with sensible defaults; each test overrides what it changes.
const snap = (over = {}) => ({
  number: 1, title: "t", url: "u", state: "OPEN", isDraft: false, reviewDecision: null, author: "a",
  base: "main", headOid: "h1", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-29T00:00:00Z",
  reviews: 0, threads: 0, inline: 0, comments: 0, failed: [], pending: 0, ci: "passed", behind: 0,
  ...over,
});

const check = (name, status, conclusion, startedAt = "2026-11-29T10:00:00Z") =>
  ({ __typename: "CheckRun", name, status, conclusion, startedAt });

test("parsePrRef reads URLs and owner/repo#number", () => {
  assert.deepEqual(parsePrRef("https://github.com/Acme/Widgets/pull/42"), { repo: "Acme/Widgets", number: 42, key: "acme/widgets#42" });
  assert.equal(parsePrRef("https://github.com/acme/widgets/pull/42/files?x=1#diff").number, 42);
  assert.equal(parsePrRef("github.com/acme/widgets/pull/7/").number, 7);
  assert.equal(parsePrRef("  acme/widgets#9  ").key, "acme/widgets#9");
  assert.equal(parsePrRef("https://github.com/acme/widgets/issues/42"), null);
  assert.equal(parsePrRef("https://example.com/acme/widgets/pull/42"), null);
  assert.equal(parsePrRef("acme/widgets#0"), null);
  assert.equal(parsePrRef("just words"), null);
  assert.equal(parsePrRef(""), null);
});

test("prUrl rebuilds the GitHub page of a reference", () => {
  assert.equal(prUrl({ repo: "acme/widgets", number: 42 }), "https://github.com/acme/widgets/pull/42");
});

test("ciSummary: failure supersedes running, a re-run replaces the earlier attempt", () => {
  assert.deepEqual(ciSummary([check("test", "COMPLETED", "SUCCESS")]), { failed: [], pending: 0, ci: "passed" });
  assert.equal(ciSummary([check("test", "COMPLETED", "SUCCESS"), check("lint", "IN_PROGRESS", null)]).ci, "running");
  const mixed = ciSummary([check("lint", "IN_PROGRESS", null), check("build", "COMPLETED", "FAILURE")]);
  assert.equal(mixed.ci, "failing");
  assert.deepEqual(mixed.failed, ["build"]);
  assert.equal(mixed.pending, 1);
  const rerun = ciSummary([check("build", "COMPLETED", "FAILURE", "2026-11-29T10:00:00Z"), check("build", "COMPLETED", "SUCCESS", "2026-11-29T11:00:00Z")]);
  assert.equal(rerun.ci, "passed");
  assert.deepEqual(rerun.failed, []);
  assert.equal(ciSummary([]).ci, "none");
  assert.equal(ciSummary(null).ci, "none");
});

test("ciSummary reads commit status contexts as well as check runs", () => {
  assert.equal(ciSummary([{ __typename: "StatusContext", context: "ci/legacy", state: "SUCCESS" }]).ci, "passed");
  assert.equal(ciSummary([{ __typename: "StatusContext", context: "ci/legacy", state: "PENDING" }]).ci, "running");
  assert.deepEqual(ciSummary([{ __typename: "StatusContext", context: "ci/legacy", state: "ERROR" }]).failed, ["ci/legacy"]);
  assert.equal(ciSummary([check("skipped", "COMPLETED", "SKIPPED")]).ci, "passed");
  assert.equal(ciSummary([check("timeout", "COMPLETED", "TIMED_OUT")]).ci, "failing");
});

test("buildSnapshot turns the GraphQL node into the fields the dot reads", () => {
  const s = buildSnapshot(graphqlPr({ data: { repository: { pullRequest: fixture } } }, { repo: "acme/widgets", number: 42 }), 2, "akandels");
  assert.equal(s.author, "jonas");
  assert.equal(s.base, "main");
  assert.equal(s.headOid, "abc123");
  assert.equal(s.reviews, 1);
  assert.equal(s.threads, 1);
  assert.equal(s.inline, 2);
  assert.equal(s.comments, 1);
  assert.deepEqual(s.failed, []);
  assert.equal(s.pending, 2);
  assert.equal(s.ci, "running");
  assert.equal(s.behind, 2);
});

test("buildSnapshot tolerates a missing author, rollup and behind count", () => {
  const s = buildSnapshot({ number: 5, state: "OPEN", author: null, commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }, undefined);
  assert.equal(s.author, "ghost");
  assert.equal(s.ci, "none");
  assert.equal(s.behind, null);
  assert.equal(s.reviews, 0);
});

test("graphqlPr reports GraphQL errors and missing pull requests", () => {
  assert.throws(() => graphqlPr({ errors: [{ message: "Could not resolve" }] }, { repo: "a/b", number: 1 }), /Could not resolve/);
  assert.throws(() => graphqlPr({ data: { repository: null } }, { repo: "a/b", number: 1 }), /a\/b #1 not found/);
});

test("statusLabel names the state of a pull request", () => {
  assert.equal(statusLabel(snap({ state: "MERGED" })), "Merged");
  assert.equal(statusLabel(snap({ state: "CLOSED" })), "Closed");
  assert.equal(statusLabel(snap({ isDraft: true, reviewDecision: "APPROVED" })), "Draft");
  assert.equal(statusLabel(snap({ reviewDecision: "CHANGES_REQUESTED" })), "Changes requested");
  assert.equal(statusLabel(snap({ reviewDecision: "APPROVED" })), "Approved");
  assert.equal(statusLabel(snap({ reviewDecision: "REVIEW_REQUIRED" })), "In review");
});

// The dot table: baseline (what was seen) against the latest snapshot.
test("dotFor follows the rules, from the baseline", () => {
  const base = snap();
  const cases = [
    ["nothing changed", base, snap(), "gray"],
    ["no baseline yet", null, snap(), "gray"],
    ["new failing check while others still run", snap({ ci: "running", pending: 2 }), snap({ ci: "failing", failed: ["build"], pending: 1 }), "red"],
    ["failure already seen in the baseline", snap({ ci: "failing", failed: ["build"] }), snap({ ci: "failing", failed: ["build"] }), "gray"],
    ["CI partly finished, no failure", snap({ ci: "running", pending: 3 }), snap({ ci: "running", pending: 1 }), "gray"],
    ["CI all finished and green", snap({ ci: "running", pending: 1 }), snap({ ci: "passed" }), "green"],
    ["green already seen on the same commit", snap({ ci: "passed" }), snap({ ci: "passed" }), "gray"],
    ["green on a new commit", snap({ ci: "passed", headOid: "h1" }), snap({ ci: "passed", headOid: "h2" }), "green"],
    ["a new conversation comment", base, snap({ comments: 1 }), "orange"],
    ["a new review", base, snap({ reviews: 1 }), "orange"],
    ["a new inline code comment", base, snap({ inline: 1 }), "orange"],
    ["a new review thread", base, snap({ threads: 1 }), "orange"],
    ["review decision now approves", base, snap({ reviewDecision: "APPROVED" }), "orange"],
    ["review decision now asks for changes", base, snap({ reviewDecision: "CHANGES_REQUESTED" }), "orange"],
    ["review decision back to review required", snap({ reviewDecision: "APPROVED" }), snap({ reviewDecision: "REVIEW_REQUIRED" }), "gray"],
    ["failure beats orange and green", base, snap({ failed: ["build"], ci: "failing", comments: 4 }), "red"],
    ["orange beats green", base, snap({ comments: 1, ci: "passed" }), "orange"],
    ["branch fell further behind main", snap({ behind: 1 }), snap({ behind: 4 }), "green"],
    ["branch still behind by the same count", snap({ behind: 4 }), snap({ behind: 4 }), "gray"],
    ["fixed failure, CI now finished", snap({ ci: "failing", failed: ["build"] }), snap({ ci: "passed" }), "green"],
    ["merged keeps its own color", base, snap({ state: "MERGED", comments: 9 }), "merged"],
    ["closed keeps its own color", base, snap({ state: "CLOSED", failed: ["x"], ci: "failing" }), "closed"],
  ];
  for (const [name, baseline, latest, want] of cases) assert.equal(dotFor(baseline, latest), want, name);
});

test("after a click the baseline is the latest, so the dot goes gray", () => {
  const latest = snap({ comments: 3, failed: ["build"], ci: "failing" });
  assert.equal(dotFor(latest, latest), "gray");
});

test("notifyStep fires once per change into a color, and not from gray or merged", () => {
  assert.deepEqual(notifyStep("gray", "red"), { notify: true, next: "red" });
  assert.deepEqual(notifyStep("red", "red"), { notify: false, next: "red" });
  assert.deepEqual(notifyStep("red", "orange"), { notify: true, next: "orange" });
  assert.deepEqual(notifyStep("red", "gray"), { notify: false, next: "gray" });
  assert.deepEqual(notifyStep("gray", "gray"), { notify: false, next: "gray" });
  assert.deepEqual(notifyStep("gray", "merged"), { notify: false, next: "merged" });
  // Going back to gray (a click) lets the next change notify again.
  assert.equal(notifyStep(notifyStep("green", "gray").next, "green").notify, true);
});

test("notification title names the reason, and the body names the pull request", () => {
  assert.equal(notificationTitle("New review or comment"), "PR Activity: New review or comment");
  assert.equal(notificationTitle("CI failed: build"), "PR Activity: CI failed: build");
  assert.equal(notificationBody("acme/web-app", 812, "feat(WEB-101): add settings"), "acme/web-app #812 feat(WEB-101): add settings");
});

test("reasonFor says why the dot changed", () => {
  const baseline = snap({ failed: ["lint"], ci: "failing" });
  assert.equal(reasonFor("red", baseline, snap({ failed: ["lint", "build"], ci: "failing" })), "CI failed: build");
  assert.equal(reasonFor("orange", baseline, snap()), "New review or comment");
  assert.equal(reasonFor("green", snap(), snap({ behind: 3, base: "main" })), "Branch is behind main");
  assert.equal(reasonFor("green", snap(), snap({ ci: "passed" })), "CI finished");
});

test("ago gives short relative ages", () => {
  assert.equal(ago("2026-11-30T11:59:45Z", NOW), "now");
  assert.equal(ago("2026-11-30T11:55:00Z", NOW), "5m");
  assert.equal(ago("2026-11-30T09:00:00Z", NOW), "3h");
  assert.equal(ago("2026-11-26T12:00:00Z", NOW), "4d");
  assert.equal(ago("2026-11-16T12:00:00Z", NOW), "2w");
  assert.equal(ago("2026-08-30T12:00:00Z", NOW), "3mo");
  assert.equal(ago("2024-11-30T12:00:00Z", NOW), "2y");
  assert.equal(ago("not a date", NOW), "");
});

test("groupRows: a heading per repository, then author, then newest activity", () => {
  const item = (repo, number, author, updatedAt) => ({ repo, number, latest: { author, updatedAt } });
  const rows = groupRows([
    item("acme/widgets", 1, "zed", "2026-11-29T00:00:00Z"),
    item("acme/api", 9, "Bea", "2026-11-28T00:00:00Z"),
    item("acme/widgets", 2, "ann", "2026-11-27T00:00:00Z"),
    item("acme/widgets", 3, "Ann", "2026-11-29T00:00:00Z"),
    item("acme/api", 8, "bea", "2026-11-29T00:00:00Z"),
  ]);
  const shape = rows.map((r) => r.type === "heading" ? `${r.repo}:${r.count}` : `${r.item.repo}#${r.item.number}`);
  assert.deepEqual(shape, [
    "acme/api:2", "acme/api#8", "acme/api#9",
    "acme/widgets:3", "acme/widgets#3", "acme/widgets#2", "acme/widgets#1",
  ]);
  assert.deepEqual(groupRows([]), []);
});

test("parseConfig: defaults, valid values, and one line per problem", () => {
  assert.deepEqual(parseConfig(null), { config: { pollMs: 300000, ciPollMs: 60000, notifications: true }, problems: [] });
  assert.deepEqual(parseConfig("  ").problems, []);
  const good = parseConfig(JSON.stringify({ pollSeconds: 120, ciPollSeconds: 30, notifications: false, _note: "x" }));
  assert.deepEqual(good.config, { pollMs: 120000, ciPollMs: 30000, notifications: false });
  assert.deepEqual(good.problems, []);
  const bad = parseConfig(JSON.stringify({ pollSeconds: 5, ciPollSeconds: "soon", notifications: "yes", colour: 1 }));
  assert.deepEqual(bad.config, { pollMs: 300000, ciPollMs: 60000, notifications: true });
  assert.equal(bad.problems.length, 4);
  assert.deepEqual(parseConfig("{ nope").problems, ["not valid JSON"]);
  assert.deepEqual(parseConfig("[1]").problems, ["expected an object"]);
});

test("pollDue uses the CI clock while a check runs, else the poll clock", () => {
  const base = { now: 100000, last: 50000, pollMs: 300000, ciMs: 60000 };
  assert.equal(pollDue({ ...base, ciRunning: false }), false);
  assert.equal(pollDue({ ...base, ciRunning: true }), false);
  assert.equal(pollDue({ ...base, now: 200000, last: 0, ciRunning: true }), true);
  assert.equal(pollDue({ ...base, now: 200000, last: 150000, ciRunning: true }), false);
  assert.equal(pollDue({ ...base, now: 400000, last: 100000, ciRunning: false }), true);
});

const tree = {
  id: "root", type: "row", children: [
    { id: "work", type: "block", content: { mod: "tabs" } },
    { id: "side", type: "column", children: [
      { id: "prw-block", type: "block", content: { mod: "pr-watch" } },
    ] },
  ],
};

test("isShown and hostBlockId follow the hosting block through hidden nodes and stacks", () => {
  assert.equal(isShown(tree, "pr-watch"), true);
  assert.equal(hostBlockId(tree, "pr-watch"), "prw-block");
  assert.equal(hostBlockId(tree, "missing"), null);
  assert.equal(isShown(tree, "missing"), true);
  const hiddenBlock = structuredClone(tree);
  hiddenBlock.children[1].children[0].hidden = true;
  assert.equal(isShown(hiddenBlock, "pr-watch"), false);
  const hiddenColumn = structuredClone(tree);
  hiddenColumn.children[1].hidden = true;
  assert.equal(isShown(hiddenColumn, "pr-watch"), false);
  const stacked = {
    id: "root", type: "row", children: [
      { id: "stack", type: "stack", active: "other", children: [
        { id: "other", type: "block", content: { mod: "files" } },
        { id: "mine", type: "block", content: { mod: "pr-watch" } },
      ] },
    ],
  };
  assert.equal(isShown(stacked, "pr-watch"), false);
  stacked.children[0].active = "mine";
  assert.equal(isShown(stacked, "pr-watch"), true);
});

test("ghProblem: exit code 4 or a sign-in hint means the person must sign in", () => {
  const hint = "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable";
  assert.deepEqual(ghProblem(4, ""), { auth: true, message: SIGN_IN });
  assert.deepEqual(ghProblem(1, hint), { auth: true, message: SIGN_IN });
  assert.deepEqual(ghProblem(1, "Could not resolve to a Repository with the name 'a/b'."), { auth: false, message: "Could not resolve to a Repository with the name 'a/b'." });
  assert.deepEqual(ghProblem(2, ""), { auth: false, message: "gh exited with code 2" });
  assert.match(SIGN_IN, /gh auth login/);
});

test("cleanLabelText trims, collapses spaces and keeps at most 20 characters", () => {
  assert.equal(cleanLabelText("  needs   review  "), "needs review");
  assert.equal(cleanLabelText("a".repeat(30)).length, LABEL_MAX);
  assert.equal(cleanLabelText("   "), "");
  assert.equal(cleanLabelText(undefined), "");
});

test("addLabel adds a label, rejects empty text, and rejects a duplicate ignoring case", () => {
  const first = addLabel([], { text: "Blocked", color: "red" });
  assert.deepEqual(first, { labels: [{ text: "Blocked", color: "red" }], added: true });
  assert.deepEqual(addLabel(first.labels, { text: "blocked", color: "blue" }), { labels: first.labels, added: false, reason: "exists" });
  assert.deepEqual(addLabel([], { text: "  ", color: "red" }), { labels: [], added: false, reason: "empty" });
  assert.equal(addLabel([], { text: "x", color: "nope" }).labels[0].color, LABEL_COLORS[0].id);
  assert.equal(addLabel([], { text: "y".repeat(25), color: "blue" }).labels[0].text.length, LABEL_MAX);
});

test("removeLabel drops only the label at that index, and colorHex falls back", () => {
  assert.deepEqual(removeLabel([{ text: "a" }, { text: "b" }, { text: "c" }], 1), [{ text: "a" }, { text: "c" }]);
  assert.deepEqual(removeLabel(undefined, 0), []);
  assert.equal(colorHex("blue"), LABEL_COLORS.find((c) => c.id === "blue").hex);
  assert.equal(colorHex("nope"), LABEL_COLORS[0].hex);
});

test("parsePrRefs reads a list of URLs, separated by new lines, spaces or commas, or run together", () => {
  const paste = [
    "https://github.com/acme/web-app/pull/784",
    "https://github.com/acme/web-app/pull/790",
    "https://github.com/acme/web-app/pull/793",
    "https://github.com/acme/web-app/pull/794",
  ].join("\n");
  assert.deepEqual(parsePrRefs(paste).refs.map((r) => r.number), [784, 790, 793, 794]);
  assert.deepEqual(parsePrRefs(paste.replaceAll("\n", " ")).refs.map((r) => r.number), [784, 790, 793, 794]);
  assert.deepEqual(parsePrRefs(paste.replaceAll("\n", ",  ")).refs.map((r) => r.number), [784, 790, 793, 794]);
  assert.deepEqual(parsePrRefs(paste.replaceAll("\n", "")).refs.map((r) => r.number), [784, 790, 793, 794]);
  assert.deepEqual(parsePrRefs("acme/widgets#1 https://github.com/acme/widgets/pull/2/files\nacme/widgets#3").refs.map((r) => r.number), [1, 2, 3]);
});

test("parsePrRefs drops duplicates, and reports what was not a pull request", () => {
  const { refs, invalid } = parsePrRefs("https://github.com/a/b/pull/5 a/b#5 https://github.com/a/b/issues/9 hello");
  assert.deepEqual(refs.map((r) => r.key), ["a/b#5"]);
  assert.deepEqual(invalid, ["https://github.com/a/b/issues/9", "hello"]);
  assert.deepEqual(parsePrRefs("  \n ").refs, []);
});

test("splitTracked separates pull requests that are already tracked, so they are not added twice", () => {
  const { refs } = parsePrRefs("acme/widgets#1 acme/widgets#2 https://github.com/Acme/Widgets/pull/1");
  const { fresh, already } = splitTracked(refs, new Set(["acme/widgets#1"]));
  assert.deepEqual(fresh.map((r) => r.key), ["acme/widgets#2"]);
  assert.deepEqual(already.map((r) => r.key), ["acme/widgets#1"]);
  assert.deepEqual(splitTracked(refs, new Set()).fresh.length, 2);
});

test("labelUses lists each label once, most used first, with its most common color", () => {
  const items = [
    { labels: [{ text: "CR", color: "orange" }, { text: "rest", color: "red" }] },
    { labels: [{ text: "cr", color: "yellow" }] },
    { labels: [{ text: "CR", color: "orange" }] },
    {},
  ];
  assert.deepEqual(labelUses(items), [{ text: "CR", color: "orange" }, { text: "rest", color: "red" }]);
  assert.deepEqual(labelUses([]), []);
});

test("matchLabels keeps the labels that contain what is typed, A to Z, and all of them when nothing is typed", () => {
  const library = [{ text: "rest", color: "red" }, { text: "code review", color: "blue" }, { text: "CR", color: "orange" }];
  assert.deepEqual(matchLabels(library, "").map((u) => u.text), ["code review", "CR", "rest"]);
  assert.deepEqual(matchLabels(library, "CODE").map((u) => u.text), ["code review"]);
  assert.deepEqual(matchLabels(library, "re").map((u) => u.text), ["code review", "rest"]);
  assert.deepEqual(matchLabels(library, "nothing"), []);
  assert.deepEqual(matchLabels(undefined, ""), []);
  assert.equal(matchLabels(Array.from({ length: 30 }, (_, i) => ({ text: `label ${i}`, color: "red" })), "").length, 30);
});

test("rememberLabel keeps one entry per label with its latest color, and ignores empty text", () => {
  const first = rememberLabel([], { text: "Blocked", color: "red" });
  assert.deepEqual(first, [{ text: "Blocked", color: "red" }]);
  assert.deepEqual(rememberLabel(first, { text: "  blocked ", color: "blue" }), [{ text: "blocked", color: "blue" }]);
  assert.deepEqual(rememberLabel(first, { text: "design", color: "nope" }), [{ text: "Blocked", color: "red" }, { text: "design", color: "red" }]);
  assert.deepEqual(rememberLabel(first, { text: "  ", color: "red" }), first);
  assert.deepEqual(rememberLabel(undefined, { text: "x", color: "gray" }), [{ text: "x", color: "gray" }]);
  assert.deepEqual(matchLabels(first, "").map((u) => u.text), ["Blocked"]);
});

test("forgetLabel removes a label from the library, ignoring case, and leaves the rest", () => {
  const library = [{ text: "CR", color: "orange" }, { text: "rest", color: "red" }];
  assert.deepEqual(forgetLabel(library, " cr "), [{ text: "rest", color: "red" }]);
  assert.deepEqual(forgetLabel(library, "nothing"), library);
  assert.deepEqual(forgetLabel(undefined, "cr"), []);
});

test("your own comments, reviews and review comments do not change the dot", () => {
  const base = { number: 7, title: "t", url: "u", state: "OPEN", isDraft: false, reviewDecision: null, author: "lee", base: "main", headOid: "h1", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-29T00:00:00Z", commits: { nodes: [] } };
  const before = snapshotOf({ ...base, reviews: { nodes: [] }, comments: { nodes: [] }, reviewThreads: { nodes: [] } }, 0, "akandels");
  const after = snapshotOf({
    ...base,
    reviews: { nodes: [{ author: { login: "akandels" } }] },
    comments: { nodes: [{ author: { login: "AKANDELS" } }] },
    reviewThreads: { nodes: [{ comments: { nodes: [{ author: { login: "akandels" } }] } }] },
  }, 0, "akandels");
  assert.equal(after.reviews + after.comments + after.threads + after.inline, 0);
  assert.equal(dotFor(before, after), "gray");
  const others = snapshotOf({ ...base, comments: { nodes: [{ author: { login: "akandels" } }, { author: { login: "sam" } }] } }, 0, "akandels");
  assert.equal(dotFor(before, others), "orange");
});

test("a stored baseline from an older snapshot version is replaced, not compared", () => {
  const current = { v: SNAPSHOT_VERSION, comments: 3 };
  const fresh = { v: SNAPSHOT_VERSION, comments: 1 };
  assert.equal(baselineAfterPoll(current, fresh), current);
  assert.equal(baselineAfterPoll({ comments: 3 }, fresh), fresh);
  assert.equal(baselineAfterPoll(null, fresh), fresh);
});

test("every snapshot carries the version it was built with", () => {
  assert.equal(snapshotOf({ number: 1, commits: { nodes: [] }, reviews: { nodes: [] }, comments: { nodes: [] }, reviewThreads: { nodes: [] } }, 0).v, SNAPSHOT_VERSION);
});
