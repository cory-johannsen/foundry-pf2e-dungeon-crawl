import { preparedSlotsFor } from "./helpers/magus-fixture.mjs";
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { computeSpellstrikeVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { buildFeatCandidates, buildFeatVocabulary, lastActionTypeOf } from "../scripts/agent-candidates.mjs";

// #1389: the Spellstrike / Recharge Spellstrike candidates. Items are the real pf2e 8.7.2 compendium
// entries (tests/fixtures/magus-spellstrike-slice.json), given actor-side ids and state.

const SLICE = JSON.parse(readFileSync(new URL("./fixtures/magus-spellstrike-slice.json", import.meta.url), "utf8")).items;
const real = (slug, over = {}) => {
  const item = structuredClone(SLICE.find((i) => i.slug === slug));
  return { id: `id-${slug}`, ...item, ...over };
};

afterEach(() => vi.restoreAllMocks());

const spellstrikeFeature = () => real("spellstrike");
const leveled = (slug, rank = 1, over = {}) => {
  const s = real(slug);
  s.system.traits.value = s.system.traits.value.filter((t) => t !== "cantrip");
  s.system.level = { value: rank };
  return { ...s, ...over };
};

function strike(slug, { baseItem = slug, range = null, traits = [], label = slug } = {}) {
  return { type: "strike", ready: true, label, slug, item: { id: `w-${slug}`, slug, type: "weapon", system: { range, traits: { value: traits }, baseItem } } };
}

function entry(spells, { id = "e1", prepared = "prepared", slots = null } = {}) {
  // live shape (#3508): a prepared entry lists its prepared spell ids per rank; unless a test sets slots, every leveled spell is prepared once
  slots ??= prepared === "prepared" ? preparedSlotsFor(spells) : {};
  return { id, system: { prepared: { value: prepared }, slots }, spells: { contents: spells } };
}

function magus({ feats = [], spells = [real("ray-of-frost"), real("daze")], strikes = [strike("longsword")], held = [], feature = true, focus = 1, entries = null } = {}) {
  return {
    type: "character",
    itemTypes: { feat: [...(feature ? [spellstrikeFeature()] : []), ...feats], action: [] },
    items: held,
    system: { actions: strikes, resources: { focus: { value: focus } } },
    spellcasting: { contents: entries ?? [entry(spells)] },
  };
}

const foe = (id, over = {}) => ({ id, name: id.toUpperCase(), hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, tokenUuid: `T.${id}`, token: { id }, actor: { system: { attributes: { hp: { value: 10 } } } }, ...over });
const ctxOf = (over = {}) => ({
  featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null },
  gridDistanceFt: 5,
  adjacent: () => true,
  ...over,
});
const run = (actor, opponents = [foe("orc")], actions = 3, ctx = ctxOf()) => computeSpellstrikeVocabularyEntries(actor, opponents, actions, ctx);
const slugs = (entries) => entries.map((e) => e.baseSlug);

describe("Spellstrike entries", () => {
  it("one per (melee weapon, eligible spell, target in reach), with the data the executor needs", () => {
    const actor = magus({ strikes: [strike("longsword"), strike("fist", { baseItem: "fist" })] });
    const entries = run(actor, [foe("orc"), foe("goblin")]).filter((e) => e.baseSlug === "spellstrike");
    expect(entries).toHaveLength(2 * 2 * 2);
    const picks = new Set(entries.map((e) => `${e.slug}|${e.targetId}`));
    expect(picks.size).toBe(entries.length); // the model picks by (slug, targetId): unique
    const one = entries.find((e) => e.weaponSlug === "longsword" && e.spellId === "id-ray-of-frost" && e.targetId === "orc");
    expect(one).toMatchObject({
      kind: "spellstrike", baseSlug: "spellstrike", cost: 2, entryId: "e1", spellId: "id-ray-of-frost", weaponSlug: "longsword",
      targetId: "orc", itemId: "id-spellstrike", name: "Spellstrike",
    });
  });

  it("the model-facing summary names the weapon, the spell and the target", () => {
    const [e] = run(magus()).filter((x) => x.baseSlug === "spellstrike" && x.spellId === "id-ray-of-frost");
    expect(e.summary).toContain("longsword");
    expect(e.summary).toContain("Ray of Frost");
    expect(e.summary).toContain("ORC");
  });

  it("none when the Spellstrike is spent (only Recharge Spellstrike is offered), and none with fewer than 2 actions", () => {
    const spent = ctxOf({ featureCtx: { spellstrikeCharged: false } });
    expect(slugs(run(magus(), [foe("orc")], 3, spent))).toEqual(["recharge-spellstrike"]);
    expect(slugs(run(magus(), [foe("orc")], 1)).includes("spellstrike")).toBe(false);
  });

  it("no featureCtx is closed world: nothing is charged", () => {
    expect(run(magus(), [foe("orc")], 3, ctxOf({ featureCtx: null }))).toEqual([]);
  });

  it("none for a 3-action spell, an area spell, a no-attack no-save spell", () => {
    const threeActions = leveled("ray-of-frost", 1); threeActions.system.time = { value: "3" };
    const actor = magus({ spells: [threeActions, real("lightning-bolt"), real("hasted-assault")] });
    expect(run(actor)).toEqual([]);
  });

  it("a leveled spell needs a slot of its rank; a cantrip never does", () => {
    const frost = leveled("ray-of-frost", 1, { id: "r1" });
    const spent = entry([frost, real("daze")], { slots: { slot1: { prepared: [{ id: "r1", expended: true }] } } });
    const out = run(magus({ entries: [spent] })).filter((e) => e.baseSlug === "spellstrike");
    expect(out.map((e) => e.spellId)).toEqual(["id-daze"]);
    const fresh = entry([frost], { slots: { slot1: { prepared: [{ id: "r1", expended: false }] } } });
    expect(run(magus({ entries: [fresh] })).filter((e) => e.baseSlug === "spellstrike")).toHaveLength(1);
  });

  it("a focus spell needs a focus point", () => {
    const fire = real("fire-ray");
    expect(run(magus({ spells: [fire], focus: 0 }))).toEqual([]);
    expect(run(magus({ spells: [fire], focus: 1 })).filter((e) => e.baseSlug === "spellstrike")).toHaveLength(1);
  });

  it("none with no melee Strike, or no target in reach with line of sight", () => {
    const bow = strike("shortbow", { range: 60 });
    expect(run(magus({ strikes: [bow] }))).toEqual([]);
    expect(run(magus(), [foe("far", { distanceSquares: 3 })]).filter((e) => e.baseSlug === "spellstrike")).toEqual([]);
    expect(run(magus(), [foe("hidden", { hasLineOfSight: false })]).filter((e) => e.baseSlug === "spellstrike")).toEqual([]);
    expect(run(magus({ strikes: [{ ...strike("longsword"), ready: false }] }))).toEqual([]);
  });

  it("a reach weapon reaches further", () => {
    const glaive = strike("glaive", { traits: ["reach"] });
    glaive.traits = [{ name: "reach-10" }];
    expect(run(magus({ strikes: [glaive] }), [foe("far", { distanceSquares: 2 })]).filter((e) => e.baseSlug === "spellstrike").length).toBeGreaterThan(0);
  });

  it("a character with no Spellstrike, or a non-character, gets nothing", () => {
    expect(run(magus({ feature: false }))).toEqual([]);
    expect(run({ ...magus(), type: "npc" })).toEqual([]);
    expect(run(null)).toEqual([]);
  });
});

