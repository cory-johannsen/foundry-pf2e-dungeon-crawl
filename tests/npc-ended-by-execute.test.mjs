// #2382: the ended-by abilities one by one, through the real decision path (applyAgentDecision -> executeNpcSelfCandidate -> executeEndedBy) with
// the real save roller, degree applier and effect creator, real pf2e 8.7.2 items, in both the pack and the live shapes. (Written after the code:
// tests/npc-ended-by-wiring.test.mjs, the wiring red, came first; the mutation table in the commit message names what each assertion pins.)
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable, endedByOf } from "../scripts/npc-ended-by.mjs";
import { endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ended-by-abilities": load("data/npc-ended-by-abilities.json"), "npc-grab-save-abilities": load("data/npc-grab-save-abilities.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

const pending = async (s) => api.getPendingAgentTurn(s.combat);
const ended = (p) => p.npcSelfVocabulary.filter((e) => e.family === "endedBy");
const pick = (slug, targetId = "foe") => [{ type: "npcSelf", slug, targetId, rationale: "r" }];
const decide = (s, targetId = "foe") => api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:${targetId}`, "r");
const run = async (s, targetId = "foe") => { await pending(s); await decide(s, targetId); };
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const records = (s) => s.created.map((c) => endedByOf(c.doc)).filter(Boolean);
const expiries = (s) => s.combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];

describe.each([[false], [true]])("Ravenous Earthunholy, Web Burst, Stick a Fork in It (live shape %s)", (live) => {
  it("Ravenous Earthunholy: offered to the named constant's 30 feet, a failed Reflex DC 30 save Restrains with Escape DC 30, the burial note for the GM", async () => {
    expect(ended(await pending(endedBoard({ ability: "ravenous", live, foes: [{ id: "foe", gx: 6 }] })))).toHaveLength(1);
    expect(ended(await pending(endedBoard({ ability: "ravenous", live, foes: [{ id: "foe", gx: 7 }] })))).toEqual([]);
    const s = endedBoard({ ability: "ravenous", live, foes: [{ id: "foe", gx: 3 }], degrees: { foe: "failure" }, picks: pick("ravenous-earthunholy") });
    await run(s);
    expect(s.saved).toEqual([{ target: "foe", stat: "reflex", dc: 30 }]);
    expect(s.byId("foe").actor.getCondition("restrained")).toBeTruthy();
    expect(records(s)[0]).toMatchObject({ escape: { dc: 30 }, interact: null, grantedItemIds: ["cond-foe-restrained"] });
    expect(JSON.stringify(logOf(s))).toMatch(/buried 6 feet deep/);
  });
  it("Ravenous Earthunholy: a success changes nothing", async () => {
    const s = endedBoard({ ability: "ravenous", live, degrees: { foe: "success" }, picks: pick("ravenous-earthunholy") });
    await run(s);
    expect(s.created).toEqual([]);
    expect(s.byId("foe").actor.getCondition("restrained")).toBeNull();
  });
  it("Web Burst: a 30-foot cone, every foe in it saves Reflex DC 22, failures are Immobilized with Escape DC 22, once per day (the frequency is spent and it is not offered again)", async () => {
    const s = endedBoard({ ability: "web", live, foes: [{ id: "foe", gx: 3 }, { id: "foe2", gx: 4, gy: 1 }], degrees: { foe: "failure", foe2: "criticalSuccess" }, picks: pick("web-burst") });
    const p = await pending(s);
    expect(ended(p)).toHaveLength(1);
    expect(ended(p)[0].cost).toBe(2);
    await decide(s);
    expect(s.saved.map((x) => [x.target, x.dc])).toEqual(expect.arrayContaining([["foe", 22], ["foe2", 22]]));
    expect(s.byId("foe").actor.getCondition("immobilized")).toBeTruthy();
    expect(s.byId("foe2").actor.getCondition("immobilized")).toBeNull();
    expect(records(s)).toHaveLength(1);
    expect(records(s)[0]).toMatchObject({ escape: { dc: 22 }, source: { itemName: "Web Burst" } });
    expect(s.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    const spent = endedBoard({ ability: "web", live, foes: [{ id: "foe", gx: 3 }], itemOver: (i) => { i.system.frequency.value = 0; } });
    expect(ended(await pending(spent))).toEqual([]);
  });
  it.each([["cookware"], ["silverware"]])("Stick a Fork in It (%s): each degree as the text says", async (ability) => {
    const via = async (degree) => {
      const s = endedBoard({ ability, live, degrees: { foe: degree }, picks: pick("stick-a-fork-in-it") });
      await run(s);
      return s;
    };
    expect((await via("criticalSuccess")).created).toEqual([]);
    const ok = await via("success");
    expect(ok.created[0].source.system.rules).toEqual([{ key: "FlatModifier", selector: "all-speeds", type: "circumstance", value: -10 }]);
    expect(records(ok)[0]).toMatchObject({ escape: null, interact: null });
    expect(ok.byId("foe").actor.getCondition("immobilized")).toBeNull();
    const bad = await via("failure");
    expect(bad.created[0].source.system.rules[0].value).toBe(-10);
    expect(JSON.stringify(logOf(bad))).toMatch(/can't Step/);
    const worst = await via("criticalFailure");
    expect(worst.byId("foe").actor.getCondition("immobilized")).toBeTruthy();
    expect(records(worst)[0]).toMatchObject({ escape: { dc: 17 }, interact: { needed: 2, done: 0, by: "victim", then: "end" } });
    expect(worst.created[0].source.system.rules).toEqual([]);
  });
});

describe.each([[false], [true]])("Hair Snare's reuse and the timers (live shape %s)", (live) => {
  it("a second Hair Snare by the same korred ends the first (and only its own conditions), on the same or another foe", async () => {
    const s = endedBoard({ ability: "hair", live, foes: [{ id: "foe", gx: 1 }, { id: "foe2", gx: 1, gy: 2 }], degrees: { foe: "criticalFailure", foe2: "failure" }, picks: pick("hair-snare") });
    await run(s, "foe");
    const first = s.byId("foe");
    first.setCondition("immobilized", null); // an unrelated Immobilized from another source is a different item
    expect(first.actor.itemTypes.effect).toHaveLength(1);
    // the korred's recharge is its own concern here: clear it, then snare the other foe
    await s.combat.setFlag(MODULE_ID, "abilityRecharge", {});
    turnState(s.combat).maneuverPicks = pick("hair-snare", "foe2");
    turnState(s.combat).actionsRemaining = 3;
    await pending(s);
    await decide(s, "foe2");
    expect(first.actor.itemTypes.effect).toEqual([]); // the earlier snare dropped
    expect(s.byId("foe2").actor.itemTypes.effect).toHaveLength(1);
  });
  it("Rootbound: not offered while the gathlain is flying, a failed Fortitude DC 17 save Grabs until the start of the gathlain's next turn", async () => {
    expect(ended(await pending(endedBoard({ ability: "rootbound", live, srcElevation: 10 })))).toEqual([]);
    const s = endedBoard({ ability: "rootbound", live, degrees: { foe: "failure" }, picks: pick("rootbound") });
    expect(ended(await pending(s))[0]).toMatchObject({ cost: 2 });
    await decide(s);
    expect(s.saved).toEqual([{ target: "foe", stat: "fortitude", dc: 17 }]);
    expect(s.byId("foe").actor.getCondition("grabbed")).toBeTruthy();
    expect(expiries(s)).toEqual([expect.objectContaining({ targetId: "foe", conditionSlug: "grabbed", expiry: { untilRoundTurn: { round: 2, turn: 0 } } })]);
    expect(s.created).toEqual([]); // a timer needs no record effect
  });
  it("Cone of Chalk: a failure Blinds for 1 round (expiry at the start of the user's next turn) with a 1-Interact record; an AI victim gets no GM card", async () => {
    const s = endedBoard({ ability: "chalk", live, foes: [{ id: "foe", gx: 2 }], degrees: { foe: "failure" }, picks: pick("cone-of-chalk") });
    await run(s);
    expect(s.saved).toEqual([{ target: "foe", stat: "reflex", dc: 20 }]);
    expect(s.byId("foe").actor.getCondition("blinded")).toBeTruthy();
    expect(expiries(s)[0]).toMatchObject({ targetId: "foe", conditionSlug: "blinded", expiry: { untilRoundTurn: { round: 2, turn: 0 } } });
    expect(records(s)[0]).toMatchObject({ escape: null, interact: { needed: 1, done: 0, by: "victim", then: "end" } });
    expect(s.created[0].source.system.duration).toMatchObject({ unit: "rounds", value: 1 });
    expect(globalThis.ChatMessage.create.mock.calls.filter((c) => c[0]?.flags?.[MODULE_ID]?.endedByCard)).toEqual([]);
  });
});

describe.each([[false], [true]])("Hydraulic Asphyxiation (live shape %s)", (live) => {
  const air = (value = 5) => ({ id: "air-eff", type: "effect", name: "Effect: Remaining Air", flags: { [MODULE_ID]: { saveOutcome: { kind: "remainingAir", submerged: true } } }, system: { badge: { value, max: 5 } }, update: vi.fn(async function (c) { this.system.badge.value = c["system.badge.value"]; }) });
  const board = (opts = {}) => {
    const s = endedBoard({ ability: "hydraulic", live, foes: [{ id: "foe", gx: 4 }], degrees: { foe: "failure" }, picks: pick("hydraulic-asphyxiation"), ...opts });
    return s;
  };
  it("is offered only to a submerged creature that is holding its breath (a Region's air), within 30 feet", async () => {
    const s = board();
    expect(ended(await pending(s))).toEqual([]);
    const held = board();
    held.byId("foe").actor.itemTypes.effect = [air()];
    expect(ended(await pending(held))).toHaveLength(1);
    const outside = board();
    const drown = air();
    drown.flags[MODULE_ID].saveOutcome.submerged = false; // holding its breath from another cause, not submerged
    outside.byId("foe").actor.itemTypes.effect = [drown];
    expect(ended(await pending(outside))).toEqual([]);
    const far = board({ foes: [{ id: "foe", gx: 7 }] });
    far.byId("foe").actor.itemTypes.effect = [air()];
    expect(ended(await pending(far))).toEqual([]);
  });
  it("a failure Immobilizes for 1 round and takes 1d4 rounds of air (3 here); a critical failure twice that, running out", async () => {
    const s = board();
    const a = air(5);
    s.byId("foe").actor.itemTypes.effect = [a];
    await run(s);
    expect(s.saved).toEqual([{ target: "foe", stat: "fortitude", dc: 18 }]);
    expect(s.byId("foe").actor.getCondition("immobilized")).toBeTruthy();
    expect(expiries(s)[0]).toMatchObject({ conditionSlug: "immobilized", expiry: { untilRoundTurn: { round: 2, turn: 0 } } });
    expect(a.system.badge.value).toBe(2);
    expect(s.created).toEqual([]);
    const crit = board({ degrees: { foe: "criticalFailure" } });
    const b = air(5);
    crit.byId("foe").actor.itemTypes.effect = [b];
    await run(crit);
    expect(crit.byId("foe").actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["air-eff"]); // 6 rounds of air lost: it runs out
    expect(globalThis.ChatMessage.create.mock.calls.map((c) => c[0]?.content ?? "").join("\n")).toMatch(/runs out of air/);
  });
});

describe.each([[false], [true]])("Amber Strikes (live shape %s)", (live) => {
  const strikeOf = (degree = "success", targetId = "foe") => ({ type: "strike", index: 0, strike: { limb: "claw", targetId, hit: degree === "success" || degree === "criticalSuccess", degree, dealtDamage: true, damageTypes: [] } });
  const board = (opts = {}) => {
    const s = endedBoard({ ability: "amber", live, degrees: { foe: "failure" }, picks: pick("amber-strikes"), ...opts });
    return s;
  };
  const withLast = (s, last) => { turnState(s.combat).lastAction = last; return s; };
  it("is offered only after a successful Strike against that target: not with no previous action, a miss or a Strike on another creature", async () => {
    expect(ended(await pending(board()))).toEqual([]);
    expect(ended(await pending(withLast(board(), strikeOf("failure"))))).toEqual([]);
    expect(ended(await pending(withLast(board({ foes: [{ id: "foe", gx: 1 }, { id: "other", gx: 1, gy: 2 }] }), strikeOf("success", "other")))).map((e) => e.targetId)).toEqual(["other"]);
    const out = ended(await pending(withLast(board(), strikeOf("success"))));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ cost: 1, targetId: "foe" });
    expect(out[0].summary).toMatch(/Crystallize: Reflex DC 48/);
  });
  it("is a free action after a critical hit", async () => {
    const out = ended(await pending(withLast(board({ actions: 0 }), strikeOf("criticalSuccess"))));
    expect(out).toHaveLength(1);
    expect(out[0].cost).toBe(0);
    expect(ended(await pending(withLast(board({ actions: 0 }), strikeOf("success"))))).toEqual([]);
  });
  it("the option order is Crystallize, then Inject once the target is Immobilized, then Splash once it is Sickened too", async () => {
    const summary = async (prep) => { const s = withLast(board(), strikeOf()); prep?.(s.byId("foe")); return ended(await pending(s))[0].summary; };
    expect(await summary()).toMatch(/^Amber Strikes \(1 action\): foe, Crystallize/);
    expect(await summary((f) => f.setCondition("immobilized"))).toMatch(/Inject: Fortitude DC 48/);
    expect(await summary((f) => { f.setCondition("immobilized"); f.setCondition("sickened", 1); })).toMatch(/Splash: no save/);
  });
  it("Crystallize: a failed Reflex DC 48 save is Immobilized and Off-Guard until it Escapes (DC 48, the ability's own), and a flying target falls", async () => {
    const s = withLast(board({ foes: [{ id: "foe", gx: 1, elevation: 30 }] }), strikeOf());
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { return this; } }];
    await pending(s);
    await decide(s);
    expect(s.saved).toEqual([{ target: "foe", stat: "reflex", dc: 48 }]);
    const foe = s.byId("foe");
    expect(foe.actor.getCondition("immobilized")).toBeTruthy();
    expect(foe.actor.getCondition("off-guard")).toBeTruthy();
    expect(records(s)[0]).toMatchObject({ escape: { dc: 48 }, grantedItemIds: ["cond-foe-immobilized", "cond-foe-off-guard"] });
    expect(foe.token.elevation).toBe(0);
    expect(foe.actor.applyDamage).toHaveBeenCalled(); // 30 feet is 15 bludgeoning damage
    expect(JSON.stringify(logOf(s))).toMatch(/falls 30 ft for 15 bludgeoning damage/);
  });
  it("Crystallize on a creature on the ground does not fall", async () => {
    const s = withLast(board(), strikeOf());
    await pending(s);
    await decide(s);
    expect(s.byId("foe").actor.applyDamage).not.toHaveBeenCalled();
  });
  it("Inject: Fortitude DC 48, Sickened 2, and 3 on a critical failure; the counteract is a GM note", async () => {
    const via = async (degree) => {
      const s = withLast(board({ degrees: { foe: degree } }), strikeOf());
      s.byId("foe").setCondition("immobilized");
      await pending(s);
      await decide(s);
      return s;
    };
    const f = await via("failure");
    expect(f.saved).toEqual([{ target: "foe", stat: "fortitude", dc: 48 }]);
    expect(f.byId("foe").actor.getCondition("sickened").value).toBe(2);
    expect(JSON.stringify(logOf(f))).toMatch(/counteract rank 10, \+38/);
    expect((await via("criticalFailure")).byId("foe").actor.getCondition("sickened").value).toBe(3);
    expect((await via("success")).byId("foe").actor.getCondition("sickened")).toBeNull();
  });
  it("Splash: no save, Dazzled until the end of the target's next turn", async () => {
    const s = withLast(board(), strikeOf());
    s.byId("foe").setCondition("immobilized");
    s.byId("foe").setCondition("sickened", 1);
    await pending(s);
    await decide(s);
    expect(s.saved).toEqual([]);
    expect(s.byId("foe").actor.getCondition("dazzled")).toBeTruthy();
    expect(expiries(s)[0]).toMatchObject({ targetId: "foe", conditionSlug: "dazzled" });
  });
  it("a free Amber Strikes after a critical hit spends no action", async () => {
    const s = withLast(board({ actions: 1 }), strikeOf("criticalSuccess"));
    await pending(s);
    await decide(s);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(s.byId("foe").actor.getCondition("immobilized")).toBeTruthy();
  });
});
