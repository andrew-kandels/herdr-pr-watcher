# Changelog

All notable changes to PR Watcher are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Each version is tagged in git as `v<version>`.

## [Unreleased]

## [1.2.0] - 2026-12-09

### Added

- **Label library:** every label you add is remembered, so the label form keeps offering it after no pull request uses it. The first run starts from the labels already on your pull requests.
- **Forget a label:** hover a label in the label form's list and click its × to remove it from the list. Pull requests keep their labels.

### Changed

- The label form lists every remembered label, sorted A to Z, not only the most used labels on your pull requests. It narrows as you type, and scrolls when the list is long. The form is taller to fit the list.

## [1.1.0] - 2026-12-08

### Added

- **Reset dots:** the header's ⋮ menu has "Reset dots". It makes every row's current state the baseline, so all dots go gray at once without opening anything on GitHub.

### Changed

- **Header menu:** the ⚙ and ⟳ buttons are now one ⋮ menu, with Settings, Refresh and Reset dots. The ⋮ button turns accent-colored while an agent's auto-add is on.
- The sign-in note points to Refresh in the ⋮ menu.
- The README and RECIPE describe the new menu, and the screenshots are retaken.

## [1.0.0] - 2026-12-02

### Added

- **Clear dot:** the right-click menu on a row has a "Clear dot" item. It makes the row's current state the baseline, so the dot goes gray without opening the pull request on GitHub.

### Changed

- **Your own activity is ignored:** your comments, reviews and review comments no longer change a row's dot. Activity from other people still does, with the same colors as before.
- **Snapshot format is versioned:** after updating, each tracked pull request's dot goes gray once on its first refresh, while its baseline is rebuilt.
- The README and RECIPE describe both changes.
