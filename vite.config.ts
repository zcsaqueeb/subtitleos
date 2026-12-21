/// <reference types="vitest/config" />
// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { createLogger, loadEnv } from "vite";
import path from "path";

// Load server-side env vars (no VITE_ prefix) into process.env for server routes.
// Do NOT expose these to the client bundle.
// The app is local-first: no env vars are required. The only optional one is
// LOVABLE_API_KEY (built-in AI engine). Users' own API keys never live here.
const serverEnv = loadEnv(process.env.NODE_ENV || "development", process.cwd(), "");
Object.assign(process.env, serverEnv);

// Keep the launcher console clean: the shared wrapper always registers
// vite-tsconfig-paths, and Vite 8 prints a one-time hint suggesting its
// built-in resolve.tsconfigPaths instead. Filter just that hint (the plugin
// itself keeps working) instead of maintaining a fork of the wrapper.
const logger = createLogger("info", { allowClearScreen: false });
const originalWarnOnce = logger.warnOnce.bind(logger);
logger.warnOnce = (msg, options) => {
  if (typeof msg === "string" && msg.includes("vite-tsconfig-paths")) return;
  originalWarnOnce(msg, options);
};

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  nitro: {
    // Production target: a plain Node server (node .output/server/index.mjs).
    // Override for other hosts, e.g. NITRO_PRESET=cloudflare-module npm run build.
    preset: process.env.NITRO_PRESET || "node-server",
  },
  vite: {
    customLogger: logger,
    css: {
      // Vite 8 defaults to lightningcss, which floods the console with
      // "[vite:css][lightningcss] Unknown at rule: @theme/@utility" warnings
      // for Tailwind v4 directives (@tailwindcss/vite compiles them away
      // afterwards). PostCSS ignores unknown at-rules silently.
      transformer: "postcss",
    },
    resolve: {
      alias: {
        // Pin cheerio's entities copy (path resolved from the project root;
        // Vite always runs with cwd = project root here).
        "entities/lib/decode.js": path.resolve("node_modules/entities/lib/decode.js"),
        "entities/lib/encode.js": path.resolve("node_modules/entities/lib/encode.js"),
        entities: path.resolve("node_modules/entities"),
      },
    },
    test: {
      // android/*.test.cjs and electron/*.test.cjs run with `node --test`
      // (Node's built-in runner) and have no vitest suites.
      exclude: ["**/node_modules/**", "**/dist/**", "android/**", "electron/**"],
    },
  },
});
