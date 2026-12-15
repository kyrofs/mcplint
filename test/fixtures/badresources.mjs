#!/usr/bin/env node
// A server that claims resources support but answers resources/list with an error.
import { fail, reply, serve } from "./_lib.mjs";

serve({
  message: (payload) => {
    switch (payload.method) {
      case "initialize":
        return reply(payload.id, {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "badresources", version: "1.0.0" },
          instructions: "Fixture with a broken resources surface.",
        });
      case "notifications/initialized":
        return undefined;
      case "ping":
        return reply(payload.id, {});
      case "tools/list":
        return reply(payload.id, { tools: [] });
      case "resources/list":
        return fail(payload.id, -32601, "Method not found");
      case "notifications/cancelled":
        return undefined;
      default:
        return fail(payload.id, -32601, "Method not found");
    }
  },
});
