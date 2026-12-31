/**
 * Audit (#4195), LOCAL ONLY: which sounds a slot can play are longer than MAX_POOL_SOUND_SECONDS, unreadable, or on both a hit and a miss list.
 *
 *   node tools/audit-sound-durations.mjs --packs <modules dir> [--module <id> --map <sound-map.json>]
 *   node tools/audit-sound-durations.mjs --packs <modules dir> --overrides     (#4282: every data/sound-overrides/<id>.json whose pack is installed)
 *   node tools/audit-sound-durations.mjs --coverage                            (#4282, npm run sounds:coverage: per project file, slots mapped; no packs needed)
 *   (the packs dir may also come from SOUND_PACKS_DIR; --overrides-dir <dir> reads the project files from another folder, for tests)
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
import { auditPools, overrideCoverage } from "./lib/sound-duration-audit.mjs";
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches } from "../scripts/sound-slots.mjs";
import { validateSoundMap, collectFiles } from "../scripts/sound-pack-maps.mjs";
import { basename } from "node:path";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OWN = "modules/pf2e-dungeon-crawl/";
const OVERRIDES_DIR = join(REPO, "data", "sound-overrides");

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

/**
 * #4282: one project override file's own slots, expanded from the packs dir (the bundled defaults are not mixed in; folders listed from
 * disk, files kept as named so a missing file is reported as unknown). `{ id, installed, slots, problems }`; a pack that is not installed
 * under `packsDir` has no slots and is not an error.
 */
export async function collectOverrideSlots({ packsDir, file }) {
  const id = basename(file).replace(/\.json$/, "");
  const slots = {};
  const problems = [];
  const installed = existsSync(join(packsDir, id));
  if (!installed) return { id, installed, slots, problems };
  const prefix = `modules/${id}/`;
  const had = ALLOWED_PREFIXES.includes(prefix);
  if (!had) ALLOWED_PREFIXES.push(prefix);
  try {
    let raw;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      return { id, installed, slots, problems: [`the file could not be read as JSON (${err?.message ?? err})`] };
    }
    const checked = validateSoundMap(raw, id);
    problems.push(...checked.problems);
    const browse = diskBrowse(packsDir);
    for (const [slot, entries] of Object.entries(checked.slots)) {
      const list = (slots[slot] ??= []);
      const add = (paths) => {
        for (const p of paths) if (!list.includes(p)) list.push(p);
      };
      for (const entry of entries) {
        if (/\.[A-Za-z0-9]{1,5}$/.test(entry)) add([entry]);
        else {
          try {
            add(await collectFiles(entry, browse));
          } catch {
            problems.push(`slot "${slot}": the folder ${entry} could not be listed; skipped`);
          }
        }
      }
    }
  } finally {
    if (!had) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(prefix), 1);
  }
  return { id, installed, slots, problems };
}

/** The project override file paths in `dir`, sorted (everything `*.json` but the index); `[]` when the folder is missing. */
function overrideFiles(dir) {
  try {
    return readdirSync(dir).filter((n) => n.endsWith(".json") && n !== "index.json").sort().map((n) => join(dir, n));
  } catch {
    return [];
  }
}

/** `path -> seconds or null`, each file's header read once (names only; nothing is played). */
export function durationReader(packsDir) {
  const cache = new Map();
  return (p) => {
    if (!cache.has(p)) {
      const file = diskPath(p, packsDir);
      cache.set(p, file && existsSync(file) ? audioDurationSeconds(file, readFileSync(file)) : null);
    }
    return cache.get(p);
  };
}

function printFindings(r, out, prefix = "") {
  for (const f of r.long) out(`${prefix}long: ${f.slot}: ${f.path} (${f.seconds.toFixed(2)} s${f.onlyChoice ? ", the only choice" : ""})`);
  for (const f of r.unknown) out(`${prefix}unknown length: ${f.slot}: ${f.path}`);
  for (const f of r.overlaps) out(`${prefix}hit and miss: ${f.path} is on hit slot ${f.hit} and miss slot ${f.miss}`);
}

/** #4282: `--coverage`: one line per project file, then the slot keys it neither maps nor lists as unmapped on purpose. */
function printCoverage(dir, out) {
  const files = overrideFiles(dir);
  if (!files.length) out("no project sound override files");
  const slotKeys = Object.keys(SLOT_DEFAULTS);
  for (const file of files) {
    let raw = null;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      /* an unreadable file maps nothing */
    }
    const c = overrideCoverage({ id: basename(file).replace(/\.json$/, ""), raw, slotKeys });
    out(`${c.id}: ${c.mapped} of ${c.total} slots mapped, ${c.unmappedOnPurpose} unmapped on purpose`);
    if (c.missing.length) out(`  not mapped and no reason: ${c.missing.join(", ")}`);
  }
}

/** #4282: `--overrides`: the duration, unknown-length and hit/miss checks over each installed pack's project file; exit 1 on any finding or file problem. */
async function auditOverrides(dir, packsDir, out) {
  const totals = { long: 0, unknown: 0, overlaps: 0, slots: 0, problems: 0 };
  const durationOf = durationReader(packsDir);
  const files = overrideFiles(dir);
  if (!files.length) out("no project sound override files");
  for (const file of files) {
    const r = await collectOverrideSlots({ packsDir, file });
    if (!r.installed) {
      out(`${r.id}: not installed under ${packsDir}; skipped`);
      continue;
    }
    for (const p of r.problems) out(`${r.id}: ${p}`);
    totals.problems += r.problems.length;
    out(`${r.id}: ${Object.keys(r.slots).length} slots audited`);
    const a = auditPools({ slots: r.slots, durationOf });
    printFindings(a, out, `${r.id}: `);
    totals.long += a.long.length;
    totals.unknown += a.unknown.length;
    totals.overlaps += a.overlaps.length;
    totals.slots += Object.keys(r.slots).length;
  }
  out(`${totals.long} long, ${totals.unknown} unknown, ${totals.overlaps} overlapping, ${totals.problems} dropped or unreadable (${totals.slots} slots)`);
  return totals.long || totals.unknown || totals.overlaps || totals.problems ? 1 : 0;
}

export async function main(argv = process.argv.slice(2), out = (s) => console.log(s)) {
  const overridesDir = resolve(argOf(argv, "--overrides-dir") ?? OVERRIDES_DIR);
  const wantCoverage = argv.includes("--coverage");
  const wantOverrides = argv.includes("--overrides");
  if (wantCoverage) {
    printCoverage(overridesDir, out);
    if (!wantOverrides) return 0;
  }
  const packsDir = argOf(argv, "--packs") ?? process.env.SOUND_PACKS_DIR;
  if (!packsDir) {
    out("usage: node tools/audit-sound-durations.mjs --packs <modules dir> [--module <id> --map <sound-map.json>] [--overrides]   |   --coverage");
    return 2;
  }
  if (wantOverrides) return auditOverrides(overridesDir, resolve(packsDir), out);
  const slots = await collectSlots({ packsDir: resolve(packsDir), moduleId: argOf(argv, "--module"), mapFile: argOf(argv, "--map") });
  const durationOf = durationReader(resolve(packsDir));
  const r = auditPools({ slots, durationOf });
  printFindings(r, out);
  out(`${r.long.length} long, ${r.unknown.length} unknown, ${r.overlaps.length} overlapping (${Object.keys(slots).length} slots)`);
  return r.long.length || r.unknown.length || r.overlaps.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
