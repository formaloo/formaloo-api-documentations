# Formaloo API spec standard

Every Formaloo backend service that publishes an OpenAPI spec meets the rules below.
Each service's own pull-request CI checks its spec, so a spec is correct where it is
made. The public docs, FormalooMCP and the chat agents read these specs; they should
never have to work around a gap upstream.

- Rules: [`redocly.yaml`](redocly.yaml) (Redocly built-in and configurable rules) and
  [`plugin.mjs`](plugin.mjs) (rules Redocly cannot express).
- Accepted debt per service: [`baseline/<service>.json`](baseline).
- The check: [`check.mjs`](check.mjs). Service CI calls it through the reusable workflow
  [`.github/workflows/openapi-standard.yml`](../../.github/workflows/openapi-standard.yml).

This repository's build (`generate.sh`) runs the same check on every spec it fetches and
writes the result to `artifacts/validation/openapi-standard.md`.

## Why at the source

A spec is generated from the service's code (drf-spectacular for the Django services, a
TypeScript object for the intake agent). When a field has no description, the fix is
one `help_text` in the service. Downstream, the same gap costs more: the docs repo
patches descriptions in `normalize-openapi.mjs`, and FormalooMCP or an agent guesses.
A spec that is invalid OpenAPI 3.0 breaks the docs build for every service. That
happened when a formz schema used a 3.1 `type: [x, 'null']` (fixed by formz_core#736).
So the check runs in the PR that causes a problem, not days later in another repository.

## Rules

Severity `error` rules are ratcheted (see below): a violation fails the check unless the
service's baseline already holds it. Severity `warn` rules are reported in the summary
and the violation table, and never fail a build.

### OpenAPI 3.0 validity

<a id="struct"></a>
**`struct`** (error). The document is valid OpenAPI 3.0. Downstream tools (Redocly, the
docs merge, MCP clients) read 3.0.

```yaml
# Bad: a 3.1 list type in a 3.0 document
nickname: { type: [string, "null"] }
# Good
nickname: { type: string, nullable: true }
```

<a id="openapi-3-0"></a>
**`rule/openapi-3-0`** (error). The document declares `openapi: 3.0.x`. A 3.1 document
would pass `struct` with 3.1 rules and then break the 3.0 consumers.

### Operations

<a id="operation-operationId"></a>
**`operation-operationId`** (error). Every operation has an `operationId`.

<a id="operation-operationId-unique"></a>
**`operation-operationId-unique`** (error). No two operations share an `operationId`.

<a id="operation-id-camel-case"></a>
**`rule/operation-id-camel-case`** (error). `operationId` is lowerCamelCase: resource,
then action, as drf-spectacular writes it (`formsList`, `formsRetrieve`,
`formsPartialUpdate`). MCP tools and the docs pin operations by this id, so it must
be predictable and must not change once published (renaming one breaks them).

```yaml
operationId: forms_list   # bad
operationId: formsList    # good
```

<a id="operation-summary"></a>
**`operation-summary`** (error). A short summary: the title in the docs and in tool
lists.

<a id="operation-description"></a>
**`operation-description`** (error). A description: what the operation does, its side
effects, permissions and prerequisites. In drf-spectacular, the view's docstring or
`@extend_schema(description=...)`.

<a id="operation-4xx-response"></a>
**`operation-4xx-response`** (error). At least one `4XX` response is declared, with its
body, so a client and an agent know what an error looks like.

```python
@extend_schema(responses={200: FormSerializer, 400: ErrorSerializer, 404: ErrorSerializer})
```

### Parameters, properties and enums

<a id="parameter-description"></a>
**`parameter-description`** (error). Every parameter has a description.

<a id="property-description"></a>
**`formaloo/property-description`** (error). Every property of every schema (request
and response bodies, components) has a non-empty description. In drf-spectacular,
`help_text` on the model or serializer field.

OpenAPI 3.0 ignores keywords next to a `$ref`, so a property that is only a `$ref`
passes when the schema it points to has a description. To describe the field itself,
wrap the reference (drf-spectacular does this when the field has `help_text`):

```yaml
# Bad: no description
slug: { type: string }
# Good
slug: { type: string, description: Unique slug of the form, used in its URL. }
owner:
  description: The user who created the form.
  allOf: [{ $ref: "#/components/schemas/User" }]
```

<a id="enum-description"></a>
**`formaloo/enum-description`** (error). Every enum schema has a description that says
what the values mean. drf-spectacular writes one line per choice (`` * `draft` -
Draft``) when the choices have labels; use `TextChoices` or `(value, label)` choices.

### Tags

<a id="operation-tag-defined"></a>
**`operation-tag-defined`** (error). Every tag an operation uses is declared in the
top-level `tags` list. Tags are the sections of the docs and group MCP tools. In
drf-spectacular, `SPECTACULAR_SETTINGS["TAGS"] = [{"name": ..., "description": ...}]`.

<a id="tag-description"></a>
**`tag-description`** (error). Every declared tag has a description.

### Schema nesting

Two rules about depth, on purpose of different severity: one is a design rule, the
other is a client limit.

<a id="inline-schema-nesting"></a>
**`formaloo/inline-schema-nesting`** (error). An anonymous inline object may sit at most
3 data levels below its named schema (a body schema or a `components/schemas` entry).
A level is a step into a property, an array's items, or `additionalProperties`, that is
an inline object or array; a `$ref` starts a new named schema. Deeper anonymous shapes
make unreadable docs, poor generated types and vague validation errors, for any client.
Extract the shape to a named component with its own description (in drf-spectacular, a
nested serializer instead of a nested `dict` schema).

```yaml
# Bad: settings.layout.columns[] is an anonymous object 4 levels down
settings:
  type: object
  properties:
    layout:
      type: object
      properties:
        columns:
          type: array
          items: { type: object, properties: { width: { type: integer } } }
# Good: the column is a named schema
        columns:
          type: array
          items: { $ref: "#/components/schemas/LayoutColumn" }
```

<a id="expanded-schema-depth"></a>
**`formaloo/expanded-schema-depth`** (warn). A body schema whose depth, with every
`$ref` inlined, is above 10. The number is a consumer limit, not a design rule: strict
MCP and LLM clients (Gemini on Vertex) reject deeper tool schemas, and FormalooMCP folds
such schemas for them. Recursive schemas (logic conditions, nested menus) are legitimate
and always exceed it when expanded, so this rule reports and never fails. The depth is
measured exactly as formaloo-agent-tools measures a tool schema
(`expandedSchemaSize(...).maxDepth`, `apps/mcp/src/app/schema-nesting.js`; limit
`limits.schemaDepth` in `apps/mcp/contracts/payload-budgets.json`): one level per
subschema position (`properties`, `items`, `anyOf`, ...), and a `$ref` that would
recurse into itself stops there. A tool that wraps the body in its input schema adds
its own levels.

## How the ratchet works

The standard is new; today's specs do not meet it (see the table in the pull request
that introduced it, or run `npm run openapi-standard:table`). Instead of fixing
everything first, each service has a baseline: the list of violations it had when the
rule started, by rule and JSON pointer, for example
`"formaloo/property-description": ["#/components/schemas/Form/properties/slug"]`.

