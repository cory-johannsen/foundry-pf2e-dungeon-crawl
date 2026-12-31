#!/usr/bin/env node
// #2474: writes a markdown index of every audio file in the installed sound
// modules, with owner-editable tags, into the gitignored local/sound-index/.
//
//   FOUNDRY_DATA_DIR=/srv/foundry/data/Data npm run sound-index [-- --module <id>]
//
// Licence: pack audio is only listed by name; no file is ever opened, and the
// index and tags never leave local/sound-index/ (never commit them).
import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_PREFIXES, AUDIO_EXT, SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { derivedMarks, makeOffered, REAL_TABLES } from "./lib/sound-derived.mjs";
import { normalizeTags, tagWarnings, renderIndex, parseIndex, mergeTags, splitMissing } from "./lib/sound-index.mjs";

const OWN_MODULE = "pf2e-dungeon-crawl";

/** Module ids scanned by default: the allowed prefixes' modules, minus this module's own folder, plus extras. */
export function defaultModules(extra = []) {
  const ids = ALLOWED_PREFIXES.map((p) => p.split("/")[1]).filter((id) => id && id !== OWN_MODULE);
  return [...new Set([...ids, ...extra])];
}

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else if (AUDIO_EXT.test(entry.name)) out.push(relative(base, full).split("\\").join("/"));
  }
  return out;
}

/** Real-fs dependencies (names only are listed; no file's contents are read except our own local/ files). */
export function nodeDeps() {
  return {
    readFile: async (p) => {
      try {
        return await readFile(p, "utf8");
      } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    writeFile: async (p, content) => {
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, content);
    },
    dirExists: async (p) => {
      try {
        return (await stat(p)).isDirectory();
      } catch {
        return false;
      }
    },
    listAudio: (dir) => walk(dir),
  };
}

function parseJsonFile(text, name) {
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${name} is not valid JSON; fix or delete it (nothing was written)`);
  }
}

/** Core run; fs is injected. Returns { warnings, problems, output, counts }. */
export async function runSoundIndex({ dataDir, outDir, modules, slotKeys = Object.keys(SLOT_DEFAULTS), readFile: read, writeFile: write, listAudio, dirExists }) {
  if (!(await dirExists(dataDir))) throw new Error(`data folder not found: ${dataDir} (set FOUNDRY_DATA_DIR)`);
  const warnings = [];
  const mdPath = join(outDir, "sound-index.md");
  const tagsPath = join(outDir, "sound-tags.json");
  // What this tool last wrote: tells a markdown edit from a json edit (both sides are editable).
  const basePath = join(outDir, ".sound-index.base.json");
  const jsonFile = parseJsonFile(await read(tagsPath), "sound-tags.json");
  // #3922: the window's export is the flat { slot: pool } map, plus an optional top-level `layers` key ({ slot: [{ pool, offsetMs, volume }] }); an export without it reads as before.
  const exported = parseJsonFile(await read(join(outDir, "sound-overrides.json")), "sound-overrides.json") ?? {};
  const { layers: exportedLayers, ...overrides } = exported && typeof exported === "object" && !Array.isArray(exported) ? exported : {};
  const layers = exportedLayers && typeof exportedLayers === "object" && !Array.isArray(exportedLayers) ? exportedLayers : {};
  // #4403: the proposer's output (derived marks only, never tags); a missing file means no marks.
  const proposalFile = parseJsonFile(await read(join(outDir, "sound-tag-proposals.json")), "sound-tag-proposals.json");
  const proposals = proposalFile && typeof proposalFile === "object" && proposalFile.packs && typeof proposalFile.packs === "object" ? proposalFile.packs : {};
  const markdown = await read(mdPath);
  const parsed = markdown == null ? { tags: {}, problems: [] } : parseIndex(markdown);
  const baseFile = parseJsonFile(await read(basePath), ".sound-index.base.json");
  const merged = mergeTags(jsonFile?.packs ?? {}, parsed.tags, baseFile?.packs);

  const packs = {};
  const onDisk = new Set();
  let files = 0;
  for (const id of modules) {
    const dir = join(dataDir, "modules", id);
    if (!(await dirExists(dir))) {
      warnings.push(`module folder not found, skipped: ${id}`);
      continue;
    }
    const folders = {};
    for (const rel of await listAudio(dir)) {
      const i = rel.lastIndexOf("/");
      (folders[i < 0 ? "." : rel.slice(0, i)] ??= []).push(rel.slice(i + 1));
      onDisk.add(`${id}/${rel}`);
      files++;
    }
    packs[id] = folders;
  }
  const { present, missing } = splitMissing(merged, onDisk);
  const allTags = new Set(Object.values(merged).flatMap((m) => Object.values(m).flat()));
  warnings.push(...tagWarnings(normalizeTags([...allTags]), slotKeys));

  await write(tagsPath, `${JSON.stringify({ version: 1, packs: merged }, null, 2)}\n`);
  await write(basePath, `${JSON.stringify({ version: 1, packs: merged })}\n`);
  const offered = makeOffered(packs);
  await write(mdPath, renderIndex({ slotKeys, packs, proposals, tags: present, overrides, missing, unparsed: parsed.problems, derive: (gamePath) => derivedMarks(gamePath, { overrides, layers, tables: { ...REAL_TABLES, offered } }) }));
  const count = (t) => Object.values(t).reduce((n, m) => n + Object.keys(m).length, 0);
  // What the CLI prints: warnings, then each unreadable line with its line number (in the file as you edited it) and hint.
  const output = [...warnings.map((w) => `warning: ${w}`), ...parsed.problems.map((p) => `sound-index.md line ${p.line}: ${p.hint ?? "could not parse"}; kept under "Unparsed lines": ${p.text}`)];
  return { warnings, problems: parsed.problems, output, counts: { modules: Object.keys(packs).length, files, tagged: count(merged), missing: count(missing) } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ROOT = new URL("..", import.meta.url).pathname;
  const extra = [];
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) if (args[i] === "--module" && args[i + 1]) extra.push(args[++i]);
  try {
    const r = await runSoundIndex({
      dataDir: process.env.FOUNDRY_DATA_DIR ?? "/srv/foundry/data/Data",
      outDir: join(ROOT, "local", "sound-index"),
      modules: defaultModules(extra),
      slotKeys: Object.keys(SLOT_DEFAULTS),
      ...nodeDeps(),
    });
    for (const line of r.output) console.warn(line);
    console.log(`Done. ${r.counts.files} files in ${r.counts.modules} modules, ${r.counts.tagged} tagged, ${r.counts.missing} missing. Output: local/sound-index/`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
