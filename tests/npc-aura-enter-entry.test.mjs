import { describe, it, expect, vi, afterEach } from "vitest";
import { runAuraEntry, newlyInside, insideKey, pullLine, writeImmunityWindow, IMMUNITY_SLUG, TERRAIN_NOTE } from "../scripts/npc-aura-enter.mjs";
import { MODULE, FAMILY, NAME, row, makeWarden, makeCreature, makeCombat, makeDeps, moveTo } from "./helpers/aura-enter-fixture.mjs";

// #2545 Task 3: the entry check. A creature (or the warden) moving so that the creature is newly inside the radius rolls once Will DC 45;
// the position before the move decides "newly"; the inside record stops a second roll; success writes a 24 hour window; failure and
// critical failure apply attributed Dazzled and post the pull marker. Fixtures carry the live shape (Set traits, EmbeddedCollection
// combatants, TokenDocument-like tokens, rule-written radius flags on both namespaces).
afterEach(() => vi.restoreAllMocks());

const ID = (s) => ({ id: s });
const inside = (combat) => combat.getFlag(MODULE, "auraEnterInside");

/** A warden at column 0 and a hero outside the 30 ft radius (column 12). */
function scene(over = {}) {
  const warden = makeWarden(over.warden);
  const hero = makeCreature(over.hero);
  const combat = makeCombat([warden, hero], over.combat);
  return { warden, hero, combat };
}
/** The hero steps to column `gx`, then the entry check runs for the hero's token with the position before the step. */
async function heroSteps(s, gx, deps) {
  const before = moveTo(s.hero, gx);
  await runAuraEntry(s.combat, s.hero.token, before, deps);
}

describe("pure rules", () => {
  it("newlyInside: only outside then inside", () => {
    expect(newlyInside({ before: false, after: true })).toBe(true);
    expect(newlyInside({ before: true, after: true })).toBe(false);
    expect(newlyInside({ before: false, after: false })).toBe(false);
    expect(newlyInside({ before: true, after: false })).toBe(false);
    expect(newlyInside({ before: null, after: true })).toBe(false);
  });
  it("insideKey is bearer:creature; pullLine names both and says which action", () => {
    expect(insideKey("w", "hero")).toBe("w:hero");
    expect(pullLine("Hero", "the Warden", "next")).toBe("Hero must use its first action on its next turn to move as close to the Warden as possible");
    expect(pullLine("Hero", "the Warden", "eachTurn")).toBe("Hero must use the first action of its turn to move as close to the Warden as possible");
  });
  it("writeImmunityWindow writes now + seconds keyed by the warden's token UUID (dots encoded) and mirrors the sheet effect", async () => {
    const warden = makeWarden();
    const hero = makeCreature();
    const mirror = vi.fn(async () => "created");
    await writeImmunityWindow(hero, warden, 86400, warden.item, { now: () => 1000, mirror });
    expect(hero.actor.setFlag).toHaveBeenCalledTimes(1);
    expect(hero.actor.setFlag).toHaveBeenCalledWith(MODULE, "npcAbilityImmunity", { "Scene_s1_Token_t-w": { [IMMUNITY_SLUG]: 87400 } });
    expect(mirror).toHaveBeenCalledWith({ targetActor: hero.actor, sourceActor: warden.actor, item: warden.item, window: { kind: "seconds", seconds: 86400 } });
  });
  it("writeImmunityWindow never throws when the sheet mirror fails: the window is kept", async () => {
    const warden = makeWarden();
    const hero = makeCreature();
    await expect(writeImmunityWindow(hero, warden, 86400, warden.item, { now: () => 1000, mirror: async () => { throw new Error("x"); } })).resolves.toBeUndefined();
    expect(hero.actor.setFlag).toHaveBeenCalledTimes(1);
  });
});

