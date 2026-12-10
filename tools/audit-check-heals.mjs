#!/usr/bin/env node
/**
 * #1176: audits the check-then-heal NPC abilities (Instinctual / Uncanny
 * Tinker): every action whose text tinkers with an adjacent construct or
 * hazard, reported as modeled (`checkHeal`) or unparsed with the reason.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-check-heals.mjs
 *
 * The data directory must be pf2e 8.7.2 (default ~/pf2e-data/packs/pf2e, or
 * PF2E_DATA_PACKS_DIR); the tool prints the version read and exits on a
 * mismatch. PF2E_DATA_ALLOW_VERSION=<x> deliberately accepts version <x>
 * (#1909, tools/lib/pf2e-data-dir.mjs).
 *
 * The pure `auditCheckHeals` is exported for the unit test; the CLI half only
 * runs when this file is the entry point.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { explainCheckHealMiss } from "../scripts/npc-check-heal.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

/** Rows `{ creature, ability, parsed, reason }`, sorted by creature then ability. */
export function auditCheckHeals(actors, { parse = parseSelfAbility } = {}) {
  const rows = [];
  for (const actor of actors) {
    for (const item of actor.items ?? []) {
      const miss = explainCheckHealMiss(item);
      const parsed = parse(item)?.family ?? null;
      if (miss === null && parsed !== "checkHeal") continue;
      rows.push({ creature: actor.name, ability: item.name, parsed, reason: parsed === "checkHeal" ? "recognized" : miss ?? "unrecognized-text" });
    }
  }
  const key = (r) => `${r.creature}\u0000${r.ability}`;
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
  const actors = [];
  for (const pack of readdirSync(dir).filter((p) => /bestiary(?:-\d)?$|^pathfinder-monster-core(-2)?$|^pathfinder-npc-core$|^npc-gallery$/.test(p))) {
    for (const file of actorFiles(join(dir, pack))) {
      let actor;
      try { actor = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
      if (actor.type === "npc") actors.push({ name: actor.name, items: actor.items ?? [] });
    }
  }
  for (const r of auditCheckHeals(actors)) console.log(`${r.parsed ?? "UNPARSED"}\t${r.creature}\t${r.ability}\t${r.reason}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
