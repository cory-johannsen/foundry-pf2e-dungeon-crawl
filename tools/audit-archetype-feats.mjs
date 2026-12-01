#!/usr/bin/env node
// #998: ranked audit of the archetype/mythic targeted feats (action/free
// action, no selfEffect) against #947's shapes. Classifies each as
//   parses              -- parses through the existing shapes as written today
//   partial             -- a shape recognizes some of it but not all
//   unsupported         -- no shape applies
//   mythicPointExcluded -- spends Mythic Points (#1117), checked first
// and writes tests/fixtures/archetype-mythic-feat-audit.json. Only `parses`
// rows may go in scripts/feat-action-allowlist.mjs.
//   PF2E_SYSTEM_PACKS_DIR=... node tools/audit-archetype-feats.mjs
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, cpSync, existsSync, mkdtempSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { spendsMythicPoints } from "../scripts/feat-action-allowlist.mjs";

export { spendsMythicPoints };

const POPULATION_TRAITS = new Set(["archetype", "mythic"]);

/** Is this fixture/compendium entry in the audited population? */
export function inPopulation(entry) {
  if (entry.type !== "feat" && entry.type !== "action") return false;
  if (entry.actionType !== "action" && entry.actionType !== "free") return false;
  if (entry.selfEffect) return false;
  return (entry.traits ?? []).some((t) => POPULATION_TRAITS.has(t));
}

/** The item shape parseTargetedFeat reads, from an audit entry. */
export function asItem(entry, bypassClassGate = false) {
  return {
    type: entry.type,
    slug: entry.slug,
    name: entry.name,
    system: {
      actionType: { value: entry.actionType },
      actions: { value: entry.actions },
      traits: { value: bypassClassGate ? [...entry.traits, "fighter"] : entry.traits },
      frequency: entry.frequency,
      selfEffect: null,
      description: { value: entry.description },
    },
  };
}

/** Classify one entry; the class-trait gate is bypassed so the shapes
 * themselves are what is measured. */
export function classifyEntry(entry) {
  if (spendsMythicPoints(entry.description)) return { outcome: "mythicPointExcluded", reason: "spends Mythic Points (#1117)" };
  const { descriptor, reason } = explainTargetedFeat(asItem(entry, true));
  if (descriptor) return { outcome: "parses", shape: descriptor.shape, reason: null };
  const partial = /unmodeled|mechanics before|no rider|requirement outside|weapon requirement|unmodeled duration/.test(reason ?? "");
  return { outcome: partial ? "partial" : "unsupported", reason };
}

const COST_RANK = { 0: 0, 1: 1, 2: 2, 3: 3 };
const OUTCOME_RANK = { parses: 0, partial: 1, unsupported: 2, mythicPointExcluded: 3 };

/** Rows ranked by outcome, then by cost (cheap first), then by slug --
 * deterministic. */
export function runAudit(entries) {
  return entries
    .filter(inPopulation)
    .map((e) => ({
      slug: e.slug,
      name: e.name,
      traits: e.traits,
      actionType: e.actionType,
      actions: e.actions,
      ...classifyEntry(e),
    }))
    .sort(
      (a, b) =>
        OUTCOME_RANK[a.outcome] - OUTCOME_RANK[b.outcome] ||
        (COST_RANK[a.actionType === "free" ? 0 : a.actions] ?? 9) - (COST_RANK[b.actionType === "free" ? 0 : b.actions] ?? 9) ||
        a.slug.localeCompare(b.slug),
    );
}

async function readPackDocs(systemPacksDir, packName, scratch) {
  const { extractPack } = await import("@foundryvtt/foundryvtt-cli");
  const system = JSON.parse(readFileSync(join(systemPacksDir, "..", "system.json"), "utf8"));
  const decl = (system.packs ?? []).find((p) => p.name === packName);
  if (!decl) throw new Error(`pack ${packName} not declared in system.json`);
  const srcDir = join(systemPacksDir, "..", decl.path);
  const copyDir = join(scratch, "copy", packName);
  const extractDir = join(scratch, "extract", packName);
  mkdirSync(extractDir, { recursive: true });
  cpSync(srcDir, copyDir, { recursive: true, filter: (s) => basename(s) !== "LOCK" });
  await extractPack(copyDir, extractDir, { log: false });
  return readdirSync(extractDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(extractDir, f), "utf8")));
}

function toEntry(doc, pack) {
  const sys = doc.system ?? {};
  return {
    name: doc.name,
    slug: sys.slug ?? doc.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    pack,
    type: doc.type,
    actionType: sys.actionType?.value ?? null,
    actions: sys.actions?.value ?? null,
    traits: sys.traits?.value ?? [],
    frequency: sys.frequency ?? null,
    selfEffect: sys.selfEffect ?? null,
    description: sys.description?.value ?? "",
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const packsDir = process.env.PF2E_SYSTEM_PACKS_DIR ?? "/srv/foundry/data/Data/systems/pf2e/packs";
  if (!existsSync(packsDir)) {
    console.error(`PF2E_SYSTEM_PACKS_DIR (${packsDir}) does not exist; nothing written.`);
    process.exit(1);
  }
  const scratch = mkdtempSync(join(tmpdir(), "audit-archetype-"));
  try {
    const entries = [];
    for (const pack of ["feats-srd", "actionspf2e"]) {
      for (const doc of await readPackDocs(packsDir, pack, scratch)) entries.push(toEntry(doc, `pf2e.${pack}`));
    }
    const population = entries.filter(inPopulation).sort((a, b) => a.slug.localeCompare(b.slug));
    const rows = runAudit(population);
    const counts = {};
    for (const r of rows) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
    const out = {
      source: "pf2e system compendia (feats, actions): action/free-action feats with an archetype or mythic trait and no selfEffect, classified by tools/audit-archetype-feats.mjs against #947's shapes (#998)",
      counts,
      entries: rows.map((r) => ({ ...population.find((e) => e.slug === r.slug), ...r })),
    };
    writeFileSync(join(root, "tests/fixtures/archetype-mythic-feat-audit.json"), JSON.stringify(out, null, 1) + "\n");
    console.log(counts);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
