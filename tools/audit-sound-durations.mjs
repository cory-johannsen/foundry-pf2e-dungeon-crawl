/**
 * Audit (#4195), LOCAL ONLY: which sounds a slot can play are longer than MAX_POOL_SOUND_SECONDS, unreadable, or on both a hit and a miss list.
 *
 *   node tools/audit-sound-durations.mjs --packs <modules dir> [--module <id> --map <sound-map.json>]
 *   (the packs dir may also come from SOUND_PACKS_DIR)
 *
 * <modules dir> holds one folder per installed module (the game's `modules/<id>/`). It reads the bundled default pools (this repository's
 * assets), the shortlist folders that are installed, and the optional sound map of one module. Lengths come from the file headers only
 * (tools/lib/audio-duration.mjs); nothing is played or decoded. File names are printed to the console only: this tool writes no file,
 * so a real library's names never reach the repository. Exit 1 when anything is long, unreadable or overlapping.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { audioDurationSeconds } from "./lib/audio-duration.mjs";
import { auditPools } from "./lib/sound-duration-audit.mjs";
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches } from "../scripts/sound-slots.mjs";
import { validateSoundMap, collectFiles } from "../scripts/sound-pack-maps.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OWN = "modules/pf2e-dungeon-crawl/";

function argOf(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** The disk path of a game path: this module's own files come from the repository, any other module from `<packs>/<id>/...`. */
export function diskPath(gamePath, packsDir) {
  const p = gamePath.replace(/%20/g, " ");
  if (p.startsWith(OWN)) return join(REPO, p.slice(OWN.length));
  if (p.startsWith("modules/")) return join(packsDir, p.slice("modules/".length));
  return null;
}

/** `{ files, dirs }` of a game folder from disk (the same shape the preview picker's browse returns). */
export function diskBrowse(packsDir) {
  return async (folder) => {
    const dir = diskPath(folder, packsDir);
    if (!dir || !existsSync(dir)) throw new Error("not installed");
    const files = [];
    const dirs = [];
    for (const name of readdirSync(dir)) (statSync(join(dir, name)).isDirectory() ? dirs : files).push(`${folder}/${name}`);
    return { files, dirs };
  };
}

export async function collectSlots({ packsDir, moduleId, mapFile }) {
  const slots = {};
  const add = (slot, paths) => {
    const list = (slots[slot] ??= []);
    for (const p of paths) if (!list.includes(p)) list.push(p);
  };
  for (const [slot, pool] of Object.entries(SLOT_DEFAULTS)) add(slot, pool);
  const browse = diskBrowse(packsDir);
  for (const [slot, folders] of Object.entries(SHORTLIST)) {
    for (const folder of folders) {
      try {
        add(slot, (await collectFiles(folder, browse)).filter((p) => shortlistFileMatches(slot, p)));
      } catch {
        /* that folder is not installed here */
      }
    }
  }
  if (moduleId && mapFile) {
    const prefix = `modules/${moduleId}/`;
    if (!ALLOWED_PREFIXES.includes(prefix)) ALLOWED_PREFIXES.push(prefix);
    const checked = validateSoundMap(JSON.parse(readFileSync(mapFile, "utf8")), moduleId);
    for (const [slot, entries] of Object.entries(checked.slots)) {
      for (const entry of entries) {
        if (/\.[A-Za-z0-9]{1,5}$/.test(entry)) add(slot, [entry]);
        else {
          try {
            add(slot, await collectFiles(entry, browse));
          } catch {
            /* a folder that cannot be listed is skipped */
          }
        }
      }
    }
  }
  return slots;
}

export async function main(argv = process.argv.slice(2), out = (s) => console.log(s)) {
  const packsDir = argOf(argv, "--packs") ?? process.env.SOUND_PACKS_DIR;
  if (!packsDir) {
    out("usage: node tools/audit-sound-durations.mjs --packs <modules dir> [--module <id> --map <sound-map.json>]");
    return 2;
  }
  const slots = await collectSlots({ packsDir: resolve(packsDir), moduleId: argOf(argv, "--module"), mapFile: argOf(argv, "--map") });
  const cache = new Map();
  const durationOf = (p) => {
    if (!cache.has(p)) {
      const file = diskPath(p, resolve(packsDir));
      cache.set(p, file && existsSync(file) ? audioDurationSeconds(file, readFileSync(file)) : null);
    }
    return cache.get(p);
  };
  const r = auditPools({ slots, durationOf });
  for (const f of r.long) out(`long: ${f.slot}: ${f.path} (${f.seconds.toFixed(2)} s${f.onlyChoice ? ", the only choice" : ""})`);
  for (const f of r.unknown) out(`unknown length: ${f.slot}: ${f.path}`);
  for (const f of r.overlaps) out(`hit and miss: ${f.path} is on hit slot ${f.hit} and miss slot ${f.miss}`);
  out(`${r.long.length} long, ${r.unknown.length} unknown, ${r.overlaps.length} overlapping (${Object.keys(slots).length} slots)`);
  return r.long.length || r.unknown.length || r.overlaps.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
