import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";
import { allyMatchesBuffFilter, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, allyAreaEntryFor } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #4549 Task 1: Chief Sootscale's Bark Orders and the Munagola's Flight Commander of Dis as ally-area rows, and the new `hasFlySpeed` filter,
// against the REAL pf2e 8.7.2 item texts and effects (tests/fixtures/npc-ally-area-slice.json). Creature names in the fixtures are made up.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const raw = load("data/npc-ally-area-effects.json");
const schema = load("data/schema/npc-ally-area-effects.schema.json");
const { entries, problems } = validateAllyAreaTable(raw);
const BARK = "1e2f748626ee49";
const FLIGHT = "05e7c28521ab32";
const uuidOf = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;

const effectDocs = {};
for (const [id, e] of Object.entries(slice.effects)) {
  effectDocs[uuidOf(id)] = { slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: e.name, system: { rules: e.rules, duration: e.duration }, toObject() { return { name: this.name, type: "effect", system: { rules: e.rules, duration: e.duration, slug: this.slug } }; } };
}
beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.game = { time: { worldTime: 1000 } };
  globalThis.fromUuid = async (uuid) => effectDocs[uuid] ?? null;
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

// `fly` = the LIVE shape (`system.movement.speeds.fly.value`, what moverSpeedsOf reads); `otherSpeeds` = the compendium shape (`system.attributes.speed.otherSpeeds`).
function actorOf({ name = "x", traits = [], conditions = [], items = [], fly = null, otherSpeeds = null, level = 1 } = {}) {
  return {
    type: "npc", name, items, itemTypes: { action: items, effect: [], melee: [] }, conditions, flags: {},
    traits: new Set(traits),
    attributes: { immunities: [] },
    system: {
      traits: { value: traits }, details: { level: { value: level }, languages: { value: ["common"], details: "" } }, attributes: { hp: { value: 10, max: 10 }, ...(otherSpeeds ? { speed: { otherSpeeds } } : {}) },
      ...(fly === null ? {} : { movement: { speeds: { land: { value: 25 }, fly: { value: fly } } } }),
    },
  };
}
const at = (gx, gy) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition: -1 });
const mate = (id, gx, gy, opts = {}) => ({ id, name: id, actor: actorOf({ name: id, ...opts }), isDefeated: false, token: at(gx, gy) });
function setup(item, { self = {}, others = [] } = {}) {
  const actor = actorOf({ name: "cmd", items: [item], ...self });
  const combatant = { id: "cmd", name: "cmd", actor, token: at(0, 0), isDefeated: false };
  const combat = { round: 1, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [combatant, ...others], getFlag: () => undefined };
  return { combat, combatant };
}
const real = (hash, id, slug) => {
  const f = slice.entries.find((x) => x.descriptionHash === hash);
  return { ...structuredClone(f.item), id, uuid: `Actor.cmd.Item.${id}`, slug };
};
const offered = (ctx) => computeNpcSelfEntries(ctx.combat, ctx.combatant, 3);

