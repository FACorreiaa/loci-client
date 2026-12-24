import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";

// A path missing from run_worker_first is served from the assets without an
// error: shared links lost their previews that way.
describe("run_worker_first in wrangler.jsonc", () => {
  const config = readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8");
  const list = config.match(/"run_worker_first":\s*(\[[^\]]*\])/)?.[1] ?? "[]";
  const routes = JSON.parse(list) as string[];

  it.each(["/auth/oauth/*", "/t/*", "/r/*"])("sends %s to the Worker", (route) => {
    expect(routes).toContain(route);
  });
});
