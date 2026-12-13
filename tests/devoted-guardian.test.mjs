import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  DEVOTED_GUARDIAN, WARD_EFFECT_SLUG, isDevotedGuardian, wardBonus, pickAiWard, buildWardEffect, applyWard, removeWard, wardEffectsOf,
} from "../scripts/devoted-guardian.mjs";

// #2586: Devoted Guardian (pf2e 8.7.2, Champion or Fighter class feat 2). Fixtures: the real feat, buckler and tower shield from the pack
// (tests/fixtures/devoted-guardian-real.json), plus the live shapes: heldShield is a prepared item whose isRaised is a getter, actor.items is
// a Collection (iterable, with .get), effect flags live on the item document, tokens come from scene.tokens (a Collection of token documents).
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/devoted-guardian-real.json", import.meta.url), "utf8"));
const feat = (over = {}) => ({ name: "Devoted Guardian", slug: "devoted-guardian", type: "feat", system: structuredClone(REAL.feat.system), ...over });
// A Foundry Collection is a Map whose iterator yields the values (not [id, value] pairs).
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });
// A prepared shield: a getter on the item, derived from actor.attributes.shield (pf2e ShieldPF2e#isRaised).
const shieldOf = (real, { raised = true, id = "shield1", broken = false, destroyed = false } = {}) => ({
  id, name: real.name, type: "shield", system: structuredClone(real.system),
  get isRaised() { return raised; }, get isBroken() { return broken; }, get isDestroyed() { return destroyed; },
});
const effectItem = (over = {}) => {
  const e = { id: "eff1", type: "effect", slug: WARD_EFFECT_SLUG, system: { slug: WARD_EFFECT_SLUG }, flags: {}, parent: null, delete: vi.fn(), ...over };
  return e;
};
const actorOf = ({ id, name = id, items = [], heldShield = null, ac = 18, hp = 20, created } = {}) => {
  const actor = {
    id, name, heldShield, items: collection(items), system: { attributes: { ac: { value: ac }, hp: { value: hp } } },
    createEmbeddedDocuments: created ?? vi.fn(async (_t, docs) => docs.map((d, i) => ({ ...d, id: `new${i}` }))),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  for (const i of items) i.parent = actor;
  return actor;
};
const flag = (guardianActorId) => ({ [MODULE]: { devotedGuardian: { guardianActorId, guardianTokenId: "tg", shieldId: "shield1" } } });

describe("isDevotedGuardian", () => {
  it("is true for the real pack text (descriptionHash 0c1119de050f2d) and false for a one-word change or another feat", () => {
    expect(DEVOTED_GUARDIAN.descriptionHash).toBe("0c1119de050f2d");
    expect(isDevotedGuardian(feat())).toBe(true);
    const drifted = feat();
    drifted.system.description.value = drifted.system.description.value.replace("adjacent", "nearby");
    expect(isDevotedGuardian(drifted)).toBe(false);
    expect(isDevotedGuardian(feat({ name: "Devoted Gardener" }))).toBe(false);
    expect(isDevotedGuardian(null)).toBe(false);
  });
  it("pins the real pack item: a 1-action feat with the champion and fighter traits and no rule elements", () => {
    expect(REAL.feat.system.actions.value).toBe(1);
    expect(REAL.feat.system.traits.value).toEqual(["champion", "fighter"]);
    expect(REAL.feat.system.rules).toEqual([]);
  });
});

describe("wardBonus", () => {
  it("is 1 for a buckler and 2 for a tower shield (system.baseItem), in the pack and the live shape", () => {
    expect(wardBonus(REAL.buckler)).toBe(1);
    expect(wardBonus(REAL.towerShield)).toBe(2);
    expect(wardBonus(shieldOf(REAL.buckler))).toBe(1);
    expect(wardBonus(shieldOf(REAL.towerShield))).toBe(2);
    expect(wardBonus(null)).toBe(1);
  });
});

describe("pickAiWard", () => {
  const c = (id, over = {}) => ({ id, ally: true, ac: 18, hp: 20, ...over });
  it("ignores enemies and returns null for none", () => {
    expect(pickAiWard([c("e", { ally: false, ac: 5 })])).toBeNull();
    expect(pickAiWard([])).toBeNull();
    expect(pickAiWard(undefined)).toBeNull();
  });
  it("prefers the lowest AC, then the lowest HP, then the id", () => {
    expect(pickAiWard([c("a", { ac: 20 }), c("b", { ac: 16 }), c("e", { ac: 10, ally: false })]).id).toBe("b");
    expect(pickAiWard([c("a", { hp: 9 }), c("b", { hp: 4 })]).id).toBe("b");
    expect(pickAiWard([c("z"), c("m")]).id).toBe("m");
  });
});

describe("buildWardEffect", () => {
  const guardian = { name: "Herman", tokenId: "tg", actor: { id: "g1" } };
  const ward = { name: "Ally", actor: { id: "w1" } };
  it("is a circumstance ac FlatModifier of 1 (buckler) or 2 (tower shield) with unlimited duration, the slug and the guardian flag", () => {
    const e = buildWardEffect({ guardian, ward, shield: shieldOf(REAL.buckler) });
    expect(e.type).toBe("effect");
    expect(e.system.slug).toBe(WARD_EFFECT_SLUG);
    expect(e.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 1 }]);
    expect(e.system.duration).toEqual({ value: -1, unit: "unlimited", expiry: null, sustained: false });
    expect(e.flags[MODULE].devotedGuardian).toEqual({ guardianActorId: "g1", guardianTokenId: "tg", shieldId: "shield1" });
    expect(buildWardEffect({ guardian, ward, shield: shieldOf(REAL.towerShield) }).system.rules[0].value).toBe(2);
  });
  it("does not copy PF2e's own Raise a Shield effect or touch the shield item", () => {
    const shield = shieldOf(REAL.towerShield);
    const before = JSON.stringify(shield.system);
    buildWardEffect({ guardian, ward, shield });
    expect(JSON.stringify(shield.system)).toBe(before);
  });
});

