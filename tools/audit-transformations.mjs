#!/usr/bin/env node
/**
 * #1077: ranked audit of the transformation / form-change NPC abilities.
 * Finds every active NPC action that changes the creature's form (the
 * polymorph trait, or text that transforms / shifts / reshapes / assumes a
 * form), classifies each name+text group, ranks the groups, and writes
 * tests/fixtures/npc-transformation-audit.json plus a Markdown report on
 * stdout.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-transformations.mjs
 *
 * The data directory must be pf2e 8.7.2 (default ~/pf2e-data/packs/pf2e, or
 * PF2E_DATA_PACKS_DIR); the tool prints the version read and exits on a
 * mismatch. PF2E_DATA_ALLOW_VERSION=<x> deliberately accepts version <x>
 * (#1909, tools/lib/pf2e-data-dir.mjs).
 *
 * Why it scans the packs instead of reading #984's tests/fixtures/
 * npc-prose-audit.json (the plan's first idea): that fixture only covers the
 * five core source books and drops every ability with a Frequency or a
 * selfEffect, so it never contained Rushed Transformation, Revert Form or
 * Crystalline Dust Form.
 *
 * Classes:
 *   table-clean      a spell-effect base (or a hand-reviewed named entry)
 *                    captures the whole ability: the prose table can model it
 *   needs-battleform replaces the stat block (a battle-form spell, "uses the
 *                    statistics of", an inline Strike line); out of scope
 *   unsupported      anything else; `reason` says why
 * The audit proposes; every table entry is hand-written and reviewed.
 *
 * Ranking (the same definition as #1048):
 *   encounterFrequency(creature) = environments.includes("any")
 *       ? ENVIRONMENT_COUNT : environments.length   (missing creature => 1)
 *   score = creaturesSharingName x encounterFrequency(group's creatures)
 * Sorted by score desc, then name, then hash. Deterministic (no timestamps).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPlain } from "../scripts/npc-self-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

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

const TRANSFORM_RE = /\b(transform(?:s|ed|ing)?|shapeshift|changes? (?:its|their|his|her) (?:shape|form)|assumes? (?:the|a|an) (?:\w+ )?(?:form|shape)|takes? on the (?:form|appearance)|shifts? (?:its|their|into|your)|reshapes?|turns? into|polymorph|resumes? (?:its|their|his|her) (?:true|normal|original) form)/i;
const BATTLE_FORM_SPELLS = ["animal form", "aerial form", "aquatic form", "dinosaur form", "pest form", "insect form", "plant form", "elemental form", "dragon form", "monstrosity form", "fey form", "untamed form", "giant form", "demon form", "devil form", "angel form", "daemon form", "inner radiance torrent"];
const BATTLE_FORM_RE = /\b(?:uses? the statistics? of|statistics of|battle form|using the statistics)\b|\b(?:Melee|Ranged)\s+\w[\w ]*\+\d+\s*(?:\(|Damage)/i;
const ENRICHER_RE = /@(?:Damage|Check|Template)\[|\[\[\/|\bsaving throw\b|\bStrikes?\b/;
const SPELL_REFS = [
  /\bas the ([A-Za-z][\w' -]*?) spell\b/i,
  /\beffects? of (?:an? )?(?:\d+(?:st|nd|rd|th)-rank )?([A-Za-z][\w' -]*?)(?= except\b| but\b| spell\b|[,.;]|$)/i,
  /\baffected by an? (?:\d+(?:st|nd|rd|th)-rank )?([A-Za-z][\w' -]*?) spell\b/i,
];
/** Spell-effect bases that exist but cannot be cloned faithfully, and why. */
const UNSUPPORTED_BASES = { "swarm form": "rank-scaled-base" };
/** A form longer than this would be cut short when the combat ends. */
const MAX_FORM_SECONDS = 600;
/** The audited-by-hand named entries that are not spell-effect based. */
const NAMED_CLEAN = {
  "Revert Form": "ends the recorded form and grants the linked +2 bestiary effect",
  "Crystalline Dust Form": "inline BaseSpeed fly 40 and CreatureSize tiny, a Strike restriction and Dismiss",
  "Sand Form": "inline physical Resistance 10, Immunity precision and BaseSpeed fly 40 for 5 minutes, cast-spell/activate-item/manipulate-action restrictions and Dismiss",
  "Cloud of Giggles": "inline physical Resistance 20, Immunity precision and CreatureSize huge for 10 minutes, fly-only movement, shared squares, the end-of-turn giggles Will save (the item's own DC) and a Dismiss that needs room (#1972)",
};
/**
 * #2180: the modelled Change Shape / Fold Form groups, keyed "<name>|<descriptionHash>" (the audit's
 * group key). Matched by hash, not name, so another creature's Change Shape stays out and a changed
 * text falls back to its old class. Checked before the Change Shape and battle-form early returns.
 */
