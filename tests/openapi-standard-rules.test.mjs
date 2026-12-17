// Runs the real ruleset (standards/openapi/redocly.yaml, through redocly) on fixtures:
// every rule reports on the violating fixture, at the expected place, and nothing
// reports on the conforming one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { load } from "js-yaml";

import { lintSpec } from "../standards/openapi/check.mjs";

const fixture = (name) => new URL(`./fixtures/openapi-standard/${name}`, import.meta.url).pathname;
const rulesetIds = Object.keys(load(readFileSync(new URL("../standards/openapi/redocly.yaml", import.meta.url), "utf8")).rules);
const things = "#/paths/~1v3.0~1things~1/get";

test("the conforming fixture meets every rule", async () => {
  assert.deepEqual(await lintSpec(fixture("conforming.yaml")), []);
});

test("each rule reports its violation at the expected pointer", async () => {
  const findings = (await lintSpec(fixture("violating.yaml"))).map(({ rule, pointer, severity }) => `${severity} ${rule} ${pointer}`);
  const expected = [
    `error rule/operation-id-camel-case ${things}/operationId`,
    "error operation-operationId #/paths/~1v3.0~1other~1/delete/operationId",
    "error operation-operationId-unique #/paths/~1v3.0~1other~1/get/thingsCreate",
    `error operation-summary ${things}/summary`,
    `error operation-description ${things}/description`,
    `error operation-4xx-response ${things}/responses`,
    `error parameter-description ${things}/parameters/0`,
    `error operation-tag-defined ${things}/tags/1`,
    "error tag-description #/tags/0/description",
    "error formaloo/property-description #/components/schemas/Thing/properties/slug",
    // An empty description is no description.
    "error formaloo/property-description #/components/schemas/Thing/properties/title",
    // A bare $ref to an undescribed schema.
    "error formaloo/property-description #/components/schemas/Thing/properties/kind",
    "error formaloo/enum-description #/components/schemas/KindEnum",
    `error formaloo/enum-description ${things}/parameters/1/schema`,
    // The OpenAPI 3.1 list type that broke the docs build (formz_core#736).
    "error struct #/components/schemas/Thing/properties/nickname/type",
    `error formaloo/inline-schema-nesting ${things}/responses/200/content/application~1json/schema/properties/results/items/properties/meta/properties/extra`,
    "warn formaloo/expanded-schema-depth #/paths/~1v3.0~1things~1/post/requestBody/content/application~1json/schema"
  ];
  assert.deepEqual([...findings].sort(), [...expected].sort());
});

test("a spec that declares OpenAPI 3.1 fails", async () => {
  const findings = await lintSpec(fixture("openapi-3-1.yaml"));
  assert.deepEqual(findings.map(({ rule, pointer }) => `${rule} ${pointer}`), ["rule/openapi-3-0 #/openapi"]);
});

test("every rule of the ruleset has a fixture that makes it report", async () => {
  const reported = new Set([
    ...(await lintSpec(fixture("violating.yaml"))),
    ...(await lintSpec(fixture("openapi-3-1.yaml")))
  ].map(({ rule }) => rule));
  assert.deepEqual(rulesetIds.filter((rule) => !reported.has(rule)), []);
});

test("every rule has a section in the standard's README", () => {
  const readme = readFileSync(new URL("../standards/openapi/README.md", import.meta.url), "utf8");
  const anchor = (rule) => rule.replace(/^(formaloo|rule)\//, "");
  assert.deepEqual(rulesetIds.filter((rule) => !readme.includes(`<a id="${anchor(rule)}"></a>`)), []);
});
