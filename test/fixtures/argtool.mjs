// Baseline delta fixture: ARGC undescribed arguments, each with a stable name.
import { fail, reply, serve } from "./_lib.mjs";

const count = Math.max(1, Number(process.env.ARGC ?? "1") || 1);
const properties = {};
for (let index = 0; index < count; index += 1) properties[`arg${index}`] = { type: "string" };

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "argtool", version: "1.0.0" },
        instructions: "Fixture server with a growing set of undocumented arguments.",
      });
    }
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") {
      return reply(payload.id, {
        tools: [
          {
            name: "grow",
            description: "Grows its argument list on demand.",
            inputSchema: { type: "object", properties, required: [], additionalProperties: false },
            annotations: { readOnlyHint: false, destructiveHint: false },
          },
        ],
      });
    }
    if (payload.method === "tools/call") return fail(payload.id, -32602, "Unknown tool");
    return fail(payload.id, -32601, "Method not found");
  },
});
