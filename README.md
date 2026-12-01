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

The screenshots in this README are taken from a demo, not from a real Herdr setup. The demo opens a second, separate Herdr window that shows only the PR Watcher panel, filled with fictional repositories, people and pull requests. Your own Herdr window, spaces, terminals and saved pull requests are never read or changed. This keeps the screenshots safe to publish, and it means they can be retaken whenever the panel changes.

The demo has three parts:

- **`demo/demo.json`** describes the scene: which pull requests exist, the color of each dot, their labels and their ages (ages are measured from build time, so they stay current). It also lists the shots to take, and the extra setup each one needs.
- **`demo/build.mjs`** builds the demo in `/tmp/prw-demo` and opens its window. It copies the mod there, adds a panel-only layout and seeds the saved data. It also swaps `gh` and the agents' status for stubs that answer from the scene, so the demo never calls GitHub or writes to your agent configs. It refuses any folder that holds your real Herdr home.
- **`demo/shoot.mjs`** rebuilds each shot, captures the window with Herdr's own `herdr-app shot`, crops it to the panel (or to the center, for the label form) and writes the result to `docs/screenshots/`. It closes the demo window when it finishes.

```sh
node --test demo/test/            # check the scene and the demo's stubs
node demo/build.mjs               # build the demo and open its window
node demo/build.mjs --stop        # close the demo window
node demo/shoot.mjs               # retake every shot in demo.json
node demo/shoot.mjs panel         # retake one shot by name
```

Screenshots need [ImageMagick](https://imagemagick.org) (`magick`) and Herdr installed.

#### When a feature changes the panel

Whenever you add or change a feature that shows up on screen, update the screenshots in the same change:

1. **Update the scene** in `demo/demo.json` so it shows the new feature: a new dot state, a label, a section. The build fails if a dot in the scene would not come out as written, so a wrong scene can't slip through.
2. **Add a shot** to the `shots` list if the feature needs its own picture. A shot can open the auto-add section (`"autoOpen": true`) or the label form (`"labelForm"`). Other menus and dialogs can't be opened from the demo yet, so a new one needs a small addition to `patchMain` in `demo/build.mjs`.
3. **Run the checks:** `node --test demo/test/`.
4. **Retake the shots:** `node demo/shoot.mjs`, then open the images in `docs/screenshots/` and check them.
5. **Reference the image** in the README, next to the feature, with a short caption, for example `![alt text](docs/screenshots/name.png)`.
6. **Commit the images** with the change, so the README never shows an old screen.

#### Tests

- The mod's tests (49) cover `logic.js`: references, CI summaries, the dot, notifications, sorting, config, the layout check, reading a `gh pr create` result, labels, and multi-URL paste. They also cover `agents.js`, checked against temporary copies of each agent's config files, and `capture/record.mjs`, run end to end with a temporary Herdr home.
- The demo's tests (8) check the scene, the dot targets, the guard against your real home, the label-form patch, and that each stub exports what the mod imports from it.
- `github.js` and `main.js` need `gh` and a running Herdr. The fixture in `tests/fixtures/pr.json` is a GraphQL pull request node, so parsing can be tested without GitHub.

## License

MIT. See [LICENSE](LICENSE).
