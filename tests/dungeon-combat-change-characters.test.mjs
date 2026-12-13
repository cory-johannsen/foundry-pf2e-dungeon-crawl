// #2130 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): Taljjae's Change Characters
// and Second Act through the REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries ->
// buildNpcSelfVocabulary/Candidates. Execution: applyAgentDecision -> executeNpcSelfCandidate -> the swap (items, heal, record,
// once-per-round recharge). Second Act: emitTurnStart(combat) with the deps dungeon-combat.mjs registers (the module's updateCombat hook
// calls exactly this). Every actor and item is built from the REAL pf2e 8.7.2 Taljjae stat blocks; nothing here calls the swap or an
// executor directly. Written BEFORE the implementation: the first run is the red.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { MODULE_ID, PACK_ACTORS, MASKS, taljjaeSetup, turnState, namesOf, changeFlag, itemNamed, pickChange, pending } from "./helpers/taljjae-fixture.mjs";

let api;
let trigger;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
  trigger = await import("../scripts/turn-start-feat-trigger.mjs");
});
afterEach(() => { vi.restoreAllMocks(); });

const SHARED = PACK_ACTORS.Taljjae.items.map((i) => i.name);
const offers = (p) => p.npcSelfVocabulary.filter((e) => e.family === "changeCharacters");
const decide = (s) => api.applyAgentDecision(s.combat, "taljjae", `npcSelf:${itemNamed(s, "Change Characters").id}`, "r");
const recharge = (s) => s.combat.getFlag(MODULE_ID, "abilityRecharge")?.taljjae?.["change-characters"];
const nextTurn = (s) => {
  s.combat.round += 1;
  Object.assign(turnState(s.combat), { round: s.combat.round, actionsRemaining: 3, stanceUsed: false, maneuverPicks: [], lastAction: null });
};

describe("the pinned texts (real pack items, all eight stat blocks)", () => {
  it.each(Object.values(PACK_ACTORS).map((a) => [a.name, a]))("%s: Change Characters and Second Act hash to the pinned values", (_n, a) => {
    expect(descriptionHash(a.items.find((i) => i.name === "Change Characters").system.description.value)).toBe("0550bf1aecd60c");
    expect(descriptionHash(a.items.find((i) => i.name === "Second Act").system.description.value)).toBe("04b21eab630284");
  });
});

describe("the real turn builder offers Change Characters", () => {
  it.each([[true], [false]])("offers one 1-action stance entry (live shape %s) and no entry for Second Act", async (live) => {
    const s = taljjaeSetup({ live });
    const p = await pending(api, s);
    expect(offers(p).map((e) => [e.cost, e.slug, e.name, e.itemId, e.traits, e.targetId])).toEqual([[1, "change-characters", "Change Characters", itemNamed(s, "Change Characters").id, ["stance"], null]]);
    expect(offers(p)[0].summary).toMatch(/mask/i);
    expect(p.npcSelfVocabulary.some((e) => e.name === "Second Act")).toBe(false);
  });
  it.each(MASKS.map((m) => [m]))("the plain Taljjae and %s as the worn mask are offered", async (mask) => {
    const persona = mask.match(/\(The (\w+)\)/)[1];
    expect(offers(await pending(api, taljjaeSetup({ persona })))).toHaveLength(1);
  });
  it("the plain Taljjae is offered too", async () => {
    expect(offers(await pending(api, taljjaeSetup({ persona: null })))).toHaveLength(1);
  });
  it("is not offered with a changed text, a recharging slug, no action left, no mask to choose, or on a character", async () => {
    const changed = taljjaeSetup({ itemMutate: (docs) => { docs.find((d) => d.name === "Change Characters").system.description.value += "<p>Extra.</p>"; } });
    expect(offers(await pending(api, changed))).toEqual([]);
    const recharging = taljjaeSetup();
    recharging.combat.setFlag(MODULE_ID, "abilityRecharge", { taljjae: { "change-characters": { availableAtRound: 2 } } });
    expect(offers(await pending(api, recharging))).toEqual([]);
    expect(offers(await pending(api, taljjaeSetup({ actions: 0 })))).toEqual([]);
    const onlyWorn = taljjaeSetup({ flags: { [MODULE_ID]: { changeCharacters: { worn: MASKS[4], wornThisCycle: [], broken: MASKS.filter((m) => m !== MASKS[4]), uses: {} } } } });
    expect(offers(await pending(api, onlyWorn))).toEqual([]);
    const pc = taljjaeSetup();
    pc.actor.type = "character";
    expect(offers(await pending(api, pc))).toEqual([]);
  });
});

