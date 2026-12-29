/**
 * Export (#4174): this module's sound slot keys as JSON for the sounds repository's coverage test.
 *
 *   node tools/export-sound-slots.mjs > slot-list.json
 *
 * Prints `{ "version": 1, "slots": ["<slotKey>", ...] }` (sorted). Keys only: no path, no file name, so the output is safe to copy to another repository.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";

export const slotList = () => Object.keys(SLOT_DEFAULTS).sort();

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({ version: 1, slots: slotList() }, null, 2));
}
