// #2283 Task 1: the Penetrating Fire table entry (text-pinned), the pure pair finder, and the cover reading that decides
// whether the nearer foe gives the farther one lesser cover and what cover the farther foe keeps once that is ignored.
// Real pf2e 8.7.2 text and sizes (tests/fixtures/penetrating-fire-real.json); cover inputs both as plain cells and as the
// REAL coverInputFor builds them from a live-shaped scene.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GUNSLINGER_FEATS, findGunslingerFeat, gunslingerAuditRows, penetratingFirePairs } from "../scripts/firearm-state.mjs";
import { farCoverIgnoringNear, lesserCoverFromNear, penetratingFireWeapons } from "../scripts/penetrating-fire.mjs";
import { coverBetween } from "../scripts/cover-calc.mjs";
import { coverInputFor } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { liveWeapon } from "./helpers/firearm-fixture.mjs";
import { G, pfFeatItem, pfSetup } from "./helpers/penetrating-fire-fixture.mjs";

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

describe("the GUNSLINGER_FEATS entry", () => {
  it("is pinned to the real item text, kind penetratingFire, cost 2 from the item", () => {
    const item = pfFeatItem();
    const entry = findGunslingerFeat(item);
    expect(entry).toBe(GUNSLINGER_FEATS.get("penetrating-fire"));
    expect(entry.kind).toBe("penetratingFire");
    expect(entry.reviewer).toBe("#2283 planner, read against pf2e 8.7.2 penetrating-fire");
    expect(item.system.actions.value).toBe(2);
    for (const pin of [
      "You're wielding a loaded firearm or crossbow.",
      "Choose two targets, one of which would give the other lesser cover against your ranged attacks.",
      "Make a single ranged Strike with the required weapon against both targets.",
      "This attack ignores any lesser cover the nearer target provides the other.",
      "Roll damage only once and apply it to each creature you hit.",
      "counts as two attacks for your multiple attack penalty",
    ]) expect(entry.verifiedText).toContain(pin);
  });
  it("a drifted text disables it and warns once", () => {
    const item = pfFeatItem();
    item.system.description.value = item.system.description.value.replace("Roll damage only once", "Roll damage twice");
    expect(findGunslingerFeat(item)).toBeNull();
    expect(findGunslingerFeat(item)).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn.mock.calls[0][0]).toMatch(/penetrating-fire/);
  });
  it("appears in the audit rows", () => {
    expect(gunslingerAuditRows().map((r) => r.slug)).toContain("penetrating-fire");
  });
});

describe("penetratingFirePairs (pure)", () => {
  const foe = (id, feet, over = {}) => ({ id, feet, ...over });
  const run = (foes, gives, extra = {}) => penetratingFirePairs({ foes, distanceFeet: (f) => f.feet, maxRangeFeet: 60, gives, scoreOf: (f) => f.value ?? 1, ...extra });
  it("pairs a near and a far foe when the near one gives the far one lesser cover", () => {
    const foes = [foe("a", 10), foe("b", 20)];
    expect(run(foes, (n, f) => n.id === "a" && f.id === "b")).toEqual([{ nearId: "a", farId: "b", value: 2 }]);
  });
  it("offers nothing when no foe gives another lesser cover", () => {
    expect(run([foe("a", 10), foe("b", 20)], () => false)).toEqual([]);
  });
  it("needs the near foe strictly nearer, and never pairs a foe with itself", () => {
    const gives = vi.fn(() => true);
    expect(run([foe("a", 10), foe("b", 10)], gives)).toEqual([]);
    expect(gives).not.toHaveBeenCalled();
    expect(run([foe("a", 10)], gives)).toEqual([]);
  });
  it("drops a pair with either foe beyond the weapon's maximum range, and a defeated or sightless foe", () => {
    const gives = () => true;
    expect(run([foe("a", 10), foe("b", 65)], gives)).toEqual([]);
    expect(run([foe("a", 65), foe("b", 70)], gives)).toEqual([]);
    expect(run([foe("a", 10), foe("b", 20, { isDefeated: true })], gives)).toEqual([]);
    expect(run([foe("a", 10, { hasLineOfSight: false }), foe("b", 20)], gives)).toEqual([]);
  });
  it("ranks by combined value and caps", () => {
    const foes = [foe("a", 10, { value: 1 }), foe("b", 20, { value: 5 }), foe("c", 30, { value: 3 })];
    const pairs = run(foes, () => true);
    expect(pairs.map((p) => `${p.nearId}${p.farId}:${p.value}`)).toEqual(["bc:8", "ab:6", "ac:4"]);
    expect(run(foes, () => true, { cap: 2 })).toHaveLength(2);
  });
});

/** The cover input for the far foe, as plain cells (no live objects). */
const plain = (over = {}) => ({
  attacker: { id: "gs", gx: 0, gy: 0, size: "med" },
  target: { id: "far", gx: 4, gy: 0, size: "sm" },
  creatures: [{ id: "near", gx: 2, gy: 0, size: "sm", cells: [{ gx: 2, gy: 0 }] }],
  coverCells: [], targetEffectLevel: null, lineBlocked: false, ...over,
});

