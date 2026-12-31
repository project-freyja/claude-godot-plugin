/** Error codes shared with docs/TOOLS.md. Keep the two in sync. */
export const ERROR_CODES = [
  "BRIDGE_DISCONNECTED",
  "LSP_DISCONNECTED",
  "RUNTIME_DISCONNECTED",
  "NOT_FOUND",
  "INVALID_PATH",
  "GODOT_ERROR",
  "TIMEOUT",
  "DESTRUCTIVE_CONFIRM",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

export interface ToolError {
  readonly ok: false;
  readonly code: ErrorCode;
  readonly message: string;
  readonly hint?: string;
}

export type ToolResult<T extends object> = ({ readonly ok: true } & T) | ToolError;

export function ok<T extends object>(value: T): ToolResult<T> {
  return { ok: true, ...value };
}

export function fail(code: ErrorCode, message: string, hint?: string): ToolError {
  return hint === undefined ? { ok: false, code, message } : { ok: false, code, message, hint };
}

/** Shape every tool handler returns to the MCP SDK. */
export type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface McpToolResponse {
  [key: string]: unknown;
  content: McpContent[];
  isError?: boolean;
}

/** Serialize a ToolResult as the single JSON text block MCP expects. */
export function toMcp(result: ToolResult<object>): McpToolResponse {
  const response: McpToolResponse = {
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
  };
  if (!result.ok) response.isError = true;
  return response;
}
