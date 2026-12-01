// Demo stub: answers from demo-data.js. It never runs gh.
import { SNAPSHOTS, VIEWER } from "./demo-data.js";

export async function fetchSnapshot(ref) {
  const snap = SNAPSHOTS[ref.key];
  if (!snap) throw new Error(`${ref.repo} #${ref.number} is not in the demo`);
  return snap;
}

export async function fetchViewer() {
  return VIEWER;
}
