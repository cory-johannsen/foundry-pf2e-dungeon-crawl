import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, validateProseTable, matchProseEntry, descriptionHash, PROSE_ZONE_EFFECT_WHO } from "../scripts/npc-prose-table.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { configureZoneEffects, ZONE_EFFECT_WHO, ZONE_EFFECT_BEHAVIOR_TYPE, TERRAIN_BEHAVIOR_TYPE } from "../scripts/prose-zones.mjs";

// #1762: Conductive Downpour (Island Oni, Monster Core) end to end with the real pf2e 8.7.2 item text and
// effect (tests/fixtures/npc-zone-area-slice.json), plus the four same-ticket abilities that stay out.
const MODULE_ID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-zone-area-slice.json");
const table = load("data/npc-prose-abilities.json");
const schema = load("data/schema/npc-prose-abilities.schema.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(schema);

const real = slice.abilities["Conductive Downpour"][0];
const KEY = "conductive-downpour|island-oni";
const entry = table.find((e) => e.key === KEY);
const EFFECT_ID = "5Todv39Zj63IyQCZ";
const EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${EFFECT_ID}`;
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/@UUID\[[^\]]*\.([^\].]+)\]/g, "$1").replace(/@Template\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/\s+/g, " ");

describe("the real item and its entry (8.7.2)", () => {
  it("one row, one text: the Island Oni's Conductive Downpour, a 2-action item with no frequency", () => {
    expect(slice.abilities["Conductive Downpour"]).toHaveLength(1);
    expect(real.actors).toEqual(["Island Oni"]);
    expect(real.item.system.actions.value).toBe(2);
    expect(real.item.system.frequency).toBeNull();
  });
  it("the text asks for what the entry models: 60-ft emanation, 1 minute, weakness 10, greater difficult for fliers, difficult on the ground and climbing, unless a swim Speed", () => {
    const t = plain(real.item.system.description.value);
    expect(t).toMatch(/60-foot radius emanation, centered on the oni, for 1 minute/);
    expect(t).toMatch(/Creatures in the aura gain weakness 10 to electricity/);
    expect(t).toMatch(/greater difficult terrain for Flying creatures, and difficult terrain for creatures on the ground or Climbing, unless they also have a swim Speed/);
    expect(real.item.system.description.value).toContain(`@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Conductive Downpour]`);
  });
  it("the linked effect (verified id) is exactly weakness 10 to electricity, with no duration of its own (the zone ends it)", () => {
    const eff = slice.effects[EFFECT_ID];
    expect(eff.name).toBe("Effect: Conductive Downpour");
    expect(eff.rules).toEqual([{ key: "Weakness", type: "electricity", value: 10 }]);
    expect(eff.duration).toMatchObject({ unit: "unlimited", value: -1 });
  });
  it("the entry matches the real item by name and hash; a one-word change or another name does not", () => {
    expect(entry).toBeDefined();
    expect(entry.cost).toBe(2);
    expect(entry.fixture).toEqual({ name: "Conductive Downpour", cost: 2, descriptionHash: descriptionHash(real.item.system.description.value) });
    expect(matchProseEntry([entry], real.item).entry).toBe(entry);
    const changed = real.item.system.description.value.replace("weakness 10", "weakness 11");
    expect(changed).not.toBe(real.item.system.description.value);
    expect(matchProseEntry([entry], { ...real.item, system: { ...real.item.system, description: { value: changed } } })).toEqual({ entry: null, stale: entry });
    expect(matchProseEntry([entry], { ...real.item, name: "Conductive Downpour!" }).entry).toBeNull();
  });
  it("the step is a 60-ft following 60 s emanation with the effect for everyone and the reviewed terrain", () => {
    expect(entry.steps).toEqual([
      {
        op: "createZone", shape: "emanation", distanceFeet: 60, center: "self",
        terrain: { kind: "rubble", levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" },
        effect: { uuid: EFFECT_UUID, who: "any" },
        duration: 60, followsSource: true,
      },
    ]);
  });
  it("is in the shipped table, valid under the runtime validator and the JSON schema", () => {
    expect(validateProseTable(table).problems).toEqual([]);
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate(table), JSON.stringify(ajvValidate.errors)).toBe(true);
  });
});

describe("the validator for the new step fields", () => {
  const withStep = (patch) => {
    const e = structuredClone(entry);
    e.steps[0] = { ...e.steps[0], ...patch };
    return e;
  };
  const withTerrain = (patch) => withStep({ terrain: { ...entry.steps[0].terrain, ...patch } });
  it("accepts effect, levels and exemptIfSpeed; every who is in the zone vocabulary", () => {
    expect(validateProseEntry(withStep({ effect: { uuid: EFFECT_UUID } }))).toEqual([]);
    expect([...PROSE_ZONE_EFFECT_WHO]).toEqual([...ZONE_EFFECT_WHO]);
    for (const who of ZONE_EFFECT_WHO) {
      const e = withStep({ effect: { uuid: EFFECT_UUID, who } });
      expect(validateProseEntry(e), who).toEqual([]);
      expect(ajvValidate([e]), who).toBe(true);
    }
    for (const exemptIfSpeed of ["fly", "swim", "climb", "burrow"]) {
      const e = withTerrain({ exemptIfSpeed });
      expect(validateProseEntry(e), exemptIfSpeed).toEqual([]);
      expect(ajvValidate([e]), exemptIfSpeed).toBe(true);
    }
  });
  it("rejects an unknown who, a bad uuid, an unknown effect field", () => {
    for (const effect of [{ uuid: EFFECT_UUID, who: "everyone" }, { uuid: "Item.nope" }, { uuid: EFFECT_UUID, extra: 1 }, {}, "x"]) {
      const e = withStep({ effect });
      expect(validateProseEntry(e).join(), JSON.stringify(effect)).toMatch(/effect/);
      expect(ajvValidate([e]), JSON.stringify(effect)).toBe(false);
    }
  });
  it("rejects bad levels and exemptIfSpeed values", () => {
    for (const levels of [{ fly: 3 }, { fly: 0.5 }, { run: 1 }, {}, [], { land: "1" }, { fly: -1 }]) {
      const e = withTerrain({ levels });
      expect(validateProseEntry(e).join(), JSON.stringify(levels)).toMatch(/levels/);
      expect(ajvValidate([e]), JSON.stringify(levels)).toBe(false);
    }
    for (const exemptIfSpeed of ["land", "run", 3]) {
      const e = withTerrain({ exemptIfSpeed });
      expect(validateProseEntry(e).join(), String(exemptIfSpeed)).toMatch(/exemptIfSpeed/);
      expect(ajvValidate([e]), String(exemptIfSpeed)).toBe(false);
    }
  });
  it("an effect only belongs to a terrain zone step, never an obscuring cloud's", () => {
    const e = withStep({ terrain: undefined, obscure: { blocksSight: false }, effect: { uuid: EFFECT_UUID } });
    delete e.steps[0].terrain;
    expect(validateProseEntry(e).join()).toMatch(/effect/);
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
  const mkToken = (id, x, y) => ({ id, x, y, width: 1, height: 1, elevation: 0, parent: scene, actor: { id: `a-${id}`, items: [] } });
  const oni = mkToken("oni", 0, 0);
  scene.tokens.push(oni);
  const item = { id: "i1", name: "Conductive Downpour", ...structuredClone(real.item), toMessage: vi.fn(), update: vi.fn() };
  const actor = { type: "npc", items: [item], getFlag: () => undefined, rollOptions: {}, hasCondition: () => false };
  oni.actor = actor;
  const combatant = { id: "cb1", actor, token: oni, tokenId: "oni" };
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

describe("executing Conductive Downpour", () => {
  let effectDeps;
  beforeEach(() => {
    globalThis.game = { settings: { get: vi.fn(() => true) } };
    globalThis.CONFIG = { RegionBehavior: { dataModels: { [TERRAIN_BEHAVIOR_TYPE]: {}, [ZONE_EFFECT_BEHAVIOR_TYPE]: {} } } };
    effectDeps = {
      fromUuid: vi.fn(async (uuid) => ({ toObject: () => ({ name: "Effect: Conductive Downpour", type: "effect", uuid, system: { rules: slice.effects[EFFECT_ID].rules } }) })),
      createEffectOn: vi.fn(async (actor, source) => { actor.items.push(source); }),
      holdsEffect: (actor, regionId) => actor.items.some((i) => i.flags?.[MODULE_ID]?.zoneEffect?.regionId === regionId),
      removeEffectFrom: vi.fn(),
      dispositionOf: () => 0,
    };
    configureZoneEffects(effectDeps);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { configureZoneEffects(null); delete globalThis.game; delete globalThis.CONFIG; vi.restoreAllMocks(); });

  it("is offered for 2 actions, and creating it makes a 60-ft following zone for 60 s carrying the effect and the terrain", async () => {
    const w = world();
    const offered = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ name: "Conductive Downpour", entryKey: KEY, mode: "on", cost: 2 });
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 1, w.deps)).toEqual([]);

    const pcIn = w.mkToken("pc-in", 1000, 0); // 50 ft away
    const pcOut = w.mkToken("pc-out", 1500, 0); // 75 ft away
    w.scene.tokens.push(pcIn, pcOut);
    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered[0], w.deps);
    expect(out.performed).toBe(true);

    expect(w.regions).toHaveLength(1);
    const [region] = w.regions;
    expect(region.shapes[0]).toMatchObject({ type: "circle", x: 50, y: 50, radius: 50 + 1200 });
    const zone = region.flags[MODULE_ID].zone;
    expect(zone).toMatchObject({ followsSource: true, sourceTokenId: "oni", itemKey: KEY, expiresAtWorldTime: expect.any(Number), effect: { uuid: EFFECT_UUID, who: "any" } });
    expect(zone.expiresAtWorldTime - zone.createdAtWorldTime).toBe(60);
    expect(zone.terrain).toMatchObject({ kind: "rubble", levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" });
    expect(region.behaviors.map((b) => b.type)).toEqual([TERRAIN_BEHAVIOR_TYPE, ZONE_EFFECT_BEHAVIOR_TYPE]);
    expect(region.behaviors[0].system).toMatchObject({ levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" });

    // the oni itself ("creatures in the aura") and the creature inside get the effect; the one beyond 60 ft does not
    expect(w.combatant.actor.items.some((i) => i.flags?.[MODULE_ID]?.zoneEffect?.regionId === region.id)).toBe(true);
    expect(pcIn.actor.items.map((i) => i.flags[MODULE_ID].zoneEffect.regionId)).toEqual([region.id]);
    expect(pcOut.actor.items).toEqual([]);
    expect(effectDeps.fromUuid).toHaveBeenCalledWith(EFFECT_UUID);
  });

  it("a changed description is not offered (the entry is disabled)", () => {
    const w = world();
    w.item.system.description.value = w.item.system.description.value.replace("weakness 10", "weakness 5");
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps)).toEqual([]);
  });
});

describe("the four abilities that stay out (#1762)", () => {
  // The prose table has no LEFT_OUT list of its own; this constant is the reviewed record (what each text
  // asks for that no entry field or linked effect expresses). The self-ability audit (tools/npc-self-audit.mjs
  // group F, tickets #1965 #1966 #1967) keeps them as unmodeled.
  const LEFT_OUT_1762 = Object.freeze({
    "Sanguine Rain": { rows: 1, distinct: 1, missing: ["concealed from one another", "cannot end persistent bleed"], textMatch: [/Concealed\]? from one another/, /cannot end that condition/] },
    "Catchy Slogan": { rows: 4, distinct: 1, missing: ["hazards as recipients"], textMatch: [/All the hazards in a/] },
    "Technology Control": { rows: 2, distinct: 2, missing: ["redirecting a construct or hazard's target"], textMatch: [/chooses the target of one technological construct or hazard/] },
    "Chaotic Spawning": { rows: 1, distinct: 1, missing: ["swarm size change", "restricted extra action"], textMatch: [/become Huge and/, /only use the extra action each round for the Ravenous Bites action/] },
  });
  it("each real text exists in 8.7.2 with the stated row and distinct-text counts, and none has a table entry", () => {
    for (const [name, spec] of Object.entries(LEFT_OUT_1762)) {
      const rows = slice.abilities[name];
      expect(rows, name).toHaveLength(spec.rows);
      expect(new Set(rows.map((r) => descriptionHash(r.item.system.description.value))).size, name).toBe(spec.distinct);
      for (const rx of spec.textMatch) expect(rows.some((r) => rx.test(r.item.system.description.value)), `${name} ${rx}`).toBe(true);
      expect(table.some((e) => e.name === name), name).toBe(false);
      for (const r of rows) expect(matchProseEntry(table, r.item).entry, name).toBeNull();
      expect(spec.missing.length, name).toBeGreaterThan(0);
    }
  });
  it("the reasons hold: the text states a part no step, terrain or effect field can say", () => {
    // Sanguine Rain: concealment between creatures and a lock on ending persistent bleed are not in its linked effect.
    const sanguine = slice.abilities["Sanguine Rain"][0].item.system.description.value;
    expect(sanguine).toMatch(/fast healing 10/);
    expect(sanguine).toMatch(/cannot end that condition/);
    expect(plain(sanguine)).toMatch(/Concealed from one another/);
    // Chaotic Spawning / Technology Control / Catchy Slogan name recipients no zone effect can reach.
    expect(plain(slice.abilities["Chaotic Spawning"][0].item.system.description.value)).toMatch(/vescavor swarms/);
    expect(plain(slice.abilities["Catchy Slogan"][0].item.system.description.value)).toMatch(/hazards/);
    expect(plain(slice.abilities["Technology Control"][1].item.system.description.value)).toMatch(/technological construct or hazard/);
  });
});
