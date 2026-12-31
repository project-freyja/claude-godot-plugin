import { BridgeClient, BridgeError } from "../bridge.js";
import { ok, toMcp, type McpToolResponse, type ToolError } from "../result.js";

/**
 * The common body of a read tool: call the editor, wrap the result as
 * `{ ok: true, ...result }`, and turn bridge failures into structured errors.
 * `shape` lets a tool rename or nest the editor's result before it is sent.
 */
export async function forward(
  bridge: BridgeClient,
  method: string,
  params: Record<string, unknown> = {},
  shape: (result: unknown) => object = asObject,
): Promise<McpToolResponse> {
  try {
    const result = await bridge.call(method, params);
    return toMcp(ok(shape(result)));
  } catch (err) {
    if (err instanceof BridgeError) return toMcp(err.toolError);
    throw err;
  }
}

function asObject(result: unknown): object {
  return typeof result === "object" && result !== null ? result : { result };
}


/**
 * For tools that combine several editor calls: the editor's result as an
 * object, or the structured ToolError, never a throw for bridge failures.
 */
export async function callBridge(
  bridge: BridgeClient,
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; error: ToolError }> {
  try {
    const result = await bridge.call(method, params);
    return { ok: true, result: isRecord(result) ? result : { result } };
  } catch (err) {
    if (err instanceof BridgeError) return { ok: false, error: err.toolError };
    throw err;
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