describe("lesserCoverFromNear / farCoverIgnoringNear on plain cells", () => {
  it("a small near foe in the line gives lesser cover, which Penetrating Fire then ignores", () => {
    expect(coverBetween(plain()).level).toBe("lesser");
    expect(lesserCoverFromNear(plain(), "near")).toBe(true);
    expect(farCoverIgnoringNear(plain(), "near")).toMatchObject({ level: "none", extraBonus: 0 });
  });
  it("a near foe off the line gives nothing", () => {
    const input = plain({ creatures: [{ id: "near", gx: 2, gy: 3, size: "sm", cells: [{ gx: 2, gy: 3 }] }] });
    expect(lesserCoverFromNear(input, "near")).toBe(false);
  });
  it("a creature two sizes larger than both ends gives standard cover, which is not lesser (no pair)", () => {
    const input = plain({ creatures: [{ id: "near", gx: 2, gy: 0, size: "huge", cells: [{ gx: 2, gy: 0 }] }], target: { id: "far", gx: 4, gy: 0, size: "sm" }, attacker: { id: "gs", gx: 0, gy: 0, size: "sm" } });
    expect(coverBetween(input).level).toBe("standard");
    expect(lesserCoverFromNear(input, "near")).toBe(false);
  });
  it("a cover item behind the near foe still counts for the far foe: still a pair, the standard cover stays", () => {
    const input = plain({ coverCells: [{ gx: 3, gy: 0 }] });
    expect(coverBetween(input).level).toBe("standard");
    expect(lesserCoverFromNear(input, "near")).toBe(true);
    expect(farCoverIgnoringNear(input, "near")).toMatchObject({ level: "standard", bonus: 2, extraBonus: 2 });
  });
  it("a wall on the line is no line of effect: not a pair", () => {
    expect(lesserCoverFromNear(plain({ lineBlocked: true }), "near")).toBe(false);
  });
  it("a second creature in the line still gives lesser cover once the near foe is ignored", () => {
    const input = plain({ creatures: [{ id: "near", gx: 2, gy: 0, size: "sm", cells: [{ gx: 2, gy: 0 }] }, { id: "third", gx: 3, gy: 0, size: "sm", cells: [{ gx: 3, gy: 0 }] }] });
    expect(farCoverIgnoringNear(input, "near")).toMatchObject({ level: "lesser", extraBonus: 1 });
  });
  it("a far foe already carrying a Take Cover effect: only the part beyond the effect is extra", () => {
    const input = plain({ targetEffectLevel: "standard", coverCells: [{ gx: 3, gy: 0 }] });
    expect(farCoverIgnoringNear(input, "near")).toMatchObject({ level: "standard", extraBonus: 0 });
    const lesserEffect = plain({ targetEffectLevel: "lesser", coverCells: [{ gx: 3, gy: 0 }] });
    expect(farCoverIgnoringNear(lesserEffect, "near")).toMatchObject({ level: "standard", extraBonus: 1 });
  });
  it("never mutates the input it is given", () => {
    const input = plain();
    const copy = structuredClone(input);
    lesserCoverFromNear(input, "near");
    farCoverIgnoringNear(input, "near");
    expect(input).toEqual(copy);
  });
});

describe("the same readings on the live-shaped input the real coverInputFor builds", () => {
  const inputFor = (s, farId = "far") => coverInputFor(s.combat, s.gunslinger, s.foes[farId]);
  it("a goblin near a goblin far: lesser, ignored", () => {
    const s = pfSetup();
    const input = inputFor(s);
    expect(input.creatures.map((c) => c.id)).toEqual(["tok-near"]);
    expect(lesserCoverFromNear(input, "tok-near")).toBe(true);
    expect(farCoverIgnoringNear(input, "tok-near")).toMatchObject({ level: "none", extraBonus: 0 });
  });
  it("a real ogre warrior (large) near two medium-sized ends is still only lesser; a real cloud giant (huge) is standard", () => {
    const ogre = pfSetup({ foes: [{ id: "near", at: [2, 0], creature: "ogre" }, { id: "far", at: [5, 0], creature: "goblin" }] });
    const ogreInput = inputFor(ogre);
    expect(ogreInput.creatures[0].size).toBe("lg");
    expect(lesserCoverFromNear(ogreInput, "tok-near")).toBe(true);
    const giant = pfSetup({ foes: [{ id: "near", at: [2, 0], creature: "giant" }, { id: "far", at: [6, 0], creature: "goblin" }] });
    const giantInput = inputFor(giant);
    expect(giantInput.creatures[0].size).toBe("huge");
    expect(giantInput.creatures[0].cells).toHaveLength(9);
    expect(lesserCoverFromNear(giantInput, "tok-near")).toBe(false);
  });
  it("a cover item behind the near foe and a wall: a pair keeps its standard cover; a wall removes the line", () => {
    const covered = pfSetup({ covers: [[3, 0]] });
    expect(lesserCoverFromNear(inputFor(covered), "tok-near")).toBe(true);
    expect(farCoverIgnoringNear(inputFor(covered), "tok-near")).toMatchObject({ level: "standard", extraBonus: 2 });
    const walled = pfSetup({ walls: [{ move: 20, door: 0, ds: 0, c: [3 * G, -G, 3 * G, G] }] });
    expect(inputFor(walled).lineBlocked).toBe(true);
    expect(lesserCoverFromNear(inputFor(walled), "tok-near")).toBe(false);
  });
});

describe("penetratingFireWeapons", () => {
  it("is every wielded loaded firearm or crossbow that still works", () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    const crossbow = liveWeapon("hand-crossbow", { rounds: 1 });
    const empty = liveWeapon("arquebus", { rounds: 0 });
    const sword = liveWeapon("longsword");
    const actor = { itemTypes: { weapon: [pistol, crossbow, empty, sword] }, items: [pistol, crossbow, empty, sword] };
    expect(penetratingFireWeapons(actor).map((w) => w.slug).sort()).toEqual(["flintlock-pistol", "hand-crossbow"]);
  });
  it("does not need the owner-pinned misfire rule (the feat text has no misfire)", () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    expect(penetratingFireWeapons({ itemTypes: { weapon: [pistol] }, items: [pistol] })).toHaveLength(1);
  });
});
