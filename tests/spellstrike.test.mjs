import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  MAGUS_FEATS, arcaneCascadeBonus, devastatingDamage, findMagusFeat, isConfluxSpell, magusAuditRows, rechargesSpellstrike, spellCanDealDamage, spellFirstDamageType, spellstrikeEligibleSpell, spellstrikeReach,
} from "../scripts/spellstrike.mjs";

// #1389: real item text from the pf2e 8.7.2 compendium packs (classfeatures, feats-srd, spells-srd).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/magus-spellstrike-slice.json", import.meta.url), "utf8")).items;
const real = (slug) => {
  const item = SLICE.find((i) => i.slug === slug);
  if (!item) throw new Error(`fixture has no ${slug}`);
  return structuredClone(item);
};
const spell = (over = {}) => ({
  slug: "x", system: { time: { value: "2" }, traits: { value: ["attack"] }, defense: null, area: null, level: { value: 1 }, ...over },
});

afterEach(() => vi.restoreAllMocks());

describe("spellstrikeEligibleSpell", () => {
  it("real spells: attack and save spells of 1 or 2 actions qualify", () => {
    for (const slug of ["ray-of-frost", "fire-ray", "telekinetic-projectile", "daze", "electric-arc"]) {
      expect(spellstrikeEligibleSpell(real(slug)), slug).toBe(true);
    }
  });
  it("real spells: an area spell, and a no-attack no-save spell, do not", () => {
    expect(spellstrikeEligibleSpell(real("lightning-bolt"))).toBe(false); // area line, save
    expect(spellstrikeEligibleSpell(real("hasted-assault"))).toBe(false); // neither attack nor save
  });
  it("action cost: 1, 2 and '1 to 2' qualify; 3, a reaction, a free action and a ritual duration do not", () => {
    for (const v of ["1", "2", "1 to 2"]) expect(spellstrikeEligibleSpell(spell({ time: { value: v } })), v).toBe(true);
    for (const v of ["3", "reaction", "free", "1 hour", "1 to 3", ""]) expect(spellstrikeEligibleSpell(spell({ time: { value: v } })), v).toBe(false);
  });
  it("needs an attack roll (attack trait) or a save; an area on either disqualifies; closed world on missing data", () => {
    expect(spellstrikeEligibleSpell(spell({ traits: { value: [] } }))).toBe(false);
    expect(spellstrikeEligibleSpell(spell({ traits: { value: [] }, defense: { save: { statistic: "will" } } }))).toBe(true);
    expect(spellstrikeEligibleSpell(spell({ area: { type: "burst", value: 10 } }))).toBe(false);
    expect(spellstrikeEligibleSpell(null)).toBe(false);
    expect(spellstrikeEligibleSpell({})).toBe(false);
  });
});

describe("conflux spells and the recharge rule", () => {
  it("a focus spell with the magus trait is a conflux spell; another class's focus spell and a plain cantrip are not", () => {
    expect(isConfluxSpell(real("hasted-assault"))).toBe(true);
    expect(isConfluxSpell(real("force-fang"))).toBe(true);
    expect(isConfluxSpell(real("fire-ray"))).toBe(false); // a cleric focus spell
    expect(isConfluxSpell(real("ray-of-frost"))).toBe(false);
    expect(isConfluxSpell(null)).toBe(false);
    expect(isConfluxSpell(spell({ traits: { value: ["magus"] } }))).toBe(false); // magus trait without focus
  });
  it("only a conflux spell that takes at least 1 action recharges", () => {
    expect(rechargesSpellstrike({ spell: real("hasted-assault"), cost: 1 })).toBe(true);
    expect(rechargesSpellstrike({ spell: real("hasted-assault"), cost: 2 })).toBe(true);
    expect(rechargesSpellstrike({ spell: real("hasted-assault"), cost: 0 })).toBe(false); // free action or reaction
    expect(rechargesSpellstrike({ spell: real("fire-ray"), cost: 2 })).toBe(false);
    expect(rechargesSpellstrike({ spell: real("ray-of-frost"), cost: 2 })).toBe(false);
    expect(rechargesSpellstrike({ spell: null, cost: 1 })).toBe(false);
  });
});

