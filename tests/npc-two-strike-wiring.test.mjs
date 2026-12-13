// #2272 Task 2 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): Irabel's Flurry of Blows through
// the REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary/Candidates. Execution:
// applyAgentDecision -> executeNpcSelfCandidate -> executeNpcTwoStrike -> the real executeTwoUnarmedStrikes -> rollAndApplyStrikeAtVariant, with
// the real combined-damage builder. Real Irabel items (Asp Stance, Flurry of Blows, Fist) and the real stance effect from the pf2e 8.7.2 pack;
// the Strike's damage type is computed from the effect's real DamageAlteration against the Fist's real damage domains. Nothing here calls an
// executor or a builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setTwoStrikeTable } from "../scripts/npc-two-strike.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { irabelSetup, pending, turnState, ASP_EFFECT, MONK_FLURRY, MODULE_ID } from "./helpers/irabel-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-gated-self-abilities": load("data/npc-gated-self-abilities.json"), "npc-two-strike-abilities": load("data/npc-two-strike-abilities.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => { setTwoStrikeTable(null); setGatedTable(null); });
afterEach(() => { setTwoStrikeTable(null); setGatedTable(null); vi.restoreAllMocks(); });

const flurryPick = (targetId = "foe") => ({ type: "npcSelf", slug: "flurry-of-blows", targetId, rationale: "flurry" });
const two = (p) => p.npcSelfVocabulary.filter((e) => e.family === "twoStrike");
/** The real stance effect as it sits on Irabel once the module created it from the pack: its rules, the pack name, the module's own flag. */
const stanceEffect = () => ({ id: "aspfx", name: ASP_EFFECT.name, slug: "effect-asp-stance-irabel", system: structuredClone(ASP_EFFECT.system), flags: { [MODULE_ID]: { gatedSelfEffect: "asp-stance" } } });
const decide = (s, targetId = "foe") => api.applyAgentDecision(s.combat, "irabel", `npcSelf:${s.items.flurry.id}:${targetId}`, "r");
const sickened = (foe) => foe.actor.increaseCondition.mock.calls.filter(([slug]) => slug === "sickened");

describe("the real turn builder offers Flurry of Blows", () => {
  it.each([[false], [true]])("offers one 1-action entry per foe within reach of the unarmed Fist (live shape %s)", async (live) => {
    const s = irabelSetup({ live, foes: [{ id: "foe", gx: 1, gy: 1 }, { id: "foe2", gx: 1, gy: 0 }, { id: "far", gx: 4 }] });
    const entries = two(await pending(api, s));
    expect(entries.map((e) => [e.targetId, e.cost, e.slug, e.itemId, e.name])).toEqual([["foe", 1, "flurry-of-blows", s.items.flurry.id, "Flurry of Blows"], ["foe2", 1, "flurry-of-blows", s.items.flurry.id, "Flurry of Blows"]]);
    expect(entries[0]).toMatchObject({ family: "twoStrike", type: "npcSelf", afterStrike: true });
    expect(entries[0].summary).toMatch(/two/i);
  });
  it("is not offered with no foe in reach, no action left, a Fist that is not unarmed, a changed text, or the Monk class feature's text", async () => {
    expect(two(await pending(api, irabelSetup({ foes: [{ id: "foe", gx: 3 }] })))).toEqual([]);
    expect(two(await pending(api, irabelSetup({ actions: 0 })))).toEqual([]);
    expect(two(await pending(api, irabelSetup({ fistTraits: ["agile", "finesse"] })))).toEqual([]);
    const changed = irabelSetup();
    changed.items.flurry.system.description.value += "<p>Extra.</p>";
    expect(two(await pending(api, changed))).toEqual([]);
    const monk = irabelSetup();
    monk.items.flurry.system.description.value = MONK_FLURRY.system.description.value;
    expect(two(await pending(api, monk))).toEqual([]);
  });
  it("is not offered to a character actor (the player-side Flurry is the feat path, untouched)", async () => {
    const s = irabelSetup();
    s.actor.type = "character";
    expect(two(await pending(api, s))).toEqual([]);
  });
  it("is not offered a second time in the round (the module's recharge), and is offered again next round", async () => {
    const s = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()] });
    await pending(api, s);
    await decide(s);
    turnState(s.combat).maneuverPicks = [];
    expect(two(await pending(api, s))).toEqual([]);
    s.combat.round += 1;
    turnState(s.combat).actionsRemaining = 3;
    expect(two(await pending(api, s))).toHaveLength(1);
  });
  it("a used-up frequency counter on a non per-round item would hide it, but a per-round zero does not (the counter is not restored for a round)", async () => {
    const s = irabelSetup({ live: true });
    s.items.flurry.system.frequency.value = 0;
    expect(two(await pending(api, s))).toHaveLength(1);
  });
});