export const NAMED_CLEAN_BY_GROUP = {
  "Change Shape|1366542f9b68d8": "Quasit: assumeForm bat, centipede, toad or wolf with the form's Speeds, senses and Strikes (change-shape|quasit)",
  "Change Shape|00e86a6d263432": "Barrow Quasit: assumeForm bat, centipede, toad or wolf with the form's Speeds, senses and Strikes (change-shape|barrow-quasit)",
  "Change Shape|0bf0f0de74b623": "Barghest and Greater Barghest: assumeForm goblinoid or wolf, its Speed and Strike changes (change-shape|greater-barghest)",
  "Fold Form|0478464eb551be": "Kinzaruk: assumeForm one of the Animal Form options, Speeds and Strikes only (fold-form|kinzaruk)",
};
/** Unsupported by hand: the mechanics a form needs that the module does not have (#1554). None left (#1972 modeled Cloud of Giggles). */
const MISSING_MECHANICS = {};

function spellEffectFor(text, spellEffects) {
  for (const re of SPELL_REFS) {
    const m = re.exec(text);
    if (!m) continue;
    const name = m[1].trim().toLowerCase();
    if (spellEffects?.has(name)) return name;
  }
  return null;
}

/**
 * `{ cls, reason, proposal? }` for an NPC action item. Pure.
 * `spellEffects`: a Set of lowercase spell names that have a
 * `Spell Effect: <name>` item in the pf2e spell-effects pack.
 */
