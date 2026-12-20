// #3041 WIRING (a rule that exists but is never reached passes unit tests and fails live): Consume Flesh for Skaveling, Kanker, Ghast Cultist and
// Yurgak, and the Demom's There, There, through the REAL entry points: getPendingAgentTurn offers them, applyAgentDecision executes them
// (executeNpcSelfCandidate -> the corpse executor / the grab-save executor -> the real applyNpcSelfHeal), recordAgentAction logs the card.
// Real pf2e 8.7.2 items from the committed slices; each case runs with plain and live-shaped stand-ins (Collection tokens, Set traits).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setCorpseTable } from "../scripts/npc-corpse-table.mjs";
import { setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installNine, corpseWorld, holdWorld, corpseToken, record, CORPSE_SLICE, MODULE_ID } from "./helpers/requirement-nine-fixture.mjs";

let api;
beforeAll(async () => { api = await import("../scripts/dungeon-combat.mjs"); });

const EFFECT = CORPSE_SLICE.effects[0];
const effectDoc = { slug: "effect-consume-flesh", name: EFFECT.effect.name, system: EFFECT.effect.system, toObject() { return { _id: "x", name: this.name, type: "effect", img: "i.webp", system: structuredClone(this.system) }; } };
beforeEach(() => { installNine({ docs: { [EFFECT.uuid]: effectDoc } }); });
afterEach(() => { setCorpseTable(null); setGrabSaveTable(null); vi.restoreAllMocks(); });

const offers = async (w, name) => (await api.getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.name === name);
const decide = (w, targetId) => api.applyAgentDecision(w.combat, "npc", `npcSelf:${w.item.id}:${targetId}`, "r");
const lastLog = (w) => w.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const fresh = (id = "c1", extra = {}) => corpseToken(id, 2, 1, record(10_000 - 120, extra));

