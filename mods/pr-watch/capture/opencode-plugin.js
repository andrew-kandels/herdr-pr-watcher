// installed by PR Watch (mods/pr-watch/capture/opencode-plugin.js). Turn auto-add off in the panel to remove it.
// When OpenCode finishes a shell call that succeeded and ran `gh pr create`, this queues the new pull request.
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const APP_HOME = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const LOGIC = join(APP_HOME, "mods", "pr-watch", "logic.js");
const QUEUE = join(APP_HOME, "mods", "pr-watch", "capture", "queue.mjs");

export default {
  id: "pr-watch.capture",
  async setup(ctx) {
    await ctx.tool.hook("execute.after", async (event) => {
      if (event.status !== "completed" || !["shell", "bash"].includes(String(event.tool).toLowerCase())) return;
      const command = event.input?.command;
      if (typeof command !== "string" || !/\bgh\s+pr\s+create\b/.test(command)) return;
      try {
        const { createdPullRequest } = await import(pathToFileURL(LOGIC).href);
        const { enqueue } = await import(pathToFileURL(QUEUE).href);
        const ref = createdPullRequest({ tool_input: { command }, tool_response: event.result?.output?.output ?? event.result });
        if (ref) enqueue(ref, "opencode");
      } catch {
        // PR Watch not installed or its queue unavailable: the agent's call is never affected.
      }
    });
  },
};
