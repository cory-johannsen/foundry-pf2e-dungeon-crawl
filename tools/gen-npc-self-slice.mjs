/**
 * #3225: regenerates tests/fixtures/npc-self-ability-slice.json, the data-driven coverage slice of the NPC
 * self-buff / self-heal parser (#934): every active (1-3 action or free) NPC action of the pf2e bestiary packs
 * that carries a system.selfEffect, links an effect item in its text, or has a healing enricher, deduplicated
 * by (name, description).
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/gen-npc-self-slice.mjs [--report]
 *
 * The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs). Nothing under it is written. The slice is
 * in the compiled (live) shape: links are `@UUID[Compendium.pf2e.<pack>.Item.<id>]{<name>}`. The git checkout's
 * JSON source carries the name form (`...Item.<name>`), which the build compiles to ids; this tool does the same
 * for the links it meets, and a live install (LevelDB, ids already) passes through unchanged.
 *
 * The committed file is the tool's base: a row whose (name, description) is unchanged keeps its attribution
 * (which actor stands for a deduplicated text), its hand-reviewed `expected` snapshot (the parser family
 * tests/npc-self-parse-coverage.test.mjs checks it against) and its `rules` field (carried only by the rage rows
 * the rage tests read); a new row gets `expected: null` and a changed one is reported, for review. With
 * --report the tool prints those lists. tests/gen-npc-self-slice.test.mjs keeps the file equal to a regeneration.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve as resolvePath, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { readPackDocs, walkJson } from "./lib/pf2e-pack-docs.mjs";

export const SLICE_SOURCE =
  "pf2e system 8.7.2 compiled packs (every *-bestiary pack, pathfinder-monster-core(-2), pathfinder-npc-core, npc-gallery), active (1-3 action / free) NPC actions with a system.selfEffect, a linked effect item in their text, or a healing enricher; deduplicated by (name, description)";

const CORE_PACKS = new Set(["pathfinder-monster-core", "pathfinder-monster-core-2", "pathfinder-npc-core", "npc-gallery"]);
/**
 * The actors whose actions the slice holds: npc, and hazard (the vocabulary builders serve both, #1966: a crowd, a
 * haunt or a ship is a hazard in pf2e 8.7.2 and was an npc in 8.5.0). Characters (Amiri, Ekundayo) are player
 * sheets in 8.7.2 and get no NPC turn. Amiri's Rage row (8.5.0 npc) is dropped on purpose and stays dropped: do not
 * widen this set to characters (dispatcher ruling on #3225).
 */
export const SLICE_ACTOR_TYPES = new Set(["npc", "hazard"]);
const SLICE_URL = new URL("../tests/fixtures/npc-self-ability-slice.json", import.meta.url);

/** Pack directories the slice reads: every *-bestiary pack (the numbered ones too) and the three core packs. */
export const isSlicePack = (name) => /-bestiary(-\d+)?$/.test(name) || CORE_PACKS.has(name);

/** An action an NPC takes on its turn: 1-3 actions or a free action (not passive, not a reaction). */
export function isActiveAction(item) {
  if (item?.type !== "action") return false;
  const kind = item.system?.actionType?.value;
  const n = item.system?.actions?.value;
  return (kind === "action" && (n === 1 || n === 2 || n === 3)) || kind === "free";
}

const EFFECT_LINK = /@UUID\[Compendium\.pf2e\.[a-z-]*effects\./;
const HEALING = /\[healing\]/;

/** A system.selfEffect, a linked effect item in the text, or a healing enricher. */
export function selectsSelf(item) {
  const description = item?.system?.description?.value ?? "";
  return !!item?.system?.selfEffect || EFFECT_LINK.test(description) || HEALING.test(description);
}

const ID = /^[A-Za-z0-9]{16}$/;
/**
 * `resolve(uuid)` -> { uuid, name } for a name-form compendium uuid, or null. A link that is already an id, or
 * that `resolve` cannot place, is left as it is. A link without a label gets the target's name as its label
 * (what the pf2e build does).
 */
export function convertLinks(html, resolve) {
  if (!resolve || typeof html !== "string") return html;
  return html.replace(/@UUID\[([^\]]+)\](\{[^}]*\})?/g, (all, uuid, label) => {
    const hit = resolveName(uuid, resolve);
    return hit ? `@UUID[${hit.uuid}]${label ?? `{${hit.name}}`}` : all;
  });
}

