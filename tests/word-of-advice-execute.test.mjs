import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateWordTable, executeWordOfAdvice, setWordTable } from "../scripts/word-of-advice.mjs";
import { wordSetup, realCore, MODULE_ID } from "./helpers/word-of-advice-fixture.mjs";

// #2831 Task 2: the executor. The Stride and the Strike series are scripted fakes (the real ones are exercised by the wiring test); everything
// else is the real leaf code, including the post-hit extra damage (applyMoveBonusDamage -> applyChargeExtraDamage -> doubleOnCrit).
const { entries } = validateWordTable(JSON.parse(readFileSync(new URL("../data/npc-word-of-advice.json", import.meta.url), "utf8")));
beforeAll(() => setWordTable(entries));
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

const run = (s, opts = {}, candidate = { targetId: "ally" }) => {
  const rc = realCore(s, opts);
  return executeWordOfAdvice(s.combat, s.dragon, s.item, candidate, rc.core).then((result) => ({ result, ...rc }));
};
const extraOn = (foe) => foe.actor.applied;
const recharge = (s) => s.combat.getFlag(MODULE_ID, "abilityRecharge")?.dragon?.["word-of-advice"];

describe.each([[false], [true]])("the order of the Stride and the Strike (live shape %s)", (live) => {
  it("a foe already in reach: the ally Strikes first and does not Stride; +2d6 fire after the hit", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 3 }], foes: [{ id: "foe", gx: 4 }] });
    const { result, calls } = await run(s);
    expect(calls.order).toEqual(["strike"]);
    expect(calls.strides).toEqual([]);
    expect(calls.series).toEqual([{ moverId: "ally", foeId: "foe", slug: "longsword", variants: [0] }]);
    expect(extraOn(s.foes[0])).toEqual([{ instances: [{ type: "fire", total: 8 }], formula: "(2d6)[fire]", outcome: "success", altered: 1 }]);
    expect(result).toMatchObject({ performed: true, tone: "success" });
    expect(result.text).toMatch(/ally Strikes foe/);
    expect(result.text).toMatch(/\+2d6 fire/);
    expect(result.attacks).toBeUndefined(); // the dragon's own MAP is not raised: the Strike is the ally's
  });
  it("no foe in reach: the ally Strides toward the nearest foe (approach, its best Speed) and then Strikes it", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 2 }], foes: [{ id: "far", gx: 12 }, { id: "near", gx: 9 }] });
    const { result, calls } = await run(s);
    expect(calls.order).toEqual(["stride", "strike"]);
    expect(calls.strides).toEqual([{ moverId: "ally", posture: "approach", foeId: "near", mode: "land" }]);
    expect(calls.series[0]).toMatchObject({ moverId: "ally", foeId: "near", variants: [0] });
    expect(result.text).toMatch(/ally Strides and Strikes near/);
    expect(extraOn(s.foes[1])).toHaveLength(1);
    expect(extraOn(s.foes[0])).toEqual([]);
  });
  it("the ally flies when flying is its best Speed", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 2 }], foes: [{ id: "foe", gx: 12 }] });
    s.allies[0].actor.system.movement.speeds = { land: { value: 25 }, fly: { value: 40 } };
    const { calls } = await run(s);
    expect(calls.strides[0].mode).toBe("fly");
  });
  it("a Stride a reaction disrupted still allows the Strike when a foe is in reach", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 2 }], foes: [{ id: "foe", gx: 8 }] });
    const { result, calls } = await run(s, { strideStatus: "disrupted", core: {
      strideByPosture: vi.fn(async (_c, mover) => { mover.token.x = 700; return "disrupted"; }),
    } });
    expect(calls.series).toHaveLength(1);
    expect(result.performed).toBe(true);
  });
  it("a Stride that ends out of reach is a Stride only: performed, no Strike, no extra damage", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 1 }], foes: [{ id: "foe", gx: 20 }] });
    const { result, calls } = await run(s);
    expect(calls.order).toEqual(["stride"]);
    expect(result).toMatchObject({ performed: true });
    expect(result.text).toMatch(/Strides toward foe/);
    expect(extraOn(s.foes[0])).toEqual([]);
    expect(recharge(s)).toBeDefined();
  });
  it("a Stride that is refused or throws is a note; with nothing in reach neither happens and nothing is spent", async () => {
    for (const strideStatus of ["no-speed", "throw"]) {
      const s = wordSetup({ live, allies: [{ id: "ally", gx: 2 }], foes: [{ id: "foe", gx: 12 }] });
      const { result, calls } = await run(s, { strideStatus });
      expect(result.performed).toBe(false);
      expect(calls.series).toEqual([]);
      expect(recharge(s)).toBeUndefined();
      expect(s.flagWrites).toEqual([]);
    }
  });
  it("an ally that cannot Stride (no Speed) but has a foe in reach still Strikes", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 3, speed: 0 }], foes: [{ id: "foe", gx: 4 }] });
    const { result, calls } = await run(s);
    expect(calls.order).toEqual(["strike"]);
    expect(result.performed).toBe(true);
  });
  it("uses the ally's first ready melee Strike that reaches the foe", async () => {
    const s = wordSetup({ live, allies: [{ id: "ally", gx: 3, strikes: ["claw", "bite"] }], foes: [{ id: "foe", gx: 4 }] });
    expect((await run(s)).calls.series[0].slug).toBe("claw");
    const t = wordSetup({ live, allies: [{ id: "ally", gx: 3, strikes: ["claw", "spear"] }], foes: [{ id: "foe", gx: 5 }] });
    t.strikes[1].traits = [{ name: "reach-10" }];
    expect((await run(t)).calls.series[0].slug).toBe("spear");
  });
});

