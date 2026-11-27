// Git Extensions style Changes panel (ninja_layout; clone of the shipped `changes`).
// Unstaged / Staged sections, +/− per file, double-click toggles, Stage all / Unstage all.
// A file's diff opens on click (collapsed by default). Lines: click/drag +/- rows, `@@` toggles
// its hunk, shift-click extends; s/u stage/unstage the picks via `git apply --cached [-R] --recount`.
// Commit commits only staged files. Shared "git.view" {root, sha} (set by git-history): HEAD is
// amend mode, an older commit is read-only with "Edit (rebase)"; a rebase shows Continue/Abort.
// Asks Herdr for the keyboard (pane.go up, then right) when shared "git.focus" (set by git-history) changes.
// A click anywhere in the panel (outside inputs) takes the keyboard.
// Commit box: up to 5 lines (a viewed commit shows its message there, read-only); ↓ past the last file enters it, ↑ on its first line leaves, Ctrl+Enter commits.
// Staging/unstaging/resetting the open file (it leaves its list) opens the next file of that list.
// Keyboard (focusable): Ctrl+↑↓ scroll the diff, files ↑↓, Enter → line mode (↑↓, Shift+↑↓, Space, s/u, Esc), c comment (file or lines), r reset (confirm), e edit.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Scrollbar, ScrollHandle, v_virtual_list, VirtualListScrollHandle, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, theme, settings, window, shared, setShared, notify, run, openOverlay } from "herdr";
import { Keyboard, DIRS, vertical, resizePx, STEP_PX, passModified } from "./kbnav.js";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const FOCUS_WINDOW_MS = 2000, FOCUS_STEP_MS = 300, FOCUS_PATH = ["up", "right", "right", "right"], POLL_MS = 2000, MAX_LINES = 3000, MAX_FILES = 1000, MESSAGE_ROWS = 5, FILES_MAX_PX = 260, FILE_ROW_PX = 26, HEADER_ROW_PX = 28, MESSAGE_LINE_PX = 18, SCROLL_ROWS = 3;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.64;
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));
const isChange = (r) => r?.kind === "+" || r?.kind === "-";
const short = (sha) => sha?.slice(0, 7) ?? "";

function location() {
  const f = focused(), space = spaces().find((s) => s.active);
  const inSpace = (p) => p.terminal && space?.tabs.some((t) => t.id === p.tab);
  const pane = panes().find((p) => p.tab === f?.tab && p.focused && p.terminal) ?? panes().find(inSpace); // editor tabs: a sibling terminal
  return { cwd: pane?.cwd || space?.folder, on: space?.machine ?? null };
}
const locKey = () => JSON.stringify(location());

// Header lines (diff --git … +++) and numbered rows from the first @@ on.
function parseDiff(text) {
  const lines = text.replace(/\n$/, "").split("\n"), first = lines.findIndex((l) => l.startsWith("@@"));
  if (first < 0) return { header: [], rows: [] };
  let old = 0, nu = 0, hunk = -1;
  const rows = lines.slice(first, first + MAX_LINES).map((line, i) => {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line), kind = m ? "@" : line[0] ?? " ";
    if (m) { old = +m[1]; nu = +m[2]; hunk++; return { i, kind, hunk, line, text: line }; }
    const r = { i, kind, hunk, line, raw: line.slice(1), text: untab(line.slice(1)) || " " };
    if (kind === "-") r.old = old++;
    else if (kind === "+") r.new = nu++;
    else if (kind === " ") { r.old = old++; r.new = nu++; }
    return r;
  });
  return { header: lines.slice(0, first), rows };
}

// A patch of the picked lines only. Unpicked lines that exist on the side the patch applies to
// become context (`-` forward, `+` reversed); the others are dropped. --recount fixes the counts.
function partialPatch(header, rows, picked, reverse) {
  const out = [...header], keepAsContext = reverse ? "+" : "-";
  for (const hunk of new Set(rows.map((r) => r.hunk))) {
    const hr = rows.filter((r) => r.hunk === hunk);
    if (!hr.some((r) => isChange(r) && picked.has(r.i))) continue;
    out.push(hr[0].line);
    let kept = true;
    for (const r of hr.slice(1)) {
      if (r.kind === "\\") { if (kept) out.push(r.line); continue; }
      kept = true;
      if (r.kind === " " || (isChange(r) && picked.has(r.i))) out.push(r.line);
      else if (r.kind === keepAsContext) out.push(" " + r.raw);
      else kept = false;
    }
  }
  return out.join("\n") + "\n";
}

