import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyReactionItem } from "../scripts/npc-reaction-triggers.mjs";
import { reactionItemsFor, parseCrumbleDepthFeet } from "../scripts/npc-reactions.mjs";

// #961 coverage audit (#935's ratchet pattern). The fixture holds the REAL
// description text of every NPC reaction item (pf2e 8.5.0 bestiaries + Monster
// Core) whose Trigger the grammar recognizes, with the classification the
// parser produced when it was generated. Regenerate it (after confirming a
// change is an improvement) by re-running the parser over the pf2e packs.
const audit = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8"));

/** Floor for the number of offered (executable) reaction items; may only go up. */
const MIN_OFFERED = 29;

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
      expect(["counterStrike", "saveCondition"]).toContain(r.effect);
    }
  });
});

// #1422: the registry-driven ability-invoking/moving reactions (Slink, Crumble,
// Overwhelming Light). They are NOT derived counter-Strikes, so the derived
// audit above never counts them as `offered` (its rows keep effect null / not
// offered, and no derived count changes); this block pins their real text and
// that the registry recognizes each as the wired kind.
describe("#1422 registry-wired invoking reactions over real text", () => {
  const rows = audit.registryInvoking?.rows ?? [];
  const actorFor = (row) => ({
    type: "npc",
    items: [{ id: "x", name: row.reaction, type: "action", system: { actionType: { value: "reaction" }, description: { value: row.html } } }],
  });

  it("the fixture holds the three real items", () => {
    expect(rows.map((r) => r.reaction).sort()).toEqual(["Crumble", "Overwhelming Light", "Slink"]);
    expect(audit.registryInvoking?.offered).toBe(3);
  });

  it("each is recognized by the registry as its wired kind and trigger", () => {
    for (const row of rows) {
      const found = reactionItemsFor(actorFor(row));
      expect(found, row.reaction).toHaveLength(1);
      expect({ id: found[0].def.id, kind: found[0].def.kind, trigger: found[0].def.triggers[0] }, row.reaction).toEqual({
        id: row.defId,
        kind: row.kind,
        trigger: row.trigger,
      });
    }
  });

  it("Crumble's depth parses from the real text, and the derived grammar never double-offers any of them", () => {
    const crumble = rows.find((r) => r.reaction === "Crumble");
    expect(parseCrumbleDepthFeet(actorFor(crumble).items[0])).toBe(10);
    for (const row of rows) expect(classify(row).offered, row.reaction).toBe(false);
  });
});
