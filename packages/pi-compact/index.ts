import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createCodexCompactExtension } from "./src/codex-compact.ts";

export default function compact(pi: ExtensionAPI) {
  return createCodexCompactExtension()(pi);
}
