// #2728: how a source-pin test reads the combat core.
//
// scripts/dungeon-combat.mjs is being decomposed (#2388, #2728): code moves out of it into new
// scripts/combat-*.mjs modules.  A test that pins "the core calls X" by matching its text must keep
// seeing the code after it moves, without its assertion changing (a `.not` pin stays meaningful, a
// regex stays the same).  So every such test reads the core through here:
//
//   readCombatSource()        the core's text, then the text of each module in SERIES_MODULES
//   readScriptText(path, enc) readFileSync for a pin that names a path: the core's path gives the
//                             combined text, any other path is read as is
//
// Each extraction PR of the series appends its module's file name to SERIES_MODULES (below).  Tests that
// are about the core file's own structure (line counts, export fixtures, seam counts) read the core
// alone, and are named in tests/combat-source-guard.test.mjs.
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// string forms only: under the jsdom environment the global URL is not node's, and fileURLToPath rejects it
const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts");
const CORE_NAME = "dungeon-combat.mjs";
const CORE_PATH = join(SCRIPTS_DIR, CORE_NAME);

/** File names under scripts/ whose text is appended after the core's, one per extraction PR. */
export const SERIES_MODULES = Object.freeze(["combat-base-reactions.mjs", "combat-ability-reactions.mjs", "combat-spell-executors.mjs", "combat-strike-reactions.mjs", "combat-death-and-movement.mjs", "combat-strike-executors.mjs", "combat-npc-abilities.mjs", "combat-self-and-casts.mjs", "combat-agent-turn.mjs", "combat-agent-loop.mjs"]);

/**
 * The core's text followed by each listed module's text, newline-joined.  `modules` defaults to
 * SERIES_MODULES; a test may pass its own list.  An entry must be a plain file name in scripts/.
 */
export function readCombatSource(modules = SERIES_MODULES) {
  const parts = [readFileSync(CORE_PATH, "utf8")];
  for (const name of modules) {
    if (typeof name !== "string" || name !== basename(name) || name === CORE_NAME || !name.endsWith(".mjs")) {
      throw new Error(`combat-source: "${name}" is not a plain scripts/ module file name`);
    }
    parts.push(readFileSync(join(SCRIPTS_DIR, name), "utf8"));
  }
  return parts.join("\n");
}

/**
 * readFileSync(path, "utf8") for a path or file URL, except the core's own path reads the combined source.
 * The second parameter is the encoding a migrated call still passes ("utf8"); the text is always utf8.
 */
export function readScriptText(pathOrUrl, _encoding = "utf8", modules = SERIES_MODULES) {
  const path = typeof pathOrUrl === "object" && pathOrUrl?.href ? fileURLToPath(pathOrUrl.href) : resolve(String(pathOrUrl));
  return path === CORE_PATH ? readCombatSource(modules) : readFileSync(path, "utf8");
}