describe("the hasFlySpeed filter (#4549)", () => {
  const check = (filters) => validateAllyAreaTable({ entries: [{ ...structuredClone(raw.entries.find((e) => e.key === "ally-area|dire-warning")), filters }] }).problems.join("\n");
  it("validates with no other field, in the runtime validator and the JSON schema", () => {
    expect(check([{ type: "hasFlySpeed" }])).toBe("");
    expect(check([{ type: "hasFlySpeed", value: 1 }])).toMatch(/unknown field/);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const row = structuredClone(raw);
    row.entries.find((e) => e.key === "ally-area|dire-warning").filters = [{ type: "hasFlySpeed" }];
    expect(validate(row), JSON.stringify(validate.errors)).toBe(true);
    row.entries.find((e) => e.key === "ally-area|dire-warning").filters = [{ type: "hasFlySpeed", value: 1 }];
    expect(validate(row)).toBe(false);
  });
  it("is true for a creature with a fly Speed (live shape), false without one, false when speeds are unreadable", () => {
    const f = { type: "hasFlySpeed" };
    expect(allyMatchesBuffFilter(f, actorOf({ fly: 40 }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(f, actorOf({ fly: 0 }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(f, actorOf({}), actorOf())).toBe(false); // no movement data at all
    expect(allyMatchesBuffFilter(f, null, actorOf())).toBe(false);
  });
  it("reads the live shape only: a creature that has the Speed ONLY in the compendium shape (otherSpeeds) is not matched (a live actor derives system.movement.speeds from it)", () => {
    expect(allyMatchesBuffFilter({ type: "hasFlySpeed" }, actorOf({ otherSpeeds: [{ type: "fly", value: 40 }] }), actorOf())).toBe(false);
  });
});

describe("the two new rows (#4549)", () => {
  const entry = (hash) => entries.find((e) => e.descriptionHash === hash);
  it("validate, are pinned to the real item text and fixture, and the effects are the pack's own", () => {
    expect(problems).toEqual([]);
    for (const [hash, id] of [[BARK, "Hv4NO0HADyAAdS4F"], [FLIGHT, "GEsoUTaZGcM0tCiZ"]]) {
      const e = entry(hash);
      const f = slice.entries.find((x) => x.descriptionHash === hash);
      expect(descriptionHash(f.item.system.description.value)).toBe(hash);
      expect(allyAreaEntryFor(f.item, entries)).toBe(e);
      expect(e.effectUuid).toBe(uuidOf(id));
      expect(e.distanceFeet).toBe(30);
      expect(e.cost).toBe(1);
    }
    expect(entry(BARK)).toMatchObject({ name: "Bark Orders", includeSelf: false, filters: [{ type: "ancestryOrTrait", value: "kobold" }, { type: "notDeafened" }] });
    expect(entry(FLIGHT)).toMatchObject({ name: "Flight Commander of Dis", includeSelf: true, filters: [{ type: "ancestryOrTrait", value: "unholy" }, { type: "notDeafened" }, { type: "hasFlySpeed" }] });
  });
  it("a changed text disables the row, and the Hold Sergeant / Laslunn Bark Orders texts do not match it", () => {
    const f = slice.entries.find((x) => x.descriptionHash === BARK);
    const changed = { ...f.item, system: { ...f.item.system, description: { value: f.item.system.description.value.replace("+1 status bonus", "+2 status bonus") } } };
    expect(allyAreaEntryFor(changed, entries)).toBeNull();
  });
  it("Bark Orders offers the kobold allies, never a deaf kobold, a non-kobold, the Sootscale itself, an opponent-range one", async () => {
    const item = real(BARK, "bo1", "bark-orders");
    const ctx = setup(item, { self: { traits: ["kobold"] }, others: [mate("k1", 2, 0, { traits: ["kobold"] }), mate("deaf", 3, 0, { traits: ["kobold"], conditions: [{ slug: "deafened" }] }), mate("orc", 4, 0, { traits: ["orc"] }), mate("far", 20, 0, { traits: ["kobold"] })] });
    const list = await offered(ctx);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ family: "allyEffectArea", affectedIds: ["k1"], cost: 1 });
  });
  it("Flight Commander of Dis includes the Munagola (an unholy creature with a fly Speed, as the real one is) and an unholy ally with a fly Speed, and not an unholy ally without one, a deaf one or a holy one", async () => {
    const item = real(FLIGHT, "fc1", "flight-commander-of-dis");
    const ctx = setup(item, { self: { traits: ["fiend", "unholy"], fly: 40 }, others: [mate("imp", 2, 0, { traits: ["unholy"], fly: 40 }), mate("walker", 3, 0, { traits: ["unholy"], fly: 0 }), mate("deafImp", 4, 0, { traits: ["unholy"], fly: 40, conditions: [{ slug: "deafened" }] }), mate("holy", 5, 0, { traits: ["holy"], fly: 40 })] });
    const list = await offered(ctx);
    expect(list).toHaveLength(1);
    expect(list[0].affectedIds).toEqual(["cmd", "imp"]);
  });
  it("a non-unholy ally with a fly Speed is not in the offer (the effect's own predicate would keep the bonus off it anyway)", async () => {
    const item = real(FLIGHT, "fc2", "flight-commander-of-dis");
    const ctx = setup(item, { self: { traits: ["unholy"], fly: 40 }, others: [mate("bird", 2, 0, { traits: ["animal"], fly: 40 })] });
    expect((await offered(ctx))[0].affectedIds).toEqual(["cmd"]);
  });
  it("the filters apply to the Munagola too (the resolver's existing rule for every includeSelf row): one with no fly Speed is not offered a +20 fly bonus, and with nobody else to reach nothing is offered", async () => {
    const item = real(FLIGHT, "fc3", "flight-commander-of-dis");
    expect(await offered(setup(item, { self: { traits: ["unholy"], fly: null }, others: [mate("imp", 2, 0, { traits: ["unholy"], fly: 40 })] }))).toHaveLength(1);
    expect(await offered(setup(item, { self: { traits: ["unholy"], fly: null }, others: [] }))).toEqual([]);
  });
  it("the Munagola's effect keeps its +20 fly bonus behind the unholy predicate and 1 round turn-start; Bark Orders' is +1 attack and +1 vs fear", () => {
    expect(slice.effects.GEsoUTaZGcM0tCiZ.rules).toEqual([{ key: "FlatModifier", predicate: ["self:trait:unholy"], selector: ["fly-speed"], type: "status", value: 20 }]);
    expect(slice.effects.GEsoUTaZGcM0tCiZ.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(slice.effects.Hv4NO0HADyAAdS4F.rules).toMatchObject([{ selector: "attack", type: "status", value: 1 }, { selector: "saving-throw", type: "status", value: 1, predicate: ["fear"] }]);
  });
});
