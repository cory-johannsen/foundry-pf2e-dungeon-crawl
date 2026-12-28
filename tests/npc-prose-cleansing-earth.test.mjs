import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, validateProseTable, matchProseEntry, descriptionHash, PROSE_OPS } from "../scripts/npc-prose-table.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { TERRAIN_BEHAVIOR_TYPE, ZONE_EFFECT_BEHAVIOR_TYPE } from "../scripts/prose-zones.mjs";
import { alliesInEmanation } from "../scripts/npc-prose-allies.mjs";
import { buildCellCost } from "../scripts/terrain-modes.mjs";
import { sameSideAs } from "../scripts/combat-primitives.mjs";
import { plainCombatant as basePlainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

const ALLIANCE = { "-1": "opposition", 0: null, 1: "party" };
/** The troop fixture's NPC combatant plus the live `system.details.alliance` (null for a neutral, the live shape the verifier read). */
function plainCombatant(id, gx, gy, opts = {}) {
  const c = basePlainCombatant(id, gx, gy, opts);
  c.actor.system = { ...c.actor.system, details: { alliance: ALLIANCE[opts.disposition ?? 1] ?? null } };
  return c;
}

// #3094: Cleansing Earth (Humanitarian Hermit, pathfinder-npc-core), end to end with the real pf2e 8.7.2 item text (tests/fixtures/npc-cleansing-earth-slice.json).
// Pack text: "In a 30-foot emanation, plants grow and become difficult terrain. Additionally, all allies in the emanation gain 20 temporary Hit Points and can ignore
// the difficult terrain. These effects last for 1 minute." The pack says difficult terrain without naming enemies: everyone who is not an ally pays it (a neutral too).
const MODULE_ID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-cleansing-earth-slice.json");
const table = load("data/npc-prose-abilities.json");
const schema = load("data/schema/npc-prose-abilities.schema.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(schema);

const real = slice.abilities["Cleansing Earth"][0];
const KEY = "cleansing-earth|humanitarian-hermit";
const EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.wLQEa9xChzWEc7Mn";
const entry = table.find((e) => e.key === KEY);
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/@Template\[[^\]]*\]/g, "TEMPLATE").replace(/\s+/g, " ");

