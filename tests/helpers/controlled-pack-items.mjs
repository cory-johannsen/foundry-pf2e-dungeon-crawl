// #3290: the real Dominate spell and the real Exscinder item, read from the pinned pf2e 8.7.2 packs (tools/lib/pf2e-data-dir.mjs),
// so the pinned hashes are checked against the real text, never a hand-written copy.
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

const read = (rel) => JSON.parse(readFileSync(`${requirePf2eDataDir().packsDir}/${rel}`, "utf8"));
export const realDominate = () => read("spells/spells/rank-6/dominate.json");
export const realExscinder = () => read("pathfinder-monster-core-2/exscinder.json");
export const realCensoriousLash = () => structuredClone(realExscinder().items.find((i) => i.name === "Censorious Lash"));
