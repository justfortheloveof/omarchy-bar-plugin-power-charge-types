# Contributing

## Where things live

| Path | Purpose |
| --- | --- |
| `Panel.qml` | Upstream power panel plus marked fork additions |
| `Model.js` | Upstream file; keep byte-identical |
| `Utils.js` | Charge-type state, charge-ceiling text, battery-usage parsing, and the row-focus walk |
| `manifest.json` | Plugin metadata and `clonedFrom: omarchy.power` |
| `bin/charge-types` | Privileged helper |
| `install.sh`, `uninstall.sh` | Install/remove helper; uninstall offers to remove the polkit rule |
| `policy/power-charge-types.rules.example` | Optional, manually installed passwordless grant |
| `upstream.lock`, `tools/sync-upstream` | Pinned merge base and sync workflow |
| `tests/` | `utils.test.cjs` and `charge-types.test.cjs` |

## Relationship to upstream

`Panel.qml` and `Model.js` come from [`omacom/omarchy`][omarchy]'s `shell/plugins/panels/power/`. `Model.js` stays unchanged; `Panel.qml` contains marked additions and a few necessary edits. `manifest.json` is the only other changed upstream file; `Utils.js`, `bin/`, `policy/`, and `tests/` are new.

`manifest.json`'s `omarchy.clonedFrom: omarchy.power` makes this plugin replace the built-in panel. Panels have no API for another plugin to add a section, and `clonedFrom` does not layer panels. Keep `moduleName` and `ipcTarget` as `omarchy.power`; changing them breaks the bar slot and `omarchy-shell omarchy.power` IPC.

[omarchy]: https://github.com/omacom/omarchy

## Keeping `Panel.qml` mergeable

Treat `Panel.qml` as upstream-owned: add code in marked insertions, not by changing upstream lines. `git merge-file` treats markers as comments, so an upstream edit can still merge inside a fence; markers make the delta visible but do not protect it.

- Fence each inserted block with `// ---- charge-types: start ----` and `// ---- charge-types: end ----`.
- Add `// charge-types` to every edited upstream line.
- Add new functions, processes, and sections rather than reformatting, reordering, or tidying upstream code; overlapping edits conflict on every sync.

The intentional upstream-line edits are the keyboard-cursor hooks (`moveCursor`'s walk, `activateCursor`'s profile guard, `onMoveRequested`, `onActivateRequested`, the key catcher's `blocked`, and the profile button's `hasCursor` / `onHovered`), the `focusRow` resets when opening the panel and when the battery drops charge-limit support, the fenced probe hook in `refresh()`, the stats-row charge-limit `value` replaced by `Utils.ceilingText`, and the history `usage` source routed through the fork's `batteryUsageHours()` fallback. The fork no longer adds its own battery-health row or probe; upstream 4.6's Battery health row is kept as-is. Any new changed line also needs a tail marker. The coverage check rejects unmarked changes.

Third-party plugins receive the scoped `PluginShellApi` facade, whose `firstPartyServiceFor()` allowlist omits `omarchy.battery`; the upstream `batteryService` is therefore `null` here. The fork's `batteryUsageHours()` reads `$XDG_STATE_HOME/omarchy/battery/usage.json` (default `~/.local/state`) through a `WatchedFile` and parses it with `Utils.parseUsage()` as the history fallback, still preferring `batteryService.usage` if a shell exposes it. The battery service continues to write that file itself.

`Model.js` must stay byte-identical; upstream tests it in `test/shell.d/power-test.sh`. `manifest.json` cannot carry comment markers, so review its metadata delta in the diff. `Utils.js` is new and wholly fork-owned.

`bin/check` checks that fences balance and every `Panel.qml` addition against the pinned base is fenced or tail-marked. `tools/sync-upstream` also rejects unbalanced fences.

To test a merge against an upstream edit at a line this fork appends to, create an adversarial `theirs.qml` and run:

```bash
sha=$(sed -n 's/^sha=//p' upstream.lock)
git --git-dir=/tmp/omarchy-power-charge-types-upstream.git \
    show "$sha:shell/plugins/panels/power/Panel.qml" > /tmp/base.qml
cp /tmp/base.qml /tmp/theirs.qml   # then add an upstream edit to theirs.qml
git merge-file --diff3 -p Panel.qml /tmp/base.qml /tmp/theirs.qml > /tmp/merged.qml
```

An empty `||||||| base` conflict section means both sides only inserted lines; choose an order. Content in that section means an upstream-owned line was edited and should be avoided.

## Upstream sync

`upstream.lock` pins the common ancestor for each merge. Inspect the state and fork delta, then merge:

```bash
tools/sync-upstream --check    # report upstream and fork state; no changes
tools/sync-upstream --diff     # fork delta against the pinned base
tools/sync-upstream            # merge upstream
```

