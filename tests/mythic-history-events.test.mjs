// #1117: Mythic Point events that are not an agent decision (Rewrite Fate, a
// gain trigger) are appended to the AI history (#953's agentLog) so the GM
// sees what a point was spent on or earned by.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { recordMythicEvent } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

beforeEach(() => installGlobals());

function setup({ hidden = false } = {}) {
  const hero = makeCombatant({ id: "hero", gx: 0, gy: 0, disposition: 1, type: "character" });
  hero.token.hidden = hidden;
  const foe = makeCombatant({ id: "foe", gx: 3, gy: 0, disposition: -1 });
  const combat = makeCombat(hero, [foe], { picks: [] });
  combat.round = 2;
  combat.turn = 1;
  return { hero, combat };
}
const event = { kind: "rewriteFate", summary: "Rewrite Fate", text: "rerolled with mythic proficiency", spent: 1, before: 2, after: 1 };

describe("recordMythicEvent", () => {
  it("appends a record carrying the spend, with a public summary and result", async () => {
    const { hero, combat } = setup();
    await recordMythicEvent(combat, hero, event);
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record).toMatchObject({
      combatantId: "hero",
      round: 2,
      type: "mythic",
      kind: "rewriteFate",
      cost: null,
      summary: "Rewrite Fate",
      result: { text: "rerolled with mythic proficiency", tone: "neutral" },
      visibility: "all",
      mythicSpent: 1,
      mythicBefore: 2,
      mythicAfter: 1,
    });
  });

  it("a gain is recorded as a negative spend", async () => {
    const { hero, combat } = setup();
    await recordMythicEvent(combat, hero, { kind: "gain", summary: "Avenger of Envy", text: "gained a Mythic Point", spent: -1, before: 1, after: 2 });
    expect(combat.getFlag(MODULE_ID, "agentLog")[0]).toMatchObject({ kind: "gain", mythicSpent: -1, mythicBefore: 1, mythicAfter: 2 });
  });

  it("is GM-only when the actor's token is hidden from players", async () => {
    const { hero, combat } = setup({ hidden: true });
    await recordMythicEvent(combat, hero, event);
    expect(combat.getFlag(MODULE_ID, "agentLog")[0].visibility).toBe("gm");
  });

  it("never throws", async () => {
    const { hero, combat } = setup();
    combat.setFlag = async () => {
      throw new Error("flag failed");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(recordMythicEvent(combat, hero, event)).resolves.toBeUndefined();
    await expect(recordMythicEvent(null, null, event)).resolves.toBeUndefined();
  });
});
