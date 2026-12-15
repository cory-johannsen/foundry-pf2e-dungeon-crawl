// #2284 Task 2: Siegebreaker and Blast Tackle through the real executeGunslingerFeat and getPendingAgentTurn (the real Stride, Strike
// and Grapple paths underneath), over the real pf2e 8.7.2 item text and the real firearm/crossbow slice.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { executeGunslingerFeat, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { csSetup, liveWeapon, turnState } from "./helpers/called-shot-fixture.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/siegebreaker-real.json", import.meta.url), "utf8"));
const itemOf = (key, slug) => ({ id: `i-${slug}`, slug, name: REAL[key].name, type: REAL[key].type, system: structuredClone(REAL[key].system) });

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const WEAPONS = {
  arquebus: () => liveWeapon("arquebus", { handsHeld: 2, rounds: 1 }),
  blunderbuss: () => liveWeapon("blunderbuss", { handsHeld: 2, rounds: 1 }),
  crossbow: () => liveWeapon("crossbow", { handsHeld: 2, rounds: 1 }),
  parry: () => liveWeapon("arquebus", { handsHeld: 2, rounds: 1, sys: { traits: { value: ["kickback", "parry"] } } }),
  pistol: () => liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }),
};

/** A Gunslinger with the action (Siegebreaker) or feat (Blast Tackle), a weapon and a foe `gx` squares away; the toggles are logged. */
function setup({ kind = "siegebreaker", weapon = "arquebus", gx = 4, outcomes = ["success"], grapple = "success", live = false, actions = 3 } = {}) {
  const s = csSetup({ weapons: [WEAPONS[weapon]()], outcomes, withFeat: false, actions, foes: [{ id: "orc", gx, creature: "ogre-warrior", live }] });
  if (kind === "siegebreaker") s.actor.itemTypes.action.push(itemOf("siegebreaker", "siegebreaker"));
  else s.actor.itemTypes.feat.push(itemOf("blastTackle", "blast-tackle"));
  s.toggles = [];
  s.actor.toggleRollOption.mockImplementation(async (domain, option, itemId, on) => { s.toggles.push({ domain, option, itemId, on, rolled: s.rolled.length }); return true; });
  s.grappleCalls = [];
  globalThis.game.pf2e = { ...(globalThis.game.pf2e ?? {}), actions: { grapple: vi.fn(({ callback }) => { s.grappleCalls.push(true); callback({ outcome: grapple }); }) } };
  s.combat.scene.regions = s.combat.scene.regions ?? [];
  return s;
}
const entryOf = async (s, gunslingerKind) => (await getPendingAgentTurn(s.combat)).featVocabulary.find((e) => e.gunslingerKind === gunslingerKind);
async function candidateOf(s, gunslingerKind) {
  const entry = await entryOf(s, gunslingerKind);
  if (!entry) throw new Error(`${gunslingerKind} was not offered`);
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  return (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === gunslingerKind);
}
const run = async (s, kind) => executeGunslingerFeat(s.combat, s.gunslinger, await candidateOf(s, kind));
const effects = (s) => s.actor.createEmbeddedDocuments.mock.calls.flatMap(([, sources]) => sources);

