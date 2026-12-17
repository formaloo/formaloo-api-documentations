#!/usr/bin/env node
// The Formaloo API spec standard check. Usage (README.md, "Running the check"):
//
//   check.mjs check --service <name> --spec <file> [--stale report|fail]
//       One service's spec, as its own CI runs it. Fails on a violation the baseline
//       does not allow. Baseline entries the spec no longer has are reported; with
//       --stale fail they fail too.
//   check.mjs docs-build [--spec-dir spec]
//       What generate.sh runs on the specs it fetched: reports every service, and fails
//       only for a service whose spec was passed in (<SERVICE>_SPEC_FILE, as a service's
//       pull-request check does) and, when OPENAPI_STANDARD_FAIL_ON_STALE=true, on a
//       baseline entry no service spec has any more.
//   check.mjs baseline [--spec-dir spec] [--service <name>] [--accept-new]
//       Rewrites baselines from the specs. Default: shrink only (removes fixed entries).
//       --accept-new also records new violations: only for a rule change or a new
//       service, in a reviewed pull request.
//   check.mjs table [--spec-dir spec]
//       Prints the violation table (Markdown), per service and rule.
// Every command takes --baseline-dir (default: baseline/ next to this file).
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { baselineFrom, compareWithBaseline, countsByRule, findingsFromRedocly, shrinkBaseline } from "./ratchet.mjs";

const standardDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(standardDir, "..", "..");
const configPath = path.join(standardDir, "redocly.yaml");
let baselineDir = path.join(standardDir, "baseline");
const README_URL = "https://github.com/formaloo/formaloo-api-documentations/blob/dev/standards/openapi/README.md";

// The services whose specs the docs build fetches (scripts/fetch-specs.mjs). formz-mcp is
// not listed: formz serves it as the same document as formz.
export const SERVICES = ["icas", "formz", "authentication", "storage", "ai", "agent-builder"];

const specEnvName = (service) => `${service.toUpperCase().replaceAll("-", "_")}_SPEC_FILE`;

function redoclyBin() {
  const candidates = [
    process.env.TOOLS_DIR && path.join(process.env.TOOLS_DIR, "redocly"),
    "/tooling/node_modules/.bin/redocly",
    path.join(rootDir, "node_modules", ".bin", "redocly")
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error("Missing redocly. Run 'npm ci' in formaloo-api-documentations first.");
  return found;
}

/** Lints one spec with the standard's ruleset and returns its findings. */
export async function lintSpec(specPath) {
  let stdout;
  try {
    ({ stdout } = await promisify(execFile)(redoclyBin(), [
      "lint", specPath, "--config", configPath, "--format", "json", "--max-problems", "1000000", "--lint-config", "off"
    ], { maxBuffer: 512 * 1024 * 1024 }));
  } catch (error) {
    // redocly exits 1 when it finds errors; its JSON is still on stdout.
    stdout = error.stdout;
    if (!stdout?.trim().startsWith("{")) throw new Error(`redocly lint failed on ${specPath}:\n${error.stderr || error.message}`);
  }
  return findingsFromRedocly(JSON.parse(stdout));
}

async function readBaseline(service) {
  try {
    return JSON.parse(await fs.readFile(path.join(baselineDir, `${service}.json`), "utf8"));
  } catch (error) {
    // A service with no baseline has no allowed debt: every violation is new.
    if (error.code === "ENOENT") return { service, rules: {} };
    throw error;
  }
}

async function writeBaseline(baseline) {
  await fs.mkdir(baselineDir, { recursive: true });
  await fs.writeFile(path.join(baselineDir, `${baseline.service}.json`), `${JSON.stringify(baseline, null, 2)}\n`);
}

const anchor = (rule) => rule.replace(/^(formaloo|rule)\//, "");
const LIST_LIMIT = 50;

function list(title, items, describe, limit = LIST_LIMIT) {
  if (!items.length) return [];
  if (limit === 0) return [`${title}: ${items.length}, listed in artifacts/validation/openapi-standard.md`];
  const lines = [`${title} (${items.length}):`];
  for (const item of items.slice(0, limit)) lines.push(`  - ${describe(item)}`);
  if (items.length > limit) lines.push(`  - ... and ${items.length - limit} more`);
  return lines;
}

/** Plain-text report of one service's result. */
export function formatResult(service, result, { strict, staleFails, warningLimit = LIST_LIMIT }) {
  const lines = [
    `${service}: ${result.added.length} new, ${result.baselined.length} baselined, ${result.fixed.length} fixed, ${result.warnings.length} warnings`
  ];
  lines.push(...list(strict ? "New violations (fix them in the service; each links to its rule)" : "Violations not in the baseline (report only here)", result.added,
    ({ rule, pointer, message }) => `${rule} at ${pointer}: ${message} ${README_URL}#${anchor(rule)}`));
  lines.push(...list(staleFails
    ? "Fixed, still in the baseline (run `npm run openapi-standard:shrink` and commit the baseline)"
    : "Fixed, still in the baseline (good: the baseline in formaloo-api-documentations shrinks on its next refresh)", result.fixed,
  ({ rule, pointer }) => `${rule} at ${pointer}`));
  lines.push(...list("Warnings (never fail)", result.warnings, ({ rule, pointer, message }) => `${rule} at ${pointer}: ${message}`, warningLimit));
  return lines.join("\n");
}

/**
 * Markdown violation table: one row per rule of the ruleset, one column per service.
 * A cell is the error count (with how many are new, if any), or the warning count for a
 * warn rule.
 */
export function formatTable(rows, ruleIds) {
  const counts = rows.map(({ result }) => countsByRule(result));
  const rules = [...new Set([...ruleIds, ...counts.flatMap((byRule) => Object.keys(byRule))])];
  const cell = (byRule, rule) => {
    const { errors = 0, added = 0, warnings = 0 } = byRule[rule] ?? {};
    if (warnings) return `${warnings} warn`;
    return added ? `${errors} (${added} new)` : `${errors}`;
  };
  return [
    `| Rule | ${rows.map(({ service }) => service).join(" | ")} |`,
    `| --- |${rows.map(() => " ---: |").join("")}`,
    ...rules.map((rule) => `| \`${rule}\` | ${counts.map((byRule) => cell(byRule, rule)).join(" | ")} |`)
  ].join("\n");
}

/** Rule ids of the ruleset, in the order redocly.yaml lists them. */
export async function rulesetRuleIds() {
  const { load } = await import("js-yaml");
  return Object.keys(load(await fs.readFile(configPath, "utf8")).rules ?? {});
}

async function appendStepSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const name = arg.slice(2);
    if (name === "accept-new") options[name] = true;
    else options[name] = rest[++index];
  }
  return { command, options };
}

