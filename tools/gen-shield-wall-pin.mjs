// #3983: writes data/shield-wall-pin.json from the pf2e 8.7.2 pack: the Shield Wall feat's name, id and description hash. The module offers the reaction
// only for a feat whose text hashes to this pin (a drifted text is ignored and the GM told once). Never hand-edit the output.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkPf2eDataDir } from "./lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

export const FEAT_PATH = "feats/class/shared-class-feats/level-6/shield-wall.json";
export const OUT = fileURLToPath(new URL("../data/shield-wall-pin.json", import.meta.url));

export function buildPin(packsDir) {
  const feat = JSON.parse(readFileSync(`${packsDir}/${FEAT_PATH}`, "utf8"));
  return { name: feat.name, itemId: feat._id, descriptionHash: descriptionHash(feat.system.description.value) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = checkPf2eDataDir();
  if (!check.ok) throw new Error(check.reason);
  writeFileSync(OUT, `${JSON.stringify(buildPin(check.packsDir), null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}
