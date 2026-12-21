import { describe, it, expect, vi } from "vitest";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import {
  MODULE_ID, UNTIL_HEALED_FLAG, HP_BEFORE_OPTION, untilHealedEffect, untilHealedOn, alreadyDrainedBy, applyUntilHealed, stashHp, handleHpRise,
} from "../scripts/until-healed.mjs";

// #2730 Task 1: the until-healed effect for any condition (Gnaw's Clumsy 1); Drained keeps its exact #2367 shape.
const SRC = { actorId: "berg", tokenId: "tokB", name: "Bergworm" };
const OTHER = { actorId: "berg2", tokenId: "tokC", name: "Bergworm Tyrant" };
const gm = { isActiveGm: () => true };

/** The live shape: hp { value, max, temp }, `items` a Collection stand-in, `itemTypes.effect` an array; or the compendium shape (no itemTypes). */
class LiveCollection { constructor(items) { this.items = items; } [Symbol.iterator]() { return this.items[Symbol.iterator](); } get size() { return this.items.length; } }
function actorOf({ hp = 20, max = 40, temp = 0, effects = [], live = true } = {}) {
  const actor = {
    id: "v1", name: "Hero", system: { attributes: { hp: { value: hp, max, temp } } },
    ...(live ? { itemTypes: { effect: effects } } : {}), items: new LiveCollection(effects),
    created: [], deleted: [],
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => { actor.created.push(...srcs); const made = srcs.map((s, i) => ({ id: `n${actor.created.length}${i}`, type: "effect", ...s })); effects.push(...made); return made; }), // #3489: pf2e resolves the created documents (the create funnel treats [] / nothing as a drop)
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.deleted.push(...ids); }),
  };
  return actor;
}
const flaggedEffect = (id, source, conditionSlug, value = 1) => ({ id, type: "effect", flags: { [MODULE_ID]: { [UNTIL_HEALED_FLAG]: { sourceActorId: source.actorId, sourceTokenId: source.tokenId, conditionSlug, value } } } });

describe("untilHealedEffect for a condition other than Drained", () => {
  it("Clumsy 1: flagged with the slug and value, a Clumsy GrantItem with the badge value, no duration", () => {
    const e = untilHealedEffect({ source: SRC, value: 1, conditionSlug: "clumsy" });
    expect(e.type).toBe("effect");
    expect(e.name).toBe("Effect: Clumsy until healed (Bergworm)");
    expect(e.system.slug).toBe("effect-clumsy-until-healed");
    expect(e.system.description.value).toMatch(/Clumsy 1 until it receives healing/);
    expect(e.flags[MODULE_ID][UNTIL_HEALED_FLAG]).toEqual({ sourceActorId: "berg", sourceTokenId: "tokB", conditionSlug: "clumsy", value: 1 });
    expect(e.system.duration).toEqual({ value: -1, unit: "unlimited", sustained: false, expiry: null });
    expect(e.system.rules).toEqual([{ key: "GrantItem", uuid: conditionItemUuid("clumsy"), inMemoryOnly: true, alterations: [{ mode: "override", property: "badge-value", value: 1 }] }]);
  });
  it("the Drained effect is byte-identical to the #2367 source (the default and an explicit slug)", () => {
    const stored = {
      name: "Effect: Drained until healed (Giant Mosquito)", type: "effect", img: "icons/svg/downgrade.svg",
      system: {
        slug: "effect-drained-until-healed",
        description: { value: "<p>Drained 2 until it receives healing of any kind or amount (Giant Mosquito's Blood Drain).</p>" },
        duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
        rules: [{ key: "GrantItem", uuid: conditionItemUuid("drained"), inMemoryOnly: true, alterations: [{ mode: "override", property: "badge-value", value: 2 }] }],
      },
      flags: { [MODULE_ID]: { [UNTIL_HEALED_FLAG]: { sourceActorId: "mosq", sourceTokenId: "tokM", conditionSlug: "drained", value: 2 } } },
    };
    const src = { actorId: "mosq", tokenId: "tokM", name: "Giant Mosquito" };
    expect(untilHealedEffect({ source: src, value: 2 })).toEqual(stored);
    expect(untilHealedEffect({ source: src, value: 2, conditionSlug: "drained" })).toEqual(stored);
  });
});