describe("Recharge Spellstrike", () => {
  const spent = ctxOf({ featureCtx: { spellstrikeCharged: false } });
  it("is a 1-action candidate offered only when the Spellstrike is spent", () => {
    const [e] = run(magus(), [], 3, spent);
    expect(e).toMatchObject({ kind: "spellstrikeRecharge", slug: "recharge-spellstrike", baseSlug: "recharge-spellstrike", cost: 1, targetId: null, itemId: "id-spellstrike" });
    expect(run(magus(), [], 3)).toEqual([]); // charged
    expect(run(magus(), [], 0, spent)).toEqual([]);
    expect(run(magus({ feature: false }), [], 3, spent)).toEqual([]);
  });
});

describe("the Magus feats", () => {
  const withFeats = (...slugs) => slugs.map((s) => real(s));
  const bySlug = (entries, base) => entries.filter((e) => e.baseSlug === base);

  it("Spell Swipe: two foes adjacent to each other and both in reach, 3 actions, the partner chosen", () => {
    const actor = magus({ feats: withFeats("spell-swipe"), spells: [real("ray-of-frost")] });
    const out = bySlug(run(actor, [foe("orc"), foe("goblin")]), "spellstrike:spell-swipe");
    expect(out.map((e) => e.targetId).sort()).toEqual(["goblin", "orc"]);
    expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 3, itemId: "id-spell-swipe" });
    expect(new Set(out.map((e) => e.secondTargetId))).toEqual(new Set(["orc", "goblin"]));
    for (const e of out) expect(e.secondTargetId).not.toBe(e.targetId);
    expect(bySlug(run(actor, [foe("orc")]), "spellstrike:spell-swipe")).toEqual([]);
    expect(bySlug(run(actor, [foe("orc"), foe("goblin")], 3, ctxOf({ adjacent: () => false })), "spellstrike:spell-swipe")).toEqual([]);
    expect(bySlug(run(actor, [foe("orc"), foe("goblin", { distanceSquares: 2 })]), "spellstrike:spell-swipe")).toEqual([]);
    expect(bySlug(run(actor, [foe("orc"), foe("goblin")], 2), "spellstrike:spell-swipe")).toEqual([]);
  });

  it("Lunging Spellstrike: only with a staff and a non-cantrip, non-focus spell; reach grows by 5 ft per rank", () => {
    const staff = strike("staff", { baseItem: "staff" });
    const actor = (strikes) => magus({ feats: withFeats("lunging-spellstrike"), strikes, spells: [leveled("ray-of-frost", 2)], held: [{ name: "Staff", system: { equipped: { carryType: "held", handsHeld: 2 } } }] });
    const far = foe("far", { distanceSquares: 3, distanceFeet: 15 });
    const out = bySlug(run(actor([staff]), [far]), "spellstrike:lunging-spellstrike");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ cost: 2, weaponSlug: "staff", targetId: "far" });
    expect(bySlug(run(actor([staff]), [foe("far", { distanceSquares: 4 })]), "spellstrike:lunging-spellstrike")).toEqual([]);
    expect(bySlug(run(actor([strike("longsword")]), [far]), "spellstrike:lunging-spellstrike")).toEqual([]);
    const cantripOnly = magus({ feats: withFeats("lunging-spellstrike"), strikes: [staff], spells: [real("ray-of-frost")], held: [{ name: "Staff", system: { equipped: { carryType: "held", handsHeld: 2 } } }] });
    expect(bySlug(run(cantripOnly, [far]), "spellstrike:lunging-spellstrike")).toEqual([]);
    // a plain Spellstrike cannot reach that far
    expect(bySlug(run(actor([staff]), [far]), "spellstrike")).toEqual([]);
  });

  it("Distracting Spellstrike: needs a free hand", () => {
    const sword = { name: "Longsword", system: { equipped: { carryType: "held", handsHeld: 1 } } };
    const twoHanded = { name: "Greatsword", system: { equipped: { carryType: "held", handsHeld: 2 } } };
    const actor = (held) => magus({ feats: withFeats("distracting-spellstrike"), held, spells: [real("ray-of-frost")] });
    const out = bySlug(run(actor([sword])), "spellstrike:distracting-spellstrike");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 2, itemId: "id-distracting-spellstrike" });
    expect(bySlug(run(actor([twoHanded])), "spellstrike:distracting-spellstrike")).toEqual([]);
  });

  it("Rapid Recharge: free, only when spent and with its daily use left", () => {
    const rr = (value) => ({ ...real("rapid-recharge"), system: { ...real("rapid-recharge").system, frequency: { max: 1, per: "day", value } } });
    const spent = ctxOf({ featureCtx: { spellstrikeCharged: false } });
    const [e] = bySlug(run(magus({ feats: [rr(1)] }), [], 3, spent), "spellstrike:rapid-recharge");
    expect(e).toMatchObject({ kind: "spellstrikeRecharge", slug: "spellstrike:rapid-recharge", cost: 0, targetId: null, itemId: "id-rapid-recharge" });
    expect(bySlug(run(magus({ feats: [rr(0)] }), [], 3, spent), "spellstrike:rapid-recharge")).toEqual([]);
    expect(bySlug(run(magus({ feats: [rr(1)] }), [], 3), "spellstrike:rapid-recharge")).toEqual([]);
    expect(bySlug(run(magus({ feats: [rr(1)] }), [], 0, spent), "spellstrike:rapid-recharge")).toHaveLength(1);
  });

  it("Cascading Ray: after a successful energy Spellstrike, at a foe the Spellstrike did not hit", () => {
    const after = (lastSpellstrike, targetId = "orc") => ctxOf({
      featureCtx: { spellstrikeCharged: false, lastSpellstrike, lastAction: { type: "spellstrike", strike: { targetId } } },
    });
    const hit = { hit: true, spellRank: 1, fromSlot: true, damageTypes: ["cold"] };
    const actor = magus({ feats: withFeats("cascading-ray") });
    const foes = [foe("orc"), foe("goblin", { distanceFeet: 60, distanceSquares: 12 }), foe("giant", { distanceFeet: 130, distanceSquares: 26 })];
    const out = bySlug(run(actor, foes, 1, after(hit)), "spellstrike:cascading-ray");
    expect(out.map((e) => e.targetId)).toEqual(["goblin"]);
    expect(out[0]).toMatchObject({ kind: "cascadingRay", cost: 1 });
    expect(bySlug(run(actor, foes, 1, after({ ...hit, hit: false })), "spellstrike:cascading-ray")).toEqual([]);
    expect(bySlug(run(actor, foes, 1, after({ ...hit, damageTypes: ["mental"] })), "spellstrike:cascading-ray")).toEqual([]);
    expect(bySlug(run(actor, foes, 1, after(null)), "spellstrike:cascading-ray")).toEqual([]);
  });

  it("#1871 Devastating Spellstrike: 2 actions, charged, a damaging spell, a target in reach", () => {
    const actor = magus({ feats: withFeats("devastating-spellstrike"), spells: [real("ray-of-frost")] });
    const out = bySlug(run(actor), "spellstrike:devastating-spellstrike");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 2, itemId: "id-devastating-spellstrike", targetId: "orc", weaponSlug: "longsword" });
    // spent: not offered (only Recharge Spellstrike)
    const spent = ctxOf({ featureCtx: { spellstrikeCharged: false } });
    expect(bySlug(run(actor, [foe("orc")], 3, spent), "spellstrike:devastating-spellstrike")).toEqual([]);
    // fewer than 2 actions
    expect(bySlug(run(actor, [foe("orc")], 1), "spellstrike:devastating-spellstrike")).toEqual([]);
    // out of reach / no line of sight
    expect(bySlug(run(actor, [foe("far", { distanceSquares: 3 })]), "spellstrike:devastating-spellstrike")).toEqual([]);
    expect(bySlug(run(actor, [foe("hidden", { hasLineOfSight: false })]), "spellstrike:devastating-spellstrike")).toEqual([]);
  });

  it("#1871 Devastating Spellstrike: not with a spell that cannot deal damage", () => {
    const healOnly = real("ray-of-frost", { id: "id-heal-ray" });
    healOnly.system.damage = { 0: { formula: "1d8", type: "vitality", kinds: ["healing"] } };
    const noDamage = real("daze", { id: "id-nodamage" });
    noDamage.system.damage = {};
    const actor = magus({ feats: withFeats("devastating-spellstrike"), spells: [healOnly, noDamage] });
    expect(bySlug(run(actor), "spellstrike:devastating-spellstrike")).toEqual([]);
    // the plain Spellstrike is still offered with them
    expect(bySlug(run(actor), "spellstrike").length).toBeGreaterThan(0);
    const mixed = magus({ feats: withFeats("devastating-spellstrike"), spells: [healOnly, real("daze")] });
    expect(bySlug(run(mixed), "spellstrike:devastating-spellstrike").map((e) => e.spellId)).toEqual(["id-daze"]);
  });

  it("#1871 Devastating Spellstrike: a drifted text is not offered", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = real("devastating-spellstrike");
    drifted.system.description.value = drifted.system.description.value.replace("3 at 9th level", "9 at 9th level");
    expect(bySlug(run(magus({ feats: [drifted], spells: [real("ray-of-frost")] })), "spellstrike:devastating-spellstrike")).toEqual([]);
  });

  // #1871: Overwhelming Spellstrike is offered only against a target whose every resistance that could apply to
  // acid/cold/electricity/fire/sonic damage is at or below the Magus's level (owner decision, option 1).
  describe("Overwhelming Spellstrike", () => {
    // Live: system.attributes.resistances is an Array of Resistance class instances (type, value, exceptions, doubleVs).
    class LiveResistance {
      constructor(r) { Object.assign(this, { exceptions: [], doubleVs: [], definition: null, source: null }, r); }
      get label() { return `${this.type} ${this.value}`; }
    }
    const withRes = (id, resistances, over = {}) => foe(id, { actor: { system: { attributes: { hp: { value: 10 }, resistances } } }, ...over });
    const liveFoe = (id, ...rs) => withRes(id, rs.map((r) => new LiveResistance(r)));
    const plainFoe = (id, ...rs) => withRes(id, rs);
    const level12 = (over = {}) => {
      const actor = magus({ feats: withFeats("overwhelming-spellstrike"), spells: [real("ray-of-frost")], ...over });
      actor.system.details = { level: { value: 12 } };
      return actor;
    };
    const offered = (actor, foes, actions = 3, ctx = ctxOf()) => bySlug(run(actor, foes, actions, ctx), "spellstrike:overwhelming-spellstrike");

    it("2 actions, charged: offered against a target with no resistances, either shape", () => {
      const out = offered(level12(), [liveFoe("orc"), plainFoe("goblin")]);
      expect(out.map((e) => e.targetId).sort()).toEqual(["goblin", "orc"]);
      expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 2, itemId: "id-overwhelming-spellstrike", weaponSlug: "longsword", spellId: "id-ray-of-frost" });
      expect(out[0].summary).toContain("Overwhelming Spellstrike");
    });
    it("not when spent, with fewer than 2 actions, out of reach or without line of sight", () => {
      const actor = level12();
      expect(offered(actor, [liveFoe("orc")], 3, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toEqual([]);
      expect(offered(actor, [liveFoe("orc")], 1)).toEqual([]);
      expect(offered(actor, [{ ...liveFoe("far"), distanceSquares: 3 }])).toEqual([]);
      expect(offered(actor, [{ ...liveFoe("hidden"), hasLineOfSight: false }])).toEqual([]);
    });
    it("a resistance equal to the level is offered, above it is not (per target)", () => {
      const out = offered(level12(), [liveFoe("at", { type: "fire", value: 12 }), liveFoe("over", { type: "fire", value: 13 }), plainFoe("pover", { type: "cold", value: 15 }), plainFoe("pat", { type: "cold", value: 12 })]);
      expect(out.map((e) => e.targetId).sort()).toEqual(["at", "pat"]);
    });
    it("a resistance to a different type only, or an immunity, is still offered", () => {
      const out = offered(level12(), [liveFoe("phys", { type: "physical", value: 30 }, { type: "poison", value: 30 }), { ...liveFoe("imm"), actor: { system: { attributes: { hp: { value: 10 }, resistances: [], immunities: [{ type: "fire" }] } } } }]);
      expect(out.map((e) => e.targetId).sort()).toEqual(["imm", "phys"]);
    });
    it("all-damage and energy resistances are judged like the five types", () => {
      const out = offered(level12(), [liveFoe("all15", { type: "all-damage", value: 15 }), liveFoe("en15", { type: "energy", value: 15 }), liveFoe("all5", { type: "all-damage", value: 5 })]);
      expect(out.map((e) => e.targetId)).toEqual(["all5"]);
    });
    it("a resistance with an exception is judged on its full value (fail closed)", () => {
      const out = offered(level12(), [liveFoe("x", { type: "fire", value: 20, exceptions: ["magical"] }), liveFoe("y", { type: "fire", value: 10, exceptions: ["magical"] })]);
      expect(out.map((e) => e.targetId)).toEqual(["y"]);
    });
    it("unreadable resistances are not offered", () => {
      const noActor = foe("blind", { actor: undefined });
      const noField = foe("nofield"); // the generic fixture actor carries no resistances field
      const garbled = withRes("garbled", [{ type: "fire", value: "lots" }]);
      expect(offered(level12(), [noActor, noField, garbled])).toEqual([]);
    });
    it("an unreadable Magus level is not offered", () => {
      const actor = magus({ feats: withFeats("overwhelming-spellstrike"), spells: [real("ray-of-frost")] });
      expect(offered(actor, [liveFoe("orc")])).toEqual([]);
    });
    it("the level is the Magus's: level 8 with resistance 10 is not offered, level 12 is", () => {
      const actor = level12();
      actor.system.details = { level: { value: 8 } };
      expect(offered(actor, [liveFoe("orc", { type: "fire", value: 10 })])).toEqual([]);
      expect(offered(level12(), [liveFoe("orc", { type: "fire", value: 10 })])).toHaveLength(1);
    });
    it("not for a spell with a persistent damage entry, a sustained spell or an ongoing duration; plain spells still are", () => {
      const persistent = real("ray-of-frost", { id: "id-persist" });
      persistent.system.damage[1] = { formula: "1d4", type: "cold", category: "persistent", kinds: ["damage"] };
      const sustained = real("daze", { id: "id-sustain" });
      sustained.system.duration = { value: "", sustained: true };
      const ongoing = real("daze", { id: "id-ongoing" });
      ongoing.system.duration = { value: "1 minute", sustained: false };
      const plain = real("ray-of-frost", { id: "id-plain" });
      const actor = level12({ spells: [persistent, sustained, ongoing, plain] });
      expect(offered(actor, [liveFoe("orc")]).map((e) => e.spellId)).toEqual(["id-plain"]);
      // the plain Spellstrike keeps all of them
      expect(bySlug(run(actor, [liveFoe("orc")]), "spellstrike").length).toBeGreaterThanOrEqual(2); // (entries dedupe by weapon + spell slug)
    });
    it("a drifted text is not offered", () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const drifted = real("overwhelming-spellstrike");
      drifted.system.description.value = drifted.system.description.value.replace("equal to your level", "equal to half your level");
      expect(offered(level12({ feats: [drifted] }), [liveFoe("orc")])).toEqual([]);
    });
  });

  it("a feat whose pinned text drifted is not offered, and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = real("spell-swipe");
    drifted.system.description.value = drifted.system.description.value.replace("two creatures", "three creatures");
    const actor = magus({ feats: [drifted] });
    expect(bySlug(run(actor, [foe("orc"), foe("goblin")]), "spellstrike:spell-swipe")).toEqual([]);
    run(actor, [foe("orc"), foe("goblin")]);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("spell-swipe"))).toHaveLength(1);
  });
});

