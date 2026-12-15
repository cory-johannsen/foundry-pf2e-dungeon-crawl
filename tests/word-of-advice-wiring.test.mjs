// #2831 Task 3 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): Word of Advice through the REAL
// entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary/Candidates. Execution:
// applyAgentDecision -> executeNpcSelfCandidate -> executeWordOfAdvice -> the real strideByPosture, npcStrikeSeries and rollAndApplyStrikeAtVariant
// and the real extra-damage helpers. The card: recordAgentAction -> describeAgentAction. Real Vizier dragon items from the pf2e 8.7.2 pack.
// Nothing here calls an executor or a builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setWordTable } from "../scripts/word-of-advice.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { wordSetup, pending, turnState, wordPick, MODULE_ID } from "./helpers/word-of-advice-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-word-of-advice": load("data/npc-word-of-advice.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setWordTable(null));
afterEach(() => { setWordTable(null); vi.restoreAllMocks(); });

const word = (p) => p.npcSelfVocabulary.filter((e) => e.family === "wordOfAdvice");
const decide = (s, targetId = "ally") => api.applyAgentDecision(s.combat, "dragon", `npcSelf:${s.item.id}:${targetId}`, "r");
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);

describe("the real turn builder offers Word of Advice", () => {
  it.each([[false], [true]])("one 1-action entry per AI ally within 60 feet, none for a player's character or an ally too far (live shape %s)", async (live) => {
    const s = wordSetup({
      live, tier: "ancient",
      allies: [{ id: "ally", gx: 3 }, { id: "ally2", gx: 5 }, { id: "player", gx: 3, agent: false }, { id: "far", gx: 20 }, { id: "ghost", gx: 3, noActor: true }],
      foes: [{ id: "foe", gx: 9 }],
    });
    const entries = word(await pending(api, s));
    expect(entries.map((e) => [e.targetId, e.cost, e.slug, e.itemId, e.name])).toEqual([["ally2", 1, "word-of-advice", s.item.id, "Word of Advice"], ["ally", 1, "word-of-advice", s.item.id, "Word of Advice"]]);
    expect(entries[0]).toMatchObject({ family: "wordOfAdvice", type: "npcSelf", affectedIds: ["ally2"] });
    expect(entries[0].afterStrike).toBeUndefined(); // the Strike is the ally's: the dragon's own MAP is not raised and it does not antagonize
    expect(entries[0].summary).toMatch(/\+4d6 fire/);
  });
  it("is not offered with no action left, a changed text, or a character actor", async () => {
    expect(word(await pending(api, wordSetup({ actions: 0 })))).toEqual([]);
    const changed = wordSetup();
    changed.item.system.description.value += "<p>Extra.</p>";
    expect(word(await pending(api, changed))).toEqual([]);
    const pc = wordSetup();
    pc.dragon.actor.type = "character";
    expect(word(await pending(api, pc))).toEqual([]);
  });
  it("is not offered a second time in the round (the module's recharge), and is offered again next round", async () => {
    const s = wordSetup({ picks: [wordPick()] });
    await pending(api, s);
    await decide(s);
    turnState(s.combat).maneuverPicks = [];
    expect(word(await pending(api, s))).toEqual([]);
    s.combat.round += 1;
    turnState(s.combat).actionsRemaining = 3;
    expect(word(await pending(api, s))).toHaveLength(1);
  });
  it("a used-up per-round counter would not hide it (the counter is not restored for a round)", async () => {
    const s = wordSetup({ live: true });
    s.item.system.frequency.value = 0;
    expect(word(await pending(api, s))).toHaveLength(1);
  });
});

