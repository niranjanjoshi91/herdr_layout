// ninja_layout status bar (clone of workspace-status), focusable.
// Clicking the branch (or Enter/Up when focused) opens git-history as a frameless popup whose
// bottom strip is a tab drawn over the branch label; the label's bounds come from mouse events.
// Terminals' ctrl-shift-arrows arrive as resize-<dir>: split tab → pane.resize; lone terminal →
// left/right move the panel's divider (the sidebar's when the panel is hidden).
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, focused, panes, layout, theme, run, window, keys, exec, openOverlay } from "herdr";
import { Keyboard, DIRS, vertical, find, resizePx, STEP_PX } from "./kbnav.js";

const HISTORY = { width: 560, height: 420, inset: 12 };
const HEAD_POLL_MS = 2000;
const GIT = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

function location() {
  const f = focused(), space = spaces().find((s) => s.active);
  const inSpace = (p) => p.terminal && space?.tabs.some((t) => t.id === p.tab);
  const pane = panes().find((p) => p.tab === f?.tab && p.focused && p.terminal) ?? panes().find(inSpace);
  return { cwd: pane?.cwd || space?.folder, on: space?.machine ?? null };
}

export default class GitStatus extends View {
  init(_props, cx) {
    this.kb = new Keyboard(cx, (c) => this.command(c));
    this.readHead(cx);
    cx.timer.every(HEAD_POLL_MS, (cx) => { if (window()?.active !== false) this.readHead(cx); });
  }

  // The branch, or the short hash on a detached HEAD; null outside a repo.
  readHead(cx) {
    const { cwd, on } = location();
    if (!cwd || this.reading) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const git = (args) => exec("git", [...GIT, ...args], { cwd, on });
        const name = await git(["branch", "--show-current"]);
        let head = name.code === 0 ? name.stdout.trim() : null;
        if (head === "") {
          const sha = await git(["rev-parse", "--short", "HEAD"]);
          head = sha.code === 0 ? `${sha.stdout.trim()} (detached)` : null;
        }
        if (head !== this.head) { this.head = head; cx.notify(); }
      } finally { this.reading = false; }
    });
  }

  command(c) {
    const branch = this.head;
    if (c === "history" && branch) return this.openHistory(branch);
    if (!DIRS[c]) return;
    const tab = focused()?.tab, split = panes().filter((p) => p.tab === tab).length > 1;
    if (split) return run("pane.resize", { direction: c.slice(7), px: STEP_PX });
    if (vertical(c)) return;
    if (find(layout(), "panel")?.hidden) resizePx("sidebar", DIRS[c] * STEP_PX);
    else resizePx("panel", -DIRS[c] * STEP_PX);
  }

  openHistory(branch) {
    const b = this.branchBounds;
    if (!b) return;
    const x = Math.max(0, b.x - HISTORY.inset), y = Math.max(0, b.y + b.height - HISTORY.height);
    openOverlay({ mod: "git-history", kind: "popup", frame: "none", at: { x, y }, width: HISTORY.width, height: HISTORY.height,
      props: { tabX: b.x - x, tabW: b.width, tabH: b.height, width: HISTORY.width, height: HISTORY.height, branch } });
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render() {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const list = agents();
    const needs = list.filter((a) => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    const branch = this.head;
    return h_flex().id("git-status").size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .track_focus(this.kb.handle)
      .on_key_down((e, cx) => {
        if ((e.key === "enter" || e.key === "up") && branch) { this.openHistory(branch); cx.stop_propagation(); }
      })
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(branch), (el) => el.child(h_flex().id("branch").h_full().px(8).items_center().cursor_pointer().rounded(4)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .when(this.kb.active, (e) => e.border_1().border_color(t.accent))
        .on_window_mouse_move((e) => { this.branchBounds = e.bounds; })
        .on_mouse_down("left", (e) => { if (e.bounds) this.branchBounds = e.bounds; })
        .on_click(() => this.openHistory(branch))
        .child(label("branch", branch))))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(div().flex_1())
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint()));
  }
}
