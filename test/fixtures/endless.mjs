#!/usr/bin/env node
// A server whose pagination never terminates.
import { fail, parseError, reply, serve } from "./_lib.mjs";

let page = 0;
serve({
  parseError,
  message: (payload) => {
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "endless", version: "1.0.0" },
        instructions: "Endless pagination.",
      });
    }
    if (payload.method === "tools/list") {
      page += 1;
      return reply(payload.id, { tools: [], nextCursor: `page-${page}` });
    }
    return fail(payload.id, -32601, "Method not found");
  },
});
