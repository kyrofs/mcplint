#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import fs from "node:fs";
import { audit } from "../lib/audit.mjs";
import { HttpClient } from "../lib/http.mjs";
import { evaluate, RULES } from "../lib/rules.mjs";
import { closeAllClients } from "../lib/client.mjs";
import { ConfigError, loadConfig, validateSettings } from "../lib/config.mjs";
import { applyFilters, writeBaseline } from "../lib/filter.mjs";
import { buildReport, formatJson, formatJunit, formatMarkdown, formatSarif, formatTerminal, VERSION } from "../lib/report.mjs";

const USAGE = `mcplint — lint a live MCP server

Usage:
  mcplint [options] -- <command> [args...]

Examples:
  mcplint -- node server.mjs
  mcplint -- npx -y @modelcontextprotocol/server-filesystem /tmp
  mcplint --format sarif -- npx -y my-mcp-server > report.sarif
  mcplint --http http://127.0.0.1:8931/mcp

Options:
  --format <terminal|json|sarif|md|junit>  Output format (default: terminal)
  --timeout <ms>                     Per-request deadline (default: 8000)
  --server-name <name>               Name used for mcp__server__tool length checks
  --ignore <RULE>                    Skip a rule; repeat for several rules
  --baseline <file>                  Suppress findings recorded in a baseline
  --write-baseline <file>            Record current findings and exit 0
  --config <file>                    Config file (default: .mcplint.json if present)
  --strict                           Exit 1 on warnings too
  --quiet                            Terminal output: errors only
  --list-rules                       Print the rule catalogue
  --explain <RULE>                   Print one rule and its rationale
  -h, --help                         This text
  -v, --version                      Version

Exit codes: 0 clean, 1 findings (or warnings with --strict), 2 usage error.`;

// Ctrl-C must take the detached server group with it.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.on(signal, () => {
    closeAllClients().finally(() => process.exit(code));
  });
}

