// Minimal MCP-style stdio server (JSON-RPC 2.0, newline-delimited).
// Tools: run_code, audit_code, list_tools. This is the Code Mode shape:
// an agent writes one small program against `input`/`tools` instead of
// round-tripping many individual tool calls, and the program runs in
// the box with the same limits as the CLI.

import { createInterface } from "node:readline";
import { runSnippet, BUILTIN_TOOLS } from "./sandbox.js";
import { auditCode } from "./audit.js";

const TOOLS = [
  {
    name: "run_code",
    description:
      "Run a JavaScript snippet in the BX-5 box. The snippet sees `input` (JSON), " +
      "`state` (persisted object you pass back in), `print(...)` and pure `tools.*` helpers. " +
      "No filesystem, network, environment or host objects exist inside. " +
      "The last expression, an assigned `output`, or a top-level `return` is the result.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string" },
        input: {},
        state: { type: "object" },
        timeoutMs: { type: "number" },
        seed: { type: "number" },
        strict: { type: "boolean" },
      },
      required: ["code"],
    },
  },
  {
    name: "audit_code",
    description: "Statically audit a snippet for host-access, dynamic-code, network and prototype patterns before running it.",
    inputSchema: { type: "object", properties: { code: { type: "string" } }, required: ["code"] },
  },
  {
    name: "list_tools",
    description: "List the names available inside the box (tools.*, print, input, state, output).",
    inputSchema: { type: "object", properties: {} },
  },
];

export async function handleRequest(request) {
  const { id, method, params = {} } = request ?? {};
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  try {
    if (method === "initialize") {
      return reply({
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "bx5", version: "1.0.0" },
      });
    }
    if (method === "tools/list") return reply({ tools: TOOLS });
    if (method === "tools/call") {
      const { name, arguments: args = {} } = params;
      let text;
      if (name === "run_code") {
        const result = await runSnippet(args.code, {
          input: args.input ?? null,
          state: args.state ?? {},
          timeoutMs: typeof args.timeoutMs === "number" ? Math.min(10000, Math.max(50, args.timeoutMs)) : 2000,
          seed: Number.isInteger(args.seed) ? args.seed : 42,
          strict: args.strict === true,
        });
        text = JSON.stringify(result, null, 2);
      } else if (name === "audit_code") {
        text = JSON.stringify(auditCode(args.code), null, 2);
      } else if (name === "list_tools") {
        text = JSON.stringify({ tools: BUILTIN_TOOLS }, null, 2);
      } else {
        return fail(-32602, `unknown tool: ${name}`);
      }
      return reply({ content: [{ type: "text", text }] });
    }
    if (method === "ping") return reply({});
    return fail(-32601, `unknown method: ${method}`);
  } catch (error) {
    return fail(-32603, error.message);
  }
}

export function serveMcp(input = process.stdin, output = process.stdout) {
  const rl = createInterface({ input });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let request;
    try { request = JSON.parse(line); } catch { return; }
    if (request.id === undefined) return; // notification
    output.write(`${JSON.stringify(await handleRequest(request))}\n`);
  });
}
