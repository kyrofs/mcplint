#!/usr/bin/env node
// A server that answers initialize and then exits while the audit is probing.
import { fail, reply, serve } from "./_lib.mjs";

serve({
  message: (payload) => {
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "deadserver", version: "1.0.0" },
        instructions: "Dies after startup.",
      });
    }
    if (payload.method === "tools/list") return process.exit(0);
    return undefined;
  },
});
