# PR Watcher

A Herdr desktop mod that snapshots GitHub pull requests and alerts you when there's activity. It only tracks PRs you add; but can optionally auto-add PRs created by your agents.

Everything comes from the `gh` command, so there is no token to set up. Auto-add is optional (see [Auto-add from agents](#auto-add-from-agents)).

![PR Watcher panel with pull requests grouped by repository, their dots, labels and status](docs/screenshots/panel.png)

## Contents

- [Use](#use)
- [Install](#install)
- [Labels](#labels)
- [The dot](#the-dot)
- [Configuration](#configuration)
- [Auto-add from agents](#auto-add-from-agents)
- [Limits](#limits)
- [Development](CONTRIBUTING.md)
- [License](#license)

## Use

- Paste a pull request URL (`https://github.com/owner/repo/pull/123`) or `owner/repo#123` in the field and press Enter.
- **Several at once:** paste a list. URLs and `owner/repo#123` can be separated by spaces, new lines or commas, or run together. Enter adds them all. The panel reports how many were added, and anything that was not a pull request is listed.
- **Already tracked:** a pull request that is already in the panel is recognized and not added again. The panel says which one it was.
- Rows are grouped under their repository, then sorted by author, then by the newest activity. `@you` marks your own pull requests.
- Each row shows the number, the author, its age, its status (Draft, In review, Changes requested, Approved, Merged, Closed) and, when the dot is colored, when it last had activity.
- Click a row: it opens on GitHub and the dot goes gray.
- Right-click a row to add a label, or to clear its dot without opening GitHub (see [Labels](#labels) and [The dot](#the-dot)).
- Click the × on the right of a row: stops tracking that pull request. Nothing changes on GitHub.
- **Labels:** see [Labels](#labels).
- The header has a ⋮ menu with three items. Settings opens the [auto-add](#auto-add-from-agents) section. Refresh checks every tracked pull request now; if none are tracked yet, it shows a toast asking you to paste a pull request first. Reset dots makes every row's current state its baseline, so all dots go gray without opening GitHub.
- The panel checks each pull request when it is shown, then every 5 minutes while it is visible, and every minute while a CI check is running. Nothing is checked while the panel is hidden.

## Install

1. Requirements: [`gh`](https://cli.github.com), signed in (`gh auth status`). Node.js is needed for the tests and for auto-add.
2. Copy `mods/pr-watch/` into `~/.config/herdr-app/mods/pr-watch/`. The run-time files are `main.js`, `logic.js`, `github.js`, `agents.js`, `mod.json`, `package.json`, the `capture/` folder (`record.mjs`, `queue.mjs`, `opencode-plugin.js`), and the `icons/` folder.
3. Add a column for the panel to your layout. Herdr does not add it for you, so give the mod a block with a fixed id. In your layout file (`~/.config/herdr-app/layouts/<name>.json`), add a child to the root row:

   ```json
   { "id": "prwatch", "type": "block", "size": { "px": 340 }, "min": 240, "max": 600, "content": { "mod": "pr-watch" } }
   ```

   Herdr's own layouts are read-only, so use a copy: `herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`, then add the block to the copy.
4. Show and hide the panel with `ctrl-shift-m`. Add this to the `global` section of `~/.config/herdr-app/keys.json` (`mods/pr-watch/keys.json` has the same snippet):

   ```json
   "ctrl-shift-m": "layout.toggle:prwatch"
   ```

   It works in any layout that has the `prwatch` block from step 3. In other layouts, pressing it shows an error toast.

   The panel also has a palette entry, "Show or hide PR Watcher" (`ctrl-shift-p`), which works wherever the panel is.

   Herdr treats an edited `keys.json` as yours from then on, so new default shortcuts must be added by hand.
5. Herdr reloads the mod on every save of its files.

## Labels

Labels are short notes you attach to a pull request, such as "needs review" or "waiting on design". They are for your own use in the panel.

![Adding a label: a typed label, its matching label from the list, and the color choices](docs/screenshots/add-label.png)

*Adding a label. Labels you have added before are offered as you type.*

- **Add:** right-click a row and choose "Add label…". A form asks for the label text and a color.
  - Choose one of seven colors: red, orange, yellow, green, blue, purple or gray. A live preview shows the result.
  - **Reuse a label:** the form lists every label you have added before, A to Z, even ones no pull request uses now. As you type it narrows to the matches. Click one and it is added straight away, with its color.
  - **Forget a label:** hover one in the list and click the × on its right to remove it from the list. This does not remove it from any pull request.
  - Add looks dimmed until there is text, and does nothing while the text is empty. Pressing Enter in the text field also adds the label.
  - Spaces are collapsed and trimmed when the label is saved.
- **Show:** labels appear on a third line under the pull request's title and details, as colored rounded boxes.
- **Remove:** hover a label and click the × on its left.

## The dot

The baseline is what you last looked at: the state when you added the pull request, when you last clicked it, or when you chose "Clear dot" from its right-click menu or "Reset dots" from the ⋮ menu. The dot compares the latest check with that baseline, highest priority first. Your own comments, reviews and review comments are ignored, so they never change the dot:

| Dot | Means |
| --- | --- |
| Red | A CI check failed that was not failing in the baseline. Shows at once, even while other checks still run. |
| Orange | New reviews, review threads, inline code comments, or conversation comments from other people since the baseline, or a review that now approves or requests changes. |
| Green | CI has finished with no failures (the baseline was not already finished on the same commit), or the branch is further behind its base. Partly finished CI stays gray. |
| Gray | Nothing needs a look. |
| Purple | Merged. Closed pull requests show a dim dot. Neither notifies. |

When a dot changes into red, orange or green, Herdr shows a notification titled `PR Activity: <reason>`, for example `PR Activity: CI failed: build` or `PR Activity: New review or comment`. Its body is the repository, number and pull request title. A color is notified once: going back to gray (a click) lets the next change notify again.

## Configuration

Optional `~/.config/herdr-app/mods/pr-watch/config.json`. Every field is optional, and `config.example.json` shows the defaults:

| Field | Default | Meaning |
| --- | --- | --- |
| `pollSeconds` | `300` | Check interval while the panel is visible. At least 15. |
| `ciPollSeconds` | `60` | Check interval while a tracked pull request has CI running. At least 15. |
| `notifications` | `true` | Show Herdr notifications for dot changes. |

A bad value falls back to its default, and the panel shows one line saying what was wrong.

## Auto-add from agents

When an agent opens a pull request with `gh pr create`, PR Watcher can add it for you. The section opens from Settings in the panel's ⋮ menu. The ⋮ button turns accent-colored while any agent is On, so you can see auto-add is on while the section is closed. The section is closed by default, and it remembers whether you left it open. It has one row per agent (Claude Code, Codex, OpenCode), each showing On, Off or Not installed, with an Enable or Disable button.

- **Enable** writes one hook entry into the agent's own config and backs the file up first. Claude Code gets a `PostToolUse` entry for `Bash` in `~/.claude/settings.json`. Codex gets the same in `~/.codex/hooks.json`, next to Herdr's own entry. OpenCode gets a plugin file, `~/.config/opencode/plugins/pr-watch-capture.js`.
- **Disable** removes only the entries and the plugin file that PR Watcher added. Backups are named `*.bak-prwatch-*` next to each file.
- The hook only reads a successful `gh pr create` and its URL. It writes that URL to a queue under `~/.config/herdr-app/data/pr-watch/queue/`, and the panel adds the pull request once. It never scans or polls for other pull requests, and a create that reports an existing pull request is ignored.
- **Codex** asks you to approve a new hook once in `/hooks`, and again if the hook changes. The panel shows a reminder while the section is open.
- **OpenCode** needs v2, because the plugin uses the v2 tool hook. OpenCode loads plugins when its server starts, so restart it after enabling.
- Enable records the full path to Node.js, so if you change Node versions, turn auto-add off and on again.
- A Herdr update can rewrite Herdr's own `hooks.json`. If the Codex row shows Off after an update, click Enable again.

![PR Watcher with the auto-add section open](docs/screenshots/auto-add.png)

*With auto-add open, each agent shows whether it is set up to add pull requests.*

## Limits

- Review and comment counts come from the first 100 review threads, and CI checks come from the first 100 checks on the latest commit. A pull request with more than that will not count the rest.
- Branch freshness comes from GitHub's compare call. If that call fails, the branch is shown as not behind.
- Clicking a row opens the pull request in your browser, and the × stops tracking. Neither changes anything on GitHub.
- Auto-add only sees `gh pr create` calls made through Claude Code, Codex or OpenCode with their hooks enabled. Pull requests created in other ways are not added.
- After updating from an earlier version, each tracked pull request's dot goes gray once on its first refresh. The stored baseline is rebuilt, so it isn't compared against counts from before your own activity was ignored.

## Development

To run the tests, build the demo window and retake the screenshots, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
