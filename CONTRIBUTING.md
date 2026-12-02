# Contributing to PR Watcher

This page covers how to run the tests, build the demo window and retake the README screenshots.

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

## Releases

PR Watcher uses [Semantic Versioning](https://semver.org/). Record each set of changes in `CHANGELOG.md` as you make them, under `## [Unreleased]`, grouped as Added, Changed, Fixed or Removed. When you push a set of changes as a release:

1. Move the `[Unreleased]` entries under a new `## [x.y.z] - YYYY-MM-DD` heading, and leave `## [Unreleased]` empty above it.
2. Commit the change and the changelog together, and push the branch.
3. Tag that commit with an annotated tag: `git tag -a vx.y.z -m "vx.y.z" && git push origin vx.y.z`.

Use a patch number for fixes, a minor number for new features, and a major number for changes that break existing setups, such as a new snapshot format or a renamed block id.
