/**
 * All server logging goes to stderr. Stdout is the MCP transport and must
 * stay clean.
 */
export const log = {
  info(msg: string): void {
    process.stderr.write(`[godot-mcp] ${msg}\n`);
  },
  warn(msg: string): void {
    process.stderr.write(`[godot-mcp] warn: ${msg}\n`);
  },
  error(msg: string): void {
    process.stderr.write(`[godot-mcp] error: ${msg}\n`);
  },
};
