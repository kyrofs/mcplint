#!/usr/bin/env node
// Thousands of invalid stdout lines must not grow memory without bound.
import { dispatch, serve } from "./_lib.mjs";

const LINES = Number(process.env.LINES ?? 200_000);
let sent = 0;
serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      for (let i = 0; i < LINES; i += 1) {
        process.stdout.write(`${"x".repeat(180)}-${i}\n`);
        sent += 1;
      }
    }
    dispatch(payload);
  },
});
