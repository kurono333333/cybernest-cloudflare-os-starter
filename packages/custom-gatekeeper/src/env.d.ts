declare namespace Cloudflare {
  interface Env {
    CUSTOM_NAME: string;
    CUSTOM_MESSAGE: string;
    CYBERNEST_01_WORK_NOTES_ENABLED?: string;
  }

  interface GlobalProps {
    mainModule: typeof import("./index.js");
    durableNamespaces: "CustomGatekeeper" | "KnowledgeAccountAccess";
  }
}

declare module "*.txt" {
  const text: string;
  export default text;
}