describe("the reviewed Magus feat table", () => {
  const SLUGS = ["cascading-ray", "devastating-spellstrike", "distracting-spellstrike", "lunging-spellstrike", "rapid-recharge", "spell-swipe"];
  it("holds exactly the first-slice feats, each pinned", () => {
    expect([...MAGUS_FEATS.keys()].sort()).toEqual(SLUGS);
    for (const entry of MAGUS_FEATS.values()) {
      expect(entry.verifiedText.length).toBeGreaterThan(0);
      expect(entry.reviewer).toBeTruthy();
    }
  });
  it.each(SLUGS)("%s matches its real compendium item", (slug) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const entry = findMagusFeat(real(slug));
    expect(entry).not.toBeNull();
    expect(entry).toBe(MAGUS_FEATS.get(slug));
    expect(warn).not.toHaveBeenCalled();
  });
  it("kinds", () => {
    expect(Object.fromEntries([...MAGUS_FEATS].map(([k, v]) => [k, v.kind]))).toEqual({
      "spell-swipe": "spellSwipe", "cascading-ray": "cascadingRay", "lunging-spellstrike": "lunging",
      "distracting-spellstrike": "distracting", "rapid-recharge": "rapidRecharge", "devastating-spellstrike": "devastating",
    });
  });
  it("a one-word change in the item's text disables the entry and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("spell-swipe");
    item.system.description.value = item.system.description.value.replace("two creatures", "three creatures");
    expect(findMagusFeat(item)).toBeNull();
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("spell-swipe");
  });
  it("an entry with no verifiedText is rejected; an unknown item is null", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const table = new Map([["spell-swipe", { kind: "spellSwipe", reviewer: "x" }], ["cascading-ray", { kind: "cascadingRay", verifiedText: [], reviewer: "x" }]]);
    expect(findMagusFeat(real("spell-swipe"), table)).toBeNull();
    expect(findMagusFeat(real("cascading-ray"), table)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(findMagusFeat(real("daze"))).toBeNull();
    expect(findMagusFeat(null)).toBeNull();
  });
  it("#1871: Devastating Spellstrike is pinned to the real emanation, damage-step and Arcane Cascade sentences", () => {
    const entry = MAGUS_FEATS.get("devastating-spellstrike");
    expect(entry.reviewer).toContain("#1871");
    const text = real("devastating-spellstrike").system.description.value;
    for (const pin of entry.verifiedText) expect(text, pin).toContain(pin);
    expect(entry.verifiedText.join(" ")).toContain("not including the target");
    expect(entry.verifiedText.join(" ")).toContain("3 at 9th level, 4 at 14th level, and 5 at 19th level");
    expect(entry.verifiedText.join(" ")).toContain("Arcane Cascade");
  });
  it("#1871: a changed Devastating Spellstrike damage step disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("devastating-spellstrike");
    item.system.description.value = item.system.description.value.replace("increases to 3 at 9th level", "increases to 4 at 9th level");
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("#1871: Overwhelming Spellstrike is not in the table (its resistance-ignore cannot be capped by the system)", () => {
    expect(MAGUS_FEATS.has("overwhelming-spellstrike")).toBe(false);
  });
  it("magusAuditRows is sorted by slug", () => {
    const rows = magusAuditRows();
    expect(rows.map((r) => r.slug)).toEqual(SLUGS);
    expect(rows[0]).toMatchObject({ slug: "cascading-ray", kind: "cascadingRay", verifiedTextCount: MAGUS_FEATS.get("cascading-ray").verifiedText.length });
  });
});

