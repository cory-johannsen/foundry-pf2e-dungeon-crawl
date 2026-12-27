// #3985: writes data/united-companion-we-are-one.json from the pf2e 8.7.2 pack: the We Are One feat's name, id, description hash and the two rules
// (the toggleable `we-are-one` RollOption and the Off-Guard EphemeralEffect it gates). The module copies these rules onto the united companion's
// own effect (the companion has no feat item; the Off-Guard uuid is written by id, #2088) and refuses a Beast Lord's feat whose text no longer hashes to this pin. Never hand-edit the output.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkPf2eDataDir } from "./lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { OFF_GUARD_UUID, OFF_GUARD_UUID_BY_ID } from "../scripts/feat-effect-choices.mjs";

export const FEAT_PATH = "feats/archetype/beast-lord/level-14/we-are-one.json";
export const OUT = fileURLToPath(new URL("../data/united-companion-we-are-one.json", import.meta.url));

export function buildPin(packsDir) {
  const feat = JSON.parse(readFileSync(`${packsDir}/${FEAT_PATH}`, "utf8"));
  return { name: feat.name, itemId: feat._id, descriptionHash: descriptionHash(feat.system.description.value), rules: feat.system.rules.map((r) => (r.uuid === OFF_GUARD_UUID ? { ...r, uuid: OFF_GUARD_UUID_BY_ID } : r)) }; // #2088: Foundry resolves a compendium uuid by id only
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = checkPf2eDataDir();
  if (!check.ok) throw new Error(check.reason);
  writeFileSync(OUT, `${JSON.stringify(buildPin(check.packsDir), null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}
