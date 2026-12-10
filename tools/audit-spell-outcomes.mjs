#!/usr/bin/env node
/**
 * #1105: audits the NPC abilities that "take the effects of" a spell or act
 * "as if affected by" one, OUTSIDE random tables (Draxie Dust's own table is
 * the feature itself and goes through npc-random-table.mjs). Each hit is
 * classified with the real resolver (resolveSpellOutcome) over the spell's
 * real text: `via` "spell" (the module's grammar reads its failure degree),
 * "reviewed" (a reviewed equivalent), or "none" with the blocker.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-spell-outcomes.mjs [--write]
 *
 * The data directory must be pf2e 8.7.2 (default ~/pf2e-data/packs/pf2e, or
 * PF2E_DATA_PACKS_DIR); the tool prints the version read and exits on a
 * mismatch. PF2E_DATA_ALLOW_VERSION=<x> deliberately accepts version <x>
 * (#1909, tools/lib/pf2e-data-dir.mjs).
 *
 * Reads the JSON source packs (the NPC bestiaries and the `spells` pack). With
 * --write it writes tests/fixtures/npc-spell-outcome-audit.json (no
 * timestamps: a re-run is byte-identical); without it, prints the rows.
 * The ratchet (MIN_RESOLVED in tests/audit-spell-outcomes.test.mjs) never drops.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import { loadSpellEquivalents, resolveSpellOutcome, spellSlugOf } from "../scripts/npc-spell-outcome.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

const UUID = String.raw`@UUID\[[^\]]*spells-srd\.Item\.([^\]]+)\](?:\{[^}]*\})?`;
const RANK = String.raw`(?:\d+(?:st|nd|rd|th)-rank\s+)?`;
/** "takes the effects of (a hit from) (a|the) [rank] <@UUID spell | Name spell>" */
const TAKES_RE = new RegExp(String.raw`takes?\s+the\s+effects?\s+of\s+(?:a\s+hit\s+from\s+)?(?:an?\s+|the\s+)?${RANK}(?:spell\s+)?(?:${UUID}|([A-Z][A-Za-z'’-]*(?:\s+[A-Za-z'’-]+){0,3}?)\s+spell\b)`, "g");
/** "as if affected by (the) (spell) <@UUID spell>" */
const ASIF_RE = new RegExp(String.raw`as\s+if\s+affected\s+by\s+(?:the\s+)?(?:spell\s+)?(?:${UUID}|([A-Z][A-Za-z'’-]*(?:\s+[A-Za-z'’-]+){0,2}))`, "g");

const OL_RE = /<ol\b[^>]*>[\s\S]*?<\/ol>/gi;
const text = (item) => String(item?.system?.description?.value ?? "");

/** Spell slugs named in `html` by either phrasing. */
function spellsIn(html) {
  const slugs = [];
  for (const re of [TAKES_RE, ASIF_RE]) {
    for (const m of html.matchAll(re)) {
      const name = m[1] ?? m[2];
      if (name) slugs.push(spellSlugOf(name));
    }
  }
  return slugs;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Pure. `{ rows: [{ creature, ability, spell }], inRandomTable }`: the hits
 * outside an `<ol>` random table (sorted, deduplicated) and how many ability
 * texts name a spell only inside one.
 */
export function findSpellOutcomeAbilities(actors) {
  const seen = new Map();
  let inRandomTable = 0;
  for (const actor of actors) {
    for (const item of actor.items ?? []) {
      const html = text(item);
      const outside = html.replace(OL_RE, " ");
      const outsideSlugs = new Set(spellsIn(outside));
      for (const spell of outsideSlugs) seen.set(`${actor.name}\u0000${item.name}\u0000${spell}`, { creature: actor.name, ability: item.name, spell });
      if (html !== outside && spellsIn([...html.matchAll(OL_RE)].map((m) => m[0]).join(" ")).length) inRandomTable += 1;
    }
  }
  const rows = [...seen.values()].sort((a, b) => cmp(a.creature, b.creature) || cmp(a.ability, b.ability) || cmp(a.spell, b.spell));
  return { rows, inRandomTable };
}

/**
 * Classifies every found row. `resolve({ slug })` is resolveSpellOutcome bound
 * to the real spell text (injected so the test needs no packs).
 * -> `{ rows: [{ creature, ability, spell, via, blocker }], counts }`.
 */
export async function auditSpellOutcomes(actors, { resolve }) {
  const { rows: found, inRandomTable } = findSpellOutcomeAbilities(actors);
  const rows = [];
  for (const r of found) {
    const res = await resolve({ slug: r.spell });
    const via = res?.via ?? "none";
    rows.push({ creature: r.creature, ability: r.ability, spell: r.spell, via, blocker: via === "none" ? String(res?.reason ?? "unresolved") : null });
  }
  const resolved = rows.filter((r) => r.via !== "none").length;
  return { rows, counts: { found: rows.length, resolved, unresolved: rows.length - resolved, inRandomTable } };
}

/** The fixture text: stable key order, trailing newline, no timestamps. */
export function serializeAudit(audit, source) {
  const rows = audit.rows.map((r) => ({ creature: r.creature, ability: r.ability, spell: r.spell, via: r.via, blocker: r.blocker }));
  const c = audit.counts;
  return `${JSON.stringify({ source, counts: { found: c.found, resolved: c.resolved, unresolved: c.unresolved, inRandomTable: c.inRandomTable }, rows }, null, 2)}\n`;
}

function* jsonFiles(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* jsonFiles(path);
    else if (name.endsWith(".json") && name !== "_folders.json") yield path;
  }
}

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

async function main() {
  const dir = pf2eDataDirOrExit();
  const actors = [];
  for (const pack of readdirSync(dir).filter((p) => /bestiary(?:-\d)?$|^pathfinder-monster-core(-2)?$|^pathfinder-npc-core$|^npc-gallery$/.test(p))) {
    for (const file of jsonFiles(join(dir, pack))) {
      const actor = read(file);
      if (actor?.type === "npc") actors.push({ name: actor.name, items: actor.items ?? [] });
    }
  }
  const spells = new Map();
  for (const file of jsonFiles(join(dir, "spells"))) {
    const spell = read(file);
    if (spell?.type === "spell") spells.set(spell.system?.slug ?? spellSlugOf(spell.name), spell);
  }
  const equivalents = loadSpellEquivalents(JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8")));
  const resolve = ({ slug }) =>
    resolveSpellOutcome({ slug, spellUuid: `Compendium.pf2e.spells-srd.Item.${spells.get(slug)?.name ?? slug}`, getDocument: async () => spells.get(slug) ?? null, equivalents, parse: (t) => parseDegreeBlock(t, { effects: true }) });
  const audit = await auditSpellOutcomes(actors, { resolve });
  if (process.argv.includes("--write")) {
    const out = fileURLToPath(new URL("../tests/fixtures/npc-spell-outcome-audit.json", import.meta.url));
    writeFileSync(out, serializeAudit(audit, "pf2e data packs: NPC bestiaries and the spells pack, outside random tables"));
    console.log(`wrote ${out}`);
  }
  for (const r of audit.rows) console.log(`${r.via}\t${r.creature}\t${r.ability}\t${r.spell}\t${r.blocker ?? ""}`);
  console.log(JSON.stringify(audit.counts));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
