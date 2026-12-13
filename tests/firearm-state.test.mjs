import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import {
  ammoCapacity,
  ammoLoaded,
  firearmFacts,
  handsOf,
  isLoadable,
  isRangedFirearm,
  loadedRounds,
  reloadCost,
  wieldedWeapons,
  chooseBackupWeapon,
  ostentatiousPair,
} from "../scripts/firearm-state.mjs";
import { liveWeapon } from "./helpers/firearm-fixture.mjs";

// #1390: firearm and crossbow state read from LIVE weapon items. The weapon data is the real pf2e 8.7.2
// equipment compendium (tests/fixtures/gunslinger-firearm-slice.json). pf2e 8.7.2 has no `system.ammo.value`:
// `system.ammo` is `{ baseType, builtIn, capacity }` and the rounds in the weapon are its `subitems` (ammo
// items with a `quantity`; a magazine counts while its `uses.value` is above 0).

const SLICE = JSON.parse(readFileSync(new URL("./fixtures/gunslinger-firearm-slice.json", import.meta.url), "utf8"));
let n = 0;

/** A live-shaped weapon: the fixture's system data plus the getters the pf2e item class provides. */
function live(slug, { carryType = "held", handsHeld = 1, rounds = 0, capacity = null, subitems = null, sys = null, selected = null } = {}) {
  const source = structuredClone(SLICE.weapons[slug]);
  const system = { ...source.system, equipped: { carryType, handsHeld } };
  if (capacity !== null) system.ammo = { ...system.ammo, capacity };
  if (sys) Object.assign(system, sys);
  const items = subitems ?? (rounds > 0 ? [ammoItem(slug, rounds)] : []);
  const weapon = {
    id: `w${++n}`,
    name: source.name,
    slug,
    type: "weapon",
    system,
    subitems: items,
    get reload() {
      return this.system.reload.value || null;
    },
    get handsHeld() {
      return this.system.equipped.carryType === "held" ? this.system.equipped.handsHeld ?? 1 : 0;
    },
    get isRanged() {
      return !!this.system.range;
    },
    get ammo() {
      return selected;
    },
  };
  return weapon;
}
const ammoItem = (slug, quantity, over = {}) => ({
  id: `a${++n}`,
  type: "ammo",
  quantity,
  isMagazine: false,
  system: { uses: { value: 1, max: 1 } },
  ...over,
});
const actorWith = (weapons, others = []) => ({ itemTypes: { weapon: weapons }, items: [...weapons, ...others] });

describe("isRangedFirearm", () => {
  it("firearm and crossbow groups only", () => {
    expect(isRangedFirearm(live("flintlock-pistol"))).toBe(true);
    expect(isRangedFirearm(live("crossbow"))).toBe(true);
    expect(isRangedFirearm(live("longsword"))).toBe(false);
    expect(isRangedFirearm(live("dagger"))).toBe(false);
    expect(isRangedFirearm(null)).toBe(false);
    expect(isRangedFirearm({})).toBe(false);
  });
});

describe("the real pf2e 8.7.2 weapon data model", () => {
  it("a compendium firearm carries no live ammo value, only baseType/builtIn/capacity", () => {
    const system = SLICE.weapons["flintlock-pistol"].system;
    expect(system.ammo).toEqual({ baseType: "rounds-flintlock-pistol", builtIn: false, capacity: 1 });
    expect(system.ammo).not.toHaveProperty("value");
    expect(system.reload.value).toBe("1");
  });
  it("a raw compendium-shaped weapon (no subitems) is never loaded", () => {
    const raw = { type: "weapon", slug: "flintlock-pistol", system: structuredClone(SLICE.weapons["flintlock-pistol"].system) };
    expect(ammoLoaded(raw)).toBe(false);
    expect(loadedRounds(raw)).toBe(0);
  });
});

