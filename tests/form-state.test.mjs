import { describe, it, expect, vi } from "vitest";
import { currentForm, enterForm, leaveForm, formRequirementHolds, formRestrictsStrike, formEffectId, formOnlyFly, formSharesSpaces, formGiggles } from "../scripts/form-state.mjs";

// #1077: the module's record of an actor's current (assumed) form.
function makeActor({ effects = ["fx1"], flags = {} } = {}) {
  const store = { ...flags };
  const items = new Map(effects.map((id) => [id, { id }]));
  const actor = {
    uuid: "Actor.a1",
    items,
    getFlag: (_ns, key) => store[key],
    setFlag: vi.fn(async (_ns, key, value) => { store[key] = value; }),
    unsetFlag: vi.fn(async (_ns, key) => { delete store[key]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) items.delete(id); }),
  };
  return { actor, store, items };
}
const record = (over = {}) => ({
  slug: "dust-form", name: "Crystalline Dust Form", source: "Crystalline Dust Form", entryKey: "k", effectUuid: "Actor.a1.Item.fx1",
  enteredAtWorldTime: 0, expiresAtWorldTime: null, dismissCost: 1, restricts: ["melee-attack", "ranged-attack"], ...over,
});

describe("form-state (#1077)", () => {
  it("reads the effect id off the record's uuid", () => {
    expect(formEffectId(record())).toBe("fx1");
    expect(formEffectId({ effectUuid: "Actor.a1.Item.zz9" })).toBe("zz9");
    expect(formEffectId({})).toBeNull();
  });

  it("enters a form, reads it back, and leaves it (effect removed, flag cleared, idempotent)", async () => {
    const { actor, store, items } = makeActor();
    expect(currentForm(actor)).toBeNull();
    await enterForm(actor, record());
    expect(currentForm(actor)).toMatchObject({ slug: "dust-form" });
    const removed = await leaveForm(actor, { reason: "dismiss" });
    expect(removed).toMatchObject({ slug: "dust-form" });
    expect(items.has("fx1")).toBe(false);
    expect(store.form).toBeUndefined();
    expect(currentForm(actor)).toBeNull();
    expect(await leaveForm(actor)).toBeNull();
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("a record whose effect item is gone reads as not in form and is cleaned", async () => {
    const { actor, store } = makeActor({ effects: [], flags: { form: record() } });
    expect(currentForm(actor)).toBeNull();
    await Promise.resolve();
    expect(store.form).toBeUndefined();
    expect(formRequirementHolds("inForm", actor)).toBe(false);
  });

  it("entering a second form removes the first effect and never stacks two", async () => {
    const { actor, items } = makeActor({ effects: ["fx1", "fx2"] });
    await enterForm(actor, record());
    const previous = await enterForm(actor, record({ slug: "humanoid-form", name: "Humanoid", effectUuid: "Actor.a1.Item.fx2", restricts: [] }));
    expect(previous).toMatchObject({ slug: "dust-form" });
    expect(items.has("fx1")).toBe(false);
    expect(items.has("fx2")).toBe(true);
    expect(currentForm(actor)).toMatchObject({ slug: "humanoid-form" });
  });

  it("evaluates inForm, inForm:<slug> and notInForm", async () => {
    const { actor } = makeActor();
    expect(formRequirementHolds("inForm", actor)).toBe(false);
    expect(formRequirementHolds("notInForm", actor)).toBe(true);
    await enterForm(actor, record());
    expect(formRequirementHolds("inForm", actor)).toBe(true);
    expect(formRequirementHolds("inForm:dust-form", actor)).toBe(true);
    expect(formRequirementHolds("inForm:other", actor)).toBe(false);
    expect(formRequirementHolds("notInForm", actor)).toBe(false);
    expect(formRequirementHolds("hasCondition:x", actor)).toBe(false);
  });

  it("restricts Strikes by action kind", async () => {
    const { actor, items } = makeActor();
    const melee = { type: "strike", item: { system: { range: null, traits: { value: [] } } } };
    const ranged = { type: "strike", item: { system: { range: { increment: 30 }, traits: { value: [] } } } };
    const thrown = { type: "strike", item: { system: { range: null, traits: { value: ["range-increment-20"] } } } };
    expect(formRestrictsStrike(actor, melee)).toBe(false);
    await enterForm(actor, record({ restricts: ["melee-attack"] }));
    expect(formRestrictsStrike(actor, melee)).toBe(true);
    expect(formRestrictsStrike(actor, ranged)).toBe(false);
    expect(formRestrictsStrike(actor, thrown)).toBe(false);
    await leaveForm(actor);
    items.set("fx2", { id: "fx2" });
    await enterForm(actor, record({ effectUuid: "Actor.a1.Item.fx2", restricts: ["melee-attack", "ranged-attack"] }));
    expect(formRestrictsStrike(actor, ranged)).toBe(true);
    expect(formRestrictsStrike(actor, { type: "spell" })).toBe(false);
  });
});

// #1972: Cloud of Giggles' record fields and the token footprint a form restores.
describe("form-state cloud flags (#1972)", () => {
  const cloud = (over = {}) => record({ slug: "cloud-of-giggles", onlyFly: true, shareSpaces: true, giggles: { dc: 41 }, originalFootprint: { gw: 2, gh: 2 }, ...over });

  it("the readers return the record's flags; an older record without them reads false/null", async () => {
    const { actor } = makeActor();
    expect([formOnlyFly(actor), formSharesSpaces(actor), formGiggles(actor)]).toEqual([false, false, null]);
    await enterForm(actor, cloud());
    expect([formOnlyFly(actor), formSharesSpaces(actor), formGiggles(actor)]).toEqual([true, true, { dc: 41 }]);
    await enterForm(actor, record());
    expect([formOnlyFly(actor), formSharesSpaces(actor), formGiggles(actor)]).toEqual([false, false, null]);
  });

  it("a malformed giggles field reads as null", () => {
    for (const giggles of [{}, { dc: "41" }, 41, null]) {
      const { actor } = makeActor({ flags: { form: cloud({ giggles }) } });
      expect(formGiggles(actor)).toBeNull();
    }
  });

  it("leaving the form puts a synthetic (unlinked) token back to its original footprint", async () => {
    const { actor } = makeActor();
    actor.token = { width: 3, height: 3, update: vi.fn(async () => {}) };
    await enterForm(actor, cloud());
    await leaveForm(actor, { reason: "dismiss" });
    expect(actor.token.update).toHaveBeenCalledWith({ width: 2, height: 2 });
  });

  it("leaving the form puts a linked actor's active token back (getActiveTokens(true, true) documents)", async () => {
    const { actor } = makeActor();
    const doc = { width: 3, height: 3, update: vi.fn(async () => {}) };
    actor.getActiveTokens = vi.fn(() => [doc]);
    await enterForm(actor, cloud());
    await leaveForm(actor);
    expect(actor.getActiveTokens).toHaveBeenCalledWith(true, true);
    expect(doc.update).toHaveBeenCalledWith({ width: 2, height: 2 });
  });

  it("a token already at its original size, a record without a footprint, or a failing update never blocks leaving", async () => {
    const same = makeActor();
    same.actor.token = { width: 2, height: 2, update: vi.fn() };
    await enterForm(same.actor, cloud());
    await leaveForm(same.actor);
    expect(same.actor.token.update).not.toHaveBeenCalled();

    const none = makeActor();
    none.actor.token = { width: 3, height: 3, update: vi.fn() };
    await enterForm(none.actor, record());
    await leaveForm(none.actor);
    expect(none.actor.token.update).not.toHaveBeenCalled();

    const boom = makeActor();
    boom.actor.token = { width: 3, height: 3, update: vi.fn(async () => { throw new Error("x"); }) };
    await enterForm(boom.actor, cloud());
    await expect(leaveForm(boom.actor)).resolves.toMatchObject({ slug: "cloud-of-giggles" });
    expect(boom.store.form).toBeUndefined();
  });
});
