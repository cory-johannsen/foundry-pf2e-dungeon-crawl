import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2367: the real pf2e 8.7.2 Blood Drain family, read from the pinned data checkout (tools/lib/pf2e-data-dir.mjs).
// Every item is returned in its compendium shape, `{ name, hash, actors, item }`, `item` being what the module's own
// matcher takes (`name`, `system.description.value`). One entry per distinct (name, text); `actors` lists the carriers.

/** Names of the abilities the family and its left-out neighbours go by in the packs. */
export const FAMILY_NAME_RE = /^(Blood Drain|Vitality Drain|Blood Draining Bites|Drain Water|Drain Fat|Feed on Blood|Suck Blood|Chupar)$/;
const QUICK_RE = /"name": "(Blood Drain|Vitality Drain|Blood Draining Bites|Drain Water|Drain Fat|Feed on Blood|Suck Blood|Chupar)"/;

function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}

let CACHE = null;
export function bloodDrainPackItems() {
  if (CACHE) return CACHE;
  const { packsDir } = requirePf2eDataDir();
  const byKey = new Map();
  for (const file of jsonFiles(packsDir)) {
    const text = readFileSync(file, "utf8");
    if (!QUICK_RE.test(text)) continue;
    let actor;
    try { actor = JSON.parse(text); } catch { continue; }
    for (const raw of actor.items ?? []) {
      if (!FAMILY_NAME_RE.test(raw.name ?? "")) continue;
      const html = raw.system?.description?.value ?? "";
      const hash = descriptionHash(html);
      const key = `${raw.name}|${hash}`;
      if (!byKey.has(key)) byKey.set(key, { name: raw.name, hash, actors: [], item: { type: raw.type, name: raw.name, system: structuredClone(raw.system) } });
      byKey.get(key).actors.push(actor.name);
    }
  }
  CACHE = [...byKey.values()];
  return CACHE;
}
