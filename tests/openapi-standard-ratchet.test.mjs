import assert from "node:assert/strict";
import test from "node:test";

import { baselineFrom, compareWithBaseline, countsByRule, findingsFromRedocly, shrinkBaseline } from "../standards/openapi/ratchet.mjs";

const error = (rule, pointer) => ({ rule, pointer, severity: "error", message: `${rule} at ${pointer}` });
const warn = (rule, pointer) => ({ rule, pointer, severity: "warn", message: `${rule} at ${pointer}` });
const baseline = (rules) => ({ service: "svc", rules });

test("a spec with only baselined violations passes", () => {
  const result = compareWithBaseline(
    [error("formaloo/property-description", "#/a"), error("operation-4xx-response", "#/b")],
    baseline({ "formaloo/property-description": ["#/a"], "operation-4xx-response": ["#/b"] })
  );
  assert.equal(result.added.length, 0);
  assert.equal(result.baselined.length, 2);
  assert.deepEqual(result.fixed, []);
});

test("a violation the baseline does not hold is new", () => {
  const result = compareWithBaseline([error("formaloo/property-description", "#/new")], baseline({}));
  assert.deepEqual(result.added.map(({ pointer }) => pointer), ["#/new"]);
});

test("fixing one violation and adding another fails, though the count is unchanged", () => {
  const result = compareWithBaseline(
    [error("formaloo/property-description", "#/added")],
    baseline({ "formaloo/property-description": ["#/fixed"] })
  );
  assert.deepEqual(result.added.map(({ pointer }) => pointer), ["#/added"]);
  assert.deepEqual(result.fixed, [{ rule: "formaloo/property-description", pointer: "#/fixed" }]);
});

test("the same pointer under another rule is a new violation", () => {
  const result = compareWithBaseline([error("operation-description", "#/x")], baseline({ "operation-summary": ["#/x"] }));
  assert.equal(result.added.length, 1);
});

test("warnings never fail and never enter the baseline", () => {
  const findings = [warn("formaloo/expanded-schema-depth", "#/deep")];
  const result = compareWithBaseline(findings, baseline({}));
  assert.equal(result.added.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(baselineFrom("svc", findings).rules, {});
});

test("shrinking removes fixed entries and never adds new ones", () => {
  const shrunk = shrinkBaseline(
    baseline({ "formaloo/property-description": ["#/kept", "#/fixed"], "operation-summary": ["#/gone"] }),
    [error("formaloo/property-description", "#/kept"), error("formaloo/property-description", "#/new")]
  );
  assert.deepEqual(shrunk, { service: "svc", rules: { "formaloo/property-description": ["#/kept"] } });
});

test("a baseline is sorted and deduplicated, so a refresh only shows real changes", () => {
  const built = baselineFrom("svc", [error("b", "#/2"), error("b", "#/1"), error("a", "#/1"), error("b", "#/1")]);
  assert.deepEqual(built, { service: "svc", rules: { a: ["#/1"], b: ["#/1", "#/2"] } });
});

test("redocly output becomes one finding per rule and pointer", () => {
  const problem = (ruleId, pointer, severity = "error") => ({ ruleId, severity, message: "m", location: [{ pointer }] });
  const findings = findingsFromRedocly({
    problems: [problem("struct", "#/a"), problem("struct", "#/a"), problem("formaloo/expanded-schema-depth", "#/b", "warn")]
  });
  assert.deepEqual(findings.map(({ rule, pointer, severity }) => [rule, pointer, severity]), [
    ["struct", "#/a", "error"],
    ["formaloo/expanded-schema-depth", "#/b", "warn"]
  ]);
});

test("counts per rule separate baselined, new and warnings", () => {
  const result = compareWithBaseline(
    [error("r", "#/old"), error("r", "#/new"), warn("w", "#/x")],
    baseline({ r: ["#/old"] })
  );
  assert.deepEqual(countsByRule(result), {
    r: { errors: 2, added: 1, warnings: 0 },
    w: { errors: 0, added: 0, warnings: 1 }
  });
});
