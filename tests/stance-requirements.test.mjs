import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { evaluateStanceRequirement, validateStanceRequirementTable, stanceRequirementEntryFor, stanceRequirementMessage, NOT_ENFORCEABLE_STANCES } from "../scripts/stance-requirements.mjs";

// #3124: the evaluator of a stance's own Requirements. Fixtures come in two shapes per predicate: the LIVE shape (read-only prints of a
// live Fighter / Wyrwood Sneak on pf2e 8.7.2: ArmorPF2e `wornArmor`, ShieldPF2e `heldShield`, weapons with `system.range` number|null,
// `reload.value` string|null, `usage.hands`, `equipped { carryType, handsHeld }`, Array traits) and the COMPENDIUM shape (the real pack
// JSON: no `usage.hands`, no `invested`).
const { packsDir } = requirePf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));

const liveWeapon = ({ slug, baseItem = slug, group = "sword", category = "martial", traits = [], range = null, reload = null, hands = 1, carryType = "held", handsHeld = hands }) => ({
  type: "weapon", slug,
  system: { baseItem, group, category, traits: { value: [...traits] }, range, reload: { value: reload, label: reload === null ? null : `Reload ${reload}` },
    usage: { type: "held", hands, value: hands === 2 ? "held-in-two-hands" : "held-in-one-hand", canBeAmmo: false }, equipped: { carryType, invested: null, handsHeld } },
});
// The compendium shape: the real pack item, with only the `equipped` an embedded copy would carry.
const packWeapon = (file, equipped = { carryType: "held", handsHeld: 1 }) => {
  const raw = pack(`equipment/${file}.json`);
  return { type: "weapon", slug: file, system: { ...structuredClone(raw.system), equipped } };
};
const liveShield = ({ slug = "buckler", carryType = "held", handsHeld = 1 } = {}) => ({ type: "shield", slug, system: { baseItem: slug, traits: { value: [] }, equipped: { carryType, handsHeld } } });
const packShield = (file, equipped = { carryType: "held", handsHeld: 1 }) => ({ type: "shield", slug: file, system: { ...structuredClone(pack(`equipment/${file}.json`).system), equipped } });
const liveArmor = (category, slug = "chain-mail") => ({ type: "armor", slug, system: { category, equipped: { carryType: "worn", invested: null, handsHeld: 0, inSlot: true } } });
const packArmor = (file) => { const raw = pack(`equipment/${file}.json`); return { type: "armor", slug: file, system: { ...structuredClone(raw.system), equipped: { carryType: "worn", inSlot: true } } }; };

function actor({ worn = null, weapons = [], shield = null, equipment = [], conditions = [], traits = ["humanoid"] } = {}) {
  const a = {
    wornArmor: worn,
    heldShield: shield && shield.system.equipped.carryType === "held" ? shield : null,
    itemTypes: { weapon: weapons, shield: shield ? [shield] : [], armor: worn ? [worn] : [], equipment, effect: [], feat: [] },
    conditions: conditions.map((slug) => ({ slug })),
    system: { traits: { value: traits } },
  };
  return a;
}
const entry = (...requires) => ({ key: "x", name: "X Stance", featSlug: "x-stance", descriptionHash: "0".repeat(14), requirement: "x", requires, reviewer: "#3124 test entry" });
const run = (requires, a, token = null) => evaluateStanceRequirement(entry(...requires), a, token);
const ok = (requires, a) => run(requires, a).ok;