describe("Lunging Spellstrike reach", () => {
  const staff = { baseItem: "staff", reachFeet: 5 };
  const sword = { baseItem: "longsword", reachFeet: 5 };
  const ranked = (rank, traits = []) => ({ system: { level: { value: rank }, traits: { value: traits } } });
  it("adds 5 ft x the spell's rank for a staff and a non-cantrip, non-focus spell", () => {
    for (const rank of [1, 2, 3, 4, 5]) expect(spellstrikeReach(staff, ranked(rank), "lunging"), `rank ${rank}`).toBe(5 + 5 * rank);
    expect(spellstrikeReach({ ...staff, reachFeet: 10 }, ranked(3), { kind: "lunging" })).toBe(25);
  });
  it("not for a cantrip, a focus spell, a non-staff, or without the feat", () => {
    expect(spellstrikeReach(staff, ranked(1, ["cantrip"]), "lunging")).toBe(5);
    expect(spellstrikeReach(staff, ranked(1, ["focus"]), "lunging")).toBe(5);
    expect(spellstrikeReach(sword, ranked(3), "lunging")).toBe(5);
    expect(spellstrikeReach(staff, ranked(3), null)).toBe(5);
    expect(spellstrikeReach(staff, ranked(3), "spellSwipe")).toBe(5);
  });
  it("uses the heightened rank when the spell is cast at a higher rank", () => {
    const heightened = { system: { level: { value: 1 }, location: { heightenedLevel: 3 }, traits: { value: [] } } };
    expect(spellstrikeReach(staff, heightened, "lunging")).toBe(20);
  });
});

describe("#1871: spellCanDealDamage", () => {
  const withDamage = (damage) => ({ slug: "x", system: { damage } });
  it("real damage spells can; a healing-only spell and a utility spell cannot; heal-and-harm spells can", () => {
    expect(spellCanDealDamage(withDamage({ 0: { formula: "2d4", type: "cold", kinds: ["damage"] } }))).toBe(true);
    expect(spellCanDealDamage(withDamage({ 0: { formula: "1d8", type: "vitality", kinds: ["damage", "healing"] } }))).toBe(true);
    expect(spellCanDealDamage(withDamage({ 0: { formula: "1d8", type: "vitality", kinds: ["healing"] } }))).toBe(false);
    expect(spellCanDealDamage(withDamage({}))).toBe(false);
    expect(spellCanDealDamage({ slug: "x", system: {} })).toBe(false);
    expect(spellCanDealDamage(null)).toBe(false);
  });
});

describe("#1871: damage kinds on a live spell are a Set, not an array", () => {
  // A prepared spell on the live world holds `system.damage[*].kinds` as a Set (its `_source` is the Array
  // the compendium JSON uses), so the helpers must read both.
  const live = (damage) => ({ slug: "x", system: { damage } });
  it("spellCanDealDamage accepts a Set of kinds", () => {
    expect(spellCanDealDamage(live({ 0: { formula: "2d4", type: "cold", kinds: new Set(["damage"]) } }))).toBe(true);
    expect(spellCanDealDamage(live({ 0: { formula: "1d8", type: "vitality", kinds: new Set(["damage", "healing"]) } }))).toBe(true);
    expect(spellCanDealDamage(live({ 0: { formula: "1d8", type: "vitality", kinds: new Set(["healing"]) } }))).toBe(false);
    expect(spellCanDealDamage(live({ 0: { formula: "1d8", type: "fire", kinds: new Set() } }))).toBe(false);
  });
  it("spellFirstDamageType reads a Set of kinds", () => {
    expect(spellFirstDamageType(live({ 0: { type: "vitality", kinds: new Set(["healing"]) }, 1: { type: "void", kinds: new Set(["damage"]) } }))).toEqual({ type: "void", all: ["void"] });
    expect(spellFirstDamageType(live({ 0: { type: "fire", kinds: new Set(["damage"]) }, 1: { type: "cold", kinds: ["damage"] } }))).toEqual({ type: "fire", all: ["fire", "cold"] });
  });
});

describe("#1871: the magus-gunslinger audit fixture", () => {
  const rows = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
  const row = (slug) => rows.find((r) => r.slug === slug);
  it("Devastating Spellstrike is an override of kind devastating", () => {
    expect(row("devastating-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:devastating", reason: null });
  });
  it("Meteoric, Dispelling and Shattering Spellstrike are unsupported, with the filed ticket in the reason", () => {
    expect(row("meteoric-spellstrike")).toMatchObject({ outcome: "unsupported" });
    expect(row("meteoric-spellstrike").reason).toContain("#2225");
    expect(row("dispelling-spellstrike")).toMatchObject({ outcome: "unsupported" });
    expect(row("dispelling-spellstrike").reason).toContain("#2226");
    expect(row("shattering-spellstrike")).toMatchObject({ outcome: "unsupported" });
    expect(row("shattering-spellstrike").reason).toContain("#2227");
  });
});

