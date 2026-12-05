import { DurableObject, RpcStub, RpcTarget, WorkerEntrypoint } from "cloudflare:workers";
import {
  CustomAccount,
  CustomGatekeeper,
  GatekeeperVendor,
  KnowledgeAccountAccess,
} from "../src/custom.js";
import type {
  KnowledgeAccess,
  KnowledgeBase,
  KnowledgeBronzeWrite,
  KnowledgeSourceReader,
} from "../src/custom.js";

export { default } from "../src/index.js";
export {
  CustomAccount,
  CustomGatekeeper,
  GatekeeperVendor,
  KnowledgeAccountAccess,
  CustomVerifier,
} from "../src/custom.js";

const MANAGER_ID = "44444444-4444-4444-8444-444444444444";
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
type AssertMode = "wrong_manager" | "rpc_failure";
type AccessProps = {
  managerId: string;
  token?: string;
  bindDelayMs?: number;
  assertMode?: AssertMode;
  d04ReaderMode?: boolean;
};
export class TestKnowledgeAccess extends WorkerEntrypoint<Cloudflare.Env, AccessProps> {
  async managerIdForTest() {
    return this.ctx.props.managerId;
  }
  async tokenForTest() {
    return this.ctx.props.token ?? "";
  }
  async assertBoundTo(managerId: string): Promise<"cybernest-knowledge-read-v1"> {
    const props = this.ctx.props;
    if (props.bindDelayMs) await new Promise((resolve) => setTimeout(resolve, props.bindDelayMs));
    if (props.assertMode === "rpc_failure") throw new Error("fixture capability RPC failure");
    if (props.assertMode === "wrong_manager" || managerId !== props.managerId)
      throw new Error("fixture capability is bound to another Manager");
    return "cybernest-knowledge-read-v1";
  }
}

type Scenario =
  | "normal"
  | "denied"
  | "quota"
  | "reference"
  | "bad-wiki"
  | "saved"
  | "pending"
  | "unavailable"
  | "withdraw"
  | "lost-reply"
  | "foreign";
type RoleProps = {
  managerId: string;
  token: string;
  role: "writer" | "source";
  scenario: Scenario;
};
const events = new Map<string, string[]>();
const readings = new Map<string, boolean>();
const source = {
  note: "note",
  version: "v1",
  experience: "decision",
  url: "/knowledge/notes/note/versions/v1",
};
const receipt = {
  ok: true,
  value: { status: "saved", note: "note", version: "v1", generation: 1 },
};
export class TestWorkRole extends WorkerEntrypoint<Cloudflare.Env, RoleProps> {
  async assertBoundTo(managerId: string) {
    if (managerId !== this.ctx.props.managerId) throw new Error("role belongs to another Manager");
    return this.ctx.props.role === "writer"
      ? "cybernest-knowledge-bronze-write-v2"
      : "cybernest-knowledge-source-read-v1";
  }
  async recallWorkWiki() {
    events.get(this.ctx.props.token)?.push("read");
    if (this.ctx.props.scenario === "bad-wiki")
      return { ok: true, value: { match: { section: "bad", text: "private", source: {} } } };
    return {
      ok: true,
      value: {
        match: { section: "editing", ...(this.ctx.props.scenario === "reference" ? {} : {text: "grounded passage"}), generation: 1, source },
        recent: [],
      },
    };
  }
  async workNoteStatus() {
    const { token, scenario } = this.ctx.props;
    events.get(token)?.push("status");
    if (scenario === "unavailable") return { ok: false, code: "dependency_unavailable" };
    return scenario === "saved" || readings.get(token)
      ? receipt
      : { ok: true, value: { status: scenario === "pending" ? "pending" : "not_found" } };
  }
  async saveWorkNote() {
    const { token, scenario } = this.ctx.props;
    events.get(token)?.push("save");
    if (scenario === "quota") return {ok: false, code: "quota_exceeded"};
    readings.set(token, true);
    if (scenario === "lost-reply") throw new Error("acknowledgement interrupted");
    return receipt;
  }
  async freezeWorkNote(workspace: string, chat: number) {
    const { token, scenario } = this.ctx.props;
    events.get(token)?.push("freeze:" + workspace + ":" + chat);
    return scenario === "withdraw"
      ? { mode: "withdraw", note: "note", baseVersion: "v1", operation: "fixture-op" }
      : { operation: "fixture-op", note: "note", version: "v1" };
  }
  async acknowledgeWorkNote(workspace: string, chat: number, operation: string, outcome: {failure?: string}) {
    if (outcome.failure) { events.get(this.ctx.props.token)?.push("rejected:" + outcome.failure); return; }
    events.get(this.ctx.props.token)?.push("ack:" + workspace + ":" + chat + ":" + operation);
  }
  async verifyWorkWikiUse() {
    return { ok: true, value: true };
  }
  async openWorkNote() {
    return receipt;
  }
}
class Queue extends RpcTarget {
  constructor(
    private readonly token: string,
    private readonly deny: boolean,
  ) {
    super();
  }
  async getWorkspaceId() {
    return "w";
  }
  async getWorkNoteChat() {
    return 7;
  }
  async authorizeObservation(description: {
    containsRestrictedData: boolean;
    ownerInvitesOnly: boolean;
  }) {
    if (!description.containsRestrictedData || !description.ownerInvitesOnly)
      throw new Error("private observation required");
    events.get(this.token)?.push("authorize");
    if (this.deny) throw new Error("fixture observation denied");
  }
  async rememberWorkWiki(use: { material?: { source?: { note: string } } }) {
    events.get(this.token)?.push("remember:" + use.material?.source?.note);
  }
}

