import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { findBestiaryEntry, linkedEffectSourceOf, effectIsLinked } from "../scripts/linked-effect.mjs";
import { createLinkedEffectOnSelf } from "../scripts/dungeon-combat.mjs";
import { runProseStep } from "../scripts/npc-prose-execute.mjs";

// #2343: id-style linked-effect uuids (Compendium.pf2e.bestiary-effects.Item.<16-char id>) must resolve
// the pack entry by _id, and a name must still work (rider/params/wound effects pass names).
const PREFIX = "Compendium.pf2e.bestiary-effects.Item.";
const TENDRILS_ID = "ddfrT7Q9Qe2IzKRB";
const REVERT_ID = "SA5f54t1dVah5fJm";
const ENTRIES = [
  { _id: "aaaaaaaaaaaaaaaa", name: "Effect: Other", type: "effect" },
  { _id: TENDRILS_ID, name: "Effect: Grasping Tendrils", type: "effect" },
  { _id: REVERT_ID, name: "Effect: Revert Form", type: "effect" },
];

// Live shape: pack.getIndex() is a foundry Collection (a Map whose iterator yields VALUES); the compendium shape
// used by older tests is a plain array. Both are exercised.
class FoundryCollection extends Map {
  constructor(entries) { super(entries.map((e) => [e._id, e])); }
  [Symbol.iterator]() { return this.values(); }
}
const indexShapes = { collection: () => new FoundryCollection(ENTRIES), array: () => [...ENTRIES] };

describe("findBestiaryEntry", () => {
  for (const [shape, make] of Object.entries(indexShapes)) {
    it(`finds by 16-char id (${shape} index)`, () => {
      expect(findBestiaryEntry(make(), TENDRILS_ID)?._id).toBe(TENDRILS_ID);
    });
    it(`finds by name (${shape} index)`, () => {
      expect(findBestiaryEntry(make(), "Effect: Revert Form")?._id).toBe(REVERT_ID);
    });
    it(`finds by full uuid (${shape} index)`, () => {
      expect(findBestiaryEntry(make(), PREFIX + REVERT_ID)?._id).toBe(REVERT_ID);
    });
    it(`returns null for an unknown id and name (${shape} index)`, () => {
      expect(findBestiaryEntry(make(), "zzzzzzzzzzzzzzzz")).toBeNull();
      expect(findBestiaryEntry(make(), "Effect: Nope")).toBeNull();
    });
  }
  it("a name that is not 16 characters never matches an _id; a missing index is null", () => {
    expect(findBestiaryEntry(undefined, TENDRILS_ID)).toBeNull();
    expect(findBestiaryEntry([{ _id: "short", name: "x" }], "short")).toBeNull();
  });
});

describe("linkedEffectSourceOf / effectIsLinked", () => {
  const uuid = PREFIX + TENDRILS_ID;
  const live = (over) => ({ name: "Effect: Grasping Tendrils", _stats: { compendiumSource: uuid }, flags: {}, ...over });
  it("reads sourceId, _stats.compendiumSource and flags.core.sourceId in that order", () => {
    expect(linkedEffectSourceOf({ sourceId: "A", _stats: { compendiumSource: "B" } })).toBe("A");
    expect(linkedEffectSourceOf({ _stats: { compendiumSource: "B" }, flags: { core: { sourceId: "C" } } })).toBe("B");
    expect(linkedEffectSourceOf({ flags: { core: { sourceId: "C" } } })).toBe("C");
    expect(linkedEffectSourceOf({})).toBeNull();
  });
  it("matches by source uuid, or by the pack name", () => {
    expect(effectIsLinked(live(), uuid, "Effect: Grasping Tendrils")).toBe(true);
    expect(effectIsLinked(live({ _stats: {}, name: "Effect: Grasping Tendrils" }), uuid, "Effect: Grasping Tendrils")).toBe(true); // name only
    expect(effectIsLinked(live({ name: "Renamed" }), uuid, "Effect: Grasping Tendrils")).toBe(true); // source only
    expect(effectIsLinked(live({ _stats: {}, name: "Effect: Other" }), uuid, "Effect: Grasping Tendrils")).toBe(false);
    expect(effectIsLinked(live({ _stats: {}, name: "Effect: Other" }), uuid, null)).toBe(false);
  });
});

