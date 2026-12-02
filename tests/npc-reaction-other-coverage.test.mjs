import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyReactionItem } from "../scripts/npc-reaction-triggers.mjs";

// #961 coverage audit (#935's ratchet pattern). The fixture holds the REAL
// description text of every NPC reaction item (pf2e 8.5.0 bestiaries + Monster
// Core) whose Trigger the grammar recognizes, with the classification the
// parser produced when it was generated. Regenerate it (after confirming a
// change is an improvement) by re-running the parser over the pf2e packs.
const audit = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8"));

/** Floor for the number of offered (executable) reaction items; may only go up. */
const MIN_OFFERED = 19;

function classify(row) {
  const item = { id: "x", name: row.reaction, type: "action", system: { actionType: { value: "reaction" }, description: { value: row.html } } };
  const c = classifyReactionItem(item);
  return { trigger: c.trigger?.kind ?? null, effect: c.effect?.shape ?? null, offered: c.executable };
}

describe("#961 coverage audit over real reaction text", () => {
  it("every golden row still parses to the recorded trigger, effect and offered flag", () => {
    for (const row of audit.rows) {
      expect(classify(row), `${row.creature}: ${row.reaction}`).toEqual({
        trigger: row.trigger,
        effect: row.effect,
        offered: row.offered,
      });
    }
  });

  it("the recorded counts are consistent with the rows", () => {
    expect(audit.rows.length).toBe(audit.counts.withParsedTrigger);
    expect(audit.rows.filter((r) => r.offered).length).toBe(audit.counts.offered);
    const byTrigger = {};
    for (const r of audit.rows) byTrigger[r.trigger] = (byTrigger[r.trigger] ?? 0) + 1;
    expect(byTrigger).toEqual(audit.counts.byTrigger);
  });

  it("offered coverage never drops (monotonic ratchet)", () => {
    expect(audit.counts.offered).toBeGreaterThanOrEqual(MIN_OFFERED);
    expect(audit.rows.filter((r) => r.offered).length).toBeGreaterThanOrEqual(MIN_OFFERED);
  });

  it("only wired triggers with an executable shape are ever offered", () => {
    for (const r of audit.rows.filter((x) => x.offered)) {
      expect(["allyAttacked", "attackedInReach", "reactorHit", "proximityApproach", "proximityEndTurn", "proximityStartTurn"]).toContain(r.trigger);
      expect(r.effect).toBe("counterStrike");
    }
  });
});
