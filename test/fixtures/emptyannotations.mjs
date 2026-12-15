#!/usr/bin/env node
// A tool that carries an empty annotations object: nothing is declared.
import { fail, reply, serve } from "./_lib.mjs";

serve({
  message: (payload) => {
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "emptyannotations", version: "1.0.0" },
        instructions: "Empty annotations.",
      });
    }
    if (payload.method === "tools/list") {
      return reply(payload.id, {
        tools: [
          {
            name: "peek",
            description: "Peeks at a file without declaring its safety.",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            annotations: {},
          },
        ],
      });
    }
    return fail(payload.id, -32601, "Method not found");
  },
});
