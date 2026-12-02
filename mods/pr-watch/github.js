// The gh calls: one GraphQL read of a pull request, a compare for how far its branch is behind, and
// the signed-in login. Each rejects with a readable Error (gh's stderr or GraphQL's first message).
import { exec } from "herdr";
import { buildSnapshot, graphqlPr, ghProblem } from "./logic.js";

const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number title url state isDraft reviewDecision createdAt updatedAt
      author { login }
      baseRefName headRefOid
      reviews(first: 100) { nodes { author { login } } }
      comments(first: 100) { nodes { author { login } } }
      reviewThreads(first: 100) { nodes { comments(first: 100) { nodes { author { login } } } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { totalCount nodes {
        __typename
        ... on CheckRun { name status conclusion startedAt }
        ... on StatusContext { context state createdAt }
      } } } } } }
    }
  }
}`;

// A readable Error for a failed gh call; `auth` is set when the person needs to sign in.
function ghError(r) {
  const problem = ghProblem(r.code, r.stderr);
  const e = new Error(problem.message);
  e.auth = problem.auth;
  return e;
}

async function graphql(query, vars) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push(typeof v === "number" ? "-F" : "-f", `${k}=${v}`);
  const r = await exec("gh", args);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON: gh's own error below */ }
  if (json?.errors?.length) throw new Error(json.errors[0].message);
  if (r.code !== 0) throw ghError(r);
  if (!json) throw new Error("GitHub returned an unreadable response (not JSON)");
  return json;
}

// How many commits the base has that the head lacks, from GitHub's compare (null when it can't be read).
async function behindBy(repo, base, headOid) {
  const path = `repos/${repo}/compare/${base.split("/").map(encodeURIComponent).join("/")}...${headOid}`;
  const r = await exec("gh", ["api", path]);
  if (r.code !== 0) return null;
  try { return JSON.parse(r.stdout).behind_by ?? null; } catch { return null; }
}

// Your login, looked up once per run (a failed lookup is not kept). Without it, your own activity is counted.
let viewerLookup = null;
export function currentViewer() {
  if (!viewerLookup) viewerLookup = fetchViewer().catch((e) => { viewerLookup = null; throw e; });
  return viewerLookup;
}

export async function fetchSnapshot(ref) {
  const [owner, name] = ref.repo.split("/");
  const pr = graphqlPr(await graphql(PR_QUERY, { owner, name, number: ref.number }), ref);
  const behind = pr.state === "OPEN" ? await behindBy(ref.repo, pr.baseRefName, pr.headRefOid) : null;
  const viewer = await currentViewer().catch(() => "");
  return buildSnapshot(pr, behind, viewer);
}

export async function fetchViewer() {
  const r = await exec("gh", ["api", "user", "--jq", ".login"]);
  if (r.code !== 0) throw ghError(r);
  return r.stdout.trim();
}
