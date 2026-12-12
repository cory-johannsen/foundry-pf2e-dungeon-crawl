import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, validateProseTable, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { pointInPolygon, withZoneTargetToggle, TERRAIN_BEHAVIOR_TYPE, ZONE_EFFECT_BEHAVIOR_TYPE } from "../scripts/prose-zones.mjs";

// #1702: Grasping Tendrils (Busoborn Akata, Shrewd Busoborn Akata; pfs-season-5-bestiary 5-09) end to end with the
// real pf2e 8.7.2 item text (tests/fixtures/npc-grasping-tendrils-slice.json).
const MODULE_ID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-grasping-tendrils-slice.json");
const table = load("data/npc-prose-abilities.json");
const schema = load("data/schema/npc-prose-abilities.schema.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(schema);

const real = slice.abilities["Grasping Tendrils"][0];
const KEY = "grasping-tendrils|busoborn-akata";
const EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.ddfrT7Q9Qe2IzKRB";
const entry = table.find((e) => e.key === KEY);
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/@Template\[[^\]]*\]/g, "TEMPLATE").replace(/\s+/g, " ");

describe("the real item and its entry (8.7.2)", () => {
  it("one text for both akatas: a 2-action manipulate item, 15-ft cone, difficult terrain to enemies, +2 circumstance, at most one grabbed", () => {
    expect(slice.abilities["Grasping Tendrils"]).toHaveLength(1);
    expect(real.actors).toEqual(["Busoborn Akata", "Shrewd Busoborn Akata"]);
    expect(real.item.system.actions.value).toBe(2);
    expect(real.item.system.traits.value).toEqual(["manipulate"]);
    expect(real.item.system.description.value).toContain("@Template[cone|distance:15]");
    const t = plain(real.item.system.description.value);
    expect(t).toMatch(/Until the end of its next turn, the area is difficult terrain to enemy creatures, and the akata gains a \+2 circumstance bonus to attack rolls against targets within that area/);
    expect(t).toMatch(/can only use this ability if it has no more than one creature grabbed/);
  });
  it("the item carries the system's own toggleable +2 (RollOption grasping-tendrils behind self:effect) and the system's effect has no rules", () => {
    expect(real.item.system.rules).toEqual([
      { key: "RollOption", option: "grasping-tendrils", predicate: ["self:effect:grasping-tendrils"], toggleable: true },
      { key: "FlatModifier", predicate: ["grasping-tendrils"], selector: "strike-attack-roll", type: "circumstance", value: 2 },
    ]);
    // #2088: the raw pf2e item names its effect; the shipped entry must use the effect's _id.
    expect(real.item.system.selfEffect.uuid).toBe("Compendium.pf2e.bestiary-effects.Item.Effect: Grasping Tendrils");
    expect(Object.values(slice.effects)[0].rules).toEqual([]);
  });
  it("the entry matches the real item by name and hash; a one-word change or another name does not", () => {
    expect(entry).toBeDefined();
    expect(entry.cost).toBe(2);
    expect(entry.requirements).toEqual(["grabbedCountAtMost:1"]);
    expect(entry.fixture).toEqual({ name: "Grasping Tendrils", cost: 2, descriptionHash: descriptionHash(real.item.system.description.value) });
    expect(matchProseEntry([entry], real.item).entry).toBe(entry);
    const changed = real.item.system.description.value.replace("+2", "+3");
    expect(changed).not.toBe(real.item.system.description.value);
    expect(matchProseEntry([entry], { ...real.item, system: { ...real.item.system, description: { value: changed } } })).toEqual({ entry: null, stale: entry });
    expect(matchProseEntry([entry], { ...real.item, name: "Grasping Tendrils!" }).entry).toBeNull();
  });
  it("the steps are one 15-ft cone zone (enemy-only land/climb difficult terrain, to the end of its next turn, replacing its earlier one) and the system's effect", () => {
    expect(entry.steps).toEqual([
      {
        op: "createZone", shape: "cone", distanceFeet: 15, center: "self",
        terrain: { kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnly: true },
        duration: "untilEndOfNextTurn", followsSource: false, replaceExisting: true,
      },
      { op: "selfEffect", uuid: EFFECT_UUID, replaceExisting: true },
    ]);
  });
  it("is in the shipped table, valid under the runtime validator and the JSON schema", () => {
    expect(validateProseTable(table).problems).toEqual([]);
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate(table), JSON.stringify(ajvValidate.errors)).toBe(true);
  });
});

