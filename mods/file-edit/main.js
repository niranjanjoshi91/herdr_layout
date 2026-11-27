// A file in Herdr's editor, as a tab's pane (opened by quick-open: tab.new {mod, props: {path, on}}).
// Closing with unsaved changes asks Save / Don't save / Cancel (keys only; the tab pill's × can't be caught).
// Ctrl+S saves (keys.json mod:file-edit → file-edit.save); ● in the header marks unsaved changes.
// Switching back to its tab refocuses the editor at its cursor.
// Opens with the cursor where it was last left in that file (localStorage), else at the start.
// A save refuses if the file changed on disk since it was read. `on`: the space's machine.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { exec, readTextFile, writeTextFile, theme, settings, props, nextCommand, focused, panes, spaces, run, openOverlay } from "herdr";

const CURSORS = "cursors", CURSOR_SAVE_MS = 1000, SHOWN_POLL_MS = 250, RESUME_DELAY_MS = 80, FOCUS_RETRY_MS = 300;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };

export default class FileEdit extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.path = p.path;
    this.on = p.on ?? null;
    this.pane = null;
    cx.spawn(async (cx) => {
      const text = this.path ? await readTextFile(this.path, { on: this.on }).catch(() => null) : null;
      if (text === null || text.includes("\0")) { this.note = "Cannot open this file (missing, binary or over 1 MiB)"; cx.notify(); return; }
      const t = theme(), ext = this.path.includes(".") ? this.path.split(".").pop() : "txt";
      this.saved = text;
      this.editor = EditorState.new({ language: LANG[ext] ?? ext, value: text, font_family: settings().font_family,
        syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      this.editor.on("change", (_e, cx) => { this.note = null; cx.notify(); });
      const at = Math.min(this.cursors()[this.path] ?? 0, text.length);
      this.editor.set_selected_range({ start: at, end: at });
      this.editor.focus();
      cx.timer.after(FOCUS_RETRY_MS, () => this.editor?.focus());
      cx.notify();
    });
    cx.timer.every(CURSOR_SAVE_MS, () => this.keepCursor());
    cx.timer.every(SHOWN_POLL_MS, () => {
      this.pane ??= this.findPane();
      const shown = Boolean(this.pane) && focused()?.pane === this.pane;
      if (shown && !this.shown) this.resume();
      this.shown = shown;
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.resume();
        else if (c === "save") this.save(cx);
        else if (c === "close") this.close();
        else if (c === "close-save") this.save(cx).then((ok) => ok ? this.closeTab() : this.resume());
        else if (c === "close-discard") this.closeTab();
        else if (c === "delete-line") this.deleteLines(cx);
        else if (c === "resume") cx.timer.after(RESUME_DELAY_MS, () => this.resume()); // after the dialog hands focus back
      }
    });
  }

  // Its pane: the editor pane in the tab named after the file (tab.new names it); with several
  // such tabs, the focused one (a tab just opened is focused). Retried until found.
  findPane() {
    const name = this.path?.slice(this.path.lastIndexOf("/") + 1);
    const tabs = new Set(spaces().flatMap((x) => x.tabs).filter((t) => t.name === name).map((t) => t.id));
    const mine = panes().filter((x) => x.mod === "file-edit" && tabs.has(x.tab));
    return mine.length === 1 ? mine[0].pane : mine.find((x) => x.pane === focused()?.pane)?.pane ?? null;
  }

  // Back on this tab: the keyboard returns to the editor, cursor (and its scroll) as left.
  resume() {
    if (!this.editor) return;
    const r = this.editor.selected_range();
    this.editor.set_selected_range({ start: 0, end: 0 }); // the same range again wouldn't scroll to it
    this.editor.set_selected_range(r);
    this.editor.focus();
  }

  cursors() {
    try { return JSON.parse(localStorage.getItem(CURSORS) ?? "{}"); } catch { return {}; }
  }

  keepCursor() {
    const at = this.editor?.selected_range().end;
    if (at === undefined || at === this.keptAt) return;
    this.keptAt = at;
    try { localStorage.setItem(CURSORS, JSON.stringify({ ...this.cursors(), [this.path]: at })); } catch {}
  }

  dirty() { return Boolean(this.editor) && this.editor.value() !== this.saved; }

  // Ctrl+Shift+W / Ctrl+Shift+X (keys.json mod:file-edit): unsaved changes ask first (save-prompt).
  close() {
    if (!this.dirty()) return this.closeTab();
    openOverlay({ mod: "save-prompt", kind: "dialog", modal: true, props: { name: this.path.slice(this.path.lastIndexOf("/") + 1) } });
  }

  // Alt+Delete: removes every line the cursor or selection touches (one undo step).
  deleteLines(cx) {
    const e = this.editor;
    if (!e) return;
    const text = e.value(), r = e.selected_range();
    const lo = Math.min(r.start, r.end), hi = Math.max(r.start, r.end);
    let start = text.lastIndexOf("\n", lo - 1) + 1, end = text.indexOf("\n", hi);
    if (end < 0) { end = text.length; start = Math.max(0, start - 1); } else end += 1;
    e.set_selected_range({ start, end });
    e.replace("");
    cx.notify();
  }

  closeTab() {
    const tab = panes().find((x) => x.pane === this.pane)?.tab;
    if (tab) run("tab.close", { id: tab });
  }

  // Resolves true once the text on disk matches the editor.
  save(cx) {
    if (!this.dirty()) return Promise.resolve(true);
    if (this.saving) return Promise.resolve(false);
    const text = this.editor.value();
    this.saving = true;
    const write = this.on
      ? exec("sh", ["-c", 'printf %s "$1" > "$2"', "sh", text, this.path], { on: this.on }).then((r) => { if (r.code !== 0) throw new Error(r.stderr); })
      : writeTextFile(this.path, text, this.saved);
    return write.then(() => { this.saved = text; this.note = "Saved"; return true; })
      .catch((err) => { this.note = `Save failed: ${err.message ?? err}`; return false; })
      .finally(() => { this.saving = false; cx.notify(); });
  }

  render() {
    const t = theme(), font = settings();
    return v_flex().id("file-edit").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(h_flex().h(28).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(this.path ?? ""))
        .when(Boolean(this.note), (e) => e.child(div().flex_none().child(this.note)))
        .when(this.dirty(), (e) => e.child(div().flex_none().text_color(t.accent).child("● Ctrl+S"))))
      .child(this.editor
        ? Editor.new(this.editor).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.note ?? "Loading…"));
  }
}