describe("the extra fire damage", () => {
  it.each([["success", 8, 1], ["criticalSuccess", 16, 2]])("a %s adds %i total, doubled only on a critical hit", async (outcome, total, altered) => {
    const s = wordSetup({ tier: "archdragon" });
    const { result } = await run(s, { outcome });
    expect(extraOn(s.foes[0])).toEqual([{ instances: [{ type: "fire", total: total * 3 }], formula: "(6d6)[fire]", outcome, altered }]);
    expect(result.tone).toBe("success");
  });
  it.each(["failure", "criticalFailure"])("a %s adds nothing", async (outcome) => {
    const s = wordSetup();
    const { result } = await run(s, { outcome });
    expect(extraOn(s.foes[0])).toEqual([]);
    expect(result).toMatchObject({ performed: true, tone: "neutral" });
    expect(recharge(s)).toBeDefined(); // the action was used
  });
  it("a miss never reaches the bonus-damage helper at all", async () => {
    const s = wordSetup();
    const applyMoveBonusDamage = vi.fn(async () => ({ note: null, gmNote: null }));
    await run(s, { outcome: "failure", core: { applyMoveBonusDamage } });
    expect(applyMoveBonusDamage).not.toHaveBeenCalled();
    await run(wordSetup(), { outcome: "success", core: { applyMoveBonusDamage } });
    expect(applyMoveBonusDamage).toHaveBeenCalledWith({ dice: "2d6", precision: false }, expect.objectContaining({ outcome: "success", fallbackType: "fire" }), expect.any(Object));
  });
  it("a creature immune to critical hits takes the normal extra dice on one", async () => {
    const s = wordSetup();
    s.foes[0].actor.attributes.immunities = [{ type: "critical-hits" }];
    await run(s, { outcome: "criticalSuccess" });
    expect(extraOn(s.foes[0])[0].altered).toBe(1);
  });
  it("the module's damage seam runs after the extra damage (a foe it drops to 0 is defeated)", async () => {
    const s = wordSetup();
    const { calls } = await run(s);
    expect(calls.afterDamage).toEqual(["foe"]);
  });
  it("a foe the Strike already defeated takes no extra damage", async () => {
    const s = wordSetup();
    const { result } = await run(s, { core: { npcStrikeSeries: vi.fn(async (_c, _m, foe) => { foe.isDefeated = true; return ["criticalSuccess"]; }) } });
    expect(extraOn(s.foes[0])).toEqual([]);
    expect(result.performed).toBe(true);
  });
  it("an ally defeated by a reaction during its Stride does not Strike", async () => {
    const s = wordSetup({ allies: [{ id: "ally", gx: 2 }], foes: [{ id: "foe", gx: 12 }] });
    const { result, calls } = await run(s, { core: { strideByPosture: vi.fn(async (_c, mover) => { mover.isDefeated = true; return "moved"; }) } });
    expect(calls.series).toEqual([]);
    expect(result.performed).toBe(true);
  });
});

