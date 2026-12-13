// #2240: Arcane Shroud (Magus 14). Entering Arcane Cascade grants one flagged spell until the end of the Magus's next turn.
// Effect shapes come from tests/fixtures/arcane-shroud-real.json (the pf2e 8.7.2 compendium); the flag and effect lookups use
// the live shapes (an Array flag via getFlag and via flags, the stance effect with and without a slug).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ARCANE_SHROUD_HASH, ARCANE_SHROUD_SPELLS, arcaneShroudFeat, arcaneShroudChoices, arcaneShroudRank, buildArcaneShroudEffect,
  shroudEffectsToEnd, applyArcaneShroudAftereffect, endArcaneShroudEffects,
} from "../scripts/arcane-shroud.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/arcane-shroud-real.json", import.meta.url), "utf8"));
const MOD = "pf2e-dungeon-crawl";
const SLUGS = ["false-vitality", "fleet-step", "invisibility", "mountain-resilience", "resist-energy", "see-the-unseen"];

const feat = (flag, over = {}) => ({
  id: "f1", slug: "arcane-shroud", type: "feat", name: "Arcane Shroud",
  system: { description: REAL.feat.system.description, actionType: REAL.feat.system.actionType, actions: REAL.feat.system.actions, rules: [] },
  flags: flag === undefined ? {} : { [MOD]: { arcaneShroudChoices: flag } },
  getFlag(m, k) { return m === MOD ? this.flags?.[MOD]?.[k] : undefined; },
  ...over,
});
const effectDoc = (slug) => ({ name: REAL.effects[slug].name, toObject: () => structuredClone({ ...REAL.effects[slug], _id: REAL.effects[slug]._id, flags: {}, img: "x" }) });

function mkActor({ level = 14, feats = [feat(["false-vitality", "invisibility", "resist-energy"])], effects = [], stance = true } = {}) {
  const items = [...effects];
  if (stance) items.push({ id: "st", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect", flags: {} });
  const actor = {
    id: "a1", uuid: "Actor.a1", system: { details: { level: { value: level } } },
    itemTypes: { get feat() { return feats; }, get effect() { return items.filter((i) => i.type === "effect"); } },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { for (const d of docs) items.push({ ...d, id: `n${items.length}`, type: "effect" }); return docs; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = items.findIndex((x) => x.id === id); if (i >= 0) items.splice(i, 1); } }),
  };
  return { actor, items };
}
const combatant = (actor, over = {}) => ({ id: "c1", actor, name: "Magus", initiative: 20, token: { uuid: "Scene.s.Token.t1" }, ...over });
const stanceItem = { id: "sI", slug: "arcane-cascade", system: { traits: { value: ["stance"] } } };
const mkDeps = (over = {}) => ({
  fromUuid: vi.fn(async (uuid) => { const hit = Object.entries(ARCANE_SHROUD_SPELLS).find(([, s]) => s.uuid === uuid); return hit && hit[0] !== "invisibility" ? effectDoc(hit[0]) : null; }),
  sourceOf: (c, item, effect) => ({ ...effect.toObject(), flags: { [MOD]: { agentSelfEffect: true } } }),
  post: vi.fn(async () => {}),
  now: () => 1000,
  ...over,
});
const shroudsOn = (items) => items.filter((i) => i.flags?.[MOD]?.arcaneShroud === true);

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

describe("the fixture and the pin (#2240)", () => {
  it("the real feat text hashes to the pin, is passive, and every spell effect has the real uuid", () => {
    expect(descriptionHash(REAL.feat.system.description.value)).toBe(ARCANE_SHROUD_HASH);
    expect(REAL.feat.system.actionType.value).toBe("passive");
    expect(REAL.feat.system.rules).toEqual([]);
    for (const slug of SLUGS.filter((s) => s !== "invisibility")) expect(ARCANE_SHROUD_SPELLS[slug].uuid).toBe(`Compendium.pf2e.spell-effects.Item.${REAL.effects[slug]._id}`);
    expect(Object.keys(ARCANE_SHROUD_SPELLS)).toEqual(SLUGS);
  });
});