describe("the real decision path executes Word of Advice", () => {
  it.each([[false], [true]])("a foe in reach: the ally Strikes at MAP 0 with its own Strike, +2d6 fire after the hit; the dragon spends 1 action and no MAP (live %s)", async (live) => {
    const s = wordSetup({ live, picks: [wordPick()], mapIncrement: 1, outcomes: ["success"] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled.map((r) => [r.allyId, r.variant])).toEqual([["ally", 0]]);
    const applied = s.foes[0].actor.applied;
    expect(applied.map((a) => a.instances)).toEqual([[{ type: "slashing", total: 8 }], [{ type: "fire", total: 8 }]]);
    expect(applied[1]).toMatchObject({ formula: "(2d6)[fire]", outcome: "success", altered: 1 });
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).mapIncrement).toBe(1);
  });
  it("a critical hit doubles the extra dice; a miss adds none", async () => {
    const crit = wordSetup({ picks: [wordPick()], outcomes: ["criticalSuccess"] });
    await pending(api, crit);
    await decide(crit);
    expect(crit.foes[0].actor.applied.at(-1)).toMatchObject({ formula: "(2d6)[fire]", outcome: "criticalSuccess", altered: 2 });
    const miss = wordSetup({ picks: [wordPick()], outcomes: ["failure"] });
    await pending(api, miss);
    await decide(miss);
    expect(miss.foes[0].actor.applied).toEqual([]);
    expect(miss.rolled).toHaveLength(1);
  });
  it("the module's damage seam runs after the extra damage: a foe the fire damage drops to 0 HP goes down", async () => {
    const s = wordSetup({ picks: [wordPick()], foes: [{ id: "foe", gx: 4, hp: 12 }], outcomes: ["success"] });
    await pending(api, s);
    await decide(s);
    expect(s.foes[0].actor.system.attributes.hp.value).toBe(-4); // 8 slashing then 8 fire
    expect(s.foes[0].actor.increaseCondition).toHaveBeenCalledWith("dying");
  });
  it("no foe in reach: the ally really Strides toward the nearest foe, then Strikes it", async () => {
    const s = wordSetup({ picks: [wordPick()], allies: [{ id: "ally", gx: 2 }], foes: [{ id: "foe", gx: 9 }], outcomes: ["success"] });
    await pending(api, s);
    const startX = s.allies[0].token.x;
    await decide(s);
    expect(s.allies[0].token.move).toHaveBeenCalled();
    expect(s.allies[0].token.x).toBeGreaterThan(startX);
    expect(s.rolled.map((r) => [r.allyId, r.variant])).toEqual([["ally", 0]]);
    expect(s.foes[0].actor.applied.at(-1)).toMatchObject({ formula: "(2d6)[fire]" });
    expect(turnState(s.combat).actionsRemaining).toBe(2);
  });
  it("the card and the log: the record names the ally's Stride and Strike and the extra fire damage", async () => {
    const s = wordSetup({ picks: [wordPick()], allies: [{ id: "ally", gx: 2 }], foes: [{ id: "foe", gx: 9 }], outcomes: ["success"] });
    await pending(api, s);
    await decide(s);
    const record = logOf(s);
    expect(record.summary).toBe("Word of Advice");
    expect(record.result.text).toMatch(/ally Strides and Strikes foe: hit, \+2d6 fire/);
    expect(record.result.tone).toBe("success");
    expect(record.target).toEqual({ id: "ally", name: "ally" });
    expect(record.cost).toBe(1);
    const direct = describeAgentAction({ type: "npcSelf", name: "Word of Advice", targetId: "ally" }, { performed: true, text: "ally Strides and Strikes foe: hit, +2d6 fire", tone: "success" });
    expect(direct.result).toEqual({ text: "ally Strides and Strikes foe: hit, +2d6 fire", tone: "success" });
  });
  it("a use that went stale (the ally died after the offer) spends nothing and is skipped", async () => {
    const s = wordSetup({ picks: [wordPick()] });
    await pending(api, s);
    s.allies[0].isDefeated = true;
    await decide(s);
    expect(s.rolled).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(s.combat.getFlag(MODULE_ID, "abilityRecharge")).toBeUndefined();
  });
});
