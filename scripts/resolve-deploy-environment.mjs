// Decides which environment a `Deploy Public Docs` run publishes: `staging` or `prod`.
// The environment comes from the trigger, never from the branch the code is on:
// the same `main` commit is built for both.
//
// Usage (CI): EVENT_NAME=... INPUT_ENVIRONMENT=... PAYLOAD_ENVIRONMENT=... \
//   PAYLOAD_BRANCH=... REF_NAME=... node scripts/resolve-deploy-environment.mjs
// Prints `environment=<staging|prod>` (also appended to $GITHUB_OUTPUT); exits 1 on anything else.
import fs from "node:fs";

const ENVIRONMENTS = new Set(["staging", "prod"]);
const TRUNK = "main";
// TRANSITION ONLY, remove once formz_core and every other sender use `environment`:
// the pre-trunk branch names, as sent in `client_payload.branch`.
const LEGACY_BRANCH_ENVIRONMENT = { dev: "staging", master: "prod" };

export function resolveDeployEnvironment({ eventName, inputEnvironment, payloadEnvironment, payloadBranch, refName }) {
  let environment;
  if (eventName === "push") {
    // A merge to main publishes staging. Prod is published by a formz prod deploy or by hand.
    environment = refName === TRUNK ? "staging" : undefined;
  } else if (eventName === "workflow_dispatch") {
    environment = inputEnvironment;
  } else if (eventName === "repository_dispatch") {
    if (payloadEnvironment) {
      environment = payloadEnvironment; // an unknown value must fail, not fall back to `branch`
    } else if (payloadBranch) {
      environment = LEGACY_BRANCH_ENVIRONMENT[payloadBranch]; // TRANSITION ONLY, see above
    }
  }
  if (!ENVIRONMENTS.has(environment)) {
    throw new Error(
      `Cannot publish: environment ${JSON.stringify(environment)} from ${eventName} (ref ${refName}); expected staging or prod.`
    );
  }
  if (refName !== TRUNK) {
    throw new Error(`Cannot publish ${environment} from ${refName}: docs publish from ${TRUNK} only.`);
  }
  return environment;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const e = process.env;
  try {
    const environment = resolveDeployEnvironment({
      eventName: e.EVENT_NAME,
      inputEnvironment: e.INPUT_ENVIRONMENT,
      payloadEnvironment: e.PAYLOAD_ENVIRONMENT,
      payloadBranch: e.PAYLOAD_BRANCH,
      refName: e.REF_NAME
    });
    console.log(`environment=${environment}`);
    if (e.GITHUB_OUTPUT) fs.appendFileSync(e.GITHUB_OUTPUT, `environment=${environment}\n`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