describe("one save per entry (a)", () => {
  it("a creature stepping from outside to inside rolls one Will DC 45 save; a second step inside rolls nothing; leaving and re-entering rolls again", async () => {
    const s = scene();
    const deps = makeDeps({ outcomes: ["success"] });
    await heroSteps(s, 5, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledWith(s.warden, s.hero, s.warden.item, { save: "will", dc: 45, traits: ["aura", "primal", "visual", "water"], rollOptions: [] });
    expect(inside(s.combat)).toEqual(["w:hero"]);
    await heroSteps(s, 4, deps);
    await heroSteps(s, 5, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    await heroSteps(s, 12, deps);
    expect(inside(s.combat)).toEqual([]);
    await heroSteps(s, 6, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(2);
  });
  it("a creature already inside when no record exists (combat start) rolls on none of its moves inside, only after leaving and re-entering (named reading)", async () => {
    const s = scene({ hero: { gx: 4 } });
    const deps = makeDeps();
    await heroSteps(s, 3, deps);
    await heroSteps(s, 2, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(inside(s.combat)).toEqual(["w:hero"]);
    await heroSteps(s, 12, deps);
    await heroSteps(s, 3, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
  it("the inside record alone stops a second roll: a stale before-position that says outside cannot roll an entry already recorded", async () => {
    const s = scene({ hero: { gx: 5 } });
    const deps = makeDeps();
    await s.combat.setFlag(MODULE, "auraEnterInside", ["w:hero"]);
    moveTo(s.hero, 4);
    await runAuraEntry(s.combat, s.hero.token, { x: 12 * 100, y: 0 }, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
  });
  it("a creature that crosses the aura mid-move and ends outside is not caught (named limit)", async () => {
    const s = scene({ hero: { gx: 12 } });
    const deps = makeDeps();
    await heroSteps(s, 11, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
  });
  it("an NPC creature rolls the same way (the type branch: PC versus NPC)", async () => {
    const s = scene();
    s.hero.actor.type = "npc";
    const deps = makeDeps();
    await heroSteps(s, 5, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
});

describe("the warden moving (b)", () => {
  it("the warden moving so that a creature is newly inside rolls for that creature, never for itself", async () => {
    const s = scene({ hero: { gx: 8 } });
    const deps = makeDeps();
    const before = moveTo(s.warden, 3);
    await runAuraEntry(s.combat, s.warden.token, before, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    expect(deps.rollNpcAbilitySave.mock.calls[0][1]).toBe(s.hero);
    expect(deps.rollNpcAbilitySave.mock.calls.every((c) => c[1] !== s.warden)).toBe(true);
    expect(inside(s.combat)).toEqual(["w:hero"]);
  });
  it("two creatures newly inside each roll once; one already inside rolls nothing", async () => {
    const warden = makeWarden();
    const a = makeCreature({ id: "a", gx: 8 });
    const b = makeCreature({ id: "b", gx: 8 });
    const c = makeCreature({ id: "c", gx: 2 });
    const combat = makeCombat([warden, a, b, c]);
    await combat.setFlag(MODULE, "auraEnterInside", ["w:c"]);
    const deps = makeDeps();
    const before = moveTo(warden, 3);
    await runAuraEntry(combat, warden.token, before, deps);
    expect(deps.rollNpcAbilitySave.mock.calls.map((x) => x[1].id).sort()).toEqual(["a", "b"]);
    expect(combat.getFlag(MODULE, "auraEnterInside").sort()).toEqual(["w:a", "w:b", "w:c"]);
  });
  it("the warden moving away from a creature that stays inside rolls nothing and one that falls outside leaves the record", async () => {
    const s = scene({ hero: { gx: 4 } });
    const deps = makeDeps();
    await s.combat.setFlag(MODULE, "auraEnterInside", ["w:hero"]);
    const before = moveTo(s.warden, -9); // 13 columns away: outside
    await runAuraEntry(s.combat, s.warden.token, before, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(inside(s.combat)).toEqual([]);
  });
});

describe("the row's creature filter", () => {
  it("a creature carrying the excluded trait (live Set shape) is skipped; one without it rolls", async () => {
    const filtered = { ...row(), creatureFilter: { excludeTrait: "demon" } };
    const skip = scene({ hero: { traits: ["demon"] } });
    const d1 = makeDeps({ table: [filtered] });
    await heroSteps(skip, 5, d1);
    expect(d1.rollNpcAbilitySave).not.toHaveBeenCalled();
    const roll = scene();
    const d2 = makeDeps({ table: [filtered] });
    await heroSteps(roll, 5, d2);
    expect(d2.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
});

describe("a success (c)", () => {
  it.each(["success", "criticalSuccess"])("a %s writes the 24 hour window for the warden and applies nothing", async (outcome) => {
    const s = scene();
    const deps = makeDeps({ outcomes: [outcome] });
    await heroSteps(s, 5, deps);
    expect(deps.writeImmunity).toHaveBeenCalledTimes(1);
    expect(deps.writeImmunity).toHaveBeenCalledWith(s.hero, s.warden, 86400, s.warden.item);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE, "auraEnterHeld") ?? []).toEqual([]);
    expect(s.combat.getFlag(MODULE, "auraEnterPull") ?? {}).toEqual({});
    expect(deps.chatLine).toHaveBeenCalledTimes(1);
  });
});

describe("a failure (d)", () => {
  it("applies attributed Dazzled timed until the end of its next turn, posts the pull marker and the card line", async () => {
    const s = scene();
    const deps = makeDeps({ outcomes: ["failure"] });
    await heroSteps(s, 5, deps);
    expect(deps.applyCondition).toHaveBeenCalledWith(s.combat, s.hero, { slug: "dazzled", value: null, sourceFamily: FAMILY }, { source: s.warden });
    expect(deps.scheduleRemoval).toHaveBeenCalledWith(s.combat, s.hero, "dazzled", { until: "endOfNextTurn", source: NAME });
    expect(s.combat.getFlag(MODULE, "auraEnterPull")).toEqual({ hero: { bearerId: "w", name: "Warden of Oceans and Rivers", round: 2, turn: 1, kind: "next" } });
    expect(s.combat.getFlag(MODULE, "auraEnterHeld") ?? []).toEqual([]);
    const card = deps.chatLine.mock.calls[0][0];
    expect(card.outcome).toBe("failure");
    expect(card.html).toContain(pullLine("hero", "Warden of Oceans and Rivers", "next"));
    expect(card.html).toContain("(dazzled)");
  });
  it("a condition a reaction negated is not timed but the pull still applies", async () => {
    const s = scene();
    const deps = makeDeps({ outcomes: ["failure"], applyCondition: vi.fn(async () => "negated") });
    await heroSteps(s, 5, deps);
    expect(deps.scheduleRemoval).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE, "auraEnterPull").hero.kind).toBe("next");
    expect(deps.chatLine.mock.calls[0][0].html).toContain("dazzled (negated)");
  });
});

describe("a critical failure (e)", () => {
  it("applies untimed attributed Dazzled, records the hold and posts the eachTurn marker", async () => {
    const s = scene();
    const deps = makeDeps({ outcomes: ["criticalFailure"] });
    await heroSteps(s, 5, deps);
    expect(deps.applyCondition).toHaveBeenCalledWith(s.combat, s.hero, { slug: "dazzled", value: null, sourceFamily: FAMILY }, { source: s.warden });
    expect(deps.scheduleRemoval).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE, "auraEnterHeld")).toEqual([{ creatureId: "hero", bearerId: "w", entryKey: "bioluminescent-maelstrom|warden-oceans-rivers" }]);
    expect(s.combat.getFlag(MODULE, "auraEnterPull").hero).toMatchObject({ bearerId: "w", kind: "eachTurn", round: 2, turn: 1 });
    expect(deps.chatLine.mock.calls[0][0].html).toContain(pullLine("hero", "Warden of Oceans and Rivers", "eachTurn"));
  });
  it("a second critical failure for the same pair does not duplicate the hold", async () => {
    const s = scene();
    const deps = makeDeps({ outcomes: ["criticalFailure"] });
    await heroSteps(s, 5, deps);
    await heroSteps(s, 12, deps);
    await heroSteps(s, 5, deps);
    expect(s.combat.getFlag(MODULE, "auraEnterHeld")).toHaveLength(1);
  });
});

describe("an immune creature (f)", () => {
  it("does not roll but is recorded inside", async () => {
    const s = scene({ hero: { immuneUntil: 5000 } });
    const deps = makeDeps();
    await heroSteps(s, 5, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(inside(s.combat)).toEqual(["w:hero"]);
  });
  it("an expired window (at or before now) no longer protects", async () => {
    const s = scene({ hero: { immuneUntil: 1000 } });
    const deps = makeDeps();
    await heroSteps(s, 5, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
  it("another warden's window does not protect against this one", async () => {
    const s = scene({ hero: { immuneUntil: 5000, sourceKey: "Scene.s1.Token.other" } });
    const deps = makeDeps();
    await heroSteps(s, 5, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
});

describe("the radius includes the live flag (g)", () => {
  it("a creature 45 ft away is caught with two All Are One stacks (50), not with the plain 30", async () => {
    const plain = scene({ hero: { gx: 12 } });
    const d1 = makeDeps();
    await heroSteps(plain, 9, d1);
    expect(d1.rollNpcAbilitySave).not.toHaveBeenCalled();
    const stacked = scene({ hero: { gx: 12 }, warden: { radiusFlag: 50 } });
    const d2 = makeDeps();
    await heroSteps(stacked, 9, d2);
    expect(d2.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
  it("30 ft is inside and 35 ft is outside with no flag", async () => {
    const s = scene();
    const deps = makeDeps();
    await heroSteps(s, 7, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    await heroSteps(s, 6, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
});

describe("nothing runs (h)", () => {
  const cases = {
    "a changed item text": (s) => { s.warden.item.system.description.value += "<p>x</p>"; },
    "a defeated bearer": (s) => { s.warden.isDefeated = true; },
    "a defeated creature": (s) => { s.hero.isDefeated = true; },
    "a combat not started": (s) => { s.combat.started = false; },
    "a creature with no token": (s) => { s.hero.token = null; },
  };
  for (const [why, mutate] of Object.entries(cases)) {
    it(`${why}`, async () => {
      const s = scene();
      const deps = makeDeps();
      const before = moveTo(s.hero, 5);
      mutate(s);
      await runAuraEntry(s.combat, s.hero.token ?? { id: s.hero.tokenId, x: 500, y: 0, width: 1, height: 1 }, before, deps);
      expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    });
  }
  it("a non-module combat, a non-GM client, an empty table", async () => {
    for (const over of [{ isModuleCombat: () => false }, { isActiveGm: () => false }, { table: [] }]) {
      const s = scene();
      const deps = makeDeps(over);
      await heroSteps(s, 5, deps);
      expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    }
  });
  it("no combat, a token that is not a combatant, and no known position before the move", async () => {
    const s = scene();
    const deps = makeDeps();
    await runAuraEntry(null, s.hero.token, { x: 0, y: 0 }, deps);
    await runAuraEntry(s.combat, ID("stranger"), { x: 0, y: 0 }, deps);
    moveTo(s.hero, 5);
    await runAuraEntry(s.combat, s.hero.token, null, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
  });
  it("the bearer's own token never rolls for itself even when it moves with nobody else about", async () => {
    const warden = makeWarden();
    const combat = makeCombat([warden]);
    const deps = makeDeps();
    const before = moveTo(warden, 3);
    await runAuraEntry(combat, warden.token, before, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
  });
  it("a save that cannot be rolled whispers the GM and applies nothing", async () => {
    const s = scene();
    const deps = makeDeps({ rollNpcAbilitySave: vi.fn(async () => null) });
    await heroSteps(s, 5, deps);
    expect(deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(deps.writeImmunity).not.toHaveBeenCalled();
  });
});

describe("never throws (i)", () => {
  it("a throwing deps call is caught and the next bearer still runs", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w1 = makeWarden({ id: "w1" });
    const w2 = makeWarden({ id: "w2" });
    const hero = makeCreature({ gx: 12 });
    const combat = makeCombat([w1, w2, hero]);
    const roll = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue("success");
    const deps = makeDeps({ rollNpcAbilitySave: roll });
    const before = moveTo(hero, 5);
    await expect(runAuraEntry(combat, hero.token, before, deps)).resolves.toBeUndefined();
    expect(roll).toHaveBeenCalledTimes(2);
    expect(deps.writeImmunity).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("the card (j)", () => {
  it.each(["success", "failure", "criticalFailure"])("a %s card ends with the difficult-terrain note", async (outcome) => {
    const s = scene();
    const deps = makeDeps({ outcomes: [outcome] });
    await heroSteps(s, 5, deps);
    const { html } = deps.chatLine.mock.calls[0][0];
    expect(TERRAIN_NOTE).toMatch(/difficult terrain/);
    expect(html.trim().endsWith(TERRAIN_NOTE) || html.replace(/<[^>]+>/g, "").trim().endsWith(TERRAIN_NOTE)).toBe(true);
  });
});