describe("through buildFeatVocabulary and buildFeatCandidates", () => {
  const entries = () => run(magus({ spells: [real("ray-of-frost")] }), [foe("orc")]);
  it("a pick keeps the weapon, spell and entry, and records as a spellstrike last action", () => {
    const vocabulary = buildFeatVocabulary({ spellstrikeEntries: entries(), turnState: {} });
    expect(vocabulary).toHaveLength(1);
    const [candidate] = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: vocabulary[0].slug, targetId: "orc" }], opponents: [{ id: "orc", name: "ORC" }] });
    expect(candidate).toMatchObject({
      type: "feat", kind: "spellstrike", slug: "spellstrike", targetId: "orc", cost: 2,
      weaponSlug: "longsword", spellId: "id-ray-of-frost", entryId: "e1",
    });
    expect(lastActionTypeOf(candidate)).toBe("spellstrike");
    expect(lastActionTypeOf({ type: "feat", kind: "spellstrikeRecharge" })).toBe("other");
  });
  it("two (weapon, spell) choices against one target stay distinct candidates", () => {
    const two = run(magus({ spells: [real("ray-of-frost"), real("daze")] }), [foe("orc")]);
    const vocabulary = buildFeatVocabulary({ spellstrikeEntries: two, turnState: {} });
    const picks = vocabulary.map((v) => ({ type: "feat", slug: v.slug, targetId: "orc" }));
    const candidates = buildFeatCandidates({ featVocabulary: vocabulary, picks, opponents: [{ id: "orc", name: "ORC" }] });
    expect(candidates).toHaveLength(2);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(2);
    expect(new Set(candidates.map((c) => c.spellId))).toEqual(new Set(["id-ray-of-frost", "id-daze"]));
  });
  it("a Strike-making entry is not offered after a finisher this turn; Recharge still is", () => {
    const spent = run(magus(), [foe("orc")], 3, ctxOf({ featureCtx: { spellstrikeCharged: false } }));
    expect(buildFeatVocabulary({ spellstrikeEntries: entries(), turnState: { finisherUsed: true } })).toEqual([]);
    expect(buildFeatVocabulary({ spellstrikeEntries: spent, turnState: { finisherUsed: true } })).toHaveLength(1);
  });
});