describe("the validator for the new fields", () => {
  const withStep = (i, patch) => {
    const e = structuredClone(entry);
    e.steps[i] = { ...e.steps[i], ...patch };
    return e;
  };
  it("rejects a bad shape, duration, replaceExisting, enemyOnly, selfEffect uuid and requirement", () => {
    const bad = [
      withStep(0, { shape: "line" }),
      withStep(0, { duration: "untilStartOfNextTurn" }),
      withStep(0, { replaceExisting: "yes" }),
      withStep(0, { terrain: { kind: "rubble", enemyOnly: "yes" } }),
      withStep(1, { uuid: "Item.nope" }),
      withStep(1, { replaceExisting: 1 }),
      { ...structuredClone(entry), requirements: ["grabbedCountAtMost:x"] },
      { ...structuredClone(entry), requirements: ["grabbedCountAtMost:"] },
    ];
    for (const e of bad) {
      expect(validateProseEntry(e), JSON.stringify(e.steps)).not.toEqual([]);
      expect(ajvValidate([e])).toBe(false);
    }
  });
});

/* ---- execution ---- */
const GRID = 100;
const centre = (t) => ({ x: t.x + GRID / 2, y: t.y + GRID / 2 });

let regionSeq = 0;
function world({ grabbed = 0 } = {}) {
  const regions = [];
  const scene = {
    id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], regions,
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => {
      const poly = d.shapes[0].points;
      const pts = Array.from({ length: poly.length / 2 }, (_, i) => ({ x: poly[2 * i], y: poly[2 * i + 1] }));
      const r = { id: `r${++regionSeq}`, ...d, testPoint: (p) => pointInPolygon(p, pts), getFlag: (ns, k) => r.flags?.[ns]?.[k] };
      regions.push(r);
      return r;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) regions.splice(regions.findIndex((r) => r.id === id), 1); }),
  };
  regions.get = (id) => regions.find((r) => r.id === id);
  const mkToken = (id, x, y) => ({ id, x, y, width: 1, height: 1, elevation: 0, parent: scene, actor: { id: `a-${id}`, items: [] } });
  const akata = mkToken("akata", 0, 0);
  scene.tokens.push(akata);
  const item = { id: "i1", name: "Grasping Tendrils", ...structuredClone(real.item), toMessage: vi.fn(), update: vi.fn() };
  const effects = [];
  const actor = {
    type: "npc", items: [item], getFlag: () => undefined, rollOptions: {}, hasCondition: () => false,
    get itemTypes() { return { effect: effects }; },
    toggleRollOption: vi.fn(async () => {}),
  };
  akata.actor = actor;
  const combatant = { id: "cb1", actor, token: akata, tokenId: "akata" };
  const combat = { round: 1, turn: 0, scene, combatants: [combatant] };
  const opponents = [];
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: () => true,
    setAbilityRecharge: vi.fn(),
    grabbedCountOf: () => grabbed,
    opponentPoints: () => opponents.map(centre),
    endOfNextTurn: () => ({ round: 2, turn: 1 }),
    createLinkedEffect: vi.fn(async (_c, _i, uuid) => {
      const eff = { id: `e${effects.length + 1}`, name: "Effect: Grasping Tendrils", _stats: { compendiumSource: uuid }, type: "effect", // #2343: live shape (pack name, source uuid)
        delete: vi.fn(async function () { effects.splice(effects.indexOf(this), 1); }) };
      effects.push(eff);
      return true;
    }),
  };
  return { scene, regions, combat, combatant, deps, mkToken, item, actor, effects, opponents };
}