describe("the real item and its entry (8.7.2)", () => {
  it("a 3-action plant/primal item, 30-ft emanation, difficult terrain, allies get 20 temporary HP and ignore it, 1 minute, once per hour", () => {
    expect(real.item.system.actions.value).toBe(3);
    expect(real.item.system.traits.value).toEqual(["plant", "primal"]);
    expect(real.item.system.frequency).toEqual({ max: 1, per: "PT1H" });
    expect(real.item.system.description.value).toContain("@Template[type:emanation|distance:30]");
    expect(plain(real.item.system.description.value)).toMatch(/plants grow and become difficult terrain\. Additionally, all allies in the emanation gain 20 temporary Hit Points and can ignore the difficult terrain\. These effects last for 1 minute/);
    const effect = slice.effects[EFFECT_UUID.split(".").at(-1)];
    expect(effect.rules).toEqual([{ key: "TempHP", value: 20 }]);
    expect(effect.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
  it("the entry matches the real item by name and hash; a one-word change or another name does not", () => {
    expect(entry).toBeDefined();
    expect(entry.cost).toBe(3);
    expect(entry.fixture).toEqual({ name: "Cleansing Earth", cost: 3, descriptionHash: descriptionHash(real.item.system.description.value) });
    expect(matchProseEntry([entry], real.item).entry).toBe(entry);
    const changed = real.item.system.description.value.replace("20 temporary", "10 temporary");
    expect(changed).not.toBe(real.item.system.description.value);
    expect(matchProseEntry([entry], { ...real.item, system: { ...real.item.system, description: { value: changed } } })).toEqual({ entry: null, stale: entry });
    expect(matchProseEntry([entry], { ...real.item, name: "Cleansing Earth!" }).entry).toBeNull();
  });
  it("the steps: one 30-ft enemy-only land/climb rubble emanation for 60 seconds, then the pack effect once to the allies in it", () => {
    expect(entry.steps).toEqual([
      { op: "createZone", shape: "emanation", distanceFeet: 30, center: "self", terrain: { kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnly: true }, duration: 60, followsSource: false },
      { op: "applyEffectToAllies", shape: "emanation", distanceFeet: 30, effectUuid: EFFECT_UUID },
    ]);
  });
  it("is in the shipped table, valid under the runtime validator and the JSON schema, and the op is in the closed vocabulary", () => {
    expect(PROSE_OPS).toContain("applyEffectToAllies");
    expect(validateProseTable(table).problems).toEqual([]);
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate(table), JSON.stringify(ajvValidate.errors)).toBe(true);
  });
});

describe("applyEffectToAllies is a closed step", () => {
  const withStep = (patch) => {
    const e = structuredClone(entry);
    e.steps[1] = { ...e.steps[1], ...patch };
    return e;
  };
  it("rejects a missing or malformed effectUuid, a shape other than emanation, a non-positive or non-numeric distance, and an unknown field", () => {
    const bad = [
      withStep({ effectUuid: undefined }),
      withStep({ effectUuid: "Item.nope" }),
      withStep({ effectUuid: "Compendium.pf2e.bestiary-effects.Item.Effect: Cleansing Earth" }),
      withStep({ shape: "cone" }),
      withStep({ shape: undefined }),
      withStep({ distanceFeet: 0 }),
      withStep({ distanceFeet: -30 }),
      withStep({ distanceFeet: "30" }),
    ];
    for (const e of bad) {
      expect(validateProseEntry(e), JSON.stringify(e.steps[1])).not.toEqual([]);
      expect(ajvValidate([e]), JSON.stringify(e.steps[1])).toBe(false);
    }
  });
});

describe("alliesInEmanation (the real helper, live-shaped combatants)", () => {
  beforeEach(() => stubGlobals());
  afterEach(() => vi.restoreAllMocks());
  // dispositions as live: hostile -1, neutral 0, friendly 1; the Hermit is a hostile NPC. Live (verifier probe, #3094): a NEUTRAL is disposition 0 only when its actor's
  // system.details.alliance is null (a token-disposition update alone snaps back for an opposition actor), so the neutral fixtures carry alliance null.
  it("returns the living same-side creatures within 30 ft with a clear line; not the user, a foe, a neutral, a defeated ally or an ally 35 ft away", () => {
    const me = plainCombatant("me", 0, 0, { disposition: -1 });
    const ally = plainCombatant("ally", 3, 0, { disposition: -1 });
    const foe = plainCombatant("foe", 2, 0, { disposition: 1 });
    const neutral = plainCombatant("neutral", 2, 1, { disposition: 0 });
    const dead = plainCombatant("dead", 1, 1, { disposition: -1, defeated: true });
    const far = plainCombatant("far", 7, 0, { disposition: -1 });
    const edge = plainCombatant("edge", 6, 0, { disposition: -1 }); // exactly 30 ft away (6 squares)
    const all = [me, ally, foe, neutral, dead, far, edge];
    const combat = makeCombat(all, all.map((c) => c.token));
    expect(alliesInEmanation(combat, me, 30).map((c) => c.id).sort()).toEqual(["ally", "edge"]);
  });
  it("an empty list when only foes, neutrals or the dead are near", () => {
    const me = plainCombatant("me", 0, 0, { disposition: -1 });
    const foe = plainCombatant("foe", 1, 0, { disposition: 1 });
    const dead = plainCombatant("dead", 2, 0, { disposition: -1, defeated: true });
    const all = [me, foe, dead];
    expect(alliesInEmanation(makeCombat(all, all.map((c) => c.token)), me, 30)).toEqual([]);
  });
  it("never throws on an unreadable combat", () => {
    expect(alliesInEmanation(null, null, 30)).toEqual([]);
    expect(alliesInEmanation({}, {}, 30)).toEqual([]);
  });
});

describe("who pays the rubble: the entry's own terrain block, the real sameSideAs and cost builder", () => {
  beforeEach(() => stubGlobals());
  it("the user and an ally pay nothing, a foe and a NEUTRAL pay 1 extra on land and climb, a flyer pays nothing", () => {
    const me = plainCombatant("me", 0, 0, { disposition: -1 });
    const ally = plainCombatant("ally", 1, 0, { disposition: -1 });
    const foe = plainCombatant("foe", 2, 0, { disposition: 1 });
    const neutral = plainCombatant("neutral", 3, 0, { disposition: 0 });
    const combat = makeCombat([me, ally, foe, neutral], [me, ally, foe, neutral].map((c) => c.token));
    const { enemyOnly, ...terrain } = entry.steps[0].terrain;
    const zone = { ...terrain, enemyOnlyOfTokenId: me.token.id };
    const ctx = { at: () => ({ kinds: new Set(["rubble"]), zones: [zone], difficulty: 0 }) };
    const isEnemyOf = (mover) => (sourceTokenId) => {
      const source = combat.combatants.find((c) => c.token.id === sourceTokenId);
      return source ? !sameSideAs(combat, mover, source) : true;
    };
    const cost = (mover, mode) => buildCellCost(ctx, mode, mover.actor, 0, { tokenId: mover.token.id, isEnemyOf: isEnemyOf(mover) })({ gx: 0, gy: 0 });
    expect(enemyOnly).toBe(true);
    expect(cost(me, "land")).toBe(1);
    expect(cost(ally, "land")).toBe(1);
    expect(cost(ally, "climb")).toBe(1);
    expect(cost(foe, "land")).toBe(2);
    expect(cost(foe, "climb")).toBe(2);
    expect(cost(neutral, "land")).toBe(2);
    expect(cost(foe, "fly")).toBe(1);
  });
});

/* ---- execution ---- */
function world({ frequencyValue = 1, grants = {} } = {}) {
  const regions = [];
  const scene = {
    id: "s1", grid: { size: G, distance: 5 }, tokens: [], regions,
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => {
      const r = { id: `r${regions.length + 1}`, ...d, getFlag: (ns, k) => r.flags?.[ns]?.[k] };
      regions.push(r);
      return r;
    })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  regions.get = (id) => regions.find((r) => r.id === id);
  const hermit = plainCombatant("hermit", 0, 0, { disposition: -1 });
  const ally = plainCombatant("ally", 2, 0, { disposition: -1 });
  const ally2 = plainCombatant("ally2", 0, 3, { disposition: -1 });
  const foe = plainCombatant("foe", 1, 0, { disposition: 1 });
  const neutral = plainCombatant("neutral", 1, 1, { disposition: 0 });
  const dead = plainCombatant("dead", 0, 1, { disposition: -1, defeated: true });
  const far = plainCombatant("far", 9, 0, { disposition: -1 });
  const all = [hermit, ally, ally2, foe, neutral, dead, far];
  const combat = makeCombat(all, all.map((c) => c.token));
  combat.scene = { ...combat.scene, ...scene, tokens: combat.scene.tokens, grid: scene.grid };
  for (const c of all) c.token.parent = combat.scene;
  // live: the compendium item has no `frequency.value`; the world's own copy carries it (max 1, per PT1H, value 1 until used)
  const item = { id: "i1", name: "Cleansing Earth", ...structuredClone(real.item), toMessage: vi.fn(), update: vi.fn() };
  item.system.frequency = { max: 1, per: "PT1H", value: frequencyValue };
  hermit.actor.items = [item];
  hermit.actor.type = "npc";
  hermit.actor.itemTypes = { effect: [] };
  hermit.actor.getFlag = () => undefined;
  hermit.actor.hasCondition = () => false;
  const given = [];
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: () => true,
    setAbilityRecharge: vi.fn(),
    alliesInEmanation,
    createEffectOn: vi.fn(async (_c, _i, target, uuid) => {
      if (grants.fail?.includes(target.id)) return false;
      given.push({ id: target.id, uuid });
      return true;
    }),
  };
  return { combat, combatant: hermit, deps, regions, item, given, all: { hermit, ally, ally2, foe, neutral, dead, far } };
}

describe("executing Cleansing Earth", () => {
  beforeEach(() => {
    stubGlobals();
    globalThis.game = { ...globalThis.game, settings: { get: vi.fn(() => true) } };
    globalThis.CONFIG = { RegionBehavior: { dataModels: { [TERRAIN_BEHAVIOR_TYPE]: {}, [ZONE_EFFECT_BEHAVIOR_TYPE]: {} } } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("is offered for 3 actions with an ally in the emanation; not for 2 actions", () => {
    const w = world();
    const offered = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ family: "prose", entryKey: KEY, cost: 3 });
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 2, w.deps)).toEqual([]);
  });
  it("is NOT offered when no ally is in the emanation (an ally out of range, a foe, a neutral and a defeated ally do not count)", () => {
    const w = world();
    for (const k of ["ally", "ally2"]) w.combat.combatants = w.combat.combatants.filter((c) => c.id !== k);
    expect(buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps)).toEqual([]);
  });
  it("is not offered while the hourly use is spent, and not for a drifted text", () => {
    const spent = world({ frequencyValue: 0 });
    expect(buildNpcProseVocabulary(spent.combat, spent.combatant, 3, spent.deps)).toEqual([]);
    const drift = world();
    drift.item.system.description.value = drift.item.system.description.value.replace("20 temporary", "10 temporary");
    expect(buildNpcProseVocabulary(drift.combat, drift.combatant, 3, drift.deps)).toEqual([]);
  });

  it("creates ONE 30-ft enemy-only rubble zone for 60 seconds and gives the pack effect once to each ally in the emanation, to nobody else", async () => {
    const w = world();
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    expect(out.performed).toBe(true);
    expect(w.regions).toHaveLength(1);
    const zone = w.regions[0].flags[MODULE_ID].zone;
    expect(zone).toMatchObject({ sourceTokenId: "t-hermit", itemKey: KEY, followsSource: false });
    expect(zone.terrain).toMatchObject({ kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnlyOfTokenId: "t-hermit" });
    expect(w.regions[0].shapes[0]).toMatchObject({ type: "circle" });
    expect(w.given.map((g) => g.id).sort()).toEqual(["ally", "ally2"]);
    expect(w.given.every((g) => g.uuid === EFFECT_UUID)).toBe(true);
    expect(w.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });
  it("one ally that cannot be given the effect does not stop the others and is named for the GM", async () => {
    const w = world({ grants: { fail: ["ally"] } });
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    expect(out.performed).toBe(true);
    expect(w.given.map((g) => g.id)).toEqual(["ally2"]);
    expect(JSON.stringify(out)).toMatch(/could not|ally/);
  });
  it("every ally refusing the effect is a failed step, not a success: the zone stands, the card says partly applied, nothing claims 0 allies were helped", async () => {
    const w = world({ grants: { fail: ["ally", "ally2"] } });
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    const out = await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps);
    expect(out.performed).toBe(true);
    expect(w.regions).toHaveLength(1);
    expect(w.given).toEqual([]);
    expect(JSON.stringify(out)).toMatch(/partly applied|step failed/);
    expect(JSON.stringify(out)).not.toMatch(/effect on 0/);
  });
  it("is not performed (no zone, nothing spent) when no ally is left in the emanation at execution", async () => {
    const w = world();
    const [offered] = buildNpcProseVocabulary(w.combat, w.combatant, 3, w.deps);
    w.combat.combatants = w.combat.combatants.filter((c) => c.id !== "ally" && c.id !== "ally2");
    expect(await executeNpcProseCandidate(w.combat, w.combatant, offered, w.deps)).toEqual({ performed: false });
    expect(w.regions).toHaveLength(0);
    expect(w.given).toEqual([]);
    expect(w.item.update).not.toHaveBeenCalled();
  });
});
