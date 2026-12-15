#!/usr/bin/env node
// A resources-only server: capabilities has no tools, and tools/list is empty.
// That is legal — MCP006 must stay quiet.
import { fail, parseError, reply, serve } from "./_lib.mjs";

const INIT = {
  protocolVersion: "2025-06-18",
  capabilities: { resources: {} },
  serverInfo: { name: "resources-only", version: "1.0.0" },
  instructions: "Fixture that serves resources only; it has no tools to offer.",
};

serve({
  message: (payload) => {
    if (payload.method === "initialize") return reply(payload.id, INIT);
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") return reply(payload.id, { tools: [] });
    if (payload.method === "resources/list") return reply(payload.id, { resources: [] });
    if (payload.method === "tools/call") {
      return reply(payload.id, { isError: true, content: [{ type: "text", text: "no tools here" }] });
    }
    if (payload.method === "notifications/initialized" || payload.method === "notifications/cancelled") return undefined;
    return fail(payload.id, -32601, "Method not found");
  },
  parseError,
});
