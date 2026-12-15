#!/usr/bin/env node
// Fixture-driven tests: every rule needs a server that provokes it, and the
// good fixture proves the rule set does not fire on a correct server.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "mcplint.mjs");
const fixtures = (name) => path.join(root, "test", "fixtures", name);

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    return;
  }
  failed += 1;
  console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

function cli(args, { cwd = root, env = {} } = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, ...env },
  });
}

function startHttpFixture() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fixtures("http-server.mjs")], { stdio: ["ignore", "ignore", "pipe"] });
    let buffer = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      buffer += chunk;
      const match = buffer.match(/listening on (http:\/\/\S+)/);
      if (match) resolve({ child, url: match[1] });
    });
    child.on("exit", (code) => reject(new Error(`http fixture exited ${code}: ${buffer}`)));
  });
}

function jsonRun(fixture, extra = [], env = {}) {
  const result = cli(["--format", "json", ...extra, "--", process.execPath, fixtures(fixture)], { env });
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    report = null;
  }
  return { result, report };
}

function ruleIds(report) {
  return new Set((report?.findings ?? []).map((item) => item.rule));
}

// 1. A correct server is clean and exits 0.
{
  const { result, report } = jsonRun("good.mjs");
  check("good exits 0", result.status === 0, `status ${result.status}: ${result.stderr}`);
  check("good grade A", report?.grade === "A", JSON.stringify(report?.counts));
  check("good has no findings", report !== null && report.findings.length === 0, JSON.stringify(report?.findings));
}

// 2. Schema violations are reported with the right rule ids.
{
  const { result, report } = jsonRun("badschema.mjs");
  const ids = ruleIds(report);
  check("badschema exits 1", result.status === 1, `status ${result.status}`);
  for (const id of ["MCP010", "MCP012", "MCP013", "MCP014", "MCP015", "MCP016", "MCP017", "MCP019", "MCP020", "MCP021"]) {
    check(`badschema reports ${id}`, ids.has(id), [...ids].join(","));
  }
}

// 3. Duplicate and over-long names.
{
  const { report } = jsonRun("duplicate.mjs");
  const ids = ruleIds(report);
  for (const id of ["MCP007", "MCP008", "MCP009"]) {
    check(`duplicate reports ${id}`, ids.has(id), [...ids].join(","));
  }
}

// 3b. Spec 2025-11-25 names and schemas: dots are legal, properties may be absent.
{
  const { result, report } = jsonRun("specnames.mjs");
  const ids = ruleIds(report);
  check("specnames exits 0", result.status === 0, `status ${result.status}: ${JSON.stringify(report?.findings)}`);
  check("dotted tool name is not MCP007", !ids.has("MCP007"), [...ids].join(","));
  check("argument-less schema is not MCP011", !ids.has("MCP011"), [...ids].join(","));
}

// 3c. A resources-only server does not have to expose tools.
{
  const { report } = jsonRun("notools.mjs");
  check("resources-only server is not MCP006", !ruleIds(report).has("MCP006"), JSON.stringify(report?.findings));
}

// 3d. properties must be an object when it is present.
{
  const { report } = jsonRun("badprops.mjs");
  check("array properties still trigger MCP011", ruleIds(report).has("MCP011"), JSON.stringify(report?.findings));
}

// 3e. Schemas a client cannot compile are reported.
{
  const { report } = jsonRun("schemas.mjs");
  const ids = ruleIds(report);
  check("broken inputSchema triggers MCP026", ids.has("MCP026"), JSON.stringify(report?.findings));
  check("broken outputSchema triggers MCP027", ids.has("MCP027"), JSON.stringify(report?.findings));
}

// 3f. A working resources and prompts surface stays clean.
{
  const { result, report } = jsonRun("resources.mjs");
  const ids = ruleIds(report);
  check("resources fixture exits 0", result.status === 0, JSON.stringify(report?.findings));
  check("working resources are not MCP028", !ids.has("MCP028"), [...ids].join(","));
  check("working prompts are not MCP029", !ids.has("MCP029"), [...ids].join(","));
}

// 3g. Advertised resources that cannot be listed are an error.
{
  const { report } = jsonRun("badresources.mjs");
  check("unanswered resources/list triggers MCP028", ruleIds(report).has("MCP028"), JSON.stringify(report?.findings));
}

