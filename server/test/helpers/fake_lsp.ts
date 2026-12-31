import net from "node:net";
import { fileURLToPath } from "node:url";
import type { Config } from "../../src/config.js";

/** What the fake server publishes for a didOpen: raw LSP diagnostics, or nothing. */
export type DiagnosticsFor = (absolutePath: string, text: string) => unknown[] | "silent";

/**
 * A stand-in for the editor's GDScript language server: TCP, LSP framing,
 * answers initialize, and publishes diagnostics on didOpen. It can split
 * frames across writes to exercise the client's buffering.
 */
export class FakeLsp {
  readonly received: Array<{ method: string; params: unknown }> = [];
  splitFrames = false;
  private server: net.Server | null = null;
  private sockets = new Set<net.Socket>();
  private port = 0;

  constructor(private diagnosticsFor: DiagnosticsFor = () => []) {}

  setDiagnostics(fn: DiagnosticsFor): void {
    this.diagnosticsFor = fn;
  }

  /** A config pointing the client at this fake; the bridge fields are unused here. */
  config(projectPath = "/tmp/fake-project"): Config {
    return { projectPath, bridgePort: 1, tokenPath: "/nonexistent", lspPort: this.port };
  }

  async start(): Promise<void> {
    this.server = net.createServer((socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
      let buffer = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        for (;;) {
          const headerEnd = buffer.indexOf("\r\n\r\n");
          if (headerEnd === -1) return;
          const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString())![1]);
          if (buffer.length < headerEnd + 4 + length) return;
          const body = JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString());
          buffer = buffer.subarray(headerEnd + 4 + length);
          this.onMessage(socket, body);
        }
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    const address = this.server.address();
    if (address === null || typeof address === "string") throw new Error("unexpected address");
    this.port = address.port;
  }

  dropClients(): void {
    for (const s of this.sockets) s.destroy();
  }

  async stop(): Promise<void> {
    this.dropClients();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private queue: Promise<void> = Promise.resolve();

  /** Writes are chained so split halves of consecutive frames never interleave. */
  private send(socket: net.Socket, message: object): void {
    const body = JSON.stringify(message);
    const frame = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    this.queue = this.queue.then(async () => {
      if (this.splitFrames && frame.length > 10) {
        const cut = Math.floor(frame.length / 2);
        socket.write(frame.slice(0, cut));
        await new Promise((r) => setTimeout(r, 5));
        socket.write(frame.slice(cut));
      } else {
        socket.write(frame);
      }
    });
  }

  private onMessage(socket: net.Socket, msg: { id?: number; method: string; params: unknown }): void {
    this.received.push({ method: msg.method, params: msg.params });
    if (msg.method === "initialize") {
      this.send(socket, { jsonrpc: "2.0", id: msg.id, result: { capabilities: { textDocumentSync: 1 } } });
      return;
    }
    if (msg.method === "textDocument/didOpen") {
      const doc = (msg.params as { textDocument: { uri: string; text: string } }).textDocument;
      const answer = this.diagnosticsFor(fileURLToPath(doc.uri), doc.text);
      if (answer === "silent") return;
      // A real server also chatters; make sure the client ignores it.
      this.send(socket, { jsonrpc: "2.0", method: "gdscript/capabilities", params: {} });
      this.send(socket, {
        jsonrpc: "2.0",
        method: "textDocument/publishDiagnostics",
        params: { uri: doc.uri, diagnostics: answer },
      });
    }
  }
}
