// "Save changes to <file>?" dialog with Save / Don't save / Cancel, opened by file-edit before
// closing an unsaved tab (props {name}). Runs file-edit.close-save, close-discard, or (Cancel/Esc) file-edit.resume.
// ←→ / Tab move between buttons, Enter picks, Esc cancels.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";

const SIZE = { w: 420, h: 150 };
const CHOICES = [
  { id: "save", label: "Save", command: "file-edit.close-save" },
  { id: "discard", label: "Don't save", command: "file-edit.close-discard" },
  { id: "cancel", label: "Cancel", command: null },
];

export default class SavePrompt extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  pick(c) {
    closeOverlay(props().overlay);
    run(c.command ?? "file-edit.resume");
  }

  render() {
    const t = theme(), p = props() ?? {};
    return v_flex().id("save-prompt").w(SIZE.w).h(SIZE.h).p(18).gap(12).rounded(8).bg(t.popover).text_size(13)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        const by = { left: -1, right: 1, tab: e.modifiers?.shift ? -1 : 1 }[e.key];
        if (by) this.at = (this.at + by + CHOICES.length) % CHOICES.length;
        else if (e.key === "enter") return this.pick(CHOICES[this.at]);
        else if (e.key === "escape") return this.pick(CHOICES[2]);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child(`Save changes to ${p.name ?? "this file"}?`))
      .child(div().flex_1().text_color(t.muted).child("Your changes are lost if you don't save them."))
      .child(h_flex().justify_end().gap(8).text_size(12).children(CHOICES.map((c, i) =>
        h_flex().id(`sp-${c.id}`).h(32).px(14).items_center().rounded(8).border_1().cursor_pointer()
          .border_color(i === this.at ? t.accent : t.input).bg(c.id === "save" ? t.solid : t.raised)
          .text_color(c.id === "save" ? t.solid_foreground : t.foreground)
          .hover((s) => s.opacity(0.88)).on_click(() => this.pick(c)).child(c.label))));
  }
}