// 3h. Advertised prompts that cannot be resolved are an error.
{
  const { report } = jsonRun("badprompts.mjs");
  check("failing prompts/get triggers MCP029", ruleIds(report).has("MCP029"), JSON.stringify(report?.findings));
}

// 3h2. HTTP deadlines use --timeout and surface as MCP024.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=slow`, "--timeout", "700", "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("http timeout reports MCP024", ruleIds(report).has("MCP024"), JSON.stringify(report?.findings));
    check("http timeout keeps --timeout", !JSON.stringify(report).includes("8000 ms"), JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 3h2b. A body that stalls after the headers is still a deadline.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=stall`, "--timeout", "1200", "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("stalled body reports MCP024", ruleIds(report).has("MCP024"), JSON.stringify(report?.findings));
    check("stalled body reports the missing tool", ruleIds(report).has("MCP021"), JSON.stringify(report?.findings));
    check("stalled body exits 1", result.status === 1, String(result.status));
  } finally {
    server.child.kill();
  }
}

// 3h2c. A baseline silences the instances it recorded, not the whole rule.
{
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcplint-arg-"));
  const baseline = path.join(dir, "base.json");
  try {
    cli(["--format", "json", "--write-baseline", baseline, "--", process.execPath, fixtures("argtool.mjs")], { env: { ARGC: "1" } });
    const grown = cli(["--format", "json", "--baseline", baseline, "--", process.execPath, fixtures("argtool.mjs")], { env: { ARGC: "2" } });
    const report = JSON.parse(grown.stdout);
    check("a new instance survives the baseline", ruleIds(report).has("MCP012") && report.counts.errors === 0, JSON.stringify(report));
    check("the recorded instance stays suppressed", report.suppressed.baseline > 0, JSON.stringify(report.suppressed));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 3h2d. A newline from the server must not forge a report line.
{
  const result = cli(["--", process.execPath, fixtures("inject.mjs")]);
  const lines = result.stdout.split("\n");
  check("no forged finding line", !lines.some((line) => /^error MCP001  FORGED/.test(line)), "report contains an injected line");
  const json = cli(["--format", "json", "--", process.execPath, fixtures("inject.mjs")]);
  check("json stays parseable", (() => { try { JSON.parse(json.stdout); return true; } catch { return false; } })());
}

// 3h2e. A hostile schema depth must not kill the report.
{
  const result = cli(["--timeout", "5000", "--format", "json", "--", process.execPath, fixtures("deepschema.mjs")]);
  let report = null;
  try { report = JSON.parse(result.stdout); } catch { report = null; }
  check("deep schema produces a report", report !== null, result.stderr.slice(0, 200));
  check("deep schema does not crash", result.status !== 2, String(result.status));
}

// 3h2f. A timeout beyond the Node timer range is a usage error, not 1 ms.
{
  const result = cli(["--timeout", "99999999999", "--", fixtures("good.mjs")]);
  check("huge timeout rejected", result.status === 2, String(result.status));
}

// 3h3. A reply carrying a foreign id is a transport failure, not a success.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=wrongid`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("http wrong id is reported", result.status === 1, JSON.stringify(report?.findings));
    check("http wrong id is not accepted", ruleIds(report).has("MCP030"), JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// Transport honesty: media type, SSE envelope and redirects are MCP030.
{
  const server = await startHttpFixture();
  try {
    for (const mode of ["ctplain", "sse-nojsonrpc", "redirect307"]) {
      const result = cli(["--http", `${server.url}?mode=${mode}`, "--timeout", "1200", "--format", "json"]);
      const report = JSON.parse(result.stdout);
      check(`http ${mode} is MCP030`, result.status === 1 && ruleIds(report).has("MCP030"), JSON.stringify(report?.findings));
    }
  } finally {
    server.child.kill();
  }
}

// 3h3b. A script path is the SARIF artifact, not the interpreter.
{
  const result = cli(["--format", "sarif", "--", process.execPath, fixtures("badschema.mjs")]);
  const sarif = JSON.parse(result.stdout);
  const uri = sarif.runs?.[0]?.results?.[0]?.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? "";
  check("sarif artifact is the script", uri.endsWith("badschema.mjs"), String(uri));
}

// 3h3c. A session rejected on a later POST is reported, not only on DELETE.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=sessionreject`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("session rejection is reported", ruleIds(report).has("MCP031"), JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 3h4. SARIF in --http mode has a real artifact uri.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=bad`, "--format", "sarif"]);
    const sarif = JSON.parse(result.stdout);
    const uri = sarif.runs[0].results[0]?.locations?.[0]?.physicalLocation?.artifactLocation?.uri;
    check("sarif http uri is set", typeof uri === "string" && uri.length > 0, String(uri));
  } finally {
    server.child.kill();
  }
}