describe("ammoLoaded / loadedRounds / ammoCapacity", () => {
  it("loaded only while a subitem round has quantity", () => {
    expect(ammoLoaded(live("flintlock-pistol", { rounds: 1 }))).toBe(true);
    expect(ammoLoaded(live("flintlock-pistol", { rounds: 0 }))).toBe(false);
    expect(ammoLoaded(live("flintlock-pistol", { subitems: [ammoItem("x", 0)] }))).toBe(false);
    expect(ammoLoaded(live("flintlock-pistol", { subitems: undefined }))).toBe(false);
    const noList = live("flintlock-pistol");
    delete noList.subitems;
    expect(ammoLoaded(noList)).toBe(false);
  });
  it("a capacity weapon counts every chambered round", () => {
    const slide = live("slide-pistol", { capacity: 5, rounds: 3 });
    expect(ammoCapacity(slide)).toBe(5);
    expect(loadedRounds(slide)).toBe(3);
    expect(ammoLoaded(slide)).toBe(true);
  });
  it("a spent magazine counts as empty, a fresh one as one load", () => {
    const spent = ammoItem("m", 1, { isMagazine: true, system: { uses: { value: 0, max: 6 } } });
    const fresh = ammoItem("m", 1, { isMagazine: true, system: { uses: { value: 4, max: 6 } } });
    expect(ammoLoaded(live("repeating-hand-crossbow", { subitems: [spent] }))).toBe(false);
    expect(ammoLoaded(live("repeating-hand-crossbow", { subitems: [fresh] }))).toBe(true);
    expect(loadedRounds(live("repeating-hand-crossbow", { subitems: [spent, fresh] }))).toBe(1);
  });
  it("a reload-0 weapon that is not repeating reads its selected ammo (the system's weapon.ammo getter)", () => {
    const w = live("flintlock-pistol", { sys: { reload: { value: "0" } }, selected: ammoItem("x", 4) });
    expect(ammoLoaded(w)).toBe(true);
    const none = live("flintlock-pistol", { sys: { reload: { value: "0" } }, selected: null });
    expect(ammoLoaded(none)).toBe(false);
  });
  it("capacity is 0 for a weapon with no ammo model", () => {
    expect(ammoCapacity(live("longsword"))).toBe(0);
    expect(ammoLoaded(live("longsword"))).toBe(false);
  });
});

describe("isLoadable (a weapon whose loaded state the module tracks)", () => {
  it("firearms and crossbows with an ammo model and capacity, not built-in", () => {
    expect(isLoadable(live("flintlock-pistol"))).toBe(true);
    expect(isLoadable(live("crossbow"))).toBe(true);
    expect(isLoadable(live("longsword"))).toBe(false);
    expect(isLoadable(live("flintlock-pistol", { sys: { ammo: { baseType: null, builtIn: true, capacity: 1 } } }))).toBe(false);
    expect(isLoadable(live("flintlock-pistol", { sys: { ammo: null } }))).toBe(false);
  });
});

describe("reloadCost", () => {
  const withReload = (value) => live("flintlock-pistol", { sys: { reload: { value } } });
  it("the weapon's own system.reload.value, as a number of actions", () => {
    expect(reloadCost(withReload("1"))).toBe(1);
    expect(reloadCost(withReload("2"))).toBe(2);
    expect(reloadCost(withReload("0"))).toBe(0);
  });
  it("'-', null, empty and absent cannot be reloaded", () => {
    expect(reloadCost(withReload("-"))).toBeNull();
    expect(reloadCost(withReload(null))).toBeNull();
    expect(reloadCost(withReload(""))).toBeNull();
    expect(reloadCost(live("flintlock-pistol", { sys: { reload: undefined } }))).toBeNull();
    expect(reloadCost(live("longsword"))).toBeNull();
  });
  it("a repeating weapon's magazine takes 3 actions (the system's own getAttackAmmo value)", () => {
    expect(reloadCost(live("repeating-hand-crossbow"))).toBe(3);
  });
  it("a real compendium reload value", () => {
    expect(reloadCost(live("flintlock-pistol"))).toBe(1);
  });
});

describe("handsOf", () => {
  it("from the weapon's own usage, not how it is currently held", () => {
    expect(handsOf(live("arquebus"))).toBe(2);
    expect(handsOf(live("flintlock-pistol"))).toBe(1);
    expect(handsOf(live("flintlock-pistol", { handsHeld: 2 }))).toBe(1); // a pistol in two hands is still one-handed
    expect(handsOf(live("crossbow"))).toBe(2);
    expect(handsOf(live("hand-crossbow"))).toBe(1);
  });
});

