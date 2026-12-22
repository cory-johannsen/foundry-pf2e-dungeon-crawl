// #2251 WIRING (owner lesson from #2663: a rule that exists but is never reached passes unit tests and fails live): Trick Shot
// through the REAL entry points the game uses. Offering: getPendingAgentTurn -> buildPendingAgentTurn (computeGunslingerVocabularyEntries
// -> buildFeatVocabulary -> buildFeatCandidates). Execution: applyAgentDecision -> executeFeatCandidate -> executeGunslingerFeat ->
// executeTrickShot -> the real rollSharedDamageAndSaves / rollSaveWithReactions. The REAL pf2e 8.7.2 feat text, real pistol and crossbow
// data and a real barrel cover-actor; nothing here calls an executor or builder directly.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { EXPLOSIVE_TYPE_FLAG } from "../scripts/trick-shot.mjs";
import { G, MODULE_ID, formulas, liveWeapon, tsSetup, turnState } from "./helpers/trick-shot-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const trick = (list) => list.filter((e) => e.gunslingerKind === "trickShot");
const offered = async (s) => trick((await getPendingAgentTurn(s.combat)).featVocabulary);
const PINNED = { pinned: true, text: "a critical failure misfires", reviewer: "test", flatCheckDc: null, effect: "jam" };

describe("the real turn builder offers Trick Shot with a loaded firearm and an explosive object in sight and range", () => {
  it("offers one entry per object at cost 2 from the item, naming the object, the easy DC and the burst", async () => {
    const s = tsSetup({ covers: [{ id: "b1", gx: 4 }], regions: [{ id: "reg1", gx: 4, gy: 1 }] });
    const entries = await offered(s);
    expect(entries.map((e) => e.trickShotObject)).toEqual(["cover:b1", "region:reg1"]);
    expect(entries[0]).toMatchObject({ type: "feat", kind: "gunslinger", cost: 2, targetId: null, weaponId: s.weapons[0].id });
    expect(entries[0].slug).toContain("trick-shot");
    expect(new Set(entries.map((e) => e.slug)).size).toBe(2);
    expect(entries[0].effectSummary).toMatch(/Barrel/);
    expect(entries[0].effectSummary).toMatch(/DC 25/);
    expect(entries[0].effectSummary).toMatch(/6d6 fire/);
  });
  it("scales the summary with the Gunslinger's level (DC 28 and 7d6 at level 12)", async () => {
    const [entry] = await offered(tsSetup({ level: 12 }));
    expect(entry.effectSummary).toMatch(/DC 28/);
    expect(entry.effectSummary).toMatch(/7d6/);
  });
  it("offers a crossbow too", async () => {
    expect(await offered(tsSetup({ weapons: [liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })] }))).toHaveLength(1);
  });
  it("offers nothing without an explosive object: no cover, only crates or rubble, or an `explosive`-less Region", async () => {
    expect(await offered(tsSetup({ covers: [] }))).toEqual([]);
    expect(await offered(tsSetup({ covers: [{ id: "c", type: "crate", gx: 3 }, { id: "r", type: "rubble", gx: 4 }] }))).toEqual([]);
    expect(await offered(tsSetup({ covers: [], regions: [{ id: "x", gx: 4, slugs: ["wax-cauldron"] }] }))).toEqual([]);
  });
  it("offers nothing out of range, behind a wall, unloaded, jammed, with a non-firearm or with 1 action left", async () => {
    expect(await offered(tsSetup({ covers: [{ id: "b", gx: 49 }] }))).toEqual([]);
    expect(await offered(tsSetup({ walls: [{ move: 20, door: 0, ds: 0, c: [2 * G, -G, 2 * G, G] }] }))).toEqual([]);
    expect(await offered(tsSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] }))).toEqual([]);
    const jammed = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    jammed.flags = { [MODULE_ID]: { jammed: true } };
    expect(await offered(tsSetup({ weapons: [jammed] }))).toEqual([]);
    expect(await offered(tsSetup({ weapons: [] }))).toEqual([]);
    expect(await offered(tsSetup({ actions: 1 }))).toEqual([]);
  });
  it("is offered whether or not the misfire rule is pinned (Trick Shot's text has no misfire)", async () => {
    expect(await offered(tsSetup())).toHaveLength(1);
    setMisfireRule(PINNED);
    expect(await offered(tsSetup())).toHaveLength(1);
  });
  it("is not offered without the feat, with drifted feat text or after a finisher (it makes a Strike)", async () => {
    expect(await offered(tsSetup({ withFeat: false }))).toEqual([]);
    const drifted = tsSetup();
    drifted.feat.system.description.value = drifted.feat.system.description.value.replace("The object explodes in a", "The object smoulders in a");
    expect(await offered(drifted)).toEqual([]);
    const finisher = tsSetup();
    turnState(finisher.combat).finisherUsed = true;
    expect(await offered(finisher)).toEqual([]);
  });
  it("a persisted pick becomes a real candidate carrying the object, the weapon and the feat's cost", async () => {
    const s = tsSetup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "feat" && c.gunslingerKind === "trickShot");
    expect(candidate).toMatchObject({ kind: "gunslinger", targetId: null, weaponId: s.weapons[0].id, trickShotObject: "cover:barrel1", cost: 2 });
  });
});

