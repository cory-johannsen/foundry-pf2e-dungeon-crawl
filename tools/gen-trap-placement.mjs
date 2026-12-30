// #4138: writes data/trap-placement.json from the pf2e 8.7.2 pack: the reviewed placement tag of every trap-tagged hazard plus the hash of its text
// (description and action texts). Hashes are computed, never typed. A trap in the pack without a tag here is an error. Never hand-edit the output.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkPf2eDataDir } from "./lib/pf2e-data-dir.mjs";
import { trapTextHash, packNameOf, rowKey } from "../scripts/trap-placement.mjs";

export const OUT = fileURLToPath(new URL("../data/trap-placement.json", import.meta.url));
/** Poisoned Dart Gallery's minimum corridor length in cells (30 ft). A default pending the live read of the routine's footprint (#4138 Task 1). */
export const GALLERY_MIN_CELLS = 6;

const door = "a door; placed on its room-side cell";
export const TAGS = {
  "Electric Latch Rune": ["door", door],
  "Hallucination Powder Trap": ["door", door],
  "Pharaoh's Ward": ["door", door],
  "Hammer Of Forbiddance": ["door", door],
  "Poisoned Lock": ["lockedDoor", "a locked door (#740 rooms)"],
  "Slamming Door": ["corridor", "a hallway"],
  "Web Lurker Noose": ["corridor", "a hallway"],
  "Poisoned Dart Gallery": ["corridor", "a long hallway; minCells is a default"],
  "Hidden Pit": ["pit", "open 2x2 floor, 2x2 token, never in a 1-wide corridor"],
  "Drowning Pit": ["pit", "open 2x2 floor, 2x2 token, never in a 1-wide corridor"],
  "Bottomless Pit": ["pit", "open 2x2 floor, 2x2 token, never in a 1-wide corridor"],
  "Lava Flume Tube": ["room", "a room, not a corridor"],
  "Vorpal Executioner": ["room", "a room; simple (corrected from the first pass)"],
  "Telekinetic Swarm Trap": ["room", "a room, not a corridor"],
  "Spinning Blade Pillar": ["room", "a room, not a corridor"],
  "Wheel Of Misery": ["room", "a room; wall-adjacent with a clear front is not enforced"],
  "Spear Launcher": ["wallAdjacent", "a cell beside a wall"],
  "Summoning Rune": ["any", "text silent on placement"],
  "Fireball Rune": ["any", "names no surface"],
  "Steam Vents": ["any", "names no wall"],
  "Scythe Blades": ["any", "names no hallway"],
  "Polymorph Trap": ["any", "text silent on placement"],
  "Planar Rift": ["any", "text silent on placement"],
  "Insistent Privacy Fence": ["never", "the module cannot place it"],
};

/** #4140: what fires each door trap (reviewed against each hazard's trigger text, pf2e 8.7.2); every trap not listed here walks. */
export const TRIGGERS = {
  "Electric Latch Rune": "open", // "A creature grasps the door latch directly or with a tool"
  "Hallucination Powder Trap": "open", // "The latch is opened or the tube is broken"
  "Pharaoh's Ward": "outsideOpen", // "The seal on the tomb is broken from the outside"
  "Poisoned Lock": "pickLock", // "A creature tries to unlock or Pick the Lock"
};

/**
 * #756: the reviewed row of every trap in an adventure pack, keyed `<pack>/<name>`: `["on", tag]` or `["off", reason]`. The row rules: automatable
 * (classifyTrap over the live shape, run offline on the verifier's read), standalone (no adventure NPC, room or quest in its text), not a name-and-level
 * duplicate of an earlier on row (pf2e.hazards first). An off row's reason says which rule failed. A trap in a pack with no entry here is written off
 * as "unreviewed": the ratchet test only needs a row, so a new pack is audited before anything is picked from it.
 */
