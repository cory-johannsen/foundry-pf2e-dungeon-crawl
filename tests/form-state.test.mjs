import { describe, it, expect, vi } from "vitest";
import { currentForm, enterForm, leaveForm, formRequirementHolds, formRestrictsStrike, formEffectId } from "../scripts/form-state.mjs";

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
