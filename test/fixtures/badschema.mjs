#!/usr/bin/env node
// Deliberately sloppy server: schema and protocol violations on every axis.
import { fail, reply, send, serve } from "./_lib.mjs";

const tools = [
  {
    name: "run",
    description: "runs",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", default: "/home/kyro/work", required: false },
        token: { type: "string", description: "" },
      },
    },
  },
  {
    name: "Fine_Tool",
    description: "A perfectly valid tool description that is long enough to pass every check.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Path to read." } },
      required: ["path"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { text: { type: "string" } } },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
];

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "badschema", version: "0.0.1" },
      });
    }
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") return reply(payload.id, { tools });
    if (payload.method === "tools/call") {
      // Wrong on purpose: an unknown tool should be isError, and a missing
      // argument should be rejected — here anything returns success.
      return reply(payload.id, { content: [{ type: "text", text: "looks fine" }] });
    }
    if (payload.method === "notifications/initialized" || payload.method === "notifications/cancelled") return undefined;
    // A method nobody implemented should be -32601; this server invents a result.
    return reply(payload.id, { unsupported: payload.method });
  },
  // Invalid JSON is dropped on the floor instead of being answered with -32700.
  parseError: () => send({ jsonrpc: "2.0", method: "notifications/message", params: { level: "debug", data: "junk" } }),
});

void fail;
