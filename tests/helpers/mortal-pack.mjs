import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2372: the real pf2e 8.7.2 Imperfect Automaton "Mortal Reflection" and the system's own "Effect: Mortal Reflection", read from the pinned
// data checkout (tools/lib/pf2e-data-dir.mjs). Compendium shape; the tests add the live-only fields (id, uuid, traits Set, toObject, toMessage).

export const MORTAL_HASH = "02feeedad03c79";
export const MORTAL_EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.vUFIbQ74jz22rOXw";

const readPack = (rel) => JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, rel), "utf8"));

/** The real Mortal Reflection action item and the actor that carries it. */
export function realMortalReflection() {
  const actor = readPack("lost-omens-bestiary/monsters-of-myth/imperfect-automaton.json");
  const raw = actor.items.find((i) => i.name === "Mortal Reflection");
  if (!raw) throw new Error("the packs have no Mortal Reflection on the Imperfect Automaton");
  const html = raw.system?.description?.value ?? "";
  return { actor: actor.name, level: actor.system?.details?.level?.value, hash: descriptionHash(html), item: { type: raw.type, name: raw.name, system: structuredClone(raw.system) } };
}

/** The system's own Effect: Mortal Reflection, compendium shape (what `fromUuid(MORTAL_EFFECT_UUID).toObject()` returns). */
export function realMortalEffect() {
  return readPack("bestiary-effects/effect-mortal-reflection.json");
}

/** The LIVE-processed form of the action item (as the world serves it; tests/fixtures/npc-self-ability-slice.json). */
export function liveFormMortalReflection() {
  const line = readFileSync(new URL("../fixtures/npc-self-ability-slice.json", import.meta.url), "utf8").split("\n").find((l) => l.includes('"name":"Mortal Reflection"'));
  if (!line) throw new Error("the slice fixture has no Mortal Reflection");
  const row = JSON.parse(line.trim().replace(/,$/, ""));
  return { type: row.item.type, name: row.item.name, system: structuredClone(row.item.system) };
}
