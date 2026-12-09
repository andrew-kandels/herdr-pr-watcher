# PR Watcher

A sidebar that snapshots GitHub pull requests and alerts you when there's activity. Paste a PR link and it becomes a row with a colored dot: gray until something needs a look, then red, orange or green. Clicking the row opens it on GitHub and clears the dot. It only tracks pull requests you add, and it can optionally add the ones your coding agents open.

![PR Watcher panel with pull requests grouped by repository, their dots, labels and status](preview.png)

**What you see:** a 340 px column on the right of the window. The header has the title "PR Watcher", a count of tracked pull requests and a ⋮ menu. Under it is a field that says "Paste a pull request URL". Below that is the list: a heading per repository with its count, then the pull requests, sorted by author and then by newest activity. Each row has a colored dot, the title on one line, and a dim line with `#number`, `@author` (or `@you · you`), the age, a status chip (Draft, In review, Changes requested, Approved, Merged, Closed) and, when the dot is colored, `last activity <age>`. A muted × sits on the far right. Labels sit on a third line as colored rounded boxes. Settings in the ⋮ menu shows an "Auto-add from agents" section with one row per agent (Claude Code, Codex, OpenCode), each On, Off or Not installed, with an Enable or Disable button. Notifications appear as toasts.

**How it behaves:**
- **Adding:** paste one or more pull request URLs, or `owner/repo#123`, separated by spaces, new lines or commas, and press Enter. Pull requests already tracked are not added again. The line under the field says how many were added and lists anything that was not a pull request.
- **Opening:** clicking a row opens the pull request in the browser and makes its current state the baseline, so the dot goes gray.
- **Stop tracking:** the × removes a row. Nothing changes on GitHub.
- **Dots:** the baseline is what you last looked at: when you added the pull request, when you clicked it, or when you chose "Clear dot" or "Reset dots". The dot compares the latest snapshot with it, highest priority first. Your own comments, reviews and review comments are not counted. Red: a CI check failed that wasn't failing before, even while others still run. Orange: new reviews, review threads, inline or conversation comments from other people, or a review that now approves or requests changes. Green: CI finished with no failures on the same commit, or the branch fell further behind its base. Partly finished CI stays gray. Purple: merged. A closed pull request shows a dim dot. Neither purple nor dim dots notify.
- **Notifications:** a color change into red, orange or green sends one toast titled `PR Activity: <reason>`, with the repository, number and title in the body. Going back to gray lets the next change notify again.
- **Labels:** right-click a row and choose "Add label…". Type up to 20 characters and pick one of seven colors: red, orange, yellow, green, blue, purple or gray. The form lists every label you have added before, A to Z, and narrows them as you type. Clicking one applies it straight away. To remove a label from a pull request, hover it and click the × on its left. To remove a label from the list, hover it in the form and click its ×; pull requests keep theirs. Labels are kept in the panel only.
- **Refreshing:** the panel checks each pull request when it is shown, then every 5 minutes while visible, and every minute while a CI check is running. Nothing is checked while it's hidden. Refresh in the ⋮ menu checks now. With no pull requests tracked, it shows a toast asking you to paste one first.
- **Signed out of GitHub:** the panel shows "Sign in to GitHub: run `gh auth login` in a terminal" under the field, and a toast asks you to sign in. It clears once a GitHub call works again.
- **Auto-add:** Enable writes one `PostToolUse` hook for `Bash` into the agent's own configuration: `~/.claude/settings.json` for Claude Code, `~/.codex/hooks.json` for Codex, and a plugin file in `~/.config/opencode/plugins/` for OpenCode. Each file is backed up first. The hook only reads a successful `gh pr create` and its URL, and the panel adds that pull request once. Disable removes only what Enable added. Auto-add never polls GitHub or adds pull requests made any other way.
- **Hotkey and palette:** `ctrl-shift-m` shows or hides the panel. The command palette has "Show or hide PR Watcher".