type Exports = {
  TestKnowledgeAccess(o: { props: AccessProps }): Fetcher<TestKnowledgeAccess>;
  TestWorkRole(o: { props: RoleProps }): Fetcher<TestWorkRole>;
  GatekeeperVendor(o: object): Fetcher<GatekeeperVendor>;
  CustomAccount(o: { props: unknown }): Fetcher<CustomAccount>;
  CustomGatekeeper(o: { props: unknown }): DurableObjectClass<CustomGatekeeper>;
  KnowledgeAccountAccess: DurableObjectNamespace<KnowledgeAccountAccess>;
};

export class InspectableCustomGatekeeper extends CustomGatekeeper {}
export class TestGatekeeperFactory extends DurableObject {
  #exports() {
    return this.ctx.exports as unknown as Exports;
  }
  #facet(props: unknown) {
    const cls = this.#exports().CustomGatekeeper({ props });
    const id = crypto.randomUUID();
    return this.ctx.facets.get(id, () => ({
      class: cls,
      id,
    })) as unknown as DurableObjectStub<CustomGatekeeper>;
  }
  async runMalformedSession() {
    try {
      await this.#facet({ managerId: MANAGER_ID, unexpected: true }).describe();
      return { error: null };
    } catch (cause) {
      return { error: messageOf(cause) };
    }
  }
  async runConcurrentAccountBinding(): Promise<{
    bindResults: Array<"fulfilled" | "rejected">;
    firstStored: string;
    afterRebind: string;
    foreignError: string | null;
    afterForeign: string;
  }> {
    const workerExports = this.#exports();
    const managerId = crypto.randomUUID();
    const firstToken = "parallel-bind-first";
    const secondToken = "parallel-bind-second";
    const first = workerExports.TestKnowledgeAccess({
      props: { managerId, token: firstToken, bindDelayMs: 15, d04ReaderMode: true },
    });
    const second = workerExports.TestKnowledgeAccess({
      props: { managerId, token: secondToken, bindDelayMs: 15, d04ReaderMode: true },
    });
    const store = workerExports.KnowledgeAccountAccess.getByName(managerId);
    const results = await Promise.allSettled([
      store.bind(managerId, first),
      store.bind(managerId, second),
    ]);
    const storedToken = async (): Promise<string> => {
      const capability = (await store.getAccess()) as unknown as {
        tokenForTest(): Promise<string>;
      };
      return capability.tokenForTest();
    };
    const firstStored = await storedToken();
    const laterCapability = firstStored === firstToken ? second : first;
    await store.bind(managerId, laterCapability);
    const afterRebind = await storedToken();

    const foreign = workerExports.TestKnowledgeAccess({
      props: {
        managerId: crypto.randomUUID(),
        token: "parallel-bind-foreign",
        d04ReaderMode: true,
      },
    });
    let foreignError: string | null = null;
    try {
      await store.bind(managerId, foreign);
    } catch (cause) {
      foreignError = messageOf(cause);
    }
    const afterForeign = await storedToken();
    return {
      bindResults: results.map((result) => result.status),
      firstStored,
      afterRebind,
      foreignError,
      afterForeign,
    };
  }

  async runAccountError(
    options: {
      requestedManagerId?: string;
      capabilityManagerId?: string;
      assertMode?: AssertMode;
      extraProps?: boolean;
    } = {},
  ): Promise<string | null> {
    const workerExports = this.#exports();
    const access = workerExports.TestKnowledgeAccess({
      props: {
        managerId: options.capabilityManagerId ?? MANAGER_ID,
        assertMode: options.assertMode,
      },
    });
    const capability = options.extraProps ? { access, unexpected: true } : access;
    try {
      if (options.extraProps) {
        const account = workerExports.CustomAccount({ props: capability });
        await account.inspectManagerBinding(MANAGER_ID);
        return null;
      }
      const vendor = workerExports.GatekeeperVendor({});
      await vendor.createManagerAccount(
        options.requestedManagerId ?? MANAGER_ID,
        capability as KnowledgeAccess,
      );
      return null;
    } catch (cause) {
      return messageOf(cause);
    }
  }

  async runLegacyAccount(): Promise<{ binding: string | null; error: string | null }> {
    const account = this.#exports().CustomAccount({ props: undefined });
    try {
      return { binding: await account.inspectManagerBinding(MANAGER_ID), error: null };
    } catch (cause) {
      return { binding: null, error: messageOf(cause) };
    }
  }

  async runSession(action: "wiki" | "status" | "save" | "retired", scenario: Scenario) {
    const managerId = crypto.randomUUID(),
      token = crypto.randomUUID();
    const report: string[] = [];
    events.set(token, report);
    const ex = this.#exports();
    const marker = ex.TestKnowledgeAccess({ props: { managerId, token } });
    const account = await ex.GatekeeperVendor({}).createManagerAccount(managerId, marker);
    const store = ex.KnowledgeAccountAccess.getByName(managerId);
    const role = (kind: "writer" | "source", manager: string) =>
      ex.TestWorkRole({ props: { managerId: manager, role: kind, token, scenario } });
    let session: (KnowledgeBase & Disposable) | undefined;
    const queue = new RpcStub(new Queue(token, scenario === "denied"));
    let value: unknown = null,
      error: string | null = null;
    try {
      await store.bindBronzeRoles(
        managerId,
        role(
          "writer",
          scenario === "foreign" ? crypto.randomUUID() : managerId,
        ) as unknown as KnowledgeBronzeWrite,
        role("source", managerId) as unknown as KnowledgeSourceReader,
      );
      const gate = this.#facet({ managerId });
      session = (await gate.startSession(
        queue as unknown as Parameters<typeof gate.startSession>[0],
      )) as unknown as KnowledgeBase & Disposable;
      const draft = {
        instructionSequence: 1,
        directive: "残して",
        messageSequences: [1],
        markdown: "作業の記録",
        experiences: [],
      };
      if (action === "wiki")
        value = await session.recallWorkWiki({ scenes: ["editing"], topics: ["notes"] });
      else if (action === "status")
        value = await session.workNoteStatus({ operation: "fixture-op" });
      else if (action === "retired")
        value = await Reflect.apply(Reflect.get(session, "read"), session, [{ path: "index.md" }]);
      else if (scenario === "lost-reply") {
        try {
          await session.recordWorkNote(draft);
        } catch (cause) {
          report.push(
            messageOf(cause).includes("interrupted") ? "interrupted" : "unexpected failure",
          );
        }
        value = await session.recordWorkNote(draft);
      } else value = await session.recordWorkNote(draft);
    } catch (cause) {
      error = messageOf(cause);
    } finally {
      session?.[Symbol.dispose]();
      queue[Symbol.dispose]();
      account[Symbol.dispose]();
      events.delete(token);
      readings.delete(token);
    }
    return { events: report, value, error };
  }
}