describe("unarmored / wearingArmor", () => {
  it("unarmored: no armor passes, medium armor fails (live ArmorPF2e shape)", () => {
    expect(ok([{ predicate: "unarmored" }], actor())).toBe(true);
    const r = run([{ predicate: "unarmored" }], actor({ worn: liveArmor("medium") }));
    expect(r.ok).toBe(false);
    expect(r.failed.map((f) => f.predicate)).toEqual(["unarmored"]);
    expect(r.failed[0].fact).toBe("you are wearing armor");
  });
  it("unarmored: the real pack armor (compendium shape) fails, the unarmored category passes", () => {
    expect(ok([{ predicate: "unarmored" }], actor({ worn: packArmor("chain-mail") }))).toBe(false);
    expect(ok([{ predicate: "unarmored" }], actor({ worn: packArmor("explorers-clothing") }))).toBe(true);
  });
  it("wearingArmor is the inverse", () => {
    expect(ok([{ predicate: "wearingArmor" }], actor({ worn: liveArmor("light", "leather-armor") }))).toBe(true);
    expect(ok([{ predicate: "wearingArmor" }], actor({ worn: packArmor("chain-mail") }))).toBe(true);
    const r = run([{ predicate: "wearingArmor" }], actor());
    expect(r.ok).toBe(false);
    expect(r.failed[0].fact).toBe("you are not wearing armor");
  });
  it("an actor with neither wornArmor nor an armor list is unreadable (null), not refused", () => {
    expect(ok([{ predicate: "unarmored" }], { ...actor(), wornArmor: undefined, itemTypes: {} })).toBe(null);
  });
});

describe("notEncumberedNoMediumHeavy", () => {
  const P = [{ predicate: "notEncumberedNoMediumHeavy" }];
  it("passes unarmored, in light armor, and fails encumbered or in medium/heavy armor", () => {
    expect(ok(P, actor())).toBe(true);
    expect(ok(P, actor({ worn: liveArmor("light", "leather-armor") }))).toBe(true);
    expect(ok(P, actor({ conditions: ["encumbered"] }))).toBe(false);
    expect(run(P, actor({ worn: liveArmor("medium") })).failed[0].fact).toBe("you are wearing medium armor");
    expect(run(P, actor({ worn: liveArmor("heavy", "full-plate") })).failed[0].fact).toBe("you are wearing heavy armor");
    expect(run(P, actor({ conditions: ["encumbered"] })).failed[0].fact).toBe("you are encumbered");
  });
  it("compendium shape: the real chain mail (medium) fails, leather armor (light) passes", () => {
    expect(ok(P, actor({ worn: packArmor("chain-mail") }))).toBe(false);
    expect(ok(P, actor({ worn: packArmor("leather-armor") }))).toBe(true);
  });
  it("an actor without `conditions` is unreadable unless armor already failed it", () => {
    const a = actor(); delete a.conditions;
    expect(ok(P, a)).toBe(null);
    const b = actor({ worn: liveArmor("heavy", "full-plate") }); delete b.conditions;
    expect(ok(P, b)).toBe(false);
  });
});

describe("wieldingShield", () => {
  it("live: a held shield passes, none or a worn (strapped) one fails", () => {
    expect(ok([{ predicate: "wieldingShield" }], actor({ shield: liveShield() }))).toBe(true);
    expect(ok([{ predicate: "wieldingShield" }], actor())).toBe(false);
    expect(ok([{ predicate: "wieldingShield" }], actor({ shield: liveShield({ carryType: "worn", handsHeld: 0 }) }))).toBe(false);
  });
  it("baseItem narrows: a buckler passes Buckler Dance, a wooden shield does not (compendium shape has baseItem null: the slug stands in)", () => {
    const P = [{ predicate: "wieldingShield", baseItem: "buckler" }];
    expect(ok(P, actor({ shield: liveShield({ slug: "buckler" }) }))).toBe(true);
    expect(ok(P, actor({ shield: packShield("buckler") }))).toBe(true);
    expect(ok(P, actor({ shield: packShield("wooden-shield") }))).toBe(false);
    expect(run(P, actor({ shield: packShield("wooden-shield") })).failed[0].fact).toBe("you are not wielding a buckler");
  });
  it("without heldShield or a shield list it is unreadable", () => {
    expect(ok([{ predicate: "wieldingShield" }], { itemTypes: {}, system: { traits: { value: [] } } })).toBe(null);
  });
});

