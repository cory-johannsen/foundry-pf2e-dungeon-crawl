// #4026: writes data/shield-cantrip-pin.json from the pf2e 8.7.2 pack: the Shield cantrip's name, id and description hash. The module casts the spell for the AI only
// when its text hashes to this pin (a drifted text is ignored). Never hand-edit the output.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkPf2eDataDir } from "./lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

export const SPELL_PATH = "spells/spells/cantrip/shield.json";
export const OUT = fileURLToPath(new URL("../data/shield-cantrip-pin.json", import.meta.url));

export function buildPin(packsDir) {
  const spell = JSON.parse(readFileSync(`${packsDir}/${SPELL_PATH}`, "utf8"));
  return { name: spell.name, itemId: spell._id, descriptionHash: descriptionHash(spell.system.description.value) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = checkPf2eDataDir();
  if (!check.ok) throw new Error(check.reason);
  writeFileSync(OUT, `${JSON.stringify(buildPin(check.packsDir), null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}
