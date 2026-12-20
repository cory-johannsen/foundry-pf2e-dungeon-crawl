/**
 * Audit (#2974): which cast sound category each pf2e spell that rolls nothing maps to.
 * Writes tests/fixtures/spell-sound-audit.json (category per spell slug, counts, the generic list), so a ratchet
 * test (tests/spell-sound-audit.test.mjs) fails when a pack spell changes category, or a rule or override changes,
 * without the fixture being regenerated and reviewed.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-spell-sounds.mjs
 *
 * The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs). Names, slugs and traits only; no audio.
 */
import { writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { readPackDocs } from "./lib/pf2e-pack-docs.mjs";
import { CAST_SLOTS, castSlotForSpell, spellRollsNothing } from "../scripts/spell-cast-sounds.mjs";

const sluggify = (name) =>
  String(name ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** The audit for a list of pack spell documents: pure, deterministic, sorted. */
export function buildSpellSoundAudit(docs) {
  const spells = (docs ?? []).filter((d) => d?.type === "spell");
  const categories = {};
  let nonRolling = 0;
  for (const d of spells) {
    if (spellRollsNothing(d) !== true) continue;
    nonRolling++;
    const slug = d.system?.slug || sluggify(d.name);
    categories[slug] = castSlotForSpell(d);
  }
  const sorted = Object.fromEntries(Object.entries(categories).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const counts = Object.fromEntries(CAST_SLOTS.map((k) => [k, 0]));
  for (const slot of Object.values(sorted)) counts[slot]++;
  return {
    generatedFrom: "pf2e spells pack",
    totalSpells: spells.length,
    nonRolling,
    counts,
    generic: Object.keys(sorted).filter((s) => sorted[s] === "castGeneric"),
    categories: sorted,
  };
}

async function main() {
  const packsDir = pf2eDataDirOrExit();
  const scratch = mkdtempSync(join(tmpdir(), "spell-sound-audit-"));
  let docs;
  try {
    docs = await readPackDocs(packsDir, "spells", { scratchDir: scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const out = buildSpellSoundAudit(docs);
  const dest = resolve(fileURLToPath(new URL("../tests/fixtures/spell-sound-audit.json", import.meta.url)));
  writeFileSync(dest, JSON.stringify(out, null, 1) + "\n");
  console.log(`spells=${out.totalSpells} nonRolling=${out.nonRolling}`);
  for (const [k, v] of Object.entries(out.counts)) console.log(`${k}\t${v}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