describe("the real decision path executes the pick", () => {
  /** Picks the offered entry the way the model does and applies it through applyAgentDecision. */
  async function decide(s, objectId = null) {
    const entry = (await offered(s)).find((e) => !objectId || e.trickShotObject === objectId);
    if (!entry) throw new Error("Trick Shot was not offered");
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "trickShot");
    return applyAgentDecision(s.combat, "gs", candidate.id, "r");
  }
  const burstFoes = [
    { id: "orc", gx: 5, outcome: "failure" }, // 5 ft from the barrel at gx 4
    { id: "friend", gx: 6, disposition: -1, outcome: "success" }, // 10 ft
    { id: "far", gx: 12, outcome: "failure" }, // 40 ft
  ];

  it("a success at level 10 rolls the Strike at variant 0 against DC 25 (the easy DC), destroys the barrel and bursts 6d6 fire", async () => {
    const s = tsSetup({ foes: burstFoes });
    await decide(s);
    expect(s.rolled.map((r) => [r.variant, r.args.dc])).toEqual([[0, { value: 25 }]]);
    expect(s.covers[0].delete).toHaveBeenCalledTimes(1);
    expect(formulas).toEqual(["(6d6)[fire]"]);
    expect(s.foes[0].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.foes[0].actor.saves.reflex.roll.mock.calls[0][0].dc.value).toBe(24); // the class DC
    expect(s.foes[1].actor.saves.reflex.roll).toHaveBeenCalledTimes(1); // an ally in the burst too
    expect(s.foes[2].actor.saves.reflex.roll).not.toHaveBeenCalled(); // 40 ft away
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(turnState(s.combat).mapIncrement).toBe(1);
    expect(s.weapons[0].subitems[0].quantity).toBe(0); // the round was spent
  });
  it("the burst is a basic Reflex save for each creature by degree: the shooter included, an ally halved, a defeated creature spared", async () => {
    const s = tsSetup({
      covers: [{ id: "b1", gx: 4 }],
      foes: [{ id: "failer", gx: 5, outcome: "failure" }, { id: "saver", gx: 6, outcome: "success" }, { id: "critfail", gx: 3, outcome: "criticalFailure" }, { id: "critsave", gx: 4, gy: 1, outcome: "criticalSuccess" }, { id: "dead", gx: 5, gy: 1, defeated: true }],
      shooterSave: "success",
    });
    await decide(s);
    const dmg = (id) => s.foes.find((f) => f.id === id).actor.applyDamage.mock.calls.map((c) => c[0].damage.scaled);
    expect(dmg("failer")).toEqual([undefined]); // full damage
    expect(dmg("saver")).toEqual([0.5]);
    expect(dmg("critfail")).toEqual([2]);
    expect(dmg("critsave")).toEqual([]); // no damage
    expect([...s.foes.find((f) => f.id === "failer").actor.applyDamage.mock.calls[0][0].rollOptions], "#3385: Trick Shot's @Damage carries options:area-damage").toEqual(["area-damage"]);
    expect(s.foes.find((f) => f.id === "dead").actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(s.actor.saves.reflex.roll).toHaveBeenCalledTimes(1); // the shooter at 20 ft is in the burst
    expect(s.actor.applyDamage.mock.calls.map((c) => c[0].damage.scaled)).toEqual([0.5]);
  });
  it("a creature behind a wall from the object is spared", async () => {
    const s = tsSetup({ foes: [{ id: "shielded", gx: 6, outcome: "failure" }, { id: "open", gx: 3, outcome: "failure" }], walls: [{ move: 20, door: 0, ds: 0, c: [6 * G, -G, 6 * G, G] }] });
    await decide(s);
    expect(s.foes[0].actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(s.foes[1].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("a critical success is a success: the barrel is destroyed and the burst rolled", async () => {
    const s = tsSetup({ outcomes: ["criticalSuccess"], foes: burstFoes });
    await decide(s);
    expect(s.covers[0].delete).toHaveBeenCalledTimes(1);
    expect(formulas).toEqual(["(6d6)[fire]"]);
  });
  it("level 12 rolls 7d6 against DC 28", async () => {
    const s = tsSetup({ level: 12, foes: burstFoes });
    await decide(s);
    expect(s.rolled[0].args.dc).toEqual({ value: 28 });
    expect(formulas).toEqual(["(7d6)[fire]"]);
  });
  it("the damage type is the object's flag", async () => {
    const s = tsSetup({ covers: [{ id: "b1", gx: 4, flags: { [EXPLOSIVE_TYPE_FLAG]: "acid" } }], foes: burstFoes });
    await decide(s);
    expect(formulas).toEqual(["(6d6)[acid]"]);
  });
  it("a failure destroys nothing, bursts nothing and still spends the round and the actions", async () => {
    const s = tsSetup({ outcomes: ["failure"], foes: burstFoes });
    await decide(s);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(s.foes[0].actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(s.weapons[0].subitems[0].quantity).toBe(0);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(turnState(s.combat).mapIncrement).toBe(1);
  });
  it("a critical failure follows only the Strike's own result: no misfire, even with the misfire rule pinned (the text has none)", async () => {
    setMisfireRule(PINNED);
    const s = tsSetup({ outcomes: ["criticalFailure"], foes: burstFoes });
    await decide(s);
    expect(s.weapons[0].flags?.[MODULE_ID]?.jammed).toBeUndefined();
    expect(s.weapons[0].isBroken).toBe(false);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
  });
  it("rolls at the turn's current multiple attack penalty step", async () => {
    const s = tsSetup({ mapIncrement: 1, foes: burstFoes });
    await decide(s);
    expect(s.rolled.map((r) => r.variant)).toEqual([1]);
    expect(turnState(s.combat).mapIncrement).toBe(2);
  });
  it("the Region case disables the explosive marker (and leaves the Region) and bursts at the Region's centre", async () => {
    const s = tsSetup({ covers: [], regions: [{ id: "reg1", gx: 4, gy: 0 }], foes: burstFoes });
    await decide(s);
    expect(s.regions[0].behaviors.contents[0].update).toHaveBeenCalledWith({ disabled: true });
    expect(formulas).toEqual(["(6d6)[fire]"]);
    expect(s.foes[0].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.foes[2].actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("the plain-shaped Region (Array regions and behaviors) works too", async () => {
    const s = tsSetup({ covers: [], regions: [{ id: "reg1", gx: 4 }], liveRegions: false, foes: burstFoes });
    await decide(s);
    expect(s.regions[0].behaviors[0].update).toHaveBeenCalledWith({ disabled: true });
  });
  it("a creature whose save cannot be rolled does not stop the others", async () => {
    const s = tsSetup({ foes: burstFoes });
    s.foes[0].actor.saves = {};
    await decide(s);
    expect(s.foes[1].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.covers[0].delete).toHaveBeenCalled();
  });
  it("a pick that no longer holds (the barrel gone, the pistol unloaded, the target moved out of range) spends nothing", async () => {
    for (const break_ of [
      (s) => { s.combat.scene.tokens.splice(s.combat.scene.tokens.indexOf(s.covers[0]), 1); },
      (s) => { s.weapons[0].subitems[0].quantity = 0; },
      (s) => { s.covers[0].x = 80 * G; },
    ]) {
      const s = tsSetup({ foes: burstFoes });
      const [entry] = await offered(s);
      turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
      const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "trickShot");
      break_(s);
      await applyAgentDecision(s.combat, "gs", candidate.id, "r");
      expect(s.rolled).toEqual([]);
      expect(s.covers[0].delete).not.toHaveBeenCalled();
      expect(formulas).toEqual([]);
    }
  });
});

// #2251 live finding (0.134.235): `game.messages.contents` is a cached array that Foundry REPLACES on every change, so an array held across
// the Strike's await never grows. Both shapes run through the real decision path.
describe.each([["plain (one array mutated in place)", false], ["live (a Collection whose contents array is replaced on each add)", true]])("the Strike's chat message is read fresh after the roll: %s", (_name, liveMessages) => {
  async function decide(s) {
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "trickShot");
    return applyAgentDecision(s.combat, "gs", candidate.id, "r");
  }
  const foes = [{ id: "orc", gx: 5, outcome: "failure" }, { id: "far", gx: 12, outcome: "failure" }];
  const whispers = () => JSON.stringify(globalThis.ChatMessage.create.mock.calls);
  it("a hit destroys the barrel and rolls the burst on the creatures within 20 ft", async () => {
    const s = tsSetup({ liveMessages, foes });
    await decide(s);
    expect(s.covers[0].delete).toHaveBeenCalledTimes(1);
    expect(formulas).toEqual(["(6d6)[fire]"]);
    expect(s.foes[0].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.foes[1].actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(whispers()).not.toMatch(/could not be used/);
  });
  it("a miss destroys nothing and bursts nothing, but the Strike was rolled and the round spent", async () => {
    const s = tsSetup({ liveMessages, outcomes: ["failure"], foes });
    await decide(s);
    expect(s.rolled).toHaveLength(1);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
  it("a refused roll (null) spends nothing: no destruction, no burst, the actions stay", async () => {
    const s = tsSetup({ liveMessages, refuse: "null", foes });
    await decide(s);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(whispers()).toMatch(/could not be used -- no action spent/);
  });
  it("a roll that posted no message is treated as refused: nothing is destroyed or burst, the actions stay", async () => {
    const s = tsSetup({ liveMessages, refuse: "silent", foes });
    await decide(s);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(whispers()).toMatch(/could not be used -- no action spent/);
  });
  it("earlier chat history does not count as the roll's message: a roll that posted nothing is refused even with a full log", async () => {
    const s = tsSetup({ liveMessages, refuse: "silent", priorMessages: 5, foes });
    await decide(s);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
  it("a roll that reports a refusal (null) is refused even if a message appeared", async () => {
    const s = tsSetup({ liveMessages, refuse: "nullPosted", foes });
    await decide(s);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
  it("another message landing after the Strike's card does not hide the Strike's degree", async () => {
    const s = tsSetup({ liveMessages, foreignAfter: true, priorMessages: 3, foes });
    await decide(s);
    expect(s.covers[0].delete).toHaveBeenCalledTimes(1);
    expect(formulas).toEqual(["(6d6)[fire]"]);
  });
  it("an unreadable degree destroys nothing and bursts nothing, and tells the GM to resolve it by hand", async () => {
    const s = tsSetup({ liveMessages, outcomes: [undefined], foes });
    await decide(s);
    expect(s.covers[0].delete).not.toHaveBeenCalled();
    expect(formulas).toEqual([]);
    expect(whispers()).toMatch(/degree could not be read/);
    expect(whispers()).not.toMatch(/could not be used/);
  });
});
