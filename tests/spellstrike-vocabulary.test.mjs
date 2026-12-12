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

function entry(spells, { id = "e1", prepared = "prepared", slots = {} } = {}) {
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