describe("wieldingWeapon", () => {
  it("melee / ranged: live shape", () => {
    const sword = liveWeapon({ slug: "longsword" });
    const pistol = liveWeapon({ slug: "clan-pistol", group: "firearm", range: 80, reload: "1" });
    expect(ok([{ predicate: "wieldingWeapon", kind: "melee" }], actor({ weapons: [sword] }))).toBe(true);
    expect(ok([{ predicate: "wieldingWeapon", kind: "ranged" }], actor({ weapons: [sword] }))).toBe(false);
    expect(ok([{ predicate: "wieldingWeapon", kind: "ranged" }], actor({ weapons: [pistol] }))).toBe(true);
    expect(ok([{ predicate: "wieldingWeapon", kind: "melee" }], actor({ weapons: [liveWeapon({ slug: "longsword", carryType: "stowed", handsHeld: 0 })] }))).toBe(false);
  });
  it("melee / ranged: compendium shape (range null vs a number)", () => {
    expect(ok([{ predicate: "wieldingWeapon", kind: "melee" }], actor({ weapons: [packWeapon("longsword")] }))).toBe(true);
    expect(ok([{ predicate: "wieldingWeapon", kind: "ranged" }], actor({ weapons: [packWeapon("shortbow", { carryType: "held", handsHeld: 2 })] }))).toBe(true);
    expect(ok([{ predicate: "wieldingWeapon", kind: "ranged" }], actor({ weapons: [packWeapon("longsword")] }))).toBe(false);
  });
  it("reload 0 reads the string value on both shapes (bows '0', a pistol '1', a melee weapon null)", () => {
    const P = [{ predicate: "wieldingWeapon", kind: "ranged", reload: 0 }];
    expect(ok(P, actor({ weapons: [packWeapon("shortbow", { carryType: "held", handsHeld: 2 })] }))).toBe(true);
    expect(ok(P, actor({ weapons: [liveWeapon({ slug: "shortbow", group: "bow", range: 60, reload: "0", hands: 2 })] }))).toBe(true);
    expect(ok(P, actor({ weapons: [liveWeapon({ slug: "clan-pistol", group: "firearm", range: 80, reload: "1" })] }))).toBe(false);
  });
  it("baseItems, group, traits (all of them), category and hands filter", () => {
    const monkSword = liveWeapon({ slug: "katana", group: "sword", traits: ["monk", "deadly-d8"], hands: 1 });
    const plainSword = liveWeapon({ slug: "longsword", group: "sword" });
    const P = [{ predicate: "wieldingWeapon", group: "sword", traits: ["monk"], hands: 1 }];
    expect(ok(P, actor({ weapons: [monkSword] }))).toBe(true);
    expect(ok(P, actor({ weapons: [plainSword] }))).toBe(false);
    expect(ok([{ predicate: "wieldingWeapon", baseItems: ["longbow", "shortbow"] }], actor({ weapons: [packWeapon("longbow", { carryType: "held", handsHeld: 2 })] }))).toBe(true);
    expect(ok([{ predicate: "wieldingWeapon", baseItems: ["longbow", "shortbow"] }], actor({ weapons: [plainSword] }))).toBe(false);
    expect(ok([{ predicate: "wieldingWeapon", category: "simple" }], actor({ weapons: [plainSword] }))).toBe(false);
    expect(ok([{ predicate: "wieldingWeapon", hands: 2 }], actor({ weapons: [monkSword] }))).toBe(false);
    expect(ok([{ predicate: "wieldingWeapon", hands: 2 }], actor({ weapons: [liveWeapon({ slug: "calamity", baseItem: "greatsword", hands: 2 })] }))).toBe(true);
  });
  it("alternatives: any one filter set suffices", () => {
    const P = [{ predicate: "wieldingWeapon", alternatives: [{ baseItems: ["longbow", "shortbow"] }, { group: "bow", traits: ["monk"] }] }];
    expect(ok(P, actor({ weapons: [liveWeapon({ slug: "gakgung", group: "bow", range: 80, traits: ["monk"], hands: 2 })] }))).toBe(true);
    expect(ok(P, actor({ weapons: [liveWeapon({ slug: "composite-longbow", group: "bow", range: 100, hands: 2 })] }))).toBe(false);
  });
  it("count: two weapons, one in each hand", () => {
    const P = [{ predicate: "wieldingWeapon", kind: "melee", hands: 1, count: 2 }];
    const a = liveWeapon({ slug: "shortsword" }), b = liveWeapon({ slug: "dagger", group: "knife" });
    expect(ok(P, actor({ weapons: [a, b] }))).toBe(true);
    expect(ok(P, actor({ weapons: [a] }))).toBe(false);
  });
  it("an actor with no weapon list is unreadable", () => {
    expect(ok([{ predicate: "wieldingWeapon", kind: "melee" }], { itemTypes: {}, system: { traits: { value: [] } } })).toBe(null);
  });
});

