import path from "node:path";
import { configDefaults, defineConfig } from "vite-plus";
import solid from "@solidjs/vite-plugin";

/**
 * Vitest previously ran on bare defaults, which worked only because every test
 * lived under src/lib and imported relatively. Anything under src/components
 * uses the `@`/`~` aliases, so testing a component failed at import time with
 * "Cannot find module '~/lib/theme-colors'".
 *
 * These are the same two aliases vite.config.ts defines for the app build; they
 * are duplicated rather than imported because vite.config.ts also loads the PWA
 * and lint setup, which tests do not need.
 */
export default defineConfig({
  // Compiles .tsx with Solid's JSX transform so component tests can render the
  // real components. Without it esbuild emits React.createElement calls.
  //
  // The plugin also picks the browser + development builds of solid-js and
  // @solidjs/web under vitest (the "node" condition would select the inert
  // server build) and inlines them — which is why there are no solid aliases
  // here any more. That client posture depends on `test.environment` NOT being
  // set explicitly: an explicit "node" switches the plugin to SSR codegen.
  plugins: [solid()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.resolve(__dirname, "./src")}/` },
      { find: /^~\//, replacement: `${path.resolve(__dirname, "./src")}/` },
    ],
  },
  test: {
    // Deliberately unset (vitest defaults to node); see the plugin note above.
    // Component tests opt into happy-dom with a `@vitest-environment` docblock.
    setupFiles: ["./src/test/happy-dom-setup.ts", "./src/test/no-network-setup.ts"],
    // A developer's .env holds real keys. Tests get a fake Mapbox token in
    // their place, and src/test/no-network-setup.ts fails any test that sees
    // another one or reaches the network.
    env: { VITE_MAPBOX_API_KEY: "pk.test-not-a-real-token" },
    // happy-dom loads pages by itself, past the `fetch` the setup file
    // replaces: a click on a link navigates, a <script src> fetches. None of
    // that is wanted in a test.
    environmentOptions: {
      happyDOM: {
        settings: {
          disableJavaScriptFileLoading: true,
          disableCSSFileLoading: true,
          navigation: {
            disableMainFrameNavigation: true,
            disableChildFrameNavigation: true,
            disableChildPageNavigation: true,
          },
        },
      },
    },
    exclude: ["**/node_modules/**", "**/.claude/**", "**/.output/**"],
    // CI runs `vitest run --changed <base>` on pull requests: only the tests
    // whose import graph a change touches. A file listed here reruns the whole
    // suite instead, because it can change any test without being imported by
    // one. The default covers package.json; its vite/vitest config glob does
    // not match a plain `vitest.config.ts`, so both configs are named here.
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      "**/vitest.config.ts",
      "**/vite.config.ts",
      "**/pnpm-lock.yaml",
      "**/pnpm-workspace.yaml",
      "**/tsconfig.json",
    ],
    server: {
      deps: {
        inline: [/solid-js/, /@solidjs\//],
      },
    },
  },
});