export function classifyTransformation(item, { spellEffects = new Set() } = {}) {
  const sys = item?.system ?? {};
  const html = String(sys.description?.value ?? "");
  const text = renderPlain(html);
  const type = sys.actionType?.value;
  if (!["action", "free"].includes(type)) return { cls: "unsupported", reason: "not-an-active-action" };
  const groupKey = `${item?.name}|${descriptionHash(html)}`;
  if (Object.hasOwn(NAMED_CLEAN_BY_GROUP, groupKey)) return { cls: "table-clean", reason: "named-entry", proposal: { note: NAMED_CLEAN_BY_GROUP[groupKey] } };
  if (/@Localize\[[^\]]*ChangeShape\]/.test(html) || item?.name === "Change Shape") {
    if (BATTLE_FORM_RE.test(text) || BATTLE_FORM_SPELLS.some((s) => new RegExp(`\\b${s}\\b`, "i").test(text))) {
      return { cls: "needs-battleform", reason: "change-shape-stat-block" };
    }
    return { cls: "unsupported", reason: "change-shape-appearance" };
  }
  if (BATTLE_FORM_RE.test(text) || BATTLE_FORM_SPELLS.some((s) => new RegExp(`\\b${s}\\b`, "i").test(text) && !spellEffectFor(text, spellEffects))) {
    return { cls: "needs-battleform", reason: "battle-form-stat-block" };
  }
  if (Object.hasOwn(NAMED_CLEAN, item.name)) return { cls: "table-clean", reason: "named-entry", proposal: { note: NAMED_CLEAN[item.name] } };
  if (Object.hasOwn(MISSING_MECHANICS, item.name)) return { cls: "unsupported", reason: "other-mechanics", missing: MISSING_MECHANICS[item.name] };
  if (ENRICHER_RE.test(html) || ENRICHER_RE.test(text)) return { cls: "unsupported", reason: "other-mechanics" };
  const spell = spellEffectFor(text, spellEffects);
  if (spell && Object.hasOwn(UNSUPPORTED_BASES, spell)) return { cls: "unsupported", reason: UNSUPPORTED_BASES[spell] };
  if (spell) {
    const minutes = /\b(?:lasts?|for)\s+(?:only\s+)?(\d+) (minutes?|hours?)/i.exec(text);
    const seconds = minutes ? Number(minutes[1]) * (/hour/i.test(minutes[2]) ? 3600 : 60) : null;
    // Forms end with the combat, so one that is meant to outlast an
    // encounter (an 8-hour disguise) would be cut short: not modeled.
    if (seconds && seconds > MAX_FORM_SECONDS) return { cls: "unsupported", reason: "outlasts-the-encounter" };
    const proposal = {
      base: `Spell Effect: ${spell.replace(/\b\w/g, (c) => c.toUpperCase())}`,
      durationSeconds: seconds,
      dismiss: /\bDismiss\b|\bback to (?:its|her|his|their) normal form\b/i.test(text),
    };
    return { cls: "table-clean", reason: "spell-effect-base", proposal };
  }
  if (/\bappearance\b|\blooks? like\b|\bdisguise\b/i.test(text)) return { cls: "unsupported", reason: "appearance-only" };
  if (/\b(?:your|their|its) choice of\b|\bany (?:Tiny|Small|Medium|Large|Huge)\b|\bone of\b/i.test(text)) return { cls: "unsupported", reason: "needs-a-choice" };
  return { cls: "unsupported", reason: "unclassified" };
}

/** Every transformation-like NPC action across `actors`, classified. */
export function transformationRows(actors, { spellEffects } = {}) {
  const rows = [];
  for (const actor of actors) {
    for (const item of actor.items ?? []) {
      if (item.type !== "action") continue;
      const sys = item.system ?? {};
      const html = String(sys.description?.value ?? "");
      const text = renderPlain(html);
      const traits = sys.traits?.value ?? [];
      if (!(traits.includes("polymorph") || TRANSFORM_RE.test(text))) continue;
      rows.push({
        pack: actor.pack,
        actor: actor.slug ?? actor.name,
        creature: actor.name,
        name: item.name,
        hash: descriptionHash(html),
        text: text.slice(0, 220),
        ...classifyTransformation(item, { spellEffects }),
      });
    }
  }
  return rows;
}

