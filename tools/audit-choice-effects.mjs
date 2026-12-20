/**
 * Audit (#3147): every pf2e effect that carries a ChoiceSet or GrantItem, classified by why the AI
 * vocabulary hides it, the kind of choice, who offers it, and whether it is a candidate for
 * CHOICE_EFFECT_ALLOWLIST. LISTS candidates only; adds nothing to the allowlist.
 * Writes tests/fixtures/choice-effects-audit.json (tests/choice-effects-audit-ratchet.test.mjs
 * keeps it current and fails on an effect without a row).
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-choice-effects.mjs
 *
 * The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs). Nothing under it is written.
 */
import { writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { readPackDocs } from "./lib/pf2e-pack-docs.mjs";
import { buildChoiceEffectAudit } from "./lib/choice-effect-classify.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";

// The packs whose effects a feat or action can link (campaign-effects holds no linked feat effect and is not listed).
export const EFFECT_PACKS = ["feat-effects", "spell-effects", "equipment-effects", "other-effects"];
export const FEAT_PACKS = ["feats", "actions"];

/** Reviewed allowlist slugs plus the targeted Unfazed Assessment (TARGETED_SELF_EFFECT_ALLOWLIST, #922). */
export const allowedSlugs = () => new Set([...Object.keys(CHOICE_EFFECT_ALLOWLIST), "unfazed-assessment"]);

export const renderAudit = (audit) => JSON.stringify(audit, null, 1) + "\n";

/** Reads the packs and builds the audit; also returns the raw effects (for the ratchet's added-effect check). */
export async function loadChoiceEffectAudit(packsDir, scratchDir) {
  const effects = [];
  for (const pack of EFFECT_PACKS) for (const doc of await readPackDocs(packsDir, pack, { scratchDir })) effects.push({ pack, doc });
  const feats = [];
  for (const pack of FEAT_PACKS) feats.push(...(await readPackDocs(packsDir, pack, { scratchDir })));
  const audit = buildChoiceEffectAudit({ effects, feats, allowedSlugs: allowedSlugs(), source: "pf2e system 8.7.2 packs (feat/spell/equipment/other effects): every effect carrying a ChoiceSet or GrantItem rule, linked to feats and actions through system.selfEffect" });
  return { audit, effects };
}

async function main() {
  const packsDir = pf2eDataDirOrExit();
  const scratch = mkdtempSync(join(tmpdir(), "choice-effects-audit-"));
  let audit;
  try {
    ({ audit } = await loadChoiceEffectAudit(packsDir, scratch));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const dest = resolve(fileURLToPath(new URL("../tests/fixtures/choice-effects-audit.json", import.meta.url)));
  writeFileSync(dest, renderAudit(audit));
  console.log(JSON.stringify(audit.counts));
  for (const r of audit.rows.filter((x) => x.status.startsWith("candidate"))) console.log(`${r.status}\t${r.name}\t${r.feats.map((f) => f.slug).join(",")}\t${r.reason}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
