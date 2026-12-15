// A validator for the JSON Schema subset MCP servers actually use in
// inputSchema/outputSchema. Full draft-07 is a dependency; what matters for a
// linter is catching schemas a client cannot compile or a model cannot read.
const TYPES = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
const ANNOTATIONS = new Set(["title", "description", "default", "examples", "deprecated", "readOnly", "writeOnly"]);
const STRUCTURAL = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "oneOf",
  "anyOf",
  "allOf",
  "not",
  "patternProperties",
  "minProperties",
  "maxProperties",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "pattern",
  "format",
  "$ref",
  "$schema",
  "$id",
  "definitions",
  "$defs",
  "$comment",
  "uniqueItems",
  "multipleOf",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minContains",
  "maxContains",
  "propertyNames",
  "contains",
  "if",
  "then",
  "else",
  "dependentRequired",
  "dependentSchemas",
  "unevaluatedProperties",
  "prefixItems",
  "contentEncoding",
  "contentMediaType",
]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Walks a schema and returns human-readable problems. `$ref` is accepted
 * without resolution: pointing at a definition is legal, we just cannot check
 * what it points to.
 */
const MAX_DEPTH = 512;

export function validateSchema(schema, path = "schema") {
  const issues = [];
  // Nesting depth is bounded: a 3000-level schema overflows the walker and
  // kills the whole report, while JSON.parse itself survives that depth.
  const visit = (node, where, depth = 0) => {
    // A boolean is a valid schema: true accepts anything, false accepts nothing.
    if (typeof node === "boolean") return;
    if (depth > MAX_DEPTH) {
      const marker = `${where}: schema is nested deeper than ${MAX_DEPTH} levels`;
      if (!issues.includes(marker)) issues.push(marker);
      return;
    }
    if (!isObject(node)) {
      issues.push(`${where} is not an object`);
      return;
    }
    if (node.$ref !== undefined) {
      if (typeof node.$ref !== "string") issues.push(`${where}.$ref is not a string`);
      return;
    }
    if (node.type !== undefined) {
      const types = Array.isArray(node.type) ? node.type : [node.type];
      // JSON Schema forbids an empty type array: it matches nothing.
      if (types.length === 0) issues.push(`${where}.type is an empty array`);
      for (const type of types) {
        if (typeof type !== "string" || !TYPES.has(type)) {
          issues.push(`${where}.type has unknown value ${JSON.stringify(type)}`);
        }
      }
    }
    if (node.properties !== undefined) {
      if (!isObject(node.properties)) {
        issues.push(`${where}.properties is not an object`);
      } else {
        for (const [name, child] of Object.entries(node.properties)) {
          visit(child, `${where}.properties.${name}`, depth + 1);
        }
      }
    }
    if (node.required !== undefined) {
      if (!Array.isArray(node.required) || node.required.some((name) => typeof name !== "string")) {
        issues.push(`${where}.required is not an array of names`);
      }
      // `required` may name a property constrained by additionalProperties:
      // draft 2020-12 allows it, so presence in `properties` is not checked.
    }
    if (node.additionalProperties !== undefined && typeof node.additionalProperties !== "boolean") {
      visit(node.additionalProperties, `${where}.additionalProperties`, depth + 1);
    }
    if (node.items !== undefined) {
      if (Array.isArray(node.items)) {
        node.items.forEach((child, index) => visit(child, `${where}.items[${index}]`, depth + 1));
      } else {
        visit(node.items, `${where}.items`, depth + 1);
      }
    }
    for (const combinator of ["oneOf", "anyOf", "allOf"]) {
      if (node[combinator] === undefined) continue;
      if (!Array.isArray(node[combinator])) {
        issues.push(`${where}.${combinator} is not an array`);
        continue;
      }
      node[combinator].forEach((child, index) => visit(child, `${where}.${combinator}[${index}]`, depth + 1));
    }
    if (node.enum !== undefined && (!Array.isArray(node.enum) || node.enum.length === 0)) {
      issues.push(`${where}.enum is not a non-empty array`);
    }
    if (typeof node.required === "object" && Array.isArray(node.required)) {
      // Draft 2020-12 requires unique names; repetitions are a real schema error.
      if (new Set(node.required).size !== node.required.length) issues.push(`${where}.required repeats a name`);
    }
    if (node.pattern !== undefined) {
      if (typeof node.pattern !== "string") issues.push(`${where}.pattern is not a string`);
      else {
        try {
          new RegExp(node.pattern);
        } catch (error) {
          issues.push(`${where}.pattern is not a valid regular expression: ${error.message}`);
        }
      }
    }
    if (isObject(node.patternProperties)) {
      for (const key of Object.keys(node.patternProperties)) {
        try {
          new RegExp(key);
        } catch (error) {
          issues.push(`${where}.patternProperties has an invalid pattern "${key}": ${error.message}`);
        }
      }
    }
    // An unsatisfiable range is still a legal schema: instances simply never
    // match, and static rejection would flag draft-2020-12-valid input.
    for (const keyword of ["not", "contains", "propertyNames", "if", "then", "else", "unevaluatedProperties"]) {
      if (node[keyword] !== undefined) visit(node[keyword], `${where}.${keyword}`, depth + 1);
    }
    for (const keyword of ["patternProperties", "definitions", "$defs", "dependentSchemas"]) {
      if (!isObject(node[keyword])) continue;
      for (const [name, child] of Object.entries(node[keyword])) {
        visit(child, `${where}.${keyword}.${name}`, depth + 1);
      }
    }
    if (node.prefixItems !== undefined) {
      if (!Array.isArray(node.prefixItems)) issues.push(`${where}.prefixItems is not an array`);
      else node.prefixItems.forEach((child, index) => visit(child, `${where}.prefixItems[${index}]`, depth + 1));
    }
    // Unknown keywords are ignored rather than reported: JSON Schema is open,
    // and rejecting a legal annotation (x-custom, ui hints) is a false positive.
  };
  visit(schema, path, 0);
  return issues;
}

/** Validates a value against the supported subset; returns problems. */
export function validateValue(schema, value, path = "value") {
  if (!isObject(schema)) return [];
  if (schema.$ref !== undefined) return [];
  const issues = [];
  const check = (node, item, where, depth = 0) => {
    if (!isObject(node)) return;
    // Server data can nest as deep as it likes; stop before the stack does.
    if (depth > MAX_DEPTH) return;
    if (node.type !== undefined) {
      const types = Array.isArray(node.type) ? node.type : [node.type];
      const actual = item === null ? "null" : Array.isArray(item) ? "array" : typeof item;
      const match = types.some((type) => type === actual || (type === "integer" && Number.isInteger(item)));
      if (!match) {
        issues.push(`${where} is ${actual}, schema wants ${types.join("|")}`);
        return;
      }
    }
    if (Array.isArray(node.enum) && !node.enum.some((candidate) => JSON.stringify(candidate) === JSON.stringify(item))) {
      issues.push(`${where} is not one of the enum values`);
    }
    if (node.const !== undefined && JSON.stringify(node.const) !== JSON.stringify(item)) {
      issues.push(`${where} differs from const`);
    }
    if (isObject(item) && isObject(node.properties)) {
      for (const name of node.required ?? []) {
        if (name in item) continue;
        issues.push(`${where} misses required "${name}"`);
      }
      for (const [name, child] of Object.entries(node.properties)) {
        if (name in item) check(child, item[name], `${where}.${name}`, depth + 1);
      }
    }
  };
  check(schema, value, path, 0);
  return issues;
}
