import { RpcStub, RpcTarget, WorkerEntrypoint, DurableObject } from "cloudflare:workers";
import { skipRpcValidation, validateRpc, validateStub } from "capnweb-validate";
import { boundAgentCatalog } from "@gadgets/workshop-shared/gatekeeper";
import type {
  AccountDescription,
  AgentCatalog,
  ApprovalQueue,
  Gatekeeper,
  GatekeeperConnectCallback,
  GatekeeperConnectOptions,
  GatekeeperUser,
  GatekeeperUserVerifier,
  ResourceConfiguratorFrame,
  SupportedResource,
  VendorDescription,
  ResourceDescription,
} from "@gadgets/workshop-shared/gatekeeper";
import { WORK_NOTE_TYPES_CODE } from "./types-code.js";
const CUSTOM_ICON = {
  url:
    "data:image/svg+xml," +
    encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'><path d='M32 32h192v192H32z'/></svg>",
    ),
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export const KNOWLEDGE_READ_CONTRACT = "cybernest-knowledge-read-v1" as const;
export type KnowledgeAccess = {
  /** Installation-only identity assertion. It is never part of the Agent session. */
  assertBoundTo(
    managerId: string,
  ): typeof KNOWLEDGE_READ_CONTRACT | Promise<typeof KNOWLEDGE_READ_CONTRACT>;
};
type Access = KnowledgeAccess;
export const KNOWLEDGE_BRONZE_WRITE_CONTRACT = "cybernest-knowledge-bronze-write-v2" as const;
export const KNOWLEDGE_SOURCE_READ_CONTRACT = "cybernest-knowledge-source-read-v1" as const;
export type KnowledgeBronzeWrite = {
  assertBoundTo(
    managerId: string,
  ): typeof KNOWLEDGE_BRONZE_WRITE_CONTRACT | Promise<typeof KNOWLEDGE_BRONZE_WRITE_CONTRACT>;
  saveWorkNote?(input: unknown): Promise<unknown>;
  workNoteStatus?(input: unknown): Promise<unknown>;
  openWorkNote?(input: unknown): Promise<unknown>;
  recallWorkWiki?(input: unknown): Promise<unknown>;
  verifyWorkWikiUse?(input: unknown): Promise<unknown>;
};
export type KnowledgeSourceReader = {
  assertBoundTo(
    managerId: string,
  ): typeof KNOWLEDGE_SOURCE_READ_CONTRACT | Promise<typeof KNOWLEDGE_SOURCE_READ_CONTRACT>;
  freezeWorkNote?(
    workspace: string,
    chat: number,
    draft: unknown,
  ): Promise<{
    operation: string;
    note?: string;
    baseVersion?: string | null;
    mode?: "withdraw" | "feedback";
    receipt?: { note: string; version: string; generation: number };
  }>;
  acknowledgeWorkNote?(
    workspace: string,
    chat: number,
    operation: string,
    receipt: { note: string; version: string; generation: number },
  ): Promise<void>;
};
export type KnowledgeBronzeRoles = Readonly<{
  writer: "absent" | "installed" | "incompatible";
  sourceReader: "absent" | "installed" | "incompatible";
}>;
type KnowledgeBronzeCapabilities = Readonly<{
  writer: KnowledgeBronzeWrite;
  sourceReader: KnowledgeSourceReader;
}>;
type WorkWikiUse = {
  query: { scenes: string[]; topics: string[] };
  signature: string;
  material?: {
    source: { note: string; version: string; experience: string; url: string };
    text?: string;
    section?: string;
    status?: string;
    parts?: { key: string; kind: string; actor: string; ref: string; hash?: string }[];
  };
};
async function workWikiUses(query: unknown, envelope: unknown): Promise<WorkWikiUse[]> {
  if (!rec(envelope) || envelope.ok !== true || !rec(envelope.value))
    throw err("dependency_unavailable");
  if (
    !rec(query) ||
    !Array.isArray(query.scenes) ||
    !Array.isArray(query.topics) ||
    !query.scenes.every((s) => typeof s === "string") ||
    !query.topics.every((s) => typeof s === "string")
  )
    throw err("invalid_input");
  const value = envelope.value;
  const items: unknown[] = [
    ...(value.match ? [value.match] : []),
    ...(Array.isArray(value.recent) ? value.recent : []),
  ];
  const uses: WorkWikiUse[] = [];
  for (const item of items) {
    if (!rec(item) || !rec(item.source)) throw err("integrity_failure");
    const source = item.source;
    if (
      !["note", "version", "experience", "url"].every((k) => typeof source[k] === "string") ||
      !(
        (typeof item.section === "string" && typeof item.text === "string") ||
        (item.status === "未整理" && Array.isArray(item.parts))
      )
    )
      throw err("integrity_failure");
    const material = item as NonNullable<WorkWikiUse["material"]>;
    const signature = await sha256Hex(new TextEncoder().encode(JSON.stringify(material)));
    uses.push({ query: { scenes: query.scenes, topics: query.topics }, signature, material });
  }
  return uses;
}
type KnowledgeActionQueue = ApprovalQueue & {
  getWorkspaceId(): string | Promise<string>;
  getWorkNoteChat(): number | Promise<number>;
  rememberWorkWiki(use: WorkWikiUse): void | Promise<void>;
};
type InspectableAccess = Omit<Access, "assertBoundTo"> & {
  assertBoundTo(
    managerId: string,
  ): void | typeof KNOWLEDGE_READ_CONTRACT | Promise<void | typeof KNOWLEDGE_READ_CONTRACT>;
};
export type KnowledgeAccountProps = { managerId: string };
const err = (tag: string, cause?: unknown) => {
  const error = new Error("Knowledge Base " + tag + ".");
  if (cause !== undefined) Object.defineProperty(error, "cause", { value: cause });
  return error;
};
const rec = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const prototype = Object.getPrototypeOf(v);
  return prototype === Object.prototype || prototype === null;
};
const exact = (v: Record<string, unknown>, k: readonly string[]) =>
  Object.keys(v).length === k.length && k.every((x) => Object.prototype.hasOwnProperty.call(v, x));
