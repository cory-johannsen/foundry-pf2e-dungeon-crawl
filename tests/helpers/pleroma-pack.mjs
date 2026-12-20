import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2981: the real pf2e 8.7.2 Pleroma (Monster Core), read from the pinned data checkout (tools/lib/pf2e-data-dir.mjs; the same check as checkPf2eDataDir, throwing).
// `pleromaItem(name)` is the item in its compendium shape (`name`, `type`, `system`), `pleromaDoc()` the whole actor document.
let DOC = null;

export function pleromaDoc() {
  DOC ??= JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, "pathfinder-monster-core/pleroma.json"), "utf8"));
  return structuredClone(DOC);
}

export function pleromaItem(name) {
  const found = pleromaDoc().items.find((i) => i.name === name);
  if (!found) throw new Error(`the Pleroma has no ${name}`);
  return found;
}

export const hashOfItem = (item) => descriptionHash(item.system.description.value);
