import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { describeCustomAccount, describeCustomVendor } from "../src/custom.js";
import type { TestGatekeeperFactory } from "./worker.js";

function factory() {
  const { TEST_FACTORY } = env as unknown as {
    TEST_FACTORY: DurableObjectNamespace<TestGatekeeperFactory>;
  };
  return TEST_FACTORY.getByName(crypto.randomUUID()) as unknown as Pick<
    TestGatekeeperFactory,
    | "runAccountError"
    | "runLegacyAccount"
    | "runConcurrentAccountBinding"
    | "runMalformedSession"
    | "runSession"
  >;
}

describe("Native Knowledge ownership", () => {
  it("publishes a private Knowledge Base singleton with exact metadata", () => {
    expect(describeCustomAccount()).toEqual({
      displayName: "Knowledge Base",
      avatar: expect.objectContaining({ url: expect.stringContaining("data:image/svg+xml") }),
      singleton: { tsType: "KnowledgeBase" },
    });
    expect(describeCustomVendor()).toMatchObject({
      displayName: "Custom Gatekeeper",
      providesAuth: false,
    });
  });

  it("rejects wrong manager, capability RPC failure, and malformed account props", async () => {
    const wrongManager = await factory().runAccountError({
      requestedManagerId: "54444444-4444-4444-8444-444444444444",
    });
    expect(wrongManager).toMatch(/another Manager|wrong manager/i);
    const rpcFailure = await factory().runAccountError({ assertMode: "rpc_failure" });
    expect(rpcFailure).toMatch(/RPC failure|unavailable/i);
    const extraProps = await factory().runAccountError({ extraProps: true });
    expect(extraProps).toMatch(/only access|props/i);
    expect(await factory().runLegacyAccount()).toEqual({ binding: "legacy", error: null });
  });

  it("serializes first account binding and never replaces it with a later capability", async () => {
    const result = await factory().runConcurrentAccountBinding();
    expect(result.bindResults).toEqual(["fulfilled", "fulfilled"]);
    expect(["parallel-bind-first", "parallel-bind-second"]).toContain(result.firstStored);
    expect(result.afterRebind).toBe(result.firstStored);
    expect(result.foreignError).toMatch(/another Manager/u);
    expect(result.afterForeign).toBe(result.firstStored);
  });

  it("rejects malformed DO props during construction before the session probe", async () => {
    const result = await factory().runMalformedSession();
    expect(result.error).toMatch(/only a valid managerId/u);
  });
});

describe("Owner's work notes and Wiki in a real Gatekeeper session", () => {
  it("registers the exact cited material after the private observation is authorized", async () => {
    const result = await factory().runSession("wiki", "normal");
    expect(result.error).toBeNull();
    expect(result.value).toMatchObject({
      ok: true,
      value: {
        match: {
          section: "editing",
          text: "grounded passage",
          source: { note: "note", version: "v1" },
        },
      },
    });
    expect(result.events).toEqual(["authorize", "read", "remember:note"]);
  });
  for (const action of ["wiki", "status"] as const) {
    it(`blocks ${action} before touching the private writer when observation is denied`, async () => {
      const result = await factory().runSession(action, "denied");
      expect(result.error).toMatch(/observation denied/);
      expect(result.value).toBeNull();
      expect(result.events).toEqual(["authorize"]);
    });
  }
  it("does not return or register malformed Wiki provenance", async () => {
    const result = await factory().runSession("wiki", "bad-wiki");
    expect(result.error).toMatch(/integrity_failure/);
    expect(result.events).toEqual(["authorize", "read"]);
    expect(result.value).toBeNull();
  });
  it("rejects a writer belonging to another Manager before source access", async () => {
    const result = await factory().runSession("save", "foreign");
    expect(result.error).toMatch(/another Manager/);
    expect(result.events).toEqual([]);
  });
  for (const scenario of ["normal", "pending", "saved"] as const) {
    it(`freezes the owner's source and acknowledges the stored version from ${scenario}`, async () => {
      const result = await factory().runSession("save", scenario);
      expect(result.error).toBeNull();
      expect(result.value).toMatchObject({
        operation: "fixture-op",
        receipt: { ok: true, value: { note: "note", version: "v1" } },
      });
      expect(result.events).toEqual([
        "freeze:w:7",
        "status",
        ...(scenario === "saved" ? [] : ["save"]),
        "ack:w:7:fixture-op",
      ]);
    });
  }
  it("rechecks a lost receipt and acknowledges the same save exactly once", async () => {
    const result = await factory().runSession("save", "lost-reply");
    expect(result.error).toBeNull();
    expect(result.events).toEqual([
      "freeze:w:7",
      "status",
      "save",
      "interrupted",
      "freeze:w:7",
      "status",
      "ack:w:7:fixture-op",
    ]);
  });
  it("records a definitive capacity refusal against the frozen OS draft", async () => {
    const result = await factory().runSession("save", "quota");
    expect(result.value).toMatchObject({receipt: {ok: false, code: "quota_exceeded"}});
    expect(result.events).toEqual(["freeze:w:7", "status", "save", "rejected:quota_exceeded"]);
  });
  it("tracks a Wiki citation that contains only its source", async () => {
    const result = await factory().runSession("wiki", "reference");
    expect(result.error).toBeNull();
    expect(result.events).toEqual(["authorize", "read", "remember:note"]);
  });
  it("requires the owner's confirmation before a withdrawal", async () => {
    const result = await factory().runSession("save", "withdraw");
    expect(result.value).toMatchObject({ status: "awaiting_owner_confirmation" });
    expect(result.events).toEqual(["freeze:w:7"]);
  });
  it("does not write through an unknown receipt or expose retired page RPC", async () => {
    const failure = await factory().runSession("save", "unavailable");
    expect(failure.error).toMatch(/result_unknown/);
    expect(failure.events).toEqual(["freeze:w:7", "status"]);
    const previous = await factory().runSession("retired", "normal");
    expect(previous.error).toMatch(/does not implement|not a function/);
    expect(previous.events).toEqual([]);
  });
});