describe("applyUntilHealed with a condition slug", () => {
  it.each([["live", true], ["compendium", false]])("Clumsy twice from one source is 'present' (%s shape)", async (_n, live) => {
    const actor = actorOf({ live });
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1, conditionSlug: "clumsy" })).toBe("applied");
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1, conditionSlug: "clumsy" })).toBe("present");
    expect(actor.created).toHaveLength(1);
  });
  it("Clumsy and Drained from the same source coexist", async () => {
    const actor = actorOf();
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1 })).toBe("applied");
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1, conditionSlug: "clumsy" })).toBe("applied");
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1, conditionSlug: "clumsy" })).toBe("present");
    expect(actor.created.map((c) => c.flags[MODULE_ID][UNTIL_HEALED_FLAG].conditionSlug)).toEqual(["drained", "clumsy"]);
  });
  it("a different source's Clumsy does not block", async () => {
    const actor = actorOf({ effects: [flaggedEffect("e1", OTHER, "clumsy")] });
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1, conditionSlug: "clumsy" })).toBe("applied");
  });
  it("untilHealedOn and alreadyDrainedBy filter by the slug (Drained default)", () => {
    const actor = actorOf({ effects: [flaggedEffect("e1", SRC, "clumsy")] });
    expect(untilHealedOn(actor, SRC).map((e) => e.id)).toEqual(["e1"]);
    expect(untilHealedOn(actor, SRC, "clumsy").map((e) => e.id)).toEqual(["e1"]);
    expect(untilHealedOn(actor, SRC, "drained")).toEqual([]);
    expect(alreadyDrainedBy({ actor: { id: "berg" }, tokenId: "tokB", name: "Bergworm" }, { actor })).toBe(false); // Drained, not Clumsy
  });
});

describe("the existing HP-rise hook ends a Clumsy until-healed effect", () => {
  const rise = async (actor, patch, options) => {
    const changes = { system: { attributes: { hp: patch } } };
    const opts = { ...options };
    stashHp(actor, changes, opts);
    Object.assign(actor.system.attributes.hp, patch);
    return handleHpRise({ actor, changes, options: opts, deps: gm });
  };
  it("a rise of 1 removes it", async () => {
    const actor = actorOf({ hp: 10, effects: [flaggedEffect("e1", SRC, "clumsy")] });
    expect(await rise(actor, { value: 11 })).toEqual({ removed: 1 });
    expect(actor.deleted).toEqual(["e1"]);
  });
  it("a temp HP change, a fall and an unchanged HP leave it", async () => {
    const actor = actorOf({ hp: 10, effects: [flaggedEffect("e1", SRC, "clumsy")] });
    expect(await rise(actor, { temp: 8 })).toEqual({ removed: 0 });
    expect(await rise(actor, { value: 5 })).toEqual({ removed: 0 });
    expect(await rise(actor, { value: 5 })).toEqual({ removed: 0 });
    expect(actor.deleted).toEqual([]);
    expect(HP_BEFORE_OPTION).toBeTruthy();
  });
});

describe("alreadyDrainedBy as grabSaveTargets calls it (the table entry as the third argument)", () => {
  it("still means Drained for that source", () => {
    const actor = actorOf({ effects: [flaggedEffect("e1", SRC, "drained")] });
    const combatant = { actor: { id: "berg" }, tokenId: "tokB", name: "Bergworm" };
    expect(alreadyDrainedBy(combatant, { actor }, { ability: "bloodDrain" })).toBe(true);
    expect(alreadyDrainedBy(combatant, { actor })).toBe(true);
    expect(alreadyDrainedBy(combatant, { actor }, "clumsy")).toBe(false);
  });
});