describe("onlyWielding / handsFree", () => {
  const one = [{ predicate: "onlyWielding", kind: "melee", hands: 1 }];
  it("a single one-handed melee weapon and nothing else passes", () => {
    expect(ok(one, actor({ weapons: [liveWeapon({ slug: "longsword" })] }))).toBe(true);
    expect(ok(one, actor({ weapons: [packWeapon("longsword")] }))).toBe(true);
  });
  it("an extra held shield, weapon or held gear fails", () => {
    const sw = liveWeapon({ slug: "longsword" });
    expect(ok(one, actor({ weapons: [sw], shield: liveShield() }))).toBe(false);
    expect(ok(one, actor({ weapons: [sw, liveWeapon({ slug: "dagger", group: "knife" })] }))).toBe(false);
    expect(ok(one, actor({ weapons: [sw], equipment: [{ type: "equipment", slug: "wand", system: { equipped: { carryType: "held", handsHeld: 1 } } }] }))).toBe(false);
    expect(ok(one, actor({ weapons: [sw], equipment: [{ type: "equipment", slug: "rope", system: { equipped: { carryType: "worn", handsHeld: 0 } } }] }))).toBe(true);
  });
  it("a two-handed weapon fails the one-handed filter; nothing held fails", () => {
    expect(ok(one, actor({ weapons: [liveWeapon({ slug: "calamity", baseItem: "greatsword", hands: 2 })] }))).toBe(false);
    expect(ok(one, actor())).toBe(false);
  });
  it("handsFree counts handsHeld across every held item", () => {
    const free1 = [{ predicate: "handsFree", min: 1 }];
    expect(ok(free1, actor())).toBe(true);
    expect(ok(free1, actor({ weapons: [liveWeapon({ slug: "longsword" })] }))).toBe(true);
    expect(ok(free1, actor({ weapons: [liveWeapon({ slug: "longsword" })], shield: liveShield() }))).toBe(false);
    expect(ok(free1, actor({ weapons: [liveWeapon({ slug: "calamity", baseItem: "greatsword", hands: 2 })] }))).toBe(false);
    expect(ok([{ predicate: "handsFree", min: 2 }], actor({ weapons: [liveWeapon({ slug: "longsword" })] }))).toBe(false);
  });
  it("Duelist's Form's shape: only the Aldori dueling sword, a hand free", () => {
    const P = [{ predicate: "onlyWielding", baseItems: ["aldori-dueling-sword"] }, { predicate: "handsFree", min: 1 }];
    expect(ok(P, actor({ weapons: [packWeapon("aldori-dueling-sword")] }))).toBe(true);
    expect(ok(P, actor({ weapons: [packWeapon("longsword")] }))).toBe(false);
  });
});

describe("mutation-found gaps", () => {
  it("a shield in itemTypes that is not held (no heldShield property) does not count", () => {
    const a = actor(); delete a.heldShield; a.itemTypes.shield = [liveShield({ carryType: "worn", handsHeld: 0 })];
    expect(ok([{ predicate: "wieldingShield" }], a)).toBe(false);
    a.itemTypes.shield = [liveShield()];
    expect(ok([{ predicate: "wieldingShield" }], a)).toBe(true);
  });
  it("traits are ALL required", () => {
    const w = liveWeapon({ slug: "x", group: "sword", traits: ["monk"] });
    expect(ok([{ predicate: "wieldingWeapon", traits: ["monk", "parry"] }], actor({ weapons: [w] }))).toBe(false);
    expect(ok([{ predicate: "wieldingWeapon", traits: ["monk"] }], actor({ weapons: [w] }))).toBe(true);
  });
  it("onlyWielding: holding only a shield is not wielding only a weapon", () => {
    expect(ok([{ predicate: "onlyWielding", hands: 1 }], actor({ shield: liveShield() }))).toBe(false);
  });
  it("a weapon with handsHeld set but carryType not held is not held", () => {
    expect(ok([{ predicate: "wieldingWeapon", kind: "melee" }], actor({ weapons: [liveWeapon({ slug: "longsword", carryType: "worn", handsHeld: 1 })] }))).toBe(false);
  });
});

