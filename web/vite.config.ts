import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { cspSafeStyles } from "./plugins/cspSafeStyles.ts";

export default defineConfig({
  // The path the app is served under. "/" by default; a shared host that serves
  // several apps on one origin builds with e.g. BASE_PATH=/plate-pusher/ (docker-compose.prod.yml).
  base: process.env.BASE_PATH || "/",
  plugins: [cspSafeStyles(), react(), tailwindcss()],
  resolve: {
    alias: [
      // `@/…` is `src/…` (shadcn/ui's import paths; also in tsconfig.json).
      { find: /^@\//, replacement: fileURLToPath(new URL("./src/", import.meta.url)) },
      // Radix's scroll lock without inline <style> elements, so the CSP can keep
      // style-src strict (see the file's comment).
      {
        find: /^react-style-singleton$/,
        replacement: fileURLToPath(new URL("./src/lib/cspStyleSingleton.ts", import.meta.url)),
      },
    ],
  },
  build: {
    // No source maps in the served build (docs/security.md, Exposure audit);
    // e2e/tests/security.spec.ts checks the bundle has no sourceMappingURL.
    sourcemap: false,
    // Never inline fonts as data: URIs: the CSP allows fonts from 'self' only
    // (deploy/plate-pusher.caddy). Other small assets keep Vite's default.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
  },
  server: {
    // `npm run dev` proxies API calls to a locally running backend
    // (API_PROXY_TARGET overrides it; scripts/web.sh sets it from API_PORT).
    proxy: {
      "/v1": process.env.API_PROXY_TARGET ?? "http://localhost:8080",
      "/healthz": process.env.API_PROXY_TARGET ?? "http://localhost:8080",
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    // Run these packages through Vite, so the CSP rewrites above (the
    // react-style-singleton alias and cspSafeStyles) apply in tests as in the build.
    // Vitest resolves these to their CommonJS `main` builds, whose require() calls
    // skip the react-style-singleton alias; point it at the ES builds the app bundles.
    alias: [
      { find: /^react-remove-scroll$/, replacement: fileURLToPath(new URL("./node_modules/react-remove-scroll/dist/es2015/index.js", import.meta.url)) },
      { find: /^react-remove-scroll-bar$/, replacement: fileURLToPath(new URL("./node_modules/react-remove-scroll-bar/dist/es2015/index.js", import.meta.url)) },
    ],
    server: { deps: { inline: [/[\\/]node_modules[\\/](@radix-ui|radix-ui|react-remove-scroll[^\\/]*|cmdk|sonner)[\\/]/] } },
  },
});
