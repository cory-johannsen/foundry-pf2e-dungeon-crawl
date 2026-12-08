import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { visibilityBetween } from "../scripts/light-adapter.mjs";
import { terrainAt, TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";

// #1774: Ink Cloud end to end with the real table and the real item texts:
// offered on water, the executor creates the Region, visibilityBetween reads it.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const audit = load("tests/fixtures/npc-prose-audit.json").entries;
const textOf = (creature) => audit.find((r) => r.ability === "Ink Cloud" && r.creatures[0] === creature).text;

const GRID = 100;
const circle = (shape) => ({ x, y }) => Math.hypot(x - shape.x, y - shape.y) <= shape.radius;

function world({ onWater = true, creature = "Giant Octopus", entryKey = "ink-cloud|giant-octopus" } = {}) {
  const regions = [];
  if (onWater) regions.push({ id: "water", behaviors: [{ type: TERRAIN_BEHAVIOR_TYPE, system: { kind: "water" } }], testPoint: () => true, flags: {} });
  const scene = {
    id: "s1",
    grid: { size: GRID, distance: 5 },
    environment: { darknessLevel: 0 },
    lights: [],
    tokens: [],
    regions,
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => {
      const r = { id: `r${regions.length}`, ...d, testPoint: circle(d.shapes[0]), getFlag: (ns, k) => r.flags?.[ns]?.[k] };
      regions.push(r);
      return r;
    })),
    deleteEmbeddedDocuments: vi.fn(),
  };
  const senses = [];
  const mkToken = (id, x, y) => ({ id, x, y, width: 1, height: 1, elevation: 0, light: { bright: 0, dim: 0 }, actor: { system: { perception: { senses } } } });
  const octoToken = mkToken("oct", 0, 0);
  const item = { id: "i1", name: "Ink Cloud", system: { description: { value: `<p>${textOf(creature)}</p>` }, frequency: null }, toMessage: vi.fn(), update: vi.fn() };
  const actor = { type: "npc", items: [item], getFlag: () => undefined, rollOptions: {}, hasCondition: () => false };
  const combatant = { id: "cb1", actor, token: octoToken, tokenId: "oct" };
  const combat = { round: 1, turn: 0, scene, combatants: [combatant] };
  scene.tokens.push(octoToken);
  const recharges = [];
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: () => true,
    setAbilityRecharge: vi.fn(async (...a) => { recharges.push(a); }),
    terrainKindsAt: (_c, cb) => {
      const t = cb.token;
      return terrainAt(scene, { x: t.x + GRID / 2, y: t.y + GRID / 2, elevation: 0 }).kinds;
    },
  };
  return { scene, combat, combatant, deps, mkToken, regions, recharges, entryKey };
}

describe("Ink Cloud end to end (#1774)", () => {
  beforeEach(() => {
    globalThis.game = { settings: { get: vi.fn(() => true) } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { delete globalThis.game; vi.restoreAllMocks(); });

  it("a Giant Octopus on water is offered Ink Cloud, creates a 30 ft Region, records the 2d6 recharge, and hides creatures in the cloud", async () => {
    const w = world();
    const offered = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ name: "Ink Cloud", entryKey: "ink-cloud|giant-octopus", mode: "on" });

    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered[0], w.deps);
    expect(out.performed).toBe(true);
    const clouds = w.regions.filter((r) => r.flags?.["pf2e-dungeon-crawl"]?.zone?.obscuring);
    expect(clouds).toHaveLength(1);
    expect(clouds[0].shapes[0]).toMatchObject({ type: "circle", x: 50, y: 50, radius: 650 });
    expect(clouds[0].flags["pf2e-dungeon-crawl"].zone.obscuring).toEqual({ blocksSight: false });
    expect(w.recharges).toEqual([[w.combat, "cb1", "ink-cloud", "2d6"]]);

    const pcInside = w.mkToken("pc", 400, 0); // 20 ft away, on water
    const mate = w.mkToken("mate", 300, 0);
    const outsider = w.mkToken("far", 3000, 0);
    w.scene.tokens.push(pcInside, mate, outsider);
    expect(visibilityBetween(w.combat, outsider, pcInside)).toBe("hidden");
    expect(visibilityBetween(w.combat, mate, pcInside)).toBe("clear");
  });

  it("a PC token inside the circle but on land reads clear", async () => {
    const w = world();
    const [cand] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    await executeNpcProseCandidate(w.combat, w.combatant, cand, w.deps);
    // Water now covers only the octopus's own side of the scene.
    const water = w.regions.find((r) => r.id === "water");
    water.testPoint = ({ x }) => x < 500;
    const onLand = w.mkToken("land", 600, 0); // inside the 650 px circle, past the water
    const outsider = w.mkToken("far", 3000, 0);
    w.scene.tokens.push(onLand, outsider);
    expect(visibilityBetween(w.combat, outsider, onLand)).toBe("clear");
  });

  it("the same octopus on land is not offered Ink Cloud", () => {
    const w = world({ onWater: false });
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps)).toEqual([]);
  });

  it("the Cecaelia's cloud blocks sight: its owner reads every other creature as hidden", async () => {
    const w = world({ creature: "Cecaelia Trapper" });
    const [cand] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    expect(cand.entryKey).toBe("ink-cloud|cecaelia-trapper");
    await executeNpcProseCandidate(w.combat, w.combatant, cand, w.deps);
    const cloud = w.regions.find((r) => r.flags?.["pf2e-dungeon-crawl"]?.zone?.obscuring);
    expect(cloud.flags["pf2e-dungeon-crawl"].zone.obscuring).toEqual({ blocksSight: true });
    expect(cloud.shapes[0].radius).toBe(50 + 200);
    const mate = w.mkToken("mate", 100, 0);
    const outsider = w.mkToken("far", 3000, 0);
    w.scene.tokens.push(mate, outsider);
    expect(visibilityBetween(w.combat, w.combatant.token, mate)).toBe("hidden");
    expect(visibilityBetween(w.combat, w.combatant.token, outsider)).toBe("hidden");
  });
});
