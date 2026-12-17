import assert from "node:assert/strict";
import test from "node:test";

import { deepInlineSchemas, expandedSchemaDepth } from "../standards/openapi/schema-depth.mjs";

const object = (properties) => ({ type: "object", properties });
const chain = (levels) => (levels === 0 ? { type: "string" } : object({ n: chain(levels - 1) }));

test("expanded depth counts one level per subschema position, through $refs", () => {
  const root = { components: { schemas: { Leaf: object({ x: { type: "string" } }) } } };
  // properties.a -> (ref) Leaf -> properties.x: two levels.
  assert.deepEqual(expandedSchemaDepth(root, object({ a: { $ref: "#/components/schemas/Leaf" } })), { depth: 2, recursive: false });
  // items and anyOf are subschema positions too.
  assert.equal(expandedSchemaDepth(root, { type: "array", items: { anyOf: [{ $ref: "#/components/schemas/Leaf" }] } }).depth, 3);
});

test("expanded depth stops a recursive $ref at its first repeat and says so", () => {
  const root = { components: { schemas: { Node: object({ child: { $ref: "#/components/schemas/Node" }, id: { type: "string" } }) } } };
  // Node.properties.child is the repeat: it stays a `$ref`, one level down.
  assert.deepEqual(expandedSchemaDepth(root, { $ref: "#/components/schemas/Node" }), { depth: 1, recursive: true });
});

test("expanded depth matches formaloo-agent-tools on a shared definition used at two depths", () => {
  // expandedSchemaSize(...).maxDepth for this schema (with Leaf under $defs) is 3:
  // properties.deep (1) .properties.inner (2) -> Leaf .properties.x (3).
  const root = { components: { schemas: { Leaf: object({ x: { type: "string" } }) } } };
  const schema = object({
    shallow: { $ref: "#/components/schemas/Leaf" },
    deep: object({ inner: { $ref: "#/components/schemas/Leaf" } })
  });
  assert.equal(expandedSchemaDepth(root, schema).depth, 3);
});

test("inline nesting allows three levels below a named schema and reports the fourth", () => {
  // chain(4): inline objects at levels 1, 2 and 3 below the root. chain(5) adds level 4.
  assert.deepEqual(deepInlineSchemas(chain(4), 3), []);
  assert.deepEqual(deepInlineSchemas(chain(5), 3), [["properties", "n", "properties", "n", "properties", "n", "properties", "n"]]);
});

test("an array of objects counts the array and its items as levels", () => {
  const schema = object({ rows: { type: "array", items: object({ cells: { type: "array", items: object({ v: { type: "string" } }) } }) } });
  // rows (1), rows[] (2), cells (3), cells[] (4): reported.
  assert.deepEqual(deepInlineSchemas(schema, 3), [["properties", "rows", "items", "properties", "cells", "items"]]);
});

test("a $ref ends the inline walk: a named schema is its own root", () => {
  const schema = object({ a: object({ b: object({ c: { $ref: "#/components/schemas/Deep" } }) }) });
  assert.deepEqual(deepInlineSchemas(schema, 3), []);
});

test("an inline object inside allOf / oneOf counts as the level of the property that holds it", () => {
  // a (1), b (2), c (3, through its inline allOf branch), e (4): reported.
  const schema = object({ a: object({ b: object({ c: { allOf: [object({ e: object({ f: { type: "string" } }) })] } }) }) });
  assert.deepEqual(deepInlineSchemas(schema, 3), [["properties", "a", "properties", "b", "properties", "c", "allOf", 0, "properties", "e"]]);
});