describe("#1873 Double Spellstrike pairs", () => {
  const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
  const doubleAction = (value = 1, over = {}) => {
    const row = AUDIT.find((r) => r.slug === "double-spellstrike");
    return {
      id: "id-double-spellstrike", slug: "double-spellstrike", name: "Double Spellstrike", type: "action",
      system: {
        actionType: { value: "action" }, actions: { value: 2 }, traits: { value: ["magus"] },
        frequency: { max: 1, per: "day", value }, description: { value: row.description },
      },
      ...over,
    };
  };
  const passiveFeat = () => ({
    id: "id-double-feat", slug: "double-spellstrike", name: "Double Spellstrike", type: "feat",
    system: { actionType: { value: "passive" }, actions: { value: null }, traits: { value: ["magus"] }, description: { value: "<p>You gain the @UUID[Compendium.pf2e.actionspf2e.Item.Double Spellstrike] activity.</p>" } },
  });
  const ranked = (slug, rank) => leveled(slug, rank);
  const actorOf = (opts = {}) => {
    const { level = 19, action = doubleAction(), feats = [], ...rest } = opts;
    const actor = magus({ feats: [...feats], ...rest });
    actor.level = level;
    actor.system.details = { level: { value: level } };
    actor.itemTypes.action = action ? [action] : [];
    return actor;
  };
  const dbl = (actor, opponents = [foe("orc")], actions = 3, ctx = ctxOf()) => run(actor, opponents, actions, ctx).filter((e) => e.baseSlug === "spellstrike:double-spellstrike");
  const spells = () => [ranked("ray-of-frost", 6), ranked("daze", 4), ranked("electric-arc", 5), ranked("telekinetic-projectile", 5)];
  const pairNames = (entries) => entries.map((e) => `${e.spellId}+${e.secondSpellId}`);

  it("offers the pairs that fit, one per weapon and target, with both spells' data", () => {
    const out = dbl(actorOf({ spells: spells() }));
    expect(pairNames(out)).toEqual([
      "id-electric-arc+id-telekinetic-projectile", // 5+5
      "id-ray-of-frost+id-daze", // 6+4
      "id-electric-arc+id-daze", // 5+4
      "id-telekinetic-projectile+id-daze", // 5+4
    ]);
    expect(out[1]).toMatchObject({
      kind: "spellstrike", cost: 2, itemId: "id-double-spellstrike", baseSlug: "spellstrike:double-spellstrike", targetId: "orc", weaponSlug: "longsword",
      entryId: "e1", spellRank: 6, secondEntryId: "e1", secondSpellRank: 4,
    });
    expect(out[1].slug).toBe("spellstrike:double-spellstrike:longsword:ray-of-frost-r6+daze-r4");
    expect(new Set(out.map((e) => e.slug)).size).toBe(out.length);
    expect(out[1].summary).toContain("Ray of Frost");
    expect(out[1].summary).toContain("Daze");
  });

  it("none without the daily use, uncharged, with fewer than 2 actions, or when no pair fits the cap", () => {
    expect(dbl(actorOf({ spells: spells(), action: doubleAction(0) }))).toEqual([]);
    expect(dbl(actorOf({ spells: spells() }), [foe("orc")], 3, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toEqual([]);
    expect(dbl(actorOf({ spells: spells() }), [foe("orc")], 1)).toEqual([]);
    expect(dbl(actorOf({ spells: [ranked("ray-of-frost", 6), ranked("daze", 5)] }))).toEqual([]); // 11
  });

  it("none for the passive class-feature feat of the same slug, with no warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(dbl(actorOf({ spells: spells(), action: null, feats: [passiveFeat()] }))).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("the same spell twice is offered only with two casts of it", () => {
    const one = ranked("ray-of-frost", 5);
    const prepared = (instances) => [entry([one], { slots: { slot5: { prepared: instances } } })];
    expect(dbl(actorOf({ entries: prepared([{ id: "id-ray-of-frost", expended: false }]) }))).toEqual([]);
    const two = dbl(actorOf({ entries: prepared([{ id: "id-ray-of-frost", expended: false }, { id: "id-ray-of-frost", expended: false }]) }));
    expect(pairNames(two)).toEqual(["id-ray-of-frost+id-ray-of-frost"]);
    expect(dbl(actorOf({ entries: prepared([{ id: "id-ray-of-frost", expended: false }, { id: "id-ray-of-frost", expended: true }]) }))).toEqual([]);
    const spont = (value) => [entry([one], { prepared: "spontaneous", slots: { slot5: { value, max: 3 } } })];
    expect(dbl(actorOf({ entries: spont(1) }))).toEqual([]);
    expect(pairNames(dbl(actorOf({ entries: spont(2) })))).toEqual(["id-ray-of-frost+id-ray-of-frost"]);
  });

  it("two different spontaneous spells of one rank need two slots of that rank", () => {
    const pair = [ranked("ray-of-frost", 5), ranked("daze", 5)];
    const spont = (value) => [entry(pair, { prepared: "spontaneous", slots: { slot5: { value, max: 3 } } })];
    expect(dbl(actorOf({ entries: spont(1) }))).toEqual([]);
    expect(pairNames(dbl(actorOf({ entries: spont(2) })))).toContain("id-daze+id-ray-of-frost");
  });

  it("the list is capped by SPELLSTRIKE_VOCABULARY_CAP (8)", () => {
    const many = ["ray-of-frost", "daze", "electric-arc", "telekinetic-projectile"].map((s) => ranked(s, 1));
    const foes = ["a", "b", "c"].map((id) => foe(id));
    expect(dbl(actorOf({ spells: many, strikes: [strike("longsword"), strike("fist", { baseItem: "fist" })] }), foes)).toHaveLength(8);
  });

  it("carries the second-spell fields through buildFeatVocabulary and buildFeatCandidates", () => {
    const out = dbl(actorOf({ spells: spells() }));
    const vocabulary = buildFeatVocabulary({ spellstrikeEntries: out, turnState: {} });
    expect(vocabulary).toHaveLength(4);
    expect(vocabulary[1]).toMatchObject({ secondSpellId: "id-daze", secondEntryId: "e1", secondSpellRank: 4, spellId: "id-ray-of-frost", spellRank: 6 });
    const [candidate] = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: vocabulary[1].slug, targetId: "orc" }], opponents: [{ id: "orc", name: "ORC" }] });
    expect(candidate).toMatchObject({ kind: "spellstrike", slug: "spellstrike:double-spellstrike", cost: 2, secondSpellId: "id-daze", secondEntryId: "e1", secondSpellRank: 4 });
    expect(lastActionTypeOf(candidate)).toBe("spellstrike");
  });

  it("plain Spellstrike entries are unchanged by the feat's presence", () => {
    const plain = (actor) => run(actor).filter((e) => e.baseSlug === "spellstrike").map((e) => e.slug);
    expect(plain(actorOf({ spells: spells() }))).toEqual(plain(actorOf({ spells: spells(), action: null })));
  });
});

