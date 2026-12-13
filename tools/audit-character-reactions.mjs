// #1031: coverage audit of every pf2e character reaction feat -- which group
// each belongs to, whether the Trigger/Effect grammar (+ reviewed overrides)
// recognizes it, and whether it is offered. Writes the golden file the
// ratchet test (tests/character-reaction-coverage.test.mjs) replays offline.
//   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-character-reactions.mjs [--check]
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { checkPf2eDataDir, pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { readPackDocs } from "./lib/pf2e-pack-docs.mjs";
import { CHARACTER_REACTION_GROUPS, classifyCharacterReaction } from "../scripts/character-reaction-feats.mjs";

const FIXTURE = fileURLToPath(new URL("../tests/fixtures/character-reaction-audit.json", import.meta.url));

/** `{rows, counts}` for the reaction feats in `items` (non-reactions ignored). */
export function auditCharacterReactions(items, { enabledGroups = new Set(CHARACTER_REACTION_GROUPS) } = {}) {
  const rows = [];
  for (const item of items) {
    if (item?.system?.actionType?.value !== "reaction") continue;
    const c = classifyCharacterReaction(item, { enabledGroups });
    rows.push({
      item: item.name,
      group: c.group,
      trigger: c.trigger?.kind ?? null,
      effect: c.effect?.shape ?? null,
      offered: c.executable,
      reason: c.reason,
      html: item?.system?.description?.value ?? "",
    });
  }
  rows.sort((a, b) => String(a.item).localeCompare(String(b.item)));
  const counts = { total: rows.length, byGroup: {}, offered: 0, offeredByGroup: {}, byReason: {} };
  for (const r of rows) {
    const g = r.group ?? "none";
    counts.byGroup[g] = (counts.byGroup[g] ?? 0) + 1;
    const reason = r.reason ?? "offered";
    counts.byReason[reason] = (counts.byReason[reason] ?? 0) + 1;
    if (r.offered) {
      counts.offered++;
      counts.offeredByGroup[g] = (counts.offeredByGroup[g] ?? 0) + 1;
    }
  }
  return { rows, counts };
}

async function loadFeats(packsDir) {
  const scratch = mkdtempSync(join(tmpdir(), "char-reaction-audit-"));
  try {
    // The checkout names the pack feats; a live install feats-srd.
    return await readPackDocs(packsDir, ["feats", "feats-srd"], { scratchDir: scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const packsDir = pf2eDataDirOrExit();
  const feats = (await loadFeats(packsDir)).filter((i) => i.type === "feat" && i.system?.actionType?.value === "reaction");
  const { rows, counts } = auditCharacterReactions(feats);
  if (process.argv.includes("--check")) {
    const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
    console.log(`offered now=${counts.offered} fixture=${fixture.counts.offered}`);
    if (counts.offered < fixture.counts.offered) process.exit(1);
    return;
  }
  const version = checkPf2eDataDir().version;
  const out = {
    generatedFrom: `pf2e ${version}`,
    counts,
    // Items outside every group are never classified further: their text is not needed to replay them.
    rows: rows.map((r) => (r.group ? r : { ...r, html: "" })),
  };
  writeFileSync(FIXTURE, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(counts, null, 2));
  for (const r of rows.filter((x) => x.offered)) console.log(`offered\t${r.group}\t${r.item}\t${r.trigger}\t${r.effect}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
