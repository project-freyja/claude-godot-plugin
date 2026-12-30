# Status

Read this first. Update it at the end of every session.

**Last updated:** 2026-12-30

## Where we are

Phase 0, Foundation. Repo and docs exist. No code yet.

## Done this session

- Repo initialized at `~/Projects/github/claude-godot-plugin` on `main`
- Layout: `addons/claude_bridge/`, `server/`, `sandbox/`, `docs/`
- Wrote `README.md`, `CLAUDE.md`, and all `docs/*`

## In progress

Nothing.

## Next up

1. Sandbox Godot project (minimal scene + script) so the addon has a host
2. Server scaffold with a `godot_ping` tool
3. Addon scaffold: `plugin.cfg`, bridge starts, answers `ping`
4. Wire them: `claude mcp add godot ...` and confirm round trip

## Open questions

- License for the repo (MIT is the default suggestion; none chosen yet)
- Whether the game repo should live beside this one or inside `sandbox/`
  grows into it. Current plan: separate repo, sandbox stays throwaway.
- Godot editor setting UI for port and token, or config file only

## Environment notes

- Godot 4.7.stable at `/Applications/Godot.app`
- Node v23.9.0, npm 11.5.2
- The home directory is itself a git repo. This project is its own nested
  repo, which is fine, but `git status` from `~` will show it as untracked.
