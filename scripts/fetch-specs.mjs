import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";

const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const specDir = path.join(rootDir, "spec");
const staging = process.env.STAGING_DOCS === "true";
// Specs generated elsewhere (formz_core's pull-request check) replace the fetched
// ones, so the docs checks run on a contract that is not deployed yet.
// FORMZ_MCP_SPEC_FILE defaults to FORMZ_SPEC_FILE: formz serves ?version=mcp-1.0
// and ?version=3.0 as the same document until it declares a separate mcp-1.0 version.
const localSpecs = {};
if (process.env.FORMZ_SPEC_FILE) {
  localSpecs.formz = path.resolve(process.env.FORMZ_SPEC_FILE);
  localSpecs["formz-mcp"] = path.resolve(process.env.FORMZ_MCP_SPEC_FILE || process.env.FORMZ_SPEC_FILE);
}

const sources = staging
  ? {
      icas: "https://id.staging.formaloo.com/docs/openapi/yaml/?version=3.0",
      formz: "https://api.staging.formaloo.com/docs/openapi/yaml/?version=3.0",
      "formz-mcp": "https://api.staging.formaloo.com/docs/openapi/yaml/?version=mcp-1.0",
      authentication: "https://auth.staging.formaloo.com/docs/openapi/yaml?version=3.0",
      storage: "https://storage.staging.formaloo.com/docs/openapi/yaml/?version=3.0",
      ai: "https://ai.staging.formaloo.com/docs/openapi/yaml/?version=3.0",
      "agent-builder": "https://noform-staging.formaloo.com/docs/openapi/json"
    }
  : {
      icas: "https://id.formaloo.com/docs/openapi/yaml/?version=3.0",
      formz: "https://api.formaloo.me/docs/openapi/yaml/?version=3.0",
      "formz-mcp": "https://api.formaloo.me/docs/openapi/yaml/?version=mcp-1.0",
      authentication: "https://auth.formaloo.me/docs/openapi/yaml?version=3.0",
      storage: "https://storage.formaloo.me/docs/openapi/yaml/?version=3.0",
      ai: "https://ai-api.formaloo.co/docs/openapi/yaml/?version=3.0",
      "agent-builder": "https://agent-nf.formaloo.me/docs/openapi/json"
    };

await fs.mkdir(specDir, { recursive: true });

function fetchSpec(outputPath, url) {
  const commonArgs = [
    "--fail",
    "--location",
    "--silent",
    "--show-error",
    "--retry",
    "4",
    "--retry-all-errors",
    "--retry-delay",
    "2",
    "--connect-timeout",
    "15",
    "--max-time",
    "90",
    "--output",
    outputPath,
    url
  ];

  const http1FallbackExitCodes = new Set([
    16, // HTTP/2 framing layer error
    52, // empty reply from server
    56, // failure receiving network data
    92 // HTTP/2 stream error
  ]);

  try {
    execFileSync("curl", commonArgs, { stdio: "inherit" });
    return;
  } catch (error) {
    if (!http1FallbackExitCodes.has(error.status)) {
      throw error;
    }
  }

  execFileSync("curl", ["--http1.1", ...commonArgs], { stdio: "inherit" });
}

for (const [name, url] of Object.entries(sources)) {
  const outputPath = path.join(specDir, `${name}.yaml`);
  if (localSpecs[name]) {
    await fs.copyFile(localSpecs[name], outputPath);
    console.log(`Using ${localSpecs[name]} as the ${name} spec -> ${path.relative(rootDir, outputPath)}`);
    continue;
  }
  fetchSpec(outputPath, url);

  console.log(`Fetched ${name} spec -> ${path.relative(rootDir, outputPath)}`);
}
