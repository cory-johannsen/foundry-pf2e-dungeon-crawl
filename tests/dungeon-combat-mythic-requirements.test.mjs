import { describe, it, expect } from "vitest";
import { __test__npcSelfRequirementHolds as holds } from "../scripts/dungeon-combat.mjs";
import { WARSHARD_FLAG, isWarshardWeapon, defaultWarshardWeapon } from "../scripts/warshard-weapon.mjs";

// #1858: the nimbus / warshard / weapon-group Requirements predicates, read off the sheet. Group slugs
// ("polearm", "spear") and the nimbus roll option ("ascended-celestial-nimbus", domain `all`) are the
// real pf2e 8.7.2 values.

const MODULE_ID = "pf2e-dungeon-crawl";
let n = 0;
function weapon({ flag, group = "sword", ranged = false, held = true, rank = 2, name = "Blade" } = {}) {
  return {
    id: `w${++n}`,
    name,
    type: "weapon",
    isRanged: ranged,
    proficiencyRank: rank,
    flags: flag === undefined ? {} : { [MODULE_ID]: { [WARSHARD_FLAG]: flag } },
    getFlag: (m, k) => (flag !== undefined && m === MODULE_ID && k === WARSHARD_FLAG ? flag : undefined),
    system: { group, range: ranged ? 30 : null, equipped: { carryType: held ? "held" : "worn", handsHeld: held ? 1 : 0 }, usage: { value: "held-in-one-hand" } },
  };
}
const actorOf = (weapons, { options = {}, dedication = false } = {}) => ({
  type: "character",
  rollOptions: { all: options },
  items: weapons,
  itemTypes: { weapon: weapons, feat: dedication ? [{ slug: "warshard-warrior-dedication" }] : [] },
});

describe("nimbusActive (#1858)", () => {
  const p = { type: "nimbusActive" };
  it("true while the nimbus roll option is on", () => {
    expect(holds(p, actorOf([], { options: { "ascended-celestial-nimbus": true } }), [])).toBe(true);
  });
  it("false when off, absent, or the actor has no rollOptions", () => {
    expect(holds(p, actorOf([], { options: { "ascended-celestial-nimbus": false } }), [])).toBe(false);
    expect(holds(p, actorOf([]), [])).toBe(false);
    expect(holds(p, { items: [] }, [])).toBe(false);
  });
});

describe("wieldingWarshardWeapon / wieldingMeleeWarshardWeapon (#1858)", () => {
  const any = { type: "wieldingWarshardWeapon" };
  const melee = { type: "wieldingMeleeWarshardWeapon" };
  it("a wielded flagged weapon holds; a ranged one is not melee", () => {
    const sword = weapon({ flag: true });
    expect(holds(any, actorOf([sword]), [])).toBe(true);
    expect(holds(melee, actorOf([sword]), [])).toBe(true);
    const bow = weapon({ flag: true, ranged: true, group: "bow" });
    expect(holds(any, actorOf([bow]), [])).toBe(true);
    expect(holds(melee, actorOf([bow]), [])).toBe(false);
  });
  it("the flagged weapon stowed or swapped out: false", () => {
    expect(holds(any, actorOf([weapon({ flag: true, held: false })]), [])).toBe(false);
    expect(holds(any, actorOf([weapon({ flag: true, held: false }), weapon()]), [])).toBe(false);
    expect(holds(any, actorOf([]), [])).toBe(false);
  });
  it("two flagged weapons (data error): any wielded flagged one counts", () => {
    expect(holds(any, actorOf([weapon({ flag: true, held: false }), weapon({ flag: true })]), [])).toBe(true);
  });
  it("a hand-flagged weapon on a non-Dedication actor still evaluates from the flag", () => {
    expect(holds(any, actorOf([weapon({ flag: true })], { dedication: false }), [])).toBe(true);
  });
  it("an unflagged weapon is not the warshard weapon", () => {
    expect(holds(any, actorOf([weapon()]), [])).toBe(false);
  });
});

describe("wieldingWeaponGroup (#1858)", () => {
  const p = { type: "wieldingWeaponGroup", groups: ["polearm", "spear"] };
  it("a wielded polearm or spear holds", () => {
    expect(holds(p, actorOf([weapon({ group: "spear" })]), [])).toBe(true);
    expect(holds(p, actorOf([weapon({ group: "polearm" })]), [])).toBe(true);
  });
  it("other groups, no group, or a stowed spear: false", () => {
    expect(holds(p, actorOf([weapon({ group: "sword" })]), [])).toBe(false);
    expect(holds(p, actorOf([weapon({ group: null })]), [])).toBe(false);
    expect(holds(p, actorOf([weapon({ group: "spear", held: false })]), [])).toBe(false);
  });
});

describe("isWarshardWeapon / defaultWarshardWeapon (#1858)", () => {
  it("a GM choice (true) always counts; the 'default' marker counts only through the AI default", () => {
    const gm = weapon({ flag: true });
    expect(isWarshardWeapon(gm, { actor: actorOf([gm]), isAi: false })).toBe(true);
    const marked = weapon({ flag: "default" });
    expect(isWarshardWeapon(marked, { actor: actorOf([marked], { dedication: true }), isAi: false })).toBe(false);
    expect(isWarshardWeapon(marked, { actor: actorOf([marked], { dedication: true }), isAi: true })).toBe(true);
  });
  it("an AI Dedication character with no GM choice defaults to its primary wielded expert weapon", () => {
    const a = weapon({ rank: 1 });
    const b = weapon({ rank: 2 });
    const actor = actorOf([a, b], { dedication: true });
    expect(defaultWarshardWeapon(actor)).toBe(b);
    expect(isWarshardWeapon(b, { actor, isAi: true })).toBe(true);
    expect(isWarshardWeapon(a, { actor, isAi: true })).toBe(false);
    expect(isWarshardWeapon(b, { actor, isAi: false })).toBe(false);
  });
  it("no default without the Dedication, without an expert wielded weapon, or when a GM choice exists", () => {
    expect(defaultWarshardWeapon(actorOf([weapon({ rank: 2 })]))).toBeNull();
    expect(defaultWarshardWeapon(actorOf([weapon({ rank: 1 })], { dedication: true }))).toBeNull();
    expect(defaultWarshardWeapon(actorOf([weapon({ rank: 2, held: false })], { dedication: true }))).toBeNull();
    const gm = weapon({ flag: true, rank: 1 });
    const other = weapon({ rank: 3 });
    const actor = actorOf([gm, other], { dedication: true });
    expect(defaultWarshardWeapon(actor)).toBeNull();
    expect(isWarshardWeapon(other, { actor, isAi: true })).toBe(false);
  });
});
