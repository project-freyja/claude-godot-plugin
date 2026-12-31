import { BridgeClient, BridgeError } from "../bridge.js";
import { ok, toMcp, type McpToolResponse } from "../result.js";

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
