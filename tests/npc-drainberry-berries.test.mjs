import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyDrainVariant } from "../scripts/npc-drain-variants-apply.mjs";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { validateOwnStateTable, setOwnStateTable } from "../scripts/npc-own-state.mjs";
import { readCounter } from "../scripts/npc-heal-records.mjs";
import { drainRiderDeps } from "../scripts/drain-blood-riders.mjs";
import { actorOf, packItem, pack } from "./helpers/drain-riders-world.mjs";

// #2746: the Drainberry Bush's Drain Blood grows one blood-berry cluster per creature it actually damages.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const entry = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries.find((e) => e.ability === "drainberryDrain");
const OWN = validateOwnStateTable(load("data/npc-own-state-abilities.json")).entries;
const DAY = 86400;
const mk = (id) => ({ id, name: id, actor: { id, name: id, system: { attributes: { hp: { value: 60, max: 60, temp: 0 } } }, drained: 0 } });

function makeDeps({ outcomes = {}, dealt = 14, held = [], grow } = {}) {
  const deps = {
    rollSaveFor: vi.fn(async (v) => ({ outcome: outcomes[v.id] ?? "failure" })),
    rollDamage: vi.fn(async (formula, type) => ({ formula, type, total: 14 })),
    applyDamage: vi.fn(async (_r, v) => ({ dealt: typeof dealt === "function" ? dealt(v.id) : dealt })),
    conditionValue: (a) => a.drained, applyCondition: vi.fn(async (v, _s, value) => { v.actor.drained = value; return true; }),
    heldTargets: () => held, growBerries: grow ?? vi.fn(async (n) => n), liveBerries: vi.fn(() => 5),
  };
  return deps;
}
const go = (d, held) => applyDrainVariant({ combatant: mk("bush"), item: { name: "Drain Blood" }, entry, target: held[0] }, d);

describe("the executor wires growBerries", () => {
  it("two damaged creatures and one that saved: 2 clusters, a card line naming the count, no berries GM note", async () => {
    const held = ["a", "b", "c"].map(mk);
    const d = makeDeps({ outcomes: { c: "success" }, held });
    const r = await go(d, held);
    expect(d.growBerries).toHaveBeenCalledTimes(1);
    expect(d.growBerries).toHaveBeenCalledWith(2);
    expect(r.text).toMatch(/Blood berries: \+2 \(now 5 live clusters\)/);
    expect(r.gmNote ?? "").not.toMatch(/berries/);
  });
  it("a creature whose damage is fully resisted (dealt 0) adds none; nothing damaged calls nothing", async () => {
    const held = ["a", "b"].map(mk);
    const d = makeDeps({ held, dealt: (id) => (id === "a" ? 0 : 14) });
    await go(d, held);
    expect(d.growBerries).toHaveBeenCalledWith(1);
    const none = makeDeps({ held, outcomes: { a: "success", b: "success" } });
    const r = await go(none, held);
    expect(none.growBerries).not.toHaveBeenCalled();
    expect(r.text).not.toMatch(/Blood berries/);
  });
  it("a throwing or zero grow is a GM note with the damage standing", async () => {
    for (const grow of [vi.fn(async () => { throw new Error("boom"); }), vi.fn(async () => 0)]) {
      const held = [mk("a")];
      const r = await go(makeDeps({ held, grow }), held);
      expect(held[0].actor.drained).toBe(1);
      expect(r.gmNote).toMatch(/blood berries/i);
      expect(r.gmNote).toMatch(/1 creature/);
    }
  });
});

describe.runIf(pack.ok)("drainRiderDeps.growBerries on a live-shaped bush with the real Blood Berries item", () => {
  const berries = () => ({ ...packItem("Drainberry Bush", "Blood Berries"), id: "bb", uuid: "Actor.b.Item.bb" });
  beforeEach(() => { setOwnStateTable(OWN); globalThis.game = { time: { worldTime: 1000 } }; });
  const bushActor = (flags = null) => {
    const a = actorOf("bush", { items: [berries()] });
    if (flags) a.flags.healCounters = flags;
    return a;
  };
  const deps = (a, roll = async () => 5) => drainRiderDeps({ combatant: { id: "c1", name: "Bush", actor: a }, rollTotal: roll });
  it("the first grow rolls the initial 1d6+3 first (stub roll 5), then adds the new clusters, each expiring a day on", async () => {
    const a = bushActor();
    const added = await deps(a).growBerries(2);
    expect(added).toBe(2);
    expect(a.flags.healCounters["blood-berries"]).toEqual(Array(7).fill(1000 + DAY));
    expect(readCounter(a, "blood-berries", 1000)).toBe(7);
    expect(deps(a).liveBerries()).toBe(7);
  });
  it("expired clusters are dropped, live ones kept, and no new roll once the counter exists", async () => {
    const a = bushActor({ "blood-berries": [500, 5000] });
    const roll = vi.fn(async () => 9);
    await deps(a, roll).growBerries(1);
    expect(roll).not.toHaveBeenCalled();
    expect(a.flags.healCounters["blood-berries"]).toEqual([5000, 1000 + DAY]);
  });
  it("a bush whose Blood Berries text drifted rolls nothing for the initial clusters but still grows the new ones", async () => {
    const a = actorOf("bush", { items: [{ ...berries(), system: { ...berries().system, description: { value: "<p>changed</p>" } } }] });
    const roll = vi.fn(async () => 9);
    expect(await deps(a, roll).growBerries(1)).toBe(1);
    expect(roll).not.toHaveBeenCalled();
    expect(a.flags.healCounters["blood-berries"]).toEqual([1000 + DAY]);
  });
});
