import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2738: every `Attach` item (name "Attach") of an NPC whose melee Strike carries the `attach` attack effect, from the pinned data checkout.
// One row per distinct text: `{ name, hash, actors, item }`.
function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}

let CACHE = null;
export function attachPackItems() {
  if (CACHE) return CACHE;
  const { packsDir } = requirePf2eDataDir();
  const byHash = new Map();
  for (const file of jsonFiles(packsDir)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes('"attach"')) continue;
    let actor;
    try { actor = JSON.parse(text); } catch { continue; }
    if (actor.type !== "npc") continue;
    const hasStrike = (actor.items ?? []).some((i) => i.type === "melee" && (i.system?.attackEffects?.value ?? []).includes("attach"));
    if (!hasStrike) continue;
    for (const raw of actor.items ?? []) {
      if (raw.name !== "Attach") continue;
      const hash = descriptionHash(raw.system?.description?.value ?? "");
      if (!byHash.has(hash)) byHash.set(hash, { name: raw.name, hash, actors: [], item: { type: raw.type, name: raw.name, system: structuredClone(raw.system) } });
      byHash.get(hash).actors.push(actor.name);
    }
  }
  CACHE = [...byHash.values()];
  return CACHE;
}