export default class GitChanges extends View {
  init(_props, cx) {
    this.unstaged = []; this.staged = []; this.commitFiles = [];
    this.open = null; // {path, section}
    this.diff = { header: [], rows: [] };
    this.picked = new Set(); this.anchor = null; this.cursorRow = 0;
    this.mode = "files";
    this.diffScroll = VirtualListScrollHandle.new();
    this.filesScroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Commit message (Ctrl+Enter commits)" });
    this.input.set_auto_grow(1, MESSAGE_ROWS);
    this.input.on("change", (_e, cx) => { this.upAt = null; cx.notify(); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.commentInput = InputState.new({ placeholder: "Comment for the agent (Enter sends, Esc cancels)" });
    this.commentInput.on("submit", (_e, cx) => this.sendComment(cx));
    this.kb = new Keyboard(cx, (c, cx) => this.command(c, cx));
    // A request made just before this copy started (the panel was hidden) still counts.
    const asked = shared("git.focus");
    this.focusSeen = asked && Date.now() - asked > FOCUS_WINDOW_MS ? asked : null;
    // Herdr must hand the keyboard over itself (pane.go), or its own pane.go loses track of
    // where the keyboard is. Up first (leaves the full-width status bar), then right: the panel
    // is rightmost. Stops once "focus" arrives.
    cx.timer.every(FOCUS_STEP_MS, () => {
      const req = shared("git.focus");
      if (req && req !== this.focusSeen) { this.focusSeen = req; this.focusSteps = [...FOCUS_PATH]; }
      if (this.kb.handle.is_focused()) this.focusSteps = [];
      if (this.focusSteps?.length) run("pane.go", { direction: this.focusSteps.shift() });
    });
    cx.timer.every(POLL_MS, (cx) => { if (window()?.active !== false && window()?.visible !== false) this.refresh(cx); });
    this.refresh(cx);
  }

  command(c, cx) {
    if (c === "reset") return this.doReset(cx);
    if (c === "focus") { if (!this.pendingReset) this.mode = "files"; this.focusSteps = []; }
    else if (DIRS[c] && !vertical(c)) resizePx("panel", -DIRS[c] * STEP_PX);
    else if (c === "save") this.saveEdit();
    else if ((c === "scroll-up" || c === "scroll-down") && this.open && !this.editor) this.scrollDiff(c === "scroll-up" ? -SCROLL_ROWS : SCROLL_ROWS);
  }

  git(args) { return exec("git", args, { cwd: this.root, on: this.on }); }

  async run(args) {
    const r = await this.git(args);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
    return r.stdout;
  }

  // The view git-history picked, when it is about this repo.
  view() {
    const v = shared("git.view");
    if (!v || v.root !== this.root) return null;
    return { ...v, amend: v.sha === "HEAD" || v.sha === this.head };
  }

  // What Staged compares the index with: HEAD, or HEAD's parent while amending.
  base() { return this.view()?.amend ? (this.parent ?? EMPTY_TREE) : (this.head ? "HEAD" : EMPTY_TREE); }

  refresh(cx) {
    if (this.loading || this.busy || this.editor) return;
    const { cwd, on } = location(), key = locKey();
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        if (key !== this.where) {
          const top = await exec("git", ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { cwd, on });
          this.where = key;
          if (top.code !== 0) { this.root = null; this.reset(); this.error = "Not a git repository"; return; }
          const [root, gitDir] = top.stdout.trim().split("\n");
          if (root !== this.root) this.reset();
          Object.assign(this, { root, gitDir, on, error: null });
        }
        if (!this.root) return;
        const st = await this.git([...READ, "status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"]);
        if (st.code !== 0) throw new Error(st.stderr);
        this.head = /# branch\.oid ([0-9a-f]+)/.exec(st.stdout)?.[1] ?? null;
        const parent = await this.git(["rev-parse", "-q", "--verify", "HEAD^"]);
        this.parent = parent.code === 0 ? parent.stdout.trim() : null;
        const view = this.view();
        const rebase = await readTextFile(`${this.gitDir}/rebase-merge/head-name`, { on: this.on }).catch(() => null);
        const amendStaged = view?.amend ? await this.run([...READ, "diff", "--cached", "--name-status", "-z", this.base()]) : undefined;
        const commitFiles = view && !view.amend ? await this.run(["diff-tree", "--no-commit-id", "-r", "-z", "--name-status", "--root", view.sha]) : undefined;
        this.rebasing = rebase !== null;
        const sig = [st.stdout, rebase, JSON.stringify(view), amendStaged, commitFiles].join("\u0001");
        if (sig === this.sig) return;
        this.sig = sig;
        const was = this.open ? this.sectionFiles(this.open.section).findIndex((f) => f.path === this.open.path) : -1;
        this.parseStatus(st.stdout, amendStaged, commitFiles);
        const listed = this.sections().flatMap(([s, files]) => files.map((f) => `${s}:${f.path}`));
        if (this.open && !listed.includes(`${this.open.section}:${this.open.path}`)) {
          const files = this.sectionFiles(this.open.section), next = was >= 0 && files[Math.min(was, files.length - 1)];
          if (next) { this.select(next.path, this.open.section); this.mode = "files"; await this.loadDiff(); } else this.closeDiff();
        } else if (this.open) await this.loadDiff();
        if (view?.amend && this.amendFor !== this.head) { this.amendFor = this.head; this.input.set_value((await this.run(["log", "-1", "--format=%B"])).trim()); }
        const shown = view && !view.amend ? view.sha : null;
        if (shown !== this.messageFor) { this.messageFor = shown; this.message = shown ? (await this.run(["log", "-1", "--format=%B", shown])).trim() : ""; }
        if (!view?.amend && this.amendFor) { this.amendFor = null; this.input.set_value(""); }
      } catch (e) { this.error = String(e.message ?? e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  reset() {
    this.unstaged = []; this.staged = []; this.commitFiles = []; this.sig = null; this.amendFor = null; this.rebasing = false;
    this.closeDiff(); this.stopEdit();
  }

  parseStatus(out, amendStaged, commitFiles) {
    const unstaged = [], staged = [];
    for (const e of out.split("\0")) {
      if (e.startsWith("? ")) unstaged.push({ path: e.slice(2), status: "?" });
      else if (e.startsWith("u ")) unstaged.push({ path: e.split(" ").slice(10).join(" "), status: "U" });
      else if (e.startsWith("1 ")) {
        const f = e.split(" "), path = f.slice(8).join(" "), [x, y] = f[1];
        if (y !== ".") unstaged.push({ path, status: y });
        if (x !== ".") staged.push({ path, status: x });
      }
    }
    const nameStatus = (text) => {
      const p = text.split("\0").filter(Boolean), files = [];
      for (let i = 0; i + 1 < p.length; i += 2) files.push({ status: p[i][0], path: p[i + 1] });
      return files;
    };
    this.unstaged = unstaged.slice(0, MAX_FILES);
    this.staged = amendStaged !== undefined ? nameStatus(amendStaged) : staged.slice(0, MAX_FILES);
    this.commitFiles = commitFiles !== undefined ? nameStatus(commitFiles) : [];
  }

  sections() {
    const view = this.view();
    if (view && !view.amend) return [["commit", this.commitFiles]];
    return [["unstaged", this.unstaged], ["staged", this.staged]];
  }

  sectionFiles(section) { return this.sections().find(([s]) => s === section)?.[1] ?? []; }

  status(path, section) { return (section === "staged" ? this.staged : section === "commit" ? this.commitFiles : this.unstaged).find((f) => f.path === path)?.status; }

  async loadDiff() {
    const { path, section } = this.open, view = this.view();
    this.untracked = section === "unstaged" && this.status(path, section) === "?";
    let text;
    if (section === "commit") {
      const hasParent = (await this.git(["rev-parse", "-q", "--verify", `${view.sha}^`])).code === 0;
      text = await this.run(hasParent ? [...DIFF, `${view.sha}^`, view.sha, "--", path] : ["show", "--format=", "--no-color", view.sha, "--", path]);
    } else if (section === "staged") text = await this.run([...READ, ...DIFF, "--cached", this.base(), "--", path]);
    else if (this.untracked) {
      const body = await readTextFile(`${this.root}/${path}`, { on: this.on }).catch(() => null);
      const lines = body === null || body.includes("\0") ? null : body.replace(/\n$/, "").split("\n");
      text = lines ? [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join("\n") : "";
    } else text = await this.run([...READ, ...DIFF, "--", path]);
    if (this.open?.path !== path || this.open?.section !== section) return;
    this.diff = parseDiff(text);
    this.picked = new Set([...this.picked].filter((i) => i < this.diff.rows.length));
    this.cursorRow = Math.min(this.cursorRow, Math.max(0, this.diff.rows.length - 1));
  }

  pick(path, section, cx) {
    const same = this.open?.path === path && this.open?.section === section;
    if (same) { this.closeDiff(); cx.notify(); return; }
    this.openFile(path, section, cx);
  }

  select(path, section) {
    this.stopEdit();
    this.open = { path, section }; this.diff = { header: [], rows: [] }; this.picked = new Set(); this.anchor = null; this.cursorRow = 0; this.note = null;
    const rows = this.sections().flatMap(([s, files]) => [null, ...files.map((f) => `${s}:${f.path}`)]);
    this.filesScroll.scroll_to_item(rows.indexOf(`${section}:${path}`));
  }

  openFile(path, section, cx) {
    this.select(path, section);
    cx.spawn(async (cx) => {
      try { await this.loadDiff(); } catch (e) { this.note = String(e.message ?? e); }
      cx.notify();
    });
    cx.notify();
  }

  closeDiff() { this.stopEdit(); this.open = null; this.diff = { header: [], rows: [] }; this.picked = new Set(); this.mode = "files"; }

  // Unstaged then Staged files in list order; opens the one `by` away from the open one.
  walk(by, cx) {
    const all = this.sections().flatMap(([s, files]) => files.map((f) => ({ path: f.path, section: s })));
    if (!all.length) return by > 0 && this.input.focus();
    const i = all.findIndex((f) => f.path === this.open?.path && f.section === this.open?.section);
    if (by > 0 && i === all.length - 1 && !(this.view() && !this.view().amend)) return this.input.focus();
    const next = all[Math.max(0, Math.min(all.length - 1, i < 0 ? 0 : i + by))];
    this.openFile(next.path, next.section, cx);
  }

  scrollDiff(by) {
    const h = rowHeight(settings().font_size), y = this.diffScroll.offset().y;
    const edge = by < 0 ? Math.round(y / h) : Math.round((y + this.diffScroll.viewport_size().height) / h) - 1;
    this.diffScroll.scroll_to_item(Math.max(0, Math.min(this.diff.rows.length - 1, edge + by)));
  }

  act(label, work, cx) {
    if (this.busy || !this.root) return;
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try { await work(); this.picked = new Set(); this.anchor = null; }
      catch (e) { this.note = `${label} failed: ${e.message ?? e}`; }
      finally { this.busy = false; this.sig = null; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  stageFile(path, cx) { this.act("Stage", () => this.run(["add", "-A", "--", path]), cx); }
  unstageFile(path, cx) { this.act("Unstage", () => this.unstagePaths([path]), cx); }

  unstagePaths(paths) {
    if (!this.head) return this.run(["rm", "-r", "-q", "--cached", "--", ...paths]);
    return this.run(["reset", "-q", this.base(), "--", ...paths]);
  }

  toggleFile(path, section, cx) { section === "staged" ? this.unstageFile(path, cx) : this.stageFile(path, cx); }

  // s / u: the picked lines (or the cursor line in line mode), else the whole open file.
  stageLines(stage, cx) {
    const o = this.open;
    if (!o || o.section === "commit" || (o.section === "staged") === stage) return;
    const picks = this.picked.size ? this.picked : this.mode === "lines" ? new Set(this.selectedRows().map((r) => r.i)) : null;
    if (!picks || this.untracked) return stage ? this.stageFile(o.path, cx) : this.unstageFile(o.path, cx);
    const patch = partialPatch(this.diff.header, this.diff.rows, picks, !stage);
    this.act(stage ? "Stage lines" : "Unstage lines", async () => {
      const r = await exec("sh", ["-c", 'p=$1; shift; printf %s "$p" | git "$@"', "sh", patch, "apply", "--cached", "--recount", ...(stage ? [] : ["-R"]), "-"], { cwd: this.root, on: this.on });
      if (r.code !== 0) throw new Error(r.stderr.trim());
    }, cx);
  }

  // r: discard the picked lines (or the cursor line in line mode), else the whole open file, after
  // Herdr's confirm dialog (it runs git-changes.reset). Unstaged: back to the index; staged: back to
  // HEAD in index and working tree. Not in commit or amend views.
  startReset() {
    const o = this.open;
    if (!o || this.view() || this.editor) return;
    const picks = this.picked.size ? this.picked : this.mode === "lines" ? new Set(this.selectedRows().filter(isChange).map((r) => r.i)) : null;
    if (picks && !picks.size) return;
    const name = o.path.split("/").pop(), what = picks ? `${picks.size} line${picks.size === 1 ? "" : "s"} in ${name}` : name;
    this.pendingReset = { path: o.path, section: o.section, picks, status: this.status(o.path, o.section) };
    openOverlay({ mod: "confirm", kind: "dialog", props: { title: `Discard ${what}?`,
      detail: o.section === "staged" ? "Staged and working-tree changes go back to HEAD. This can't be undone." : "Working-tree changes are lost. This can't be undone.",
      command: { name: "git-changes.reset" } } });
  }

  doReset(cx) {
    const r = this.pendingReset, o = this.open;
    this.pendingReset = null;
    if (!r || o?.path !== r.path || o?.section !== r.section) return;
    const staged = r.section === "staged", path = r.path;
    const apply = (args) => exec("sh", ["-c", 'p=$1; shift; printf %s "$p" | git "$@"', "sh", partialPatch(this.diff.header, this.diff.rows, r.picks, true), "apply", "-R", "--recount", ...args, "-"], { cwd: this.root, on: this.on })
      .then((x) => { if (x.code !== 0) throw new Error(x.stderr.trim()); });
    this.act("Reset", async () => {
      if (r.picks && !this.untracked) return apply(staged ? ["--index"] : []);
      if (!staged) return r.status === "?" ? this.run(["clean", "-f", "-q", "--", path]) : this.run(["checkout", "-q", "--", path]);
      if (r.status === "A" || !this.head) return this.run(["rm", "-f", "-q", "--", path]);
      return this.run(["restore", "--source=HEAD", "--staged", "--worktree", "--", path]);
    }, cx);
    this.mode = "files";
  }

  commit(cx) {
    const message = this.input.value().trim(), amend = this.view()?.amend;
    if (!message || (!amend && !this.staged.length)) return;
    this.act(amend ? "Amend" : "Commit", async () => {
      await this.run(["commit", ...(amend ? ["--amend"] : []), "-m", message]);
      this.amendFor = null;
      this.input.set_value("");
      if (amend) setShared("git.view", { root: this.root, sha: "HEAD" });
    }, cx);
  }

  rebaseEdit(sha, cx) {
    this.act("Edit (rebase)", async () => {
      if ((await this.run(["rev-list", "--merges", `${sha}..HEAD`])).trim()) throw new Error("merge commits follow this commit");
      const isRoot = (await this.git(["rev-parse", "-q", "--verify", `${sha}^`])).code !== 0;
      const editor = `sed -i -E 's/^(pick|p) (${short(sha)}[0-9a-f]*) /edit \\2 /'`;
      await this.run(["-c", `sequence.editor=${editor}`, "rebase", "-i", "--autostash", ...(isRoot ? ["--root"] : [`${sha}^`])]);
      setShared("git.view", { root: this.root, sha: "HEAD" });
    }, cx);
  }

  rebaseStep(step, cx) {
    this.act(`Rebase ${step}`, async () => {
      await this.run(["-c", "core.editor=true", "rebase", `--${step}`]);
      if (await readTextFile(`${this.gitDir}/rebase-merge/head-name`, { on: this.on }).catch(() => null) === null) setShared("git.view", null);
    }, cx);
  }

  selectedRows() {
    const rows = this.diff.rows;
    if (this.picked.size) return rows.filter((r) => this.picked.has(r.i));
    if (this.mode !== "lines") return rows;
    const r = rows[this.cursorRow];
    return r?.kind === "@" ? rows.filter((x) => x.hunk === r.hunk) : r ? [r] : [];
  }

  // Comment: "path:lines (scope)" + diff excerpt + comment, pasted (no Enter) into the tab's agent.
  startComment(cx) {
    if (!this.open || this.editor) return;
    this.commenting = true;
    this.commentInput.set_value("");
    this.commentInput.focus();
    cx.notify();
  }

  endComment() { this.commenting = false; this.commentInput.blur(); this.kb.handle.focus(); }

  sendComment(cx) {
    const o = this.open, view = this.view(), rows = this.selectedRows();
    const nums = rows.map((r) => r.new ?? r.old).filter((n) => n !== undefined);
    const lo = Math.min(...nums), hi = Math.max(...nums), lines = nums.length ? (lo === hi ? `:${lo}` : `:${lo}-${hi}`) : "";
    const scope = o.section === "commit" ? `commit ${short(view?.sha)}` : o.section;
    const body = `${o.path}${lines} (${scope})\n\`\`\`diff\n${rows.map((r) => r.line).join("\n")}\n\`\`\`\n${this.commentInput.value().trim()}`;
    const f = focused(), tabPanes = panes().filter((p) => p.tab === f?.tab && p.terminal);
    const agent = tabPanes.find((p) => p.status) ?? tabPanes.find((p) => p.focused);
    this.endComment();
    if (!agent) return notify({ title: "No terminal in this tab for the comment", level: "warning" });
    cx.write_to_clipboard(body);
    run("pane.focus", { pane: agent.pane });
    run("terminal.paste");
    this.kb.handle.focus();
    cx.notify();
  }

  // Edit: Herdr's editor on the working-tree file at the cursor line. Ctrl+S saves; Esc returns.
  startEdit(cx) {
    const o = this.open, view = this.view();
    if (!o || (view && !view.amend) || this.status(o.path, o.section) === "D") return;
    const row = this.diff.rows[this.cursorRow], line = row?.new ?? row?.old ?? 1, path = `${this.root}/${o.path}`;
    cx.spawn(async (cx) => {
      const text = await readTextFile(path, { on: this.on }).catch(() => null);
      if (text === null || text.includes("\0")) { this.note = "Cannot edit this file"; cx.notify(); return; }
      const t = theme();
      this.editing = { path, saved: text, warned: false };
      this.editor = EditorState.new({ language: o.path.split(".").pop(), value: text, font_family: settings().font_family,
        syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      const at = text.split("\n").slice(0, Math.max(0, line - 1)).reduce((n, l) => n + l.length + 1, 0);
      this.editor.set_selected_range({ start: at, end: at });
      this.editor.focus();
      cx.notify();
    });
  }

  saveEdit() {
    const e = this.editing;
    if (!e) return;
    const text = this.editor.value();
    const write = this.on
      ? exec("sh", ["-c", 'printf %s "$1" > "$2"', "sh", text, e.path], { on: this.on }).then((r) => { if (r.code !== 0) throw new Error(r.stderr); })
      : writeTextFile(e.path, text, e.saved);
    write.then(() => { if (this.editing === e) { e.saved = text; e.warned = false; this.note = "Saved"; } })
      .catch((err) => { this.note = `Save failed: ${err.message ?? err}`; });
  }

  leaveEdit(cx) {
    const e = this.editing;
    if (this.editor.value() !== e.saved && !e.warned) { e.warned = true; this.note = "Unsaved changes: Esc again discards them"; cx.notify(); return; }
    this.stopEdit();
    this.note = null;
    this.kb.handle.focus();
    this.sig = null;
    this.refresh(cx);
    cx.notify();
  }

  stopEdit() { this.editor?.release(); this.editor = null; this.editing = null; }

  // The textarea eats ↑ presses, not releases: on the first line, a ↑ that left the cursor
  // where the previous one did (or an empty box) hands the keyboard back to the file list.
  keyUp(e, cx) {
    if (!this.typing || e.key !== "up") return;
    const at = this.input.selected_range().end, text = this.input.value();
    const top = !text.slice(0, at).includes("\n");
    if (top && (!text || this.upAt === at)) { this.upAt = null; this.input.blur(); this.kb.handle.focus(); cx.notify(); return; }
    this.upAt = top ? at : null;
  }

  key(e, cx) {
    if (this.editing) {
      if (e.keystroke === "ctrl-s") this.saveEdit();
      else if (e.key === "escape") this.leaveEdit(cx);
      else return;
      return cx.stop_propagation();
    }
    if (this.typing && e.keystroke === "ctrl-enter") { this.commit(cx); return cx.stop_propagation(); }
    if (this.commenting || this.typing) {
      if (e.key === "escape") { this.commenting ? this.endComment() : (this.input.blur(), this.kb.handle.focus()); cx.stop_propagation(); cx.notify(); }
      return;
    }
    if (passModified(e, cx)) return;
    const k = e.key, rows = this.diff.rows;
    if (k === "s" || k === "u") this.stageLines(k === "s", cx);
    else if (k === "c") this.startComment(cx);
    else if (k === "r") this.startReset();
    else if (k === "e") this.startEdit(cx);
    else if (this.mode === "files") {
      if (k === "up" || k === "down") this.walk(k === "up" ? -1 : 1, cx);
      else if (k === "enter" && this.open && rows.length) { this.mode = "lines"; this.cursorRow = Math.max(0, rows.findIndex(isChange)); this.diffScroll.scroll_to_item(this.cursorRow); }
      else if (k === "space" && this.open && this.open.section !== "commit") this.toggleFile(this.open.path, this.open.section, cx);
      else if (k === "escape" && this.open) this.closeDiff();
      else return;
    } else {
      if (k === "up" || k === "down") {
        const next = Math.max(0, Math.min(rows.length - 1, this.cursorRow + (k === "up" ? -1 : 1)));
        if (e.modifiers?.shift) { this.anchor ??= this.cursorRow; this.pickRange(this.anchor, next, true); }
        this.cursorRow = next;
        this.diffScroll.scroll_to_item(next);
      } else if (k === "space") this.toggleRow(this.cursorRow);
      else if (k === "escape") { if (this.picked.size) { this.picked = new Set(); this.anchor = null; } else this.mode = "files"; }
      else return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  toggleRow(i) {
    const r = this.diff.rows[i];
    if (r?.kind === "@") {
      const lines = this.diff.rows.filter((x) => x.hunk === r.hunk && isChange(x));
      const on = !lines.every((x) => this.picked.has(x.i));
      for (const x of lines) on ? this.picked.add(x.i) : this.picked.delete(x.i);
    } else if (isChange(r)) this.picked.has(i) ? this.picked.delete(i) : this.picked.add(i);
    this.anchor = i;
  }

  pickRange(a, b, on) {
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      if (isChange(this.diff.rows[i])) on ? this.picked.add(i) : this.picked.delete(i);
    }
  }

  // Rows are a virtual list (no per-row handlers): hit-test the wrapper's mouse events.
  rowAt(e) {
    const s = settings(), y = (e.local_position?.y ?? -1) / (s.zoom ?? 1) + this.diffScroll.offset().y;
    const i = Math.floor(y / rowHeight(s.font_size));
    return i >= 0 && i < this.diff.rows.length ? i : null;
  }

  mouseDown(e, cx) {
    const i = this.rowAt(e);
    if (i === null) return;
    this.mode = "lines";
    this.kb.handle.focus();
    const r = this.diff.rows[i];
    if (e.modifiers?.shift && this.anchor !== null) this.pickRange(this.anchor, i, true);
    else if (r.kind === "@") this.toggleRow(i);
    else if (isChange(r)) { this.dragOn = !this.picked.has(i); this.drag = i; this.toggleRow(i); }
    this.cursorRow = i;
    cx.notify();
  }

  mouseMove(e, cx) {
    if (this.drag === undefined) return;
    if (e.pressed_button !== "left") { this.drag = undefined; return; }
    const i = this.rowAt(e);
    if (i === null || i === this.cursorRow) return;
    this.pickRange(this.drag, i, this.dragOn);
    this.cursorRow = i;
    cx.notify();
  }

  gutter(size) { return Math.ceil(5 * charWidth(size)) + 2; }

  diffRow(r, t, size) {
    const cursor = this.mode === "lines" && this.kb.active && this.cursorRow === r.i;
    const row = r.kind === "@"
      ? div().w_full().px(12).h(rowHeight(size)).flex_none().truncate().bg(t.raised).text_color(t.dim).child(r.text)
      : h_flex().w_full().h(rowHeight(size)).flex_none().gap(8)
        .when(r.kind === "+", (e) => e.bg(t.ansi2 + "18")).when(r.kind === "-", (e) => e.bg(t.ansi1 + "18"))
        .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(String(r.new ?? r.old ?? "")))
        .child(div().w(10).flex_none().text_color(t.dim).child(isChange(r) ? r.kind : ""))
        .child(div().flex_1().min_w(0).truncate().child(r.text));
    return row.when(this.picked.has(r.i), (e) => e.bg(t.accent + "40")).when(cursor, (e) => e.border_1().border_color(t.accent));
  }

  button(id, label, onClick, t, primary) {
    return div().id(id).h(24).px(10).flex().flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.85))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(label);
  }

  rowIcon(id, icon, color, onClick, t) {
    return div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(4).text_color(color).hover((s) => s.bg(t.raised))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(svg(`mods/workspace-chrome/${icon}.svg`).size(12));
  }

  fileRow(f, section, t) {
    const open = this.open?.path === f.path && this.open?.section === section;
    const parts = f.path.split("/"), name = parts.pop(), cursor = open && this.kb.active && this.mode === "files";
    const color = f.status === "A" || f.status === "?" ? t.ansi2 : f.status === "D" || f.status === "U" ? t.ansi1 : t.blocked;
    return h_flex().id(`${section}-${f.path}`).h(26).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .when(open, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .when(cursor, (e) => e.border_1().border_color(t.accent))
      .on_click((e, cx) => {
        if (e.click_count === 2 && section !== "commit") this.toggleFile(f.path, section, cx);
        else if (e.click_count === 1) this.pick(f.path, section, cx);
      })
      .child(div().w(12).flex_none().text_size(11).text_color(color).child(f.status))
      .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().child(name)))
      .when(open && !this.editor, (el) => el
        .child(this.rowIcon(`${section}-comment-${f.path}`, "square-pen", t.dim, (cx) => this.startComment(cx), t))
        .when(section !== "commit" && !this.view(), (e) => e.child(this.rowIcon(`${section}-reset-${f.path}`, "x", t.ansi1, () => this.startReset(), t))))
      .when(section !== "commit", (el) => el.child(div().id(`${section}-btn-${f.path}`).size(20).flex_none().flex().items_center().justify_center().rounded(4)
        .text_color(section === "staged" ? t.ansi1 : t.ansi2).hover((s) => s.bg(t.raised))
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleFile(f.path, section, cx); })
        .child(section === "staged" ? "−" : "+")));
  }

  sectionHeader(section, count, t) {
    const label = { unstaged: "Unstaged", staged: "Staged", commit: "Files" }[section];
    return h_flex().h(28).flex_none().px(8).gap(8).items_center().text_size(11.5).text_color(t.dim)
      .child(div().font_semibold().child(`${label} (${count})`)).child(div().flex_1())
      .when(section === "unstaged" && count > 0, (el) => el.child(this.button("stage-all", "Stage all", (cx) => this.act("Stage all", () => this.run(["add", "-A"]), cx), t)))
      .when(section === "staged" && count > 0, (el) => el.child(this.button("unstage-all", "Unstage all", (cx) => this.act("Unstage all", () => this.unstagePaths(["."]), cx), t)));
  }

  diffArea(t) {
    const s = settings(), size = s.font_size, longest = Math.max(0, ...this.diff.rows.map((r) => r.text.length));
    if (this.editor) return Editor.new(this.editor).font_family(s.font_family).text_size(size).flex_1().min_h(0);
    return div().flex_1().min_h(0).relative().font_family(s.font_family ?? "JetBrains Mono").text_size(size)
      .child(div().id("diff-x").size_full().overflow_x_scrollbar()
        .on_mouse_down("left", (e, cx) => this.mouseDown(e, cx))
        .on_mouse_move((e, cx) => this.mouseMove(e, cx))
        .on_mouse_up("left", () => { this.drag = undefined; })
        .child(div().w_full().min_w(Math.max(300, longest * charWidth(size) + this.gutter(size) + 40)).h_full()
          .child(v_virtual_list("git-diff", this.diff.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.diff.rows.slice(range.start, range.end).map((r) => this.diffRow(r, t, size))).track_scroll(this.diffScroll).size_full())))
      .child(Scrollbar.vertical("git-diff").viewport_from_layout().absolute().inset_0())
      .when(!this.diff.rows.length, (el) => el.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("No text diff")));
  }

  filesHeight() {
    const rows = this.sections().reduce((n, [, files]) => n + HEADER_ROW_PX + files.length * FILE_ROW_PX, 12);
    return Math.min(FILES_MAX_PX, rows);
  }

  render(cx) {
    if (locKey() !== this.where && !this.loading) this.refresh(cx);
    const t = theme(), view = this.view(), readonly = Boolean(view && !view.amend), o = this.open;
    const title = readonly ? `Commit ${short(view.sha)}` : view?.amend ? `Amend ${short(this.head)}` : "Changes";
    const canCommit = Boolean(this.input.value().trim()) && (view?.amend || this.staged.length > 0) && !this.busy;
    return v_flex().id("git-changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1()
      .border_color(this.kb.active ? t.accent : t.border).text_color(t.foreground).text_size(13)
      .track_focus(this.kb.handle).on_key_down((e, cx) => this.key(e, cx)).on_key_up((e, cx) => this.keyUp(e, cx))
      .on_mouse_down("left", () => { if (!this.editor) this.kb.handle.focus(); })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child(title))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(readonly ? view.subject ?? "" : ""))
        .when(Boolean(view), (el) => el.child(this.button("back", "Working tree", () => setShared("git.view", null), t)))
        .when(readonly && !this.rebasing, (el) => el.child(this.button("rebase-edit", "Edit (rebase)", (cx) => this.rebaseEdit(view.sha, cx), t))))
      .when(Boolean(this.rebasing), (el) => el.child(h_flex().h(36).flex_none().px(14).gap(8).items_center().bg(t.blocked + "30").border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(12).child("Rebase in progress"))
        .child(this.button("rebase-continue", "Continue", (cx) => this.rebaseStep("continue", cx), t, true))
        .child(this.button("rebase-abort", "Abort", (cx) => this.rebaseStep("abort", cx), t))))
      .child(v_flex().id("git-files").when(Boolean(o), (e) => e.h(this.filesHeight()).flex_none()).when(!o, (e) => e.flex_1())
        .min_h(0).overflow_y_scrollbar().track_scroll(this.filesScroll).p(6)
        .children(this.root ? this.sections().flatMap(([section, files]) => [this.sectionHeader(section, files.length, t), ...files.map((f) => this.fileRow(f, section, t))]) : [])
        .when(!this.root || Boolean(this.error), (el) => el.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading…" : "No folder")))))
      .when(Boolean(o), (el) => el
        .child(h_flex().h(30).flex_none().px(12).gap(6).items_center().border_t(1).border_b(1).border_color(t.border).text_size(11.5).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(`${o.path} · ${o.section}`))
          .when(this.picked.size > 0, (e) => e.child(div().flex_none().child(`${this.picked.size} picked`)))
          .when(!readonly && !this.editor, (e) => e.child(this.button("edit", "Edit (e)", (cx) => this.startEdit(cx), t)))
          .when(!this.editor && !view && o.section !== "commit", (e) => e.child(this.button("reset", "Reset (r)", () => this.startReset(), t)))
          .when(!this.editor, (e) => e.child(this.button("comment", "Comment (c)", (cx) => this.startComment(cx), t)))
          .when(Boolean(this.editor), (e) => e.child(this.button("save", "Save", () => this.saveEdit(), t, true))))
        .child(this.diffArea(t)))
      .when(Boolean(this.commenting), (el) => el.child(div().id("comment-box").m(8).h(32).px(10).flex().flex_none().items_center().rounded(8).border_1().border_color(t.accent)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Input.new(this.commentInput).h_full().w_full().text_size(12))))
      .when(Boolean(this.note), (el) => el.child(div().flex_none().px(10).py(4).text_size(11).text_color(this.note === "Saved" ? t.ansi2 : t.ansi1).child(this.note)))
      .when(!readonly, (el) => el.child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .items_end().child(div().id("commit-message").flex_1().min_w(0).min_h(32).px(10).py(6).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Textarea.new(this.input).w_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(canCommit ? t.solid : t.raised).text_color(canCommit ? t.solid_foreground : t.dim).text_size(12)
          .when(canCommit, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx))
          .child(this.busy ? "Working…" : view?.amend ? "Amend" : `Commit (${this.staged.length})`))))
      .when(readonly, (el) => el.child(div().flex_none().p(10).border_t(1).border_color(t.border)
        .child(v_flex().id("commit-view-message").max_h(MESSAGE_ROWS * MESSAGE_LINE_PX + 12).px(10).py(6).rounded(8).border_1().border_color(t.border)
          .overflow_y_scrollbar().text_size(12).text_color(t.foreground)
          .children((this.message || view.subject || "").split("\n").map((l, i) => div().id(`msg-${i}`).min_h(MESSAGE_LINE_PX).child(l))))));
  }
}
