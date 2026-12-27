import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";

// #2799: the real pf2e 8.7.2 Mandragora Swarm and Flea Swarm, read from the pinned data checkout (tools/lib/pf2e-data-dir.mjs).
// FILES: every swarm that carries an area-bite Swarming Bites row (#2993; the King of Biting Ants and the Promise of Plagues hazard are not area bites). `swarmItem(actor, name)` is the item in its compendium shape (`name`, `type`, `system`), `swarmDoc(actor)` the whole actor document.

const FILES = {
  "Abyssal Bunny Swarm": "pfs-season-4-bestiary/4-99/abyssal-bunny-swarm.json",
  "Apocalypse Ant Swarm": "strength-of-thousands-bestiary/book-6-shadows-of-the-ancients/apocalypse-ant-swarm.json",
  "Army Ant Swarm": "pathfinder-monster-core/army-ant-swarm.json",
  "Bejeweled Rat Swarm": "pfs-season-5-bestiary/5-04/bejeweled-rat-swarm.json",
  "Bhanyada Swarm": "stolen-fate-bestiary/book-1-the-choosing/bhanyada-swarm.json",
  "Bone Skipper Swarm": "agents-of-edgewatch-bestiary/book-2-sixty-feet-under/bone-skipper-swarm.json",
  "Bore Worm Swarm": "pathfinder-bestiary-3/bore-worm-swarm.json",
  "Centipede Swarm": "pathfinder-monster-core/centipede-swarm.json",
  "Cockroach Swarm": "pathfinder-monster-core-2/cockroach-swarm.json",
  "Fen Mosquito Swarm": "pathfinder-monster-core-2/fen-mosquito-swarm.json",
  "Flea Swarm": "extinction-curse-bestiary/book-1-the-show-must-go-on/flea-swarm.json",
  "Gibtas Spawn Swarm": "abomination-vaults-bestiary/book-2-hands-of-the-devil/gibtas-spawn-swarm.json",
  "Hoarding Bat Swarm": "pfs-season-5-bestiary/5-04/hoarding-bat-swarm.json",
  "Ice Worm Swarm": "pathfinder-bestiary-3/ice-worm-swarm.json",
  "Karumzek Swarm": "strength-of-thousands-bestiary/book-3-hurricanes-howl/karumzek-swarm.json",
  "Krooth Hatchlings": "pfs-season-1-bestiary/1-24/krooth-hatchlings.json",
  "Lava Worm Swarm": "pathfinder-bestiary-3/lava-worm-swarm.json",
  "Locust Swarm": "pfs-season-5-bestiary/5-19/locust-swarm.json",
  "Mage-Eater Worm Swarm": "pathfinder-bestiary-3/mage-eater-worm-swarm.json",
  "Mandragora Swarm": "kingmaker-bestiary/mandragora-swarm.json",
  "Monkey Swarm": "pathfinder-bestiary-3/monkey-swarm.json",
  "Necral Worm Swarm": "pathfinder-bestiary-3/necral-worm-swarm.json",
  "Partially Decomposed Rat Swarm": "pfs-season-7-bestiary/7-08/partially-decomposed-rat-swarm.json",
  "Rat Swarm": "pathfinder-monster-core/rat-swarm.json",
  "Ravenous Locust Swarm": "pfs-season-5-bestiary/5-19/ravenous-locust-swarm.json",
  "Riptide Octopus Swarm": "myth-speaker-bestiary/book-1-the-acropolis-pyre/riptide-octopus-swarm.json",
  "Sarcovalt Swarm": "hellbreakers-bestiary/sarcovalt-swarm.json",
  "Silverfish Swarm": "strength-of-thousands-bestiary/book-1-kindled-magic/silverfish-swarm.json",
  "Skeletal Rat Swarm": "claws-of-the-tyrant-bestiary/1-gravelands-survivors/skeletal-rat-swarm.json",
  "Skin Beetle Swarm": "gatewalkers-bestiary/book-2-they-watched-the-stars/skin-beetle-swarm.json",
  "Spider Swarm": "pathfinder-monster-core/spider-swarm.json",
  "Sportlebore Swarm": "pathfinder-monster-core-2/sportlebore-swarm.json",
  "Tern Flock": "myth-speaker-bestiary/book-1-the-acropolis-pyre/tern-flock.json",
  "Tick Swarm": "pathfinder-bestiary-2/tick-swarm.json",
  "Vibrant Pup Swarm": "howl-of-the-wild-bestiary/vibrant-pup-swarm.json",
  "Vicious Abyssal Bunny Swarm": "pfs-season-4-bestiary/4-99/vicious-abyssal-bunny-swarm.json",
  "Vicious Army Ant Swarm": "kingmaker-bestiary/vicious-army-ant-swarm.json",
  "Weak Spider Swarm": "pfs-season-1-bestiary/1-08/weak-spider-swarm.json",
  "Young Bloodseeker Swarm": "pfs-season-1-bestiary/1-02/young-bloodseeker-swarm.json",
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
