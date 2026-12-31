import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ok, toMcp, type McpToolResponse, type ToolError } from "../result.js";
import type { GameRunner } from "../run.js";

function wrap(result: Record<string, unknown> | ToolError): McpToolResponse {
  return "ok" in result && result.ok === false ? toMcp(result as ToolError) : toMcp(ok(result as Record<string, unknown>));
}

export function registerRunTools(server: McpServer, runner: GameRunner): void {
  server.registerTool(
    "godot_run_start",
    {
      title: "Launch the game",
      description:
        "Starts the project as a child process of this server, the main scene by default or " +
        "one scene, and captures its stdout and stderr for godot_run_get_output. One run at a " +
        "time. Waits up to three seconds for the game's ClaudeRuntime to connect to the editor " +
        "(runtime_connected), which the godot_game_* tools need. Returns running, pid, scene, " +
        "command, runtime_connected, exit_code, the last output lines and any errors so far.",
      inputSchema: {
        scene: z.string().optional().describe("A saved scene to run instead of the main scene, res:// or project-relative."),
        headless: z.boolean().optional().describe("Run with --headless: no window, no rendering. Prints and errors still happen."),
        args: z.array(z.string()).optional().describe("Extra engine arguments, placed before the user-argument separator."),
      },
    },
    async (params) => wrap(await runner.start(params)),
  );

  server.registerTool(
    "godot_run_stop",
    {
      title: "Stop the game",
      description:
        "Sends SIGTERM to the running game, then SIGKILL after timeout_ms. Returns exit_code, " +
        "signal, uptime_ms and how many lines and errors were captured.",
      inputSchema: {
        timeout_ms: z.number().int().min(100).max(30_000).optional().describe("How long to wait before SIGKILL. Default 5000."),
      },
    },
    async (params) => wrap(await runner.stop(params.timeout_ms)),
  );

  server.registerTool(
    "godot_run_status",
    {
      title: "Game process status",
      description:
        "Whether a game launched by godot_run_start is running, with pid, scene, command, " +
        "started_at, uptime_ms, runtime_connected (its ClaudeRuntime autoload talks to the " +
        "editor, so godot_game_* tools work), and after it ends exit_code and signal. " +
        "lines_total and errors_total count the captured output.",
      inputSchema: {},
    },
    async () => wrap(await runner.status()),
  );

  server.registerTool(
    "godot_run_get_output",
    {
      title: "Game output and errors",
      description:
        "Captured stdout and stderr of the current or last run. Without after: the last count " +
        "lines. With after (the next value from a previous call): only newer lines, so a loop " +
        "can follow the game. With wait_ms the call blocks until there is something new " +
        "(wait_for any), an error block (error) or the game has exited (exit), or the time is " +
        "up: one waiting call instead of polling. errors groups Godot's stderr into blocks with " +
        "kind, message and the at location (file, line, func), parsed from the same range. " +
        "Returns lines [{seq, stream, text, t_ms}], errors, next, total, dropped, more and, " +
        "when waiting, waited_ms and timed_out.",
      inputSchema: {
        after: z.number().int().min(0).optional().describe("Return only lines with seq greater than this. Omit for the tail."),
        count: z.number().int().min(1).max(1000).optional().describe("Most lines to return. Default 100."),
        stream: z.enum(["stdout", "stderr", "all"]).optional().describe("Filter by stream. Default all."),
        wait_ms: z.number().int().min(0).max(60_000).optional().describe("Block up to this long for what wait_for names. Default 0: answer at once."),
        wait_for: z
          .enum(["any", "error", "exit"])
          .optional()
          .describe("What to wait for: any new line after the cursor, an error block, or the game's exit. Default any."),
      },
    },
    async (params) => wrap(await runner.output(params)),
  );
}
