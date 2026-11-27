// Keyboard navigation and resizing shared by ninja_layout mods. Mods cannot import across folders:
// identical copies live in nav-spaces, nav-agents, commands, git-changes and git-status; edit all.
import { layout, run, nextCommand } from "herdr";

export const STEP_PX = 40, STEP_SHARE = 0.15;

export const find = (n, id) => n?.id === id ? n : (n?.children ?? []).reduce((f, c) => f ?? find(c, id), null);

export function resizePx(id, by) {
  const n = find(layout(), id);
  if (n) run("layout.resize", { id, px: Math.max(n.min ?? 40, Math.min(n.max ?? 4000, (n.size?.px ?? 240) + by)) });
}

// Moves the divider between weighted siblings a|b; dir -1 is up/left.
export function moveDivider(a, b, dir) {
  const l = layout(), x = find(l, a)?.size?.weight ?? 1, y = find(l, b)?.size?.weight ?? 1, total = x + y;
  const nx = Math.min(total * 0.9, Math.max(total * 0.1, x + dir * STEP_SHARE * total));
  run("layout.resize", { id: a, weight: nx });
  run("layout.resize", { id: b, weight: total - nx });
}

export const DIRS = { "resize-left": -1, "resize-right": 1, "resize-up": -1, "resize-down": 1 };
export const vertical = (c) => c === "resize-up" || c === "resize-down";

// Takes the keyboard on pane.go's "focus"; other commands go to onCommand.
// There is no blur event: a timer redraws once when the keyboard leaves or arrives.
export class Keyboard {
  constructor(cx, onCommand) {
    this.handle = cx.focus_handle();
    this.active = false;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") { this.handle.focus(); this.active = true; }
        onCommand(c, cx);
        cx.notify();
      }
    });
    cx.timer.every(250, (cx) => {
      const now = this.handle.is_focused();
      if (now !== this.active) { this.active = now; cx.notify(); }
    });
  }
}

export function step(ids, cur, by) {
  const i = ids.indexOf(cur);
  return ids[Math.max(0, Math.min(ids.length - 1, i < 0 ? 0 : i + by))];
}

// Keys with Alt/Ctrl/Cmd are never the panel's own: Alt+arrows move between panels (pane.go)
// even when the panel took the keyboard itself, the rest stay for key bindings. True: handled.
export function passModified(e, cx) {
  const m = e.modifiers ?? {};
  if (!m.alt && !m.control && !m.platform) return false;
  const dir = { up: "up", down: "down", left: "left", right: "right" }[e.key];
  if (m.alt && !m.control && !m.platform && !m.shift && dir) { run("pane.go", { direction: dir }); cx.stop_propagation(); }
  return true;
}