export const ADVENTURE_ROWS = {
  "pf2e.crown-of-the-kobold-king-bestiary/Avalanche Doors": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Charge of the Spear Legion": ["off", "story-bound: its text is tied to one room's layout (a west wall of spears, the northern door)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Explosive Crystal Spheres": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Falling Debris": ["on", "room"],
  "pf2e.crown-of-the-kobold-king-bestiary/Lodestone Trap": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Loose Slab": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Pendulum Blades": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Spike Thrower": ["on", "room"],
  "pf2e.crown-of-the-kobold-king-bestiary/The Last Crucible": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Toxic Furnace": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.crown-of-the-kobold-king-bestiary/Trapped Elevator": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.fall-of-plaguestone/Falling Debris": ["off", "duplicate of the on row of the same name and level in pf2e.crown-of-the-kobold-king-bestiary; the pack is absent from the verified world"],
  "pf2e.fall-of-plaguestone/Ice Fall Trap": ["off", "the pack is absent from the verified world; not automatable"],
  "pf2e.fall-of-plaguestone/Spear Launcher": ["off", "duplicate of the on row of the same name and level in pf2e.hazards; the pack is absent from the verified world"],
  "pf2e.hellbreakers-bestiary/Blinding Spray": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.hellbreakers-bestiary/Disarming Dummy": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.hellbreakers-bestiary/Falling Crates": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.hellbreakers-bestiary/Littler Beasts": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hellbreakers-bestiary/Practice Guard's Grasp": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.hellbreakers-bestiary/Ravenous Pit": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hellbreakers-bestiary/Ritual Backlash": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hellbreakers-bestiary/Slashing Rune": ["on", "lockedDoor"],
  "pf2e.hellbreakers-bestiary/Spore Spears": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hellbreakers-bestiary/Stair Spikes": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.hells-destiny-bestiary/Animated Cage Trap": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hells-destiny-bestiary/Deadly Spinning Blade Pillar": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hells-destiny-bestiary/Force and Flame": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hells-destiny-bestiary/Guardian Guises": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hells-destiny-bestiary/Sigil of Deepest Fear": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.hells-destiny-bestiary/Visage of Asmodeus": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.hells-destiny-bestiary/Window Alarm": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Breath of Despair": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.kingmaker-bestiary/Breeg's Traps": ["off", "story-bound: a hex of one adventure's snares (hexploration activity)"],
  "pf2e.kingmaker-bestiary/Camouflaged Spiked Pit": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Collapsing Floor": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Dropping Web Trap": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Eldritch Echoes": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.kingmaker-bestiary/Explosion Bear": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Falling Portcullis": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Flooding Room": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.kingmaker-bestiary/Glyph of Warding (Kingmaker)": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Hidden Pressure Plate": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Locking Alarm": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Orb Blast Trap": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.kingmaker-bestiary/Paranoia Well": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Phantasmagoric Fog Trap": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Praise of Yog-Sothoth": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.kingmaker-bestiary/Rigged Climbing Loops": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Stygian Fires": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Teleport Trap": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Test of Agility": ["off", "story-bound: one of Kingmaker's four Test of ... hazards"],
  "pf2e.kingmaker-bestiary/Test of Endurance": ["off", "story-bound: one of Kingmaker's four Test of ... hazards"],
  "pf2e.kingmaker-bestiary/Test of Strength": ["off", "story-bound: one of Kingmaker's four Test of ... hazards"],
  "pf2e.kingmaker-bestiary/Test of Tactics": ["off", "story-bound: one of Kingmaker's four Test of ... hazards"],
  "pf2e.kingmaker-bestiary/Trapped Portcullis": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.kingmaker-bestiary/Void Pit": ["on", "pit"],
  "pf2e.night-of-the-gray-death-bestiary/Pendulum Pit": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.night-of-the-gray-death-bestiary/Planar Eviction Trap": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.pfs-introductions-bestiary/Ancient Summoning Rune": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.pfs-introductions-bestiary/Spiked Pit": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.prey-for-death-bestiary/Flensing Floor": ["off", "story-bound: one of the Prey for Death trials"],
  "pf2e.prey-for-death-bestiary/The Trial of Finality": ["off", "story-bound: one of the Prey for Death trials"],
  "pf2e.prey-for-death-bestiary/Trial of Tolerance": ["off", "story-bound: one of the Prey for Death trials"],
  "pf2e.prey-for-death-bestiary/Trial of the Gods": ["off", "story-bound: one of the Prey for Death trials"],
  "pf2e.rusthenge-bestiary/Ancient Apparatus": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.rusthenge-bestiary/Rushing Waters": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.rusthenge-bestiary/Rusted Cage Trap": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.rusthenge-bestiary/Rusted Door": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.rusthenge-bestiary/Rusty Floor Spikes": ["off", "story-bound: its text names an adventure area (C3)"],
  "pf2e.rusthenge-bestiary/Rusty Spike Launcher": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.rusthenge-bestiary/Spiky Pit Trap": ["on", "pit"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Devil's Breath": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Fires of Abraxas": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Flesh for the Hollow Star": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Fungus-Covered Sinkhole": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Lightlock": ["on", "room"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Skulls of Fear and Flame": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Sticky Greeter": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/The Three Steps": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/The Watching Lords": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.seven-dooms-for-sandpoint-bestiary/Whispers from Long Ago": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.shadows-at-sundown-bestiary/Life Draining Thunder": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.shadows-at-sundown-bestiary/Paradox Engine": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.the-enmity-cycle-bestiary/Clockwork Dancers": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.the-enmity-cycle-bestiary/Corrupted Draft": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.the-enmity-cycle-bestiary/Deadly Workshop": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.the-enmity-cycle-bestiary/Entangling Shredder Trap": ["on", "room"],
  "pf2e.the-enmity-cycle-bestiary/The Enmity Cycle": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.the-slithering-bestiary/Angazhan's Rake Trap": ["off", "story-bound: named for an adventure NPC"],
  "pf2e.the-slithering-bestiary/Fiendripping Blast Trap": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.the-slithering-bestiary/Scroll Shock Trap": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.the-slithering-bestiary/Stalker Summoning Rune": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.troubles-in-otari-bestiary/Collapsing Porch": ["off", "not automatable: the engine cannot run it (no strike or basic-save action, a non-walk-over reaction, or no parseable disable check)"],
  "pf2e.troubles-in-otari-bestiary/Magic Starknives Trap": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.troubles-in-otari-bestiary/Nightmare Terrain": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.troubles-in-otari-bestiary/Tongues of Flame": ["off", "complex: not automatable (an initiative routine the engine does not run as a walk-over trap)"],
  "pf2e.troubles-in-otari-bestiary/Viper Urn": ["on", "any"],
  "pf2e.troubles-in-otari-bestiary/Web Lurker Noose": ["off", "duplicate of the on row of the same name and level in pf2e.hazards"],
  // #4309: Blood Drain (level 6, complex; the pack keeps it in a book folder). Automatable: the entersRoom areaSave reaction (#2749, #4187) and its hazard-routines row. Standalone: its one adventure
  // reference is flavour ("A tiny spark of Nin's will ..."): Nin is a deity (deities/other-gods/nin.json), not a character the trap needs; the save, damage, disable skills and reset are in its own text.
  // Not a duplicate: no earlier Blood Drain at level 6. Trigger walk (its Drain Blood reaction fires when a living creature enters the room).
  "pf2e.shades-of-blood-bestiary/Blood Drain": ["on", "room"],
};

const REVIEWER_756 = "#756 review by the row rules: automatable, standalone, not a duplicate";

/**
 * The trap-tagged hazards of every pack. A pack's own json files are all read; a hazard in a book FOLDER of the pack (shades-of-blood-bestiary/book-3-.../) is read too but marked
 * `nested`, and buildTable keeps a nested doc only when ADVENTURE_ROWS names it (#4309): a pack's nested traps are not audited, so none enters the table by default.
 */
function trapDocs(packsDir) {
  const out = [];
  const isTrap = (doc) => doc?.type === "hazard" && (doc.system?.traits?.value ?? []).includes("trap");
  const read = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
  for (const d of readdirSync(packsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
    let entries;
    try { entries = readdirSync(`${packsDir}/${d}`, { withFileTypes: true }); } catch { continue; }
    for (const f of entries.filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => e.name).sort()) {
      const doc = read(`${packsDir}/${d}/${f}`);
      if (isTrap(doc)) out.push({ dir: d, doc, nested: false });
    }
    for (const sub of entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
      let files;
      try { files = readdirSync(`${packsDir}/${d}/${sub}`).filter((n) => n.endsWith(".json")); } catch { continue; }
      for (const f of files.sort()) {
        const doc = read(`${packsDir}/${d}/${sub}/${f}`);
        if (isTrap(doc)) out.push({ dir: d, doc, nested: true });
      }
    }
  }
  return out;
}

export function buildTable(packsDir) {
  const traps = {};
  const missing = [];
  const seenBase = new Set();
  for (const { dir, doc, nested } of trapDocs(packsDir)) {
    if (nested && !ADVENTURE_ROWS[rowKey(packNameOf(dir), doc.name)]) continue; // #4309: an unreviewed nested trap stays out of the table
    if (dir === "hazards") {
      const row = TAGS[doc.name];
      if (!row) { missing.push(doc.name); continue; }
      seenBase.add(doc.name);
      traps[doc.name] = {
        tag: row[0],
        ...(doc.name === "Poisoned Dart Gallery" ? { minCells: GALLERY_MIN_CELLS } : {}),
        trigger: TRIGGERS[doc.name] ?? "walk",
        textHash: trapTextHash(doc),
        reviewer: `#4138 specifier reading of the pack text: ${row[1]}`,
      };
      continue;
    }
    const pack = packNameOf(dir);
    const key = rowKey(pack, doc.name);
    const [status, what] = ADVENTURE_ROWS[key] ?? ["off", "unreviewed"];
    traps[key] = {
      pack,
      name: doc.name,
      tag: status === "on" ? what : "never",
      status,
      trigger: "walk",
      ...(status === "off" ? { reason: what } : {}),
      textHash: trapTextHash(doc),
      reviewer: REVIEWER_756,
    };
  }
  if (missing.length) throw new Error(`untagged pack traps: ${missing.join(", ")}`);
  for (const name of Object.keys(TAGS)) if (!seenBase.has(name)) throw new Error(`tagged trap not in the pack: ${name}`);
  for (const key of Object.keys(ADVENTURE_ROWS)) if (!traps[key]) throw new Error(`reviewed row not in the pack: ${key}`);
  return { version: 1, note: "Generated by tools/gen-trap-placement.mjs from the pf2e 8.7.2 pack. Never hand-edit.", traps };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = checkPf2eDataDir();
  if (!check.ok) throw new Error(check.reason);
  writeFileSync(OUT, `${JSON.stringify(buildTable(check.packsDir), null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}
