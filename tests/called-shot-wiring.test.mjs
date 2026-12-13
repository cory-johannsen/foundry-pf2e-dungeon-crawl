// #2281 WIRING (owner lesson from #2663: a step the fixtures skip failed live): Called Shot through the REAL entry points the
// game uses. Offering: getPendingAgentTurn -> buildPendingAgentTurn (computeGunslingerVocabularyEntries -> buildFeatVocabulary ->
// buildFeatCandidates). Execution: applyAgentDecision -> executeFeatCandidate -> executeGunslingerFeat -> executeCalledShot ->
// the real rollAndApplyStrikeAtVariant. Real feat text, real pistols and crossbow, real creature data; nothing here calls an
// executor or builder directly.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { csSetup, liveWeapon, turnState } from "./helpers/called-shot-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const called = (list) => list.filter((e) => e.gunslingerKind === "calledShot");
const offered = async (s) => called((await getPendingAgentTurn(s.combat)).featVocabulary);

describe("the real turn builder offers Called Shot with a loaded ranged weapon and a foe in range", () => {
  it("offers one entry per foe at cost 2, with the foe's scored part and the flourish trait", async () => {
    const s = csSetup({
      foes: [
        { id: "mage", gx: 2, creature: "kobold-cavern-mage" },
        { id: "brute", gx: 3, creature: "ogre-warrior" },
        { id: "flier", gx: 4, creature: "wyvern", elevation: 30 },
        { id: "ooze", gx: 5, creature: "gelatinous-cube" },
      ],
    });
    const entries = await offered(s);
    expect(entries.map((e) => [e.targetId, e.calledShotPart])).toEqual([["mage", "head"], ["brute", "arms"], ["flier", "wings"], ["ooze", "arms"]]);
    expect(entries[0]).toMatchObject({ type: "feat", kind: "gunslinger", cost: 2, weaponId: s.weapons[0].id });
    expect(entries[0].traits).toContain("flourish");
    expect(entries[0].slug).toContain("called-shot");
    expect(entries.map((e) => e.slug)).toEqual(expect.arrayContaining(["gunslinger:called-shot:flintlock-pistol:mage:head"]));
    expect(entries[0].effectSummary).toMatch(/head/);
    expect(new Set(entries.map((e) => e.slug)).size).toBe(4);
  });
  it("offers the part from the live-shaped foe as well (movement.speeds, itemTypes, Set traits)", async () => {
    const s = csSetup({ foes: [{ id: "mage", gx: 2, creature: "kobold-cavern-mage", live: true }, { id: "flier", gx: 3, creature: "harpy", live: true, elevation: 20 }, { id: "grounded", gx: 4, creature: "harpy", live: true, elevation: 0 }] });
    expect((await offered(s)).map((e) => [e.targetId, e.calledShotPart])).toEqual([["mage", "head"], ["flier", "wings"], ["grounded", "arms"]]);
  });
  it("offers a crossbow too, and offers it for every wielded loaded ranged weapon", async () => {
    const s = csSetup({ weapons: [liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })] });
    expect(await offered(s)).toHaveLength(1);
  });
  it("is not offered without a loaded ranged weapon (unloaded, jammed, or only a melee weapon)", async () => {
    expect(await offered(csSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] }))).toEqual([]);
    const jammed = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    jammed.flags = { "pf2e-dungeon-crawl": { jammed: true } };
    expect(await offered(csSetup({ weapons: [jammed] }))).toEqual([]);
    expect(await offered(csSetup({ weapons: [] }))).toEqual([]);
  });
  it("is not offered beyond the weapon's maximum range (flintlock pistol 6 x 40 = 240 ft)", async () => {
    expect(await offered(csSetup({ foes: [{ id: "near", gx: 40 }] }))).toHaveLength(1); // 200 ft
    expect(await offered(csSetup({ foes: [{ id: "far", gx: 60 }] }))).toEqual([]); // 300 ft
  });
  it("is offered whether or not the misfire rule is pinned (Called Shot's text has no misfire and none is applied)", async () => {
    expect(await offered(csSetup())).toHaveLength(1);
    setMisfireRule({ pinned: false });
    expect(await offered(csSetup())).toHaveLength(1);
  });
  it("is not offered with 1 action left, without the feat, or when the feat text drifted", async () => {
    expect(await offered(csSetup({ actions: 1 }))).toEqual([]);
    expect(await offered(csSetup({ withFeat: false }))).toEqual([]);
    const drifted = csSetup();
    drifted.feat.system.description.value = drifted.feat.system.description.value.replace("falls 20 feet", "falls 10 feet");
    expect(await offered(drifted)).toEqual([]);
  });
  it("is not offered after a flourish this turn (one flourish per turn) or after a finisher (a Strike feat)", async () => {
    const used = csSetup();
    turnState(used.combat).flourishUsed = true;
    expect(await offered(used)).toEqual([]);
    const finisher = csSetup();
    turnState(finisher.combat).finisherUsed = true;
    expect(await offered(finisher)).toEqual([]);
  });
  it("a persisted pick becomes a real candidate carrying the part, the weapon, the target and the feat's cost", async () => {
    const s = csSetup({ foes: [{ id: "mage", gx: 2, creature: "kobold-cavern-mage" }] });
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "feat" && c.gunslingerKind === "calledShot");
    expect(candidate).toMatchObject({ kind: "gunslinger", targetId: "mage", weaponId: s.weapons[0].id, calledShotPart: "head", cost: 2 });
  });
  it("the pick is dropped once a flourish was used this turn", async () => {
    const s = csSetup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    turnState(s.combat).flourishUsed = true;
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.candidates.find((c) => c.gunslingerKind === "calledShot")).toBeUndefined();
  });
});

