#!/usr/bin/env node
// A prompt whose argument is documented but optional, yet required at runtime.
import { fail, reply, serve } from "./_lib.mjs";

serve({
  message: (payload) => {
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { prompts: {} },
        serverInfo: { name: "optionalprompts", version: "1.0.0" },
        instructions: "Demands an argument it declares optional.",
      });
    }
    if (payload.method === "prompts/list") {
      return reply(payload.id, {
        prompts: [{ name: "topic", description: "Summarise a topic.", arguments: [{ name: "topic", description: "What to summarise.", required: false }] }],
      });
    }
    if (payload.method === "prompts/get") {
      if (payload.params?.arguments?.topic) return reply(payload.id, { messages: [{ role: "user", content: { type: "text", text: "ok" } }] });
      return fail(payload.id, -32602, "topic is required");
    }
    return fail(payload.id, -32601, "Method not found");
  },
});
