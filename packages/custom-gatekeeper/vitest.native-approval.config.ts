import { dirname, resolve } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import capnwebValidate from "capnweb-validate/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const packageRoot = dirname(fileURLToPath(import.meta.url));
const osBackendRoot = resolve(packageRoot, "../../cloudflare-os/packages/workshop-backend");

export default defineConfig({
  // Preserve the declaration text when Vite follows the Worker's types.txt symlink.
  resolve: { alias: { "./types.txt": "./types.txt?raw" } },
  plugins: [
    capnwebValidate({
      cwd: packageRoot,
      tsconfig: "tsconfig.json",
      include: ["src/**/*.ts"],
      exclude: ["__tests__/**", "node_modules/**"],
    }),
    capnwebValidate({
      cwd: osBackendRoot,
      tsconfig: "tsconfig.json",
      include: ["src/**/*.ts"],
      exclude: ["__integration__/**", "node_modules/**"],
    }),
    cloudflareTest({
      main: "./__tests__/native-approval-worker.ts",
      remoteBindings: false,
      wrangler: {
        configPath: "../../cloudflare-os/packages/workshop-backend/wrangler.jsonc",
      },
      miniflare: {
        durableObjects: {
          KNOWLEDGE_ACCOUNT_ACCESS: {
            className: "KnowledgeAccountAccess",
            useSQLite: true,
          },
          NATIVE_INSPECTABLE_CUSTOM_GATEKEEPER: {
            className: "InspectableCustomGatekeeper",
            useSQLite: true,
          },
          NATIVE_APPROVAL_OWNER: {
            className: "TestGatekeeperFactory",
            useSQLite: true,
          },
        },
      },
    }),
  ],
  test: {
    include: ["__tests__/native-approval.test.ts", "__tests__/work-note-roles.native.test.ts"],
    testTimeout: 60_000,
  },
});
