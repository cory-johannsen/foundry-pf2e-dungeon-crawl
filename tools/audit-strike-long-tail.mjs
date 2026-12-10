#!/usr/bin/env node
/**
 * #1048: ranked audit of the strike-ability long tail. Finds every active
 * 1-3 action NPC ability that mentions a Strike and is NOT recognized by
 * parseStrikePlusAbility, classifies its family, ranks the groups, and writes
 * tests/fixtures/npc-strike-long-tail.json plus a Markdown report on stdout.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-strike-long-tail.mjs
 *
 * The data directory must be pf2e 8.7.2 (default ~/pf2e-data/packs/pf2e, or
 * PF2E_DATA_PACKS_DIR); the tool prints the version read and exits on a
 * mismatch. PF2E_DATA_ALLOW_VERSION=<x> deliberately accepts version <x>
 * (#1909, tools/lib/pf2e-data-dir.mjs).
 *
 * Ranking: group rows by ability name.
 *   encounterFrequency(creature) = environments.includes("any")
 *       ? ENVIRONMENT_COUNT : environments.length   (missing creature => 1)
 *   ENVIRONMENT_COUNT = number of distinct non-"any" environments in
 *       data/creature-environments.json.
 *   encounterFrequency(group) = sum over the distinct creatures sharing the name.
 *   score = creaturesSharingAbilityName x encounterFrequency(group).
 * Sorted by score desc, then name asc. Output is deterministic (no timestamps).
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPlain } from "../scripts/npc-self-parse.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { setSpellRiderTable, validateSpellRiderTable } from "../scripts/npc-spell-riders.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

export const FAMILIES = ["interactThenStrike", "strikeEquipment", "oneOffRider"];
const PACK_RE = /^pathfinder-(bestiary(-[23])?|monster-core(-2)?)$/;

const norm = (s) => String(s).replace(/-/g, "_");
export const creatureKey = (pack, slug) => `${norm(pack)}__${norm(slug)}`;

export function environmentCount(environments) {
  const set = new Set();
  for (const envs of Object.values(environments ?? {})) for (const e of envs) if (e !== "any") set.add(e);
  return set.size;
}

function frequencyOf(key, environments, count) {
  const envs = environments?.[key];
  if (!envs) return 1;
  return envs.includes("any") ? count : envs.length;
}

function classify(text) {
  const hasRequirements = /\bRequirements\b/.test(text);
  if (hasRequirements && /has at least one|holds? (a|an|at least)/i.test(text) && /\b(loads?|readies|ready|prepares?|draws?)\b/i.test(text)) {
    return { family: "interactThenStrike", reason: "interact-then-strike" };
  }
  if (/\b(armor|shield|weapon)\b/i.test(text) && /\b(Hardness|broken|damage|dents?|shatter)/i.test(text)) {
    return { family: "strikeEquipment", reason: "equipment-effect" };
  }
  if (/\b(Requirements|Trigger)\b/.test(text)) return { family: "oneOffRider", reason: "unrecognized-trigger" };
  return { family: "oneOffRider", reason: "one-off-rider" };
}

export function strikeLongTailRows(actors, { environments, parse = parseStrikePlusAbility } = {}) {
  const rows = [];
  for (const actor of actors) {
    for (const item of actor.items ?? []) {
      if (item.type !== "action") continue;
      const sys = item.system ?? {};
      if (sys.actionType?.value !== "action") continue;
      const cost = Number(sys.actions?.value);
      if (!(cost >= 1 && cost <= 3)) continue;
      const text = renderPlain(String(sys.description?.value ?? ""));
      if (!/\bStrike\b/.test(text)) continue;
      let parsed = null;
      try { parsed = parse(item); } catch { parsed = null; }
      if (parsed) continue;
      rows.push({ pack: actor.pack, actor: actor.slug ?? actor.name, name: item.name, item, ...classify(text), shape: null });
    }
  }
  return rows;
}

export function rankRows(rows, { environments } = {}) {
  const count = environmentCount(environments);
  const groups = new Map();
  for (const row of rows) {
    const g = groups.get(row.name) ?? { first: row, creatures: new Map() };
    g.creatures.set(creatureKey(row.pack, row.actor), true);
    groups.set(row.name, g);
  }
  const out = [];
  for (const [name, g] of groups) {
    const n = g.creatures.size;
    const freq = [...g.creatures.keys()].reduce((sum, k) => sum + frequencyOf(k, environments, count), 0);
    out.push({
      name,
      family: g.first.family,
      reason: g.first.reason,
      creaturesSharingAbilityName: n,
      encounterFrequency: freq,
      score: n * freq,
      sample: g.first,
    });
  }
  return out.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function buildFixture(ranked, rows, source) {
  const tally = (key) => {
    const o = {};
    for (const r of rows) o[r[key]] = (o[r[key]] ?? 0) + 1;
    return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  return { source, counts: { total: rows.length, byFamily: tally("family"), byReason: tally("reason") }, groups: ranked };
}

export function buildReport(ranked, rows) {
  const lines = [];
  lines.push("# Strike-ability long tail", "");
  lines.push(`Total unmodeled strike abilities: ${rows.length} across ${ranked.length} groups (distinct names).`, "");
  lines.push("## Top 40 groups", "", "| # | Ability | Family | Reason | Creatures | Freq | Score |", "|---|---|---|---|---|---|---|");
  ranked.slice(0, 40).forEach((g, i) =>
    lines.push(`| ${i + 1} | ${g.name} | ${g.family} | ${g.reason} | ${g.creaturesSharingAbilityName} | ${g.encounterFrequency} | ${g.score} |`));
  lines.push("", "## Per-family totals", "");
  const families = [...new Set([...FAMILIES, ...rows.map((r) => r.family)])];
  for (const f of families) {
    const ab = rows.filter((r) => r.family === f).length;
    const gr = ranked.filter((g) => g.family === f).length;
    lines.push(`- ${f}: ${ab} abilities, ${gr} groups`);
  }
  lines.push("", "## Groups with >= 5 members per family", "");
  for (const f of families) {
    const big = ranked.filter((g) => g.family === f && g.creaturesSharingAbilityName >= 5);
    lines.push(`- ${f}: ${big.length} groups with >= 5 members${big.length ? ` (${big.map((g) => g.name).join(", ")})` : ""}`);
  }
  return lines.join("\n") + "\n";
}

function loadActors(dir) {
  const actors = [];
  for (const pack of readdirSync(dir).filter((p) => PACK_RE.test(p)).sort()) {
    for (const file of readdirSync(join(dir, pack)).filter((f) => f.endsWith(".json")).sort()) {
      let a;
      try { a = JSON.parse(readFileSync(join(dir, pack, file), "utf8")); } catch { continue; }
      if (a.type !== "npc") continue;
      actors.push({ pack, slug: file.replace(/\.json$/, ""), name: a.name, items: a.items ?? [] });
    }
  }
  return actors;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = pf2eDataDirOrExit();
  // #1047: the reviewed spell riders count as recognized (the browser loads this table at ready).
  setSpellRiderTable(validateSpellRiderTable(JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"))).entries);
  const environments = JSON.parse(readFileSync(new URL("../data/creature-environments.json", import.meta.url), "utf8")).creatures;
  const actors = loadActors(dir);
  const rows = strikeLongTailRows(actors, { environments });
  const ranked = rankRows(rows, { environments });
  const source = `pf2e compiled bestiary packs (Bestiary 1-3, Monster Core 1-2; ${actors.length} NPC actors scanned): active 1-3 action NPC abilities mentioning a Strike that parseStrikePlusAbility does not offer, grouped by name and ranked by creatures x encounter frequency.`;
  writeFileSync(new URL("../tests/fixtures/npc-strike-long-tail.json", import.meta.url), JSON.stringify(buildFixture(ranked, rows, source), null, 1) + "\n");
  process.stdout.write(buildReport(ranked, rows));
}
