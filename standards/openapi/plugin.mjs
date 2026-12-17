// Redocly plugin with the rules of the Formaloo API spec standard that no built-in or
// configurable rule can express. Each rule is described, with a good and a bad
// example, in README.md next to this file. Rule ids: `formaloo/<name>`.
import { deepInlineSchemas, expandedSchemaDepth, resolveLocalRef } from "./schema-depth.mjs";

const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
// Data levels an inline object may sit below its named schema (inline-schema-nesting).
export const MAX_INLINE_LEVEL = 3;
// Expanded depth above which a body schema is reported (expanded-schema-depth). The strict
// MCP listing limit in formaloo-agent-tools apps/mcp/contracts/payload-budgets.json
// (limits.schemaDepth): a consumer limit, so the rule only warns.
export const MAX_EXPANDED_DEPTH = 10;

const hasText = (value) => typeof value === "string" && value.trim().length > 0;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Every property of every schema has a description. OpenAPI 3.0 ignores keywords beside a
// `$ref`, so a property that is only a `$ref` passes when its target has a description;
// to describe the field itself, wrap it: `allOf: [{$ref}]` plus `description`.
function PropertyDescription() {
  return {
    Schema: {
      enter(schema, ctx) {
        if (!isObject(schema.properties)) return;
        for (const [name, property] of Object.entries(schema.properties)) {
          if (!isObject(property) || hasText(property.description)) continue;
          if (typeof property.$ref === "string" && hasText(ctx.resolve(property).node?.description)) continue;
          ctx.report({
            message: `Property \`${name}\` has no description.`,
            location: ctx.location.child(["properties", name])
          });
        }
      }
    }
  };
}

// An enum says what each value means: a description on the enum schema (drf-spectacular
// writes one list item per choice when the choices have labels).
function EnumDescription() {
  return {
    Schema: {
      enter(schema, ctx) {
        if (!Array.isArray(schema.enum) || hasText(schema.description)) return;
        ctx.report({
          message: "Enum has no description of its values.",
          location: ctx.location
        });
      }
    }
  };
}

// Body schemas of every operation and reusable request body / response, as pointer segments.
function* bodySchemas(root) {
  const media = function* (content, segments) {
    for (const [mediaType, entry] of Object.entries(isObject(content) ? content : {})) {
      if (isObject(entry?.schema)) yield { schema: entry.schema, segments: [...segments, "content", mediaType, "schema"] };
    }
  };
  for (const [path, pathItem] of Object.entries(root.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem?.[method];
      if (!isObject(operation)) continue;
      const base = ["paths", path, method];
      if (isObject(operation.requestBody)) yield* media(operation.requestBody.content, [...base, "requestBody"]);
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        if (isObject(response)) yield* media(response.content, [...base, "responses", status]);
      }
    }
  }
  for (const [name, body] of Object.entries(root.components?.requestBodies ?? {})) yield* media(body?.content, ["components", "requestBodies", name]);
  for (const [name, response] of Object.entries(root.components?.responses ?? {})) yield* media(response?.content, ["components", "responses", name]);
}

// An anonymous inline object nested more than MAX_INLINE_LEVEL data levels inside a body
// or named schema: extract it to components/schemas, with its own description.
function InlineSchemaNesting() {
  return {
    Root: {
      leave(root, ctx) {
        const roots = [
          ...bodySchemas(root),
          ...Object.entries(root.components?.schemas ?? {}).map(([name, schema]) => ({ schema, segments: ["components", "schemas", name] }))
        ];
        for (const { schema, segments } of roots) {
          for (const inner of deepInlineSchemas(schema, MAX_INLINE_LEVEL)) {
            ctx.report({
              message: `Inline object nested more than ${MAX_INLINE_LEVEL} levels deep: extract it to a named schema under components/schemas.`,
              location: ctx.location.child([...segments, ...inner])
            });
          }
        }
      }
    }
  };
}

// Reported (as a warning) for bodies whose fully expanded depth exceeds what strict MCP /
// LLM clients accept. Recursive schemas are legitimate; the message says when one is.
function ExpandedSchemaDepth() {
  return {
    Root: {
      leave(root, ctx) {
        for (const { schema, segments } of bodySchemas(root)) {
          const target = typeof schema.$ref === "string" ? resolveLocalRef(root, schema.$ref) : schema;
          if (!target) continue;
          const { depth, recursive } = expandedSchemaDepth(root, schema);
          if (depth <= MAX_EXPANDED_DEPTH) continue;
          ctx.report({
            message: `Expanded schema depth ${depth} is above ${MAX_EXPANDED_DEPTH}${recursive ? " (recursive schema)" : ""}; strict MCP clients fold it.`,
            location: ctx.location.child(segments)
          });
        }
      }
    }
  };
}

export default function formalooApiStandard() {
  return {
    id: "formaloo",
    rules: {
      oas3: {
        "property-description": PropertyDescription,
        "enum-description": EnumDescription,
        "inline-schema-nesting": InlineSchemaNesting,
        "expanded-schema-depth": ExpandedSchemaDepth
      }
    }
  };
}
