import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

type Roles = { writer: "absent" | "installed"; sourceReader: "absent" | "installed" };
type Inspector = {
  inspectBronzeRoles(id: string): Promise<Roles>;
  bindBronzeRoles(id: string, w: unknown, r: unknown): Promise<void>;
};
const worker = exports as unknown as {
  KnowledgeAccountAccess: { getByName(id: string): Inspector };
  NativeBronzeCapability(o: {
    props: { managerId: string; role: "writer" | "sourceReader"; token: string };
  }): { disposeTestControl(): Promise<void> };
};

it("does not partially install work-note roles for a wrong source marker or a foreign Manager", async () => {
  const id = crypto.randomUUID(),
    other = crypto.randomUUID(),
    store = worker.KnowledgeAccountAccess.getByName(id);
  const cap = (who: string, role: "writer" | "sourceReader") =>
    worker.NativeBronzeCapability({ props: { managerId: who, role, token: crypto.randomUUID() } });
  const writer = cap(id, "writer"),
    wrongMarker = cap(id, "writer"),
    foreign = cap(other, "sourceReader"),
    source = cap(id, "sourceReader");
  try {
    const empty = { writer: "absent", sourceReader: "absent" };
    expect(
      await store.bindBronzeRoles(id, writer, wrongMarker).then(
        () => "",
        (e) => String(e),
      ),
    ).toMatch(/KnowledgeSourceReader.assertBoundTo|incompatible/);
    expect(await store.inspectBronzeRoles(id)).toEqual(empty);
    expect(
      await store.bindBronzeRoles(id, writer, foreign).then(
        () => "",
        (e) => String(e),
      ),
    ).toMatch(/another Manager/);
    expect(await store.inspectBronzeRoles(id)).toEqual(empty);
    await store.bindBronzeRoles(id, writer, source);
    expect(
      await store.inspectBronzeRoles(other).then(
        () => "",
        (e) => String(e),
      ),
    ).toMatch(/another Manager/);
    expect(await store.inspectBronzeRoles(id)).toEqual({
      writer: "installed",
      sourceReader: "installed",
    });
  } finally {
    await Promise.all([writer, wrongMarker, foreign, source].map((c) => c.disposeTestControl()));
  }
});
