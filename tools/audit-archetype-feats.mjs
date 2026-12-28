#!/usr/bin/env node
// #998: ranked audit of the archetype/mythic targeted feats (action/free
// action, no selfEffect) against #947's shapes. Classifies each as
//   override            -- a reviewed hand-written entry in scripts/feat-action-overrides.mjs (#1118),
//                          a reviewed Magus feat in scripts/spellstrike.mjs MAGUS_FEATS (#1389),
//                          or a reviewed Gunslinger feat in scripts/firearm-state.mjs GUNSLINGER_FEATS (#1390)
//   parses              -- parses through the existing shapes as written today
//   partial             -- a shape recognizes some of it but not all
//   unsupported         -- no shape applies
//   mythicPointExcluded -- spends Mythic Points in text the closed #1117 phrases
//                          ("Spend a Mythic Point." / "Spend 1 Mythic Point." /
//                          "spend one or more additional Mythic Points") do not
//                          consume (never offered); a feat whose spend IS
//                          consumed is measured against the shapes like any
//                          other, with `mythicCost`/`extraSpend` recorded
//   spellshape / impulse-state / noMechanicalOutcome -- #999 reason codes
//   parses-with-state   -- (#1120) an impulse-state row whose only state is the
//                          closed kinetic predicates (row carries `requires`)
//   parses-with-modification -- (#1120) a spellshape row whose text is a closed
//                          modification kind (row carries `modification`)
// Usage: node tools/audit-archetype-feats.mjs [archetype-mythic|kineticist|caster|ancestry-skill|magus-gunslinger]
// and writes tests/fixtures/<group>-feat-audit.json plus the readable report
// docs/audits/<group>-feat-audit.md (#1229). Only `parses`
// rows may go in scripts/feat-action-allowlist.mjs.
//   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-archetype-feats.mjs
import { writeFileSync, mkdirSync, rmSync, mkdtempSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { readPackDocs } from "./lib/pf2e-pack-docs.mjs";
import { explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { parseMythicSpend, spendsMythicPoints } from "../scripts/feat-action-allowlist.mjs";
import { classifyImpulseState } from "../scripts/kinetic-state.mjs";
import { validateTriggerTable, matchTriggerEntry } from "../scripts/npc-trigger-abilities.mjs"; // #2166
import { classifySpellshape, ENERGY_ABLATION_PIN_HASH } from "../scripts/spellshape-state.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { findMagusFeat } from "../scripts/spellstrike.mjs";
import { findGunslingerFeat } from "../scripts/firearm-state.mjs";

export { spendsMythicPoints };

// #2166: the reviewed turn-start feats (data/npc-trigger-abilities.json, trigger `turnStart`: Imperious Aura, Effortless Impulse).
const TURN_START_TABLE = validateTriggerTable(JSON.parse(readFileSync(new URL("../data/npc-trigger-abilities.json", import.meta.url), "utf8"))).entries.filter((e) => e.trigger === "turnStart");

// #999: audit groups. Each is a population of action/free-action feats with no
// selfEffect, partitioned by trait. "archetype-mythic" is #998's own group.
const CLASS_TRAITS_947 = new Set(["fighter", "rogue", "champion", "swashbuckler", "monk", "ranger", "barbarian", "investigator", "thaumaturge"]);
const CASTER_TRAITS = new Set(["cleric", "wizard", "sorcerer", "druid", "witch", "oracle", "inventor", "psychic"]);
const ANCESTRY_SKILL_TRAITS = new Set(["ancestry", "skill", "general"]);
// #1871: Magus Spellstrike feats reviewed and left out on purpose, each with the ticket
// that tracks the mechanism it needs (the generic shape reason would only say
// "requirement outside the closed set").
export const MAGUS_LEFT_OUT = {
  "dispelling-spellstrike": "needs a counteract check against a spell of the target's choice; filed as #2226",
  "shattering-spellstrike": "needs an improvised weapon and breaking it; filed as #2227",
};
// #1879: the Gunslinger feats cut from the shot-modifier ticket, each with the mechanism it needs and the ticket that
// tracks it (the generic reason would only say "requirement outside the closed set").
// #2284: Siegebreaker and Blast Tackle are modelled now (siegebreaker.mjs), so none is left out.
export const GUNSLINGER_LEFT_OUT = {};
export const GROUPS = {
  // #997: magus and gunslinger classes (need Spellstrike/firearm state, not modeled).
  "magus-gunslinger": { fixture: "magus-gunslinger-feat-audit.json", match: (t) => t.includes("magus") || t.includes("gunslinger") },
  "archetype-mythic": { fixture: "archetype-mythic-feat-audit.json", match: (t) => t.some((x) => x === "archetype" || x === "mythic") },
  kineticist: { fixture: "kineticist-feat-audit.json", match: (t) => t.includes("kineticist") },
  caster: { fixture: "caster-feat-audit.json", match: (t) => !t.includes("kineticist") && t.some((x) => CASTER_TRAITS.has(x)) },
  "ancestry-skill": {
    fixture: "ancestry-skill-feat-audit.json",
    // Everything else: not already covered by #947's classes or another group.
    match: (t) =>
      t.some((x) => ANCESTRY_SKILL_TRAITS.has(x)) &&
      !t.some((x) => CLASS_TRAITS_947.has(x) || CASTER_TRAITS.has(x) || x === "kineticist" || x === "archetype" || x === "mythic"),
  },
};

/** Is this fixture/compendium entry in the audited population? */
export function inPopulation(entry, group = "archetype-mythic") {
  if (entry.type !== "feat" && entry.type !== "action") return false;
  if (entry.actionType !== "action" && entry.actionType !== "free") return false;
  // #4038: the one pinned spellshape whose selfEffect its executor applies itself (Energy Ablation) is audited like any spellshape.
  const pinnedSelfEffect = entry.slug === "energy-ablation" && descriptionHash(entry.description) === ENERGY_ABLATION_PIN_HASH;
  if (entry.selfEffect && !pinnedSelfEffect) return false;
  return GROUPS[group].match(entry.traits ?? []);
}

const stripHtml = (html) => String(html ?? "").replace(/<[^>]*>/g, " ");
// #999: closed phrase set for kinetic gate/aura state (not modeled, #1120).
const IMPULSE_STATE_RE = /kinetic aura|\bjunction\b|\bgate\b/i;
// Roll / condition / penalty / damage language. Absent everywhere in the text
// means the feat has no mechanical outcome (pure information, etc.).
const MECHANICAL_RE =
  /\b(strike|attack|saving throw|save|check|DC|damage|persistent|hit points|heal|restore|bonus|penalty|off-guard|flat-footed|frightened|sickened|stunned|slowed|clumsy|enfeebled|drained|dazzled|blinded|deafened|confused|fascinated|grabbed|immobilized|paralyzed|prone|restrained|fleeing|stupefied|concealed|invisible|hidden|speed|Stride|Step|Interact|Cast a Spell)\b|[+\u2212-]\d/i;
export const hasImpulseState = (description) => IMPULSE_STATE_RE.test(stripHtml(description));
export const hasMechanicalOutcome = (description) => MECHANICAL_RE.test(stripHtml(description));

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
export function classifyEntry(entry, group = "archetype-mythic") {
  // #999: spellshape is unconditional (a real trait, no text parsing) and checked
  // before the shapes -- even a spellshape feat that would parse is excluded (#1120).
  // The new codes apply to #999's groups only; #998's own fixture stays as shipped.
  const legacy = group === "archetype-mythic";
  // #1120: both exclusions are re-evaluated against the closed state predicates /
  // modification kinds; a row that does not reduce keeps its #999 reason code.
  if (!legacy && (entry.traits ?? []).includes("spellshape")) {
    const r = classifySpellshape(entry);
    return r.outcome === "spellshape" ? { outcome: "spellshape", reason: "modifies a following spell; needs pending-spellshape state (#1120)" } : { outcome: r.outcome, reason: null, modification: r.modification };
  }
  // #2166: a kineticist feat pinned by a reviewed turn-start table entry (name + description hash) is answered by it, not by the impulse-state reasons.
  if (group === "kineticist") {
    const turnStart = matchTriggerEntry(TURN_START_TABLE, { name: entry.name, system: { description: { value: entry.description } } });
    if (turnStart) return { outcome: "override", shape: `turnStart:${turnStart.key.split("|")[0]}`, reason: null };
  }
  if (group === "kineticist" && hasImpulseState(entry.description)) {
    const r = classifyImpulseState(entry);
    return r.outcome === "impulse-state" ? { outcome: "impulse-state", reason: r.reason } : { outcome: r.outcome, shape: r.shape, reason: null, requires: r.requires };
  }
  // #1389: a reviewed Magus feat (scripts/spellstrike.mjs MAGUS_FEATS, pinned to its
  // text; a drifted entry is not found) is modeled by its own executor.
  if (group === "magus-gunslinger") {
    const magusFeat = findMagusFeat(asItem(entry));
    if (magusFeat) return { outcome: "override", shape: `spellstrike:${magusFeat.kind}`, reason: null };
    if (MAGUS_LEFT_OUT[entry.slug]) return { outcome: "unsupported", reason: MAGUS_LEFT_OUT[entry.slug] };
    // #1390: likewise a reviewed Gunslinger feat (scripts/firearm-state.mjs GUNSLINGER_FEATS).
    const gunslingerFeat = findGunslingerFeat(asItem(entry));
    if (gunslingerFeat) return { outcome: "override", shape: `gunslinger:${gunslingerFeat.kind}`, reason: null };
    if (GUNSLINGER_LEFT_OUT[entry.slug]) return { outcome: "unsupported", reason: GUNSLINGER_LEFT_OUT[entry.slug] };
  }
  // #1118: a hand-reviewed override entry is the whole answer for its feat.
  const overridden = explainTargetedFeat(asItem(entry, true)).descriptor;
  if (overridden?.source === "override") return { outcome: "override", shape: overridden.shape, reason: null };
  // #1117: the archetype-mythic group's rows carry the spend columns.
  let mythicColumns = {};
  let mythicMeta;
  if (group === "archetype-mythic") {
    const spends = spendsMythicPoints(entry.description);
    mythicColumns = { spendsMythicPoints: spends };
    if (spends) {
      mythicMeta = parseMythicSpend(entry.description);
      if (!mythicMeta) return { outcome: "mythicPointExcluded", reason: "spends Mythic Points outside the closed phrases (#1117)", ...mythicColumns };
      mythicColumns = { ...mythicColumns, mythicCost: mythicMeta.mythicCost, ...(mythicMeta.extraSpend ? { extraSpend: mythicMeta.extraSpend } : {}) };
    }
  }
  const { descriptor, reason } = explainTargetedFeat(asItem(entry, true), { mythicMeta });
  if (descriptor) return { outcome: "parses", shape: descriptor.shape, reason: null, ...mythicColumns };
  if (!legacy && !hasMechanicalOutcome(entry.description)) return { outcome: "noMechanicalOutcome", reason: "no roll, condition, penalty or damage language" };
  const partial = /unmodeled|mechanics before|no rider|requirement outside|weapon requirement|unmodeled duration/.test(reason ?? "");
  return { outcome: partial ? "partial" : "unsupported", reason, ...mythicColumns };
}

const COST_RANK = { 0: 0, 1: 1, 2: 2, 3: 3 };
export const OUTCOME_RANK = { override: 0, parses: 0, "parses-with-state": 0, "parses-with-modification": 0, partial: 1, unsupported: 2, noMechanicalOutcome: 3, mythicPointExcluded: 4, "impulse-state": 4, spellshape: 5 };

/** #1229: report file name for a group, beside its fixture (.json -> .md). */
export function reportFileFor(group) {
  return GROUPS[group].fixture.replace(/\.json$/, ".md");
}

const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\r?\n|\r/g, " ");

function costCell(r) {
  if (r.actionType === "free") return "free";
  return r.actions == null ? "?" : String(r.actions);
}

function detailCell(r) {
  if (r.reason) return r.reason;
  if (r.modification) return `modification: ${r.modification.kind ?? r.modification}`;
  if (r.shape) return `shape: ${r.shape}` + (r.requires ? `; requires: ${Array.isArray(r.requires) ? r.requires.map((q) => q.type + (q.element ? `(${q.element})` : q.n ? `(${q.n})` : "")).join(", ") : r.requires}` : "");
  return "";
}

/** #1229: deterministic Markdown report for one audit group, built from the
 * fixture rows (row order preserved; sections in OUTCOME_RANK order). */
export function renderAuditReport(fixture, group) {
  const rows = fixture.entries ?? [];
  const byOutcome = new Map();
  for (const r of rows) {
    if (!byOutcome.has(r.outcome)) byOutcome.set(r.outcome, []);
    byOutcome.get(r.outcome).push(r);
  }
  const order = [...byOutcome.keys()];
  const known = order.filter((o) => o in OUTCOME_RANK).sort((a, b) => OUTCOME_RANK[a] - OUTCOME_RANK[b] || order.indexOf(a) - order.indexOf(b));
  const sections = [...known, ...order.filter((o) => !(o in OUTCOME_RANK))];
  const lines = [`# Feat audit: ${group}`, "", `Source: ${fixture.source ?? ""}`, ""];
  lines.push(`Counts: ${sections.map((o) => `${o}: ${byOutcome.get(o).length}`).join(", ") || "none"}`, "");
  lines.push(`Regenerate: \`PF2E_DATA_PACKS_DIR=... node tools/audit-archetype-feats.mjs ${group}\``, "");
  if (!rows.length) lines.push("_No rows._", "");
  for (const o of sections) {
    const rs = byOutcome.get(o);
    lines.push(`## ${o} (${rs.length})`, "", "| Feat | Slug | Cost | Mythic Points | Detail |", "| --- | --- | --- | --- | --- |");
    for (const r of rs) {
      const mythic = r.mythicCost == null ? "" : `${r.mythicCost}${r.extraSpend ? " +extra" : ""}`;
      lines.push(`| ${cell(r.name)} | ${cell(r.slug)} | ${costCell(r)} | ${cell(mythic)} | ${cell(detailCell(r))} |`);
    }
    lines.push("");
  }
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

/** Rows ranked by outcome, then by cost (cheap first), then by slug --
 * deterministic. */
export function runAudit(entries, group = "archetype-mythic") {
  return entries
    .filter((e) => inPopulation(e, group))
    .map((e) => ({
      slug: e.slug,
      name: e.name,
      traits: e.traits,
      actionType: e.actionType,
      actions: e.actions,
      ...classifyEntry(e, group),
    }))
    .sort(
      (a, b) =>
        OUTCOME_RANK[a.outcome] - OUTCOME_RANK[b.outcome] ||
        (COST_RANK[a.actionType === "free" ? 0 : a.actions] ?? 9) - (COST_RANK[b.actionType === "free" ? 0 : b.actions] ?? 9) ||
        a.slug.localeCompare(b.slug),
    );
}

/**
 * One canonical link form for a description, so the checkout JSON and the live compiled packs audit identically (#2700):
 * `@UUID[Compendium.pf2e.pack.Item.<id or name>]{Label}` and the label-less `@UUID[...Item.<name>]` both become
 * `@UUID[Compendium.pf2e.pack.Item]{Label}` (any document type).
 */
export function normalizeDescriptionLinks(html) {
  return String(html ?? "").replace(/@UUID\[([^\]]*)\](?:\{([^}]*)\})?/g, (m, ref, label) => {
    const segs = ref.split(".");
    if (segs[0] !== "Compendium" || segs.length < 5) return m; // Compendium.<system>.<pack>.<Type>.<id or name>
    const name = label ?? segs.slice(4).join(".");
    return `@UUID[${segs.slice(0, 4).join(".")}]{${name}}`;
  });
}

