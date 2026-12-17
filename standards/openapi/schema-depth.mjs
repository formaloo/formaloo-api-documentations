// Nesting measures for the schema rules in plugin.mjs. Pure functions over a parsed
// OpenAPI document, so they are tested without Redocly.

const SUBSCHEMA_MAPS = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];
const SUBSCHEMA_KEYS = ["items", "additionalProperties", "not", "if", "then", "else", "contains", "propertyNames", "unevaluatedProperties", "unevaluatedItems"];
const SUBSCHEMA_LISTS = ["oneOf", "anyOf", "allOf", "prefixItems"];
const PROPERTY_MAPS = ["properties", "patternProperties", "dependentSchemas"];
const isSchemaPosition = (key) => SUBSCHEMA_MAPS.includes(key) || SUBSCHEMA_KEYS.includes(key) || SUBSCHEMA_LISTS.includes(key);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function resolveLocalRef(root, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return undefined;
  let node = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (!node || typeof node !== "object" || !(key in node)) return undefined;
    node = node[key];
  }
  return node;
}

/**
 * Deepest subschema nesting of `schema` once a client inlines every local `$ref`.
 *
 * The same measure as formaloo-agent-tools `expandedSchemaSize(...).maxDepth`
 * (apps/mcp/src/app/schema-nesting.js), so a depth reported here is the depth an MCP
 * client sees for the same schema: one level per subschema position (properties, items,
 * anyOf, ...), a `$ref` adds no level, and a `$ref` that would recurse into itself stops
 * there (`recursive` is then true). `root` is the document the refs point into.
 *
 * Unlike the original it skips subtrees already measured with the same refs open, which
 * keeps a large spec (formz) fast; the result is the same because the depth below a
 * node depends only on the node and the refs open above it.
 */
export function expandedSchemaDepth(root, schema) {
  let recursive = false;
  const memo = new Map();
  const below = (node, path) => {
    if (Array.isArray(node)) {
      let deepest = 0;
      for (const item of node) deepest = Math.max(deepest, below(item, path));
      return deepest;
    }
    if (!node || typeof node !== "object") return 0;
    if (typeof node.$ref === "string") {
      const target = resolveLocalRef(root, node.$ref);
      if (target && path.includes(node.$ref)) recursive = true;
      if (target && !path.includes(node.$ref)) {
        const { $ref, ...siblings } = node;
        const merged = Object.keys(siblings).length ? { ...siblings, ...target } : target;
        const key = Object.keys(siblings).length ? undefined : `${$ref}\u0000${path.join("\u0000")}`;
        if (key && memo.has(key)) return memo.get(key);
        const depth = below(merged, [...path, $ref]);
        if (key) memo.set(key, depth);
        return depth;
      }
    }
    let deepest = 0;
    for (const [key, value] of Object.entries(node)) {
      if (!isObject(value) && !Array.isArray(value)) continue;
      const step = isSchemaPosition(key) ? 1 : 0;
      if (PROPERTY_MAPS.includes(key)) {
        for (const child of Object.values(value ?? {})) deepest = Math.max(deepest, step + below(child, path));
      } else {
        deepest = Math.max(deepest, step + below(value, path));
      }
    }
    return deepest;
  };
  const depth = below(schema, []);
  return { depth, recursive };
}

// Value positions: a step into one of these is a step one level down in the data.
// allOf / oneOf / anyOf / not describe the same value, so they add no level.
const VALUE_MAPS = ["properties", "patternProperties"];
const VALUE_KEYS = ["items", "additionalProperties"];
const COMPOSITION_LISTS = ["allOf", "oneOf", "anyOf"];

const isObjectShape = (schema) => schema.type === "object" || isObject(schema.properties);

/**
 * Inline (anonymous) object schemas nested more than `maxLevel` data levels below a
 * named schema: a body schema or a `components.schemas` entry. A level is one property,
 * array item or additionalProperties step into an inline object or array schema; a
 * `$ref` ends the walk (the target is named and checked as its own root).
 * Returns the JSON pointer segments, relative to `start`, of the first such schema on
 * each path; nothing below a reported schema is reported again.
 */
export function deepInlineSchemas(start, maxLevel) {
  const found = [];
  const visit = (node, segments, level) => {
    if (!isObject(node) || typeof node.$ref === "string") return;
    if (level > maxLevel && isObjectShape(node)) {
      found.push(segments);
      return;
    }
    for (const key of VALUE_MAPS) {
      if (!isObject(node[key])) continue;
      for (const [name, child] of Object.entries(node[key])) visit(child, [...segments, key, name], level + levelOf(child));
    }
    for (const key of VALUE_KEYS) {
      if (isObject(node[key])) visit(node[key], [...segments, key], level + levelOf(node[key]));
    }
    for (const key of COMPOSITION_LISTS) {
      if (!Array.isArray(node[key])) continue;
      node[key].forEach((branch, index) => visit(branch, [...segments, key, index], level));
    }
    if (isObject(node.not)) visit(node.not, [...segments, "not"], level);
  };
  // An inline object or array, or a composition with an inline object or array branch.
  const isStructured = (node) => isObject(node) && typeof node.$ref !== "string" &&
    (isObjectShape(node) || node.type === "array" || node.items !== undefined ||
      COMPOSITION_LISTS.some((key) => Array.isArray(node[key]) && node[key].some(isStructured)));
  const levelOf = (child) => (isStructured(child) ? 1 : 0);
  visit(start, [], 0);
  return found;
}