describe("#1874 Magus's Analysis", () => {
  const spent = (over = {}) => ctxOf({ featureCtx: { spellstrikeCharged: false }, worldTime: 1000, ...over });
  const analysis = () => real("maguss-analysis");
  // Live shapes: a token document's uuid is "Scene.<id>.Token.<id>"; the immunity record is the actor flag
  // npcAbilityImmunity { "<uuid with dots as _>": { "<slug>": <world-time expiry> } } (npc-ability-immunity-record.mjs).
  const tokened = (id) => foe(id, { token: { id, uuid: `Scene.s1.Token.${id}` } });
  const withRecord = (actor, record) => {
    actor.getFlag = (_m, key) => (key === "npcAbilityImmunity" ? record : undefined);
    return actor;
  };
  const mine = (opts = {}) => magus({ feats: [analysis()], ...opts });
  const offers = (entries) => entries.filter((e) => e.baseSlug === "spellstrike:maguss-analysis");

  it("with the Spellstrike spent, one 1-action entry per visible foe, with the data the executor needs", () => {
    const out = offers(run(mine(), [tokened("orc"), tokened("goblin")], 3, spent()));
    expect(out.map((e) => e.targetId).sort()).toEqual(["goblin", "orc"]);
    expect(out[0]).toMatchObject({
      kind: "magusAnalysis", itemId: "id-maguss-analysis", slug: "spellstrike:maguss-analysis", baseSlug: "spellstrike:maguss-analysis", name: "Magus's Analysis", cost: 1,
    });
    expect(out[0].summary).toContain("Recall Knowledge");
  });
  it("none with the Spellstrike charged (nothing to recharge)", () => {
    expect(offers(run(mine(), [tokened("orc")], 3, ctxOf({ worldTime: 1000 })))).toEqual([]);
  });
  it("none with no actions left", () => {
    expect(offers(run(mine(), [tokened("orc")], 0, spent()))).toEqual([]);
  });
  it("none for a foe without line of sight; the other foe is still offered", () => {
    const out = offers(run(mine(), [tokened("orc"), foe("goblin", { hasLineOfSight: false, token: { id: "goblin", uuid: "Scene.s1.Token.goblin" } })], 3, spent()));
    expect(out.map((e) => e.targetId)).toEqual(["orc"]);
  });
  it("none for a foe within its immunity window, the other foe still offered, offered again once the expiry has passed", () => {
    // The record is keyed by the encoded token uuid, the way the flag is stored (dots replaced).
    const actor = withRecord(mine(), { Scene_s1_Token_orc: { "maguss-analysis": 1000 + 86400 } });
    expect(offers(run(actor, [tokened("orc"), tokened("goblin")], 3, spent())).map((e) => e.targetId)).toEqual(["goblin"]);
    expect(offers(run(actor, [tokened("orc")], 3, spent({ worldTime: 1000 + 86399 })))).toEqual([]);
    expect(offers(run(actor, [tokened("orc")], 3, spent({ worldTime: 1000 + 86400 }))).map((e) => e.targetId)).toEqual(["orc"]);
    expect(offers(run(actor, [tokened("orc")], 3, spent({ worldTime: 1000 + 86401 }))).map((e) => e.targetId)).toEqual(["orc"]);
  });
  it("another ability's immunity on the same creature does not block it (keyed by the slug)", () => {
    const actor = withRecord(mine(), { Scene_s1_Token_orc: { headshot: 999999 } });
    expect(offers(run(actor, [tokened("orc")], 3, spent()))).toHaveLength(1);
  });
  it("the first release's nested flag shape is read too", () => {
    const actor = withRecord(mine(), { Scene: { s1: { Token: { orc: { "maguss-analysis": 999999 } } } } });
    expect(offers(run(actor, [tokened("orc")], 3, spent()))).toEqual([]);
  });
  it("a drifted item text offers nothing", () => {
    const item = analysis();
    item.system.description.value = item.system.description.value.replace("for 1 day", "for 1 hour");
    expect(offers(run(magus({ feats: [item] }), [tokened("orc")], 3, spent()))).toEqual([]);
  });
  it("the other Spellstrike entries are unchanged: Recharge Spellstrike is still offered alongside", () => {
    const entries = run(mine(), [tokened("orc")], 3, spent());
    expect(entries.filter((e) => e.baseSlug === "recharge-spellstrike")).toHaveLength(1);
    expect(entries.filter((e) => e.baseSlug === "spellstrike")).toEqual([]); // spent: no Spellstrike Strike
  });
  it("through buildFeatVocabulary/buildFeatCandidates it becomes a magusAnalysis candidate per foe, and a finisher this turn does not bar it", () => {
    const entries = run(mine(), [tokened("orc"), tokened("goblin")], 3, spent());
    const vocabulary = buildFeatVocabulary({ spellstrikeEntries: entries, turnState: { finisherUsed: true } });
    const mineV = vocabulary.filter((v) => v.kind === "magusAnalysis");
    expect(mineV).toHaveLength(2); // a finisher makes no Strike here, so it is not barred
    const picks = mineV.map((v) => ({ type: "feat", slug: v.slug, targetId: v.targetId }));
    const candidates = buildFeatCandidates({ featVocabulary: vocabulary, picks, opponents: [{ id: "orc", name: "ORC" }, { id: "goblin", name: "GOBLIN" }] });
    expect(candidates).toHaveLength(2);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(2);
    expect(candidates[0]).toMatchObject({ type: "feat", kind: "magusAnalysis", slug: "spellstrike:maguss-analysis", cost: 1 });
    expect(lastActionTypeOf(candidates[0])).toBe("other");
  });
});

