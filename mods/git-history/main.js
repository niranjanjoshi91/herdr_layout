// Commit history popup opened by git-status over its branch label (frame "none"): a list
// above, and a bottom strip whose tab sits exactly on the label (props tabX/tabW/tabH).
// Commits already in origin/main are dimmed.
// Picking sets shared "git.view" {root, sha, subject} for git-changes (HEAD: amend mode);
// "Working tree" clears it. Picking shows and focuses the Changes panel (shared "git.focus").
// ↑↓ move, Enter picks; Esc, the tab, a click outside or the keyboard leaving closes it.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, theme, props, shared, setShared, closeOverlay, run } from "herdr";

const BASE = "refs/remotes/origin/main", LIMIT = 300, SEP = "\u001f", END = "\u001e";

function location() {
  const f = focused(), space = spaces().find((s) => s.active);
  const inSpace = (p) => p.terminal && space?.tabs.some((t) => t.id === p.tab);
  const pane = panes().find((p) => p.tab === f?.tab && p.focused && p.terminal) ?? panes().find(inSpace); // editor tabs: a sibling terminal
  return { cwd: pane?.cwd || space?.folder, on: space?.machine ?? null };
}

export default class GitHistory extends View {
  init(_props, cx) {
    this.commits = [];
    this.cursor = 0;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    const { cwd, on } = location();
    cx.timer.every(250, () => {
      if (this.handle.is_focused()) this.hadFocus = true;
      else if (this.hadFocus) this.close();
    });
    cx.spawn(async (cx) => {
      this.handle.focus();
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      if (top.code !== 0) { this.error = "Not a git repository"; cx.notify(); return; }
      this.root = top.stdout.trim();
      const log = await exec("git", ["log", `-n${LIMIT}`, `--format=%H${SEP}%h${SEP}%s${SEP}%an${SEP}%ar${END}`], { cwd: this.root, on });
      const ahead = await exec("git", ["rev-list", `--max-count=${LIMIT}`, `${BASE}..HEAD`], { cwd: this.root, on });
      this.ahead = ahead.code === 0 ? new Set(ahead.stdout.split("\n").filter(Boolean)) : null;
      this.commits = log.stdout.split(END).map((l) => l.trim()).filter(Boolean).map((l) => {
        const [sha, abbrev, subject, author, when] = l.split(SEP);
        return { sha, abbrev, subject, author, when };
      });
      const v = shared("git.view");
      const at = v?.root === this.root ? (v.sha === "HEAD" ? 0 : this.commits.findIndex((c) => c.sha === v.sha)) : -1;
      this.cursor = at + 1;
      this.scroll.scroll_to_item(this.cursor);
      cx.notify();
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    closeOverlay(props().overlay);
  }

  // 0 is the working tree; i > 0 is commits[i - 1].
  choose(i) {
    const c = this.commits[i - 1];
    setShared("git.view", c ? { root: this.root, sha: i === 1 ? "HEAD" : c.sha, subject: c.subject } : null);
    run("layout.show", { id: "panel" });
    run("layout.select", { stack: "panel-body", child: "changes" });
    setShared("git.focus", Date.now());
    this.close();
  }

  key(e, cx) {
    const by = { up: -1, down: 1 }[e.key];
    if (by) { this.cursor = Math.max(0, Math.min(this.commits.length, this.cursor + by)); this.scroll.scroll_to_item(this.cursor); }
    else if (e.key === "enter") this.choose(this.cursor);
    else if (e.key === "escape") this.close();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  row(i, t) {
    const c = this.commits[i - 1], on = this.cursor === i, base = c && this.ahead && !this.ahead.has(c.sha);
    return h_flex().id(`commit-${i}`).h(28).flex_none().px(10).gap(10).items_center().rounded(6).cursor_pointer()
      .when(on, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.choose(i); })
      .child(div().w(58).flex_none().font_family("JetBrains Mono").text_size(11.5).text_color(base ? t.dim : c ? t.ansi3 : t.ansi2).child(c ? c.abbrev : "●"))
      .child(div().flex_1().min_w(0).truncate().when(base, (e) => e.text_color(t.dim)).child(c ? c.subject : "Working tree"))
      .when(i === 1, (e) => e.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.accent).text_size(10).text_color(t.accent).child("HEAD · amend")))
      .when(Boolean(c), (e) => e.child(div().w(120).flex_none().truncate().text_right().text_size(11).text_color(t.dim).child(`${c.author} · ${c.when}`)));
  }

  render() {
    const t = theme(), p = props() ?? {};
    const rows = [0, ...this.commits.map((_, i) => i + 1)].map((i) => this.row(i, t));
    return v_flex().id("git-history").w(p.width ?? 560).h(p.height ?? 420).text_size(12.5).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(v_flex().flex_1().min_h(0).bg(t.popover).border_1().border_color(t.border).rounded_t(10).rounded_br(10).shadow_lg()
        .child(h_flex().h(34).flex_none().px(12).items_center().border_b(1).border_color(t.border).text_size(11.5).text_color(t.dim)
          .child(div().flex_1().child("History · pick a commit to view it in Changes"))
          .child(div().id("history-close").px(6).cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.close(); }).child("×")))
        .child(v_flex().id("history-list").flex_1().min_h(0).p(6).overflow_y_scrollbar().track_scroll(this.scroll)
          .children(this.error ? [div().p(8).text_color(t.dim).child(this.error)] : rows)))
      .child(h_flex().h(p.tabH ?? 28).flex_none()
        .child(div().w(p.tabX ?? 0).h_full())
        .child(h_flex().id("history-tab").w(p.tabW ?? 120).h_full().px(8).gap(6).items_center().cursor_pointer()
          .bg(t.popover).border_l(1).border_r(1).border_b(1).border_color(t.border).rounded_b(6).text_size(11.8).text_color(t.foreground)
          .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.close(); })
          .child(svg("mods/workspace-chrome/branch.svg").size(13)).child(div().truncate().child(p.branch ?? ""))));
  }
}