const sha256Hex = async (value: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
const observation = (title: string, description: string) => ({
  title,
  description,
  containsRestrictedData: true,
  ownerInvitesOnly: true,
});
export function describeCustomVendor(): VendorDescription {
  return {
    displayName: "Custom Gatekeeper",
    url: "https://github.com/cloudflare/cloudflare-os-starter",
    logo: CUSTOM_ICON,
    color: "#e8f2ff",
    tagline: "Manager knowledge available to the CloudflareOS agent",
    description:
      "A private Manager-scoped Knowledge Base exposed through the native CloudflareOS agent runtime.",
    providesAuth: false,
  };
}
export function describeCustomAccount(): AccountDescription {
  return {
    displayName: "Knowledge Base",
    avatar: CUSTOM_ICON,
    singleton: { tsType: "KnowledgeBase" },
  };
}
type WorkNoteAction = (action: "save" | "status" | "wiki", input: unknown) => Promise<unknown>;

@validateRpc()
class WorkWikiSession extends RpcTarget implements KnowledgeBase {
  #disposed = false;
  readonly #queue: RpcStub<KnowledgeActionQueue>;
  readonly #dispatch: WorkNoteAction;
  constructor(queue: RpcStub<KnowledgeActionQueue>, dispatch: WorkNoteAction) {
    super();
    this.#queue = queue;
    this.#dispatch = dispatch;
  }
  #call(action: "save" | "status" | "wiki", input: unknown) {
    if (this.#disposed) throw err("dependency_unavailable");
    return this.#dispatch(action, input);
  }
  recordWorkNote(input: unknown) {
    return this.#call("save", input);
  }
  workNoteStatus(input: unknown) {
    return this.#call("status", input);
  }
  recallWorkWiki(input: unknown) {
    return this.#call("wiki", input);
  }
  [Symbol.dispose]() {
    if (!this.#disposed) this.#queue[Symbol.dispose]?.();
    this.#disposed = true;
  }
}

type Props = KnowledgeAccountProps;
function isManagerId(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}
function legacyProps(v: unknown): boolean {
  return v === undefined || (rec(v) && Object.keys(v).length === 0);
}
function validateProps(v: unknown): Props {
  if (!rec(v) || !exact(v, ["managerId"]) || !isManagerId(v.managerId))
    throw new TypeError("Knowledge Account props must contain only a valid managerId.");
  return { managerId: v.managerId };
}

/**
 * Facet class props cannot contain capabilities on the deployed platform.
 * This namespace is Worker-private and never handed to an Agent or HTTP caller.
 */
export class KnowledgeAccountAccess extends DurableObject<Cloudflare.Env> {
  async bind(managerId: string, capability: KnowledgeAccess): Promise<void> {
    if (
      !isManagerId(managerId) ||
      !this.ctx.id.equals(this.ctx.exports.KnowledgeAccountAccess.idFromName(managerId))
    )
      throw new TypeError("Knowledge access store is bound to another Manager.");
    const contract = await validateStub<KnowledgeAccess>(capability).assertBoundTo(managerId);
    if (contract !== KNOWLEDGE_READ_CONTRACT) throw err("incompatible_reader_contract");
    const stored = await this.ctx.storage.get<KnowledgeAccess>("access");
    if (stored !== undefined) {
      const storedContract = await validateStub<InspectableAccess>(stored).assertBoundTo(managerId);
      if (storedContract !== KNOWLEDGE_READ_CONTRACT) throw err("incompatible_reader_contract");
      return;
    }
    // Serialize the check-and-first-write locally. The RPC assertions remain outside this gate.
    const racedBinding = await this.ctx.blockConcurrencyWhile(async () => {
      const current = await this.ctx.storage.get<KnowledgeAccess>("access");
      if (current !== undefined) return current;
      // Persist the native stub, not its validation Proxy.
      await this.ctx.storage.put("access", capability);
      return undefined;
    });
    if (racedBinding !== undefined) {
      const racedContract =
        await validateStub<InspectableAccess>(racedBinding).assertBoundTo(managerId);
      if (racedContract !== KNOWLEDGE_READ_CONTRACT) throw err("incompatible_reader_contract");
    }
  }

  async getAccess(): Promise<Access> {
    const access = await this.ctx.storage.get<KnowledgeAccess>("access");
    if (!access) throw new Error("Knowledge Account access is not initialized.");
    // Return the native service-binding stub; its validator proxy is local-only and cannot be
    // serialized through the Durable Object RPC boundary.
    return access;
  }

  async bindBronzeRoles(
    managerId: string,
    writer: KnowledgeBronzeWrite,
    sourceReader: KnowledgeSourceReader,
  ): Promise<void> {
    if (
      !isManagerId(managerId) ||
      !this.ctx.id.equals(this.ctx.exports.KnowledgeAccountAccess.idFromName(managerId))
    )
      throw new TypeError("Knowledge Bronze role store is bound to another Manager.");

    const writerContract =
      await validateStub<KnowledgeBronzeWrite>(writer).assertBoundTo(managerId);
    const sourceContract =
      await validateStub<KnowledgeSourceReader>(sourceReader).assertBoundTo(managerId);
    if (
      writerContract !== KNOWLEDGE_BRONZE_WRITE_CONTRACT ||
      sourceContract !== KNOWLEDGE_SOURCE_READ_CONTRACT
    )
      throw err("incompatible_bronze_role_contract");

    const currentWriter = await this.ctx.storage.get<KnowledgeBronzeWrite>("bronzeWriter");
    const currentSourceReader = await this.ctx.storage.get<KnowledgeSourceReader>("sourceReader");
    if (currentWriter !== undefined) {
      const currentContract =
        await validateStub<KnowledgeBronzeWrite>(currentWriter).assertBoundTo(managerId);
      if (currentContract !== KNOWLEDGE_BRONZE_WRITE_CONTRACT)
        throw err("incompatible_bronze_role_contract");
    }
    if (currentSourceReader !== undefined) {
      const currentContract =
        await validateStub<KnowledgeSourceReader>(currentSourceReader).assertBoundTo(managerId);
      if (currentContract !== KNOWLEDGE_SOURCE_READ_CONTRACT)
        throw err("incompatible_bronze_role_contract");
    }

    const raced = await this.ctx.blockConcurrencyWhile(async () => {
      const writerAtCommit = await this.ctx.storage.get<KnowledgeBronzeWrite>("bronzeWriter");
      const sourceReaderAtCommit =
        await this.ctx.storage.get<KnowledgeSourceReader>("sourceReader");
      // A single bounded account slot owns each role. Existing valid stubs are retained so a
      // repeated ensure does not replace a live capability underneath a session.
      if (writerAtCommit === undefined) await this.ctx.storage.put("bronzeWriter", writer);
      if (sourceReaderAtCommit === undefined)
        await this.ctx.storage.put("sourceReader", sourceReader);
      return {
        writer: writerAtCommit,
        sourceReader: sourceReaderAtCommit,
      };
    });
    // Another bind may have filled a missing slot while the candidate stubs were being checked.
    // Revalidate those winning immutable values after leaving the local gate.
    if (raced.writer !== undefined) {
      const currentContract = await validateStub<KnowledgeBronzeWrite>(raced.writer).assertBoundTo(
        managerId,
      );
      if (currentContract !== KNOWLEDGE_BRONZE_WRITE_CONTRACT)
        throw err("incompatible_bronze_role_contract");
    }
    if (raced.sourceReader !== undefined) {
      const currentContract = await validateStub<KnowledgeSourceReader>(
        raced.sourceReader,
      ).assertBoundTo(managerId);
      if (currentContract !== KNOWLEDGE_SOURCE_READ_CONTRACT)
        throw err("incompatible_bronze_role_contract");
    }
  }

  async inspectBronzeRoles(managerId: string): Promise<KnowledgeBronzeRoles> {
    if (
      !isManagerId(managerId) ||
      !this.ctx.id.equals(this.ctx.exports.KnowledgeAccountAccess.idFromName(managerId))
    )
      throw new TypeError("Knowledge Bronze role store is bound to another Manager.");
    const writer = await this.ctx.storage.get<KnowledgeBronzeWrite>("bronzeWriter");
    const sourceReader = await this.ctx.storage.get<KnowledgeSourceReader>("sourceReader");
    const [writerState, sourceReaderState] = await Promise.all([
      this.#inspectRole(writer, managerId, "writer"),
      this.#inspectRole(sourceReader, managerId, "sourceReader"),
    ]);
    return { writer: writerState, sourceReader: sourceReaderState };
  }

  async getBronzeCapabilities(managerId: string): Promise<KnowledgeBronzeCapabilities> {
    if (
      !isManagerId(managerId) ||
      !this.ctx.id.equals(this.ctx.exports.KnowledgeAccountAccess.idFromName(managerId))
    )
      throw new TypeError("Knowledge Bronze role store is bound to another Manager.");
    const writer = await this.ctx.storage.get<KnowledgeBronzeWrite>("bronzeWriter");
    const sourceReader = await this.ctx.storage.get<KnowledgeSourceReader>("sourceReader");
    if (writer === undefined || sourceReader === undefined) throw err("dependency_unavailable");
    let writerContract: string;
    let sourceContract: string;
    try {
      [writerContract, sourceContract] = await Promise.all([
        validateStub<KnowledgeBronzeWrite>(writer).assertBoundTo(managerId),
        validateStub<KnowledgeSourceReader>(sourceReader).assertBoundTo(managerId),
      ]);
    } catch (cause) {
      throw err("permission_denied", cause);
    }
    if (
      writerContract !== KNOWLEDGE_BRONZE_WRITE_CONTRACT ||
      sourceContract !== KNOWLEDGE_SOURCE_READ_CONTRACT
    )
      throw err("permission_denied");
    return { writer, sourceReader };
  }

  #assertManager(managerId: string): void {
    if (
      !isManagerId(managerId) ||
      !this.ctx.id.equals(this.ctx.exports.KnowledgeAccountAccess.idFromName(managerId))
    )
      throw new TypeError("Knowledge Bronze role store is bound to another Manager.");
  }

  async #inspectRole(
    capability: KnowledgeBronzeWrite | KnowledgeSourceReader | undefined,
    managerId: string,
    role: "writer" | "sourceReader",
  ): Promise<KnowledgeBronzeRoles["writer"]> {
    if (capability === undefined) return "absent";
    const contract =
      role === "writer"
        ? await validateStub<KnowledgeBronzeWrite>(
            capability as KnowledgeBronzeWrite,
          ).assertBoundTo(managerId)
        : await validateStub<KnowledgeSourceReader>(
            capability as KnowledgeSourceReader,
          ).assertBoundTo(managerId);
    const expected =
      role === "writer" ? KNOWLEDGE_BRONZE_WRITE_CONTRACT : KNOWLEDGE_SOURCE_READ_CONTRACT;
    return contract === expected ? "installed" : "incompatible";
  }
}

