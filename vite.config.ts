// vp migrate: merged .oxlintrc.json (e994a731ba1a23d756e7d522628233ec).
import { defineConfig, lazyPlugins } from "vite-plus";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { API_CACHE_PATTERN } from "./src/lib/sw-api-cache";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const pwa = VitePWA({
  registerType: "autoUpdate",
  workbox: {
    globPatterns: ["**/*.{js,css,html,ico,png,svg}"],
    // The mapbox-gl bundle is ~1.9 MB raw (520 KB gz) and is only
    // reachable from a handful of routes. Precaching it made the service
    // worker download the whole map stack on a first visit to *any* page,
    // including the landing page.
    //
    // Filtered by SIZE rather than by name, because the bundler moves chunks:
    // splitting Map.tsx gave Map.tsx and Globe.tsx a shared dependency, so
    // mapbox-gl was rehomed from `Map-*.js` into `useMapLifecycle-*.js`
    // and a name-based ignore silently stopped matching it.
    //
    // Anything dropped here is still cached on first *use* — see the
    // map-chunks runtimeCaching entry below.
    manifestTransforms: [
      (entries) => {
        const LIMIT = 900_000;
        const manifest = entries.filter((e) => (e.size ?? 0) <= LIMIT);
        return { manifest, warnings: [] };
      },
    ],
    globIgnores: ["**/mapbox-gl*"],
    navigateFallback: "/index.html",
    navigateFallbackDenylist: [/^\/api\//],
    // Push + notificationclick handlers (public/push-sw.js). generateSW stays
    // in charge of precaching; this only adds listeners.
    importScripts: ["/push-sw.js"],
    runtimeCaching: [
      {
        // Cache the map/globe bundles on first use, not up front. Content
        // hashes make these immutable, so CacheFirst is safe.
        urlPattern: /\/assets\/(Map|Globe|TripGlobe|useMapLifecycle|mapbox-gl)[-.][\w-]*\.js$/i,
        handler: "CacheFirst",
        options: {
          cacheName: "map-chunks-cache",
          expiration: {
            maxEntries: 8,
            maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
          plugins: [
            {
              // Refuse to store anything that is not JavaScript.
              //
              // A chunk name carries a content hash, so after a deploy the
              // previous build's URL is gone — and the asset host answers a
              // missing asset with the SPA fallback: HTTP 200, `text/html`.
              // That is a cacheable 200 as far as the status filter is
              // concerned, so CacheFirst would write the HTML document into
              // this cache under a `.js` key and then serve it, from disk,
              // for thirty days. Every later visit would fail to parse a
              // module that the network could have supplied correctly.
              cacheWillUpdate: async ({ response }: { response: Response }) => {
                const type = response.headers.get("content-type") ?? "";
                return /javascript|ecmascript/i.test(type) ? response : null;
              },
            },
          ],
        },
      },
      {
        // Loci's own API only; never Mapbox. See the module.
        urlPattern: API_CACHE_PATTERN,
        handler: "NetworkFirst",
        options: {
          cacheName: "api-cache",
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 60 * 60 * 24, // 24 hours
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
      {
        urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
        handler: "CacheFirst",
        options: {
          cacheName: "google-fonts-cache",
          expiration: {
            maxEntries: 10,
            maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
    ],
  },
  manifest: {
    name: "Loci - AI Travel Companion",
    short_name: "Loci",
    description:
      "Discover, plan, and explore your next adventure with AI-powered travel recommendations",
    theme_color: "#11161D",
    background_color: "#11161D",
    display: "standalone",
    orientation: "portrait",
    scope: "/",
    start_url: "/",
    icons: [
      { src: "/images/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/images/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/images/brand/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  },
  devOptions: {
    enabled: true,
  },
});

export default defineConfig(({ command, mode }) => ({
  fmt: {},
  lint: {
    plugins: ["typescript", "unicorn", "oxc", "import", "promise", "vitest"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
      pedantic: "warn",
      style: "warn",
      restriction: "warn",
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    // Switches eslint-plugin-solid's version-aware rules (reactivity, imports,
    // event-handlers, jsx-no-undef, no-unknown-namespaces) to Solid 2 semantics.
    settings: {
      solid: { version: 2 },
    },
    env: {
      browser: true,
      node: true,
      worker: true,
      es2024: true,
      builtin: true,
    },
    ignorePatterns: [
      "worker-configuration.d.ts",
      "node_modules/**",
      "dist/**",
      "dev-dist/**",
      "tmp/**",
      ".output/**",
      "public/**",
      ".vinxi/**",
      ".wrangler/**",
    ],
    rules: {
      "typescript/return-await": "error",
      "typescript/no-mixed-enums": "error",
      "typescript/only-throw-error": "error",
      "typescript/prefer-promise-reject-errors": "error",
      eqeqeq: [
        "error",
        "always",
        {
          null: "ignore",
        },
      ],
      "array-callback-return": "error",
      "no-self-compare": "error",
      "no-constructor-return": "error",
      "vitest/valid-expect": [
        "error",
        {
          maxArgs: 2,
        },
      ],
      "no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "no-unassigned-vars": "off",
      "import/no-unassigned-import": [
        "error",
        {
          allow: ["**/*.css", "fake-indexeddb/auto"],
        },
      ],
      "no-underscore-dangle": [
        "error",
        {
          allow: ["__dirname", "__lociPush", "__resetAnalyticsForTest"],
        },
      ],
      "promise/always-return": [
        "error",
        {
          ignoreLastCallback: true,
        },
      ],
      "unicorn/no-array-sort": "off",
      "unicorn/no-array-reverse": "off",
      "no-await-in-loop": "off",
      "oxc/no-map-spread": "off",
      "typescript/no-unsafe-type-assertion": "warn",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      {
        files: ["**/*.d.ts"],
        rules: {
          "unicorn/require-module-specifiers": "off",
        },
      },
      {
        files: ["**/*.test.ts", "**/*.test.tsx"],
        rules: {
          "typescript/unbound-method": "off",
          "vitest/require-mock-type-parameters": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/ui/**"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["**/*.{ts,tsx}"],
        rules: {
          "solid/jsx-no-duplicate-props": "error",
          "solid/jsx-no-undef": [
            "error",
            {
              typescriptEnabled: true,
            },
          ],
          "solid/jsx-uses-vars": "error",
          "solid/no-unknown-namespaces": "off",
          "solid/no-innerhtml": "error",
          "solid/jsx-no-script-url": "error",
          "solid/components-return-once": "error",
          "solid/no-destructure": "error",
          "solid/prefer-for": "error",
          "solid/reactivity": "error",
          "solid/event-handlers": "error",
          "solid/imports": "warn",
          "solid/style-prop": "warn",
          "solid/no-react-deps": "off",
          "solid/no-react-specific-props": "error",
          "solid/self-closing-comp": "warn",
          "solid/no-array-handlers": "off",
          "solid/prefer-show": "off",
          "solid/no-proxy-apis": "off",
          "solid/prefer-classlist": "off",
          // Solid 2.0 rules — the `eslint-plugin-solid/configs/v2` set, listed by
          // hand because oxlint's jsPlugins cannot consume an ESLint flat config.
          // Not v2-strict: its no-module-scope-reactive-primitive would flag the
          // deliberate module-scope stores (toast-store, live-stream-store).
          "solid/removed-api": "error",
          "solid/no-single-arg-create-effect": "error",
          "solid/no-store-mutation-outside-setter": "error",
          "solid/no-write-in-pure-computation": "error",
          "solid/no-accessor-as-prop": "error",
          "solid/no-boolean-enumerated-attribute": "error",
          "solid/no-unused-signal": "warn",
          "solid/prefer-structured-class": "warn",
        },
        jsPlugins: ["eslint-plugin-solid"],
      },
    ],
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
  plugins: lazyPlugins(() => [solid(), tailwindcss(), pwa]),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "~": path.resolve(__dirname, "./src"),
    },
  },
  // The production client bundle previously shipped ~140 console.log calls and
  // every console.error straight into visitors' devtools. Error reporting goes
  // through captureException (~/lib/analytics), not console.
  build: {
    manifest: true,
    rolldownOptions:
      command === "build" && mode === "production"
        ? {
            output: {
              minify: { compress: { dropConsole: true, dropDebugger: true } },
            },
          }
        : undefined,
  },
}));
