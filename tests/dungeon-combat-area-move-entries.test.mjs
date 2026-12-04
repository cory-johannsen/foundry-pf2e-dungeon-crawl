import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { computeAreaMoveEntries, computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";
import { buildNpcSummonVocabulary, buildNpcSummonCandidates } from "../scripts/npc-summon-vocabulary.mjs";

// #1104: Hurricane Blast is offered through the npcSummon-family entries with
// the direction the AI scored best (real fixture texts, a stubbed scene).

const { entries: slice } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const G = 100;

function blastItem(creature, { value = 1 } = {}) {
  const e = slice.find((x) => x.actor === creature && x.name === "Hurricane Blast");
  return {
    id: "hb1", name: "Hurricane Blast", slug: "hurricane-blast", type: "action",
    system: { ...e.item.system, frequency: { ...e.item.system.frequency, value } },
    update: vi.fn(async () => {}),
  };
}

function combatant({ id, gx, gy, disposition, traits = [], size = "med", items = [], type = "npc", actions = [] }) {
  return {
    id, name: id, isDefeated: false,
    token: { x: gx * G, y: gy * G, width: size === "lg" ? 2 : 1, height: size === "lg" ? 2 : 1, disposition, getFlag: () => undefined },
    getFlag: () => undefined,
    actor: { type, itemTypes: { action: items }, system: { traits: { value: traits, size: { value: size } }, actions }, getFlag: () => undefined },
  };
}

function setup({ source, others, regions = [], tokens = [] }) {
  const combatants = [source, ...others];
  const combat = {
    id: "c", round: 1, turn: 0, combatants, getFlag: () => undefined,
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, regions, tokens },
  };
  return { combat };
}

