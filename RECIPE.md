# PR Watcher

A sidebar that follows the GitHub pull requests you care about. You paste a PR link, and it becomes a row with a dot: gray until something needs a look, then red, orange or green. Clicking the row opens it on GitHub and clears the dot.

**What you see:** a 340 px column on the right of the window. A header ("PR Watcher", the number tracked, `⟳`), a field that says "Paste a pull request URL", and below it the list. Rows are grouped under a heading per repository (`owner/repo`, with a count). Within a repository they are sorted by author, then by the newest activity. Each row has a colored dot, the title on one line, and a dim line with `#number`, `@author` (or `@you · you` for your own), the age, the status chip and, when the dot is colored, `last activity <age>`. On the far right is a checkbox, filled, that stops tracking the PR. Config problems and failed refreshes show as amber lines under the field. Notifications appear as toasts.

**How it behaves:** paste a URL (or `owner/repo#123`) and press Enter. The PR is read with `gh` and added with a gray dot, and the field clears. Duplicates and non-PR text get a red line. Clicking a row opens the PR in the browser and makes its current state the baseline, so the dot goes gray. The checkbox removes the row without touching GitHub. `⟳` checks now.

The dot compares the latest snapshot with the baseline, highest priority first:
- Red: a CI check failed that was not failing in the baseline. It shows at once, even while other checks run.
- Orange: a new review, review thread, inline comment or conversation comment, or a review that now approves or requests changes.
- Green: CI has finished with no failures (and the baseline was not already finished on that commit), or the branch is further behind its base. Partly finished CI stays gray.
- Gray: nothing new. Purple: merged. A closed PR is dim. Neither notifies.

A dot that changes into red, orange or green sends one notification. Its title is "PR Activity: <reason>" (for example "PR Activity: New review or comment"), and its body is the repository, number and pull request title (for example "acme/web-app #812 feat(WEB-101): add company features settings page"). Going back to gray lets the next change notify again.

Polling runs only while the panel is shown: once when it is shown, every 5 minutes while visible, and every minute while a tracked PR has a running check. Nothing is read while it is hidden. `ctrl-shift-;` shows and hides it.

**Built from:**
- Layout: a copy of `main` (`main-prwatch`) with a root child `{ "id": "prwatch", "type": "block", "size": { "px": 340 }, "min": 240, "max": 600, "content": { "mod": "pr-watch" } }`. `keys.json` section `layout:main-prwatch` binds `ctrl-shift-;` to `layout.toggle:prwatch`.
- Mod `pr-watch` (`mod.json`: `place` right, `size` 340): `main.js` is the view, built from `View`, `div`, `v_flex`, `h_flex`, `InputState` and `Input`, with `theme()` colors. `logic.js` is pure: references, CI summaries, the dot, notifications, sorting, config and the layout check. `github.js` makes the `gh` calls.
- Herdr functions: `exec("gh", …)` for one GraphQL pull request read (`gh api graphql`) and one compare (`gh api repos/…/compare/…`), plus `gh api user`. `layout()` for visibility and the block id. `notify({ title, body, level, action })` for notifications, with `action` `layout.show` on the block. `readTextFile` and `appHome()` for `config.json`. `cx.timer.every`, `cx.open_url`, `localStorage` for the tracked list, `checking()` to skip side effects under `herdr-app check`. For auto-add: `watchFolder` on the queue folder (event-driven), `readTextFile` and `writeTextFile` for the agents' config files, `exec` for `node`, `test` and `rm`, and `home()`. Capture (`capture/record.mjs`, `capture/opencode-plugin.js`) runs outside Herdr, in each agent.
- No other programs run.

**Watch out:**
- The hotkey names the block id (`prwatch`) and the layout (`main-prwatch`). Another layout needs its own block with the same id, or the key does nothing.
- Herdr's own layouts are read-only and Herdr does not dock this mod into them. Clone the layout first.
- `herdr-app check` cannot reach `gh`, so nothing it reports covers GitHub calls. Run the mod once against a real PR.
- Review and comment counts read the first 100 review threads, and checks read the first 100 on the latest commit. Larger PRs can under-count.
- The branch-behind count needs GitHub's compare call. When it fails, the branch counts as not behind.
- Clicks and typing are not covered by the checks. Check that a row click opens the PR and resets the dot, and that the checkbox removes the row.
- The mod runtime has no `structuredClone`. Copy with a JSON round trip.
- `fs.readFile` and `fs.rm` from `fs/promises` never settled in the panel. Read with Herdr's `readTextFile` and delete with `exec("rm", …)`. `fs.readdir` and `fs.mkdir` work.
- Auto-add (`capture/`, `agents.js`) writes the agents' own config files. Each write backs the file up first, and Disable removes only what Enable added. Codex needs a one-time `/hooks` approval that the mod cannot give.
- Only the `gh` login's access to a repository matters. A PR in a repository you cannot read shows a readable error line, not a dot.

**Done when:**
- `node --test` in `mods/pr-watch` passes (the dot table, notification steps, parsing, sorting, config, layout check).
- `herdr-app check mods/pr-watch` passes.
- A pasted real PR is read through `gh` and shows its title, author, age and status.
- A seeded baseline that differs from the latest state shows the right dot color (red, orange, green, gray).
- Hiding the panel with `ctrl-shift-;` stops polling, and showing it polls again at once.
- Clicking a row resets its dot to gray, and the checkbox stops tracking it.
