// Ctrl+Shift+P in ninja_layout: one fuzzy bar over the repo's files and Herdr's commands, ranked
// together. "/" first: files only; ">" first: commands only. Files come from git ls-files
// (tracked + untracked, .gitignore respected) at the focused terminal's repo, else rg/find.
// Enter on a file opens it in a new tab (file-edit); on a command runs it. ↑↓ move, Esc closes.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, commands, keys, run, theme, props, closeOverlay } from "herdr";

const SIZE = { w: 640, h: 440 }, SHOWN = 80, IDLE_FILES = 30, FILE_BONUS = 1;
const LIST_FILES = 'git ls-files -co --exclude-standard 2>/dev/null || rg --files 2>/dev/null || find . -type f -not -path "*/.*" | sed "s|^\\./||" | head -20000';

function location() {
  const f = focused(), space = spaces().find((s) => s.active);
  const inSpace = (p) => p.terminal && space?.tabs.some((t) => t.id === p.tab);
  const pane = panes().find((p) => p.tab === f?.tab && p.focused && p.terminal) ?? panes().find(inSpace); // editor tabs: a sibling terminal
  return { cwd: pane?.cwd || space?.folder, on: space?.machine ?? null };
}

// Subsequence match; consecutive letters and word starts score more. -1: no match.
function score(q, s) {
  let at = 0, total = 0, prev = -2;
  const low = s.toLowerCase();
  for (const ch of q) {
    const i = low.indexOf(ch, at);
    if (i < 0) return -1;
    total += 1 + (i === prev + 1 ? 5 : 0) + (i === 0 || "/._- ".includes(low[i - 1]) ? 8 : 0);
    prev = i; at = i + 1;
  }
  return total;
}

function fileScore(q, path) {
  const base = path.slice(path.lastIndexOf("/") + 1), b = score(q, base);
  return Math.max(score(q, path), b < 0 ? -1 : b + 10) + FILE_BONUS;
}

function shortcut(name) {
  return keys().find((k) => k.action === name && (k.section === "global" || k.section.startsWith("layout:")))?.keys ?? "";
}

export default class QuickOpen extends View {
  init(_props, cx) {
    this.files = [];
    this.cursor = 0;
    this.query = "";
    this.scroll = ScrollHandle.new();
    this.commands = commands().filter((c) => !c.args.some((a) => a.required)).map((c) => ({ kind: "cmd", name: c.name, about: c.about, key: shortcut(c.name) }));
    this.input = InputState.new({ placeholder: "Search files and commands  ( / files · > commands )" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.cursor = 0; this.scroll.scroll_to_item(0); cx.notify(); });
    this.input.on("submit", () => this.choose(this.results()[this.cursor]));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    const { cwd, on } = location();
    this.on = on;
    cx.spawn(async (cx) => {
      if (!cwd) return;
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      this.root = top.code === 0 ? top.stdout.trim() : cwd;
      const r = await exec("sh", ["-c", LIST_FILES], { cwd: this.root, on });
      this.files = r.stdout.split("\n").filter(Boolean).map((path) => ({ kind: "file", path }));
      cx.notify();
    });
  }

  results() {
    const raw = this.query.trimStart(), only = raw[0] === "/" ? "file" : raw[0] === ">" ? "cmd" : null;
    const q = (only ? raw.slice(1) : raw).replace(/\s+/g, "").toLowerCase();
    const pool = only === "cmd" ? this.commands : only === "file" ? this.files : [...this.files, ...this.commands];
    if (!q) return only ? pool.slice(0, SHOWN) : [...this.files.slice(0, IDLE_FILES), ...this.commands].slice(0, SHOWN);
    return pool.map((r) => ({ r, s: r.kind === "file" ? fileScore(q, r.path) : score(q, r.name) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s || (a.r.path ?? a.r.name).length - (b.r.path ?? b.r.name).length)
      .slice(0, SHOWN).map((x) => x.r);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    closeOverlay(props().overlay);
  }

  choose(r) {
    if (!r) return;
    this.close();
    if (r.kind === "cmd") return run(r.name);
    run("tab.new", { name: r.path.slice(r.path.lastIndexOf("/") + 1), mod: "file-edit", props: { path: `${this.root}/${r.path}`, on: this.on } });
  }

  key(e, cx, count) {
    const by = { up: -1, down: 1 }[e.key];
    if (by) { this.cursor = Math.max(0, Math.min(count - 1, this.cursor + by)); this.scroll.scroll_to_item(this.cursor); }
    else if (e.key === "escape") this.close();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  row(r, i, t) {
    const file = r.kind === "file", slash = file ? r.path.lastIndexOf("/") : -1;
    return h_flex().id(`qo-${i}`).h(28).flex_none().px(10).gap(10).items_center().rounded(6).cursor_pointer()
      .when(this.cursor === i, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.choose(r); })
      .child(svg(file ? "mods/files/file.svg" : "mods/workspace-chrome/search.svg").size(13).flex_none().text_color(file ? t.ansi4 : t.ansi5))
      .child(file
        ? h_flex().flex_1().min_w(0).gap(8).items_baseline()
          .child(div().flex_none().child(r.path.slice(slash + 1)))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(r.path.slice(0, Math.max(0, slash))))
        : h_flex().flex_1().min_w(0).gap(8).items_baseline()
          .child(div().flex_none().font_family("JetBrains Mono").text_size(12).child(r.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(r.about)))
      .when(Boolean(r.key), (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(r.key)))
      .child(div().w(52).flex_none().text_right().text_size(10.5).text_color(t.dim).child(file ? "file" : "command"));
  }

  render() {
    const t = theme(), list = this.results();
    this.cursor = Math.min(this.cursor, Math.max(0, list.length - 1));
    return v_flex().id("quick-open").w(SIZE.w).h(SIZE.h).p(12).gap(8).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx, list.length))
      .child(h_flex().h(36).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(v_flex().id("qo-list").flex_1().min_h(0).gap(1).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(list.length ? list.map((r, i) => this.row(r, i, t))
          : [div().p(8).text_color(t.dim).child(this.root || !location().cwd ? "No matches" : "Loading files…")]));
  }
}
