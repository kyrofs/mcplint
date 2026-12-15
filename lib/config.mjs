import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { RULES } from "./rules.mjs";

export const CONFIG_FILE = ".mcplint.json";
export const FORMATS = new Set(["terminal", "json", "sarif", "md", "junit"]);

const KEYS = new Set(["format", "timeoutMs", "serverName", "strict", "quiet", "ignore", "baseline"]);

export class ConfigError extends Error {}

export function loadConfig({ cwd = process.cwd(), explicit = null } = {}) {
  const file = explicit ? path.resolve(cwd, explicit) : path.join(cwd, CONFIG_FILE);
  if (!existsSync(file)) {
    if (explicit) throw new ConfigError(`config file not found: ${file}`);
    return {};
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`${file}: ${error.message}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ConfigError(`${file}: expected a JSON object`);
  }
  for (const key of Object.keys(raw)) {
    if (!KEYS.has(key)) throw new ConfigError(`${file}: unknown key "${key}"`);
  }
  if (raw.format !== undefined && typeof raw.format !== "string") throw new ConfigError(`${file}: format must be a string`);
  if (raw.timeoutMs !== undefined && !Number.isInteger(raw.timeoutMs)) throw new ConfigError(`${file}: timeoutMs must be an integer`);
  if (raw.serverName !== undefined && typeof raw.serverName !== "string") throw new ConfigError(`${file}: serverName must be a string`);
  for (const key of ["strict", "quiet"]) {
    if (raw[key] !== undefined && typeof raw[key] !== "boolean") throw new ConfigError(`${file}: ${key} must be a boolean`);
  }
  if (raw.ignore !== undefined) {
    if (!Array.isArray(raw.ignore) || raw.ignore.some((id) => typeof id !== "string")) {
      throw new ConfigError(`${file}: ignore must be an array of rule ids`);
    }
    for (const id of raw.ignore) {
      if (!RULES[id]) throw new ConfigError(`${file}: unknown rule "${id}" in ignore`);
    }
  }
  if (raw.baseline !== undefined && typeof raw.baseline !== "string") throw new ConfigError(`${file}: baseline must be a path`);
  return raw;
}

export function validateSettings(settings, source = "options") {
  const problems = [];
  if (!FORMATS.has(settings.format)) {
    problems.push(`format "${settings.format}" is not one of ${[...FORMATS].join(", ")}`);
  }
  // Beyond 2^31-1 Node clamps the timer to 1 ms, so a healthy server would be
  // reported as timing out immediately.
  if (!Number.isInteger(settings.timeoutMs) || settings.timeoutMs < 500 || settings.timeoutMs > 2_147_483_647) {
    problems.push("timeoutMs must be an integer between 500 and 2147483647");
  }
  if (settings.serverName !== null && (typeof settings.serverName !== "string" || settings.serverName.length === 0)) {
    problems.push("serverName must be a non-empty string");
  }
  for (const id of settings.ignore) {
    if (!RULES[id]) problems.push(`unknown rule "${id}" in ignore`);
  }
  if (problems.length > 0) throw new ConfigError(`${source}: ${problems.join("; ")}`);
  return settings;
}
