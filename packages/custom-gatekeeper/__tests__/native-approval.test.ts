import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { TestKnowledgeAccess } from "./worker.js";
import type { KnowledgeAccess } from "../src/custom.js";

type NativeBronzeCapabilityFixture = {
  holdNextAssertion(): Promise<void>;
  releaseAssertion(): Promise<void>;
  tokenForTest(): Promise<string>;
  assertionState(): Promise<{ waiting: boolean; count: number }>;
  disposeTestControl(): Promise<void>;
};
type Store = {
  bind(id: string, marker: KnowledgeAccess): Promise<void>;
  bindBronzeRoles(
    id: string,
    writer: NativeBronzeCapabilityFixture,
    source: NativeBronzeCapabilityFixture,
  ): Promise<void>;
  inspectBronzeRoles(id: string): Promise<{ writer: string; sourceReader: string }>;
  readMarkerForTest(id: string): Promise<string>;
  storedTokensForTest(id: string): Promise<string[]>;
  armCapabilityProbeForTest(id: string, token: string): Promise<void>;
  probeCapabilitiesForTest(id: string, token: string): Promise<{ token: string }>;
  capabilityProbeStateForTest(
    token: string,
  ): Promise<{ waiting: boolean; completed: boolean } | undefined>;
  releaseCapabilityProbeForTest(token: string): Promise<void>;
  disposeCapabilityProbeForTest(token: string): Promise<void>;
};
const workerExports = exports as unknown as {
  TestKnowledgeAccess(o: {
    props: { managerId: string; token: string };
  }): Fetcher<TestKnowledgeAccess>;
  KnowledgeAccountAccess: { getByName(id: string): Store };
  NativeBronzeCapability(o: {
    props: { managerId: string; role: "writer" | "sourceReader"; token: string };
  }): NativeBronzeCapabilityFixture;
};
function role(managerId: string, slot: "writer" | "sourceReader") {
  return workerExports.NativeBronzeCapability({
    props: { managerId, role: slot, token: crypto.randomUUID() },
  });
}
const bind = (
  s: Store,
  id: string,
  w: NativeBronzeCapabilityFixture,
  r: NativeBronzeCapabilityFixture,
) => s.bindBronzeRoles(id, w, r);
const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

async function waitForAssertionHold(
  capability: NativeBronzeCapabilityFixture,
  count: number,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const state = await capability.assertionState();
    if (state.count >= count && state.waiting) return;
    if (Date.now() >= deadline)
      throw new Error("The stored capability RPC did not reach its hold point.");
    await delay(1);
  }
}

async function waitForCapabilityProbe(
  store: Pick<Store, "capabilityProbeStateForTest">,
  token: string,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    if ((await store.capabilityProbeStateForTest(token))?.waiting) return;
    if (Date.now() >= deadline)
      throw new Error("The Account capability RPC did not reach its hold point.");
    await delay(1);
  }
}

describe("Native work-note capability installation", () => {
  it("keeps local reads responsive during remote role validation and preserves first ownership", async () => {
    const id = crypto.randomUUID(),
      store = workerExports.KnowledgeAccountAccess.getByName(id);
    const marker = workerExports.TestKnowledgeAccess({ props: { managerId: id, token: "marker" } });
    const writer = role(id, "writer"),
      source = role(id, "sourceReader"),
      otherWriter = role(id, "writer"),
      otherSource = role(id, "sourceReader");
    let installing: Promise<void> | undefined;
    try {
      await store.bind(id, marker);
      await bind(store, id, writer, source);
      await writer.holdNextAssertion();
      installing = bind(store, id, otherWriter, otherSource);
      await waitForAssertionHold(writer, 2);
      const read = await Promise.race([
        store.readMarkerForTest(id),
        delay(1200).then(() => "blocked"),
      ]);

      expect(read).toBe("cybernest-knowledge-read-v1");
      expect((await writer.assertionState()).waiting).toBe(true);
      await writer.releaseAssertion();
      await installing;

      const tokens = await store.storedTokensForTest(id);
      expect(tokens[0]).toBe(await writer.tokenForTest());
      expect(tokens[1]).toBe(await source.tokenForTest());
    } finally {
      await writer.releaseAssertion();
      await installing?.catch(() => undefined);
      await Promise.all(
        [writer, source, otherWriter, otherSource].map((cap) => cap.disposeTestControl()),
      );
    }
  }, 30000);

  it("rejects a foreign role without resetting an ongoing owner RPC or replacing either role", async () => {
    const id = crypto.randomUUID(),
      store = workerExports.KnowledgeAccountAccess.getByName(id),
      token = crypto.randomUUID();
    const writer = role(id, "writer"),
      source = role(id, "sourceReader"),
      foreign = role(crypto.randomUUID(), "writer");
    let reading: Promise<{ token: string }> | undefined;
    try {
      await bind(store, id, writer, source);
      await store.armCapabilityProbeForTest(id, token);
      reading = store.probeCapabilitiesForTest(id, token);
      await waitForCapabilityProbe(store, token);
      const rejected = await bind(store, id, foreign, source).then(
        () => "",
        (error) => String(error),
      );
      expect(rejected).toMatch(/another Manager/);
      expect(await store.capabilityProbeStateForTest(token)).toMatchObject({
        waiting: true,
        completed: false,
      });
      await store.releaseCapabilityProbeForTest(token);
      await expect(reading).resolves.toEqual({ token });
      expect(await store.inspectBronzeRoles(id)).toEqual({
        writer: "installed",
        sourceReader: "installed",
      });
    } finally {
      await store.releaseCapabilityProbeForTest(token);
      await reading?.catch(() => undefined);
      await store.disposeCapabilityProbeForTest(token);
      await Promise.all([writer, source, foreign].map((cap) => cap.disposeTestControl()));
    }
  }, 10000);
});