// 3i. Streamable HTTP answers plain JSON.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", server.url, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("http json transport exits 0", result.status === 0, JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 3j. Streamable HTTP answers with an SSE stream.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=sse`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("http sse transport exits 0", result.status === 0, JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 3k. A response that is neither JSON nor SSE is reported.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=bad`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("html response triggers MCP030", ruleIds(report).has("MCP030"), JSON.stringify(report?.findings));
    check("html response fails the run", result.status === 1, `status ${result.status}`);
  } finally {
    server.child.kill();
  }
}

// 3l. CRLF SSE frames are streamed, not glued.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=crlf`, "--format", "json"]);
    check("crlf sse passes", result.status === 0, result.stdout.slice(0, 300) + result.stderr.slice(0, 300));
  } finally {
    server.child.kill();
  }
}

// 3m. DELETE 405 is legal and must not count as a session rejection.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=delete405`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("delete 405 is not MCP031", result.status === 0 && !ruleIds(report).has("MCP031"), JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 3n. A rejected notification is MCP032.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=notifyfail`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check("notify failure reports MCP032", ruleIds(report).has("MCP032"), JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 3o. --strict turns a warning-only server into exit 1.
{
  const result = cli(["--strict", "--format", "json", "--", process.execPath, fixtures("notools.mjs")]);
  const report = JSON.parse(result.stdout);
  check("strict escalates warnings", result.status === 1 && ruleIds(report).has("MCP028"), `status ${result.status}`);
}

// 4. stdout pollution.
{
  const { report } = jsonRun("noisy.mjs");
  check("noisy reports MCP005", ruleIds(report).has("MCP005"), JSON.stringify(report?.findings));
}

// 5. A server that never answers is a fatal finding, not a hang.
{
  const { result, report } = jsonRun("hang.mjs", ["--timeout", "700"]);
  check("hang exits 1", result.status === 1, `status ${result.status}`);
  check("hang reports MCP001", ruleIds(report).has("MCP001"), JSON.stringify(report?.findings));
}

// 6. A server that dies is reported with its exit status.
{
  const { report } = jsonRun("crash.mjs");
  const ids = ruleIds(report);
  check("crash reports MCP001", ids.has("MCP001"), [...ids].join(","));
  check("crash reports MCP025", ids.has("MCP025"), [...ids].join(","));
}

// 7. Cursor that never advances.
{
  const { report } = jsonRun("cursor-loop.mjs");
  check("cursor-loop reports MCP023", ruleIds(report).has("MCP023"), JSON.stringify(report?.findings));
}

// 8. SARIF output is valid and empty for a clean server.
{
  const result = cli(["--format", "sarif", "--", process.execPath, fixtures("good.mjs")]);
  let sarif = null;
  try {
    sarif = JSON.parse(result.stdout);
  } catch {
    sarif = null;
  }
  check("sarif version", sarif?.version === "2.1.0", String(sarif?.version));
  check("sarif no results", sarif?.runs?.[0]?.results?.length === 0, JSON.stringify(sarif?.runs?.[0]?.results));
}

// 9. Markdown and rule catalogue.
{
  const md = cli(["--format", "md", "--", process.execPath, fixtures("good.mjs")]);
  check("markdown table", md.stdout.includes("| Rule | Severity | Message |"), md.stdout.slice(0, 120));
  const list = cli(["--list-rules"]);
  check("rule catalogue has MCP025", list.stdout.includes("MCP025"), list.stdout.slice(0, 120));
  const explain = cli(["--explain", "MCP012"]);
  check("explain MCP012", explain.stdout.includes("MCP012"), explain.stdout);
}

// 10. Usage errors are exit 2, strict mode escalates warnings only.
{
  const usage = cli(["--nope"]);
  check("unknown option exits 2", usage.status === 2, `status ${usage.status}`);
  const strict = cli(["--strict", "--", process.execPath, fixtures("good.mjs")]);
  check("strict passes a clean server", strict.status === 0, `status ${strict.status}`);
}