function resolveName(uuid, resolve) {
  const m = /^Compendium\.pf2e\.[^.]+\.\w+\.([^.]+)$/.exec(uuid);
  if (!m || ID.test(m[1].split("#")[0])) return null;
  return resolve(uuid);
}

const collator = new Intl.Collator("en");
const packFile = (pack) => `${pack}.db`; // the committed order is that of the pack files: "-2" sorts before the bare name
const byPackThenName = (a, b) => {
  const pa = packFile(a.pack);
  const pb = packFile(b.pack);
  if (pa !== pb) return pa < pb ? -1 : 1;
  return collator.compare(`${a.actor}|${a.name}`, `${b.actor}|${b.name}`);
};
const keyOf = (name, description) => `${name}\u0000${description}`;

function shapeItem(item, resolve, withRules) {
  const s = item.system;
  const selfEffect = s.selfEffect ? { ...s.selfEffect, ...(s.selfEffect.uuid ? { uuid: resolveName(s.selfEffect.uuid, resolve ?? (() => null))?.uuid ?? s.selfEffect.uuid } : {}) } : null;
  const system = {
    actionType: s.actionType,
    actions: s.actions,
    traits: { value: [...(s.traits?.value ?? [])] },
    frequency: s.frequency ?? null,
    selfEffect,
    description: { value: convertLinks(s.description?.value ?? "", resolve) },
  };
  if (withRules) system.rules = s.rules ?? [];
  return { type: item.type, name: item.name, system };
}

/**
 * Pure core. `candidates`: [{ pack, actor, item }] (raw pack docs). `base`: the previous slice ({ entries }).
 * Returns { source, entries, report: { kept, added, dropped, changed, moved } }; `moved` lists a kept text whose
 * actor no longer carries it (another actor with the identical text stands in).
 */
