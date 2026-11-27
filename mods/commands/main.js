// Saved commands (ninja_layout sidebar, above Spaces), kept in localStorage.
// Click/Enter: `hc send` (paste + Enter) to the shown tab's focused terminal.
// Tab: clipboard + terminal.paste (no Enter) and focuses that terminal.
// a/+ add, e/F2/double-click edit, Delete/Backspace remove; ctrl-shift-arrows resize.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { focused, panes, run, hc, theme, notify } from "herdr";
import { Keyboard, DIRS, vertical, step, resizePx, moveDivider, STEP_PX, passModified } from "./kbnav.js";

const STORE = "commands", DOUBLE_CLICK_MS = 300;

function target() {
  const f = focused();
  return panes().find((p) => p.tab === f?.tab && p.focused && p.terminal) ?? null;
}

export default class Commands extends View {
  init(_props, cx) {
    try { this.list = JSON.parse(localStorage.getItem(STORE) ?? "[]"); } catch { this.list = []; }
    if (!Array.isArray(this.list)) this.list = [];
    this.cursor = 0;
    this.editing = null; // index being edited, or list.length for a new one
    this.input = InputState.new({ placeholder: "Command" });
    this.input.on("submit", (_e, cx) => this.save(cx));
    this.kb = new Keyboard(cx, (c) => {
      if (DIRS[c]) vertical(c) ? moveDivider("commands", "spaces", DIRS[c]) : resizePx("sidebar", DIRS[c] * STEP_PX);
    });
  }

  store() { localStorage.setItem(STORE, JSON.stringify(this.list)); }

  edit(i, cx) {
    this.editing = i;
    this.input.set_value(this.list[i] ?? "");
    this.input.focus();
    cx.notify();
  }

  save(cx) {
    const text = this.input.value().trim(), i = this.editing;
    if (text) { this.list[i] = text; this.cursor = i; this.store(); }
    this.stopEditing(cx);
  }

  stopEditing(cx) {
    this.editing = null;
    this.input.blur();
    this.kb.handle.focus();
    cx.notify();
  }

  remove(i, cx) {
    this.list.splice(i, 1);
    this.cursor = Math.min(this.cursor, this.list.length - 1);
    this.store();
    cx.notify();
  }

  send(i, cx) {
    const p = target(), text = this.list[i];
    if (!p || !text) return notify({ title: "No terminal to send to", level: "warning" });
    cx.spawn(async () => {
      const r = await hc(["send", p.terminal, text]);
      if (r.code !== 0) notify({ title: "Send failed", body: (r.stderr || r.stdout).trim(), level: "error" });
    });
  }

  paste(i, cx) {
    const p = target();
    if (!p || !this.list[i]) return;
    cx.write_to_clipboard(this.list[i]);
    run("pane.focus", { pane: p.pane });
    run("terminal.paste");
  }

  key(e, cx) {
    if (this.editing !== null) {
      if (e.key === "escape") { this.stopEditing(cx); cx.stop_propagation(); }
      return;
    }
    if (passModified(e, cx)) return;
    const i = this.cursor, ids = this.list.map((_, n) => n);
    const by = { up: -1, down: 1 }[e.key];
    if (by) this.cursor = step(ids, i, by) ?? 0;
    else if (e.key === "enter") this.send(i, cx);
    else if (e.key === "tab") this.paste(i, cx);
    else if (e.key === "a" || e.key_char === "+") return this.edit(this.list.length, cx), cx.stop_propagation();
    else if (e.key === "e" || e.key === "f2") return this.list.length && this.edit(i, cx), cx.stop_propagation();
    else if (e.key === "delete" || e.key === "backspace") this.list.length && this.remove(i, cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  editor(t) {
    return div().id("cmd-edit").h(26).px(8).flex().items_center().rounded(6).border_1().border_color(t.accent)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(this.input).h_full().w_full().text_size(12).text_color(t.foreground));
  }

  row(text, i, t) {
    if (this.editing === i) return this.editor(t);
    const picked = this.kb.active && this.cursor === i;
    return h_flex().id(`cmd-${i}`).h(26).flex_none().px(8).gap(6).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(picked, (el) => el.border_1().border_color(t.accent))
      .on_click((e, cx) => {
        this.cursor = i;
        const click = this.click = {};
        if (e.click_count === 2) return this.edit(i, cx);
        cx.spawn(async (cx) => {
          await cx.sleep(DOUBLE_CLICK_MS);
          if (this.click === click) this.send(i, cx);
        });
      })
      .child(div().text_color(t.dim).font_family("JetBrains Mono").child("›"))
      .child(div().flex_1().min_w(0).truncate().font_family("JetBrains Mono").text_size(12).child(text));
  }

  render() {
    const t = theme(), adding = this.editing === this.list.length;
    return v_flex().id("commands").size_full().min_h(0).bg(t.chrome).text_size(13).text_color(t.foreground)
      .track_focus(this.kb.handle).on_key_down((e, cx) => this.key(e, cx))
      .on_mouse_down("left", () => { if (this.editing === null) this.kb.handle.focus(); })
      .child(h_flex().h(31).flex_none().pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .child("Commands")
        .child(div().id("cmd-add").size(26).flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.edit(this.list.length, cx)).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().id("cmd-list").flex_1().min_h(0).px(8).pb(8).gap(1).overflow_y_scrollbar()
        .children(this.list.map((c, i) => this.row(c, i, t)))
        .when(adding, (el) => el.child(this.editor(t)))
        .when(!this.list.length && !adding, (el) => el.child(div().px(8).text_size(12).text_color(t.dim).child("No commands. Press + to add one."))));
  }
}
