import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2369: the real pf2e 8.7.2 "Drain Blood" items, read from the pinned data checkout (tools/lib/pf2e-data-dir.mjs). Every item is
// returned in its compendium shape, `{ name, hash, actors, item }`; `item` is what the module's own matcher takes plus the fields the
// live action item carries (`type`, `system.actionType`, `system.actions`).

export const HASHES = Object.freeze({
  sabosan: "17edea0b78f75a",
  drainberry: "1d1da8f4c97465",
  strangleroot: "025b9ec18a45ea",
  fulthrethu: "1e297d16a0cbb3",
  anophilex: "051f09d7bd1bcf",
});

function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}

let CACHE = null;
/** Every distinct Drain Blood item in the packs, keyed by (name, text). */
export function drainBloodPackItems() {
  if (CACHE) return CACHE;
  const { packsDir } = requirePf2eDataDir();
  const byKey = new Map();
  for (const file of jsonFiles(packsDir)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes('"name": "Drain Blood"')) continue;
    let actor;
    try { actor = JSON.parse(text); } catch { continue; }
    for (const raw of actor.items ?? []) {
      if (raw.name !== "Drain Blood") continue;
      const hash = descriptionHash(raw.system?.description?.value ?? "");
      const key = `${raw.name}|${hash}`;
      if (!byKey.has(key)) byKey.set(key, { name: raw.name, hash, actors: [], item: { type: raw.type, name: raw.name, system: structuredClone(raw.system) } });
      byKey.get(key).actors.push(actor.name);
    }
  }
  CACHE = [...byKey.values()];
  return CACHE;
}

/** The real pack item for `hash`; throws when the pinned data has no such item. */
export function realDrainBlood(hash) {
  const r = drainBloodPackItems().find((x) => x.hash === hash);
  if (!r) throw new Error(`the packs have no Drain Blood with hash ${hash}`);
  return r;
}