describe.each([[false], [true]])("Consume Flesh through the real turn (live shape %s)", (live) => {
  const CASES = [
    ["Skaveling", "3d6", 5], // "1d6 plus 1d6 for every 2 levels" at level 5
    ["Kanker", "7d6", 12],
    ["Ghast Cultist", "5d6", 7],
    ["Yurgak", "7d6", 14],
  ];
  describe.each(CASES)("%s", (actorName, dice, level) => {
    it(`is offered for an adjacent corpse that died within the hour, and not for a stale, far or already eaten one`, async () => {
      const corpses = [fresh("ok"), corpseToken("stale", 1, 2, record(10_000 - 3601)), corpseToken("far", 6, 1, record(10_000 - 60)),
        corpseToken("eaten", 0, 1, record(10_000 - 60, { consumedBy: ["Scene.s.Token.npc:consume-flesh"] }))];
      const w = corpseWorld({ actorName, corpses, live, level });
      const entries = await offers(w, "Consume Flesh");
      expect(entries.map((e) => e.targetId)).toEqual(["ok"]);
      expect(entries[0]).toMatchObject({ type: "npcSelf", slug: "consume-flesh", cost: 1 });
      expect(entries[0].summary).toContain(dice);
    });
    it(`heals ${dice}, marks the corpse eaten for this creature and refuses a second use on it`, async () => {
      const w = corpseWorld({ actorName, corpses: [fresh("c1")], live, level });
      expect(await offers(w, "Consume Flesh")).toHaveLength(1);
      await decide(w, "c1");
      expect(Roll.formulas).toContain(dice);
      expect(w.npc.actor.system.attributes.hp.value).toBe(19); // 10 + the stubbed roll of 9
      expect(w.corpses[0].flag.consumedBy).toEqual(["Scene.s.Token.npc:consume-flesh"]);
      expect(w.item.toMessage).toHaveBeenCalledTimes(1);
      expect(lastLog(w).result.tone).toBe("success");
      expect(await offers(w, "Consume Flesh")).toEqual([]);
      const again = await decide(w, "c1");
      expect(again === null || w.item.toMessage.mock.calls.length === 1).toBe(true);
      expect(w.npc.actor.system.attributes.hp.value).toBe(19);
    });
    it("is not offered once its text changes", async () => {
      const w = corpseWorld({ actorName, corpses: [fresh("c1")], live, level });
      w.item.system.description.value += "<p>Extra.</p>";
      expect(await offers(w, "Consume Flesh")).toEqual([]);
    });
  });

  it("Yurgak: the +1 status bonus to skill checks lasts 1 minute (world time, not combat-scoped), and the memory sentence reaches the card", async () => {
    const w = corpseWorld({ actorName: "Yurgak", corpses: [fresh("c1")], live, level: 14 });
    await decide(w, "c1");
    expect(w.effects).toHaveLength(1);
    const fx = w.effects[0];
    expect(fx.name).toBe("Effect: Consume Flesh");
    expect(fx.system.rules).toEqual([{ key: "FlatModifier", selector: "skill-check", type: "status", value: 1 }]);
    expect(fx.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(fx.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(fx.flags[MODULE_ID].endsWithCombat).toBeFalsy();
    expect(JSON.stringify(lastLog(w))).toMatch(/memories/);
  });
  it("Yurgak: a second corpse refreshes the effect, never two at once", async () => {
    const w = corpseWorld({ actorName: "Yurgak", corpses: [fresh("a"), corpseToken("b", 1, 2, record(10_000 - 60))], live, level: 14 });
    await decide(w, "a");
    w.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining = 3;
    const rolledBefore = Roll.formulas.length;
    await decide(w, "b");
    expect(Roll.formulas.length, "the second corpse was consumed (healed again)").toBeGreaterThan(rolledBefore);
    expect(w.effects).toHaveLength(1);
  });
  it("Skaveling, Kanker and Ghast Cultist gain no effect", async () => {
    for (const [actorName, level] of [["Skaveling", 5], ["Kanker", 12], ["Ghast Cultist", 7]]) {
      const w = corpseWorld({ actorName, corpses: [fresh("c1")], live, level });
      await decide(w, "c1");
      expect(w.effects, actorName).toEqual([]);
    }
  });
});

describe.each([[false], [true]])("There, There through the real turn (live shape %s)", (live) => {
  it("is offered only against a creature the demom holds Grabbed, never an unheld one, one held by someone else or the demom itself", async () => {
    const w = holdWorld({ live, held: [{ id: "h1", gx: 2, gy: 1 }], others: [{ id: "free", gx: 1, gy: 2, conds: ["grabbed"] }, { id: "theirs", gx: 0, gy: 1, conds: ["grabbed"], holder: "someoneElse" }] });
    const entries = await offers(w, "There, There");
    expect(entries.map((e) => e.targetId)).toEqual(["h1"]);
    expect(entries[0]).toMatchObject({ family: "grabSave", cost: 1 });
    expect(entries[0].summary).toMatch(/10/);
  });
  it("is not offered while nothing is held, or when the held creature is no longer Grabbed", async () => {
    expect(await offers(holdWorld({ live, held: [], others: [{ id: "free", gx: 2, gy: 1 }] }), "There, There")).toEqual([]);
    expect(await offers(holdWorld({ live, held: [{ id: "h1", gx: 2, gy: 1, conds: [] }] }), "There, There")).toEqual([]);
  });
  it("restores 10 HP to the held creature and changes nothing else", async () => {
    Roll.total = 10;
    const w = holdWorld({ live, held: [{ id: "h1", gx: 2, gy: 1, hp: { value: 15, max: 40 } }], others: [{ id: "free", gx: 1, gy: 2, hp: { value: 15, max: 40 } }] });
    const [h1] = w.held;
    const conditionsBefore = JSON.stringify(h1.actor.conditions);
    await decide(w, "h1");
    expect(Roll.formulas).toContain("10");
    expect(h1.actor.system.attributes.hp.value).toBe(25);
    expect(w.npc.actor.system.attributes.hp.value).toBe(20);
    expect(w.others[0].actor.system.attributes.hp.value).toBe(15);
    expect(JSON.stringify(h1.actor.conditions)).toBe(conditionsBefore);
    expect(h1.actor.increaseCondition).not.toHaveBeenCalled();
    expect(w.npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(h1.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(lastLog(w).result.text).toMatch(/10 HP/);
  });
  it("never heals past the maximum", async () => {
    Roll.total = 10;
    const w = holdWorld({ live, held: [{ id: "h1", gx: 2, gy: 1, hp: { value: 35, max: 40 } }] });
    await decide(w, "h1");
    expect(w.held[0].actor.system.attributes.hp.value).toBe(40);
  });
  it("is not offered once its text changes", async () => {
    const w = holdWorld({ live, held: [{ id: "h1", gx: 2, gy: 1 }] });
    w.item.system.description.value = w.item.system.description.value.replace("10[healing]", "11[healing]");
    expect(await offers(w, "There, There")).toEqual([]);
  });
});