describe("wieldedWeapons", () => {
  it("held weapons only; worn and stowed are not wielded", () => {
    const pistol = live("flintlock-pistol", { carryType: "held", handsHeld: 1 });
    const worn = live("crossbow", { carryType: "worn" });
    const stowed = live("dagger", { carryType: "stowed" });
    expect(wieldedWeapons(actorWith([pistol, worn, stowed]))).toEqual([pistol]);
  });
  it("a two-handed weapon held in one hand is not wielded; in two it is", () => {
    const oneHand = live("arquebus", { carryType: "held", handsHeld: 1 });
    expect(wieldedWeapons(actorWith([oneHand]))).toEqual([]);
    const twoHands = live("arquebus", { carryType: "held", handsHeld: 2 });
    expect(wieldedWeapons(actorWith([twoHands]))).toEqual([twoHands]);
  });
  it("a one-handed pistol held in two hands is wielded", () => {
    const pistol = live("flintlock-pistol", { handsHeld: 2 });
    expect(wieldedWeapons(actorWith([pistol]))).toEqual([pistol]);
  });
  it("an actor with no weapons or no item list is []", () => {
    expect(wieldedWeapons({})).toEqual([]);
    expect(wieldedWeapons(null)).toEqual([]);
  });
});

describe("firearmFacts", () => {
  it("one record per wielded weapon: slug, group, loaded, hands, handsHeld, firearm-or-crossbow, melee, other-hand", () => {
    const pistol = live("flintlock-pistol", { rounds: 1 });
    const sword = live("longsword");
    const facts = firearmFacts(actorWith([pistol, sword]));
    expect(facts.wielded).toEqual([
      expect.objectContaining({ id: pistol.id, slug: "flintlock-pistol", group: "firearm", loaded: true, hands: 1, handsHeld: 1, rangedFirearm: true, melee: false, otherHandMeleeOrEmpty: true }),
      expect.objectContaining({ id: sword.id, slug: "longsword", group: "sword", loaded: false, hands: 1, handsHeld: 1, rangedFirearm: false, melee: true }),
    ]);
  });
  it("the other hand: empty, a one-handed melee weapon, or a shield / second firearm / two-handed grip", () => {
    const pistol = () => live("flintlock-pistol", { rounds: 1 });
    const a = firearmFacts(actorWith([pistol()]));
    expect(a.wielded[0].otherHandMeleeOrEmpty).toBe(true); // empty
    const b = firearmFacts(actorWith([pistol(), live("dagger")]));
    expect(b.wielded[0].otherHandMeleeOrEmpty).toBe(true); // one-handed melee
    const c = firearmFacts(actorWith([pistol(), live("hand-crossbow")]));
    expect(c.wielded[0].otherHandMeleeOrEmpty).toBe(false); // a ranged weapon
    const shield = { id: "sh", type: "shield", handsHeld: 1 };
    const d = firearmFacts(actorWith([pistol()], [shield]));
    expect(d.wielded[0].otherHandMeleeOrEmpty).toBe(false); // a shield is not an empty hand
    const e = firearmFacts(actorWith([live("flintlock-pistol", { rounds: 1, handsHeld: 2 })]));
    expect(e.wielded[0].otherHandMeleeOrEmpty).toBe(false); // both hands on it
    const f = firearmFacts(actorWith([pistol(), live("dagger"), live("longsword")]));
    expect(f.wielded[0].otherHandMeleeOrEmpty).toBe(false); // three weapons cannot be held
  });
  it("is closed-world: no actor is no wielded weapons", () => {
    expect(firearmFacts(null)).toEqual({ wielded: [] });
  });
});

// ---- #1876: the misfire rule gate, the jam flag and black powder ----
import { MISFIRE_RULE, validateMisfireRule, misfireRulePinned, misfireOutcome, setMisfireRule, isJammed, isFlaggedBroken, markFirearmBroken, clearFirearmBroken, firearmFunctional, blackPowderCount, scatterFeet } from "../scripts/firearm-state.mjs";

