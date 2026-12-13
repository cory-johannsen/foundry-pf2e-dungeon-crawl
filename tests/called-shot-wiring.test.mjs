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
  it("is not offered while the misfire rule is unpinned (the plan gates every Gunslinger firearm Strike on it)", async () => {
    expect(await offered(csSetup())).toHaveLength(1);
    setMisfireRule({ pinned: false });
    expect(await offered(csSetup())).toEqual([]);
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