describe("#2241 Whirlwind Spell", () => {
  const BASE = "spellstrike:whirlwind-spell";
  // A Fear-like save spell at rank 3: "1 creature" at its base rank, "5 creatures" heightened (live: loadVariant returns the heightened spell).
  const fear = (rank = 3, over = {}) => {
    const s = leveled("daze", rank, { id: "id-fear", slug: "fear", ...over });
    s.system.target = { value: "1 creature" };
    s.system.heightening = { type: "fixed", levels: { 3: { target: { value: "5 creatures" } } } };
    s.loadVariant = ({ castRank }) => (castRank >= 3 ? { system: { target: { value: "5 creatures" } } } : null);
    return s;
  };
  const actor = (spells, over = {}) => magus({ feats: [real("whirlwind-spell")], spells, ...over });
  const three = () => [foe("a"), foe("b"), foe("c")];
  const whirl = (a, foes = three(), actions = 3, ctx = ctxOf()) => bySlug(run(a, foes, actions, ctx), BASE);
  const bySlug = (entries, base) => entries.filter((e) => e.baseSlug === base);

  it("offers one entry per (weapon, spell) at cost 3 carrying every foe in reach", () => {
    const out = whirl(actor([fear(3)]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 3, itemId: "id-whirlwind-spell", weaponSlug: "longsword", spellId: "id-fear", spellRank: 3 });
    expect(out[0].targetIds).toEqual(["a", "b", "c"]);
    expect(out[0].targetId).toBe("a");
    expect(out[0].slug).toBe(`${BASE}:longsword:fear-r3`);
  });

  it("a two-target cantrip (Electric Arc) is offered; a single-target spell, an unreadable one and a rank-1 Fear are not", () => {
    expect(whirl(actor([real("electric-arc")]))).toHaveLength(1);
    expect(whirl(actor([real("ray-of-frost")]))).toEqual([]);
    const unreadable = real("daze", { id: "id-odd" });
    unreadable.system.target = { value: "" };
    expect(whirl(actor([unreadable]))).toEqual([]);
    expect(whirl(actor([fear(1)]))).toEqual([]); // 1 creature at rank 1
  });

  it("only foes within reach with line of sight, in distance then id order; none in reach, no offer", () => {
    const foes = [foe("z", { distanceSquares: 1 }), foe("far", { distanceSquares: 3 }), foe("hid", { hasLineOfSight: false }), foe("m", { distanceSquares: 1 }), foe("near", { distanceSquares: 0 })];
    expect(whirl(actor([fear(3)]), foes)[0].targetIds).toEqual(["near", "m", "z"]);
    expect(whirl(actor([fear(3)]), [foe("far", { distanceSquares: 3 })])).toEqual([]);
  });

  it("caps the foes at 8", () => {
    const many = Array.from({ length: 11 }, (_, i) => foe(`f${String(i).padStart(2, "0")}`));
    expect(whirl(actor([fear(3)]), many)[0].targetIds).toHaveLength(8);
  });

  it("not offered uncharged, with fewer than 3 actions, to a ranged-only Magus, or with a drifted text", () => {
    const a = actor([fear(3)]);
    expect(whirl(a, three(), 3, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toEqual([]);
    expect(whirl(a, three(), 2)).toEqual([]);
    expect(whirl(actor([fear(3)], { strikes: [strike("shortbow", { range: 60 })] }))).toEqual([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = real("whirlwind-spell");
    drifted.system.description.value = drifted.system.description.value.replace("each enemy within your reach", "one enemy");
    expect(whirl(magus({ feats: [drifted], spells: [fear(3)] }))).toEqual([]);
  });

  it("the entry survives the feat vocabulary and the model's pick, keeping targetIds", () => {
    const out = whirl(actor([fear(3)]));
    const vocab = buildFeatVocabulary({ spellstrikeEntries: out });
    expect(vocab[0].targetIds).toEqual(["a", "b", "c"]);
    const [cand] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: out[0].slug, targetId: out[0].targetId }] });
    expect(cand).toMatchObject({ kind: "spellstrike", slug: BASE, targetIds: ["a", "b", "c"], spellRank: 3 });
  });

  it("other kinds are unchanged: no targetIds on a plain Spellstrike entry", () => {
    expect(run(actor([fear(3)])).filter((e) => e.baseSlug === "spellstrike").every((e) => e.targetIds === undefined)).toBe(true);
  });
});