@validateRpc()
export class CustomGatekeeper
  extends DurableObject<Cloudflare.Env, Props>
  implements Gatekeeper<KnowledgeBase>
{
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    validateProps(this.ctx.props);
  }

  #accountAccess(): DurableObjectStub<KnowledgeAccountAccess> {
    const p = validateProps(this.ctx.props);
    return this.ctx.exports.KnowledgeAccountAccess.getByName(p.managerId);
  }

  async describe(): Promise<ResourceDescription> {
    return {
      url: "knowledge://current",
      title: "Knowledge Base",
      snippet: "Current long-term knowledge available to this Manager.",
      suggestedBindingName: "KNOWLEDGE",
      tsType: "KnowledgeBase",
    };
  }
  async getTypeScriptTypes(): Promise<string> {
    return this.env.CYBERNEST_01_WORK_NOTES_ENABLED === "true"
      ? WORK_NOTE_TYPES_CODE
      : "interface KnowledgeBase {}";
  }
  async getAutoApprovableActions(): Promise<[]> {
    return [];
  }
  async startSession(q: RpcStub<ApprovalQueue>) {
    const account = this.#accountAccess();
    const queue = q.dup() as RpcStub<KnowledgeActionQueue>;
    const managerId = validateProps(this.ctx.props).managerId;
    try {
      const workNotes: WorkNoteAction = async (action, input) => {
        if (this.env.CYBERNEST_01_WORK_NOTES_ENABLED !== "true")
          throw err("dependency_unavailable");
        const chat = await queue.getWorkNoteChat();
        if (action === "wiki" || action === "status") {
          await queue.authorizeObservation(
            observation(
              action === "wiki"
                ? "Read personal Wiki and recent work notes"
                : "Check work note receipt",
              action === "wiki"
                ? "Read the published section and relevant recent notes with their sources."
                : "Read the status of the requested save.",
            ),
          );
        }
        const { writer, sourceReader } = await account.getBronzeCapabilities(managerId);
        if (action === "wiki") {
          if (!writer.recallWorkWiki) throw err("dependency_unavailable");
          const result: unknown = await writer.recallWorkWiki(input);
          for (const use of await workWikiUses(input, result)) await queue.rememberWorkWiki(use);
          return result;
        }
        if (action === "status") {
          if (!writer.workNoteStatus) throw err("dependency_unavailable");
          return writer.workNoteStatus(input);
        }
        if (
          !sourceReader.freezeWorkNote ||
          !sourceReader.acknowledgeWorkNote ||
          !writer.workNoteStatus ||
          !writer.saveWorkNote
        )
          throw err("dependency_unavailable");
        const workspace = await queue.getWorkspaceId();
        const draft = await sourceReader.freezeWorkNote(workspace, chat, input);
        if (draft.mode === "withdraw" && !draft.receipt) {
          if (!draft.note || !draft.baseVersion) throw err("invalid_input");
          const params = new URLSearchParams({
            workspace,
            chat: String(chat),
            operation: draft.operation,
          });
          return {
            operation: draft.operation,
            status: "awaiting_owner_confirmation",
            url:
              "/knowledge/notes/" +
              encodeURIComponent(draft.note) +
              "/versions/" +
              encodeURIComponent(draft.baseVersion) +
              "?" +
              params.toString(),
          };
        }
        const prior: unknown = await writer.workNoteStatus({ operation: draft.operation });
        if (!rec(prior) || prior.ok !== true || !rec(prior.value)) throw err("result_unknown");
        const receipt: unknown =
          prior.value.status === "not_found" || prior.value.status === "pending"
            ? draft.receipt
              ? prior
              : await writer.saveWorkNote(draft)
            : prior;
        if (
          rec(receipt) &&
          receipt.ok === true &&
          rec(receipt.value) &&
          receipt.value.status === "saved" &&
          typeof receipt.value.note === "string" &&
          typeof receipt.value.version === "string" &&
          typeof receipt.value.generation === "number"
        ) {
          const { note, version, generation } = receipt.value;
          await sourceReader.acknowledgeWorkNote(workspace, chat, draft.operation, {
            note,
            version,
            generation,
          });
        }
        return { operation: draft.operation, receipt };
      };
      return new WorkWikiSession(queue, workNotes);
    } catch (cause) {
      try {
        queue[Symbol.dispose]?.();
      } catch {
        // Preserve the constructor failure while still attempting ownership cleanup.
      }
      throw cause;
    }
  }
  async applyAction(_actionId: number): Promise<void> {
    throw err("invalid_input");
  }
  async rejectAction(actionId: number): Promise<void> {
    if (!Number.isSafeInteger(actionId) || actionId < 0) throw err("invalid_input");
    // The OS can dismiss a pending legacy approval without dispatching a write.
  }
  async getAgentCatalog(): Promise<AgentCatalog> {
    if (this.env.CYBERNEST_01_WORK_NOTES_ENABLED === "true")
      return boundAgentCatalog([
        {
          id: "work-note-wiki",
          title: "作業メモのWiki",
          description:
            "Use recallWorkWiki for published Wiki sections and recent unintegrated notes with source links, including before the first publication. Use recordWorkNote on an explicit owner request. Check delivery with workNoteStatus.",
        },
      ]);
    return boundAgentCatalog([]);
  }
  async addObserver(_observerId: string, _user: Fetcher<GatekeeperUserVerifier>) {
    throw new Error("Knowledge Base is private to its Manager.");
  }
  async removeObserver() {}
  async revertAction() {
    throw err("invalid_input");
  }
}
@validateRpc()
export class CustomAccount extends WorkerEntrypoint<Cloudflare.Env> implements GatekeeperUser {
  async describe(): Promise<AccountDescription> {
    return describeCustomAccount();
  }

