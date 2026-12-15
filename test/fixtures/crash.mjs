#!/usr/bin/env node
// Dies on startup.
import process from "node:process";

console.error("crash fixture: missing configuration");
process.exit(1);
