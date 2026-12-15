#!/usr/bin/env node
// A server whose tools are callable but whose schemas a client cannot compile.
import { fail, reply, serve } from "./_lib.mjs";

const TOOLS = [
  {
    name: "write_file",
    description: "Write text to a file inside the workspace and report the number of bytes.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Destination path." },
        mode: { type: "objekt", description: "Writing mode." },
      },
      required: ["missing", "path"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { bytes: { type: 42 } },
      required: ["bytes"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
];

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "schemas", version: "1.0.0" },
        instructions: "Fixture with broken schemas.",
      });
    }
    if (payload.method === "notifications/initialized") return undefined;
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") return reply(payload.id, { tools: TOOLS });
    if (payload.method === "tools/call") return reply(payload.id, { isError: true, content: [{ type: "text", text: "not implemented" }] });
    if (payload.method === "notifications/cancelled") return undefined;
    return fail(payload.id, -32601, "Method not found");
  },
});