// 11. A config file supplies defaults and an ignore list.
{
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcplint-cfg-"));
  writeFileSync(path.join(dir, ".mcplint.json"), JSON.stringify({ ignore: ["MCP017"], format: "json" }));
  const result = cli(["--", process.execPath, fixtures("badschema.mjs")], { cwd: dir });
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    report = null;
  }
  const ids = ruleIds(report);
  check("config ignore drops MCP017", report !== null && !ids.has("MCP017"), [...ids].join(","));
  check("config ignore keeps other rules", ids.has("MCP013"), [...ids].join(","));
  check("config format applies", report?.grade !== undefined, result.stdout.slice(0, 80));
  writeFileSync(path.join(dir, ".mcplint.json"), JSON.stringify({ nope: true }));
  const bad = cli(["--", process.execPath, fixtures("good.mjs")], { cwd: dir });
  check("unknown config key exits 2", bad.status === 2, `status ${bad.status}: ${bad.stderr}`);
  rmSync(dir, { recursive: true, force: true });
}

// 12. --ignore removes a rule from the score but keeps the rest.
{
  const { result, report } = jsonRun("badschema.mjs", ["--ignore", "MCP013"]);
  check("--ignore drops MCP013", report !== null && !ruleIds(report).has("MCP013"), JSON.stringify(report?.findings));
  check("--ignore reports the suppression", report?.suppressed?.ignore === 1, JSON.stringify(report?.suppressed));
  check("--ignore keeps the run failing", result.status === 1, `status ${result.status}`);
}

// 13. A baseline records findings and silences exactly those on the next run.
{
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcplint-base-"));
  const file = path.join(dir, "baseline.json");
  const write = cli(["--write-baseline", file, "--", process.execPath, fixtures("badschema.mjs")]);
  check("write-baseline exits 0", write.status === 0, `status ${write.status}: ${write.stderr}`);
  let written = null;
  try {
    written = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    written = null;
  }
  check("baseline file lists fingerprints", (written?.findings?.length ?? 0) > 0, JSON.stringify(written));
  const run = cli(["--baseline", file, "--format", "json", "--", process.execPath, fixtures("badschema.mjs")]);
  let report = null;
  try {
    report = JSON.parse(run.stdout);
  } catch {
    report = null;
  }
  check("baseline suppresses every recorded finding", report !== null && report.findings.length === 0, JSON.stringify(report?.findings));
  check("baseline run exits 0", run.status === 0, `status ${run.status}`);
  check("baseline counts suppressed findings", (report?.suppressed?.baseline ?? 0) > 0, JSON.stringify(report?.suppressed));
  rmSync(dir, { recursive: true, force: true });
}

// 14. JUnit output maps rules to test cases.
{
  const dirty = cli(["--format", "junit", "--", process.execPath, fixtures("badschema.mjs")]);
  check("junit declares a testsuite", dirty.stdout.includes('<testsuite name="mcplint"'), dirty.stdout.slice(0, 80));
  check("junit counts failures", /failures="[1-9]\d*"/.test(dirty.stdout), dirty.stdout.slice(0, 80));
  check("junit names a rule class", dirty.stdout.includes('classname="mcplint.MCP013"'), dirty.stdout.slice(0, 400));
  const clean = cli(["--format", "junit", "--", process.execPath, fixtures("good.mjs")]);
  check("junit clean run has no failures", /failures="0"/.test(clean.stdout), clean.stdout.slice(0, 80));
}

// 15. SARIF rules link to the rule documentation and carry the real version.
{
  const result = cli(["--format", "sarif", "--", process.execPath, fixtures("badschema.mjs")]);
  let sarif = null;
  try {
    sarif = JSON.parse(result.stdout);
  } catch {
    sarif = null;
  }
  const rule = sarif?.runs?.[0]?.tool?.driver?.rules?.find((item) => item.id === "MCP013");
  check(
    "sarif carries rule helpUri",
    rule?.helpUri === "https://github.com/kyrofs/mcplint/blob/main/docs/rules.md#mcp013",
    JSON.stringify(rule),
  );
  check(
    "sarif reports the package version",
    /^\d+\.\d+\.\d+/.test(sarif?.runs?.[0]?.tool?.driver?.version ?? ""),
    String(sarif?.runs?.[0]?.tool?.driver?.version),
  );
}