describe("#2246 Split Spellstrike", () => {
  const BASE = "spellstrike:split-spellstrike";
  const bySlug = (entries, base) => entries.filter((e) => e.baseSlug === base);
  // Live shape: a held weapon is identified by item.system.equipped { carryType, handsHeld } (a Number), there is no per-hand name.
  const held = (slug, { handsHeld = 1, reach = false } = {}) => {
    const s = strike(slug, { traits: reach ? ["reach"] : [] });
    s.item.system.equipped = { carryType: "held", handsHeld, inSlot: false };
    if (reach) s.traits = [{ name: "reach-10" }];
    return s;
  };
  const fear = (rank = 3) => {
    const s = leveled("daze", rank, { id: "id-fear", slug: "fear" });
    s.system.target = { value: "1 creature" };
    s.system.heightening = { type: "fixed", levels: { 3: { target: { value: "5 creatures" } } } };
    s.loadVariant = ({ castRank }) => (castRank >= 3 ? { system: { target: { value: "5 creatures" } } } : null);
    return s;
  };
  const actor = (over = {}) => magus({ feats: [real("split-spellstrike")], spells: [fear(3)], strikes: [held("rapier"), held("dagger")], ...over });
  const two = () => [foe("a"), foe("b")];
  const split = (a, foes = two(), actions = 2, ctx = ctxOf()) => bySlug(run(a, foes, actions, ctx), BASE);

  it("offers one entry per weapon-to-foe assignment at cost 2, with both weapons and both foes", () => {
    const out = split(actor());
    expect(out.map((e) => [e.targetId, e.secondTargetId])).toEqual([["a", "b"], ["b", "a"]]);
    expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 2, itemId: "id-split-spellstrike", weaponSlug: "rapier", secondWeaponSlug: "dagger", spellId: "id-fear", spellRank: 3 });
    expect(new Set(out.map((e) => `${e.slug}|${e.targetId}`)).size).toBe(out.length); // the model picks by (slug, targetId)
  });

  it("caps the assignments at 4", () => {
    expect(split(actor(), [foe("a"), foe("b"), foe("c"), foe("d")])).toHaveLength(4);
  });

  it("a weapon with the shorter reach cannot take the far foe", () => {
    const a = actor({ strikes: [held("rapier"), held("glaive", { reach: true })] });
    const out = split(a, [foe("near", { distanceSquares: 1 }), foe("far", { distanceSquares: 2 })]);
    expect(out.map((e) => [e.targetId, e.secondTargetId])).toEqual([["near", "far"]]);
  });

  it("not offered with one weapon, a two-handed weapon, a ranged weapon, or one foe in reach", () => {
    expect(split(actor({ strikes: [held("rapier")] }))).toEqual([]);
    expect(split(actor({ strikes: [held("rapier"), held("greatsword", { handsHeld: 2 })] }))).toEqual([]);
    expect(split(actor({ strikes: [held("rapier"), { ...held("shortbow"), item: { ...held("shortbow").item, system: { range: 60, traits: { value: [] }, baseItem: "shortbow", equipped: { carryType: "held", handsHeld: 1 } } } }] }))).toEqual([]);
    expect(split(actor(), [foe("a")])).toEqual([]);
    expect(split(actor(), [foe("a"), foe("far", { distanceSquares: 3 })])).toEqual([]);
  });

  it("not offered for a single-target or unreadable spell, uncharged, with 1 action, or a drifted text", () => {
    expect(split(actor({ spells: [real("ray-of-frost")] }))).toEqual([]);
    const odd = real("daze", { id: "id-odd" });
    odd.system.target = { value: "" };
    expect(split(actor({ spells: [odd] }))).toEqual([]);
    expect(split(actor({ spells: [fear(1)] }))).toEqual([]);
    expect(split(actor(), two(), 2, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toEqual([]);
    expect(split(actor(), two(), 1)).toEqual([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = real("split-spellstrike");
    drifted.system.description.value = drifted.system.description.value.replace("a different creature", "any creature");
    expect(split(actor({ feats: [drifted] }))).toEqual([]);
  });

  it("the pick keeps both weapons and both foes through the vocabulary", () => {
    const out = split(actor());
    const vocab = buildFeatVocabulary({ spellstrikeEntries: out });
    const [cand] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: out[0].slug, targetId: out[0].targetId }] });
    expect(cand).toMatchObject({ kind: "spellstrike", slug: BASE, targetId: "a", secondTargetId: "b", weaponSlug: "rapier", secondWeaponSlug: "dagger" });
  });
});

describe("#2227 Shattering Spellstrike", () => {
  const BASE = "spellstrike:shattering-spellstrike";
  const bySlug = (entries, base) => entries.filter((e) => e.baseSlug === base);
  // Live shapes: the module flag lives in item.flags["pf2e-dungeon-crawl"]; the stance effect has no system.slug, its derived slug is stance-arcane-cascade.
  const improvised = (slug, { flagged = true } = {}) => {
    const s = strike(slug);
    s.item.flags = flagged ? { "pf2e-dungeon-crawl": { improvised: true } } : {};
    return s;
  };
  const liveStance = () => ({ type: "effect", name: "Stance: Arcane Cascade", slug: "stance-arcane-cascade", system: { slug: null } });
  const packStance = () => ({ type: "effect", name: "Stance: Arcane Cascade", system: {} }); // compendium shape: no slug at all
  const actor = ({ effects = [liveStance()], strikes = [improvised("table-leg")], ...over } = {}) => {
    const a = magus({ feats: [real("shattering-spellstrike")], spells: [real("ray-of-frost")], strikes, ...over });
    a.itemTypes.effect = effects;
    return a;
  };
  const shatter = (a, foes = [foe("orc")], actions = 2, ctx = ctxOf()) => bySlug(run(a, foes, actions, ctx), BASE);

  it("offers a Spellstrike with the improvised weapon, in the stance, at cost 2; both stance shapes read", () => {
    for (const effects of [[liveStance()], [packStance()]]) {
      const out = shatter(actor({ effects }));
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 2, itemId: "id-shattering-spellstrike", weaponSlug: "table-leg", targetId: "orc", spellId: "id-ray-of-frost" });
    }
  });

  it("only the flagged weapon is offered", () => {
    const out = shatter(actor({ strikes: [improvised("table-leg"), improvised("longsword", { flagged: false })] }));
    expect(out.map((e) => e.weaponSlug)).toEqual(["table-leg"]);
    expect(shatter(actor({ strikes: [improvised("longsword", { flagged: false })] }))).toEqual([]);
  });

  it("not offered out of the stance, with an unreadable effect list, uncharged, out of reach, or with 1 action", () => {
    expect(shatter(actor({ effects: [] }))).toEqual([]);
    const unreadable = actor();
    unreadable.itemTypes.effect = undefined;
    expect(shatter(unreadable)).toEqual([]);
    expect(shatter(actor(), [foe("orc")], 2, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toEqual([]);
    expect(shatter(actor(), [foe("far", { distanceSquares: 3 })])).toEqual([]);
    expect(shatter(actor(), [foe("orc")], 1)).toEqual([]);
  });

  it("a drifted text is not offered; the plain Spellstrike is unaffected by the flag", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = real("shattering-spellstrike");
    drifted.system.description.value = drifted.system.description.value.replace("an improvised weapon", "a mundane weapon");
    expect(shatter(actor({ feats: [drifted] }))).toEqual([]);
    expect(bySlug(run(actor()), "spellstrike").length).toBeGreaterThan(0);
  });
});

