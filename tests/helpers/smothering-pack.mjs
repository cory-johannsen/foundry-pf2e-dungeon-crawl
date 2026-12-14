import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2371: the real pf2e 8.7.2 Omox Slime Pool "Smothering Grasp" and the system's own "Effect: Remaining Air", read from the pinned data
// checkout (tools/lib/pf2e-data-dir.mjs). Compendium shape; the tests add the live-only fields (id, uuid, slug, toMessage).

export const SMOTHERING_HASH = "17e8dc22e85cf2";

const readPack = (rel) => JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, rel), "utf8"));

/** The real Smothering Grasp action item and the actor that carries it (name and level). */
export function realSmotheringGrasp() {
  const actor = readPack("battlecry-bestiary/omox-slime-pool.json");
  const raw = actor.items.find((i) => i.name === "Smothering Grasp");
  if (!raw) throw new Error("the packs have no Smothering Grasp on the Omox Slime Pool");
  const html = raw.system?.description?.value ?? "";
  return { actor: actor.name, level: actor.system?.details?.level?.value, hash: descriptionHash(html), item: { type: raw.type, name: raw.name, system: structuredClone(raw.system) } };
}

/** The system's own Effect: Remaining Air as a document-like pack entry (what `createRemainingAir` reads from `game.packs`). */
export function remainingAirPack() {
  const raw = readPack("other-effects/effect-remaining-air.json");
  return {
    index: { find: (fn) => [{ _id: raw._id, name: raw.name }].find(fn) },
    getDocument: async () => ({ toObject: () => structuredClone(raw) }),
  };
}
