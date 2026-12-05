import { cloudflareTest } from "@cloudflare/vitest-plugin";
import capnwebValidate from "capnweb-validate/vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // Preserve the declaration text when Vite follows the Worker's types.txt symlink.
  resolve: { alias: { "./types.txt": "./types.txt?raw" } },
  plugins: [
    capnwebValidate(),
    cloudflareTest({
      main: "./__tests__/worker.ts",
      miniflare: {
        bindings: { CYBERNEST_01_WORK_NOTES_ENABLED: "true" },
        compatibilityDate: "2026-09-04",
        compatibilityFlags: ["allow_irrevocable_stub_storage", "nodejs_compat"],
        durableObjects: {
          KNOWLEDGE_ACCOUNT_ACCESS: { className: "KnowledgeAccountAccess", useSQLite: true },
          CUSTOM_GATEKEEPER: { className: "CustomGatekeeper", useSQLite: true },
          INSPECTABLE_CUSTOM_GATEKEEPER: {
            className: "InspectableCustomGatekeeper",
            useSQLite: true,
          },
          TEST_FACTORY: { className: "TestGatekeeperFactory", useSQLite: true },
        },
      },
    }),
  ],
  test: {
    include: ["__tests__/*.test.ts"],
    exclude: [
      ...configDefaults.exclude,
      "__tests__/native-approval.test.ts",
      "__tests__/**/*.native.test.ts",
    ],
  },
});
