import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2792-#2795: the real pf2e 8.7.2 Blood Draw / Drain Dreams / Devour / Taste Blood actions from the pinned data checkout (tools/lib/pf2e-data-dir.mjs),
// in the compendium shape `{ name, hash, actors, item }`. One entry per distinct (name, text); `actors` lists the carriers.
export const NAMES = ["Blood Draw", "Drain Dreams", "Devour", "Taste Blood"];
const QUICK_RE = /"name": "(Blood Draw|Drain Dreams|Devour|Taste Blood)"/;

function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}

let CACHE = null;
export function lastStrikePackItems() {
  if (CACHE) return CACHE;
  const { packsDir } = requirePf2eDataDir();
  const byKey = new Map();
  for (const file of jsonFiles(packsDir)) {
    const text = readFileSync(file, "utf8");
    if (!QUICK_RE.test(text)) continue;
    let actor;
    try { actor = JSON.parse(text); } catch { continue; }
    for (const raw of actor.items ?? []) {
      if (!NAMES.includes(raw.name) || raw.type !== "action") continue;
      const hash = descriptionHash(raw.system?.description?.value ?? "");
      const key = `${raw.name}|${hash}`;
      if (!byKey.has(key)) byKey.set(key, { name: raw.name, hash, actors: [], item: { type: raw.type, name: raw.name, system: structuredClone(raw.system) } });
      byKey.get(key).actors.push(actor.name);
    }
  }
  CACHE = [...byKey.values()];
  return CACHE;
}
