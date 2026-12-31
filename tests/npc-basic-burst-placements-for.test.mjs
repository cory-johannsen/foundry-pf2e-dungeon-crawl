// #4483: burstPlacementsFor returns the placements executeBasicBurst would compute for the picked candidate (same row, mode and choice resolution, same placementsFor), null for a stale mode or a cone.
// Fixtures as tests/npc-basic-burst-execute.test.mjs: the reviewed Sacred Salvo row, a troop user (ONE combatant, `tokens` = its segments), a fake core with a distance-based computeAreaPlacements.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { validateBasicBurstTable, setBasicBurstTable } from "../scripts/npc-basic-burst.mjs";
import { basicBurstEntries, burstPlacementsFor } from "../scripts/npc-basic-burst-execute.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateBasicBurstTable(load("data/npc-basic-burst-saves.json")).entries;
const SLICE = load("tests/fixtures/npc-basic-burst-slice.json").entries;
const G = 100;
const THRESHOLDS = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }];
beforeEach(() => setBasicBurstTable(TABLE));
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); });

const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
const token = (id, gx, gy) => ({ id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition: 0 });
const mkActor = (id, traits) => ({ id, type: "npc", name: id, system: { traits: { value: traits }, attributes: { hp: { value: 100, max: 100 } } }, itemTypes: { effect: [] } });
const mk = (id, gx, gy, traits = ["humanoid"]) => ({ id, name: id, isDefeated: false, actor: mkActor(id, traits), token: token(id, gx, gy) });
const item = () => { const real = structuredClone(SLICE.find((e) => e.name === "Sacred Salvo").item); return { ...real, id: "salvo", slug: "sacred-salvo", traits: new Set(real.system.traits.value), toMessage: vi.fn(async () => {}) }; };

function world(foes) {
  const troop = mk("troop", 0, 0, ["humanoid", "orc", "troop"]);
  troop.actor.system.attributes.hp = { value: 120, max: 120, thresholds: THRESHOLDS };
  troop.actor.items = [item()];
  troop.tokens = [troop.token, token("seg2", 0, 1), token("seg3", 1, 0)];
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const calls = [];
  const combat = { id: "cb", scene: { grid: { size: G, distance: 5 } }, combatants: [troop, ...foeCs] };
  const core = {
    combatantTargets: () => foeCs, combatantAllies: () => [],
    pf2eDistanceFeet: (a, b) => feetBetween(a, b),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, allies2, radius) => {
      calls.push(radius);
      return centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: allies2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })) }));
    }),
    actionItemSlug: (i) => i.slug ?? null, featGatingTraits: (i) => [...(i.traits ?? [])],
  };
  return { combat, troop, core, calls };
}

describe("burstPlacementsFor", () => {
  it("returns every in-range foe's placement, the very ones the offer chose its best centre from", async () => {
    const w = world({ e1: [5, 0], e2: [6, 0], far: [12, 0] });
    const [entry] = await basicBurstEntries(w.combat, w.troop, w.troop.actor.items[0], TABLE.find((r) => r.name === "Sacred Salvo"), 3, w.core);
    const placements = await burstPlacementsFor(w.combat, w.troop, w.troop.actor.items[0], entry, w.core);
    expect(placements.map((p) => p.centerId).sort()).toEqual(["e1", "e2"]); // the foe at 60 feet is out of the 50 ft range
    expect(placements.find((p) => p.centerId === entry.centerId).affected.map((o) => o.id).sort()).toEqual(entry.affectedIds.slice().sort());
  });
  it("uses the burst size the troop's segments give (the executor's own radius)", async () => {
    const w = world({ e1: [5, 0] });
    await burstPlacementsFor(w.combat, w.troop, w.troop.actor.items[0], { modeIndex: 0 }, w.core);
    expect(w.calls.at(-1)).toBe(10);
  });
  it("null for an item with no reviewed row, and for a stale mode", async () => {
    const w = world({ e1: [5, 0] });
    expect(await burstPlacementsFor(w.combat, w.troop, { ...w.troop.actor.items[0], name: "Not Reviewed", system: { description: { value: "x" } } }, { modeIndex: 0 }, w.core)).toBeNull();
    expect(await burstPlacementsFor(w.combat, w.troop, w.troop.actor.items[0], { modeIndex: 9 }, w.core)).toBeNull();
  });
});
