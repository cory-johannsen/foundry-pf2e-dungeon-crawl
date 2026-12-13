#!/usr/bin/env node
/**
 * #984: builds tests/fixtures/npc-prose-audit.json, the inventory of NPC
 * actions whose effect is prose only (nothing the module's other ability
 * parsers recognize and no structured effect), grouped by ability name with a
 * creature count, a category, and whether the prose table's closed
 * primitives can express it.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-prose-abilities.mjs
 *
 * The data directory must be pf2e 8.7.2 (default ~/pf2e-data/packs/pf2e, or
 * PF2E_DATA_PACKS_DIR); the tool prints the version read and exits on a
 * mismatch. PF2E_DATA_ALLOW_VERSION=<x> deliberately accepts version <x>
 * (#1909, tools/lib/pf2e-data-dir.mjs).
 *
 * The source is a plain-JSON pf2e packs checkout (one actor per file). The
 * classification is heuristic text matching, reviewed by hand for the shipped
 * entries; the owner approves which "yes" rows become table entries.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { renderPlain, parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { parseSummonAbility } from "../scripts/npc-summon-parse.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { parseTrample } from "../scripts/npc-trample.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { validateCarryTable, carryEntries } from "../scripts/npc-carry.mjs";
import { validateBondTable, bondEntryFor } from "../scripts/bond-lifecycle.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

// #1385: the reviewed carry table (data/npc-carry-abilities.json) models these abilities, so they are not prose-only.
// #1906: swim entries are modeled too (the executors carry on Stride, Fly and Swim).
const CARRY_TABLE = validateCarryTable(JSON.parse(readFileSync(new URL("../data/npc-carry-abilities.json", import.meta.url), "utf8"))).entries;
const carryModeled = (item) => carryEntries({ items: [item] }, CARRY_TABLE).some((e) => [e.mode].flat().some((m) => m === "stride" || m === "fly" || m === "swim"));

// #2011: the reviewed bond table (data/npc-bond-abilities.json) models Bond with Host or Ward, Peel Away and Fly Free, so they are not prose-only.
const BOND_TABLE = validateBondTable(JSON.parse(readFileSync(new URL("../data/npc-bond-abilities.json", import.meta.url), "utf8"))).entries;
const bondModeled = (item) => bondEntryFor(item, BOND_TABLE) !== null;

const dir = pf2eDataDirOrExit();
const packs = readdirSync(dir).filter((p) => /^pathfinder-(bestiary(-[23])?|monster-core(-2)?)$/.test(p));

const STRUCTURED_RULE_KEYS = new Set(["RollOption", "Aura", "GrantItem"]);
// #1788: parseSaveAbility may read a sibling item's save and DC, so the tool
// hands it each creature's own items (a pack item has no `actor`).
const recognized = (item, siblings = []) =>
  carryModeled(item) ||
  bondModeled(item) ||
  [parseSelfAbility, parseSummonAbility, parseSaveAbility, parseMovementAbility, parseTrample, parseStrikePlusAbility]
    .map((p) => (p === parseSaveAbility ? (i) => p(i, { siblings }) : p))
    .some((p) => {
      try { return !!p(item); } catch { return false; }
    });

function categorize(text, traits) {
  const t = text.toLowerCase();
  if (traits.includes("polymorph") || /\b(transform|changes? (its|their) (shape|form)|assumes? the form|revert)/.test(t)) return "transformation";
  if (/\b(emanation|burst|difficult terrain|uneven ground|becomes? (difficult|slippery)|area (of|becomes))/.test(t)) return "zone";
  if (/\b(invisible|concealed|hidden|darkness|dim light|illusion|disguise)/.test(t)) return "concealment";
  if (/\b(telepath|language|speak|scent|detect|message|sense|sight|light)\b/.test(t)) return "senses";
  if (/\b(becomes?|until (it|the \w+) (uses|takes) this action again|can end this effect|stance|mode)/.test(t)) return "selfState";
  return "other";
}

function expressibility(category, text) {
  const t = text.toLowerCase();
  if (category === "transformation") return { expressible: "no", missingPrimitive: "transformation (#1077)" };
  if (category === "senses") return { expressible: "no", missingPrimitive: "senses/communication/light source (#1078)" };
  if (/\bfire|flame|torch|light source/.test(t) && category !== "zone") return { expressible: "no", missingPrimitive: "fire/light-source concept (#1078)" };
  if (/@(check|damage)\[/i.test(text) || /\bdamage\b/.test(t) && category !== "zone") return { expressible: "no", missingPrimitive: "damage or check outside the closed primitives" };
  if (/\b(target|designate|chosen|ally|allies|another creature|one creature)\b/.test(t)) return { expressible: "no", missingPrimitive: "designate-a-target primitive" };
  if (category === "zone") return /\bdifficult terrain|uneven ground\b/.test(t) ? { expressible: "yes" } : { expressible: "no", missingPrimitive: "zone effect other than difficult/uneven terrain" };
  if (category === "concealment" || category === "selfState") return /\b(becomes?|becoming|gains?)\b[^.]*\b(invisible|concealed|hidden|dazzled|off-guard)\b/.test(t) ? { expressible: "yes" } : { expressible: "no", missingPrimitive: "self effect outside the closed primitives" };
  return { expressible: "no", missingPrimitive: "unclassified prose" };
}

const byName = new Map();
let actors = 0;
for (const pack of packs) {
  for (const file of readdirSync(join(dir, pack))) {
    if (!file.endsWith(".json")) continue;
    let actor;
    try { actor = JSON.parse(readFileSync(join(dir, pack, file), "utf8")); } catch { continue; }
    if (actor.type !== "npc") continue;
    actors += 1;
    for (const item of actor.items ?? []) {
      if (item.type !== "action") continue;
      const sys = item.system ?? {};
      if (sys.actionType?.value !== "action" || !(sys.actions?.value >= 1 && sys.actions.value <= 3)) continue;
      const html = String(sys.description?.value ?? "");
      if (!html.trim() || sys.selfEffect) continue;
      // Glossary stubs (Grab, Knockdown, ...) are only a @Localize pointer.
      if (/^\s*(<p>)?\s*@Localize\[/.test(html)) continue;
      if ((sys.rules ?? []).some((r) => !STRUCTURED_RULE_KEYS.has(r.key))) continue;
      if (/@Check\[|@Damage\[|\[\[\/(act|r|damage)/i.test(html) && !/\[\[\/act balance/.test(html)) continue;
      if (/<strong>\s*(Trigger|Frequency)\b/i.test(html)) continue;
      // Strikes, saves and DCs belong to the other NPC ability families.
      if (/\bStrikes?\b|saving throw|\bDC \d|\bdamage\b/i.test(renderPlain(html))) continue;
      if (recognized(item, actor.items ?? [])) continue;
      const key = `${item.name}|${descriptionHash(html)}`;
      const row = byName.get(key) ?? { ability: item.name, creatureCount: 0, creatures: [], cost: sys.actions.value, descriptionHash: descriptionHash(html), text: renderPlain(html) };
      row.creatureCount += 1;
      if (row.creatures.length < 5) row.creatures.push(actor.name);
      byName.set(key, row);
    }
  }
}

const rows = [...byName.values()]
  .map((row) => {
    const category = categorize(row.text, []);
    return { ...row, category, ...expressibility(category, row.text) };
  })
  .sort((a, b) => b.creatureCount - a.creatureCount || a.ability.localeCompare(b.ability));

// Hand corrections to the text heuristics (the owner reviews every "yes").
const OVERRIDES = {
  "Direct Halo": { category: "other", expressible: "no", missingPrimitive: "moves a placed halo/aura (#1078)" },
  "Go Dark": { category: "concealment", expressible: "yes" },
  "Belly Grease": { category: "zone", expressible: "yes" },
  "Conjure Storm": { category: "zone", expressible: "yes" },
  "Ink Cloud": { category: "zone", expressible: "yes", missingPrimitive: undefined },
};
for (const row of rows) Object.assign(row, OVERRIDES[row.ability] ?? {});
const SHIPPED = new Set(["Go Dark", "Belly Grease", "Conjure Storm", "Ink Cloud", "Conductive Downpour"]); // #2081: Conductive Downpour (#1762) was hand-flagged in the fixture; the tool now emits it
for (const row of rows) if (SHIPPED.has(row.ability)) row.shipped = true;

const out = {
  source: `pf2e compiled bestiary packs (the five source books: Bestiary 1-3, Monster Core 1-2; ${packs.length} packs, ${actors} NPC actors scanned): active 1-3 action NPC actions with prose-only effects (no selfEffect, only RollOption/Aura rule elements, no check/damage enrichers, no trigger or frequency, not recognized by any other NPC ability parser), grouped by name and text hash.`,
  entries: rows.map(({ text, ...rest }) => ({ ...rest, text: text.slice(0, 400) })),
};
const target = new URL("../tests/fixtures/npc-prose-audit.json", import.meta.url);
writeFileSync(target, JSON.stringify(out, null, 1) + "\n");
const instances = rows.reduce((n, r) => n + r.creatureCount, 0);
console.log(`${rows.length} distinct abilities (${new Set(rows.map((r) => r.ability)).size} names), ${instances} instances across ${actors} actors`);
for (const category of ["zone", "concealment", "selfState", "transformation", "senses", "other"]) {
  const subset = rows.filter((r) => r.category === category);
  console.log(`${category}: ${subset.length} abilities, ${subset.reduce((n, r) => n + r.creatureCount, 0)} instances, ${subset.filter((r) => r.expressible === "yes").length} expressible`);
}