describe("the real decision path executes the pick", () => {
  /** Picks the offered entry the way the model does and applies it through applyAgentDecision. */
  async function decide(s, targetId) {
    const entry = (await offered(s)).find((e) => !targetId || e.targetId === targetId);
    if (!entry) throw new Error("Called Shot was not offered");
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    await getPendingAgentTurn(s.combat);
    return applyAgentDecision(s.combat, "gs", `feat:${entry.itemId}:${entry.targetId}:${entry.slug}`, "r");
  }
  const created = (s, i = 0) => s.foes[i].actor.createEmbeddedDocuments.mock.calls.flatMap(([, sources]) => sources);

  it("a hit with damage on a caster applies Stupefied 2 to the target, spends 2 actions, raises the penalty one step and uses up the flourish", async () => {
    const s = csSetup({ foes: [{ id: "mage", gx: 2, creature: "kobold-cavern-mage" }] });
    await decide(s);
    expect(s.rolled.map((r) => r.variant)).toEqual([0]);
    expect(created(s).map((x) => x.name)).toEqual(["Effect: Called Shot (Head)"]);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(turnState(s.combat).mapIncrement).toBe(1);
    expect(turnState(s.combat).flourishUsed).toBe(true);
    expect(s.weapons[0].subitems[0].quantity).toBe(0);
  });
  it("a critical hit adds the second, minute-long effect", async () => {
    const s = csSetup({ outcomes: ["criticalSuccess"], foes: [{ id: "brute", gx: 2, creature: "ogre-warrior" }] });
    await decide(s);
    expect(created(s).map((x) => x.name)).toEqual(["Effect: Called Shot (Arms)", "Effect: Called Shot (Arms, Critical)"]);
  });
  it("a miss, and a hit that deals no damage, apply nothing", async () => {
    const miss = csSetup({ outcomes: ["failure"], foes: [{ id: "brute", gx: 2, creature: "ogre-warrior" }] });
    await decide(miss);
    expect(created(miss)).toEqual([]);
    const absorbed = csSetup({ absorb: true, foes: [{ id: "brute", gx: 2, creature: "ogre-warrior" }] });
    await decide(absorbed);
    expect(created(absorbed)).toEqual([]);
  });
  it("wings lowers a flier's token 20 feet (40 on a critical hit), never below 0, with no Prone and no effect", async () => {
    const hit = csSetup({ foes: [{ id: "flier", gx: 2, creature: "wyvern", elevation: 30 }] });
    await decide(hit);
    expect(hit.foes[0].token.elevation).toBe(10);
    expect(created(hit)).toEqual([]);
    expect(hit.foes[0].actor.increaseCondition).not.toHaveBeenCalled();
    const crit = csSetup({ outcomes: ["criticalSuccess"], foes: [{ id: "flier", gx: 2, creature: "harpy", elevation: 25 }] });
    await decide(crit);
    expect(crit.foes[0].token.elevation).toBe(0);
  });
  it("after the flourish is spent the entry is no longer offered (two flourishes in one turn are refused)", async () => {
    const s = csSetup({ actions: 3 });
    await decide(s);
    s.weapons[0].subitems[0].quantity = 1; // reloaded for the sake of the check
    turnState(s.combat).actionsRemaining = 2;
    expect(await offered(s)).toEqual([]);
  });
});
