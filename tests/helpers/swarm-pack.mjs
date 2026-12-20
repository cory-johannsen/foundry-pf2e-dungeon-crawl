import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2799: the real pf2e 8.7.2 Mandragora Swarm and Flea Swarm, read from the pinned data checkout (tools/lib/pf2e-data-dir.mjs).
// `swarmItem(actor, name)` is the item in its compendium shape (`name`, `type`, `system`), `swarmDoc(actor)` the whole actor document.

const FILES = {
  "Mandragora Swarm": "kingmaker-bestiary/mandragora-swarm.json",
  "Flea Swarm": "extinction-curse-bestiary/book-1-the-show-must-go-on/flea-swarm.json",
};
const DOCS = new Map();

export function swarmDoc(actor) {
  if (!DOCS.has(actor)) DOCS.set(actor, JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, FILES[actor]), "utf8")));
  return structuredClone(DOCS.get(actor));
}

export function swarmItem(actor, name) {
  const found = swarmDoc(actor).items.find((i) => i.name === name);
  if (!found) throw new Error(`${actor} has no ${name}`);
  return found;
}

export const hashOfItem = (item) => descriptionHash(item.system.description.value);
