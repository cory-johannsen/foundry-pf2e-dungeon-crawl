import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  DOUBLE_SPELLSTRIKE_MAX_RANK, MAGUS_FEATS, arcaneCascadeBonus, devastatingDamage, doubleSpellstrikePairs, effectiveSpellRank, findMagusFeat, isConfluxSpell, magusAuditRows, rechargesSpellstrike, spellCanDealDamage, spellFirstDamageType, spellstrikeEligibleSpell, spellstrikeReach,
} from "../scripts/spellstrike.mjs";

// #1389: real item text from the pf2e 8.7.2 compendium packs (classfeatures, feats-srd, spells-srd).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/magus-spellstrike-slice.json", import.meta.url), "utf8")).items;
const real = (slug) => {
  const item = SLICE.find((i) => i.slug === slug);
  if (!item) throw new Error(`fixture has no ${slug}`);
  return structuredClone(item);
};
// #1873: the real Double Spellstrike action and class-feature feat (pf2e 8.7.2), from the audit fixture / pack text.
const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const doubleAction = () => {
  const row = AUDIT.find((r) => r.slug === "double-spellstrike");
  return { slug: row.slug, type: "action", system: { description: { value: row.description } } };
};
const doubleFeat = () => ({
  slug: "double-spellstrike", type: "feat",
  system: { description: { value: "<p>When adding a spell to an attack simply isn't enough, you combine two spells with your attack instead. You gain the @UUID[Compendium.pf2e.actionspf2e.Item.Double Spellstrike] activity.</p>" } },
});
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
  const SLICE_SLUGS = ["cascading-ray", "devastating-spellstrike", "distracting-spellstrike", "lunging-spellstrike", "rapid-recharge", "spell-swipe"];
  const SLUGS = [...SLICE_SLUGS, "double-spellstrike"].sort();
  it("holds exactly the first-slice feats, each pinned", () => {
    expect([...MAGUS_FEATS.keys()].sort()).toEqual(SLUGS);
    for (const entry of MAGUS_FEATS.values()) {
      expect(entry.verifiedText.length).toBeGreaterThan(0);
      expect(entry.reviewer).toBeTruthy();
    }
  });
  it.each(SLICE_SLUGS)("%s matches its real compendium item", (slug) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const entry = findMagusFeat(real(slug));
    expect(entry).not.toBeNull();
    expect(entry).toBe(MAGUS_FEATS.get(slug));
    expect(warn).not.toHaveBeenCalled();
  });
  it("kinds", () => {
    expect(Object.fromEntries([...MAGUS_FEATS].map(([k, v]) => [k, v.kind]))).toEqual({
      "double-spellstrike": "doubleSpellstrike", "spell-swipe": "spellSwipe", "cascading-ray": "cascadingRay", "lunging-spellstrike": "lunging",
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


describe("#1873 Double Spellstrike entry", () => {
  it("is found for the real action item, pinned to the 8.7.2 sentences", () => {
    const entry = findMagusFeat(doubleAction());
    expect(entry).toMatchObject({ kind: "doubleSpellstrike", itemType: "action" });
    expect(entry.reviewer).toContain("#1873");
    expect(MAGUS_FEATS.get("double-spellstrike").verifiedText).toEqual(expect.arrayContaining([
      "You Spellstrike, but you cast two spells instead of one.",
      "The combined rank of the spells must be 10 or less",
      "they must both meet the normal criteria for spells you can cast in a Spellstrike.",
      "Frequency once per day",
    ]));
  });
  it("returns null with no warning for the passive class-feature feat of the same slug", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(findMagusFeat(doubleFeat())).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
  it("a drifted combined-rank text disables it, warning once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = doubleAction();
    item.system.description.value = item.system.description.value.replace("10 or less", "12 or less");
    expect(findMagusFeat(item)).toBeNull();
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("#1873 effectiveSpellRank", () => {
  const cantrip = { slug: "c", system: { traits: { value: ["cantrip"] } } };
  const focus = { slug: "f", system: { traits: { value: ["focus"] } } };
  const plain = { slug: "p", system: { traits: { value: [] } } };
  it("a cantrip and a focus spell are half the level rounded up; any other spell keeps its recorded rank", () => {
    expect(DOUBLE_SPELLSTRIKE_MAX_RANK).toBe(10);
    expect(effectiveSpellRank(cantrip, 19, 0)).toBe(10);
    expect(effectiveSpellRank(focus, 19, 1)).toBe(10);
    expect(effectiveSpellRank(cantrip, 9, 0)).toBe(5);
    expect(effectiveSpellRank(plain, 19, 4)).toBe(4);
  });
  it("an unreadable level falls back to at least rank 1", () => {
    expect(effectiveSpellRank(cantrip, undefined, 0)).toBe(1);
    expect(effectiveSpellRank(cantrip, undefined, 3)).toBe(3);
  });
});

describe("#1873 doubleSpellstrikePairs", () => {
  const ENTRY = { id: "e1" };
  const mk = (slug, rank, traits = []) => ({
    spell: { id: slug, slug, system: { time: { value: "2" }, traits: { value: ["attack", ...traits] }, level: { value: rank } } },
    entry: ENTRY,
    rank,
  });
  const opts = (over = {}) => ({ actorLevel: 19, focusPoints: 1, slotsAvailable: () => 1, ...over });
  const names = (pairs) => pairs.map((p) => `${p.first.spell.slug}+${p.second.spell.slug}=${p.combinedRank}`);
  it("offers 6+4 and 5+5, not 6+5, higher rank first, sorted by combined rank then slug", () => {
    const pairs = doubleSpellstrikePairs([mk("a", 6), mk("b", 4), mk("c", 5), mk("d", 5)], opts());
    expect(names(pairs)).toEqual(["a+b=10", "c+d=10", "c+b=9", "d+b=9"]); // 5+4 also fits
  });
  it("a cantrip at level 19 counts 10, so it pairs with nothing; at level 9 it counts 5", () => {
    expect(doubleSpellstrikePairs([mk("c", 0, ["cantrip"]), mk("a", 1)], opts())).toEqual([]);
    expect(names(doubleSpellstrikePairs([mk("c", 0, ["cantrip"]), mk("a", 5)], opts({ actorLevel: 9 })))).toEqual(["c+a=10", "c+c=10"]); // a cantrip may be cast twice (no slot)
  });
  it("the same spell twice needs two casts left", () => {
    expect(names(doubleSpellstrikePairs([mk("a", 5)], opts({ slotsAvailable: () => 2 })))).toEqual(["a+a=10"]);
    expect(doubleSpellstrikePairs([mk("a", 5)], opts({ slotsAvailable: () => 1 }))).toEqual([]);
  });
  it("two different spells of one rank on a shared spontaneous pool need two slots in the pool", () => {
    const choices = [mk("a", 5), mk("b", 5)];
    expect(names(doubleSpellstrikePairs(choices, opts({ sharedPool: () => 1 })))).toEqual([]);
    expect(names(doubleSpellstrikePairs(choices, opts({ sharedPool: () => 2 })))).toEqual(["a+b=10"]);
  });
  it("two focus spells need two focus points; a cantrip plus a focus spell needs one", () => {
    const f1 = mk("f1", 1, ["focus"]);
    const f2 = mk("f2", 1, ["focus"]);
    const c = mk("c", 0, ["cantrip"]);
    expect(doubleSpellstrikePairs([f1, f2], opts({ actorLevel: 9, focusPoints: 1 }))).toEqual([]);
    expect(names(doubleSpellstrikePairs([f1, f2], opts({ actorLevel: 9, focusPoints: 2 })))).toEqual(["f1+f1=10", "f1+f2=10", "f2+f2=10"]);
    expect(names(doubleSpellstrikePairs([c, f1], opts({ actorLevel: 9, focusPoints: 1 })))).toContain("c+f1=10");
    expect(names(doubleSpellstrikePairs([c, f1], opts({ actorLevel: 9, focusPoints: 0 })))).toEqual(["c+c=10"]);
  });
  it("ignores a choice that fails spellstrikeEligibleSpell (an area spell, a 3-action spell)", () => {
    const area = mk("area", 5);
    area.spell.system.area = { type: "burst", value: 10 };
    const slow = mk("slow", 5);
    slow.spell.system.time.value = "3";
    expect(doubleSpellstrikePairs([area, slow, mk("a", 5)], opts({ slotsAvailable: () => 1 }))).toEqual([]);
    expect(doubleSpellstrikePairs([area, mk("a", 5), mk("b", 5)], opts())).toHaveLength(1);
  });
  it("an empty or one-spell list gives []", () => {
    expect(doubleSpellstrikePairs([], opts())).toEqual([]);
    expect(doubleSpellstrikePairs([mk("a", 5)], opts())).toEqual([]);
    expect(doubleSpellstrikePairs(null, opts())).toEqual([]);
  });
});
