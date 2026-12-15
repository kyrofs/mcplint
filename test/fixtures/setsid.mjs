#!/usr/bin/env node
// A server that forks a `setsid` grandchild: the grandchild leaves the process
// group, so only an explicit tree walk can stop it on close.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { dispatch, parseError, serve } from "./_lib.mjs";

if (process.env.SETSID_PID_FILE) {
  const child = spawn("setsid", ["sleep", "300"], { detached: true, stdio: "ignore" });
  child.unref();
  fs.writeFileSync(process.env.SETSID_PID_FILE, String(child.pid));
}

serve({
  message: (payload) => dispatch(payload),
  parseError,
});