describe("notCondition / notTrait", () => {
  it("notCondition reads the actor's conditions", () => {
    const P = [{ predicate: "notCondition", condition: "fatigued" }];
    expect(ok(P, actor())).toBe(true);
    const r = run(P, actor({ conditions: ["fatigued"] }));
    expect(r.ok).toBe(false);
    expect(r.failed[0].fact).toBe("you are fatigued");
    const a = actor(); delete a.conditions;
    expect(ok(P, a)).toBe(null);
  });
  it("notTrait reads actor.system.traits.value (an Array on pc and npc)", () => {
    const P = [{ predicate: "notTrait", trait: "unholy" }];
    expect(ok(P, actor())).toBe(true);
    expect(ok(P, actor({ traits: ["humanoid", "unholy"] }))).toBe(false);
    expect(run(P, actor({ traits: ["unholy"] })).failed[0].fact).toBe("you are unholy");
    expect(ok(P, { itemTypes: {}, system: {} })).toBe(null);
  });
});

describe("touchingGround (Mountain Stance's half)", () => {
  it("reads the token elevation and movement action", () => {
    const P = [{ predicate: "touchingGround" }];
    expect(run(P, actor(), { elevation: 0, movementAction: "walk" }).ok).toBe(true);
    expect(run(P, actor(), { elevation: 10, movementAction: "walk" }).ok).toBe(false);
    expect(run(P, actor(), { elevation: 0, movementAction: "fly" }).failed[0].fact).toBe("you are not touching the ground");
    expect(run(P, actor(), null).ok).toBe(null);
  });
});

describe("combining predicates", () => {
  it("a failed predicate wins over an unreadable one; unreadable alone is null; all passing is true", () => {
    const P = [{ predicate: "unarmored" }, { predicate: "touchingGround" }];
    expect(run(P, actor({ worn: liveArmor("medium") }), null).ok).toBe(false);
    expect(run(P, actor(), null).ok).toBe(null);
    expect(run(P, actor(), { elevation: 0, movementAction: "walk" }).ok).toBe(true);
    expect(run(P, actor({ worn: liveArmor("medium") }), { elevation: 5, movementAction: "walk" }).failed.map((f) => f.predicate)).toEqual(["unarmored", "touchingGround"]);
  });
  it("an unknown predicate is unreadable, never a refusal", () => {
    expect(run([{ predicate: "nope" }], actor()).ok).toBe(null);
  });
});

describe("stanceRequirementMessage", () => {
  it("names the feat's own requirement and the failed fact", () => {
    const e = { ...entry({ predicate: "unarmored" }), requirement: "unarmored" };
    const r = evaluateStanceRequirement(e, actor({ worn: liveArmor("medium") }), null);
    expect(stanceRequirementMessage("Crane Stance", e, r)).toBe("Crane Stance needs you unarmored, but you are wearing armor, so the stance was not entered.");
  });
  it("joins several failed facts with 'and'", () => {
    const e = { ...entry({ predicate: "unarmored" }, { predicate: "touchingGround" }), requirement: "unarmored and touching the ground" };
    const r = evaluateStanceRequirement(e, actor({ worn: liveArmor("medium") }), { elevation: 5, movementAction: "walk" });
    expect(stanceRequirementMessage("Mountain Stance", e, r)).toBe("Mountain Stance needs you unarmored and touching the ground, but you are wearing armor and you are not touching the ground, so the stance was not entered.");
  });
  it("an unreadable result gets the check-by-hand note", () => {
    const e = { ...entry({ predicate: "unarmored" }), requirement: "unarmored" };
    expect(stanceRequirementMessage("Crane Stance", e, { ok: null, failed: [] })).toBe("Crane Stance needs you unarmored: that could not be read, check it by hand.");
  });
});

