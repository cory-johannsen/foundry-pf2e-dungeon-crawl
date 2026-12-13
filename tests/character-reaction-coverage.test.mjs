import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { classifyCharacterReaction, CHARACTER_REACTION_GROUPS } from "../scripts/character-reaction-feats.mjs";

// #1031 coverage audit (#935/#961's ratchet pattern). The fixture holds the
// REAL description text of every pf2e character reaction feat (pf2e 8.5.0
// `feats` pack) with the classification recorded when it was generated.
// Regenerate with `npm run audit:character-reactions` (needs
// PF2E_DATA_PACKS_DIR, pf2e 8.7.2) after confirming a change is an improvement. The
// fixture, not the live packs, is the source of truth.
const data = checkPf2eDataDir();
it.skipIf(data.missing)("the pf2e data directory is the expected version (#1922)", () => {
  requirePf2eDataDir();
});

const audit = JSON.parse(readFileSync(new URL("./fixtures/character-reaction-audit.json", import.meta.url), "utf8"));

/** Floor for the number of offered reaction feats; may only go up. */
const MIN_OFFERED = 2;

const WIRED = ["allyAttacked", "attackedInReach", "reactorHit", "proximityApproach", "proximityEndTurn", "proximityStartTurn", "saveVsSpell"];

function classify(row) {
  // The group is recovered from the recorded row: category / traits are not
  // stored, so rebuild a minimal item that lands in the same group.
  const traitsByGroup = { class: ["fighter"], ancestry: [], archetype: [], "general-skill": [] };
  const categoryByGroup = { class: "class", ancestry: "ancestry", "general-skill": "general", archetype: "class" };
  const item = {
    name: row.item,
    type: "feat",
    system: {
      category: categoryByGroup[row.group] ?? "class",
      traits: { value: traitsByGroup[row.group] ?? [] },
      actionType: { value: "reaction" },
      description: { value: row.html },
    },
  };
  return classifyCharacterReaction(item, {});
}

describe("#1031 coverage audit over real character reaction text", () => {
  const rowsWithGroup = audit.rows.filter((r) => r.group && r.group !== "archetype");

  it("every grouped golden row still classifies as recorded", () => {
    for (const row of rowsWithGroup) {
      const c = classify(row);
      // The rebuilt item has no real traits (rage, finisher), so compare the
      // parts that do not depend on them.
      expect({ trigger: c.trigger?.kind ?? null, effect: c.effect?.shape ?? null, offered: c.executable }, row.item).toEqual({
        trigger: row.trigger,
        effect: row.effect,
        offered: row.offered,
      });
    }
  });

  it("the recorded counts are consistent with the rows", () => {
    expect(audit.rows.length).toBe(audit.counts.total);
    expect(audit.rows.filter((r) => r.offered).length).toBe(audit.counts.offered);
    const byReason = {};
    for (const r of audit.rows) byReason[r.reason ?? "offered"] = (byReason[r.reason ?? "offered"] ?? 0) + 1;
    expect(byReason).toEqual(audit.counts.byReason);
  });

  it("offered coverage never drops (monotonic ratchet)", () => {
    expect(audit.counts.offered).toBeGreaterThanOrEqual(MIN_OFFERED);
    expect(audit.rows.filter((r) => r.offered).length).toBeGreaterThanOrEqual(MIN_OFFERED);
  });

  it("only wired triggers with an executable shape are ever offered", () => {
    for (const r of audit.rows.filter((x) => x.offered)) {
      expect(WIRED, r.item).toContain(r.trigger);
      expect(["counterStrike", "saveBonus"], r.item).toContain(r.effect);
    }
  });

  it("no offered row is outside an enabled group", () => {
    for (const r of audit.rows.filter((x) => x.offered)) expect(CHARACTER_REACTION_GROUPS, r.item).toContain(r.group);
  });
});