describe("arcaneShroudFeat / arcaneShroudChoices (#2240)", () => {
  it("finds the pinned feat; a drifted text or a missing feat is null", () => {
    expect(arcaneShroudFeat(mkActor().actor)?.id).toBe("f1");
    const drifted = feat(["fleet-step"]); drifted.system = { ...drifted.system, description: { value: "<p>changed</p>" } };
    expect(arcaneShroudFeat(mkActor({ feats: [drifted] }).actor)).toBeNull();
    expect(arcaneShroudFeat(mkActor({ feats: [] }).actor)).toBeNull();
    expect(arcaneShroudFeat(mkActor({ feats: [feat(["fleet-step"], { slug: "another-feat" })] }).actor)).toBeNull(); // same text, other slug
  });
  it("reads the Array flag via getFlag or via flags, in the fixed order, filtered and deduplicated", () => {
    expect(arcaneShroudChoices(feat(["resist-energy", "false-vitality", "false-vitality", "bogus", 4, "invisibility"]))).toEqual(["false-vitality", "invisibility", "resist-energy"]);
    const viaFlags = feat(["fleet-step"], { getFlag: undefined });
    expect(arcaneShroudChoices(viaFlags)).toEqual(["fleet-step"]);
    expect(arcaneShroudChoices(feat(SLUGS))).toEqual(SLUGS);
  });
  it("an absent, non-Array, or empty (after filtering) flag is []", () => {
    expect(arcaneShroudChoices(feat(undefined))).toEqual([]);
    expect(arcaneShroudChoices(feat("fleet-step"))).toEqual([]);
    expect(arcaneShroudChoices(feat({ 0: "fleet-step" }))).toEqual([]);
    expect(arcaneShroudChoices(feat(["nope"]))).toEqual([]);
    expect(arcaneShroudChoices(null)).toEqual([]);
  });
});

describe("arcaneShroudRank (#2240)", () => {
  it("False Vitality and Resist Energy are 4th rank from level 18, 2nd below; the others stay 2nd", () => {
    expect(arcaneShroudRank("false-vitality", 18)).toBe(4);
    expect(arcaneShroudRank("false-vitality", 17)).toBe(2);
    expect(arcaneShroudRank("resist-energy", 20)).toBe(4);
    expect(arcaneShroudRank("resist-energy", 14)).toBe(2);
    for (const s of ["fleet-step", "invisibility", "mountain-resilience", "see-the-unseen"]) expect(arcaneShroudRank(s, 20)).toBe(2);
  });
});

