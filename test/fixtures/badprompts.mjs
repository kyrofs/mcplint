#!/usr/bin/env node
// A server that lists prompts but cannot resolve one.
import { fail, reply, serve } from "./_lib.mjs";

serve({
  message: (payload) => {
    switch (payload.method) {
      case "initialize":
        return reply(payload.id, {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {}, prompts: {} },
          serverInfo: { name: "badprompts", version: "1.0.0" },
          instructions: "Fixture with a broken prompts surface.",
        });
      case "notifications/initialized":
        return undefined;
      case "ping":
        return reply(payload.id, {});
      case "tools/list":
        return reply(payload.id, { tools: [] });
      case "prompts/list":
        return reply(payload.id, {
          prompts: [{ name: "greet", description: "Greet the user.", arguments: [] }],
        });
      case "prompts/get":
        return fail(payload.id, -32602, "Invalid params");
      case "notifications/cancelled":
        return undefined;
      default:
        return fail(payload.id, -32601, "Method not found");
    }
  },
});