- A violation not in the baseline fails the service's check. So a new endpoint, field
  or service must be clean. Identity is rule plus pointer: fixing one violation and
  adding another elsewhere still fails, even though the count is the same.
- A violation in the baseline passes. It is debt to pay down, not to grow.
- A violation the spec no longer has (it was fixed) is reported as fixed. The
  service's check does not fail on it, because the baseline lives here and a service
  pull request cannot edit it. This repository's own pull-request CI (base `dev`)
  fails on such entries, against the live staging specs, until
  `npm run openapi-standard:shrink` removes them. Shrinking only removes entries.
- Warnings are never baselined and never fail.

A pointer moves when its schema or path is renamed, so a renamed schema counts as new:
it must be clean. That is intended: a changed schema is the moment to describe it.

## When your service's check fails

The job lists each new violation with its rule, its JSON pointer in your spec, and a
link to the rule above. Fix it in the service, for example add `help_text`, declare the
error responses, or extract the nested shape. If you think the rule is wrong for this
case, do not work around it in your service; propose a rule change (below).

Run the check locally on a spec your service generates:

```bash
# in formaloo-api-documentations
npm ci
node standards/openapi/check.mjs check --service formz --spec /path/to/openapi.json
```

## Changing the standard

Propose the change in a pull request to this repository (base `dev`), reviewed by the
docs owner. A rule change and its effect on the services land together:

1. Edit `redocly.yaml` (or `plugin.mjs`), with a violating and a conforming case in
   `tests/fixtures/openapi-standard/` and a section with a good and a bad example in
   this README (the tests check both).
2. Re-measure the baselines from the staging specs:
   `STAGING_DOCS=true node scripts/fetch-specs.mjs && node standards/openapi/check.mjs baseline --accept-new`.
   `--accept-new` is the only way a baseline grows; the pull request shows the new
   entries, per service, for review.
3. Put the new counts in the pull request (`npm run openapi-standard:table`).

A new service: add it to `scripts/fetch-specs.mjs` and to `SERVICES` in `check.mjs`.
It gets no baseline, so it starts clean.

## Wiring a service

The service's pull-request CI generates its spec, uploads it as an artifact, and calls
the reusable workflow (example in its header). The called workflow checks out this
repository at `dev` and needs no secrets. The calling repository's Actions settings must
allow reusable workflows from this organization (they do: all actions allowed).
formz runs this repository's whole build on its pull-request spec instead (formz_core
`docs-checks`), which includes this check, strict for formz via `FORMZ_SPEC_FILE`.