beforeEach(() => {
  globalThis.game = { time: { worldTime: 0 } };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("computeAreaMoveEntries (#1104)", () => {
  it("offers Hurricane Blast with the best direction and the move counts when it gains something", () => {
    // The djinni (Large, 2x2 at 10,10) has three enemies pressed against it; its ally stands well clear.
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air", "elemental"], items: [blastItem("Djinni")] });
    const foes = [
      combatant({ id: "pc1", gx: 12, gy: 10, disposition: 1 }),
      combatant({ id: "pc2", gx: 12, gy: 11, disposition: 1 }),
      combatant({ id: "pc3", gx: 9, gy: 10, disposition: 1 }),
    ];
    const { combat } = setup({ source: djinni, others: foes });
    const entries = computeAreaMoveEntries(combat, djinni, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "areaMove", itemId: "hb1", slug: "hurricane-blast", name: "Hurricane Blast", cost: 1, descriptorKey: "hurricaneBlast", option: "push" });
    expect(entries[0].affectedIds.sort()).toEqual(["pc1", "pc2", "pc3"]);
    expect(entries[0].summary).toMatch(/^Hurricane Blast: push away, moves 3 enemies/);
    expect(entries[0].summary).toMatch(/fortitude DC 21/);
  });

  it("air-trait creatures in the aura are never counted or moved", () => {
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Djinni")] });
    const sylph = combatant({ id: "sylph", gx: 12, gy: 10, disposition: 1, traits: ["air", "elemental"] });
    const { combat } = setup({ source: djinni, others: [sylph] });
    expect(computeAreaMoveEntries(combat, djinni, 3)).toEqual([]);
  });

  it("is not offered when no direction is a net gain (a lone ally in the aura)", () => {
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Djinni")] });
    const ally = combatant({ id: "ally", gx: 12, gy: 10, disposition: -1 });
    const { combat } = setup({ source: djinni, others: [ally] });
    expect(computeAreaMoveEntries(combat, djinni, 3)).toEqual([]);
  });

  it("is not offered while the once-per-round use is spent, when the cost does not fit, or for a non-NPC", () => {
    const foes = [combatant({ id: "pc1", gx: 12, gy: 10, disposition: 1 })];
    const spent = combatant({ id: "j", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Jaathoom", { value: 0 })] });
    expect(computeAreaMoveEntries(setup({ source: spent, others: foes }).combat, spent, 3)).toEqual([]);
    const fine = combatant({ id: "j2", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Jaathoom")] });
    expect(computeAreaMoveEntries(setup({ source: fine, others: foes }).combat, fine, 0)).toEqual([]);
    const pc = combatant({ id: "p", gx: 10, gy: 10, disposition: -1, type: "character", items: [blastItem("Jaathoom")] });
    expect(computeAreaMoveEntries(setup({ source: pc, others: foes }).combat, pc, 3)).toEqual([]);
  });

  it("a creature outside the 20 ft aura is not in the set", () => {
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Djinni")] });
    const far = combatant({ id: "far", gx: 20, gy: 10, disposition: 1 });
    expect(computeAreaMoveEntries(setup({ source: djinni, others: [far] }).combat, djinni, 3)).toEqual([]);
  });

  it("a hazard under an orbit destination makes that direction worth it (and without it nothing is offered)", () => {
    // The enemy stands at the east edge of the map, so it cannot be pushed straight away; only the orbit (to 13,13) moves it, and that ends on the hazard cell.
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Djinni")] });
    const pc = combatant({ id: "pc1", gx: 14, gy: 10, disposition: 1 });
    const edge = (combat) => { combat.scene.width = 15 * G; return combat; };
    const south = { getFlag: (_m, k) => k === "hazardous", testPoint: ({ x, y }) => x >= 13 * G && x < 14 * G && y >= 13 * G && y < 14 * G };
    const withHazard = edge(setup({ source: djinni, others: [pc], regions: [south] }).combat);
    expect(computeAreaMoveEntries(withHazard, djinni, 3).map((e) => e.option)).toEqual(["orbit-cw"]);
    const without = edge(setup({ source: djinni, others: [pc] }).combat);
    expect(computeAreaMoveEntries(without, djinni, 3)).toEqual([]);
  });

  it("an untriggered trap under the destination counts as a hazard too; a triggered one does not", () => {
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air"], items: [blastItem("Djinni")] });
    const pc = combatant({ id: "pc1", gx: 14, gy: 10, disposition: 1 });
    const trap = (triggered) => ({ x: 13 * G, y: 13 * G, width: 1, height: 1, getFlag: (_m, k) => k === "trapHazard", actor: { getFlag: (_m, k) => k === "trapTriggered" && triggered } });
    const make = (triggered) => { const c = setup({ source: djinni, others: [pc], tokens: [trap(triggered)] }).combat; c.scene.width = 15 * G; return c; };
    expect(computeAreaMoveEntries(make(false), djinni, 3).map((e) => e.option)).toEqual(["orbit-cw"]);
    expect(computeAreaMoveEntries(make(true), djinni, 3)).toEqual([]);
  });

  it("never reaches the generic area-ability lists (regression of #915)", () => {
    const djinni = combatant({ id: "djinni", gx: 10, gy: 10, disposition: -1, items: [blastItem("Djinni")] });
    expect(computeReadyNpcAbilities({ getFlag: () => undefined, round: 1 }, djinni)).toEqual({ readyAreaAbilities: [], readySingleTargetAbilities: [] });
  });
});

describe("areaMove entries through the summon-family vocabulary (#1104)", () => {
  const entry = { type: "areaMove", itemId: "hb1", slug: "hurricane-blast", name: "Hurricane Blast", cost: 1, option: "orbit-cw", descriptorKey: "hurricaneBlast", affectedIds: ["pc1"], summary: "Hurricane Blast: orbit clockwise, moves 1 enemy" };

  it("keeps the entry and turns a pick into a candidate carrying the option", () => {
    const vocab = buildNpcSummonVocabulary({ npcSummonEntries: [entry] });
    expect(vocab).toHaveLength(1);
    const [candidate] = buildNpcSummonCandidates({ npcSummonVocabulary: vocab, picks: [{ type: "areaMove", slug: "hurricane-blast", rationale: "scatter them" }] });
    expect(candidate).toMatchObject({ id: "areaMove:hb1", type: "areaMove", itemId: "hb1", option: "orbit-cw", cost: 1, descriptorKey: "hurricaneBlast", affectedIds: ["pc1"] });
    expect(candidate.summary).toContain("Hurricane Blast: orbit clockwise, moves 1 enemy");
  });
});