describe("executing Grasping Tendrils", () => {
  beforeEach(() => {
    globalThis.game = { settings: { get: vi.fn(() => true) } };
    globalThis.CONFIG = { RegionBehavior: { dataModels: { [TERRAIN_BEHAVIOR_TYPE]: {}, [ZONE_EFFECT_BEHAVIOR_TYPE]: {} } } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { delete globalThis.game; delete globalThis.CONFIG; vi.restoreAllMocks(); });

  it("is offered with 0 or 1 creature grabbed and not with 2, and not for 1 action", () => {
    for (const [grabbed, n] of [[0, 1], [1, 1], [2, 0]]) {
      const w = world({ grabbed });
      expect(buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps), `grabbed ${grabbed}`).toHaveLength(n);
    }
    const w = world();
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 1, w.deps)).toEqual([]);
  });

  it("creates one enemy-only cone zone in front (covering the most opponents) that expires at the end of its next turn, and the system's effect", async () => {
    const w = world();
    w.opponents.push(w.mkToken("pc1", 200, 0), w.mkToken("pc2", 200, 100), w.mkToken("pc3", -300, 0));
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    expect(out.performed).toBe(true);
    expect(w.regions).toHaveLength(1);
    const [region] = w.regions;
    const zone = region.flags[MODULE_ID].zone;
    expect(zone).toMatchObject({ sourceTokenId: "akata", itemKey: KEY, expiresAtWorldTime: null, expiresAtRoundTurn: { round: 2, turn: 1 }, followsSource: false });
    expect(zone.terrain).toMatchObject({ kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnlyOfTokenId: "akata" });
    expect(region.behaviors[0].system).toMatchObject({ enemyOnlyOfTokenId: "akata" });
    expect(region.shapes[0].type).toBe("polygon");
    const inCone = (t) => region.testPoint(centre(t));
    expect(inCone(w.opponents[0])).toBe(true); // 2 squares east
    expect(inCone(w.opponents[1])).toBe(true);
    expect(inCone(w.opponents[2])).toBe(false); // behind
    expect(w.effects.map((e) => e.name)).toEqual(["Effect: Grasping Tendrils"]);
  });

  it("a second use leaves one zone and one effect", async () => {
    const w = world();
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    const firstId = w.regions[0].id;
    await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    expect(w.regions).toHaveLength(1);
    expect(w.regions[0].id).not.toBe(firstId);
    expect(w.effects).toHaveLength(1);
  });

  it("is not performed (nothing spent) when the grab count no longer holds at execution", async () => {
    const w = world();
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    w.deps.grabbedCountOf = () => 2;
    expect(await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps)).toEqual({ performed: false });
    expect(w.regions).toHaveLength(0);
  });

  it("a changed description is not offered", () => {
    const w = world();
    w.item.system.description.value = w.item.system.description.value.replace("+2", "+3");
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps)).toEqual([]);
  });
});

describe("withZoneTargetToggle: the +2 against a target in the akata's own cone", () => {
  async function inZoneWorld() {
    const w = world();
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    w.opponents.push(w.mkToken("pc-in", 200, 0));
    await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    const target = (token) => ({ id: `cb-${token.id}`, token, actor: token.actor });
    return { ...w, target };
  }
  const calls = (w) => w.actor.toggleRollOption.mock.calls.map((c) => c.slice(0, 4));

  it("toggles the item's own roll option on for a target inside the zone and off afterwards", async () => {
    const w = await inZoneWorld();
    const seen = [];
    const result = await withZoneTargetToggle(w.combat, w.combatant, w.target(w.opponents[0]), async () => { seen.push(calls(w).length); return "rolled"; });
    expect(result).toBe("rolled");
    expect(seen).toEqual([1]);
    expect(calls(w)).toEqual([["all", "grasping-tendrils", "i1", true], ["all", "grasping-tendrils", "i1", false]]);
  });
  it("is off again when the roll throws", async () => {
    const w = await inZoneWorld();
    await expect(withZoneTargetToggle(w.combat, w.combatant, w.target(w.opponents[0]), async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(calls(w).at(-1)).toEqual(["all", "grasping-tendrils", "i1", false]);
  });
  it("does nothing for a target outside the zone", async () => {
    const w = await inZoneWorld();
    const far = w.mkToken("pc-out", -300, 0);
    expect(await withZoneTargetToggle(w.combat, w.combatant, w.target(far), async () => "r")).toBe("r");
    expect(calls(w)).toEqual([]);
  });
  it("does nothing for another creature's zone or when the zone is gone", async () => {
    const w = await inZoneWorld();
    const other = { ...w.combatant, id: "cb2", token: { ...w.combatant.token, id: "other" }, tokenId: "other" };
    await withZoneTargetToggle(w.combat, other, w.target(w.opponents[0]), async () => "r");
    expect(calls(w)).toEqual([]);
    w.regions.length = 0;
    await withZoneTargetToggle(w.combat, w.combatant, w.target(w.opponents[0]), async () => "r");
    expect(calls(w)).toEqual([]);
  });
  it("a failing toggle still runs the roll", async () => {
    const w = await inZoneWorld();
    w.actor.toggleRollOption.mockRejectedValue(new Error("no"));
    expect(await withZoneTargetToggle(w.combat, w.combatant, w.target(w.opponents[0]), async () => "r")).toBe("r");
  });
  it("the item's rules must still be the reviewed pair, else no toggle", async () => {
    const w = await inZoneWorld();
    w.item.system.rules = [];
    await withZoneTargetToggle(w.combat, w.combatant, w.target(w.opponents[0]), async () => "r");
    expect(calls(w)).toEqual([]);
  });
});
