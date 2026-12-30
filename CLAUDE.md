# CLAUDE.md

Working agreement for Claude in this repo. Read `docs/STATUS.md` first every
session, then the doc that matches the task.

## What this repo is

A Godot 4.7 editor addon (`addons/claude_bridge/`, GDScript) and a local MCP
server (`server/`, TypeScript, stdio transport) that together let Claude Code
operate the Godot editor and a running game. `sandbox/` is a scratch Godot
project for testing the addon. The real game lives in its own repo.

## Source of truth

- `docs/TOOLS.md` defines every MCP tool: name, params, return shape, errors.
  Change the doc in the same commit as the code. If they disagree, the doc wins
  and the code is the bug.
- `docs/DECISIONS.md` records architecture decisions. Add an entry before
  reversing one.
- `docs/STATUS.md` says what is done, in progress, and next. Update it at the
  end of every working session.

## Conventions

Full rules in `docs/CONVENTIONS.md`. The short version:

- GDScript: static typing everywhere, `snake_case` for members, `PascalCase`
  for classes and nodes, one class per file, `class_name` only for shared types.
- TypeScript: strict mode, ESM, no `any`, zod schemas for every tool input.
- Tool names: `godot_<area>_<verb>` (`godot_scene_get_tree`, `godot_run_start`).
- Commits: imperative subject under 60 chars, body explains why. One concern
  per commit.
- No new dependency without a line in `docs/DECISIONS.md` saying why.

## How to work here

- Build the smallest vertical slice first, test it in `sandbox/`, then widen.
- Every editor mutation goes through Godot's `EditorUndoRedoManager` so the
  user can undo it.
- Never write to a user's project outside the addon folder without a tool call
  the user can see in the transcript.
- Prefer returning structured JSON over prose from tools. Keep payloads small;
  offer depth or filter params instead of dumping whole trees.
- When something is unverified (not run in the editor), say so plainly.
- Ask before: deleting files in a project, changing `project.godot`, or
  adding a dependency. Everything else, proceed.

## Running things

Commands live in `docs/CONVENTIONS.md` under "Dev loop" and will be filled in
as the server and addon take shape. Until then, nothing here runs yet.
