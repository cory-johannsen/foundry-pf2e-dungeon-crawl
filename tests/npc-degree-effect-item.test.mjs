import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { grantDegreeEffectItem } from "../scripts/npc-degree-effect-item.mjs";

// #2449: a degree's effectItem is a pack effect created on the target as is, flagged module-owned and tracked while its condition lasts.
const MODULE = "pf2e-dungeon-crawl";
const UUID = "Compendium.pf2e.bestiary-effects.Item.8ecPVgMeWDxc4jI4";
const pack = JSON.parse(readFileSync(new URL("./fixtures/effect-funereal-dirge-8.7.2.json", import.meta.url), "utf8"));
const doc = () => ({ toObject: () => structuredClone(pack) });
const degree = { conditions: [{ slug: "frightened", value: 2 }], effectItem: UUID };
function setup({ existing = [], resolve = async () => doc(), createThrows = false } = {}) {
  const created = [];
  const actor = {
    itemTypes: { effect: existing }, // live shape: an Array of effect items
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { if (createThrows) throw new Error("boom"); created.push(...docs); return docs.map((d, i) => ({ id: `new${i}`, ...d })); }),
  };
  const target = { id: "t1", actor };
  const recordExpiry = vi.fn(async () => {});
  return { actor, target, created, recordExpiry, deps: { fromUuid: vi.fn(resolve), recordExpiry }, combat: { id: "c" } };
}
const run = (s, d = degree) => grantDegreeEffectItem({ combat: s.combat, combatant: { id: "w" }, item: { name: "Funereal Dirge" }, target: s.target, degree: d, deps: s.deps });

describe("grantDegreeEffectItem", () => {
  it("creates the pack item as is, flags it and tracks it while Frightened lasts", async () => {
    const s = setup();
    expect(await run(s)).toBe("Effect: Funereal Dirge");
    expect(s.created).toHaveLength(1);
    expect(s.created[0].system.rules).toEqual(pack.system.rules); // no module-written predicate or number
    expect(s.created[0].system.duration).toMatchObject({ unit: "unlimited", value: -1 });
    expect(s.created[0].flags[MODULE]).toMatchObject({ npcAbilityEffectItem: { uuid: UUID, source: "Funereal Dirge" }, endsWithCombat: true });
    expect(s.recordExpiry).toHaveBeenCalledWith(s.combat, { targetId: "t1", effectItemId: "new0", conditionSlug: null, expiry: { whileCondition: "frightened" }, expiresAtWorldTime: null, source: "Funereal Dirge" });
  });
  it("a second grant while the first is in place creates nothing", async () => {
    const s = setup({ existing: [{ flags: { [MODULE]: { npcAbilityEffectItem: { uuid: UUID } } } }] });
    expect(await run(s)).toBe("Effect: Funereal Dirge (already in place)");
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.recordExpiry).not.toHaveBeenCalled();
  });
  it.each([
    ["an unresolved UUID", { resolve: async () => null }],
    ["a throwing fromUuid", { resolve: async () => { throw new Error("x"); } }],
    ["a throwing create", { createThrows: true }],
  ])("%s gives the apply-by-hand phrase and never throws", async (_n, opts) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup(opts);
    expect(await run(s)).toBe("Effect: Funereal Dirge FAILED -- apply by hand");
    expect(s.recordExpiry).not.toHaveBeenCalled();
  });
  it("no effectItem gives null without touching deps", async () => {
    const s = setup();
    expect(await run(s, { conditions: [{ slug: "frightened", value: 1 }] })).toBeNull();
    expect(s.deps.fromUuid).not.toHaveBeenCalled();
  });
});
