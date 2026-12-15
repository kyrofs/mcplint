#!/usr/bin/env node
// Draft-2020-12-legal constructs that used to be reported as MCP026.
import { dispatch, parseError, serve } from "./_lib.mjs";

const tools = [
  {
    name: "legal",
    description: "A legal schema: extra properties are typed, enum repeats a value, length range is empty.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { enum: ["fast", "fast", "slow"] },
        note: { type: "string", minLength: 5, maxLength: 1 },
      },
      required: ["mode"],
      additionalProperties: { type: "string" },
    },
  },
];

serve({ message: (payload) => dispatch(payload, { tools }), parseError });
