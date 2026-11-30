# Local setup notes

- **Keyboard first.** The user works almost entirely with the keyboard. Every transition must
  leave the keyboard somewhere useful, with no mouse needed: opening/closing popups and dialogs
  (Cancel/Esc returns focus to exactly where it was: same pane, same cursor, same scroll),
  switching tabs/spaces, picking from lists, leaving inputs. Test each new flow keys-only.

- Layout `ninja_layout` (clone of `main`) is the daily layout. Its Changes panel block
  uses mod `git-changes` (clone of `changes`): Git Extensions style staging.
  - Unstaged / Staged sections, `+`/`−` per file, double-click a file to toggle,
    Stage all / Unstage all.
  - Diff is collapsed by default; click a file to open it. Click/drag +/- lines,
    `@@` toggles a hunk, shift-click extends a range; `s`/`u` stage/unstage the
    picked lines (or the open file). `git apply --cached [-R] --recount`.
  - Diff rows are in a v_virtual_list: no per-row handlers (they throw). Selection
    is hit-tested on the wrapper's mouse events via a VirtualListScrollHandle.
  - Commit commits only staged files (no `add -A`).
- Keyboard panel navigation (ninja_layout only): sidebar mods are clones `nav-spaces`,
  `nav-agents`; they and `git-changes` are `"focusable": true` and take the
  keyboard on pane.go's "focus" command. `keys.json` section `layout:ninja_layout`
  maps alt-up/down to pane.go (global alt-up/down = agent.next/prev elsewhere).
  - Spaces/Agents: up/down move an accent-outlined cursor, Enter/Space opens it.
  - Changes: up/down walk Unstaged then Staged files, opening each diff.
  - No blur event: a 250 ms timer redraws once when the keyboard leaves.
- Resize (ninja_layout): ctrl-shift-arrows. Terminals: `layout:ninja_layout` routes them to
  `git-status.resize-<dir>`: split tab -> pane.resize; lone terminal -> left/right
  move the panel's divider (sidebar's when the panel is hidden). Focused nav-spaces/nav-agents/git-changes get
  `<mod>.resize-<dir>` via `mod:<name>` key sections and call `layout.resize`
  (sidebar px, spaces/agents weights, panel px), 40 px / 15% steps.
- `commands` mod (own, first sidebar block, above Spaces, in ninja_layout): saved commands in
  its localStorage. Click/Enter = `hc send <terminal> <text>` (paste + Enter) to
  the shown tab's focused terminal; Tab = clipboard + `terminal.paste` (no Enter,
  overwrites the clipboard) and focuses that terminal. a/+ add, e/F2/double-click
  edit, Delete/Backspace remove. ctrl-shift-up/down: Commands | Spaces divider.
- Git history (ninja_layout): status bar is `git-status` (clone of workspace-status,
  focusable). Clicking the branch (or Enter/Up when focused via alt-down) opens
  `git-history` as a frameless window whose bottom strip is a tab drawn over the
  branch label (bounds cached from on_window_mouse_move). Picking a commit sets
  shared "git.view" {root, sha}; `git-changes` then shows it: HEAD = amend mode
  (staged = index vs parent, button Amend), older = read-only with
  "Edit (rebase)" (`rebase -i --autostash` with sequence.editor sed pick->edit),
  rebase banner with Continue/Abort. Refuses when merges follow the commit.
  The branch label is read by `git-status` itself (`git branch --show-current`, every 2 s; short
  hash + "(detached)" otherwise), not from Herdr's space.branch. History dims commits already in
  `refs/remotes/origin/main` (const BASE in git-history).
- When creating a mod folder, write mod.json FIRST: Herdr docks a folder it sees
  without one into the shown layout (happened twice; removed by hand).
- git-changes line mode: Enter on an open file; ↑↓ cursor, Shift+↑↓ select,
  Space toggle line/hunk, s/u stage/unstage (cursor line if nothing picked),
  Esc clears picks then leaves. `c` / "Comment (c)": comment box; submit pastes
  "path:lines (scope)" + ```diff excerpt``` + comment into the tab's agent pane
  via clipboard + terminal.paste (no Enter), then refocuses the panel.
- git-changes edit mode: `e` / "Edit (e)" swaps the diff for Herdr's Editor
  (EditorState, as the Files viewer but editable) on the working-tree file at the
  cursor line. Ctrl+S saves (writeTextFile with the opened text as expected;
  remote: sh printf), Esc returns (twice if unsaved). Not in read-only commits.
- Rebuilt from these notes on 2026-11-24. `kbnav.js` (keyboard nav + resize helpers) is copied
  into nav-spaces, nav-agents, commands, git-changes and git-status: mods can't import across
  folders, so edit every copy. Untracked files stage whole-file only (no line picks).
- Quick open (ninja_layout, ctrl-shift-p): `quick-open` popup, files (git ls-files) and Herdr
  commands fuzzy-ranked together; `/` files only, `>` commands only. A file opens as a new tab
  with mod `file-edit` (props {path, on}); its tab is named after the file, which is how each
  editor finds its own pane (props carry no pane id). Switching back to the tab refocuses the
  editor at its cursor; cursors persist per file in localStorage. Ctrl+S saves.
  Ctrl+Shift+W/X in an editor go to `file-edit.close`: unsaved → `save-prompt` dialog
  (Save / Don't save / Cancel); the tab pill's × can't be intercepted.
- git-changes: `r` / Reset discards picked lines or the open file after Herdr's `confirm`
  dialog (unstaged: back to index; staged: back to HEAD in index + worktree). Commit box is a
  5-line textarea: ↓ past the last file enters it, ↑ on its first line leaves (via key-up:
  the textarea eats ↑ presses), Ctrl+Enter commits.
- git-changes: Ctrl+↑/↓ (keys.json `mod:git-changes` → git-changes.scroll-up/down) scroll the open diff 3 rows (cursor/selection unchanged; not in edit mode).
  When the open file leaves its list (stage/unstage/reset, whole file or last lines), the file now
  at its index in that list opens (the previous one if it was last); an emptied list closes the diff.