// ---- the real createLinkedEffect / applyBestiaryEffect path -------------------------------------------------------
function world({ indexShape = "collection" } = {}) {
  const effects = [];
  const docFor = (e) => ({
    id: e._id,
    toObject: () => ({ _id: e._id, name: e.name, type: "effect", system: { rules: [], description: { value: "" } }, flags: {}, _stats: { compendiumSource: null } }),
  });
  const pack = { getIndex: vi.fn(async () => indexShapes[indexShape]()), getDocument: vi.fn(async (id) => docFor(ENTRIES.find((e) => e._id === id))) };
  globalThis.game = { packs: { get: (id) => (id === "pf2e.bestiary-effects" ? pack : undefined) }, settings: { get: vi.fn(() => true) } };
  globalThis.foundry = { utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
  const actor = {
    uuid: "Actor.akata",
    get itemTypes() { return { effect: effects }; },
    createEmbeddedDocuments: vi.fn(async (_t, [src]) => {
      const eff = { id: `e${effects.length + 1}`, name: src.name, type: "effect", _stats: src._stats, flags: src.flags, delete: vi.fn(async () => { effects.splice(effects.indexOf(eff), 1); }) };
      effects.push(eff);
      return [eff];
    }),
  };
  const token = { uuid: "Scene.s.Token.t" };
  const combatant = { id: "cb1", actor, token };
  return { effects, actor, combatant, pack };
}

describe("createLinkedEffectOnSelf (live createLinkedEffect)", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { delete globalThis.game; delete globalThis.foundry; vi.restoreAllMocks(); });

  for (const indexShape of ["collection", "array"]) {
    it(`creates the effect from an id-style uuid (${indexShape} index)`, async () => {
      const w = world({ indexShape });
      expect(await createLinkedEffectOnSelf(w.combatant, { uuid: "Item.x" }, PREFIX + TENDRILS_ID)).toBe(true);
      expect(w.effects.map((e) => e.name)).toEqual(["Effect: Grasping Tendrils"]);
      expect(w.effects[0]._stats.compendiumSource).toBe(PREFIX + TENDRILS_ID);
      expect(w.effects[0].flags["pf2e-dungeon-crawl"].agentSelfEffect).toBe(true);
    });
  }
  it("returns false (no throw) for an id that is not in the pack", async () => {
    const w = world();
    expect(await createLinkedEffectOnSelf(w.combatant, null, PREFIX + "zzzzzzzzzzzzzzzz")).toBe(false);
    expect(w.effects).toEqual([]);
  });
});

// ---- the two table rows, through the real executor + real createLinkedEffect ---------------------------------------
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const stepsOf = (re) => table.flatMap((e) => (e.steps ?? []).filter((s) => ["grantLinkedEffect", "selfEffect"].includes(s.op) && re.test(s.uuid)).map((s) => ({ key: e.key, step: s })));

describe("table rows reach createLinkedEffect with an id", () => {
  it("only Revert Form and Grasping Tendrils use the effect ops; Direct Halo and Conductive Downpour uuids are zone effects", () => {
    const all = stepsOf(/./);
    expect(all.map((x) => x.step.uuid).sort()).toEqual([PREFIX + REVERT_ID, PREFIX + TENDRILS_ID].sort());
    const others = ["tgF8r8uXyw3IFWBp", "5Todv39Zj63IyQCZ"];
    for (const id of others) expect(all.some((x) => x.step.uuid.endsWith(id))).toBe(false);
  });
});

describe("executing the effect steps through the real path", () => {
  afterEach(() => { delete globalThis.game; delete globalThis.foundry; vi.restoreAllMocks(); });
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

  it("Grasping Tendrils selfEffect (replaceExisting): a recast leaves ONE effect", async () => {
    const w = world();
    const step = stepsOf(new RegExp(TENDRILS_ID))[0].step;
    const ctx = () => ({ combat: {}, combatant: w.combatant, item: { name: "Grasping Tendrils" }, entry: { key: "k" }, deps: { createLinkedEffect: createLinkedEffectOnSelf }, report: { applied: [], notes: [] } });
    await runProseStep(step, ctx());
    await runProseStep(step, ctx());
    expect(w.effects.map((e) => e.name)).toEqual(["Effect: Grasping Tendrils"]);
  });
  it("replaceExisting also removes an older effect that has no source stamp, matched by the pack name (linkedEffectName dep)", async () => {
    const w = world();
    const old = { id: "old", name: "Effect: Grasping Tendrils", type: "effect", flags: {}, delete: vi.fn(async () => { w.effects.splice(w.effects.indexOf(old), 1); }) };
    w.effects.push(old);
    const step = stepsOf(new RegExp(TENDRILS_ID))[0].step;
    const deps = { createLinkedEffect: createLinkedEffectOnSelf, linkedEffectName: async () => "Effect: Grasping Tendrils" };
    await runProseStep(step, { combat: {}, combatant: w.combatant, item: { name: "Grasping Tendrils" }, entry: { key: "k" }, deps, report: { applied: [], notes: [] } });
    expect(old.delete).toHaveBeenCalled();
    expect(w.effects.map((e) => e.id)).toEqual(["e1"]);
  });
  it("Revert Form grantLinkedEffect creates its effect", async () => {
    const w = world();
    const step = stepsOf(new RegExp(REVERT_ID))[0].step;
    const ctx = { combat: {}, combatant: w.combatant, item: { name: "Revert Form" }, entry: { key: "k" }, deps: { createLinkedEffect: createLinkedEffectOnSelf }, report: { applied: [], notes: [] } };
    await runProseStep(step, ctx);
    expect(w.effects.map((e) => e.name)).toEqual(["Effect: Revert Form"]);
  });
});