/** pf2e's sluggify for a document without `system.slug` (the checkout's JSON has none): drop apostrophes, then slug. */
export function auditSlug(name) {
  return name.replace(/['\u2019]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function toEntry(doc, pack) {
  const sys = doc.system ?? {};
  return {
    name: doc.name,
    slug: sys.slug ?? auditSlug(doc.name),
    pack,
    type: doc.type,
    actionType: sys.actionType?.value ?? null,
    actions: sys.actions?.value ?? null,
    traits: sys.traits?.value ?? [],
    frequency: sys.frequency ?? null,
    selfEffect: sys.selfEffect ?? null,
    description: normalizeDescriptionLinks(sys.description?.value),
  };
}

/** Every feat and action document of the pinned data, as audit entries. */
export async function loadAuditEntries(packsDir, scratchDir) {
  const entries = [];
  // The checkout names the packs feats / actions; a live install feats-srd / actionspf2e.
  // The entries keep the live names (the committed fixtures carry them).
  for (const [pack, names] of [["feats-srd", ["feats", "feats-srd"]], ["actionspf2e", ["actions", "actionspf2e"]]]) {
    for (const doc of await readPackDocs(packsDir, names, { scratchDir })) entries.push(toEntry(doc, `pf2e.${pack}`));
  }
  return entries;
}

const ROW_KEY_ORDER = ["name", "slug", "pack", "type", "actionType", "actions", "traits", "frequency", "selfEffect", "description", "outcome", "reason"];

/** A row with its keys in a fixed order (the leading keys, then the rest alphabetically) so a hand-edited row never churns the file. */
export function stableRow(row) {
  const rest = Object.keys(row).filter((k) => !ROW_KEY_ORDER.includes(k)).sort();
  return Object.fromEntries([...ROW_KEY_ORDER, ...rest].filter((k) => k in row).map((k) => [k, row[k]]));
}

/** One group's fixture, exactly as the tool writes it. */
export function buildGroupFixture(entries, group) {
  const population = entries.filter((e) => inPopulation(e, group)).sort((a, b) => a.slug.localeCompare(b.slug));
  const rows = runAudit(population, group);
  const counts = {};
  for (const r of rows) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
  return {
    source:
      group === "archetype-mythic"
        ? "pf2e system compendia (feats, actions): action/free-action feats with an archetype or mythic trait and no selfEffect, classified by tools/audit-archetype-feats.mjs against #947's shapes (#998)"
        : `pf2e system compendia (feats, actions): action/free-action feats in the "${group}" group with no selfEffect, classified by tools/audit-archetype-feats.mjs against #947's shapes (#999)`,
    ...(group === "archetype-mythic" ? {} : { group }),
    counts,
    entries: rows.map((r) => stableRow({ ...population.find((e) => e.slug === r.slug), ...r })),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const packsDir = pf2eDataDirOrExit();
  const scratch = mkdtempSync(join(tmpdir(), "audit-archetype-"));
  try {
    const entries = await loadAuditEntries(packsDir, scratch);
    const only = process.argv[2];
    for (const [group, def] of Object.entries(GROUPS)) {
      if (only && only !== group) continue;
      const out = buildGroupFixture(entries, group);
      writeFileSync(join(root, "tests/fixtures", def.fixture), JSON.stringify(out, null, 1) + "\n");
      mkdirSync(join(root, "docs/audits"), { recursive: true });
      writeFileSync(join(root, "docs/audits", reportFileFor(group)), renderAuditReport(out, group));
      console.log(group, out.counts);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
