import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { RULES, score } from "./rules.mjs";
import { VERSION } from "./version.mjs";

export { VERSION };
const RULE_DOCS = "https://github.com/kyrofs/mcplint/blob/main/docs/rules.md";

const COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (COLOR ? `\u001b[${code}m${text}\u001b[0m` : text);
const red = paint("31");
const yellow = paint("33");
const blue = paint("34");
const dim = paint("2");
const bold = paint("1");

const SEVERITY_LABEL = { error: "error", warn: "warn ", info: "info " };
const SEVERITY_COLOR = { error: red, warn: yellow, info: blue };

// Server text can carry ANSI escapes, CR and control bytes: the terminal and
// the markdown report must not execute them, and junit must stay valid XML.
function sanitize(text) {
  return String(text)
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u0080-\u009f\u2028\u2029\ufffe\uffff]/g, "")
    .replace(/\r\n?/g, " ");
}

function suppressedOf(report) {
  return report.suppressed ?? { ignore: 0, baseline: 0 };
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function formatTerminal(report, { quiet = false, strict = false } = {}) {
  const lines = [];
  const { errors, warns, infos, grade } = report.score;
  const subject = report.evidence.url ?? `${report.evidence.command} ${report.evidence.args.join(" ")}`;
  lines.push(`${bold("mcplint")} ${dim(sanitize(subject))}`);
  lines.push(
    `grade ${grade}  ${red(plural(errors, "error"))}  ${yellow(plural(warns, "warning"))}  ${blue(plural(infos, "info"))}` +
      `  ${dim(report.evidence.tools.length + " tools, " + report.evidence.toolPages + " page(s)")}`,
  );
  const suppressed = suppressedOf(report);
  if (suppressed.ignore + suppressed.baseline > 0) {
    lines.push(dim(`suppressed: ${suppressed.ignore} by ignore list, ${suppressed.baseline} by baseline`));
  }
  const visible = quiet ? report.findings.filter((item) => item.severity === "error") : report.findings;
  if (visible.length === 0) {
    const strictWarns = strict ? report.findings.filter((item) => item.severity === "warn").length : 0;
    lines.push("", report.findings.length === 0
      ? "no findings"
      : strictWarns > 0
        ? `no errors shown; ${strictWarns} warning(s) still fail under --strict`
        : "no errors");
  }
  for (const item of visible) {
    const color = SEVERITY_COLOR[item.severity] ?? dim;
    lines.push(`${color(SEVERITY_LABEL[item.severity])} ${bold(item.rule)}  ${sanitize(item.message)}`);
    if (item.hint) lines.push(`        ${dim("hint: " + item.hint)}`);
  }
  if (report.evidence.garbage.length > 0) {
    lines.push("", dim(sanitize("stdout sample: " + JSON.stringify(report.evidence.garbage.slice(0, 3)))));
  }
  if (report.evidence.stderrTail.length > 0) {
    lines.push(dim(sanitize("stderr tail: " + JSON.stringify(report.evidence.stderrTail.slice(-3)))));
  }
  lines.push("", dim("rules: mcplint --list-rules"));
  return lines.join("\n");
}

export function formatJson(report) {
  return JSON.stringify(
    {
      command: report.evidence.command,
      args: report.evidence.args,
      url: report.evidence.url ?? null,
      grade: report.score.grade,
      counts: { errors: report.score.errors, warns: report.score.warns, infos: report.score.infos },
      suppressed: suppressedOf(report),
      tools: report.evidence.tools.map((tool) => tool?.name).filter(Boolean),
      findings: report.findings.map((item) => ({
        rule: item.rule,
        severity: item.severity,
        message: item.message,
        tool: item.tool,
        hint: item.hint,
      })),
    },
    null,
    2,
  );
}

export function formatSarif(report) {
  const usedRules = [...new Set(report.findings.map((item) => item.rule))];
  const level = { error: "error", warn: "warning", info: "note" };
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "mcplint",
              version: VERSION,
              informationUri: "https://github.com/kyrofs/mcplint",
              rules: usedRules.map((id) => ({
                id,
                name: RULES[id]?.title ?? id,
                shortDescription: { text: RULES[id]?.title ?? id },
                helpUri: `${RULE_DOCS}#${id.toLowerCase()}`,
                defaultConfiguration: { level: level[RULES[id]?.severity] ?? "warning" },
              })),
            },
          },
          results: report.findings.map((item) => ({
            ruleId: item.rule,
            level: level[item.severity],
            message: { text: item.message },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: sarifUri(report.evidence) },
                  region: { startLine: 1 },
                },
              },
            ],
          })),
        },
      ],
    },
    null,
    2,
  );
}

