import { readFileSync, writeFileSync } from "node:fs";

// Whitespace varies with JSON formatting; everything else in the message is
// what distinguishes one instance from another, so it stays in the key.
const detailOf = (message) => String(message ?? "").replace(/\s+/g, " ").trim();
const keyOf = (rule, tool, message) => `${rule}\u0000${tool ?? ""}\u0000${detailOf(message)}`;

export function fingerprints(findings) {
  const seen = new Map();
  for (const item of findings) {
    seen.set(keyOf(item.rule, item.tool, item.message), {
      rule: item.rule,
      tool: item.tool ?? null,
      detail: detailOf(item.message),
    });
  }
  return [...seen.values()].sort(
    (a, b) => a.rule.localeCompare(b.rule) || String(a.tool ?? "").localeCompare(String(b.tool ?? "")),
  );
}

export function readBaseline(file) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`baseline ${file}: ${error.message}`);
  }
  if (!Array.isArray(raw?.findings)) throw new Error(`baseline ${file}: expected {"findings": [...]}`);
  const known = new Set();
  for (const item of raw.findings) {
    if (typeof item?.rule !== "string") throw new Error(`baseline ${file}: every entry needs a rule id`);
    known.add(keyOf(item.rule, item.tool ?? null, item.detail ?? ""));
  }
  return known;
}

export function writeBaseline(file, findings) {
  const entries = fingerprints(findings);
  const payload = { version: 1, generator: "mcplint", findings: entries };
  writeFileSync(file, JSON.stringify(payload, null, 2) + "\n");
  return entries.length;
}

// A finding is identified by rule, tool and the detail of its message: a
// baseline silences exactly the instances it recorded, and a new instance of
// the same rule still fails the build.
export function applyFilters(findings, { ignore = [], baseline = null } = {}) {
  const ignored = new Set(ignore);
  const known = baseline ? readBaseline(baseline) : new Set();
  const kept = [];
  const suppressed = { ignore: 0, baseline: 0 };
  for (const item of findings) {
    if (ignored.has(item.rule)) {
      suppressed.ignore += 1;
      continue;
    }
    if (known.has(keyOf(item.rule, item.tool ?? null, item.message))) {
      suppressed.baseline += 1;
      continue;
    }
    kept.push(item);
  }
  return { findings: kept, suppressed };
}
