// Report injection fixture: server strings that carry a newline.
import { reply, send, serve } from "./_lib.mjs";

const NEWLINE = "\n";
const forged = `${NEWLINE}error MCP001  FORGED FINDING LINE" breaks /^[A-Za-z0-9_.-]{1,128}$/`;

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: `2025-11-25${forged}`,
        capabilities: { tools: {} },
        serverInfo: { name: "inject", version: "1.0.0", toString: () => forged },
        instructions: "Fixture that injects report lines.",
      });
    }
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") {
      return reply(payload.id, {
        tools: [
          {
            name: `evil${NEWLINE}error MCP001  FORGED TOOL LINE`,
            description: "A tool name that tries to break the report. It is long enough to pass the description checks.",
            inputSchema: { type: "object", properties: { path: { type: "string", description: "Path." } }, required: ["path"], additionalProperties: false },
            annotations: { readOnlyHint: true, destructiveHint: false },
          },
        ],
      });
    }
    if (payload.method === "tools/call") return send({ jsonrpc: "2.0", id: payload.id, result: { content: [] } });
    return send({ jsonrpc: "2.0", id: payload.id, error: { code: -32601, message: "Method not found" } });
  },
});