  async commitReconnect(_stageId: string): Promise<void> {
    throw new Error("Knowledge Base accounts do not have a reconnect flow.");
  }
  async inspectManagerBinding(
    managerIdValue: string,
  ): Promise<"legacy" | "bound" | "incompatible"> {
    if (!isManagerId(managerIdValue)) throw new TypeError("Manager ID must be a UUID.");
    if (legacyProps(this.ctx.props)) return "legacy";
    const previous = this.ctx.props;
    if (rec(previous) && exact(previous, ["access"]) && previous.access) {
      // The OS atomically replaces legacy accounts. Validate the old binding first.
      await validateStub<InspectableAccess>(previous.access as object).assertBoundTo(
        managerIdValue,
      );
      return "legacy";
    }
    const p = validateProps(this.ctx.props);
    if (p.managerId !== managerIdValue)
      throw new TypeError("Knowledge Account is bound to another Manager.");
    const access = await this.ctx.exports.KnowledgeAccountAccess.getByName(p.managerId).getAccess();
    const contract = await validateStub<InspectableAccess>(access as object).assertBoundTo(
      managerIdValue,
    );
    return contract === KNOWLEDGE_READ_CONTRACT ? "bound" : "incompatible";
  }
  @skipRpcValidation() async checkOwnerWorkWiki(
    managerId: string,
    use: WorkWikiUse,
  ): Promise<boolean> {
    if (validateProps(this.ctx.props).managerId !== managerId) throw err("permission_denied");
    const { writer } =
      await this.ctx.exports.KnowledgeAccountAccess.getByName(managerId).getBronzeCapabilities(
        managerId,
      );
    if (!writer.verifyWorkWikiUse) throw err("dependency_unavailable");
    const result: unknown = await writer.verifyWorkWikiUse(
      use.material ?? { signature: use.signature },
    );
    if (!rec(result) || result.ok !== true || typeof result.value !== "boolean")
      throw err("dependency_unavailable");
    return result.value;
  }