/** Groups rows by name+hash and ranks them by creatures x encounter frequency. */
export function rankTransformations(rows, { environments } = {}) {
  const count = environmentCount(environments);
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.name}|${row.hash}`;
    const g = groups.get(key) ?? { first: row, creatures: new Map() };
    g.creatures.set(creatureKey(row.pack, row.actor), row.creature);
    groups.set(key, g);
  }
  const out = [];
  for (const g of groups.values()) {
    // "Sharing the name" means sharing the same reviewed text: one table
    // entry covers exactly one name+hash group.
    const shared = g.creatures.size;
    const freq = [...g.creatures.keys()].reduce((sum, k) => sum + frequencyOf(k, environments, count), 0);
    out.push({
      name: g.first.name,
      hash: g.first.hash,
      cls: g.first.cls,
      reason: g.first.reason,
      score: shared * freq,
      creaturesSharingName: shared,
      encounterFrequency: freq,
      creatures: [...g.creatures.values()].sort().slice(0, 5),
      creatureCount: g.creatures.size,
      text: g.first.text,
      ...(g.first.proposal ? { proposal: g.first.proposal } : {}),
      ...(g.first.missing ? { missing: g.first.missing } : {}),
    });
  }
  return out.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.hash < b.hash ? -1 : 1));
}

export function buildFixture(ranked, source) {
  const tally = (key) => {
    const o = {};
    for (const g of ranked) o[g[key]] = (o[g[key]] ?? 0) + 1;
    return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  return { source, counts: { groups: ranked.length, byClass: tally("cls"), byReason: tally("reason") }, groups: ranked };
}

export function buildReport(ranked) {
  const lines = ["# Transformation abilities", ""];
  lines.push(`${ranked.length} name+text groups.`, "");
  for (const cls of ["table-clean", "needs-battleform", "unsupported"]) {
    const subset = ranked.filter((g) => g.cls === cls);
    lines.push(`## ${cls}: ${subset.length} groups, ${subset.reduce((n, g) => n + g.creatureCount, 0)} creatures`, "");
    lines.push("| # | Ability | Reason | Creatures | Score |", "|---|---|---|---|---|");
    subset.slice(0, 30).forEach((g, i) => lines.push(`| ${i + 1} | ${g.name} | ${g.reason} | ${g.creatureCount} | ${g.score} |`));
    lines.push("");
  }
  return lines.join("\n");
}

const NOT_ACTOR_PACKS = new Set(["spells", "equipment", "equipment-effects", "feats", "feat-effects", "classes", "class-features", "ancestries", "ancestry-features", "heritages", "backgrounds", "deities", "actions", "action-macros", "conditions", "spell-effects", "other-effects", "campaign-effects", "familiar-abilities", "boons-and-curses", "journals", "macros", "rollable-tables", "hazards", "vehicles", "criticaldeck", "iconics", "kingmaker-features", "pathfinder-society-boons", "adventure-specific-actions", "bestiary-effects", "bestiary-ability-glossary-srd", "bestiary-family-ability-glossary"]);

function loadActors(dir) {
  const actors = [];
  const walk = (pack, current) => {
    for (const f of readdirSync(current).sort()) {
      const p = join(current, f);
      if (statSync(p).isDirectory()) walk(pack, p);
      else if (f.endsWith(".json")) {
        let a;
        try { a = JSON.parse(readFileSync(p, "utf8")); } catch { continue; }
        if (a.type === "npc") actors.push({ pack, slug: f.replace(/\.json$/, ""), name: a.name, items: a.items ?? [] });
      }
    }
  };
  for (const pack of readdirSync(dir).sort()) {
    if (NOT_ACTOR_PACKS.has(pack) || !statSync(join(dir, pack)).isDirectory()) continue;
    walk(pack, join(dir, pack));
  }
  return actors;
}

function loadSpellEffects(dir) {
  const names = new Set();
  for (const f of readdirSync(join(dir, "spell-effects"))) {
    if (!f.endsWith(".json")) continue;
    const j = JSON.parse(readFileSync(join(dir, "spell-effects", f), "utf8"));
    names.add(String(j.name).replace(/^Spell Effect: /, "").toLowerCase());
  }
  return names;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = pf2eDataDirOrExit();
  const environments = JSON.parse(readFileSync(new URL("../data/creature-environments.json", import.meta.url), "utf8")).creatures;
  const actors = loadActors(dir);
  const rows = transformationRows(actors, { spellEffects: loadSpellEffects(dir) });
  const ranked = rankTransformations(rows, { environments });
  const source = `pf2e compiled packs (every bestiary pack, ${actors.length} NPC actors scanned): active NPC actions with the polymorph trait or transform/shift/reshape/assume-form text, grouped by name and description hash and ranked by creatures x encounter frequency.`;
  writeFileSync(new URL("../tests/fixtures/npc-transformation-audit.json", import.meta.url), JSON.stringify(buildFixture(ranked, source), null, 1) + "\n");
  process.stdout.write(buildReport(ranked));
}