describe.each([["plain", false], ["live", true]])("the offer (%s foe shape)", (_l, live) => {
  it("Siegebreaker is offered with a kickback firearm, a scatter firearm and a two-handed crossbow, for a foe a Stride plus a square away", async () => {
    for (const weapon of ["arquebus", "blunderbuss", "crossbow"]) {
      const s = setup({ weapon, gx: 7, live });
      const e = await entryOf(s, "siegebreaker");
      expect(e, weapon).toMatchObject({ gunslingerKind: "siegebreaker", cost: 2, targetId: "orc" });
      expect(JSON.stringify(e)).toMatch(/Stride/);
    }
  });
  it("is not offered with a plain firearm, out of Stride reach, with one action left or without the action", async () => {
    expect(await entryOf(setup({ weapon: "pistol", live }), "siegebreaker")).toBeUndefined();
    expect(await entryOf(setup({ gx: 8, live }), "siegebreaker")).toBeUndefined();
    expect(await entryOf(setup({ actions: 1, live }), "siegebreaker")).toBeUndefined();
    const s = setup({ live });
    s.actor.itemTypes.action.length = 0;
    expect(await entryOf(s, "siegebreaker")).toBeUndefined();
  });
  it("Siegebreaker needs a Stride (Speed 0 is not offered) and a ready Strike with the weapon", async () => {
    const still = setup({ gx: 1, live });
    still.actor.system.movement.speeds.land.value = 0;
    expect(await entryOf(still, "siegebreaker")).toBeUndefined();
    const noStrike = setup({ gx: 3, live });
    noStrike.actor.system.actions.length = 0;
    expect(await entryOf(noStrike, "siegebreaker")).toBeUndefined();
    const noStrikeBt = setup({ kind: "blastTackle", gx: 1, live });
    noStrikeBt.actor.system.actions.length = 0;
    expect(await entryOf(noStrikeBt, "blastTackle")).toBeUndefined();
  });
  it("Blast Tackle (a feat) is offered only for an adjacent foe and a required weapon", async () => {
    expect(await entryOf(setup({ kind: "blastTackle", gx: 1, live }), "blastTackle")).toMatchObject({ cost: 2, targetId: "orc" });
    expect(await entryOf(setup({ kind: "blastTackle", gx: 2, live }), "blastTackle")).toBeUndefined();
    expect(await entryOf(setup({ kind: "blastTackle", gx: 1, weapon: "pistol", live }), "blastTackle")).toBeUndefined();
  });
});

describe("Siegebreaker", () => {
  it("Strides, switches the item's own damage option on just for the Strike, then Immobilizes with +1 AC", async () => {
    const s = setup();
    const result = await run(s, "siegebreaker");
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ targetId: "orc", outcome: "success" }] });
    expect(s.rolled).toHaveLength(1);
    expect(s.gunslinger.token.x).toBeGreaterThan(0); // the Gunslinger strode toward the foe
    expect(s.toggles).toEqual([
      { domain: "all", option: "siegebreaker-damage", itemId: "i-siegebreaker", on: true, rolled: 0 },
      { domain: "all", option: "siegebreaker-damage", itemId: "i-siegebreaker", on: false, rolled: 1 },
    ]);
    const [fx] = effects(s);
    expect(fx.name).toBe("Effect: Siegebreaker");
    expect(fx.system.rules.find((r) => r.key === "FlatModifier").value).toBe(1);
    expect(fx.system.start).toEqual({ value: 1000, initiative: 17 });
    expect(result.results[0].text).toMatch(/Immobilized with a \+1/);
    expect(result.gmNote).toMatch(/Hardness/);
  });
  it("a parry weapon gives +2", async () => {
    const s = setup({ weapon: "parry" });
    await run(s, "siegebreaker");
    expect(effects(s)[0].system.rules.find((r) => r.key === "FlatModifier").value).toBe(2);
  });
  it.each(["failure", "criticalFailure"])("the stance applies after a %s too, and the toggle is cleared", async (outcome) => {
    const s = setup({ outcomes: [outcome] });
    const result = await run(s, "siegebreaker");
    expect(result.results[0].tone).toBe("failure");
    expect(effects(s)).toHaveLength(1);
    expect(s.toggles.map((t) => t.on)).toEqual([true, false]);
  });
  it("the toggle is cleared when the Strike throws, and the error is not swallowed", async () => {
    const s = setup();
    s.strikes[0].variants.forEach((v) => v.roll.mockImplementation(async () => { throw new Error("boom"); }));
    await expect(run(s, "siegebreaker")).rejects.toThrow(/boom|Strike/);
    expect(s.toggles.map((t) => t.on)).toEqual([true, false]);
  });
  it("the toggle is cleared when the Gunslinger dies during the Strike, and no stance is applied", async () => {
    const s = setup();
    s.strikes[0].variants.forEach((v) => { const orig = v.roll.getMockImplementation(); v.roll.mockImplementation(async (a) => { await orig(a); s.gunslinger.isDefeated = true; }); });
    const result = await run(s, "siegebreaker");
    expect(s.toggles.map((t) => t.on)).toEqual([true, false]);
    expect(effects(s)).toEqual([]);
    expect(result.performed).toBe(true);
  });
  it("a toggle that cannot be switched on makes no Strike (the Stride happened)", async () => {
    const s = setup();
    s.actor.toggleRollOption.mockImplementation(async () => { throw new Error("no"); });
    const result = await run(s, "siegebreaker");
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(s.rolled).toEqual([]);
    expect(effects(s)).toEqual([]);
  });
  it("a foe that is not adjacent after the Stride gets no Strike and no stance", async () => {
    const s = setup({ gx: 4 });
    s.gunslinger.token.update = vi.fn(async () => {}); // the Stride goes nowhere
    s.gunslinger.token.move = vi.fn(async () => {});
    const entry = await candidateOf(s, "siegebreaker");
    s.foes[0].token.x = 1500; // the foe is gone from reach before it executes
    const result = await executeGunslingerFeat(s.combat, s.gunslinger, entry);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(result.results[0].text).toMatch(/did not end adjacent/);
    expect(s.rolled).toEqual([]);
    expect(effects(s)).toEqual([]);
    expect(s.toggles).toEqual([]);
  });
  it("a pick whose weapon is no longer a qualifying one spends nothing", async () => {
    const s = setup();
    const entry = await candidateOf(s, "siegebreaker");
    s.actor.itemTypes.weapon.length = 0;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, entry)).toEqual({ performed: false });
    expect(s.toggles).toEqual([]);
  });
});