async function servicesInDir(specDir, only) {
  const found = [];
  for (const service of only ? [only] : SERVICES) {
    const file = [".yaml", ".json"].map((ext) => path.join(specDir, `${service}${ext}`)).find((candidate) => existsSync(candidate));
    if (file) found.push({ service, file });
    else if (only) throw new Error(`No spec for ${service} in ${specDir}.`);
  }
  return found;
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const specDir = path.resolve(options["spec-dir"] ?? path.join(rootDir, "spec"));
  if (options["baseline-dir"]) baselineDir = path.resolve(options["baseline-dir"]);

  if (command === "check") {
    if (!options.service || !options.spec) throw new Error("check needs --service and --spec.");
    if (!SERVICES.includes(options.service)) console.warn(`${options.service} is not a known service: it has no baseline, so every violation counts as new.`);
    const staleFails = options.stale === "fail";
    const result = compareWithBaseline(await lintSpec(path.resolve(options.spec)), await readBaseline(options.service));
    console.log(formatResult(options.service, result, { strict: true, staleFails, warningLimit: 10 }));
    await appendStepSummary(`### Formaloo API spec standard: ${options.service}\n\n${formatTable([{ service: options.service, result }], await rulesetRuleIds())}\n\nNew violations: ${result.added.length}. Rules and how to fix: ${README_URL}`);
    if (result.added.length || (staleFails && result.fixed.length)) process.exitCode = 1;
    return;
  }

  if (command === "docs-build") {
    const staleFails = process.env.OPENAPI_STANDARD_FAIL_ON_STALE === "true";
    const rows = [];
    const details = [];
    const failing = [];
    for (const { service, file } of await servicesInDir(specDir)) {
      const strict = Boolean(process.env[specEnvName(service)]);
      const result = compareWithBaseline(await lintSpec(file), await readBaseline(service));
      rows.push({ service, result });
      const report = formatResult(service, result, { strict, staleFails });
      details.push(report);
      // The log shows one line per service; the details go to the report file, except
      // for a failing service, whose details end the log (where a failure summary looks).
      console.log(report.split("\n")[0]);
      if ((strict && result.added.length) || (staleFails && result.fixed.length)) failing.push(formatResult(service, result, { strict, staleFails, warningLimit: 0 }));
    }
    const table = formatTable(rows, await rulesetRuleIds());
    const reportDir = path.join(rootDir, "artifacts", "validation");
    await fs.mkdir(reportDir, { recursive: true });
    await fs.writeFile(path.join(reportDir, "openapi-standard.md"),
      `# Formaloo API spec standard\n\n${table}\n\n## Details\n\n\`\`\`\n${details.join("\n\n")}\n\`\`\`\n`);
    if (failing.length) {
      console.log(`\nError: the Formaloo API spec standard failed (${README_URL}):\n${failing.join("\n\n")}`);
      process.exitCode = 1;
    }
    return;
  }

  if (command === "baseline") {
    for (const { service, file } of await servicesInDir(specDir, options.service)) {
      const findings = await lintSpec(file);
      const current = await readBaseline(service);
      const next = options["accept-new"] ? baselineFrom(service, findings) : shrinkBaseline(current, findings);
      await writeBaseline(next);
      const count = (baseline) => Object.values(baseline.rules).reduce((sum, pointers) => sum + pointers.length, 0);
      console.log(`${service}: baseline ${count(current)} -> ${count(next)} entries`);
    }
    return;
  }

  if (command === "table") {
    const rows = [];
    for (const { service, file } of await servicesInDir(specDir)) {
      rows.push({ service, result: compareWithBaseline(await lintSpec(file), await readBaseline(service)) });
    }
    console.log(formatTable(rows, await rulesetRuleIds()));
    return;
  }

  throw new Error(`Unknown command ${command ?? "(none)"}. Commands: check, docs-build, baseline, table.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
