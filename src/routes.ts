import { lazy, type Component } from "solid-js";
import { createRouter, intentPreload, type RouteDefinition } from "@solidjs/router";

// Test files live beside their routes; they are not pages, and without the
// negative pattern each one would ship as a lazy route chunk of its own.
const modules = import.meta.glob<{ default: Component }>([
  "./routes/**/*.tsx",
  "!./routes/**/*.test.tsx",
]);

// Pages for development only (the live day on fixture data). Outside
// `./routes`, so a production build has no route, no chunk and no line in
// the size budget for them; built in only with VITE_LIVE_DAY_PREVIEW=1.
const devModules =
  import.meta.env.DEV || import.meta.env.VITE_LIVE_DAY_PREVIEW === "1"
    ? import.meta.glob<{ default: Component }>("./routes-dev/**/*.tsx")
    : {};

/**
 * Converts a file path under `./routes/` into a `@solidjs/router` path pattern:
 * - `./routes/index.tsx` -> `/`
 * - `./routes/boards/index.tsx` -> `/boards`
 * - `./routes/boards/[slug]/[postId].tsx` -> `/boards/:slug/:postId`
 * - `./routes/[...404].tsx` -> `*404`
 */
function filePathToRoutePath(filePath: string): string {
  const rel = filePath
    .replace(/^\.\/routes(-dev)?\//, "")
    .replace(/\.tsx$/, "")
    .replace(/(^|\/)index$/, "");

  if (!rel) return "/";

  const segments = rel.split("/").map((seg) => {
    const catchAll = seg.match(/^\[\.\.\.(.+)\]$/);
    if (catchAll) return `*${catchAll[1]}`;
    const param = seg.match(/^\[(.+)\]$/);
    if (param) return `:${param[1]}`;
    return seg;
  });

  const joined = segments.join("/");
  return joined.startsWith("*") ? joined : `/${joined}`;
}

export const routes: RouteDefinition[] = Object.entries({ ...modules, ...devModules })
  // `[...500].tsx` is an error page rather than a URL route; `*404` handles unmatched paths.
  .filter(([filePath]) => !filePath.endsWith("/[...500].tsx"))
  .map(([filePath, loader]) => ({
    path: filePathToRoutePath(filePath),
    component: lazy(loader),
  }));

/**
 * The app's one router instance (Router 2 builds the tree once, at module scope).
 *
 * `intentPreload` keeps Router 1's behaviour of warming a route's code when a
 * link is hovered, focused or touched; Router 2 preloads nothing by default.
 */
export const Router = createRouter({ routes, preloadLinks: intentPreload() });