describe("buildArcaneShroudEffect (#2240)", () => {
  const src = (slug) => ({ ...effectDoc(slug).toObject(), flags: {} });
  it("a compendium effect gets the rank, the one-round turn-end duration, and the arcaneShroud flag", () => {
    const out = buildArcaneShroudEffect({ slug: "false-vitality", level: 18, source: src("false-vitality") });
    expect(out.system.level.value).toBe(4);
    expect(out.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
    expect(out.flags[MOD]).toMatchObject({ arcaneShroud: true, arcaneShroudSpell: "false-vitality" });
    expect(buildArcaneShroudEffect({ slug: "false-vitality", level: 17, source: src("false-vitality") }).system.level.value).toBe(2);
  });
  it("Resist Energy has its ChoiceSet pre-answered (energy defaults to fire)", () => {
    expect(buildArcaneShroudEffect({ slug: "resist-energy", level: 14, energy: "cold", source: src("resist-energy") }).flags.pf2e.rulesSelections.resistEnergyType).toBe("cold");
    expect(buildArcaneShroudEffect({ slug: "resist-energy", level: 14, source: src("resist-energy") }).flags.pf2e.rulesSelections.resistEnergyType).toBe("fire");
    expect(buildArcaneShroudEffect({ slug: "resist-energy", level: 14, energy: "force", source: src("resist-energy") }).flags.pf2e.rulesSelections.resistEnergyType).toBe("fire");
  });
  it("Invisibility is hand-built: an in-memory invisible GrantItem, both flags, the same duration", () => {
    const out = buildArcaneShroudEffect({ slug: "invisibility", level: 14 });
    expect(out.name).toBe("Effect: Arcane Shroud (Invisibility)");
    expect(out.type).toBe("effect");
    expect(out.system.rules).toEqual([expect.objectContaining({ key: "GrantItem", inMemoryOnly: true, uuid: expect.stringMatching(/^Compendium\.pf2e\.conditionitems\./) })]);
    expect(out.flags[MOD]).toMatchObject({ arcaneShroud: true, arcaneShroudInvisibility: true, agentSelfEffect: true });
    expect(out.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
  });
});

describe("applyArcaneShroudAftereffect (#2240)", () => {
  it("applies exactly the first flagged, not-active spell in the fixed order and says so", async () => {
    const w = mkActor();
    const r = await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    expect(r.applied).toBe(true);
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(shroudsOn(w.items).map((i) => i.flags[MOD].arcaneShroudSpell)).toEqual(["false-vitality"]);
    expect(r.text).toMatch(/False Vitality.*2nd rank.*end of Magus's next turn/);
  });
  it("level 18 False Vitality is rank 4; the card says 4th", async () => {
    const w = mkActor({ level: 18 });
    const r = await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    expect(shroudsOn(w.items)[0].system.level.value).toBe(4);
    expect(r.text).toMatch(/4th rank/);
  });
  it("another stance, no feat, a drifted text, no flag and an empty flag apply nothing; the empty case says why", async () => {
    const w = mkActor();
    expect((await applyArcaneShroudAftereffect(combatant(w.actor), { ...stanceItem, slug: "rage" }, mkDeps())).applied).toBe(false);
    expect((await applyArcaneShroudAftereffect(combatant(mkActor({ feats: [] }).actor), stanceItem, mkDeps())).applied).toBe(false);
    const none = mkActor({ feats: [feat(undefined)] });
    const r = await applyArcaneShroudAftereffect(combatant(none.actor), stanceItem, mkDeps());
    expect(r).toMatchObject({ applied: false, note: "Arcane Shroud: no choices flagged" });
    expect(none.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("Resist Energy chosen has its energy type answered and no prompt", async () => {
    const w = mkActor({ feats: [feat(["resist-energy"])] });
    await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    expect(shroudsOn(w.items)[0].flags.pf2e.rulesSelections.resistEnergyType).toBe("fire");
  });
  it("Invisibility chosen builds the hand-made effect without a compendium lookup", async () => {
    const w = mkActor({ feats: [feat(["invisibility"])] });
    const deps = mkDeps();
    await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, deps);
    expect(shroudsOn(w.items)[0].flags[MOD].arcaneShroudInvisibility).toBe(true);
    expect(deps.fromUuid).not.toHaveBeenCalled();
  });
  it("a second entry replaces the earlier Shroud effect rather than stacking", async () => {
    const w = mkActor();
    await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    expect(shroudsOn(w.items)).toHaveLength(1);
  });
  it("picks the next flagged spell when the first is still active elsewhere (not stacking two spells)", async () => {
    const w = mkActor({ effects: [{ id: "e9", type: "effect", name: "Spell Effect: False Vitality", slug: "spell-effect-false-vitality", flags: {} }] });
    await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    expect(shroudsOn(w.items).map((i) => i.flags[MOD].arcaneShroudSpell)).toEqual(["invisibility"]);
  });
  it("a failing creation is logged, returns not applied, never throws", async () => {
    const w = mkActor();
    w.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    const r = await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps());
    expect(r.applied).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });
  it("an unresolvable compendium effect applies nothing", async () => {
    const w = mkActor({ feats: [feat(["fleet-step"])] });
    const r = await applyArcaneShroudAftereffect(combatant(w.actor), stanceItem, mkDeps({ fromUuid: vi.fn(async () => null) }));
    expect(r.applied).toBe(false);
  });
});

describe("ending early (#2240)", () => {
  const shroud = (id, inv = false) => ({ id, type: "effect", name: "x", flags: { [MOD]: { arcaneShroud: true, ...(inv ? { arcaneShroudInvisibility: true } : {}) } } });
  it("with the stance gone every Shroud effect ends; with it present they stay; unreadable effects leave them", () => {
    const gone = mkActor({ stance: false, effects: [shroud("s1"), shroud("s2", true), { id: "o", type: "effect", name: "other", flags: {} }] });
    expect(shroudEffectsToEnd(gone.actor, { stance: true })).toEqual(["s1", "s2"]);
    const kept = mkActor({ stance: true, effects: [shroud("s1")] });
    expect(shroudEffectsToEnd(kept.actor, { stance: true })).toEqual([]);
    expect(shroudEffectsToEnd({ itemTypes: {} }, { stance: true })).toEqual([]);
  });
  it("a hostile action ends only the Invisibility effect", () => {
    const w = mkActor({ effects: [shroud("s1"), shroud("s2", true)] });
    expect(shroudEffectsToEnd(w.actor, { hostile: true })).toEqual(["s2"]);
  });
  it("endArcaneShroudEffects deletes them, returns the count and never throws", async () => {
    const w = mkActor({ stance: false, effects: [shroud("s1"), shroud("s2", true)] });
    expect(await endArcaneShroudEffects(w.actor, { stance: true })).toBe(2);
    expect(shroudsOn(w.items)).toHaveLength(0);
    const bad = mkActor({ stance: false, effects: [shroud("s1")] });
    bad.actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    expect(await endArcaneShroudEffects(bad.actor, { stance: true })).toBe(0);
    expect(console.error).toHaveBeenCalled();
  });
});
