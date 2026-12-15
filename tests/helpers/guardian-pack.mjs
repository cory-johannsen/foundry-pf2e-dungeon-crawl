// #2360: the three bonded guardians as the pf2e 8.7.2 pack ships them (HP, AC, saves, the Bond entries), read through the
// shared pf2e data checkout check. Tests using it skip when the checkout is absent or at another version.
import { readFileSync } from "node:fs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

export const havePack = checkPf2eDataDir().ok;
const { packsDir } = resolvePf2eDataDir();
const FILES = {
  Chakanaj: "night-of-the-gray-death-bestiary/chakanaj.json",
  "Tattoo Guardian": "pathfinder-bestiary-3/tattoo-guardian.json",
  "Thorn Guardian": "strength-of-thousands-bestiary/book-6-shadows-of-the-ancients/thorn-guardian.json",
};
export const GUARDIAN_NAMES = Object.keys(FILES);

/** `{ name, ac, hp, saves: { fortitude, reflex, will }, bond: <the Bond with ... item>, text: <its plain description> }`. */
export function packGuardian(name) {
  const json = JSON.parse(readFileSync(`${packsDir}/${FILES[name]}`, "utf8"));
  const s = json.system;
  const bond = json.items.find((i) => /^Bond with (Host|Ward)$/.test(i.name));
  return {
    name, json, ac: s.attributes.ac.value, hp: s.attributes.hp.max,
    saves: { fortitude: s.saves.fortitude.value, reflex: s.saves.reflex.value, will: s.saves.will.value },
    bond, text: bond.system.description.value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
  };
}