describe("the misfire rule (#1876)", () => {
  afterEach(() => setMisfireRule(null));
  it("ships pinned with the owner's verbatim text and the jam effect", () => {
    expect(MISFIRE_RULE).toMatchObject({ pinned: true, reviewer: "owner", flatCheckDc: null, effect: "jam" });
    expect(MISFIRE_RULE.text).toContain("If you fail this misfire check, the weapon misfires and jams. The attack is an automatic critical failure, and you must use an Interact action to clear the jam");
    expect(MISFIRE_RULE.text).toContain("it retroactively makes the attack a critical failure.");
    expect(misfireRulePinned()).toBe(true);
    expect(validateMisfireRule(MISFIRE_RULE)).toEqual([]);
  });
  it("an unpinned rule is off and has no validation problems", () => {
    const unpinned = { pinned: false, text: "", reviewer: null, flatCheckDc: null, effect: "jam" };
    expect(misfireRulePinned(unpinned)).toBe(false);
    expect(validateMisfireRule(unpinned)).toEqual([]);
    expect(misfireOutcome(unpinned)).toBeNull();
  });
  it("a pinned rule missing its text or reviewer, or with an unknown effect, is rejected", () => {
    expect(validateMisfireRule({ pinned: true, text: "", reviewer: "owner", effect: "jam" })).toHaveLength(1);
    expect(validateMisfireRule({ pinned: true, text: "x", reviewer: "", effect: "jam" })).toHaveLength(1);
    for (const effect of ["explodes", "broken", undefined]) {
      const rule = { pinned: true, text: "x", reviewer: "owner", effect };
      expect(validateMisfireRule(rule)).toHaveLength(1);
      expect(misfireRulePinned(rule)).toBe(false);
      expect(misfireOutcome(rule)).toBeNull();
    }
    expect(validateMisfireRule(null)).toHaveLength(1);
  });
  it("a pinned jam rule misfires: jammed, an automatic critical failure", () => {
    expect(misfireOutcome()).toMatchObject({ misfired: true, jammed: true, autoCriticalFailure: true });
    expect(misfireOutcome({ pinned: true, text: "x", reviewer: "owner", effect: "jam" })).toMatchObject({ jammed: true });
  });
  it("setMisfireRule injects a rule for the gate and null restores the shipped one", () => {
    setMisfireRule({ pinned: false, text: "", reviewer: null, effect: "jam" });
    expect(misfireRulePinned()).toBe(false);
    expect(misfireOutcome()).toBeNull();
    setMisfireRule(null);
    expect(misfireRulePinned()).toBe(true);
  });
});

describe("jam, black powder and scatter helpers (#1876)", () => {
  it("a jammed, broken or destroyed firearm is not functional", () => {
    expect(firearmFunctional({ isBroken: false })).toBe(true);
    expect(isJammed({ flags: { "pf2e-dungeon-crawl": { jammed: true } } })).toBe(true);
    expect(isJammed({ getFlag: () => true })).toBe(true);
    expect(isJammed({ flags: {} })).toBe(false);
    expect(firearmFunctional({ flags: { "pf2e-dungeon-crawl": { jammed: true } } })).toBe(false);
    expect(firearmFunctional({ isBroken: true })).toBe(false);
    expect(firearmFunctional({ isDestroyed: true })).toBe(false);
    expect(firearmFunctional(null)).toBe(false);
    // #2341: a broken marker on a firearm with no hit points (flags shape, getFlag shape).
    expect(isFlaggedBroken({ flags: { "pf2e-dungeon-crawl": { firearmBroken: true } } })).toBe(true);
    expect(isFlaggedBroken({ getFlag: () => true })).toBe(true);
    expect(isFlaggedBroken({ flags: {} })).toBe(false);
    expect(isFlaggedBroken(null)).toBe(false);
    expect(firearmFunctional({ flags: { "pf2e-dungeon-crawl": { firearmBroken: true } } })).toBe(false);
  });
  it("counts black powder doses across stacks, ignoring other items and empty stacks", () => {
    const dose = (quantity, slug = "black-powder-dose") => ({ slug, quantity });
    const actor = { itemTypes: { consumable: [dose(2), dose(1), dose(5, "other"), dose(0)] }, items: [] };
    expect(blackPowderCount(actor)).toBe(3);
    expect(blackPowderCount({ itemTypes: {}, items: [] })).toBe(0);
  });
  it("reads a scatter-N trait", () => {
    expect(scatterFeet({ system: { traits: { value: ["concussive", "scatter-10"] } } })).toBe(10);
    expect(scatterFeet({ system: { traits: { value: ["concussive"] } } })).toBeNull();
  });
});

describe("firearm broken marker (#2341)", () => {
  it("marks and clears the module flag", async () => {
    const calls = [];
    const item = { setFlag: async (...a) => calls.push(["set", ...a]), unsetFlag: async (...a) => calls.push(["unset", ...a]) };
    await markFirearmBroken(item);
    await clearFirearmBroken(item);
    expect(calls).toEqual([["set", "pf2e-dungeon-crawl", "firearmBroken", true], ["unset", "pf2e-dungeon-crawl", "firearmBroken"]]);
  });
});

