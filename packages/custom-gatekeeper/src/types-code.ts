import workNoteTypes from "./types.txt";

export function knowledgeBaseTypes(env: Cloudflare.Env): string {
  return env.CYBERNEST_01_WORK_NOTES_ENABLED === "true" ? workNoteTypes : "interface KnowledgeBase {}";
}