// SARIF wants a URI, not a command line or null: in --http mode there is no
// file, so the server URL stands in for the artifact.
function sarifUri(evidence) {
  const script = evidence.args?.[0];
  if (typeof evidence.command === "string" && evidence.command) {
    // `mcplint -- node server.mjs`: the artifact is the script, not the
    // interpreter, whenever a path is present.
    if (typeof script === "string" && (script.includes("/") || /^[A-Za-z]:[\\/]/.test(script))) return fileUri(script);
    // A bare relative name such as "bad schema.mjs" is still a file when it
    // exists in the audit's cwd; the interpreter would otherwise be reported.
    if (typeof script === "string" && script && (fs.existsSync(script) || fs.existsSync(path.resolve(script)))) {
      return fileUri(path.resolve(script));
    }
    return fileUri(evidence.command);
  }
  if (typeof evidence.url === "string" && evidence.url) return evidence.url;
  return "mcplint:unknown-target";
}

function fileUri(file) {
  // A bare command name ("node") is not a path; keep it readable instead of
  // emitting a URI with a drive letter that SARIF consumers reject.
  if (!file.includes("/") && !file.includes("\\") && !/^[A-Za-z]:[\\/]/.test(file)) return file;
  return pathToFileURL(path.resolve(file)).href;
}

export function formatMarkdown(report) {
  const { errors, warns, infos, grade } = report.score;
  const suppressed = suppressedOf(report);
  const rows = report.findings.map(
    (item) =>
      `| ${item.rule} | ${item.severity} | ${sanitize(item.message).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|").replace(/\[/g, "\\[").replace(/\]/g, "\\]")} |`,
  );
  const hidden = suppressed.ignore + suppressed.baseline;
  return [
    `# mcplint report`,
    "",
    `- subject: \`${sanitize(report.evidence.url ?? `${report.evidence.command} ${report.evidence.args.join(" ")}`).replace(/`/g, "'")}\``,
    `- grade: **${grade}** (${plural(errors, "error")}, ${plural(warns, "warning")}, ${plural(infos, "info")})`,
    `- tools: ${report.evidence.tools.length}`,
    ...(hidden > 0 ? [`- suppressed: ${suppressed.ignore} by ignore list, ${suppressed.baseline} by baseline`] : []),
    "",
    "| Rule | Severity | Message |",
    "|---|---|---|",
    ...rows,
  ].join("\n");
}

// XML 1.0 allows Unicode text; only C0 controls, surrogates and the whole
// noncharacter range (U+FDD0–FDEF and every U+xxFFFE/xxFFFF) are illegal.
const stripInvalid = (value) => {
  let out = "";
  for (const char of String(value)) {
    const code = char.codePointAt(0);
    if ((code >= 0xfdd0 && code <= 0xfdef) || (code & 0xfffe) === 0xfffe || (code >= 0xd800 && code <= 0xdfff)) continue;
    out += char;
  }
  return out;
};

const escapeXmlText = (value) =>
  stripInvalid(value)
    .replace(/[\r\t]/g, " ")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]);

const escapeXml = (value) =>
  stripInvalid(sanitize(value)).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]);

export function formatJunit(report, strict = false) {
  const hits = new Map();
  for (const item of report.findings) {
    if (!hits.has(item.rule)) hits.set(item.rule, []);
    hits.get(item.rule).push(item);
  }
  const ids = Object.keys(RULES);
  const cases = ids.map((id) => {
    const title = escapeXml(RULES[id].title);
    const items = hits.get(id) ?? [];
    if (items.length === 0) return `    <testcase classname="mcplint.${id}" name="${title}"/>`;
    const errors = items.filter(
      (item) => item.severity === "error" || (strict && item.severity === "warn"),
    );
    const messages = escapeXmlText(errors.map((item) => item.message).join("\n"));
    return [
      `    <testcase classname="mcplint.${id}" name="${title}">`,
      errors.length > 0
        ? `      <failure message="${escapeXml(errors[0].message)}">${messages}</failure>`
        : "",
      `    </testcase>`,
    ].join("\n");
  });
  // The attribute must agree with the CLI exit code: --strict makes warnings
  // failing too.
  const failures = ids.filter((id) =>
    (hits.get(id) ?? []).some((item) => item.severity === "error" || (strict && item.severity === "warn")),
  ).length;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="mcplint" tests="${ids.length}" failures="${failures}" errors="0" skipped="0">`,
    ...cases,
    `</testsuite>`,
  ].join("\n");
}

export function buildReport(evidence, { suppressed = { ignore: 0, baseline: 0 } } = {}) {
  return { evidence, findings: evidence.findings, score: score(evidence.findings), suppressed };
}
