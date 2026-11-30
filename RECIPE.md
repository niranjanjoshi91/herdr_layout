# ninja_layout

A keyboard-first Herdr window for working on git repos with agents. A left
sidebar stacks saved commands, spaces and agents. The right panel is a
Git Extensions style Changes view where you stage single lines. A status bar
opens commit history, and Ctrl+Shift+P opens any repo file in an editor tab.
Every flow works with keys only.

![ninja_layout](preview.png)

## What you see

Left to right:

- **Sidebar**, 268px (min 44, max 480), `chrome` background:
  - Brand bar, 46px, shipped `workspace-chrome`, drags the window.
  - **Commands**, weight 0.6 (min 60): saved one-line commands.
  - **Spaces**, weight 1 (min 90): spaces with colored avatars, worktrees
    under their checkout, branch and ahead/behind only when unusual.
  - **Agents**, weight 1 (min 90): agents grouped or by priority.
  - Footer, 69px: `workspace-chrome` with `{footer: true}`.
- **Work** column:
  - Tab bar, 42px, shipped `tabs`, drags the window.
  - Body row (padding 8, gap 8): the active tab's panes (radius 10,
    1px `border`, `accent` on focus, 30px `pane` header, always shown), and a
    right panel, 368px (min 280, max 1600), hidden at start. The panel is a
    stack of shipped `files` and `git-changes`.
  - Status bar, 28px: `git-status`, with the branch label.

The colors come from theme tokens only (`canvas`, `chrome`, `background`, `border`, `accent`),
so any theme works.

## How it behaves

- **Panel focus:** `alt-up` / `alt-down` run `pane.go`, which moves the
  keyboard between terminals, sidebar lists, Changes and the status bar. A
  focused list shows an accent-outlined cursor. Up/down move it, and Enter
  or Space opens the item. When the keyboard leaves, the cursor clears
  within 250 ms.
- **Resize:** `ctrl-shift-arrows`. In a terminal, a split tab resizes its
  panes. A lone terminal moves the panel's divider, or the sidebar's when
  the panel is hidden. In a focused list, the keys resize that list. Steps
  are 40px or 15%.
- **Commands:** click or Enter sends the text plus Enter to the shown tab's
  focused terminal (`hc send`). Tab pastes it with no Enter and focuses
  that terminal. `a`/`+` adds a command, `e`/F2/double-click edits one,
  Delete/Backspace removes one. Commands are kept in the mod's localStorage.
- **Changes:** Unstaged and Staged sections, `+`/`−` per file,
  double-click toggles a file, plus Stage all and Unstage all. A click opens
  a file's diff. Click or drag +/- lines, `@@` toggles a hunk, shift-click
  extends the pick. `s`/`u` stage or unstage the picks. Enter starts line
  mode (↑↓, Shift+↑↓, Space, s/u, Esc). `c` comments: it pastes the path,
  lines, diff excerpt and your comment into the tab's agent pane. `r` resets
  after a confirm. `e` edits the file in place (Ctrl+S saves). Ctrl+↑↓
  scrolls the diff. The commit box holds up to 5 lines: ↓ past the last file
  enters it, and Ctrl+Enter commits the staged files only.
- **History:** click the branch, or press Enter/↑ in the focused status bar.
  The label comes from `git` (every 2 s) and shows the short hash on a
  detached HEAD. A frameless popup opens, its tab drawn over the branch label.
  Commits already in `origin/main` are dimmed, so the ones on top stand out. Picking HEAD
  puts Changes in amend mode. Picking an older commit makes Changes
  read-only, with "Edit (rebase)". During a rebase a banner shows Continue
  and Abort.
- **Quick open:** `ctrl-shift-p`. One fuzzy bar ranks repo files
  (`git ls-files`) and Herdr commands together. Start with `/` for files only,
  or `>` for commands only. A file opens as a new `file-edit` tab, and
  Ctrl+S saves it. Closing unsaved work asks Save / Don't save / Cancel. The
  cursor position is kept per file.

## Built from

- Layout `layouts/ninja_layout.json`, a clone of shipped `main` 0.1.18.
  Node tree: `root` row → `sidebar` column (`brand`, `sidebar-lists` column
  [`commands`, `spaces`, `agents`], `sidebar-footer`) + `work` column
  (`tabs`, `work-body` row [`main` active-tab block, `panel` column →
  `panel-body` stack (`files`, `changes`)], `status`).
- Own mods: `commands`, `nav-spaces` (clone of `spaces`), `nav-agents`
  (clone of `agents`), `git-changes` (clone of `changes`), `git-status`
  (clone of `workspace-status`), `git-history` (popup), `quick-open` (popup
  overlay at top, 640×440), `file-edit` (tab pane, props `{path, on}`) and
  `save-prompt` (dialog, props `{name}`).
- Shipped mods used: `workspace-chrome`, `tabs`, `pane`, `files`, `confirm`,
  `menu` and `machine-add`.
- Shared state: `git.view` `{root, sha, subject}` and `git.focus`.
- `keys.json` sections: `layout:ninja_layout` (alt-up/down, ctrl-shift-arrows,
  ctrl-shift-p) and `mod:<name>` for each focusable mod.
- Programs run: `git` (diff, apply --cached, commit, log, rebase,
  ls-files), `rg`/`find` (the file fallback), `sh` and `hc send`. Nothing is
  fetched from the network.

## Watch out

- Mods can't import across folders, so `kbnav.js` is copied into
  nav-spaces, nav-agents, commands, git-changes and git-status. Edit every
  copy.
- Diff rows sit in a `v_virtual_list`, so per-row handlers throw. Hit-test
  on the wrapper's mouse events through a VirtualListScrollHandle instead.
- There is no blur event. A 250 ms timer redraws once after the keyboard
  leaves.
- The textarea eats ↑ presses. Leave the commit box on key-up.
- The tab pill's × can't be intercepted. Only Ctrl+Shift+W/X go through the
  save prompt.
- Shift+Delete is the editor's own cut key. Line delete is Alt+Delete.
- Write `mod.json` first when creating a mod folder. Otherwise Herdr docks
  the folder into the shown layout.
- Untracked files stage as whole files only, with no line picks.
- Rebase refuses when merge commits follow the picked commit.

## Done when

- `herdr-app check mods/<name>` passes for all 9 mods.
- `layout.switch {name: "ninja_layout"}` shows the sidebar with Commands,
  Spaces and Agents, plus the tab bar and the status bar with the branch.
- `alt-down` from a terminal reaches the status bar, and Enter there opens
  the history popup.
- In a dirty repo, picking two `+` lines and pressing `s` stages only those
  lines (`git diff --cached` shows them).
- `ctrl-shift-p`, then typing a file name and Enter, opens an editor tab.
  Editing it and pressing Ctrl+Shift+W asks to save.
