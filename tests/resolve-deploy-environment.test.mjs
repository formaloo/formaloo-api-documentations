import assert from "node:assert/strict";
import test from "node:test";
import { resolveDeployEnvironment } from "../scripts/resolve-deploy-environment.mjs";

const run = (over) => resolveDeployEnvironment({ refName: "main", ...over });

test("a push to main publishes staging", () => {
  assert.equal(run({ eventName: "push" }), "staging");
});

test("a push to any other branch publishes nothing", () => {
  assert.throws(() => run({ eventName: "push", refName: "dev" }));
});

test("workflow_dispatch uses the chosen environment", () => {
  assert.equal(run({ eventName: "workflow_dispatch", inputEnvironment: "prod" }), "prod");
  assert.equal(run({ eventName: "workflow_dispatch", inputEnvironment: "staging" }), "staging");
  assert.throws(() => run({ eventName: "workflow_dispatch", inputEnvironment: "" }));
});

test("repository_dispatch maps the environment payload", () => {
  assert.equal(run({ eventName: "repository_dispatch", payloadEnvironment: "staging" }), "staging");
  assert.equal(run({ eventName: "repository_dispatch", payloadEnvironment: "prod" }), "prod");
});

test("repository_dispatch rejects an unknown environment, even with a valid legacy branch", () => {
  assert.throws(() => run({ eventName: "repository_dispatch", payloadEnvironment: "qa", payloadBranch: "master" }));
});

test("repository_dispatch still accepts the legacy branch payload (transition)", () => {
  assert.equal(run({ eventName: "repository_dispatch", payloadBranch: "dev" }), "staging");
  assert.equal(run({ eventName: "repository_dispatch", payloadBranch: "master" }), "prod");
  assert.throws(() => run({ eventName: "repository_dispatch", payloadBranch: "feature" }));
  assert.throws(() => run({ eventName: "repository_dispatch" }));
});

test("never publishes from a branch other than main", () => {
  assert.throws(() => run({ eventName: "workflow_dispatch", inputEnvironment: "prod", refName: "feature/x" }));
});
