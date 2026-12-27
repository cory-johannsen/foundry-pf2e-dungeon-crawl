/**
 * Audit (#1046): which `feat-effects` carry a TokenMark AND a toggleable
 * RollOption, and can each toggle be mapped to a single action type?
 * Writes tests/fixtures/marked-toggle-audit.json so the test needs no packs.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-toggle-marked-effects.mjs
 *
 * The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs). A LevelDB
 * pack (a live install) is COPIED (minus LOCK) into a scratch dir and extracted
 * from the copy; nothing under the data directory is written.
 */
import { writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { readPackDocs } from "./lib/pf2e-pack-docs.mjs";
import { sluggify } from "./lib/choice-effect-classify.mjs";

/** The system slug: a live compiled pack carries `system.slug`; the checkout JSON does not (#2182, as #2700). */
const slugOf = (doc) => doc?.system?.slug ?? sluggify(doc?.name);

const isToggle = (r) => r?.key === "RollOption" && r.toggleable === true;

/** Actions the toggle(s) benefit: `action:<x>` tokens in the predicates of
 * rules that depend on a toggle option, plus those of the rules they adjust
 * (an AdjustModifier shares its target modifier's `slug`), plus "strike" when
 * the toggle's domain is a Strike roll domain. */
function actionsOf(rules, toggles) {
  const out = new Set();
  const collect = (v) => {
    if (typeof v === "string") {
      const m = v.match(/^action:([\w-]+)$/);
      if (m) out.add(m[1]);
    } else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") Object.values(v).forEach(collect);
  };
  const mentions = (v, opt) =>
    typeof v === "string" ? v === opt : Array.isArray(v) ? v.some((x) => mentions(x, opt))
      : v && typeof v === "object" ? Object.values(v).some((x) => mentions(x, opt)) : false;
  const options = toggles.map((t) => t.option);
  const dependents = rules.filter((r) => !isToggle(r) && options.some((o) => mentions(r?.predicate, o)));
  const slugs = new Set(dependents.map((r) => r.slug).filter(Boolean));
  for (const r of dependents) collect(r.predicate);
  for (const r of rules) if (r.slug && slugs.has(r.slug)) collect(r.predicate);
  for (const t of toggles) {
    if (/^(strike|attack|weapon|damage)/.test(t.domain ?? "") || /^(strike|attack)-/.test(t.domain ?? "")) out.add("strike");
  }
  return [...out].sort();
}

export function auditToggleMarkedEffects(effects) {
  const rows = [];
  for (const eff of effects) {
    const rules = eff?.system?.rules ?? [];
    const marks = rules.filter((r) => r?.key === "TokenMark");
    const toggles = rules.filter(isToggle);
    if (marks.length === 0 || toggles.length === 0) continue;
    const actions = actionsOf(rules, toggles);
    const hasSub = toggles.some((t) => Array.isArray(t.suboptions) && t.suboptions.length > 0);
    let classification = "table";
    let reason = "single toggle, single action";
    if (toggles.length !== 1) { classification = "unsupported"; reason = `${toggles.length} toggles`; }
    else if (hasSub) { classification = "unsupported"; reason = "toggle has suboptions"; }
    else if (actions.length !== 1) { classification = "unsupported"; reason = `${actions.length} distinct actions`; }
    rows.push({
      slug: slugOf(eff),
      markSlug: marks[0].slug ?? null,
      toggles: toggles.map((t) => ({ option: t.option, domain: t.domain ?? null })),
      actions,
      classification,
      reason,
    });
  }
  return rows;
}

/** The fixture document (rows plus the kept effects' rules) for a list of feat-effect documents. */
export function buildToggleAudit(effects) {
  const rows = auditToggleMarkedEffects(effects).sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
  const kept = new Set(rows.map((r) => r.slug));
  return {
    generatedFrom: "pf2e feat-effects pack",
    totalEffects: effects.length,
    rows,
    effects: effects
      .filter((e) => kept.has(slugOf(e)))
      .map((e) => ({ slug: slugOf(e), rules: e.system.rules }))
      .sort((a, b) => a.slug.localeCompare(b.slug)),
  };
}

async function main() {
  const packsDir = pf2eDataDirOrExit();
  const scratch = mkdtempSync(join(tmpdir(), "toggle-audit-"));
  let effects;
  try {
    effects = await readPackDocs(packsDir, "feat-effects", { scratchDir: scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const out = buildToggleAudit(effects);
  const rows = out.rows;
  const dest = resolve(fileURLToPath(new URL("../tests/fixtures/marked-toggle-audit.json", import.meta.url)));
  writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
  const tbl = rows.filter((r) => r.classification === "table").length;
  console.log(`effects=${effects.length} markedToggle=${rows.length} table=${tbl} unsupported=${rows.length - tbl}`);
  for (const r of rows) console.log(`${r.classification}\t${r.slug}\t${r.actions.join(",")}\t${r.reason}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
