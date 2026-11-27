# ninja_layout for Herdr

A keyboard-first [Herdr](https://herdr.dev) layout for git work with agents:
- Saved commands, spaces and agents in the sidebar
- A Changes panel that stages single lines
- Commit history from the status bar
- Quick open (Ctrl+Shift+P) into editor tabs

![ninja_layout](preview.png)

![Staging lines in the Changes panel](demo.gif)

See [RECIPE.md](RECIPE.md) for every feature and key.

## Install

Paste this to an agent running inside Herdr:

> Add the Herdr layout from https://github.com/niranjanjoshi91/herdr_layout
> (layout `ninja_layout`, its 9 mods and its `keys.json`). Follow the
> "Layouts and mods other people made" steps in AGENTS.md.

By hand:

1. Copy `layouts/ninja_layout.json` to `~/.config/herdr-app/layouts/`.
2. Copy each folder in `mods/` to `~/.config/herdr-app/mods/`. Never
   overwrite a mod of the same name; rename it instead.
3. **Merge `keys.json`, don't replace yours.** Add the `layout:ninja_layout`
   and `mod:*` sections. Copy `global` and `terminal` keys only if you want
   them, and keep your own keys where they clash.
4. Run `herdr-app check ~/.config/herdr-app/mods/<name>` for each mod.
5. Run `herdr-app do layout.switch '{"name":"ninja_layout"}'`.
   `ctrl-shift-l` switches back.

## What it runs

The mods run `git`, `rg`/`find`, `sh` and `hc send` on your machine. They
read and write files only inside your repos. Nothing reaches the network.

## Repo layout

This repo is the author's `~/.config/herdr-app`. A whitelist `.gitignore`
tracks only the published package:
- `layouts/ninja_layout.json`
- `mods/<9 mods>`
- `keys.json`
- the docs, `preview.png` and `demo.gif`

`AGENTS.local.md` holds the author's setup notes for agents.
