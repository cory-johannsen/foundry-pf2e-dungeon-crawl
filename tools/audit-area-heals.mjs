#!/usr/bin/env node
/**
 * #1057: builds tests/fixtures/npc-area-heal-audit.json, the inventory of NPC
 * actions that heal in an area (a healing enricher plus an area marker),
 * each row recording which family the current parser assigns (null = not
 * offered) and why.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-area-heals.mjs
 *
 * The data directory must be pf2e 8.7.2 (default ~/pf2e-data/packs/pf2e, or
 * PF2E_DATA_PACKS_DIR); the tool prints the version read and exits on a
 * mismatch. PF2E_DATA_ALLOW_VERSION=<x> deliberately accepts version <x>
 * (#1909, tools/lib/pf2e-data-dir.mjs).
 *
 * The source is a plain-JSON pf2e packs checkout (one actor per file). The
 * pure `auditAreaHeals` is exported for the unit test; the CLI half only
 * runs when this file is the entry point.
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSelfAbility, renderPlain } from "../scripts/npc-self-parse.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

const AREA_MARKER_RE =
  /@Template\[|\beach creature\b|\beach ally\b|\ball allies\b|\ballies\b|\bwithin \d+ feet\b|\bin (?:the|their|its) (?:aura|emanation)\b|\bcreatures in\b/i;
const ALLIES_ONLY_RE = /\b(?:each|all) (?:allies|ally|allied)\b|\ballies\b/i;

function reasonFor(html, parsed, descriptor) {
  if (parsed === "areaHeal") {
    const listed = (String(html).match(/<li>/g) ?? []).length;
    return listed > descriptor.params.effects.length ? "restriction-unmodeled" : "recognized";
  }
  if (parsed) return "recognized";
  const plain = renderPlain(html);
  return ALLIES_ONLY_RE.test(plain) && !/\beach creature\b/i.test(plain) ? "recipients-allies-only" : "unrecognized-text";
}

/** Rows `{ creature, ability, parsed, reason, item }` for every action of
 * `actors` (`{ name, items }`) whose text heals and names an area, sorted by
 * creature then ability then text. */
export function auditAreaHeals(actors, { parse = parseSelfAbility } = {}) {
  const rows = [];
  for (const actor of actors) {
    for (const item of actor.items ?? []) {
      if (item.type !== "action") continue;
      const html = String(item.system?.description?.value ?? "");
      if (!/\[healing\]/.test(html)) continue;
      if (!AREA_MARKER_RE.test(renderPlain(html))) continue;
      const descriptor = parse(item);
      const parsed = descriptor?.family ?? null;
      rows.push({
        creature: actor.name,
        ability: item.name,
        parsed,
        reason: reasonFor(html, parsed, descriptor),
        item: { type: item.type, name: item.name, system: item.system && { actionType: item.system.actionType, actions: item.system.actions, traits: item.system.traits, frequency: item.system.frequency ?? null, selfEffect: item.system.selfEffect ?? null, description: item.system.description } },
      });
    }
  }
  const key = (r) => `${r.creature}\u0000${r.ability}\u0000${r.item.system?.description?.value ?? ""}`;
  return rows.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

function* actorFiles(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* actorFiles(path);
    else if (name.endsWith(".json")) yield path;
  }
}

function main() {
  const dir = pf2eDataDirOrExit();
  const packs = readdirSync(dir).filter((p) => /bestiary$|^pathfinder-monster-core(-2)?$|^pathfinder-npc-core$|^npc-gallery$/.test(p));
  const actors = [];
  for (const pack of packs) {
    for (const file of actorFiles(join(dir, pack))) {
      let actor;
      try { actor = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
      if (actor.type === "npc") actors.push({ name: actor.name, items: actor.items ?? [] });
    }
  }
  const rows = auditAreaHeals(actors);
  const out = new URL("../tests/fixtures/npc-area-heal-audit.json", import.meta.url);
  writeFileSync(out, `${JSON.stringify({ source: `pf2e packs: ${packs.length} bestiary packs, ${actors.length} NPCs`, rows }, null, 1)}\n`);
  const counts = {};
  for (const r of rows) counts[`${r.parsed ?? "none"}/${r.reason}`] = (counts[`${r.parsed ?? "none"}/${r.reason}`] ?? 0) + 1;
  console.log(`${rows.length} area-heal rows from ${actors.length} NPCs`, counts);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