export function buildSlice(candidates, base, { resolve = null } = {}) {
  const groups = new Map();
  for (const c of candidates) {
    if (!isActiveAction(c.item) || !selectsSelf(c.item)) continue;
    const description = convertLinks(c.item.system.description?.value ?? "", resolve);
    const key = keyOf(c.item.name, description);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const order = (a, b) => byPackThenName({ pack: a.pack, actor: a.actor, name: a.item.name }, { pack: b.pack, actor: b.actor, name: b.item.name }) || (a.item._id < b.item._id ? -1 : a.item._id > b.item._id ? 1 : 0);
  for (const list of groups.values()) list.sort(order);

  const baseRows = (base?.entries ?? []).map((row) => ({ row, key: keyOf(row.name, convertLinks(row.item?.system?.description?.value ?? "", resolve)), used: false }));
  const baseByKey = new Map(baseRows.map((b) => [b.key, b]));
  const picks = [];
  const pending = [];
  for (const [key, list] of groups) {
    const hit = baseByKey.get(key);
    if (hit && !hit.used) {
      hit.used = true;
      const keep = list.find((c) => c.pack === hit.row.pack && c.actor === hit.row.actor) ?? list[0];
      picks.push({ cand: keep, expected: hit.row.expected ?? null, withRules: hit.row.item?.system?.rules !== undefined, kind: "kept", old: hit.row });
    } else pending.push([key, list]);
  }
  const report = { kept: picks.length, added: [], dropped: [], changed: [], moved: [] };
  for (const [, list] of pending) {
    const twin = baseRows.find((b) => !b.used && list.some((c) => c.pack === b.row.pack && c.actor === b.row.actor && c.item.name === b.row.name));
    if (twin) {
      twin.used = true;
      const keep = list.find((c) => c.pack === twin.row.pack && c.actor === twin.row.actor);
      picks.push({ cand: keep, expected: null, withRules: twin.row.item?.system?.rules !== undefined, kind: "changed", old: twin.row });
    } else picks.push({ cand: list[0], expected: null, withRules: false, kind: "added" });
  }
  const entries = picks.map((p) => ({
    pack: p.cand.pack,
    actor: p.cand.actor,
    name: p.cand.item.name,
    item: shapeItem(p.cand.item, resolve, p.withRules),
    expected: p.expected,
    kind: p.kind,
    old: p.old,
  }));
  entries.sort((a, b) => byPackThenName(a, b) || (a.item.system.description.value < b.item.system.description.value ? -1 : 1));
  for (const e of entries) {
    if (e.kind === "added") report.added.push({ pack: e.pack, actor: e.actor, name: e.name });
    if (e.kind === "kept" && (e.old.pack !== e.pack || e.old.actor !== e.actor)) report.moved.push({ name: e.name, from: `${e.old.pack} | ${e.old.actor}`, to: `${e.pack} | ${e.actor}`, expected: e.expected });
    if (e.kind === "changed") report.changed.push({ pack: e.pack, actor: e.actor, name: e.name, was: e.old.item?.system?.description?.value, now: e.item.system.description.value, expected: e.old.expected ?? null });
  }
  for (const b of baseRows) if (!b.used) report.dropped.push({ pack: b.row.pack, actor: b.row.actor, name: b.row.name, expected: b.row.expected ?? null });
  return { source: SLICE_SOURCE, entries: entries.map(({ kind, old, ...e }) => e), report };
}

/** The committed layout: a two-key object, one entry per line. */
export function renderSlice(slice) {
  return `{\n "source": ${JSON.stringify(slice.source)},\n "entries": [\n${slice.entries.map((e) => `  ${JSON.stringify(e)}`).join(",\n")}\n ]\n}\n`;
}

/** name -> id lookups over the checkout's JSON packs, built per pack on first use. */
function makeResolver(packsDir) {
  const root = dirname(dirname(packsDir));
  let declared = new Map();
  try {
    declared = new Map(JSON.parse(readFileSync(join(root, "system.pf2e.json"), "utf8")).packs.map((p) => [p.name, p.path.split("/").pop()]));
  } catch {
    /* a live install: ids already */
  }
  const index = new Map();
  const idsOf = (pack) => {
    if (!index.has(pack)) {
      const dir = join(packsDir, declared.get(pack) ?? pack);
      const ids = new Map();
      if (existsSync(dir) && statSync(dir).isDirectory()) for (const d of walkJson(dir)) if (typeof d.name === "string" && d._id && !ids.has(d.name)) ids.set(d.name, d._id);
      index.set(pack, ids);
    }
    return index.get(pack);
  };
  return (uuid) => {
    const m = /^Compendium\.pf2e\.([^.]+)\.(\w+)\.([^.]+)$/.exec(uuid);
    if (!m) return null;
    const [, pack, type, rest] = m;
    const [name, ...fragment] = rest.split("#");
    const id = idsOf(pack).get(name);
    return id ? { uuid: `Compendium.pf2e.${pack}.${type}.${id}${fragment.length ? `#${fragment.join("#")}` : ""}`, name } : null;
  };
}

/** Every active action of every NPC of the slice packs, plus the link resolver for the same data directory. */
export async function loadCandidates(packsDir, scratchDir) {
  const candidates = [];
  const packs = readdirSync(packsDir).filter((n) => isSlicePack(n) && statSync(join(packsDir, n)).isDirectory());
  for (const pack of packs) {
    for (const actor of await readPackDocs(packsDir, pack, { scratchDir })) {
      if (!SLICE_ACTOR_TYPES.has(actor.type)) continue;
      for (const item of actor.items ?? []) if (isActiveAction(item)) candidates.push({ pack, actor: actor.name, item });
    }
  }
  return { candidates, resolve: makeResolver(packsDir) };
}

async function main() {
  const packsDir = pf2eDataDirOrExit();
  const scratch = mkdtempSync(join(tmpdir(), "self-slice-"));
  try {
    const { candidates, resolve } = await loadCandidates(packsDir, scratch);
    const base = JSON.parse(readFileSync(SLICE_URL, "utf8"));
    const slice = buildSlice(candidates, base, { resolve });
    writeFileSync(SLICE_URL, renderSlice(slice));
    const { report } = slice;
    console.log(`rows ${slice.entries.length}: kept ${report.kept}, changed ${report.changed.length}, added ${report.added.length}, dropped ${report.dropped.length}`);
    if (process.argv.includes("--report")) {
      for (const r of report.changed) console.log(`CHANGED ${r.pack} | ${r.actor} | ${r.name} | was expected ${r.expected}`);
      for (const r of report.added) console.log(`ADDED ${r.pack} | ${r.actor} | ${r.name}`);
      for (const r of report.moved) console.log(`MOVED ${r.name} | ${r.from} -> ${r.to} | expected ${r.expected}`);
      for (const r of report.dropped) console.log(`DROPPED ${r.pack} | ${r.actor} | ${r.name} | was expected ${r.expected}`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
