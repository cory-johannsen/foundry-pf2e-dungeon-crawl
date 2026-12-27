import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  DOUBLE_SPELLSTRIKE_MAX_RANK, MAGUS_FEATS, arcaneCascadeBonus, overwhelmingAvailable, overwhelmingBypass, overwhelmingSafe, resistancesWithinLevel, devastatingDamage, doubleSpellstrikePairs, effectiveSpellRank, findMagusFeat, isConfluxSpell, magusAuditRows, rechargesSpellstrike, spellMaxTargets, splitAssignments, isImprovisedWeapon, isUnbreakableWeapon, shatterOutcome, shatterExtraDice, applyShatteringSpellstrike, spellCanDealDamage, knowledgeSkillFor, RECALL_KNOWLEDGE_SKILLS, spellFirstDamageType, spellstrikeEligibleSpell, spellstrikeReach,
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
  const SLICE_SLUGS = ["cascading-ray", "devastating-spellstrike", "dispelling-spellstrike", "distracting-spellstrike", "lunging-spellstrike", "maelstrom-flow", "maguss-analysis", "meteoric-spellstrike", "overwhelming-spellstrike", "rapid-recharge", "spell-swipe", "shattering-spellstrike", "split-spellstrike", "whirlwind-spell"];
  const SLUGS = [...SLICE_SLUGS, "double-spellstrike", "running-recharge", "recharging-flurry", "spell-crash", "unsheathing-the-sword-light"].sort(); // #3165 added the last four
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
      "overwhelming-spellstrike": "overwhelming", "maguss-analysis": "magusAnalysis", "whirlwind-spell": "whirlwind", "split-spellstrike": "split", "shattering-spellstrike": "shattering", "dispelling-spellstrike": "dispelling", "meteoric-spellstrike": "meteoric", "maelstrom-flow": "maelstromFlow",
      "running-recharge": "runningRecharge", "recharging-flurry": "rechargingFlurry", "spell-crash": "spellCrash", "unsheathing-the-sword-light": "swordLight",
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
  it("#1871: Overwhelming Spellstrike is pinned to the real requirement, ignore and immunity sentences", () => {
    const entry = MAGUS_FEATS.get("overwhelming-spellstrike");
    expect(entry.kind).toBe("overwhelming");
    expect(entry.reviewer).toContain("#1871");
    expect(entry.itemType).toBeUndefined(); // the real 8.7.2 item is a feat, not an action
    expect(real("overwhelming-spellstrike").type).toBe("feat");
    const text = real("overwhelming-spellstrike").system.description.value;
    for (const pin of entry.verifiedText) expect(text, pin).toContain(pin);
    const joined = entry.verifiedText.join(" ");
    expect(joined).toContain("acid, cold, electricity, fire, or sonic damage equal to your level");
    expect(joined).toContain("A creature's immunities are unaffected.");
  });
  it("#1871: a changed Overwhelming Spellstrike ignore step disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("overwhelming-spellstrike");
    item.system.description.value = item.system.description.value.replace("equal to your level", "equal to half your level");
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("magusAuditRows is sorted by slug", () => {
    const rows = magusAuditRows();
    expect(rows.map((r) => r.slug)).toEqual(SLUGS);
    expect(rows[0]).toMatchObject({ slug: "cascading-ray", kind: "cascadingRay", verifiedTextCount: MAGUS_FEATS.get("cascading-ray").verifiedText.length });
  });
});