describe("the real decision path executes Flurry of Blows", () => {
  it("both Strikes hit with the stance live: one combined piercing application, Sickened 1, 1 action, 2 attacks on the MAP, the usage card once", async () => {
    const s = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()], outcomes: ["success", "success"] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled.map((r) => r.variant)).toEqual([0, 1]);
    expect(s.foes[0].actor.applied).toEqual([[{ type: "piercing", total: 16 }]]);
    expect(sickened(s.foes[0])).toEqual([["sickened", { value: 1 }]]);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).mapIncrement).toBe(2);
    expect(s.items.flurry.toMessage).toHaveBeenCalledTimes(1);
    const record = s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
    expect(record.result.text).toMatch(/Sickened 1/);
  });
  it("applies the turn's MAP: with one attack already made the Strikes roll at steps 1 and 2", async () => {
    const s = irabelSetup({ picks: [flurryPick()], mapIncrement: 1, effects: [stanceEffect()] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled.map((r) => r.variant)).toEqual([1, 2]);
    expect(turnState(s.combat).mapIncrement).toBe(3);
  });
  it("end to end: entering Asp Stance through the real path then Flurry makes the combined damage piercing and Sickens", async () => {
    const s = irabelSetup({ picks: [{ type: "npcSelf", slug: "asp-stance", targetId: null, rationale: "stance" }] });
    await pending(api, s);
    await api.applyAgentDecision(s.combat, "irabel", `npcSelf:${s.items.stance.id}`, "r");
    expect(s.actor.itemTypes.effect.map((e) => e.name)).toEqual([ASP_EFFECT.name]);
    turnState(s.combat).maneuverPicks = [flurryPick()];
    await pending(api, s);
    await decide(s);
    expect(s.foes[0].actor.applied).toEqual([[{ type: "piercing", total: 16 }]]);
    expect(sickened(s.foes[0])).toHaveLength(1);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
  it("without the stance the damage is the Fist's own bludgeoning and no Sickened follows", async () => {
    const s = irabelSetup({ picks: [flurryPick()] });
    await pending(api, s);
    await decide(s);
    expect(s.foes[0].actor.applied).toEqual([[{ type: "bludgeoning", total: 16 }]]);
    expect(sickened(s.foes[0])).toEqual([]);
  });
  it("the Monk feat's own stance effect is not Asp Stance (Irabel): no Sickened", async () => {
    const monk = { id: "m", name: "Stance: Bite of the Asp", slug: "stance-bite-of-the-asp-stance", system: { rules: [], traits: { value: ["stance"] } }, flags: {}, _stats: { compendiumSource: "Compendium.pf2e.feat-effects.Item.xxxxxxxxxxxxxxxx" } };
    const s = irabelSetup({ picks: [flurryPick()], effects: [monk] });
    await pending(api, s);
    await decide(s);
    expect(sickened(s.foes[0])).toEqual([]);
  });
  it("the rider reads the stance effect by its compendium source too (a copy that lost the module's flag and name)", async () => {
    const copy = { ...stanceEffect(), name: "Renamed", flags: {}, _stats: { compendiumSource: `Compendium.pf2e.bestiary-effects.Item.${ASP_EFFECT._id}` } };
    const s = irabelSetup({ picks: [flurryPick()], effects: [copy] });
    await pending(api, s);
    await decide(s);
    expect(sickened(s.foes[0])).toHaveLength(1);
  });
  it("one hit: the hit's damage alone, no Sickened; a critical success and a success both count as hits", async () => {
    const one = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()], outcomes: ["success", "failure"] });
    await pending(api, one);
    await decide(one);
    expect(one.foes[0].actor.applied).toEqual([[{ type: "piercing", total: 8 }]]);
    expect(sickened(one.foes[0])).toEqual([]);
    const crit = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()], outcomes: ["criticalSuccess", "success"] });
    await pending(api, crit);
    await decide(crit);
    expect(crit.foes[0].actor.applied).toEqual([[{ type: "piercing", total: 24 }]]);
    expect(sickened(crit.foes[0])).toHaveLength(1);
  });
  it("both miss: no damage, no Sickened, still two attacks and one action", async () => {
    const s = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()], outcomes: ["failure", "criticalFailure"] });
    await pending(api, s);
    await decide(s);
    expect(s.foes[0].actor.applied).toEqual([]);
    expect(sickened(s.foes[0])).toEqual([]);
    expect(turnState(s.combat).mapIncrement).toBe(2);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
  });
  it("a first hit certain to defeat the target skips the second Strike and applies no Sickened", async () => {
    const s = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()], foes: [{ id: "foe", gx: 1, hp: 5 }] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled).toHaveLength(1);
    expect(sickened(s.foes[0])).toEqual([]);
  });
  it("both Strikes hit but the combined damage defeats the target: no Sickened is put on a defeated creature", async () => {
    const s = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()], foes: [{ id: "foe", gx: 1, hp: 12, type: "npc" }] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled).toHaveLength(2); // the first hit (8) alone was not certain to defeat 12 HP
    expect(s.foes[0].actor.applied).toEqual([[{ type: "piercing", total: 16 }]]);
    expect(s.foes[0].isDefeated).toBe(true);
    expect(sickened(s.foes[0])).toEqual([]);
  });
  it("a Fist that is gone at execution time spends nothing", async () => {
    const s = irabelSetup({ picks: [flurryPick()], effects: [stanceEffect()] });
    await pending(api, s);
    s.actor.system.actions.length = 0;
    await decide(s);
    expect(s.rolled).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(s.items.flurry.toMessage).not.toHaveBeenCalled();
  });
  it("uses up the use counter (live shape) and records the one-round recharge", async () => {
    const s = irabelSetup({ live: true, picks: [flurryPick()], effects: [stanceEffect()] });
    await pending(api, s);
    await decide(s);
    expect(s.items.flurry.system.frequency.value).toBe(0);
    expect(s.combat.getFlag(MODULE_ID, "abilityRecharge").irabel["flurry-of-blows"]).toEqual({ availableAtRound: s.combat.round + 1 });
  });
});