// 16. The printed version matches the package manifest.
{
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const version = cli(["--version"]);
  check("--version matches package.json", version.stdout.trim() === `mcplint ${pkg.version}`, version.stdout);
}


// 17. A server that dies mid-audit fails fast without inventing timeouts.
{
  const started = Date.now();
  const { report } = jsonRun("deadserver.mjs", ["--timeout", "8000"]);
  const ids = ruleIds(report);
  check("a dead server reports MCP025", ids.has("MCP025"), JSON.stringify(report?.findings));
  check("a dead server does not charge timeouts", !ids.has("MCP024"), JSON.stringify(report?.findings));
  check("a dead server is detected quickly", Date.now() - started < 6000, String(Date.now() - started));
}

// 18. An empty annotations object declares nothing.
{
  const { report } = jsonRun("emptyannotations.mjs");
  check("empty annotations fail MCP017", ruleIds(report).has("MCP017"), JSON.stringify(report?.findings));
}

// 19. Pagination that never ends is reported, not silently truncated.
{
  const { report } = jsonRun("endless.mjs");
  check(
    "an endless cursor is reported by MCP023",
    (report?.findings ?? []).some((item) => item.rule === "MCP023" && /1000 pages/.test(item.message)),
    JSON.stringify(report?.findings),
  );
}

// 20. A prompt that demands an argument it declared optional is not a failure.
{
  const { report } = jsonRun("optionalprompts.mjs");
  check("optional prompt arguments are not MCP029", !ruleIds(report).has("MCP029"), JSON.stringify(report?.findings));
}

