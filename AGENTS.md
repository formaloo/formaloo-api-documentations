# Working in this repository

`CLAUDE.md` is a symlink to this file. Add symlinks for other tools, not copies.

This repository generates the published API contract; it does not own it.
Schemas come from each backend service's generated OpenAPI (sources in
`scripts/fetch-specs.mjs`); the bulk is formz, from `formaloo/formz_core`
(drf-spectacular). **Fix a wrong schema in the backend.** Enrich here only what
the backend cannot express.

When adding a new API or updating an existing API, including legacy endpoints,
follow [CODING_STANDARDS.md](CODING_STANDARDS.md).

## Branches

One branch, `main`. Base PRs on `main` and merge into `main`; there is no
promotion branch. The environment comes from the trigger, not the branch:

| Trigger | Publishes |
| --- | --- |
| push to `main` | staging: `docs.staging.formaloo.com` (built from the staging APIs) |
| formz staging deploy (`repository_dispatch` `api-spec-updated`, `environment: staging`) | staging |
| formz prod deploy (`environment: prod`) | prod: `docs.formaloo.com` (built from the prod APIs), from the `main` commit at that time |
| manual run of `Deploy Public Docs` with an environment | that environment |

Prod publishes in the `production` GitHub environment, where required reviewers
can gate it. PRs validate against both the staging and the prod specs. Commit as
`type(scope): message`.

What a prod publish contains is a contract other repositories pin. So unmerged
work is invisible to them, and renaming an `operationId` breaks them even when
the path is unchanged.

## Verifying a publish

Generated artifacts are gitignored and no releases are cut, so there is no
committed spec to read — download the workflow run's artifact instead.

A green deploy does not prove the CDN is serving the new file. Cache-bust and
check for content you expect; an unchanged byte size is a red flag.

## Agent skills

### Issue tracker

Issues and specs live in Linear (default team: Formaloo, key `FRM`); GitHub is for PRs only. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), label names unchanged. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`CONTEXT.md` + `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.