describe("validateStanceRequirementTable", () => {
  const good = () => ({ version: 1, entries: [{ key: "crane-stance", name: "Crane Stance", featSlug: "crane-stance", descriptionHash: "0123456789abcd", requirement: "unarmored", requires: [{ predicate: "unarmored" }], reviewer: "#3124: You are unarmored" }] });
  it("accepts a well-formed entry", () => {
    const { entries, problems } = validateStanceRequirementTable(good());
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
  });
  it("rejects an unknown predicate, an unknown field, a bad hash, an empty list, a duplicate and a stray top-level field", () => {
    const bad = (mut) => { const t = good(); mut(t.entries[0]); return validateStanceRequirementTable(t); };
    expect(bad((e) => { e.requires = [{ predicate: "flying" }]; }).entries).toHaveLength(0);
    expect(bad((e) => { e.requires = [{ predicate: "unarmored", extra: 1 }]; }).problems.join("\n")).toMatch(/extra/);
    expect(bad((e) => { e.requires = [{ predicate: "wieldingWeapon", weight: 3 }]; }).entries).toHaveLength(0);
    expect(bad((e) => { e.descriptionHash = "zz"; }).entries).toHaveLength(0);
    expect(bad((e) => { e.requires = []; }).entries).toHaveLength(0);
    expect(bad((e) => { e.surprise = true; }).entries).toHaveLength(0);
    expect(bad((e) => { e.requires = [{ predicate: "handsFree", min: 0 }]; }).entries).toHaveLength(0);
    expect(bad((e) => { e.requires = [{ predicate: "wieldingWeapon", kind: "thrown" }]; }).entries).toHaveLength(0);
    expect(bad((e) => { e.requires = [{ predicate: "wieldingWeapon", count: 3 }]; }).entries).toHaveLength(0);
    expect(bad((e) => { e.requires = [{ predicate: "wieldingWeapon", alternatives: [{ count: 2 }] }]; }).entries).toHaveLength(0);
    const dup = good(); dup.entries.push({ ...dup.entries[0] });
    expect(validateStanceRequirementTable(dup).entries).toHaveLength(1);
    expect(validateStanceRequirementTable({ version: 1, entries: [], extra: 1 }).problems.length).toBeGreaterThan(0);
    expect(validateStanceRequirementTable(null).entries).toEqual([]);
  });
});

describe("stanceRequirementEntryFor", () => {
  const html = "<p><strong>Requirements</strong> You are unarmored</p><hr /><p>Your arms flutter.</p>";
  const table = [{ ...entry({ predicate: "unarmored" }), featSlug: "crane-stance", descriptionHash: descriptionHash(html) }];
  it("matches by slug and description hash; a drifted text or another slug gives null", () => {
    expect(stanceRequirementEntryFor({ slug: "crane-stance", system: { description: { value: html } } }, table)).toBe(table[0]);
    expect(stanceRequirementEntryFor({ slug: "crane-stance", system: { description: { value: `${html}<p>changed</p>` } } }, table)).toBe(null);
    expect(stanceRequirementEntryFor({ slug: "dragon-stance", system: { description: { value: html } } }, table)).toBe(null);
    expect(stanceRequirementEntryFor(null, table)).toBe(null);
  });
  it("two entries with one slug but different texts resolve by hash", () => {
    const html2 = "<p><strong>Requirements</strong> You are wielding a shield</p>";
    const two = [table[0], { ...table[0], key: "other", descriptionHash: descriptionHash(html2) }];
    expect(stanceRequirementEntryFor({ slug: "crane-stance", system: { description: { value: html2 } } }, two).key).toBe("other");
    expect(stanceRequirementEntryFor({ slug: "crane-stance", system: { description: { value: html } } }, two).key).toBe("x");
  });
});

describe("NOT_ENFORCEABLE_STANCES", () => {
  it("is frozen and lists the seven stances with a reason each", () => {
    expect(Object.isFrozen(NOT_ENFORCEABLE_STANCES)).toBe(true);
    expect(NOT_ENFORCEABLE_STANCES.map((s) => s.slug).sort()).toEqual(["anchor-stance", "forests-heart", "intensified-element-stance", "jesters-gambol", "rough-terrain-stance", "spear-of-doom", "unified-stance"]);
    for (const s of NOT_ENFORCEABLE_STANCES) expect(s.reason.length).toBeGreaterThan(20);
  });
});