`--check` and `--diff` are read-only and can be combined. `--diff` shows the same fork delta before or after upstream moves; redirect it to validate the patch:

```bash
tools/sync-upstream --diff > fork.patch
git apply --check --reverse fork.patch
```

Files identical to the pinned base (normally `Model.js`) do not appear. The sync fetches `omacom/omarchy` to a bare mirror under `$TMPDIR` (`OMARCHY_UPSTREAM_MIRROR` can override it), then merges `Panel.qml`, `Model.js`, and `manifest.json` with `git merge-file --diff3`: current fork, pinned base, current upstream. Non-overlapping changes combine; conflicting hunks need resolution. The pin advances only after all files merge cleanly. Resolve and commit a conflict, then rerun the sync to merge from the still-pinned base and advance the pin.

### Track the installed release

Sync against the Omarchy **release branch installed on your machine**, not the `quattro` development branch. Releases form a fast-forward chain, usually; `quattro` can introduce APIs not present in any released shell. Update Omarchy first, then run `tools/sync-upstream`. Upstream has not always kept the release line a fast-forward chain: see [Pin exception (v4.5.0)](#pin-exception-v450) and [Pin exception (v4.6.3)](#pin-exception-v463) below.

A cloned panel depends on shell-provided types and singleton members. Newer panel code can silently fail to load on an older shell:

| Upstream commit | New API | Failure on an older shell |
| --- | --- | --- |
| `c231097d` | `ShellIpc` and its `qmldir` entry | `ShellIpc is not a type`; panel does not load |
| `b18ab495` | `Style.duration()`, `Style.reduceMotion` | Missing `Style` members |
| `201de1c0` | `BarIconButton.labelText` | `labelText` is not a property; the percentage label is not drawn |
| `4c1b4cb3` | `KeyboardPanel`'s `content:` and `loadedContent` | Unknown to the older `KeyboardPanel`; the panel body is not set up as written, and code that reaches into it fails |
| `84cfb939` | `Commons.I18n` (`t`, `formatNumber`) | `Commons.I18n` is undefined; labels and readings fail to evaluate |
| `8807715c` | `bar.shell.firstPartyServiceFor("omarchy.battery")` | Without the battery service the guarded lookup returns `null`; power-profile sync and the history chart lose their reactive source |
| `f7bdd837` | `ToggleSwitch`, `Style.selectedStateColor`, `Style.easeOut` in the power panel | Missing `qs.Ui` type or `Style` members fails panel load or stops the controls rendering |
| `f7bdd837` | `omarchy-battery-status --shell` threshold, health, and sleep fields (`limit_supported`, `limit_mode`, `limit_state`, `health`, `sleep_duration`, `sleep_drain_pct`, `sleep_drain_pct_hr`, `sleep_drain_w`, `sleep_mode`, `sleep_s0ix`) | Older shells emit no fields; the charge-limit section stays hidden, Battery health is omitted, and sleep rows disappear |
| `f3efe080` | `PanelToolTip` and the `omarchy.battery` usage-history fields | Older shells lack tooltip and history data; the chart stays empty and the sleep tooltip is unavailable |

### Pin exception (v4.5.0)

`tools/sync-upstream` refuses to merge when the pinned base is not an ancestor of the release branch. Upstream rebased the v4.x release line between v4.0.6 and v4.5.0, so the v4.0.6 tag is not an ancestor of `v4-5-0`, and no commit on `v4-5-0` has the base's `Panel.qml`. The v4.5.0 merge was therefore run by hand: a three-way merge against the v4.0.6 files, with `sha` set to the `v4-5-0` tip by hand. The lock's header says only the tool changes `sha`; this is the one exception. It is safe because the merged file already contains the full delta, so no version is skipped. The sync commit's message has the details.

### Pin exception (v4.6.3)

`v4-5-0` is not an ancestor of `v4-6-3` (merge-base `958254e`), so `tools/sync-upstream` refuses the merge. The v4.6.3 merge was therefore run by hand: a three-way merge against the `v4-5-0` files, with `sha` set by hand to the `v4-6-3` tip (`470ba00c2fc246eaa5903863d9a81c48225687e1`) and `branch` set to `v4-6-3`. The lock's header notes this exception, and `tools/sync-upstream` is unchanged. As with the v4.5.0 exception, it is safe because the merged file already contains the full delta, so no version is skipped; the sync commit's message has the details.

The tool also cannot re-pin when a fork change and an upstream change touch the same line: each re-run reports the same conflict again, because the resolved file still differs from both the base and upstream there. Expect to set `sha` by hand after resolving that kind of conflict, and say so in the commit.

Until Omarchy is updated, `--check` reporting upstream drift is informational. It also warns if `upstream.lock`'s `branch=` differs from the installed release. After syncing, run `bin/check`; it verifies `Model.js` and checks that `Panel.qml` does not outrun the installed shell API.

## Checks

Run `bin/check` before committing. It is CI's check entry point plus local Omarchy-shell checks. Failures exit non-zero; unavailable environment-dependent stages are reported as skipped.

| Check | Detects |
| --- | --- |
| `bash -n` | Invalid shell syntax |
| `bin/check-agent-files` | Publishable agent-instruction files |
| `manifest.json` parse / `omarchy plugin validate` | Invalid JSON or manifest schema |
| Both `node --test` suites | Test failures |
| Fork marker balance / coverage | Unbalanced fences or unmarked `Panel.qml` changes (balance also runs in CI) |
| `Model.js` vs pinned upstream | Any divergence (also runs in CI) |
| `qmllint` type resolution / `Style` members | Shell APIs missing from the installed Omarchy |
| `tools/sync-upstream --check` | Reports sync state; does not fail |

Keep `Model.js` unchanged and keep every fork addition marked. The shell checks guard against a cloned panel silently failing to load because it uses an API newer than the installed Omarchy. Type resolution uses `qmllint` (excluding `signal-handler-parameters`, which upstream also reports); the separate `Style` check is needed because `qmllint` cannot detect missing members on a resolved singleton. `qmllint`'s exit code, not its warning text, indicates parse failure.

The shell API stages need `$SHELL_DIR`; type resolution also needs `qmllint` (searched under `/usr/lib/qt6/bin` and its `x86_64-linux-gnu` variant, then `PATH`). Each stage reports its own skip reason. The shell API checks cannot run in CI; the `Style` check can run wherever `$SHELL_DIR` exists.

## Tests

```bash
node --test tests/utils.test.cjs
node --test tests/charge-types.test.cjs
```

Tests need no root, battery, or `/sys` access. The helper's privileged path uses `unshare -r` and a temporary sysfs tree, leaving the host untouched. The first suite covers shared logic, charge-type state mapping, the `focusRow` walk, `ceilingText`, battery-usage parsing, notifications, and `pkexec` gating; the second covers helper arguments, exit codes, writes, the shared helper path, and source-text checks for the merged panel. The kernel-rejected-write case cannot be exercised with a plain file, so its test checks the validation rather than simulating a rejection.

## Keyboard navigation

The panel uses upstream 4.6's `cursorActive` / `focusRow` / `profileIndex` navigation. `focusRow` is one of `""` (unarmed), `"limit"`, `"topup"`, `"profile"`, or `"charge"`. The available rows are collected in display order in `moveCursor`: `limit` when `chargeLimitSupported`, `topup` when `showTopUpButton`, `profile` when profiles exist, and `charge` when `chargeTypesReady`.

- `h`/`l` and left/right change the profile index while on the profile row (or arm onto the profile row from unarmed); they never leave the profile row.
- `j`/`k` and up/down walk the available rows via `Utils.moveFocus(focusRow, profileIndex, dx, dy, rows, profileCount)`; movement is clamped, does not wrap, and lights one row. From unarmed, the first move selects the first available row in that direction (down the first row, up the last, left/right the profile row when available).
- Return/Space activates the focused row: `limit` toggles the charge limit, `topup` toggles one-time top-up, `profile` sets the selected profile, and `charge` opens the dropdown through `panel.loadedContent.chargeDropdown.open()`. Hover claims focus only on available rows.
- While the popup is open, the panel key catcher is blocked so the popup receives `j`/`k`, Return, and Esc. On close, focus returns to the charge row when it is ready, or the cursor is left unarmed.
- An unavailable charge row is skipped, so keyboard users cannot focus the install-needed caption.
- Reopening the panel resets the cursor to unarmed (`focusRow = ""`). Within a session it stays on the last row, including after hover ends, matching upstream's `cursorActive` behavior.

The shared `Dropdown` forces a bold label; making it regular would require replacing it and losing its tab-focus and popup handling. The cursor hooks are the only feature edits to upstream-owned keyboard code; preserve upstream's `moveCursor`, `activateCursor`, and `setProfile` behavior outside the fork markers. See [Keeping `Panel.qml` mergeable](#keeping-panelqml-mergeable) before changing those lines.

## Security

See the README's [privileged-helper explanation](../README.md#how-the-privileged-part-works) before changing `bin/charge-types`, `install.sh`, `uninstall.sh`, or `policy/`. Preserve these invariants:

- The installed root-owned copy is the only elevated helper; it takes no path from its caller and writes only listed charge types.
- The helper never re-executes itself; `set` only runs when invoked as root.
- `install.sh` never installs the example polkit rule. System-wide passwordless authorization is opt-in.

## Not allowed in this tree

Do not include `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `SKILL.md`, `.claude/`, `.cursor/`, or other files recognized by `bin/check-agent-files`. The plugin is copied to a path coding agents discover, and the marketplace rejects these files; `bin/check` enforces the rule. Also exclude symlinks within the plugin, personal paths, secrets, and machine-specific fixtures or history.
