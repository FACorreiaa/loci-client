#!/usr/bin/env node
/**
 * Write wrangler.beta.json, the beta Worker's config (BRD-001): Worker
 * `loci-client-beta` on beta.lociai.fyi.
 *
 * It is the production wrangler.jsonc with only `name` and `routes`
 * replaced, so beta deploys the same worker and the same ./dist assets.
 * Beta does not use an `env` block in wrangler.jsonc, so the file Workers
 * Builds deploys for production stays exactly as it is.
 *
 * The output sits next to wrangler.jsonc, so the relative paths in it
 * (`main`, `assets.directory`) still resolve. It is git-ignored.
 * Run after `pnpm run build`; deploy with
 *   wrangler deploy --config wrangler.beta.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

const source = "wrangler.jsonc";
const target = "wrangler.beta.json";

const { config, error } = ts.parseConfigFileTextToJson(source, readFileSync(source, "utf8"));
if (error || !config) {
  const message = error ? ts.flattenDiagnosticMessageText(error.messageText, "\n") : "empty config";
  throw new Error(`${source}: ${message}`);
}

config.name = "loci-client-beta";
config.routes = [{ pattern: "beta.lociai.fyi", custom_domain: true }];
writeFileSync(target, JSON.stringify(config, null, 2) + "\n");
console.log(
  `${target}: name=${config.name} routes=${config.routes.map((r) => r.pattern).join(",")}`,
);
