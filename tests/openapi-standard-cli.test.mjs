// The check as a service's CI runs it: exit codes and baseline files, end to end.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { SERVICES } from "../standards/openapi/check.mjs";

const cli = new URL("../standards/openapi/check.mjs", import.meta.url).pathname;
const fixture = (name) => new URL(`./fixtures/openapi-standard/${name}`, import.meta.url).pathname;

async function run(args, env = {}) {
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], { env: { ...process.env, GITHUB_STEP_SUMMARY: "", FORMZ_SPEC_FILE: "", OPENAPI_STANDARD_FAIL_ON_STALE: "", ...env } });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.code, stdout: error.stdout };
  }
}

function tempBaselineDir(rules) {
  const dir = mkdtempSync(path.join(tmpdir(), "openapi-standard-"));
  if (rules) writeFileSync(path.join(dir, "svc.json"), JSON.stringify({ service: "svc", rules }));
  return dir;
}

test("a service with no baseline fails on any violation", async () => {
  const { code, stdout } = await run(["check", "--service", "svc", "--spec", fixture("violating.yaml"), "--baseline-dir", tempBaselineDir()]);
  assert.equal(code, 1);
  assert.match(stdout, /New violations/);
  assert.match(stdout, /README\.md#property-description/);
});

test("a clean spec passes with no baseline", async () => {
  const { code } = await run(["check", "--service", "svc", "--spec", fixture("conforming.yaml"), "--baseline-dir", tempBaselineDir()]);
  assert.equal(code, 0);
});

test("baseline --accept-new records today's debt; then the check passes", async () => {
  const dir = tempBaselineDir();
  const specDir = mkdtempSync(path.join(tmpdir(), "openapi-standard-specs-"));
  writeFileSync(path.join(specDir, "formz.yaml"), readFileSync(fixture("violating.yaml")));
  assert.equal((await run(["baseline", "--spec-dir", specDir, "--service", "formz", "--accept-new", "--baseline-dir", dir])).code, 0);
  const written = JSON.parse(readFileSync(path.join(dir, "formz.json"), "utf8"));
  assert.ok(written.rules["formaloo/property-description"].includes("#/components/schemas/Thing/properties/slug"));
  // Warnings are reported, never baselined.
  assert.equal(written.rules["formaloo/expanded-schema-depth"], undefined);
  assert.equal((await run(["check", "--service", "formz", "--spec", fixture("violating.yaml"), "--baseline-dir", dir])).code, 0);
});

test("a fixed violation still in the baseline is reported, and fails only with --stale fail", async () => {
  const dir = tempBaselineDir({ "formaloo/property-description": ["#/components/schemas/Gone/properties/x"] });
  const report = await run(["check", "--service", "svc", "--spec", fixture("conforming.yaml"), "--baseline-dir", dir]);
  assert.equal(report.code, 0);
  assert.match(report.stdout, /1 fixed/);
  const strict = await run(["check", "--service", "svc", "--spec", fixture("conforming.yaml"), "--baseline-dir", dir, "--stale", "fail"]);
  assert.equal(strict.code, 1);
});

test("shrinking the baseline drops fixed entries and keeps the rest", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "openapi-standard-"));
  writeFileSync(path.join(dir, "formz.json"), JSON.stringify({
    service: "formz",
    rules: { "formaloo/property-description": ["#/components/schemas/Gone/properties/x", "#/components/schemas/Thing/properties/slug"] }
  }));
  const specDir = mkdtempSync(path.join(tmpdir(), "openapi-standard-specs-"));
  writeFileSync(path.join(specDir, "formz.yaml"), readFileSync(fixture("violating.yaml")));
  assert.equal((await run(["baseline", "--spec-dir", specDir, "--service", "formz", "--baseline-dir", dir])).code, 0);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, "formz.json"), "utf8")).rules, {
    "formaloo/property-description": ["#/components/schemas/Thing/properties/slug"]
  });
});

test("the docs build reports a fetched spec, and fails only for a spec a service passed in", async () => {
  const dir = tempBaselineDir();
  const specDir = mkdtempSync(path.join(tmpdir(), "openapi-standard-specs-"));
  writeFileSync(path.join(specDir, "formz.yaml"), readFileSync(fixture("violating.yaml")));
  const fetched = await run(["docs-build", "--spec-dir", specDir, "--baseline-dir", dir]);
  assert.equal(fetched.code, 0);
  assert.match(fetched.stdout, /^formz: \d+ new/m);
  const passedIn = await run(["docs-build", "--spec-dir", specDir, "--baseline-dir", dir], { FORMZ_SPEC_FILE: fixture("violating.yaml") });
  assert.equal(passedIn.code, 1);
  assert.match(passedIn.stdout, /^Error: the Formaloo API spec standard failed/m);
});

test("the docs build fails on a fixed entry still in the baseline when asked to", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "openapi-standard-"));
  writeFileSync(path.join(dir, "formz.json"), JSON.stringify({ service: "formz", rules: { "operation-summary": ["#/paths/~1gone~1/get/summary"] } }));
  const specDir = mkdtempSync(path.join(tmpdir(), "openapi-standard-specs-"));
  writeFileSync(path.join(specDir, "formz.yaml"), readFileSync(fixture("conforming.yaml")));
  assert.equal((await run(["docs-build", "--spec-dir", specDir, "--baseline-dir", dir])).code, 0);
  assert.equal((await run(["docs-build", "--spec-dir", specDir, "--baseline-dir", dir], { OPENAPI_STANDARD_FAIL_ON_STALE: "true" })).code, 1);
});

test("every service the docs build fetches has a committed baseline", () => {
  const sources = readFileSync(new URL("../scripts/fetch-specs.mjs", import.meta.url), "utf8");
  for (const service of SERVICES) {
    assert.match(sources, new RegExp(`["\\s]${service}"?:`), `${service} is not fetched by scripts/fetch-specs.mjs`);
    assert.ok(existsSync(new URL(`../standards/openapi/baseline/${service}.json`, import.meta.url)), `${service} has no baseline`);
  }
});
