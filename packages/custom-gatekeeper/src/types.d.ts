type NoteRegion = { left: number; top: number; right: number; bottom: number };

type NoteSource =
  | { kind: "message"; ref: string; start: number; end: number }
  | { kind: "artifact"; ref: string; version: string; location: string; region?: NoteRegion; start: number; end: number }
  | {
      kind: "wiki";
      ref: string;
      section: string;
      dependencies: { note: string; version: string }[];
      quote?: { note: string; version: string; experience: string; hash: string };
    }
  | { kind: "recent"; ref: string; note: string; version: string; experience: string; part: string };

type NoteElement = {
  key: string;
  kind: "condition" | "decision" | "reason" | "exception" | "fact" | "proposal" | "unknown";
  actor: "user" | "assistant" | "artifact" | "unknown";
  text: string;
  search: string;
  start: number;
  end: number;
  sources: NoteSource[];
  choice?: { subject: string; action: string; polarity: "positive" | "negative"; value: string };
};

type NoteProposal = {
  instructionSequence: number;
  directive: string;
  messageSequences: number[];
  markdown: string;
  experiences: {
    ref: string;
    parts: NoteElement[];
    scenes: { term: string; partKeys: string[] }[];
    topics: { term: string; partKeys: string[] }[];
  }[];
  attachmentSelectors?: {
    sequence: number;
    id: string;
    version: string;
    location: string;
    region?: NoteRegion;
    observation?: string;
  }[];
  correction?: { note: string; baseVersion: string };
  mode?: "feedback" | "withdraw";
  review?: { section: string; generation: number };
  separate?: boolean;
};

type NoteResult<T> = { ok: true; value: T } | { ok: false; code: string };
type NoteReceipt = {
  status: "saved" | "pending" | "not_found" | "conflict" | "integrity_error";
  note?: string;
  version?: string;
  generation?: number;
  wiki?: string;
};

type WikiSource = { note: string; version: string; experience: string; url: string };
type WikiRecall = {
  match: { text?: string; section: string; generation: number; source: WikiSource } | null;
  recent: {
    status: "未整理";
    text?: string;
    source: WikiSource;
    parts: { key: string; kind: string; actor: string; ref: string; hash?: string }[];
  }[];
  state: { wiki: "ready" | "unavailable"; recent: "ready" | "partial" | "unavailable" };
  generation: number;
  revision: string;
  pending: boolean;
};

/** The current Manager's private work notes and Wiki. */
export interface KnowledgeBase {
  /**
   * Save Markdown only on the owner's explicit, unquoted instruction. Quoted dialogue, drafts, and
   * requests to edit an asset do not authorize recording. Ask if the intended scope is unclear.
   * Cite the original message or immutable artifact for each substantive passage. Attribute decisions
   * and reasons to the actual speaker. Identify AI proposals and leave unknown reasons unattributed.
   * Use JavaScript string indices for offsets. Cite an image observation with its immutable attachment
   * and rectangle, using integer edges from 0 to 10000 on each axis.
   */
  recordWorkNote(input: NoteProposal): Promise<
    | { operation: string; receipt: NoteResult<NoteReceipt> }
    | { operation: string; status: "awaiting_owner_confirmation"; url: string }
  >;

  /** Read a prior operation's receipt after reconnecting. */
  workNoteStatus(input: { operation: string }): Promise<NoteResult<NoteReceipt>>;

  /**
   * Read the published section and recent notes for the current scene and topic. Use recent notes even
   * when match is null. Preserve conditions and attribution. Pass the source URL to the owner.
   * A long Wiki passage may yield only its source. When quoting a recent part, cite its original
   * note, version, experience, part key and ref.
   */
  recallWorkWiki(input: { scenes: string[]; topics: string[] }): Promise<NoteResult<WikiRecall>>;
}
