#!/usr/bin/env node
// #4403: exports the owner's tags for ONE sound pack into the project override file `data/sound-overrides/<id>.json`, behind the gate in
// tools/lib/sound-override-export.mjs (4 s cap against the installed audio, hit/miss, slot keys). Writes nothing when the gate refuses.
//
//   npm run sounds:export -- --module <id> [--packs <modules dir>]
//
// The modules dir is --packs, else SOUND_PACKS_DIR, else <FOUNDRY_DATA_DIR or /srv/foundry/data/Data>/modules. Lengths come from file headers only:
// no audio is played, decoded or copied. The owner's tags are read from local/sound-index/sound-tags.json and never written.
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { nodeDeps } from "./sound-index.mjs";
import { durationReader } from "./audit-sound-durations.mjs";
import { buildOverrideFile } from "./lib/sound-override-export.mjs";

const SAFE_ID = /^[A-Za-z0-9._-]+$/;

/** Core run; fs is injected. Returns { output, written }; throws when the tags cannot be read. */
export async function runExport({ id, packsDir, tagsPath, overridesDir, slotKeys = Object.keys(SLOT_DEFAULTS), durationOf = durationReader(packsDir), readFile: read, writeFile: write }) {
  if (!SAFE_ID.test(id ?? "") || id === "." || id === "..") throw new Error(`${JSON.stringify(id)} is not a safe module id`);
  const text = await read(tagsPath);
  if (text == null) throw new Error(`no tags file at ${tagsPath}; run npm run sound-index and tag or accept first`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${tagsPath} is not valid JSON; fix or delete it (nothing was written)`);
  }
  const tags = parsed?.packs?.[id] ?? {};
  if (!Object.keys(tags).length) return { output: [`no tags for ${id}; nothing exported`], written: false };
  const { file, problems, coverage } = buildOverrideFile({ id, tags, slotKeys, durationOf });
  if (problems.length) return { output: [...problems.map((p) => `refused: ${p}`), `${id}: ${problems.length} problem${problems.length === 1 ? "" : "s"}; nothing written`], written: false };
  const indexPath = join(overridesDir, "index.json");
  const index = JSON.parse((await read(indexPath)) ?? '{ "version": 1, "modules": [] }');
  const modules = [...new Set([...(index.modules ?? []), id])].sort();
  await write(join(overridesDir, `${id}.json`), `${JSON.stringify(file, null, 2)}\n`);
  await write(indexPath, `${JSON.stringify({ ...index, modules })}\n`.replace(/^\{"version":1,"modules":(.*)\}\n$/, (_m, list) => `{ "version": 1, "modules": ${list} }\n`));
  return { output: [`${id}: ${coverage.mapped} of ${coverage.total} slots mapped, ${coverage.unmappedOnPurpose} unmapped`], written: true };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ROOT = new URL("..", import.meta.url).pathname;
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const id = value("--module");
  const packsDir = resolve(value("--packs") ?? process.env.SOUND_PACKS_DIR ?? join(process.env.FOUNDRY_DATA_DIR ?? "/srv/foundry/data/Data", "modules"));
  try {
    if (!id) throw new Error("usage: node tools/export-sound-overrides.mjs --module <id> [--packs <modules dir>]");
    const r = await runExport({
      id,
      packsDir,
      tagsPath: value("--tags") ?? join(ROOT, "local", "sound-index", "sound-tags.json"),
      overridesDir: value("--overrides-dir") ?? join(ROOT, "data", "sound-overrides"),
      ...nodeDeps(),
    });
    for (const line of r.output) console.log(line);
    process.exit(r.written ? 0 : 1);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