describe("#2241 Whirlwind Spell", () => {
  it("is pinned to the real 3-action level 20 feat and a drifted text disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("whirlwind-spell");
    expect(item.system.actions.value).toBe(3);
    expect(findMagusFeat(item)).toBe(MAGUS_FEATS.get("whirlwind-spell"));
    item.system.description.value = item.system.description.value.replace("up to the spell's normal maximum targets", "up to two targets");
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("#2242 Maelstrom Flow", () => {
  it("is pinned to the real 1-action level 10 feat (once per hour) and a drifted text disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("maelstrom-flow");
    expect(item.system.actions.value).toBe(1);
    expect(item.system.frequency).toMatchObject({ max: 1, per: "PT1H" });
    expect(findMagusFeat(item)).toBe(MAGUS_FEATS.get("maelstrom-flow"));
    expect(MAGUS_FEATS.get("maelstrom-flow").reviewer).toContain("0a1757ed1da4fa");
    item.system.description.value = item.system.description.value.replace("for 1 minute", "for 1 hour");
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("#2227 Shattering Spellstrike", () => {
  it("is pinned to the real 2-action level 4 feat and a drifted text disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("shattering-spellstrike");
    expect(item.system.actions.value).toBe(2);
    expect(findMagusFeat(item)).toBe(MAGUS_FEATS.get("shattering-spellstrike"));
    item.system.description.value = item.system.description.value.replace("Hardness greater than your level", "Hardness greater than half your level");
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("the flag readers accept the live nested flags and a getFlag stub, and reject anything but true", () => {
    expect(isImprovisedWeapon({ flags: { "pf2e-dungeon-crawl": { improvised: true } } })).toBe(true);
    expect(isImprovisedWeapon({ getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" && key === "improvised" ? true : undefined) })).toBe(true);
    for (const bad of [{}, null, undefined, { flags: {} }, { flags: { "pf2e-dungeon-crawl": { improvised: "yes" } } }, { flags: { "pf2e-dungeon-crawl": { improvised: false } } }, { getFlag: () => { throw new Error("no scope"); } }]) {
      expect(isImprovisedWeapon(bad)).toBe(false);
    }
    expect(isUnbreakableWeapon({ flags: { "pf2e-dungeon-crawl": { unbreakable: true } } })).toBe(true);
    expect(isUnbreakableWeapon({ flags: { "pf2e-dungeon-crawl": { improvised: true } } })).toBe(false);
  });
  it("shatterOutcome: breaks at or below the Magus's level; not above it, not when unbreakable", () => {
    expect(shatterOutcome({ hardness: 0, level: 4, unbreakable: false })).toEqual({ breaks: true, reason: null });
    expect(shatterOutcome({ hardness: 4, level: 4 })).toEqual({ breaks: true, reason: null });
    expect(shatterOutcome({ hardness: 5, level: 4 })).toEqual({ breaks: false, reason: "Hardness 5 exceeds level 4" });
    expect(shatterOutcome({ level: 4 }).breaks).toBe(true); // a missing hardness counts as 0
    expect(shatterOutcome({ hardness: "n/a", level: 4 }).breaks).toBe(true);
    expect(shatterOutcome({ hardness: 0, level: 4, unbreakable: true })).toEqual({ breaks: false, reason: "marked unbreakable" });
  });
  it("shatterExtraDice: 2d6 plus the rank unless the spell is a cantrip or a focus spell", () => {
    const sp = (traits) => ({ system: { traits: { value: traits } } });
    expect(shatterExtraDice(sp(["attack"]), 3).formula).toBe("2d6+3");
    expect(shatterExtraDice(sp(["attack", "cantrip"]), 1).formula).toBe("2d6");
    expect(shatterExtraDice(sp(["focus", "magus"]), 2).formula).toBe("2d6");
    expect(shatterExtraDice(real("ray-of-frost"), 1).formula).toBe("2d6"); // a real cantrip
  });
  describe("applyShatteringSpellstrike", () => {
    const run = async (over = {}) => {
      const calls = [];
      const weapon = { name: "Table Leg", system: { hardness: 0 }, delete: async () => calls.push("delete") };
      const r = await applyShatteringSpellstrike({
        weapon, target: { id: "orc", name: "Orc" }, spell: real("ray-of-frost"), rank: 2, level: 4, unbreakable: false,
        rollForce: async (f) => { calls.push(`roll ${f}`); return { total: 9 }; },
        applyDamage: async () => calls.push("damage"), applyDefeat: async () => calls.push("defeat"),
        ...over,
      });
      return { r, calls, weapon };
    };
    it("rolls, applies, then deletes the weapon", async () => {
      const { r, calls } = await run({ spell: { system: { traits: { value: ["attack"] } } } });
      expect(calls).toEqual(["roll 2d6+2", "damage", "defeat", "delete"]);
      expect(r).toMatchObject({ broke: true, damage: 9 });
      expect(r.text).toContain("Table Leg");
    });
    it("a weapon that does not break deals nothing and says why", async () => {
      const { r, calls } = await run({ weapon: { name: "Anvil", system: { hardness: 9 }, delete: async () => {} } });
      expect(calls).toEqual([]);
      expect(r).toMatchObject({ broke: false, damage: null });
      expect(r.text).toContain("Hardness 9 exceeds level 4");
      const flagged = await run({ unbreakable: true });
      expect(flagged.calls).toEqual([]);
      expect(flagged.r.text).toContain("unbreakable");
    });
    it("a failing damage or delete is a GM line, not a throw; the weapon still breaks when only the damage failed", async () => {
      const dmg = await run({ applyDamage: async () => { throw new Error("boom"); } });
      expect(dmg.r.broke).toBe(true);
      expect(dmg.calls).toContain("delete");
      expect(dmg.r.gmLines.join(" ")).toContain("apply");
      const del = await run({ weapon: { name: "Table Leg", system: { hardness: 0 }, delete: async () => { throw new Error("nope"); } } });
      expect(del.r.gmLines.join(" ")).toContain("delete");
    });
  });
});

describe("#2246 Split Spellstrike", () => {
  it("is pinned to the real 2-action level 10 feat and a drifted text disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("split-spellstrike");
    expect(item.system.actions.value).toBe(2);
    expect(findMagusFeat(item)).toBe(MAGUS_FEATS.get("split-spellstrike"));
    item.system.description.value = item.system.description.value.replace("a different creature", "the same creature");
    expect(findMagusFeat(item)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  const rapier = { slug: "rapier", reachSquares: 1 };
  const glaive = { slug: "glaive", reachSquares: 2 };
  const at = (id, distanceSquares) => ({ id, distanceSquares });
  it("splitAssignments: each weapon to a different enemy that it reaches, ordered by distance then id", () => {
    const out = splitAssignments([rapier, glaive], [at("b", 1), at("a", 1)]);
    expect(out).toEqual([
      { weaponA: "rapier", targetA: "a", weaponB: "glaive", targetB: "b" },
      { weaponA: "rapier", targetA: "b", weaponB: "glaive", targetB: "a" },
    ]);
  });
  it("splitAssignments: the shorter weapon cannot take the far enemy; one enemy or none in reach gives nothing", () => {
    expect(splitAssignments([rapier, glaive], [at("near", 1), at("far", 2)])).toEqual([
      { weaponA: "rapier", targetA: "near", weaponB: "glaive", targetB: "far" },
    ]);
    expect(splitAssignments([rapier, glaive], [at("only", 1)])).toEqual([]);
    expect(splitAssignments([rapier, glaive], [at("x", 2), at("y", 3)])).toEqual([]);
    expect(splitAssignments([rapier, rapier], [])).toEqual([]);
    expect(splitAssignments([rapier], [at("a", 1), at("b", 1)])).toEqual([]);
  });
});

describe("#2241 spellMaxTargets", () => {
  const withTarget = (value, over = {}) => ({ slug: "t", system: { target: { value }, heightening: null, ...over } });
  it("reads the target text of the real spells", () => {
    expect(spellMaxTargets(real("ray-of-frost"), 1)).toBe(1);
    expect(spellMaxTargets(real("daze"), 1)).toBe(1);
    expect(spellMaxTargets(real("electric-arc"), 1)).toBe(2); // "1 or 2 creatures"
  });
  it("reads counts, 'up to' and qualifiers; null when unreadable", () => {
    expect(spellMaxTargets(withTarget("5 creatures"), 1)).toBe(5);
    expect(spellMaxTargets(withTarget("up to 5 creatures"), 1)).toBe(5);
    expect(spellMaxTargets(withTarget("2 willing creatures"), 1)).toBe(2);
    expect(spellMaxTargets(withTarget("1 creature within 30 feet"), 1)).toBe(1);
    expect(spellMaxTargets(withTarget(""), 1)).toBeNull();
    expect(spellMaxTargets(withTarget("any number of creatures"), 1)).toBeNull();
    expect(spellMaxTargets({ slug: "t", system: {} }, 1)).toBeNull();
    expect(spellMaxTargets(null, 1)).toBeNull();
  });
  it("reads the heightened text at the cast rank (live: loadVariant returns the heightened spell)", () => {
    const fear = (rank) => ({
      slug: "fear", system: { target: { value: "1 creature" }, heightening: { type: "fixed", levels: { 3: { target: { value: "5 creatures" } } } } },
      loadVariant: ({ castRank }) => (castRank >= 3 ? { system: { target: { value: "5 creatures" } } } : null),
    });
    expect(spellMaxTargets(fear(), 1)).toBe(1);
    expect(spellMaxTargets(fear(), 3)).toBe(5);
    // the compendium shape (no loadVariant): the heightening table is read directly
    const bare = { slug: "fear", system: fear().system };
    expect(spellMaxTargets(bare, 1)).toBe(1);
    expect(spellMaxTargets(bare, 3)).toBe(5);
    expect(spellMaxTargets(bare, 4)).toBe(5);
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
  it("Overwhelming Spellstrike is an override of kind overwhelming", () => {
    expect(row("overwhelming-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:overwhelming", reason: null });
  });
  it("#2225: Meteoric Spellstrike and #2226: Dispelling Spellstrike are modeled", () => {
    expect(row("meteoric-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:meteoric", reason: null });
    expect(row("dispelling-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:dispelling", reason: null });
  });
  it("#2227: Shattering Spellstrike is modeled", () => {
    expect(row("shattering-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:shattering", reason: null });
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

// #1871: Overwhelming Spellstrike. Read against pf2e 8.7.2 (pf2e.mjs): applyIWR (~32799) builds
// `new Resistance({ type: ir.type, value: ir.max })` from `roll.options.bypass.resistance.ignore` and marks a
// working resistance ignored when ANY such entry tests true against the damage's roll options -- the entry's `max` is
// never compared with the target's resistance value, so the system ignores a matching resistance entirely.
describe("#1871: overwhelmingBypass", () => {
  it("lists exactly acid, cold, electricity, fire and sonic, as the system reads them, and nothing for immunities", () => {
    const b = overwhelmingBypass(12);
    expect(b.resistance.ignore.map((e) => e.type).sort()).toEqual(["acid", "cold", "electricity", "fire", "sonic"]);
    for (const e of b.resistance.ignore) expect(e).toEqual({ type: e.type, max: 12 });
    expect(b.resistance.redirect).toEqual([]);
    expect(b.immunity).toEqual({ ignore: [], downgrade: [], redirect: [] });
  });
  it("is a fresh object on every call (the roll may be mutated)", () => {
    expect(overwhelmingBypass(12)).not.toBe(overwhelmingBypass(12));
    expect(overwhelmingBypass(12).resistance.ignore).not.toBe(overwhelmingBypass(12).resistance.ignore);
  });
});

describe("#1871: overwhelmingSafe (persistent and ongoing damage fail closed)", () => {
  // Live shape: a prepared spell's damage entry is { formula, type, category: "persistent" | "splash" | null,
  // kinds: Set }, `system.duration` is { value: string, sustained: boolean } (pf2e.mjs 54765, 10159, 122458);
  // the compendium JSON holds `kinds` as an Array.
  const plain = (kinds = new Set(["damage"])) => ({ system: { damage: { 0: { formula: "2d4", type: "cold", category: null, kinds } }, duration: { value: "", sustained: false } } });
  it("a plain damaging spell is safe, with Set or Array kinds", () => {
    expect(overwhelmingSafe(plain())).toBe(true);
    expect(overwhelmingSafe(plain(["damage"]))).toBe(true);
    expect(overwhelmingSafe(real("ray-of-frost"))).toBe(true);
  });
  it("a splash entry is still safe", () => {
    const s = plain();
    s.system.damage[1] = { formula: "1", type: "acid", category: "splash", kinds: new Set(["damage"]) };
    expect(overwhelmingSafe(s)).toBe(true);
  });
  it("a persistent damage entry is not safe", () => {
    const s = plain();
    s.system.damage[1] = { formula: "1d4", type: "fire", category: "persistent", kinds: new Set(["damage"]) };
    expect(overwhelmingSafe(s)).toBe(false);
  });
  it("a sustained spell and an ongoing duration are not safe", () => {
    const sustained = plain();
    sustained.system.duration = { value: "", sustained: true };
    expect(overwhelmingSafe(sustained)).toBe(false);
    const ongoing = plain();
    ongoing.system.duration = { value: "1 minute", sustained: false };
    expect(overwhelmingSafe(ongoing)).toBe(false);
    const rounds = plain();
    rounds.system.duration = { value: "1 round", sustained: false };
    expect(overwhelmingSafe(rounds)).toBe(false);
  });
  it("a spell that cannot deal damage, or has unreadable data, is not safe", () => {
    expect(overwhelmingSafe(plain(new Set(["healing"])))).toBe(false);
    expect(overwhelmingSafe({ system: {} })).toBe(false);
    const noDuration = plain();
    delete noDuration.system.duration; // every live spell has one: absent is unreadable
    expect(overwhelmingSafe(noDuration)).toBe(false);
    expect(overwhelmingSafe(null)).toBe(false);
  });
});

describe("#1871: resistancesWithinLevel (the owner's option 1 gate)", () => {
  // Live shape: `actor.system.attributes.resistances` is an Array of Resistance instances (pf2e.mjs 33726,
  // `new Resistance(e)`): fields type, value (number), exceptions (Array), doubleVs (Array), definition, source;
  // `label` is a getter. The compendium/source NPC JSON holds plain objects with the same type/value/exceptions.
  class LiveResistance {
    constructor({ type, value, exceptions = [], doubleVs = [] }) {
      this.type = type; this.value = value; this.exceptions = exceptions; this.doubleVs = doubleVs; this.definition = null; this.source = null;
    }
    get label() { return `${this.type} ${this.value}`; }
  }
  const live = (...rs) => ({ system: { attributes: { resistances: rs.map((r) => new LiveResistance(r)) } } });
  const plainActor = (...rs) => ({ system: { attributes: { resistances: rs } } });
  const both = (...rs) => [live(...rs), plainActor(...rs)];

  it("no resistances: allowed", () => {
    for (const a of both()) expect(resistancesWithinLevel(a, 12)).toBe(true);
  });
  it("a resistance equal to the level is allowed; one above is not", () => {
    for (const a of both({ type: "fire", value: 12 })) expect(resistancesWithinLevel(a, 12)).toBe(true);
    for (const a of both({ type: "fire", value: 13 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "fire", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
  });
  it("each of the five types is judged", () => {
    for (const type of ["acid", "cold", "electricity", "fire", "sonic"]) {
      for (const a of both({ type, value: 13 })) expect(resistancesWithinLevel(a, 12), type).toBe(false);
      for (const a of both({ type, value: 5 })) expect(resistancesWithinLevel(a, 12), type).toBe(true);
    }
  });
  it("a resistance to a different damage type only is allowed whatever its size", () => {
    for (const type of ["bludgeoning", "piercing", "slashing", "physical", "poison", "mental", "void", "vitality", "force", "bleed", "precision"]) {
      for (const a of both({ type, value: 30 })) expect(resistancesWithinLevel(a, 12), type).toBe(true);
    }
  });
  it("all-damage and energy resistances apply to the five types and are judged (the system ignores them too)", () => {
    for (const a of both({ type: "all-damage", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "energy", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "all-damage", value: 10 }, { type: "energy", value: 12 })) expect(resistancesWithinLevel(a, 12)).toBe(true);
  });
  it("one resistance above the level among several fails the whole target", () => {
    for (const a of both({ type: "fire", value: 5 }, { type: "cold", value: 20 }, { type: "physical", value: 5 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
  });
  it("an exception does not lower the effective value: judged conservatively on the full value", () => {
    for (const a of both({ type: "fire", value: 20, exceptions: ["magical"] })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "all-damage", value: 20, exceptions: ["fire"] })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "fire", value: 10, exceptions: ["magical"] })) expect(resistancesWithinLevel(a, 12)).toBe(true);
  });
  it("doubleVs doubles the value it is judged at", () => {
    for (const a of both({ type: "fire", value: 7, doubleVs: ["magical"] })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "fire", value: 6, doubleVs: ["magical"] })) expect(resistancesWithinLevel(a, 12)).toBe(true);
  });
  it("a resistance type this module does not know is judged (it could apply to spell damage)", () => {
    for (const a of both({ type: "magical", value: 15 }, )) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "spells", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "area-damage", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "custom", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "critical-hits", value: 15 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
  });
  it("an immunity is not a resistance: still allowed, the system leaves it in force", () => {
    // The immunity check precedes resistances in applyIWR (pf2e.mjs ~32816) and `bypass.immunity.ignore` stays empty.
    const a = { system: { attributes: { immunities: [{ type: "fire" }], resistances: [] } } };
    expect(resistancesWithinLevel(a, 12)).toBe(true);
  });
  it("unreadable resistances fail closed", () => {
    expect(resistancesWithinLevel(null, 12)).toBe(false);
    expect(resistancesWithinLevel({}, 12)).toBe(false);
    expect(resistancesWithinLevel({ system: { attributes: {} } }, 12)).toBe(false);
    expect(resistancesWithinLevel({ system: { attributes: { resistances: null } } }, 12)).toBe(false);
    expect(resistancesWithinLevel({ system: { attributes: { resistances: "fire 5" } } }, 12)).toBe(false);
    for (const a of both({ type: "fire", value: "ten" })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ type: "fire" })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    for (const a of both({ value: 5 })) expect(resistancesWithinLevel(a, 12)).toBe(false);
    expect(resistancesWithinLevel({ system: { attributes: { resistances: [null] } } }, 12)).toBe(false);
    expect(resistancesWithinLevel(live(), undefined)).toBe(false);
    expect(resistancesWithinLevel(live(), Number.NaN)).toBe(false);
  });
  it("a numeric string value is read (older data), a Set of resistances is read", () => {
    expect(resistancesWithinLevel(plainActor({ type: "fire", value: "5" }), 12)).toBe(true);
    expect(resistancesWithinLevel({ system: { attributes: { resistances: new Set([new LiveResistance({ type: "fire", value: 20 })]) } } }, 12)).toBe(false);
  });
});

describe("#1871: overwhelmingAvailable (spell and target together)", () => {
  const ok = { system: { attributes: { resistances: [{ type: "fire", value: 12 }] } } };
  const tough = { system: { attributes: { resistances: [{ type: "fire", value: 13 }] } } };
  it("offered for a safe spell and a target within the level; not for either failing", () => {
    expect(overwhelmingAvailable(real("ray-of-frost"), ok, 12)).toBe(true);
    expect(overwhelmingAvailable(real("ray-of-frost"), tough, 12)).toBe(false);
    expect(overwhelmingAvailable(real("ray-of-frost"), null, 12)).toBe(false);
    const persistent = structuredClone(real("ray-of-frost"));
    persistent.system.damage[0].category = "persistent";
    expect(overwhelmingAvailable(persistent, ok, 12)).toBe(false);
  });
});

// #1874: Magus's Analysis. The item is the real pf2e 8.7.2 compendium entry (feats/class/magus/level-1/maguss-analysis.json):
// a `feat`, actionType "action", 1 action, trait magus, no frequency, and ONE rule: a FlatModifier (selector "skill-check",
// type "circumstance", value 1) predicated on the roll option "maguss-analysis" -- the system applies the +1 only when that
// option is present, so the module passes the option and adds no modifier of its own.
describe("#1874: the Magus's Analysis entry", () => {
  it("the real item is a 1-action feat whose only rule is the +1 circumstance FlatModifier on the maguss-analysis option", () => {
    const item = real("maguss-analysis");
    expect(item).toMatchObject({ type: "feat", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["magus"] } } });
    expect(item.system.frequency).toBeUndefined();
    expect(item.system.rules).toEqual([{ key: "FlatModifier", predicate: ["maguss-analysis"], selector: "skill-check", type: "circumstance", value: 1 }]);
  });
  it("findMagusFeat returns the magusAnalysis entry for the real item, with no warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const entry = findMagusFeat(real("maguss-analysis"));
    expect(entry).toBe(MAGUS_FEATS.get("maguss-analysis"));
    expect(entry.kind).toBe("magusAnalysis");
    expect(entry.reviewer).toBeTruthy();
    expect(warn).not.toHaveBeenCalled();
  });
  it("every pin is a substring of the item's plain text, and the four pins are the ones the plan names", () => {
    expect(MAGUS_FEATS.get("maguss-analysis").verifiedText).toEqual([
      "Attempt a check to",
      "about a creature, then recharge your Spellstrike.",
      "+1 circumstance bonus to your check if you previously hit the creature with a Strike this turn.",
      "is temporarily immune to Magus's Analysis for 1 day.",
    ]);
  });
  it("a drifted text (1 day to 1 hour) disables the entry and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("maguss-analysis");
    item.system.description.value = item.system.description.value.replace("for 1 day", "for 1 hour");
    expect(findMagusFeat(item)).toBeNull();
    expect(findMagusFeat(item)).toBeNull();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("maguss-analysis"))).toHaveLength(1);
  });
});

describe("#1874: knowledgeSkillFor", () => {
  // Live shape (pf2e 8.7.2): a character's `actor.skills[slug]` is a Statistic whose `mod` is a getter (pf2e.mjs 14872,
  // `get mod() { return this.check.mod }`), and an NPC's `identificationDCs` is a getter returning
  // `{ skills: Array<slug>, standard: { dc, ... }, lore: [...] }` (pf2e.mjs 37826, 37790). Neither is on-disk data.
  class LiveStatistic {
    constructor(mod) { this.check = { mod }; }
    get mod() { return this.check.mod; }
  }
  const liveActor = (mods) => ({ skills: Object.fromEntries(Object.entries(mods).map(([k, v]) => [k, new LiveStatistic(v)])) });
  const liveTarget = (skills) => ({ actor: { get identificationDCs() { return { skills: [...skills], standard: { dc: 20 }, lore: [{ dc: 18 }, { dc: 16 }] }; } } });

  it("the action's seven statistics, no Lore", () => {
    expect(RECALL_KNOWLEDGE_SKILLS).toEqual(["arcana", "crafting", "medicine", "nature", "occultism", "religion", "society"]);
  });
  it("the highest modifier among the skills the target's identificationDCs allows, not a higher skill outside that list", () => {
    const actor = liveActor({ arcana: 12, occultism: 9, religion: 7, society: 15, nature: 3 });
    expect(knowledgeSkillFor(actor, liveTarget(["occultism", "religion"]))).toBe("occultism");
    expect(knowledgeSkillFor(actor, liveTarget(["nature"]))).toBe("nature");
  });
  it("a target with no identificationDCs (a character, or a plain data object) uses the seven", () => {
    const actor = liveActor({ arcana: 12, society: 15, medicine: 4 });
    expect(knowledgeSkillFor(actor, { actor: {} })).toBe("society");
    expect(knowledgeSkillFor(actor, null)).toBe("society");
  });
  it("identificationDCs.skills may be an Array (live) or a Set", () => {
    const actor = liveActor({ arcana: 12, occultism: 9 });
    expect(knowledgeSkillFor(actor, { actor: { identificationDCs: { skills: new Set(["occultism"]) } } })).toBe("occultism");
  });
  it("a skill list that shares nothing with the seven (a Lore-only or empty list) falls back to the seven", () => {
    const actor = liveActor({ arcana: 12, society: 3 });
    expect(knowledgeSkillFor(actor, { actor: { identificationDCs: { skills: [] } } })).toBe("arcana");
    expect(knowledgeSkillFor(actor, { actor: { identificationDCs: { skills: ["warfare-lore"] } } })).toBe("arcana");
  });
  it("an untrained magus still gets a slug, never undefined (a plain { mod } object works too)", () => {
    const plain = { skills: Object.fromEntries(RECALL_KNOWLEDGE_SKILLS.map((s) => [s, { mod: 0 }])) };
    expect(RECALL_KNOWLEDGE_SKILLS).toContain(knowledgeSkillFor(plain, { actor: {} }));
    const missing = { skills: { arcana: { mod: 2 } } }; // the other six absent
    expect(knowledgeSkillFor(missing, { actor: {} })).toBe("arcana");
    expect(RECALL_KNOWLEDGE_SKILLS).toContain(knowledgeSkillFor({ skills: { arcana: {} } }, { actor: {} }));
  });
  it("ties go to the first in the action's own order", () => {
    expect(knowledgeSkillFor(liveActor({ medicine: 5, nature: 5 }), { actor: {} })).toBe("medicine");
  });
  it("null with no skills object", () => {
    expect(knowledgeSkillFor({}, { actor: {} })).toBeNull();
    expect(knowledgeSkillFor(null, { actor: {} })).toBeNull();
  });
});
