// Run the same real Core, adopted OS, Gatekeeper, PostgreSQL and SurrealDB scenario as Cybernest.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const knowledgeRoot = fileURLToPath(new URL("../../../../../app/apps/knowledge/", import.meta.url));
const scenario =
  "uses the adopted OS, the Core grant, actual Earth functions and another owner chat to reopen the cited version";

test(
  "the adopted OS isolates Manager proofs, workspaces, private work notes and Wiki receipts",
  {
    skip: process.env.CYBERNEST_RUN_LOCAL_DB !== "1",
    timeout: 180_000,
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "work-note-native-report-"));
    try {
      const report = join(dir, "result.json");
      await run(
        join(knowledgeRoot, "node_modules/.bin/vp"),
        [
          "test",
          "run",
          "test/integration/work-note-receipt.integration.test.ts",
          "--testNamePattern",
          scenario,
          "--reporter=json",
          "--outputFile",
          report,
        ],
        { cwd: knowledgeRoot, timeout: 160_000 },
      );
      const data = JSON.parse(await readFile(report, "utf8"));
      const selected = data.testResults
        .flatMap((suite) => suite.assertionResults)
        .filter((result) => result.title === scenario);
      assert.deepEqual(
        selected.map((result) => result.status),
        ["passed"],
        "The local OS test requires a disposable PostgreSQL URL and a local SurrealDB executable.",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