function parse(argv) {
  const options = {
    format: null,
    timeoutMs: null,
    strict: null,
    quiet: null,
    serverName: null,
    http: null,
    ignore: [],
    baseline: null,
    writeBaseline: null,
    configPath: null,
  };
  const separator = argv.indexOf("--");
  const head = separator >= 0 ? argv.slice(0, separator) : argv.slice();
  const tail = separator >= 0 ? argv.slice(separator + 1) : [];
  const rest = [];

  for (let i = 0; i < head.length; i += 1) {
    const arg = head[i];
    const next = () => {
      const value = head[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return value;
    };
    if (arg === "--format") options.format = next();
    else if (arg === "--timeout") options.timeoutMs = Number(next());
    else if (arg === "--server-name") options.serverName = next();
    else if (arg === "--http") options.http = next();
    else if (arg === "--ignore") options.ignore.push(next());
    else if (arg === "--baseline") options.baseline = next();
    else if (arg === "--write-baseline") options.writeBaseline = next();
    else if (arg === "--config") options.configPath = next();
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--quiet") options.quiet = true;
    else if (arg === "--list-rules" || arg === "--explain") options.action = { kind: arg.slice(2), value: arg === "--explain" ? next() : null };
    else if (arg === "-h" || arg === "--help") options.action = { kind: "help" };
    else if (arg === "-v" || arg === "--version") options.action = { kind: "version" };
    else if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
    else rest.push(arg);
  }

  const [command, ...args] = separator >= 0 ? tail : rest;
  options.command = command;
  options.args = args;
  return options;
}

function resolveSettings(cli, config) {
  return validateSettings(
    {
      format: cli.format ?? config.format ?? "terminal",
      timeoutMs: cli.timeoutMs ?? config.timeoutMs ?? 8_000,
      serverName: cli.serverName ?? config.serverName ?? null,
      strict: cli.strict ?? config.strict ?? false,
      quiet: cli.quiet ?? config.quiet ?? false,
      ignore: [...(config.ignore ?? []), ...cli.ignore],
      baseline: cli.baseline ?? config.baseline ?? null,
      writeBaseline: cli.writeBaseline,
    },
    cli.configPath ? `config ${cli.configPath}` : "options",
  );
}

function printRules() {
  for (const [id, rule] of Object.entries(RULES)) {
    console.log(`${id}  ${rule.severity.padEnd(5)}  ${rule.title}`);
  }
}

function explain(id) {
  const rule = RULES[id];
  if (!rule) {
    console.error(`unknown rule ${id}`);
    process.exitCode = 2;
    return;
  }
  console.log(`${id}  (${rule.severity})  ${rule.title}`);
  // The rule catalogue keeps the rationale in docs/rules.md: print the section
  // body so --explain answers "why" and not just "what".
  try {
    const doc = fs.readFileSync(new URL("../docs/rules.md", import.meta.url), "utf8");
    const section = doc.split(`## ${id} `)[1] ?? doc.split(`## ${id}\n`)[1];
    if (section) {
      const body = section.split("\n### ")[0].split("\n## ")[0].trim();
      if (body) console.log(`\n${body}`);
    }
  } catch {
    // Docs are optional outside the repository checkout.
  }
}

async function main() {
  let options;
  let settings;
  try {
    options = parse(process.argv.slice(2));
    if (options.action) {
      if (options.action.kind === "help") return console.log(USAGE);
      if (options.action.kind === "version") return console.log(`mcplint ${VERSION}`);
      if (options.action.kind === "list-rules") return printRules();
      return explain(options.action.value);
    }
    const configDir = options.configPath
      ? path.dirname(path.resolve(options.configPath))
      : process.cwd();
    const config = loadConfig({ explicit: options.configPath });
    // A baseline named in the config is relative to the config, not to the
    // directory the linter happens to run from.
    if (config.baseline && !options.baseline) config.baseline = path.resolve(configDir, config.baseline);
    settings = resolveSettings(options, config);
  } catch (error) {
    console.error(`mcplint: ${error.message}${error instanceof ConfigError ? "" : "\n\n" + USAGE}`);
    process.exitCode = 2;
    return;
  }

  if (!options.command && !options.http) {
    console.error(`mcplint: a command or --http <url> is required\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (options.http) {
    let parsed = null;
    try {
      parsed = new URL(options.http);
    } catch {
      parsed = null;
    }
    if (!parsed || !["http:", "https:"].includes(parsed.protocol)) {
      console.error(`mcplint: --http expects an http(s) URL, got "${options.http}"\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
  }
  if (options.command && options.http) {
    console.error(`mcplint: pass either a command or --http, not both\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  const client = options.http
    ? new HttpClient({ url: options.http, requestTimeoutMs: settings.timeoutMs })
    : null;
  const evidence = await audit({
    command: options.command,
    args: options.args,
    url: options.http ?? null,
    client,
    timeoutMs: settings.timeoutMs,
    serverName: settings.serverName,
  });
  const evaluated = evaluate(evidence);
  const { findings, suppressed } = applyFilters(evaluated, {
    ignore: settings.ignore,
    baseline: settings.baseline,
  });
  evidence.findings = findings;

  if (settings.writeBaseline) {
    // The new baseline records the current findings, including those the old
    // baseline suppressed: otherwise a rotated baseline loses them forever.
    const count = writeBaseline(settings.writeBaseline, evaluated);
    console.error(`mcplint: wrote ${count} fingerprint(s) to ${settings.writeBaseline}`);
    process.exitCode = 0;
    return;
  }

  const report = buildReport(evidence, { suppressed });
  const formatters = {
    terminal: () => formatTerminal(report, { quiet: settings.quiet, strict: settings.strict }),
    json: () => formatJson(report),
    sarif: () => formatSarif(report),
    md: () => formatMarkdown(report),
    junit: () => formatJunit(report, settings.strict),
  };
  console.log(formatters[settings.format]());

  const failing = report.score.errors > 0 || (settings.strict && report.score.warns > 0);
  process.exitCode = failing ? 1 : 0;
}

main().catch((error) => {
  // A missing baseline or an unreadable path is a user mistake, not a bug:
  // the stack trace belongs behind MCPLINT_DEBUG.
  console.error(`mcplint: ${process.env.MCPLINT_DEBUG ? (error.stack ?? error.message) : error.message}`);
  process.exitCode = 2;
});