  @skipRpcValidation() async commitOwnerWithdrawal(
    managerId: string,
    draft: unknown,
    confirmed: boolean,
  ): Promise<unknown> {
    if (validateProps(this.ctx.props).managerId !== managerId) throw err("permission_denied");
    if (!rec(draft) || draft.mode !== "withdraw" || typeof draft.operation !== "string")
      throw err("invalid_input");
    const { writer } =
      await this.ctx.exports.KnowledgeAccountAccess.getByName(managerId).getBronzeCapabilities(
        managerId,
      );
    if (!writer.workNoteStatus || !writer.saveWorkNote) throw err("dependency_unavailable");
    const prior: unknown = await writer.workNoteStatus({ operation: draft.operation });
    if (!rec(prior) || prior.ok !== true || !rec(prior.value)) throw err("result_unknown");
    return confirmed === true &&
      (prior.value.status === "not_found" || prior.value.status === "pending")
      ? writer.saveWorkNote(draft)
      : prior;
  }

  @skipRpcValidation() async openOwnerWorkNote(
    managerId: string,
    note: string,
    version: string,
  ): Promise<unknown> {
    if (validateProps(this.ctx.props).managerId !== managerId) throw err("permission_denied");
    const { writer } =
      await this.ctx.exports.KnowledgeAccountAccess.getByName(managerId).getBronzeCapabilities(
        managerId,
      );
    if (!writer.openWorkNote) throw err("dependency_unavailable");
    return writer.openWorkNote({ note, version });
  }