describe("the multiple attack penalty and the ally's own turn", () => {
  it("the Strike is at variant 0 whatever the dragon's own counter is, and no turn-state flag is written", async () => {
    const s = wordSetup({ mapIncrement: 2 });
    const before = structuredClone(s.combat.getFlag(MODULE_ID, "agentTurnState"));
    const { calls } = await run(s);
    expect(calls.series.map((c) => c.variants)).toEqual([[0]]);
    expect(s.combat.getFlag(MODULE_ID, "agentTurnState")).toEqual(before);
    expect(s.flagWrites).toEqual(["abilityRecharge"]);
  });
});

describe("once per round", () => {
  it("the one-round recharge is recorded once, on a performed use only", async () => {
    const s = wordSetup({ live: true });
    const setAbilityRecharge = vi.fn(async () => {});
    await run(s, { core: { setAbilityRecharge } });
    expect(setAbilityRecharge).toHaveBeenCalledTimes(1);
    expect(setAbilityRecharge).toHaveBeenCalledWith(s.combat, "dragon", "word-of-advice", "1");
    const t = wordSetup({ allies: [{ id: "ally", gx: 3, strikes: [] }] });
    const none = vi.fn(async () => {});
    expect((await run(t, { core: { setAbilityRecharge: none } })).result.performed).toBe(false);
    expect(none).not.toHaveBeenCalled();
  });
  it("is back next round and unavailable again within the round", async () => {
    const s = wordSetup();
    expect(recharge(s)).toBeUndefined();
    await run(s);
    expect(recharge(s)).toEqual({ availableAtRound: s.combat.round + 1 });
    const again = await run(s);
    expect(again.result.performed).toBe(false);
    s.combat.round += 1;
    expect((await run(s)).result.performed).toBe(true);
  });
  it("a recharge that fails to record still reports the use", async () => {
    const s = wordSetup();
    const { result } = await run(s, { core: { setAbilityRecharge: vi.fn(async () => { throw new Error("flag failed"); }) } });
    expect(result.performed).toBe(true);
  });
});

describe("a stale or illegal use spends nothing", () => {
  it.each([
    ["an ally who moved out of 60 feet", (s) => { s.allies[0].token.x = 20 * 100; }],
    ["an ally now Dying", (s) => { s.allies[0].actor.conditions = [{ slug: "dying" }]; }],
    ["an ally now defeated", (s) => { s.allies[0].isDefeated = true; }],
    ["an ally now player-controlled", (s) => { s.allies[0].getFlag = () => false; }],
    ["an ally with no ready Strike left", (s) => { s.strikes[0].ready = false; }],
  ])("%s", async (_name, stale) => {
    const s = wordSetup();
    stale(s);
    const { result, calls } = await run(s);
    expect(result).toEqual({ performed: false });
    expect(calls.order).toEqual([]);
    expect(s.flagWrites).toEqual([]);
    expect(extraOn(s.foes[0])).toEqual([]);
  });
  it("an unknown target, a changed text and a recharge still running", async () => {
    const s = wordSetup();
    expect((await run(s, {}, { targetId: "nobody" })).result.performed).toBe(false);
    s.item.system.description.value += "<p>Extra.</p>";
    expect((await run(s)).result.performed).toBe(false);
    const t = wordSetup();
    await realCore(t).core.setAbilityRecharge(t.combat, "dragon", "word-of-advice", "1");
    expect((await run(t)).result.performed).toBe(false);
  });
  it("never throws: a throwing Strike series is reported as not performed", async () => {
    const s = wordSetup();
    const { result } = await run(s, { core: { npcStrikeSeries: vi.fn(async () => { throw new Error("roll failed"); }) } });
    expect(result.performed).toBe(false);
  });
});
