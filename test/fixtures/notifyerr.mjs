#!/usr/bin/env node
// A server that rejects notifications/initialized with an id-null error reply.
import { dispatch, fail } from "./_lib.mjs";

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      continue;
    }
    if (payload.method === "notifications/initialized") {
      fail(null, -32601, "Method not found");
      continue;
    }
    process.stdout.write(`${JSON.stringify(dispatch(payload))}\n`);
  }
});
process.stdin.on("end", () => process.exit(0));