describe("applyWard / removeWard", () => {
  const setup = ({ oldWard = true, raised = true } = {}) => {
    const oldEffect = effectItem({ id: "old", flags: flag("g1") });
    const guardianActor = actorOf({ id: "g1", name: "Herman", heldShield: shieldOf(REAL.towerShield, { raised }) });
    const oldActor = actorOf({ id: "w0", items: oldWard ? [oldEffect] : [] });
    const newActor = actorOf({ id: "w1", name: "Ally" });
    const tokens = collection([
      { id: "tg", actor: guardianActor }, { id: "t0", actor: oldActor }, { id: "t1", actor: newActor },
    ]);
    const scene = { id: "s1", tokens, grid: { size: 100 } };
    const combat = { scene };
    const gc = { id: "cg", name: "Herman", tokenId: "tg", actor: guardianActor };
    const wc = { id: "cw", name: "Ally", tokenId: "t1", actor: newActor };
    return { oldEffect, guardianActor, oldActor, newActor, scene, combat, gc, wc };
  };

  it("wardEffectsOf finds the flagged effects on the scene's actors, one per actor, for one guardian or all", () => {
    const { scene, oldEffect } = setup();
    expect(wardEffectsOf(scene, "g1")).toEqual([oldEffect]);
    expect(wardEffectsOf(scene, "other")).toEqual([]);
    expect(wardEffectsOf(scene)).toEqual([oldEffect]);
  });
  it("applyWard removes the guardian's previous ward effect and creates the new one on the ward actor (one effect per guardian)", async () => {
    const { combat, gc, wc, oldActor, newActor } = setup();
    const post = vi.fn();
    const res = await applyWard(combat, gc, wc, { post });
    expect(res).toEqual({ applied: true, bonus: 2 });
    expect(oldActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old"]);
    expect(newActor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [src]] = newActor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(src.system.rules[0]).toMatchObject({ selector: "ac", type: "circumstance", value: 2 });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/Herman/);
    expect(post.mock.calls[0][0]).toMatch(/Ally/);
    expect(post.mock.calls[0][0]).toMatch(/\+2/);
  });
  it("applyWard refuses a lowered shield, no shield, or the guardian as its own ward, and changes nothing", async () => {
    const lowered = setup({ raised: false });
    expect(await applyWard(lowered.combat, lowered.gc, lowered.wc, { post: vi.fn() })).toMatchObject({ applied: false });
    expect(lowered.oldActor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(lowered.newActor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const s = setup();
    s.guardianActor.heldShield = null;
    expect(await applyWard(s.combat, s.gc, s.wc, { post: vi.fn() })).toMatchObject({ applied: false });
    const self = setup();
    expect(await applyWard(self.combat, self.gc, self.gc, { post: vi.fn() })).toMatchObject({ applied: false });
  });
  it("applyWard never throws: a failing create reports applied false", async () => {
    const { combat, gc, wc, newActor } = setup();
    newActor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    expect(await applyWard(combat, gc, wc, { post: vi.fn() })).toMatchObject({ applied: false });
  });
  it("removeWard deletes the guardian's ward effects and posts the reason once; with none left it does nothing (idempotent)", async () => {
    const { scene, oldActor } = setup();
    const post = vi.fn();
    expect(await removeWard("g1", "the shield was lowered", { scene, post })).toBe(1);
    expect(oldActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old"]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/the shield was lowered/);
    const none = setup({ oldWard: false });
    const post2 = vi.fn();
    expect(await removeWard("g1", "x", { scene: none.scene, post: post2 })).toBe(0);
    expect(post2).not.toHaveBeenCalled();
  });
});
