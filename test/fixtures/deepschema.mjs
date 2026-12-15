// Deep schema fixture: DEPTH levels of nested objects. JSON.parse handles this
// depth; the linter's walkers must not overflow the stack.
import { fail, reply, serve } from "./_lib.mjs";

const depth = Number(process.env.DEPTH ?? "3000") || 3000;
let schema = { type: "string" };
for (let index = 0; index < depth; index += 1) {
  schema = { type: "object", properties: { inner: schema } };
}

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "deepschema", version: "1.0.0" },
        instructions: "Fixture with a hostile nesting depth.",
      });
    }
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") {
      return reply(payload.id, {
        tools: [
          {
            name: "deep",
            description: "Deeply nested input schema for the recursion guard.",
            inputSchema: schema,
            annotations: { readOnlyHint: false, destructiveHint: false },
          },
        ],
      });
    }
    if (payload.method === "tools/call") return fail(payload.id, -32602, "Unknown tool");
    return fail(payload.id, -32601, "Method not found");
  },
});
