# PR Watcher

A Herdr desktop mod that snapshots GitHub pull requests and alerts you when there's activity. It only tracks PRs you add; but can optionally auto-add PRs created by your agents.

Everything comes from the `gh` command, so there is no token to set up. Auto-add is optional (see [Auto-add from agents](#auto-add-from-agents)).

![PR Watcher panel with pull requests grouped by repository, their dots, labels and status](docs/screenshots/panel.png)

*Fictional repositories and people, from the demo in `demo/`.*

## Contents

- [Use](#use)
- [Install](#install)
- [Labels](#labels)
- [The dot](#the-dot)
- [Configuration](#configuration)
- [Auto-add from agents](#auto-add-from-agents)
- [Limits](#limits)
- [Development](#development)
- [License](#license)

## Use

- Paste a pull request URL (`https://github.com/owner/repo/pull/123`) or `owner/repo#123` in the field and press Enter.
- **Several at once:** paste a list. URLs and `owner/repo#123` can be separated by spaces, new lines or commas, or run together. Enter adds them all. The panel reports how many were added, and anything that was not a pull request is listed.
- **Already tracked:** a pull request that is already in the panel is recognized and not added again. The panel says which one it was.
- Rows are grouped under their repository, then sorted by author, then by the newest activity. `@you` marks your own pull requests.
- Each row shows the number, the author, its age, its status (Draft, In review, Changes requested, Approved, Merged, Closed) and, when the dot is colored, when it last had activity.
- Click a row: it opens on GitHub and the dot goes gray.
- Click the × on the right of a row: stops tracking that pull request. Nothing changes on GitHub.
- **Labels:** see [Labels](#labels).
- The header has two icons: ⚙ opens the [auto-add](#auto-add-from-agents) section, and ⟳ checks every tracked pull request now. If none are tracked yet, ⟳ shows a toast asking you to paste a pull request first.
- The panel checks each pull request when it is shown, then every 5 minutes while it is visible, and every minute while a CI check is running. Nothing is checked while the panel is hidden.

## Install

1. Requirements: [`gh`](https://cli.github.com), signed in (`gh auth status`). Node.js is needed for the tests and for auto-add.

   If `gh` is not signed in, the panel shows "Sign in to GitHub: run `gh auth login` in a terminal" under the URL field, and a toast asks you to sign in. Run `gh auth login`, then press ⟳. The message clears once a GitHub call works again.
2. Copy `mods/pr-watch/` into `~/.config/herdr-app/mods/pr-watch/`. The run-time files are `main.js`, `logic.js`, `github.js`, `agents.js`, `mod.json`, `package.json`, the `capture/` folder (`record.mjs`, `queue.mjs`, `opencode-plugin.js`), and the `icons/` folder.
3. Add a column for the panel to your layout. Herdr does not add it for you, so give the mod a block with a fixed id. In your layout file (`~/.config/herdr-app/layouts/<name>.json`), add a child to the root row:

   ```json
   { "id": "prwatch", "type": "block", "size": { "px": 340 }, "min": 240, "max": 600, "content": { "mod": "pr-watch" } }
   ```

   Herdr's own layouts are read-only, so use a copy: `herdr-app do layout.clone '{"name":"main","as":"main-prwatch"}'`, then add the block to the copy.
4. Show and hide the panel with `ctrl-shift-m`. Add this to `~/.config/herdr-app/keys.json`, using your layout's name (`mods/pr-watch/keys.json` has the same snippet for `main-prwatch`):

   ```json
   "layout:main-prwatch": { "ctrl-shift-m": "layout.toggle:prwatch" }
   ```

   The panel also has a palette entry, "Show or hide PR Watcher" (`ctrl-shift-p`). It works from any layout that has the panel. Shifted punctuation such as `ctrl-shift-;` did not fire on this machine, so the hotkey uses a letter.

   Herdr treats an edited `keys.json` as yours from then on, so new default shortcuts must be added by hand.
5. Herdr reloads the mod on every save of its files.

## Labels

Labels are short notes you attach to a pull request, such as "needs review" or "waiting on design". They are for your own use in the panel.

![Adding a label: a typed label, its matching label from the list, and the color choices](docs/screenshots/add-label.png)

*Adding a label. Labels you already use are offered as you type.*

- **Add:** right-click a row and choose "Add label…". A form asks for the label text and a color.
  - The text can be up to 20 characters. The form shows a counter and stops accepting more characters.
  - Choose one of seven colors: red, orange, yellow, green, blue, purple or gray. A live preview shows the result.
  - **Reuse a label:** the form lists labels you already use on other pull requests. With nothing typed it shows the most-used ones; as you type it narrows to the matches. Click one and it is added straight away, with its color. If this pull request already has that label, the panel says so instead.
  - Add looks dimmed until there is text, and does nothing while the text is empty. Pressing Enter in the text field also adds the label.
  - Spaces are collapsed and trimmed when the label is saved.
- **Show:** labels appear on a third line under the pull request's title and details, as colored rounded boxes.
- **Remove:** hover a label and click the × on its left.
- **Duplicates:** a label with the same text as one already on the pull request (ignoring case) is not added twice. The panel says so.
- **Storage:** labels are saved in the panel's local storage, on this computer only. They are never sent to GitHub, and removing a pull request from the panel removes its labels too.

## The dot

The baseline is what you last looked at: the state when you added the pull request, or when you last clicked it. The dot compares the latest check with that baseline, highest priority first:

| Dot | Means |
| --- | --- |
| Red | A CI check failed that was not failing in the baseline. Shows at once, even while other checks still run. |
| Orange | New reviews, review threads, inline code comments, or conversation comments since the baseline, or a review that now approves or requests changes. |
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

When an agent opens a pull request with `gh pr create`, PR Watcher can add it for you. The section is behind the ⚙ gear in the panel's header. The gear turns accent-colored while any agent is On, so you can see auto-add is on while the section is closed. The section is closed by default, and it remembers whether you left it open. It has one row per agent (Claude Code, Codex, OpenCode), each showing On, Off or Not installed, with an Enable or Disable button.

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

## Development

```sh
cd mods/pr-watch
node --test
herdr-app check .
```

### Demo and screenshots

`demo/` builds a separate Herdr window with fictional pull requests, so screenshots never show your own setup. The scene is `demo/demo.json`, with no dependencies beyond Node.

```sh
node demo/test/demo.test.mjs      # or: node --test demo/test/
node demo/build.mjs               # build the demo in /tmp/prw-demo and open its window
node demo/build.mjs --stop        # close the demo window
node demo/shoot.mjs               # rebuild each shot in demo.json and write docs/screenshots/
```

The demo uses its own Herdr home, never yours, and refuses any folder that holds your real one. Its stubs answer `gh` and the agents' status from the scene, so it never calls GitHub or writes to your agent configs. Screenshots need `magick` (ImageMagick) and a running Herdr.

The tests (40 of them) cover:

- `logic.js`: references, CI summaries, the dot, notifications, sorting, config, the layout check, and how a `gh pr create` result is read.
- `agents.js`: merging and removing the hook entries, checked against temporary copies of each agent's config files.
- `capture/record.mjs`: run end to end with a temporary Herdr home.

`github.js` and `main.js` need `gh` and a running Herdr. The fixture in `tests/fixtures/pr.json` is a GraphQL pull request node, so the parsing can be tested without GitHub.

## License

MIT. See [LICENSE](LICENSE).