describe("Blast Tackle", () => {
  it.each(["success", "criticalSuccess"])("a %s Grapple is followed by the Strike with the feat's own damage option, one step down the attack penalty", async (grapple) => {
    const s = setup({ kind: "blastTackle", gx: 1, grapple });
    const result = await run(s, "blastTackle");
    expect(s.grappleCalls).toHaveLength(1);
    expect(result).toMatchObject({ performed: true, attacks: 2, strikeRecords: [{ targetId: "orc", outcome: "success" }] });
    expect(s.toggles).toEqual([
      { domain: "strike-damage", option: "blast-tackle", itemId: "i-blast-tackle", on: true, rolled: 0 },
      { domain: "strike-damage", option: "blast-tackle", itemId: "i-blast-tackle", on: false, rolled: 1 },
    ]);
    expect(result.results[0].text).toMatch(/Grapple: .*success/);
    expect(result.gmNote).toMatch(/hand is released/);
  });
  it.each(["failure", "criticalFailure"])("a %s Grapple ends it: one attack, no Strike, the option never switched on", async (grapple) => {
    const s = setup({ kind: "blastTackle", gx: 1, grapple });
    const result = await run(s, "blastTackle");
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.rolled).toEqual([]);
    expect(s.toggles).toEqual([]);
    expect(result.results[0].text).toMatch(/no Strike/);
  });
  it("the toggle is cleared when the Strike throws and when the Strike misses", async () => {
    const t = setup({ kind: "blastTackle", gx: 1 });
    t.strikes[0].variants.forEach((v) => v.roll.mockImplementation(async () => { throw new Error("boom"); }));
    await expect(run(t, "blastTackle")).rejects.toThrow();
    expect(t.toggles.map((x) => x.on)).toEqual([true, false]);
    const m = setup({ kind: "blastTackle", gx: 1, outcomes: ["failure"] });
    const result = await run(m, "blastTackle");
    expect(result.attacks).toBe(2);
    expect(m.toggles.map((x) => x.on)).toEqual([true, false]);
  });
  it("the toggle is cleared when the Gunslinger dies during the Strike", async () => {
    const s = setup({ kind: "blastTackle", gx: 1 });
    s.strikes[0].variants.forEach((v) => { const orig = v.roll.getMockImplementation(); v.roll.mockImplementation(async (a) => { await orig(a); s.gunslinger.isDefeated = true; }); });
    await run(s, "blastTackle");
    expect(s.toggles.map((x) => x.on)).toEqual([true, false]);
  });
  it("a foe no longer adjacent, or a weapon no longer qualifying, spends nothing", async () => {
    const s = setup({ kind: "blastTackle", gx: 1 });
    const entry = await candidateOf(s, "blastTackle");
    s.foes[0].token.x = 600;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, entry)).toEqual({ performed: false });
    expect(s.grappleCalls).toEqual([]);
    const w = setup({ kind: "blastTackle", gx: 1 });
    const entry2 = await candidateOf(w, "blastTackle");
    w.actor.itemTypes.weapon.length = 0;
    expect(await executeGunslingerFeat(w.combat, w.gunslinger, entry2)).toEqual({ performed: false });
  });
});
