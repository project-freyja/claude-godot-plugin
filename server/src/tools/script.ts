import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import path from "node:path";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { LspClient, LspError, type Diagnostic } from "../lsp.js";
import { fail, ok, toMcp, type McpToolResponse, type ToolError } from "../result.js";
import { callBridge, forward, isRecord } from "./forward.js";

const DEFAULT_MAX_FILES = 200;

export interface FileDiagnostic extends Diagnostic {
  readonly path: string;
}

/** Diagnostics for one res:// file, or the LSP failure as a ToolError. */
export async function diagnoseFile(
  lsp: LspClient,
  projectPath: string,
  resPath: string,
  text: string,
): Promise<{ ok: true; diagnostics: FileDiagnostic[] } | { ok: false; error: ToolError }> {
  const absolute = path.join(projectPath, resPath.replace(/^res:\/\//, ""));
  try {
    const list = await lsp.diagnose(absolute, text);
    return { ok: true, diagnostics: list.map((d) => ({ path: resPath, ...d })) };
  } catch (err) {
    if (err instanceof LspError) return { ok: false, error: err.toolError };
    throw err;
  }
}

export function summarize(diagnostics: readonly FileDiagnostic[], includeWarnings: boolean): Record<string, unknown> {
  const kept = includeWarnings ? diagnostics : diagnostics.filter((d) => d.severity === "error");
  return {
    error_count: diagnostics.filter((d) => d.severity === "error").length,
    warning_count: diagnostics.filter((d) => d.severity === "warning").length,
    diagnostics: kept,
  };
}

/** script.* tools: source files in the project. */
export function registerScriptTools(server: McpServer, bridge: BridgeClient, lsp: LspClient): void {
  const projectPath = lsp.config.projectPath;

  server.registerTool(
    "godot_script_read",
    {
      title: "Read a script or text file",
      description:
        "Returns the text of a file inside the project: .gd scripts, and also .tscn, .tres, " +
        ".gdshader, .json or any other text file. Reports size_bytes, line_count and the " +
        "editor's resource type. Paths outside res:// are refused with INVALID_PATH.",
      inputSchema: {
        path: z
          .string()
          .describe("File path, res:// or relative to the project root, such as 'scripts/main.gd'. uid:// is accepted."),
        max_bytes: z
          .number()
          .int()
          .min(1)
          .max(4 * 1024 * 1024)
          .optional()
          .describe("Read at most this many bytes; truncated is true when the file is larger. Default 262144."),
      },
    },
    (params) => forward(bridge, "script.read", params),
  );

  server.registerTool(
    "godot_script_search",
    {
      title: "Search project files with a regex",
      description:
        "Searches text files under res:// line by line with a PCRE2 regular expression and " +
        "returns path, 1-based line number and the line text for each match, with optional " +
        "context lines. Defaults to .gd files; set glob to search scenes, resources or " +
        "shaders. total and truncated say whether more matched than were returned.",
      inputSchema: {
        pattern: z.string().describe("Regular expression (PCRE2). Example: 'func _ready\\\\('."),
        path: z
          .string()
          .optional()
          .describe("Directory to search, res:// or relative to the project root. Default: the root."),
        glob: z
          .string()
          .optional()
          .describe("Wildcard on the project-relative path; * crosses folders. Default '*.gd'. Use '*' for all text files."),
        case_sensitive: z.boolean().optional().describe("Default true."),
        context: z
          .number()
          .int()
          .min(0)
          .max(5)
          .optional()
          .describe("Lines of context before and after each match. Default 0."),
        max_results: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("Maximum matches to return. Default 200."),
      },
    },
    (params) => forward(bridge, "script.search", params),
  );

  server.registerTool(
    "godot_script_get_errors",
    {
      title: "Get script parse and analysis errors",
      description:
        "Checks GDScript files with the editor's own analyzer, via its language server, and " +
        "returns every error and warning with 1-based line and column. Checks the whole " +
        "project by default; pass a directory or a single file to narrow it. Use after " +
        "editing scripts to confirm they compile.",
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe("A .gd file, or a directory to check recursively. Default: the project root."),
        glob: z
          .string()
          .optional()
          .describe("Wildcard on the project-relative path when checking a directory. Default '*.gd'."),
        include_warnings: z.boolean().optional().describe("Include warnings as well as errors. Default true."),
        max_files: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("Check at most this many files; files_truncated reports if more matched. Default 200."),
      },
    },
    async (params): Promise<McpToolResponse> => {
      const includeWarnings = params.include_warnings ?? true;
      const maxFiles = params.max_files ?? DEFAULT_MAX_FILES;
      const glob = params.glob ?? "*.gd";

      // A directory lists files; a single file reads directly.
      let files: string[];
      const listed = await callBridge(bridge, "project.list_files", {
        ...(params.path !== undefined ? { path: params.path } : {}),
        glob,
        limit: maxFiles,
      });
      let filesTruncated = false;
      if (listed.ok) {
        files = (Array.isArray(listed.result["files"]) ? listed.result["files"] : [])
          .map((f: unknown) => (isRecord(f) ? String(f["path"]) : ""))
          .filter((p) => p !== "");
        filesTruncated = listed.result["truncated"] === true;
      } else if (listed.error.code === "NOT_FOUND" && params.path !== undefined) {
        const single = await callBridge(bridge, "script.read", { path: params.path });
        if (!single.ok) return toMcp(single.error);
        files = [String(single.result["path"])];
      } else {
        return toMcp(listed.error);
      }

      const all: FileDiagnostic[] = [];
      for (const resPath of files) {
        const read = await callBridge(bridge, "script.read", { path: resPath });
        if (!read.ok) return toMcp(read.error);
        const checked = await diagnoseFile(lsp, projectPath, resPath, String(read.result["text"] ?? ""));
        if (!checked.ok) return toMcp(checked.error);
        all.push(...checked.diagnostics);
      }
      return toMcp(
        ok({
          files_checked: files.length,
          files_truncated: filesTruncated,
          ...summarize(all, includeWarnings),
        }),
      );
    },
  );

  server.registerTool(
    "godot_script_write",
    {
      title: "Write a script or text file",
      description:
        "Writes a text source file (.gd, .gdshader, .json, .md, ...) inside the project as one " +
        "undo step, so Ctrl+Z in the editor restores the previous content or removes a new " +
        "file. A script that is loaded in the editor is reloaded in place. Returns the " +
        "editor's parse and analysis diagnostics for the new text so you can fix errors in " +
        "the next call. With check_only, nothing is written and only diagnostics are returned. " +
        "Scenes, resources and project.godot are refused; they have their own tools.",
      inputSchema: {
        path: z.string().describe("File path, res:// or relative to the project root. Missing folders are created."),
        text: z.string().describe("The complete new file content."),
        check_only: z.boolean().optional().describe("Only report diagnostics; write nothing. Default false."),
      },
    },
    async (params): Promise<McpToolResponse> => {
      const checkOnly = params.check_only ?? false;
      const written = await callBridge(bridge, "script.write", {
        path: params.path,
        text: params.text,
        check_only: checkOnly,
      });
      if (!written.ok) return toMcp(written.error);
      const resPath = String(written.result["path"]);

      let diagnostics: Record<string, unknown>;
      if (resPath.endsWith(".gd")) {
        const checked = await diagnoseFile(lsp, projectPath, resPath, params.text);
        diagnostics = checked.ok
          ? { available: true, ...summarize(checked.diagnostics, true) }
          : { available: false, ...checked.error };
      } else {
        diagnostics = { available: false, reason: "Only .gd files are analyzed." };
      }
      if (!checkOnly && !written.result["written"]) {
        return toMcp(fail("GODOT_ERROR", `The editor did not report writing ${resPath}.`));
      }
      return toMcp(ok({ ...written.result, diagnostics }));
    },
  );

  server.registerTool(
    "godot_script_get_class_info",
    {
      title: "Describe an engine class or a script",
      description:
        "What ClassDB knows about an engine class (Node2D, TileMapLayer, StandardMaterial3D): " +
        "parent chain, whether it can be instantiated, properties with types and hints, methods " +
        "with typed args, defaults and return types, signals, enums and constants. For a global " +
        "class_name or a res:// script path: the script's own members and base class, with " +
        "inherited_* from the engine base when include_inherited. Own members only by default; " +
        "filter keeps names containing the text. Use it to find the right property or method " +
        "before calling the node, resource or game tools.",
      inputSchema: {
        class: z.string().describe("Engine class name, global class_name, or res:// path of a script."),
        include_inherited: z.boolean().optional().describe("Also members of ancestor classes. Default false: the class's own."),
        filter: z.string().optional().describe("Keep only members whose name contains this, case-insensitive."),
      },
    },
    (params) => forward(bridge, "script.get_class_info", params),
  );
}