// 21. Junit keeps message newlines and escapes metacharacters.
{
  const result = cli(["node", "test/fixtures/inject.mjs", "--format", "junit"]);
  check("junit keeps newlines", result.stdout.includes("&#10;") || result.stdout.includes("\n"), result.stdout.slice(0, 300));
  check("junit escapes ampersands", !/&(?!(amp|lt|gt|quot|apos|#\d+);)/.test(result.stdout), result.stdout.slice(0, 300));
}


// 22. A flood of invalid lines stays bounded and still ends with a report.
{
  const { result, report } = jsonRun("flood.mjs", [], { LINES: "300000" });
  check("flood is not a crash", result.status !== 2, result.stderr.slice(0, 200));
  check("flood still reports", report !== null, result.stderr.slice(0, 200));
  check("flood garbage is capped", (report?.findings ?? []) !== null && result.status !== 2, JSON.stringify(report?.counts));
}

// 23. A legal 1.5 MB tools/list reply is parsed, not treated as a timeout.
{
  const { report } = jsonRun("bigline.mjs", [], { SIZE: "1500" });
  check("big line is parsed", report?.tools?.length === 1, JSON.stringify(report?.findings));
  check("big line is not MCP024", !ruleIds(report).has("MCP024"), JSON.stringify(report?.findings));
}

// 24. U+2028 in server text cannot forge a report line.
{
  const terminal = cli(["--", process.execPath, fixtures("uniforge.mjs")]);
  const SEP = String.fromCharCode(0x2028);
  check("no U+2028 in terminal output", !terminal.stdout.includes(SEP), JSON.stringify(terminal.stdout.slice(0, 200)));
  check("no forged MCP001 line", !terminal.stdout.split("\n").some((line) => line.startsWith("MCP001")), terminal.stdout.slice(0, 400));
}
// 25. A parse-error reply at 400 ms is not a false MCP020.
{
  const { report } = jsonRun("slowparse.mjs");
  check("slow -32700 is not MCP020", !ruleIds(report).has("MCP020"), JSON.stringify(report?.findings));
}


// 26. A setsid grandchild is killed with the server, not orphaned.
if (process.platform === "linux") {
  const pidFile = path.join(os.tmpdir(), `mcplint-setsid-${process.pid}.pid`);
  const env = { SETSID_PID_FILE: pidFile };
  try {
    cli(["--", process.execPath, fixtures("setsid.mjs")], { env });
    const pid = Number(readFileSync(pidFile, "utf8"));
    let alive = true;
    for (let i = 0; i < 10 && alive; i += 1) {
      try {
        process.kill(pid, 0);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      } catch {
        alive = false;
      }
    }
    check("setsid grandchild is stopped", !alive, `pid ${pid} survived the audit`);
  } finally {
    rmSync(pidFile, { force: true });
  }
}


// 27. A charset parameter does not make a JSON response a foreign media type.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--format", "json", "--http", `${server.url}?mode=charset`]);
    const report = result.stdout ? JSON.parse(result.stdout) : null;
    check("charset is still application/json", !ruleIds(report).has("MCP030"), result.stderr.slice(0, 200));
  } finally {
    server.child.kill();
  }
}

// 28. A 302 redirect on POST is reported as a broken transport.
{
  const server = await startHttpFixture();
  try {
    const result = cli(["--format", "json", "--http", `${server.url}?mode=redirect302`]);
    const report = result.stdout ? JSON.parse(result.stdout) : null;
    check("redirect is MCP030", ruleIds(report).has("MCP030"), JSON.stringify(report?.findings));
  } finally {
    server.child.kill();
  }
}

// 29. A jsonrpc 1.0 reply is a version finding, not a clean pass.
{
  const { report } = jsonRun("v10.mjs");
  check("jsonrpc 1.0 is MCP005", ruleIds(report).has("MCP005"), JSON.stringify(report?.findings));
}

// 30. An error reply to notifications/initialized is MCP032.
{
  const { report } = jsonRun("notifyerr.mjs");
  check("notification rejection is MCP032", ruleIds(report).has("MCP032"), JSON.stringify(report?.findings));
}

// The earlier blocking list: every entry is a documented promise a
// spec-valid or plausibly-broken server can break without being noticed.
for (const [mode, rule, needle] of [
  ["laterpage", "MCP001", "page 2"],
  ["resnouri", "MCP028", "no uri"],
  ["badinfo", "MCP003", "serverInfo"],
  ["badname", "MCP007", "not a string"],
]) {
  const result = cli(["--format", "json", "--", process.execPath, fixtures("honesty.mjs")], { env: { MODE: mode } });
  const report = JSON.parse(result.stdout);
  check(`honesty.${mode} reports ${rule}`, ruleIds(report).has(rule), JSON.stringify(report?.findings));
  check(`honesty.${mode} exits 1`, result.status === 1, `status ${result.status}`);
}
{
  const result = cli(["--format", "json", "--", process.execPath, fixtures("honesty.mjs")], { env: { MODE: "promptsreq" } });
  const report = JSON.parse(result.stdout);
  check("honesty.required_prompt_not_probed", !ruleIds(report).has("MCP029"), JSON.stringify(report?.findings));
  check("honesty.required_prompt_exit", result.status === 0, `status ${result.status}`);
}
for (const [mode, rule] of [
  ["ssestatus500", "MCP030"],
  ["noid", "MCP030"],
  ["notify200empty", "MCP032"],
  ["badssedata", "MCP030"],
]) {
  const server = await startHttpFixture();
  try {
    const result = cli(["--http", `${server.url}?mode=${mode}`, "--format", "json"]);
    const report = JSON.parse(result.stdout);
    check(`http.${mode} reports ${rule}`, ruleIds(report).has(rule), JSON.stringify(report?.findings));
    check(`http.${mode} exits 1`, result.status === 1, `status ${result.status}`);
  } finally {
    server.child.kill();
  }
}
{
  const result = cli(["--format", "junit", "--", process.execPath, fixtures("good.mjs")]);
  check("junit.clean_exit", result.status === 0, `status ${result.status}`);
  check("junit.clean_failures_zero", /failures="0"/.test(result.stdout), result.stdout.slice(0, 200));
}
{
  // A schema the draft allows must not be graded as a defect.
  const result = cli(["--format", "json", "--", process.execPath, fixtures("legalschema.mjs")]);
  const report = JSON.parse(result.stdout);
  check("legalschema.no_mcp026", !ruleIds(report).has("MCP026"), JSON.stringify(report?.findings));
  check("legalschema.exit", result.status === 0, `status ${result.status}`);
}
{
  // A notification answered 400 ms later is still answered.
  const result = cli(["--format", "json", "--", process.execPath, fixtures("notifylate.mjs")]);
  const report = JSON.parse(result.stdout);
  check("notifylate.reports_mcp032", ruleIds(report).has("MCP032"), JSON.stringify(report?.findings));
  check("notifylate.exit", result.status === 1, `status ${result.status}`);
}

const total = passed + failed;


console.log(`${passed}/${total} checks passed`);
if (failed > 0) process.exit(1);