describe("#2242 Maelstrom Flow", () => {
  const BASE = "spellstrike:maelstrom-flow";
  const bySlug = (entries, base) => entries.filter((e) => e.baseSlug === base);
  // Live shape: a prepared feat's frequency has a derived `value`; the weapon carries the module flag in item.flags and its held state in system.equipped.
  const flow = (value = 1) => {
    const f = real("maelstrom-flow");
    f.system.frequency = { max: 1, per: "PT1H", value };
    return f;
  };
  const heldWeapon = (id, { improvised = true, carryType = "held" } = {}) => ({
    id, name: id, type: "weapon", slug: id, flags: improvised ? { "pf2e-dungeon-crawl": { improvised: true } } : {}, system: { hardness: 0, equipped: { carryType, handsHeld: 1 } },
  });
  const actor = ({ weapons = [heldWeapon("table-leg")], effects = [], feats = [flow()] } = {}) => {
    const a = magus({ feats, spells: [real("ray-of-frost")] });
    a.itemTypes.weapon = weapons;
    a.itemTypes.effect = effects;
    return a;
  };
  const flowEntries = (a, foes = [], actions = 3, ctx = ctxOf()) => bySlug(run(a, foes, actions, ctx), BASE);

  it("one candidate per rune for an improvised held weapon, at cost 1, no target needed", () => {
    const out = flowEntries(actor());
    expect(out.map((e) => e.rune)).toEqual(["astral", "corrosive", "extending", "frost"]);
    expect(out[0]).toMatchObject({ kind: "maelstromFlow", cost: 1, itemId: "id-maelstrom-flow", weaponId: "table-leg", targetId: null });
    expect(new Set(out.map((e) => `${e.slug}|${e.targetId}`)).size).toBe(4);
  });

  it("two improvised weapons give eight unique candidates", () => {
    const out = flowEntries(actor({ weapons: [heldWeapon("a"), heldWeapon("b")] }));
    expect(out).toHaveLength(8);
    expect(new Set(out.map((e) => e.slug)).size).toBe(8);
  });

  it("not offered without the flag, a held weapon, an unspent use, enough actions, or with an application already on the weapon", () => {
    expect(flowEntries(actor({ weapons: [heldWeapon("a", { improvised: false })] }))).toEqual([]);
    expect(flowEntries(actor({ weapons: [heldWeapon("a", { carryType: "worn" })] }))).toEqual([]);
    expect(flowEntries(actor({ feats: [flow(0)] }))).toEqual([]);
    const compendiumShape = real("maelstrom-flow"); // no derived frequency.value
    expect(flowEntries(actor({ feats: [compendiumShape] }))).toEqual([]);
    expect(flowEntries(actor(), [], 0)).toEqual([]);
    const applied = { type: "effect", flags: { "pf2e-dungeon-crawl": { maelstromFlow: { weaponId: "table-leg", rune: "frost", destroy: true, settled: false } } } };
    expect(flowEntries(actor({ effects: [applied] }))).toEqual([]);
  });

  it("offered whether or not the Spellstrike is charged, and not after a finisher", () => {
    expect(flowEntries(actor(), [], 3, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toHaveLength(4);
    const out = flowEntries(actor());
    expect(buildFeatVocabulary({ spellstrikeEntries: out, turnState: { finisherUsed: true } })).toHaveLength(4);
  });

  it("a drifted text is not offered; the pick keeps the weapon and the rune", () => {
    const out = flowEntries(actor());
    const [cand] = buildFeatCandidates({ featVocabulary: buildFeatVocabulary({ spellstrikeEntries: out }), picks: [{ type: "feat", slug: out[3].slug, targetId: null }] });
    expect(cand).toMatchObject({ kind: "maelstromFlow", weaponId: "table-leg", rune: "frost" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = flow();
    drifted.system.description.value = drifted.system.description.value.replace("for 1 minute", "for 1 hour");
    expect(flowEntries(actor({ feats: [drifted] }))).toEqual([]);
  });
});

// #2226: Dispelling Spellstrike is offered only against a target carrying a spell effect the Magus's side did not apply and whose DC is known.
describe("#2226 Dispelling Spellstrike entries", () => {
  const withFeats = (...slugs) => slugs.map((s) => real(s));
  const live = (over = {}) => ({
    name: "Mage Armor", system: { rank: { value: 1 }, context: { origin: { actor: "Actor.caster", spellcasting: { id: "sc1" }, rollOptions: ["item:type:spell"] } } },
    remainingDuration: { remaining: 600 },
    get origin() { return { spellcasting: { contents: [{ id: "sc1", statistic: { dc: { value: 18 } } }], get: () => ({ statistic: { dc: { value: 18 } } }) } }; },
    ...over,
  });
  const foeWith = (id, ...effects) => foe(id, { actor: { uuid: `Actor.${id}`, system: { attributes: { hp: { value: 10 } } }, itemTypes: { effect: effects, condition: [] } } });
  const dispel = (actor, foes, actions = 3, ctx = ctxOf()) => run(actor, foes, actions, ctx).filter((e) => e.baseSlug === "spellstrike:dispelling-spellstrike");

  it("one entry per (weapon, spell, dispellable target) at the item's cost 3", () => {
    const actor = magus({ feats: withFeats("dispelling-spellstrike"), spells: [real("ray-of-frost")] });
    const out = dispel(actor, [foeWith("orc", live()), foeWith("goblin")]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "spellstrike", cost: 3, itemId: "id-dispelling-spellstrike", targetId: "orc", weaponSlug: "longsword" });
  });
  it("not offered uncharged, with fewer than 3 actions, out of reach, or with nothing to counteract", () => {
    const actor = magus({ feats: withFeats("dispelling-spellstrike"), spells: [real("ray-of-frost")] });
    const orc = foeWith("orc", live());
    expect(dispel(actor, [orc], 3, ctxOf({ featureCtx: { spellstrikeCharged: false } }))).toEqual([]);
    expect(dispel(actor, [orc], 2)).toEqual([]);
    expect(dispel(actor, [foeWith("far", live()), ], 3).length).toBe(1);
    expect(dispel(actor, [{ ...foeWith("far", live()), distanceSquares: 3 }])).toEqual([]);
    expect(dispel(actor, [foeWith("bare")])).toEqual([]);
  });
  it("an effect the Magus's side applied, or one with an unknown DC, does not count", () => {
    const actor = magus({ feats: withFeats("dispelling-spellstrike"), spells: [real("ray-of-frost")] });
    actor.uuid = "Actor.magus";
    const own = live({ system: { rank: { value: 1 }, context: { origin: { actor: "Actor.magus", spellcasting: { id: "sc1" }, rollOptions: ["item:type:spell"] } } } });
    expect(dispel(actor, [foeWith("orc", own)])).toEqual([]);
    const ally = live({ system: { rank: { value: 1 }, context: { origin: { actor: "Actor.ally", spellcasting: { id: "sc1" }, rollOptions: [] } } } });
    expect(dispel(actor, [foeWith("orc", ally)], 3, ctxOf({ sideIds: ["Actor.ally"] }))).toEqual([]);
    const noDc = live(); Object.defineProperty(noDc, "origin", { get: () => ({ spellcasting: null, system: {} }) });
    vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(dispel(actor, [foeWith("orc", noDc)])).toEqual([]);
  });
  it("the other kinds' entries are unchanged (a plain Spellstrike is still offered against a bare target)", () => {
    const actor = magus({ feats: withFeats("dispelling-spellstrike"), spells: [real("ray-of-frost")] });
    expect(run(actor, [foeWith("bare")]).filter((e) => e.baseSlug === "spellstrike")).toHaveLength(1);
  });
});