describe("the real decision path executes Change Characters", () => {
  it("swaps the Hero's items for the Hermit's, keeps every shared item and effect, heals 25, records the cycle, spends 1 action and the one-round recharge", async () => {
    const s = taljjaeSetup({ hp: 100, effects: [{ name: "Effect: Probe", type: "effect" }], picks: [pickChange()] });
    await pending(api, s);
    await decide(s);
    const names = namesOf(s);
    for (const gone of ["Cometfall Arrow", "Double Shot", "Longbow"]) expect(names).not.toContain(gone);
    for (const kept of SHARED) expect(names).toContain(kept);
    expect(names).toContain("Effect: Probe");
    expect(namesOf(s, "spell")).toHaveLength(13);
    expect(namesOf(s)).toContain("Flexible Counterspell");
    expect(s.actor.system.attributes.hp.value).toBe(125);
    expect(changeFlag(s)).toMatchObject({ worn: MASKS[3], wornThisCycle: [MASKS[4]], broken: [] });
    expect(recharge(s)).toEqual({ availableAtRound: 2 });
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).stanceUsed).toBe(true);
    expect(globalThis.ChatMessage.create.mock.calls.some(([m]) => /Hermit/.test(m.content))).toBe(true);
  });
  it("heal never exceeds the maximum", async () => {
    const s = taljjaeSetup({ hp: 380, picks: [pickChange()] });
    await pending(api, s);
    await decide(s);
    expect(s.actor.system.attributes.hp.value).toBe(400);
  });
  it("is offered again next round and never returns to a worn mask until every unbroken mask has been worn", async () => {
    const s = taljjaeSetup({ picks: [pickChange()] });
    const worn = [];
    for (let n = 0; n < 6; n += 1) {
      const p = await pending(api, s, pickChange());
      expect(offers(p)).toHaveLength(1);
      await decide(s);
      worn.push(changeFlag(s).worn);
      expect(offers(await pending(api, s)), `change ${n}: round ${s.combat.round} recharge ${JSON.stringify(recharge(s))} actions ${turnState(s.combat).actionsRemaining}`).toEqual([]); // the same round: recharging
      nextTurn(s);
    }
    expect(new Set([MASKS[4], ...worn]).size).toBe(7);
  });
  it("a stale offer is re-checked at execution: a recharge that started after the offer stops the change", async () => {
    const s = taljjaeSetup({ hp: 100, picks: [pickChange()] });
    await pending(api, s);
    await s.combat.setFlag(MODULE_ID, "abilityRecharge", { taljjae: { "change-characters": { availableAtRound: 2 } } });
    await decide(s);
    expect(namesOf(s)).toContain("Longbow");
    expect(s.actor.system.attributes.hp.value).toBe(100);
    expect(changeFlag(s)).toBeUndefined();
  });
  it("a failed swap changes nothing: no items, no HP, no record, no recharge, no action; the GM is told", async () => {
    const s = taljjaeSetup({ hp: 100, picks: [pickChange()], failCreateAt: 0 });
    const before = namesOf(s);
    await pending(api, s);
    await decide(s);
    expect(namesOf(s)).toEqual(before);
    expect(s.actor.system.attributes.hp.value).toBe(100);
    expect(changeFlag(s)).toBeUndefined();
    expect(recharge(s)).toBeUndefined();
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(globalThis.ChatMessage.create.mock.calls.some(([m]) => m.whisper && /Change Characters/.test(m.content))).toBe(true);
  });
});

describe("Second Act at the start of the turn (emitTurnStart, the real hook)", () => {
  const fire = (s) => trigger.emitTurnStart(s.combat);
  it("at 200 HP changes characters free of the action cost, heals 25 and sets the once-per-round recharge, so Change Characters is not offered afterwards", async () => {
    const s = taljjaeSetup({ hp: 200 });
    await fire(s);
    expect(namesOf(s)).not.toContain("Longbow");
    expect(namesOf(s)).toContain("Flexible Counterspell");
    expect(s.actor.system.attributes.hp.value).toBe(225);
    expect(changeFlag(s).worn).toBe(MASKS[3]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(recharge(s)).toEqual({ availableAtRound: 2 });
    expect(offers(await pending(api, s))).toEqual([]);
  });
  it("at 201 HP does nothing", async () => {
    const s = taljjaeSetup({ hp: 201 });
    await fire(s);
    expect(namesOf(s)).toContain("Longbow");
    expect(changeFlag(s)).toBeUndefined();
    expect(recharge(s)).toBeUndefined();
  });
  it("does nothing once an action has been taken this turn", async () => {
    const s = taljjaeSetup({ hp: 100 });
    turnState(s.combat).actionsRemaining = 2;
    await fire(s);
    expect(namesOf(s)).toContain("Longbow");
  });
  it("does nothing while Change Characters is still recharging (its frequency is once per round)", async () => {
    const s = taljjaeSetup({ hp: 100 });
    await s.combat.setFlag(MODULE_ID, "abilityRecharge", { taljjae: { "change-characters": { availableAtRound: 2 } } });
    await fire(s);
    expect(namesOf(s)).toContain("Longbow");
    expect(s.actor.system.attributes.hp.value).toBe(100);
  });
  it("after Change Characters was used last round, Second Act fires at the next turn start", async () => {
    const s = taljjaeSetup({ hp: 100, picks: [pickChange()] });
    await pending(api, s);
    await decide(s);
    nextTurn(s);
    await s.combat.setFlag(MODULE_ID, "turnStartFired", null);
    await fire(s);
    expect(changeFlag(s).wornThisCycle).toHaveLength(2);
    expect(s.actor.system.attributes.hp.value).toBe(150);
  });
  it("fires once per turn start (the stamp), and not without the pinned Second Act text or the Change Characters item", async () => {
    const s = taljjaeSetup({ hp: 100 });
    await fire(s);
    await fire(s);
    expect(changeFlag(s).wornThisCycle).toHaveLength(1);
    const noText = taljjaeSetup({ hp: 100, itemMutate: (docs) => { docs.find((d) => d.name === "Second Act").system.description.value += "<p>Extra.</p>"; } });
    await fire(noText);
    expect(namesOf(noText)).toContain("Longbow");
    const noChange = taljjaeSetup({ hp: 100, itemMutate: (docs) => { docs.splice(docs.findIndex((d) => d.name === "Change Characters"), 1); } });
    await fire(noChange);
    expect(namesOf(noChange)).toContain("Longbow");
    expect(console.error).not.toHaveBeenCalled(); // declined cleanly by the guard, not by a caught exception
  });
  it("a failed swap changes nothing and tells the GM", async () => {
    const s = taljjaeSetup({ hp: 100, failCreateAt: 0 });
    const before = namesOf(s);
    await fire(s);
    expect(namesOf(s)).toEqual(before);
    expect(recharge(s)).toBeUndefined();
    expect(s.actor.system.attributes.hp.value).toBe(100);
  });
});
