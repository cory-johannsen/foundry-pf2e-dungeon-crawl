import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, validateProseTable, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { configureZoneEffects, onZoneEffectEvent, ZONE_EFFECT_BEHAVIOR_TYPE, TERRAIN_BEHAVIOR_TYPE } from "../scripts/prose-zones.mjs";
import { benefitsFromBlood } from "../scripts/blood-drinkers.mjs";

// #1965: Sanguine Rain (Vitalia, Lord of the Black Sands) end to end with the real pf2e 8.7.2 item and
// Effect: Sanguine Rain (tests/fixtures/sanguine-rain-slice.json, read from the packs).
const MODULE_ID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/sanguine-rain-slice.json");
const table = load("data/npc-prose-abilities.json");
const schema = load("data/schema/npc-prose-abilities.schema.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(schema);

const real = slice.item;
const KEY = "sanguine-rain|vitalia";
const entry = table.find((e) => e.key === KEY);
const EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${slice.effect._id}`;

describe("the real item and its entry (8.7.2)", () => {
  it("a 2-action item with the once-per-day frequency and the pinned text hash", () => {
    expect(real.name).toBe("Sanguine Rain");
    expect(real.system.actions.value).toBe(2);
    expect(real.system.frequency).toEqual({ max: 1, per: "day", value: 1 });
    expect(descriptionHash(real.system.description.value)).toBe("0e111ef8e043f6");
  });
  it("the text asks for what the entry models: 15-ft emanation, 1 minute, concealed from one another, fast healing 10, bleed lock", () => {
    const t = real.system.description.value.replace(/<[^>]+>/g, " ");
    expect(t).toMatch(/@Template\[emanation\|distance:15\]/);
    expect(t).toMatch(/Concealed\]? from one another/);
    expect(t).toMatch(/fast healing 10 while in the area/);
    expect(t).toMatch(/cannot end that condition, even if it spends actions to attempt a flat check/);
    expect(t).toMatch(/lasts for 1 minute/);
  });
  it("the system's own effect is FastHealing 10 for 1 minute", () => {
    expect(slice.effect.name).toBe("Effect: Sanguine Rain");
    expect(slice.effect._id).toBe("nP1KEogCiRdVq0UB");
    expect(slice.effect.system.rules).toEqual([{ key: "FastHealing", value: 10 }]);
    expect(slice.effect.system.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
  it("the entry's fixture is the real name, cost and hash, and it matches by name and hash only", () => {
    expect(entry).toBeDefined();
    expect(entry.cost).toBe(2);
    expect(entry.source).toBe("extinction-curse-bestiary");
    expect(entry.fixture).toEqual({ name: "Sanguine Rain", cost: 2, descriptionHash: "0e111ef8e043f6" });
    expect(matchProseEntry([entry], real).entry).toBe(entry);
    const changed = real.system.description.value.replace("fast healing 10", "fast healing 5");
    expect(changed).not.toBe(real.system.description.value);
    expect(matchProseEntry([entry], { ...real, system: { ...real.system, description: { value: changed } } })).toEqual({ entry: null, stale: entry });
    expect(matchProseEntry([entry], { ...real, name: "Sanguine Rain!" }).entry).toBeNull();
  });
  it("the step is a 15-ft, 60 s emanation on the source with both flags and the effect for blood drinkers", () => {
    expect(entry.steps).toEqual([
      {
        op: "createZone", shape: "emanation", distanceFeet: 15, center: "self",
        concealsWithin: true, bleedLock: true,
        effect: { uuid: EFFECT_UUID, who: "benefitsFromBlood" },
        duration: 60, followsSource: false,
      },
    ]);
    expect(entry.requirements).toEqual([]);
    expect(entry.limitations.join(" ")).toMatch(/blood/i);
    expect(entry.summary).toMatch(/15/);
    expect(entry.reviewer).toMatch(/vampire/);
  });
  it("is in the shipped table, valid under the runtime validator and the JSON schema", () => {
    expect(validateProseTable(table).problems).toEqual([]);
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate(table), JSON.stringify(ajvValidate.errors)).toBe(true);
  });
});

/* ---- execution ---- */
const GRID = 100;
const circle = (shape) => ({ x, y }) => Math.hypot(x - shape.x, y - shape.y) <= shape.radius;

function world() {
  const regions = [];
  const scene = {
    id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], regions,
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => {
      const r = { id: `r${regions.length + 1}`, ...d, testPoint: circle(d.shapes[0]), getFlag: (ns, k) => r.flags?.[ns]?.[k] };
      regions.push(r);
      return r;
    })),
    deleteEmbeddedDocuments: vi.fn(),
  };
  const mkToken = (id, x, y, traits = []) => ({ id, x, y, width: 1, height: 1, elevation: 0, parent: scene, actor: { id: `a-${id}`, items: [], system: { traits: { value: traits } } } });
  const vitalia = mkToken("vitalia", 0, 0);
  scene.tokens.push(vitalia);
  const item = { id: "i1", ...structuredClone(real), toMessage: vi.fn(), update: vi.fn() };
  const actor = { type: "npc", items: [item], getFlag: () => undefined, rollOptions: {}, hasCondition: () => false, system: vitalia.actor.system };
  vitalia.actor = Object.assign(vitalia.actor, actor, { items: [item] });
  const combatant = { id: "cb1", actor: vitalia.actor, token: vitalia, tokenId: "vitalia" };
  const combat = { round: 1, turn: 0, scene, combatants: [combatant] };
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: () => true,
    setAbilityRecharge: vi.fn(),
  };
  return { scene, regions, combat, combatant, deps, mkToken, item };
}

describe("executing Sanguine Rain", () => {
  let effectDeps;
  beforeEach(() => {
    globalThis.game = { settings: { get: vi.fn(() => true) } };
    globalThis.CONFIG = { RegionBehavior: { dataModels: { [TERRAIN_BEHAVIOR_TYPE]: {}, [ZONE_EFFECT_BEHAVIOR_TYPE]: {} } } };
    effectDeps = {
      fromUuid: vi.fn(async (uuid) => ({ toObject: () => ({ name: slice.effect.name, type: "effect", uuid, system: { rules: slice.effect.system.rules } }) })),
      createEffectOn: vi.fn(async (actor, source) => { actor.items.push(source); }),
      holdsEffect: (actor, regionId) => actor.items.some((i) => i.flags?.[MODULE_ID]?.zoneEffect?.regionId === regionId),
      removeEffectFrom: vi.fn(async (actor, regionId) => { actor.items = actor.items.filter((i) => i.flags?.[MODULE_ID]?.zoneEffect?.regionId !== regionId); }),
      dispositionOf: () => 0,
    };
    configureZoneEffects(effectDeps);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { configureZoneEffects(null); delete globalThis.game; delete globalThis.CONFIG; vi.restoreAllMocks(); });

  it("is offered for 2 actions, and creating it makes a 15-ft 60 s zone with both flags, the effect and no terrain behavior", async () => {
    const w = world();
    const offered = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ name: "Sanguine Rain", entryKey: KEY, mode: "on", cost: 2 });
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 1, w.deps)).toEqual([]);

    const vamp = w.mkToken("vamp", 300, 0, ["undead", "vampire"]); // inside the 350 px radius
    const goblin = w.mkToken("gob", 200, 0, ["goblin"]);
    const far = w.mkToken("far", 1500, 0, ["vampire"]);
    w.scene.tokens.push(vamp, goblin, far);
    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered[0], w.deps);
    expect(out.performed).toBe(true);

    expect(w.regions).toHaveLength(1);
    const [region] = w.regions;
    expect(region.shapes[0]).toMatchObject({ type: "circle", x: 50, y: 50, radius: 50 + 300 });
    const zone = region.flags[MODULE_ID].zone;
    expect(zone).toMatchObject({ followsSource: false, sourceTokenId: "vitalia", itemKey: KEY, concealsWithin: true, bleedLock: true, effect: { uuid: EFFECT_UUID, who: "benefitsFromBlood" } });
    expect(zone.expiresAtWorldTime - zone.createdAtWorldTime).toBe(60);
    expect(region.behaviors.map((b) => b.type)).toEqual([ZONE_EFFECT_BEHAVIOR_TYPE]);

    expect(vamp.actor.items.map((i) => i.flags[MODULE_ID].zoneEffect.regionId)).toEqual([region.id]);
    expect(goblin.actor.items).toEqual([]);
    expect(far.actor.items).toEqual([]);
    expect(w.combatant.actor.items.filter((i) => i.flags?.[MODULE_ID]?.zoneEffect)).toEqual([]); // the Vitalia is no blood drinker
    expect(effectDeps.fromUuid).toHaveBeenCalledWith(EFFECT_UUID);
  });

  it("an occupant sync: a vampire entering gets the effect, a goblin does not, and leaving removes it", async () => {
    const w = world();
    const [cand] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    await executeNpcProseCandidate(w.combat, w.combatant, cand, w.deps);
    const [region] = w.regions;
    const vamp = w.mkToken("v2", 100, 0, ["vampire"]);
    const goblin = w.mkToken("g2", 150, 0, ["goblin"]);
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: vamp }, effectDeps);
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: goblin }, effectDeps);
    expect(vamp.actor.items).toHaveLength(1);
    expect(goblin.actor.items).toHaveLength(0);
    await onZoneEffectEvent({ event: "exit", region, tokenDocument: vamp }, effectDeps);
    expect(vamp.actor.items).toHaveLength(0);
  });

  it("spends the item's own once-per-day frequency, and an exhausted one is not offered", async () => {
    const w = world();
    const [cand] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    await executeNpcProseCandidate(w.combat, w.combatant, cand, w.deps);
    expect(w.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    const spent = world();
    spent.item.system.frequency.value = 0;
    expect(buildNpcProseVocabulary(spent.combat, spent.combatant, 3, spent.deps)).toEqual([]);
  });

  it("a changed description is not offered (the entry is disabled)", () => {
    const w = world();
    w.item.system.description.value = w.item.system.description.value.replace("fast healing 10", "fast healing 5");
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps)).toEqual([]);
  });

  it("the predicate the zone uses is blood-drinkers' benefitsFromBlood", () => {
    expect(benefitsFromBlood({ system: { traits: { value: ["vampire"] } }, items: [] })).toBe(true);
  });
});
