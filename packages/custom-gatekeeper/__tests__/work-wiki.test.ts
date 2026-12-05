/// <reference types="vite/client" />

import { RpcStub, RpcTarget } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CustomGatekeeper, GatekeeperVendor, describeCustomAccount } from "../src/custom.js";
import declaredTypes from "../src/types.d.ts?raw";

function withRollout<T>(prototype: T, enabled: boolean): T {
  return Object.assign(Object.create(prototype as object), {
    env: { CYBERNEST_01_WORK_NOTES_ENABLED: enabled ? "true" : "false" },
  });
}

describe("Work Wiki agent access", () => {
  for (const enabled of [true, false]) {
    it(`exposes only the configured agent methods when enabled=${enabled}`, async () => {
      const gate = withRollout(CustomGatekeeper.prototype, enabled);
      const vendor = withRollout(GatekeeperVendor.prototype, enabled);
      const types = await gate.getTypeScriptTypes();
      expect(await vendor.getTypeScriptTypes()).toBe(types);
      expect(types).toBe(enabled ? declaredTypes : "interface KnowledgeBase {}");
      expect(describeCustomAccount().singleton?.tsType).toBe("KnowledgeBase");
      for (const method of ["recallWorkWiki", "recordWorkNote", "workNoteStatus"]) {
        expect(types.includes(method + "(")).toBe(enabled);
      }
      expect(types).not.toMatch(/proposeArticle|proposeGold|\b(list|search|read)\(/u);
      const catalog = await gate.getAgentCatalog();
      expect(catalog.entries.map(({ id }) => id)).toEqual(enabled ? ["work-note-wiki"] : []);
      class UnusedCapability extends RpcTarget {}
      const stub = new RpcStub(new UnusedCapability());
      try {
        await expect(Reflect.apply(gate.applyAction, gate, [1, stub])).rejects.toThrow(
          /invalid_input/,
        );
        await expect(gate.addObserver("other", stub as never)).rejects.toThrow(/private/i);
        const history = await gate.getHistoricalSubresources();
        expect(history).toEqual(["private-work-notes"]);
        const observer = { id: "other", verifier: stub as never };
        await expect(gate.verifyObserverAccess([observer], history)).resolves.toEqual({
          allowedObserverIds: [],
        });
      } finally {
        stub[Symbol.dispose]();
      }
    });
  }
});