// #2290: Instant Backup's chooser. Real compendium weapons (liveWeapon: nested system.equipped, module flags through
// getFlag) beside plain objects (flat flags, no getFlag).
describe("chooseBackupWeapon (#2290)", () => {
  const rounds = (weapon, n = 1) => { weapon.subitems = [{ type: "ammo", quantity: n, system: { baseItem: "x", uses: { value: 1, max: 1 } }, isMagazine: false }]; return weapon; };
  const carried = (slug, over = {}) => liveWeapon(slug, { carryType: "worn", handsHeld: 0, ...over });
  const actorOf = (...weapons) => ({ itemTypes: { weapon: weapons }, items: weapons });
  const released = () => liveWeapon("flintlock-pistol", { rounds: 0 });

  it("prefers a loaded firearm over a melee weapon", () => {
    const sword = carried("longsword");
    const second = carried("flintlock-pistol", { rounds: 1 });
    const r = released();
    expect(chooseBackupWeapon(actorOf(r, sword, second), r)).toBe(second);
  });
  it("prefers a loaded one-handed crossbow-group weapon (hand crossbow) too", () => {
    const hand = carried("hand-crossbow", { rounds: 1 });
    const r = released();
    expect(chooseBackupWeapon(actorOf(r, carried("dagger"), hand), r)).toBe(hand);
  });
  it("picks the best melee weapon by damage when no loaded ranged backup exists; ties go to the first", () => {
    const dagger = carried("dagger");
    const sword = carried("longsword");
    const unloaded = carried("flintlock-pistol");
    const r = released();
    expect(chooseBackupWeapon(actorOf(r, dagger, unloaded, sword), r)).toBe(sword);
    const sword2 = carried("longsword");
    expect(chooseBackupWeapon(actorOf(r, sword, sword2), r)).toBe(sword);
  });
  it("among loaded ranged backups picks the higher damage", () => {
    const small = carried("hand-crossbow", { rounds: 1 });
    const big = carried("flintlock-pistol", { rounds: 1 });
    big.system.damage = { ...big.system.damage, dice: 2, die: "d6" };
    const r = released();
    expect(chooseBackupWeapon(actorOf(r, small, big), r)).toBe(big);
  });
  it("refuses a weapon needing more hands than the released one, and accepts equal and fewer", () => {
    const crossbow = carried("crossbow", { rounds: 1 }); // two-handed
    const r = released(); // one-handed
    expect(chooseBackupWeapon(actorOf(r, crossbow), r)).toBeNull();
    const twoHanded = liveWeapon("crossbow", { rounds: 1 });
    expect(chooseBackupWeapon(actorOf(twoHanded, crossbow2(), carried("dagger")), twoHanded)).toBeTruthy(); // equal (two hands) and fewer (one hand) both fit
    function crossbow2() { return carried("crossbow", { rounds: 1 }); }
    const sameHands = carried("flintlock-pistol", { rounds: 1 });
    expect(chooseBackupWeapon(actorOf(r, sameHands), r)).toBe(sameHands);
  });
  it("skips the released weapon, a held, a dropped, a jammed, a broken and a container-stowed candidate", () => {
    const r = released();
    const held = liveWeapon("longsword"); // held
    const dropped = carried("longsword");
    dropped.system.equipped.carryType = "dropped";
    const jammed = carried("flintlock-pistol", { rounds: 1 });
    jammed.flags = { "pf2e-dungeon-crawl": { jammed: true } };
    jammed.getFlag = (_m, k) => jammed.flags["pf2e-dungeon-crawl"][k];
    const broken = carried("flintlock-pistol", { rounds: 1, broken: true });
    const inBag = carried("longsword");
    inBag.system.equipped.carryType = "stowed";
    inBag.system.containerId = "bag1";
    expect(chooseBackupWeapon(actorOf(r, held, dropped, jammed, broken, inBag), r)).toBeNull();
    // a jammed or broken firearm is skipped but a working melee weapon beside it is still chosen
    const sword = carried("longsword");
    expect(chooseBackupWeapon(actorOf(r, jammed, broken, sword), r)).toBe(sword);
  });
  it("accepts a stowed weapon that is not in a container (carryType stowed, no containerId)", () => {
    const loose = carried("longsword");
    loose.system.equipped.carryType = "stowed";
    const r = released();
    expect(chooseBackupWeapon(actorOf(r, loose), r)).toBe(loose);
  });
  it("returns null with no candidate, no actor or no released weapon", () => {
    const r = released();
    expect(chooseBackupWeapon(actorOf(r), r)).toBeNull();
    expect(chooseBackupWeapon(null, r)).toBeNull();
    expect(chooseBackupWeapon(actorOf(r), null)).toBeNull();
  });
  it("reads a plain-shaped actor (items only, flat jam flag, no getFlag) the same way", () => {
    const plain = (id, over = {}) => ({ id, type: "weapon", system: { group: "sword", usage: { value: "held-in-one-hand" }, damage: { dice: 1, die: "d6" }, range: null, equipped: { carryType: "worn" } }, ...over });
    const r = plain("r", { system: { group: "firearm", usage: { value: "held-in-one-hand" }, damage: { dice: 1, die: "d4" }, range: 40, equipped: { carryType: "held", handsHeld: 1 } } });
    const jam = plain("j", { flags: { "pf2e-dungeon-crawl": { jammed: true } } });
    const ok = plain("ok");
    expect(chooseBackupWeapon({ items: [r, jam, ok] }, r)).toBe(ok);
  });
});