**Built from:**
- **Layout:** a copy of `main` with a root child `{ "id": "prwatch", "type": "block", "size": { "px": 340 }, "min": 240, "max": 600, "content": { "mod": "pr-watch" } }`.
- **Keys:** `keys.json` binds `ctrl-shift-m` in the `global` section to `layout.toggle:prwatch`.
- **Mod:** `mod.json` sets `place` to `right`, `size` to 340, and declares the palette entry (`layout.toggle` with `id: prwatch`).
- **Files:**
  - `main.js`: the view. It uses `View`, `div` and `svg` from gpui-kit, `v_flex`, `h_flex`, `InputState` and `Input` from gpui-base, and `theme()` for colors.
  - `logic.js`: the pure rules, with no Herdr imports. It covers references, CI summaries, the dot, notifications, sorting, config, labels, multi-URL parsing and the layout check.
  - `github.js`: the `gh` calls.
  - `agents.js`: the hook edits, with backups.
  - `capture/record.mjs`, `capture/queue.mjs` and `capture/opencode-plugin.js`: run by the agents, outside Herdr, to queue pull requests.
  - `icons/`: the ⋮ and × icons.
  - `config.example.json`: the optional settings.
- **Herdr functions:** `exec` (for `gh`, `node`, `test` and `rm`), `readTextFile` and `writeTextFile` (for config and the store), `watchFolder` (for the queue), `layout()` (visibility and the block id), `notify`, `openOverlay`, `closeOverlay`, `setShared`, `shared`, `props`, `home`, `appHome`, `checking`, `localStorage`, `cx.timer.every`, `cx.open_url`, and `cx.spawn`.
- **Programs run:** `gh` (GraphQL and REST), `node` (its path is recorded for the hooks), `test` and `rm`.

**Watch out:**
- Needs `gh` signed in. Nothing works without it.
- The block must have the id `prwatch`. The hotkey and the toast's action depend on that id. Another layout needs its own block with that id. Without it, the hotkey shows an error toast.
- Herdr's own layouts are read-only. Clone `main` and add the block to the copy.
- The mod runtime has no `structuredClone`. Copy with a JSON round trip.
- `fs.readFile` and `fs.rm` from `fs/promises` did not settle inside the panel. Read with `readTextFile` and delete with `exec("rm", …)`. `fs.readdir` and `fs.mkdir` work.
- Auto-add writes the agents' own configuration files. Each write is backed up first, and Disable removes only what Enable added. Enable records the full path to Node.js, so turn auto-add off and on again after changing Node versions.
- Codex asks you to approve a new hook once in `/hooks`, and again if the hook changes. OpenCode loads plugins when its server starts, so restart it after enabling. A Herdr update can rewrite Herdr's own `hooks.json`; if the Codex row shows Off afterwards, click Enable again.
- After an update that changes the snapshot format, each dot goes gray once on its first refresh, because the stored baseline is rebuilt.
- Review and comment counts read the first 100 review threads. CI checks read the first 100 on the latest commit. Larger pull requests can under-count.
- Branch freshness comes from GitHub's compare call. If that call fails, the branch counts as not behind.
- `herdr-app check` does not reach `gh` and does not click anything. Test a real pull request and the buttons in a running window.

**Done when:**
- `node --test` in `mods/pr-watch` passes (54 tests: the dot, notifications, parsing, sorting, config, labels, the layout check, and the agent hook edits against temporary config files).
- `herdr-app check mods/pr-watch` passes.
- Pasting a real pull request adds a row with a gray dot. Clicking the row opens it and clears the dot.
- The × stops tracking that pull request, and nothing changes on GitHub.
- Right-click → "Add label…" adds a label with the chosen color. The × on a label removes it. Clicking a suggested label applies it straight away. A label added once stays in the list after no pull request uses it; its × in the form removes it from the list.
- Right-click → "Clear dot" makes the current state the baseline, so the dot goes gray without opening GitHub.
- Settings in the ⋮ menu opens the auto-add section. Enable writes a backup and the hook, Disable restores the file, and a real `gh pr create` by an enabled agent adds its pull request once.
- `ctrl-shift-m` shows and hides the panel, and the palette lists "Show or hide PR Watcher".
- With `gh` signed out, the panel shows the sign-in note and the toast appears once.
