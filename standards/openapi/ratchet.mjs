// The ratchet: compares a spec's findings with its service's baseline. Pure functions;
// check.mjs does the I/O. See README.md, "How the ratchet works".

/** Findings from `redocly lint --format json` output: one per rule and JSON pointer. */
export function findingsFromRedocly(output) {
  const seen = new Set();
  const findings = [];
  for (const problem of output?.problems ?? []) {
    if (problem.severity !== "error" && problem.severity !== "warn") continue;
    const pointer = problem.location?.[0]?.pointer ?? "#/";
    const key = `${problem.ruleId}\u0000${pointer}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ rule: problem.ruleId, pointer, severity: problem.severity, message: problem.message });
  }
  return findings;
}

const sortedRules = (rules) => Object.fromEntries(Object.keys(rules).sort().map((rule) => [rule, [...new Set(rules[rule])].sort()]));

/** A baseline holding every error finding: what a service is allowed to still have. */
export function baselineFrom(service, findings) {
  const rules = {};
  for (const { rule, pointer, severity } of findings) {
    if (severity !== "error") continue;
    (rules[rule] ??= []).push(pointer);
  }
  return { service, rules: sortedRules(rules) };
}

const keysOf = (baseline) => new Set(Object.entries(baseline?.rules ?? {}).flatMap(([rule, pointers]) => pointers.map((pointer) => `${rule}\u0000${pointer}`)));

/**
 * Splits findings against a baseline.
 * - `added`: error findings not in the baseline. These fail the check.
 * - `baselined`: error findings the baseline allows (existing debt).
 * - `fixed`: baseline entries the spec no longer has. The baseline should shrink.
 * - `warnings`: warn findings, reported and never failing.
 * Identity is rule + JSON pointer, so fixing one violation and adding another
 * elsewhere still fails, even when the count is unchanged.
 */
export function compareWithBaseline(findings, baseline) {
  const allowed = keysOf(baseline);
  const present = new Set();
  const added = [];
  const baselined = [];
  const warnings = [];
  for (const finding of findings) {
    if (finding.severity !== "error") {
      warnings.push(finding);
      continue;
    }
    const key = `${finding.rule}\u0000${finding.pointer}`;
    present.add(key);
    (allowed.has(key) ? baselined : added).push(finding);
  }
  const fixed = [...allowed]
    .filter((key) => !present.has(key))
    .map((key) => {
      const [rule, pointer] = key.split("\u0000");
      return { rule, pointer };
    });
  return { added, baselined, fixed, warnings };
}

/** The baseline without the entries the spec no longer has. Never adds an entry. */
export function shrinkBaseline(baseline, findings) {
  const present = keysOf(baselineFrom(baseline.service, findings));
  const rules = {};
  for (const [rule, pointers] of Object.entries(baseline.rules ?? {})) {
    const kept = pointers.filter((pointer) => present.has(`${rule}\u0000${pointer}`));
    if (kept.length) rules[rule] = kept;
  }
  return { service: baseline.service, rules: sortedRules(rules) };
}

/** Counts per rule for the violation table: { rule: { errors, added, warnings } }. */
export function countsByRule(result) {
  const counts = {};
  const bump = (rule, field) => {
    counts[rule] ??= { errors: 0, added: 0, warnings: 0 };
    counts[rule][field] += 1;
  };
  for (const { rule } of result.baselined) bump(rule, "errors");
  for (const { rule } of result.added) {
    bump(rule, "errors");
    bump(rule, "added");
  }
  for (const { rule } of result.warnings) bump(rule, "warnings");
  return counts;
}
