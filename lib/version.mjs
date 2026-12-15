import { readFileSync } from "node:fs";

// Single source of truth for the version: the report, the SARIF tool block and
// the clientInfo sent to servers must all agree with package.json.
export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
