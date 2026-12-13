// #2316: the Desmohund's Glide and Flying Leap through the real core (computeNpcSelfEntries offers them,
// executeNpcSelfCandidate runs them with the real stepToward), on the real pf2e 8.7.2 items.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { featActionCost } from "../scripts/combat-primitives.mjs";
import { validateGlideTable, setGlideTable, glideEntryFor } from "../scripts/npc-glide.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-glide-slice.json");
const TABLE = validateGlideTable(load("data/npc-glide-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

class LiveConditions { constructor(i) { this.i = i; } [Symbol.iterator]() { return this.i[Symbol.iterator](); } }

/** The pack item with a live id and update/toMessage; `slug` null as in the pack, or set as a prepared item has it. */
function realItem(pack, id, { live = false, patch = {} } = {}) {
  const base = structuredClone(pack);
  return {
    ...base, id, ...(live ? { slug: base.name.toLowerCase().replace(/ /g, "-") } : { slug: null }), ...patch,
    system: { ...base.system, frequency: null, ...(patch.system ?? {}) },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

function setup({ foeAt = 10, elevation = 0, items = null, live = false, conditions = [], speed = 30, width = 40 } = {}) {
  const glide = realItem(slice.desmohund.glide, "glide1", { live });
  const leap = realItem(slice.desmohund.flyingLeap, "leap1", { live });
  const mover = makeCombatant({ id: "dh", gx: 0, gy: 1, disposition: -1, speed, action: items ?? [glide, leap] });
  mover.actor.system.movement.speeds.land = { value: speed };
  mover.actor.conditions = live ? new LiveConditions(conditions) : conditions;
  mover.token.elevation = elevation;
  const flags = {};
  mover.actor.getFlag = (m, k) => flags[`${m}.${k}`];
  mover.actor.setFlag = vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; });
  const foe = makeCombatant({ id: "hero", gx: foeAt, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(mover, [foe], { picks: [], width, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, foe];
  return { mover, foe, combat, glide, leap, flags };
}
const offered = async (s, remaining = 3) => (await computeNpcSelfEntries(s.combat, s.mover, remaining)).filter((e) => e.family === "glide" || e.family === "flyingLeap");
const candidate = (e) => ({ type: "npcSelf", family: e.family, itemId: e.itemId, slug: e.slug, name: e.name, cost: e.cost, targetId: null });

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setGlideTable(TABLE);
});
afterEach(() => setGlideTable(null));

describe("the reviewed items cost what featActionCost reads", () => {
  it("Glide 1 and Flying Leap 2, matching the table", () => {
    expect(featActionCost(slice.desmohund.glide)).toBe(1);
    expect(featActionCost(slice.desmohund.flyingLeap)).toBe(2);
    expect(glideEntryFor(slice.desmohund.glide, TABLE).cost).toBe(1);
    expect(glideEntryFor(slice.desmohund.flyingLeap, TABLE).cost).toBe(2);
  });
});

describe("the offer through computeNpcSelfEntries", () => {
  it.each([[false], [true]])("a Desmohund 50 ft from a foe is offered Glide and Flying Leap (live shape %s)", async (live) => {
    const out = await offered(setup({ live }));
    expect(out.map((e) => [e.family, e.cost, e.itemId])).toEqual([["glide", 1, "glide1"], ["flyingLeap", 2, "leap1"]]);
  });
  it("only Glide for a foe within a Stride, only Glide with one action left", async () => {
    expect((await offered(setup({ foeAt: 5 }))).map((e) => e.family)).toEqual(["glide"]);
    expect((await offered(setup(), 1)).map((e) => e.family)).toEqual(["glide"]);
  });
  it("nothing while Immobilized, beside a foe, with no Speed, or for the Wereant Disciple's Flying Leap", async () => {
    expect(await offered(setup({ conditions: [{ slug: "immobilized" }] }))).toEqual([]);
    expect(await offered(setup({ conditions: [{ slug: "restrained" }], live: true }))).toEqual([]);
    expect(await offered(setup({ foeAt: 1 }))).toEqual([]);
    expect(await offered(setup({ speed: 0 }))).toEqual([]);
    const wer = realItem(slice.wereantDisciple.flyingLeap, "w1");
    expect(await offered(setup({ items: [wer] }))).toEqual([]);
  });
  it("the offer needs the table loaded: an empty table offers nothing", async () => {
    setGlideTable([]);
    expect(await offered(setup())).toEqual([]);
  });
});

describe("the execution through executeNpcSelfCandidate", () => {
  it("Glide strides 30 ft toward the foe and sinks 5 ft, from elevation 10 to 5", async () => {
    const s = setup({ elevation: 10 });
    const [glide] = await offered(s);
    const r = await executeNpcSelfCandidate(s.combat, s.mover, candidate(glide));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(s.mover.token.x).toBe(6 * G);
    expect(s.mover.token.elevation).toBe(5);
    expect(s.flags[`${MODULE}.glidedTurn`]).toEqual({ round: 1, turn: 0 });
    expect(s.glide.toMessage).toHaveBeenCalled();
  });
  it("Glide stops adjacent to a close foe, short of the 30 ft", async () => {
    const s = setup({ foeAt: 5, elevation: 5 });
    const [glide] = await offered(s);
    await executeNpcSelfCandidate(s.combat, s.mover, candidate(glide));
    expect(s.mover.token.x).toBe(4 * G);
    expect(s.mover.token.elevation).toBe(0);
  });
  it("Flying Leap rises to 10, glides 30 ft, ends at 5; a token on the ground never goes negative", async () => {
    const s = setup();
    const leap = (await offered(s)).find((e) => e.family === "flyingLeap");
    const r = await executeNpcSelfCandidate(s.combat, s.mover, candidate(leap));
    expect(r.performed).toBe(true);
    expect(s.mover.token.x).toBe(6 * G);
    expect(s.mover.token.elevation).toBe(5);
    expect(s.mover.token.update.mock.calls.map(([c]) => c.elevation).filter((e) => e !== undefined)).toEqual([10, 5]);
    const ground = setup();
    const [glide] = await offered(ground);
    await executeNpcSelfCandidate(ground.combat, ground.mover, candidate(glide));
    expect(ground.mover.token.elevation).toBe(0);
    expect(ground.mover.token.update.mock.calls.every(([c]) => c.elevation === undefined)).toBe(true);
  });
  it("re-reads the Immobilized condition at execution: nothing moves and nothing is spent", async () => {
    const s = setup({ elevation: 10 });
    const [glide] = await offered(s);
    s.mover.actor.conditions = [{ slug: "immobilized" }];
    expect(await executeNpcSelfCandidate(s.combat, s.mover, candidate(glide))).toEqual({ performed: false });
    expect(s.mover.token.x).toBe(0);
    expect(s.mover.token.elevation).toBe(10);
    expect(s.glide.toMessage).not.toHaveBeenCalled();
  });
});