  @skipRpcValidation() async inspectBronzeRoles(
    managerIdValue: string,
  ): Promise<KnowledgeBronzeRoles> {
    const p = validateProps(this.ctx.props);
    if (!isManagerId(managerIdValue) || p.managerId !== managerIdValue)
      throw new TypeError("Knowledge account is bound to another Manager.");
    return this.ctx.exports.KnowledgeAccountAccess.getByName(managerIdValue).inspectBronzeRoles(
      managerIdValue,
    );
  }
  @skipRpcValidation() async installBronzeRoles(
    managerIdValue: string,
    writer: KnowledgeBronzeWrite,
    sourceReader: KnowledgeSourceReader,
  ): Promise<void> {
    const p = validateProps(this.ctx.props);
    if (!isManagerId(managerIdValue) || p.managerId !== managerIdValue)
      throw new TypeError("Knowledge account is bound to another Manager.");
    const access = this.ctx.exports.KnowledgeAccountAccess.getByName(managerIdValue);
    await access.bindBronzeRoles(managerIdValue, writer, sourceReader);
  }
  async getSingletonGatekeeperClass(): Promise<DurableObjectClass<Gatekeeper<KnowledgeBase>>> {
    return this.ctx.exports.CustomGatekeeper({ props: validateProps(this.ctx.props) });
  }
  async getSupportedResources(): Promise<SupportedResource[]> {
    return [];
  }
  getGatekeeperClassFor(): never {
    throw new Error("Knowledge Base has no URL-addressed resources.");
  }
  startResourceConfigurator(): Promise<ResourceConfiguratorFrame> {
    throw new Error("Knowledge Base has no URL-addressed resources.");
  }
  async ensureResources() {
    return {};
  }
  async revoke() {}
  reconnect(): Promise<{ url: string }> {
    throw new Error("Knowledge Base has no credentials to reconnect.");
  }
  async getAuthenticatedEmail() {
    return null;
  }
  @skipRpcValidation() async getVerifier(): Promise<Fetcher<GatekeeperUserVerifier>> {
    return this.ctx.exports.CustomVerifier({});
  }
}
@validateRpc()
export class CustomVerifier
  extends WorkerEntrypoint<Cloudflare.Env>
  implements GatekeeperUserVerifier
{
  verify() {}
}
@validateRpc()
export class GatekeeperVendor extends WorkerEntrypoint<Cloudflare.Env> {
  async describe() {
    return describeCustomVendor();
  }
  @skipRpcValidation() async createManagerAccount(
    managerId: string,
    capability: KnowledgeAccess,
  ): Promise<Fetcher<GatekeeperUser>> {
    if (!isManagerId(managerId)) throw new TypeError("Manager ID must be a UUID.");
    await this.ctx.exports.KnowledgeAccountAccess.getByName(managerId).bind(managerId, capability);
    return this.ctx.exports.CustomAccount({ props: { managerId } });
  }
  connectAccount(
    _c: Fetcher<GatekeeperConnectCallback>,
    _o?: GatekeeperConnectOptions,
  ): Promise<{ url: string }> {
    throw new Error("Knowledge Base is installed by the Manager runtime and has no connect flow.");
  }
  async getSupportedResources(): Promise<SupportedResource[]> {
    return [];
  }
  async getTypeScriptTypes(): Promise<string> {
    return this.env.CYBERNEST_01_WORK_NOTES_ENABLED === "true"
      ? WORK_NOTE_TYPES_CODE
      : "interface KnowledgeBase {}";
  }
}
export type KnowledgeBase = {
  /** On the owner's explicit request to preserve this work, identify the actual directive and write a Markdown note. Quoted dialogue, drafts and requests to edit an asset do not authorize recording. Ask if the intended scope is unclear. Every substantive passage maps to its original message or immutable artifact. Attribute decisions and reasons to the person who actually said them, including AI proposals and unknown reasons. Offsets use JavaScript string indices. For a fact observed in an image, quote the observation and cite the same immutable attachment and rectangle, using integer edges from 0 to 10000 on each axis. */
  recordWorkNote(input: {
    instructionSequence: number;
    directive: string;
    messageSequences: number[];
    markdown: string;
    experiences: {
      ref: string;
      parts: {
        key: string;
        kind: "condition" | "decision" | "reason" | "exception" | "fact" | "proposal" | "unknown";
        actor: "user" | "assistant" | "artifact" | "unknown";
        text: string;
        search: string;
        start: number;
        end: number;
        choice?: {
          subject: string;
          action: string;
          polarity: "positive" | "negative";
          value: string;
        };
        sources: (
          | { kind: "message"; ref: string; start: number; end: number }
          | {
              kind: "artifact";
              ref: string;
              version: string;
              location: string;
              region?: { left: number; top: number; right: number; bottom: number };
              start: number;
              end: number;
            }
          | {
              kind: "wiki";
              ref: string;
              section: string;
              dependencies: { note: string; version: string }[];
              quote?: { note: string; version: string; experience: string; hash: string };
            }
          | {
              kind: "recent";
              ref: string;
              note: string;
              version: string;
              experience: string;
              part: string;
            }
        )[];
      }[];
      scenes: { term: string; partKeys: string[] }[];
      topics: { term: string; partKeys: string[] }[];
    }[];
    attachmentSelectors?: {
      sequence: number;
      id: string;
      version: string;
      location: string;
      region?: { left: number; top: number; right: number; bottom: number };
      observation?: string;
    }[];
    mode?: "withdraw" | "feedback";
    review?: { section: string; generation: number };
    correction?: { note: string; baseVersion: string };
    separate?: boolean;
  }): Promise<unknown>;
  /** Read a prior operation status after reconnecting. */
  workNoteStatus(input: { operation: string }): Promise<unknown>;
  /** Use the published section and recent notes grounded in the current scene and topic. */
  recallWorkWiki(input: { scenes: string[]; topics: string[] }): Promise<unknown>;
};