// #2277: Ostentatious Reload's pair: "You're wielding two one-handed firearms" (loaded or not, unlike twinShotPair).
describe("ostentatiousPair (#2277)", () => {
  const actorWith = (...weapons) => ({ itemTypes: { weapon: weapons }, items: weapons });
  const pistolWith = (rounds, over = {}) => liveWeapon("flintlock-pistol", { handsHeld: 1, rounds, ...over });
  it("accepts two held one-handed firearms, loaded or not, in item order", () => {
    const a = pistolWith(1);
    const b = pistolWith(1);
    expect(ostentatiousPair(actorWith(a, b))).toEqual([a, b]);
    const c = pistolWith(0);
    expect(ostentatiousPair(actorWith(a, c))).toEqual([a, c]);
    const d = pistolWith(0);
    expect(ostentatiousPair(actorWith(c, d))).toEqual([c, d]);
  });
  it("rejects one weapon, three held, none, and a pistol held in both hands", () => {
    expect(ostentatiousPair(actorWith(pistolWith(1)))).toBeNull();
    expect(ostentatiousPair(actorWith(pistolWith(1), pistolWith(1), pistolWith(1)))).toBeNull();
    expect(ostentatiousPair(actorWith())).toBeNull();
    expect(ostentatiousPair(actorWith(pistolWith(1, { handsHeld: 2 })))).toBeNull();
    expect(ostentatiousPair(null)).toBeNull();
  });
  it("rejects a two-handed firearm, a non-firearm and a crossbow (a crossbow is not a firearm)", () => {
    const twoHanded = liveWeapon("arquebus", { handsHeld: 2, rounds: 1 });
    expect(ostentatiousPair(actorWith(pistolWith(1), twoHanded))).toBeNull();
    expect(ostentatiousPair(actorWith(pistolWith(1), liveWeapon("longsword", { handsHeld: 1 })))).toBeNull();
    expect(ostentatiousPair(actorWith(pistolWith(1), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })))).toBeNull();
    const heldTwo = pistolWith(1, { sys: { usage: { value: "held-in-two-hands" } } });
    expect(ostentatiousPair(actorWith(pistolWith(1), heldTwo))).toBeNull();
  });
  it("rejects a broken, destroyed or jammed firearm", () => {
    expect(ostentatiousPair(actorWith(pistolWith(1), pistolWith(1, { broken: true })))).toBeNull();
    const jammed = pistolWith(1);
    jammed.flags = { "pf2e-dungeon-crawl": { jammed: true } };
    expect(ostentatiousPair(actorWith(pistolWith(1), jammed))).toBeNull();
  });
  it("ignores weapons that are carried, not held", () => {
    const worn = pistolWith(1, { carryType: "worn", handsHeld: 0 });
    expect(ostentatiousPair(actorWith(pistolWith(1), pistolWith(0), worn))).toHaveLength(2);
  });
  it("reads a plain compendium-shaped actor (items only, nested system.equipped, no itemTypes)", () => {
    const plain = (id, held = true) => ({ id, type: "weapon", system: { group: "firearm", usage: { value: "held-in-one-hand" }, ammo: { baseType: "rounds-flintlock-pistol", builtIn: false, capacity: 1 }, equipped: held ? { carryType: "held", handsHeld: 1 } : { carryType: "worn" }, traits: { value: [] } } });
    const a = plain("a");
    const b = plain("b");
    expect(ostentatiousPair({ items: [a, b, plain("c", false)] })).toEqual([a, b]);
  });
});