describe("#1871: devastatingDamage", () => {
  it("is 2, 3 at 9th, 4 at 14th and 5 at 19th level", () => {
    const at = (l) => devastatingDamage(l);
    expect([4, 8, 9, 13, 14, 18, 19, 20].map(at)).toEqual([2, 2, 3, 3, 4, 4, 5, 5]);
    expect(devastatingDamage(undefined)).toBe(2);
  });
});

describe("#1871: spellFirstDamageType", () => {
  const spellOf = (damage) => ({ system: { damage } });
  it("the first damaging entry's type, with every type listed", () => {
    expect(spellFirstDamageType(spellOf({ 0: { type: "fire", kinds: ["damage"] }, 1: { type: "cold", kinds: ["damage"] } }))).toEqual({ type: "fire", all: ["fire", "cold"] });
    expect(spellFirstDamageType(spellOf({ 0: { type: "vitality", kinds: ["healing"] }, 1: { type: "void", kinds: ["damage"] } }))).toEqual({ type: "void", all: ["void"] });
    expect(spellFirstDamageType(spellOf({}))).toEqual({ type: null, all: [] });
    expect(spellFirstDamageType(null)).toEqual({ type: null, all: [] });
  });
});

describe("#1871: arcaneCascadeBonus", () => {
  // Gate (Task 2 Step 1), read against pf2e 8.7.2: the stance is the effect "Stance: Arcane Cascade"
  // (feat-effects/stance-arcane-cascade.json; no system.slug, so item.slug = sluggify(name) =
  // "stance-arcane-cascade"). Its FlatModifier "arcane-cascade-extra-damage" is 1, AdjustModifier-upgraded
  // to 2 under the roll option feature:weapon-specialization and 3 under feature:greater-weapon-specialization;
  // the system builds `feature:<slug>` roll options for class features (pf2e.mjs ActorPF2e rule-element
  // grant and ItemPF2e#getRollOptions use the `feature` prefix for feature feats).
  const actor = ({ effects = [], options = [], throws = false } = {}) => ({
    itemTypes: { effect: effects },
    getRollOptions: throws ? () => { throw new Error("boom"); } : () => options,
  });
  const stance = { slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect" };
  it("no stance effect is no bonus, and readable", () => {
    expect(arcaneCascadeBonus(actor())).toEqual({ bonus: 0, readable: true });
    expect(arcaneCascadeBonus(actor({ effects: [{ slug: "stance-gorilla-pound" }], options: ["feature:weapon-specialization"] }))).toEqual({ bonus: 0, readable: true });
  });
  it("the stance gives 1, 2 with weapon specialization, 3 with greater weapon specialization", () => {
    expect(arcaneCascadeBonus(actor({ effects: [stance], options: ["feature:spellstrike"] }))).toEqual({ bonus: 1, readable: true });
    expect(arcaneCascadeBonus(actor({ effects: [stance], options: ["feature:weapon-specialization"] }))).toEqual({ bonus: 2, readable: true });
    expect(arcaneCascadeBonus(actor({ effects: [stance], options: ["feature:weapon-specialization", "feature:greater-weapon-specialization"] }))).toEqual({ bonus: 3, readable: true });
  });
  it("the stance is found by its name when the slug is not on the item", () => {
    expect(arcaneCascadeBonus(actor({ effects: [{ name: "Stance: Arcane Cascade" }] })).bonus).toBe(1);
  });
  it("the stance present but the roll options unreadable is 0, not readable", () => {
    expect(arcaneCascadeBonus(actor({ effects: [stance], throws: true }))).toEqual({ bonus: 0, readable: false });
    expect(arcaneCascadeBonus({ itemTypes: { effect: [stance] } })).toEqual({ bonus: 0, readable: false });
  });
  it("an actor with no items reads as no stance", () => {
    expect(arcaneCascadeBonus({})).toEqual({ bonus: 0, readable: true });
    expect(arcaneCascadeBonus(null)).toEqual({ bonus: 0, readable: true });
  });
});
