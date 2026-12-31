#!/usr/bin/env node
// #4403: proposes slot tags for a sound pack from its folder names, into the gitignored local/sound-index/.
//
//   npm run sounds:propose -- --module <id>                    write local/sound-index/sound-tag-proposals.json
//   npm run sounds:propose -- --accept <id> [--slot <slotKey>]  copy that pack's proposals into the owner's tags (adds only)
//
// Only `--accept` ever writes sound-tags.json, and it only adds tags: an existing tag is never removed, replaced or reordered.
// Licence: names are only listed; no file is opened. The proposals and the tags never leave local/ (never commit them).
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { PACK_TABLES } from "./lib/sound-proposal-tables.mjs";
import { proposePack } from "./lib/sound-proposals.mjs";
import { nodeDeps, defaultModules } from "./sound-index.mjs";

const PROPOSALS = "sound-tag-proposals.json";

function parseJson(text, name) {
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${name} is not valid JSON; fix or delete it (nothing was written)`);
  }
}

const sortedKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/** Core proposer run; fs is injected. Returns { output, counts }. Writes only <outDir>/sound-tag-proposals.json. */
export async function runProposer({ dataDir, outDir, modules, tables = PACK_TABLES, slotKeys = Object.keys(SLOT_DEFAULTS), readFile: read, writeFile: write, listAudio, dirExists }) {
  if (!(await dirExists(dataDir))) throw new Error(`data folder not found: ${dataDir} (set FOUNDRY_DATA_DIR)`);
  const path = join(outDir, PROPOSALS);
  const existing = parseJson(await read(path), PROPOSALS)?.packs ?? {};
  const packs = { ...existing };
  const output = [];
  const counts = { packs: 0, files: 0, proposed: 0 };
  for (const id of modules) {
    const table = tables?.[id];
    if (!table) {
      output.push(`no folder table for ${id}; nothing proposed`);
      continue;
    }
    const dir = join(dataDir, "modules", id);
    if (!(await dirExists(dir))) {
      output.push(`module folder not found, skipped: ${id}`);
      continue;
    }
    const folders = {};
    for (const rel of await listAudio(dir)) {
      const i = rel.lastIndexOf("/");
      (folders[i < 0 ? "." : rel.slice(0, i)] ??= []).push(rel.slice(i + 1));
    }
    const { proposals, report } = proposePack({ id, folders, table, slotKeys });
    packs[id] = proposals;
    counts.packs++;
    counts.files += report.files;
    counts.proposed += report.proposed;
    const none = report.slotsWithNone.length ? report.slotsWithNone.join(", ") : "none";
    output.push(`${id}: ${report.files} files, ${report.proposed} proposed, ${report.untouched} untouched, slots with no proposal: ${none}`);
  }
  const sorted = Object.fromEntries(Object.keys(packs).sort().map((id) => [id, sortedKeys(packs[id])]));
  await write(path, `${JSON.stringify({ version: 1, packs: sorted }, null, 2)}\n`);
  return { output, counts };
}

/** `--accept`: adds one pack's proposals (one slot when `slot` is given) to the owner's tags. Only adds. Returns { output, added }. */
export async function runAccept({ outDir, pack, slot, slotKeys = Object.keys(SLOT_DEFAULTS), readFile: read, writeFile: write }) {
  if (slot !== undefined && !slotKeys.includes(slot)) throw new Error(`unknown slot "${slot}"`);
  const proposed = parseJson(await read(join(outDir, PROPOSALS)), PROPOSALS)?.packs?.[pack];
  if (!proposed || !Object.keys(proposed).length) throw new Error(`no proposals for ${pack}; run sounds:propose first`);
  const tagsPath = join(outDir, "sound-tags.json");
  const file = parseJson(await read(tagsPath), "sound-tags.json") ?? { version: 1, packs: {} };
  const packTags = { ...(file.packs?.[pack] ?? {}) };
  let added = 0;
  for (const rel of Object.keys(proposed).sort()) {
    const current = Array.isArray(packTags[rel]) ? packTags[rel] : [];
    const fresh = proposed[rel].filter((s) => (slot === undefined || s === slot) && !current.includes(s));
    if (!fresh.length) continue;
    packTags[rel] = [...current, ...[...new Set(fresh)].sort()];
    added += fresh.length;
  }
  if (added) await write(tagsPath, `${JSON.stringify({ ...file, version: file.version ?? 1, packs: { ...file.packs, [pack]: packTags } }, null, 2)}\n`);
  return { output: [`${pack}: ${added} tag${added === 1 ? "" : "s"} added${slot ? ` (slot ${slot})` : ""}`], added };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ROOT = new URL("..", import.meta.url).pathname;
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const outDir = join(ROOT, "local", "sound-index");
  try {
    if (args.includes("--accept")) {
      const pack = value("--accept");
      if (!pack || pack.startsWith("--")) throw new Error("usage: --accept <pack> [--slot <slotKey>]");
      const r = await runAccept({ outDir, pack, slot: value("--slot"), ...nodeDeps() });
      for (const line of r.output) console.log(line);
    } else {
      const extra = [];
      for (let i = 0; i < args.length; i++) if (args[i] === "--module" && args[i + 1]) extra.push(args[++i]);
      const r = await runProposer({ dataDir: process.env.FOUNDRY_DATA_DIR ?? "/srv/foundry/data/Data", outDir, modules: extra.length ? extra : defaultModules(), ...nodeDeps() });
      for (const line of r.output) console.log(line);
      console.log(`Done. Proposals for ${r.counts.packs} pack(s): ${r.counts.proposed} of ${r.counts.files} files. Output: local/sound-index/${PROPOSALS}`);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
