import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    // .tsx component tests need a DOM; everything else (the vast majority of
    // the suite) stays on the lighter "node" environment to avoid disturbing
    // already-passing tests.
    environmentMatchGlobs: [["**/*.test.tsx", "jsdom"]],
    // jsdom only implements localStorage/sessionStorage for http(s) origins;
    // without this, components that touch localStorage on mount (e.g.
    // TransactionTable) throw "Cannot read properties of undefined".
    environmentOptions: {
      jsdom: { url: "http://localhost:3000" },
    },
    include: [
      "server/**/*.test.ts", "server/**/*.spec.ts",
      "client/**/*.test.ts", "client/**/*.spec.ts", "client/**/*.test.tsx", "client/**/*.spec.tsx",
      "shared/**/*.test.ts", "shared/**/*.spec.ts",
    ],
  },
});
