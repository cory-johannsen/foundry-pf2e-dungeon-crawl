// #2316: the Desmohund's Glide and Flying Leap (scripts/combat-glide.mjs), driven through injected collaborators:
// the module never imports dungeon-combat.mjs (#2388). tests/dungeon-combat-glide.test.mjs runs the same abilities
// through the real core.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateGlideTable, setGlideTable } from "../scripts/npc-glide.mjs";
import { glideEntries, executeGlide } from "../scripts/combat-glide.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-glide-slice.json");
const TABLE = validateGlideTable(load("data/npc-glide-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

let n = 0;
const item = (pack, over = {}) => ({ ...structuredClone(pack), id: `i${n++}`, slug: null, toMessage: vi.fn(async () => {}), ...over });
class LiveConditions { constructor(i) { this.i = i; } [Symbol.iterator]() { return this.i[Symbol.iterator](); } }

/** An actor with a flag store in the live shape (getFlag returns the plain stored object). */
function setup({ elevation = 0, conditions = [], speed = 30, foeSquares = 8, plan = { waypoint: { cell: { gx: 6, gy: 0 }, steps: [] } }, moved = "moved", liveConditions = false, items } = {}) {
  const flags = {};
  const glide = item(slice.desmohund.glide);
  const leap = item(slice.desmohund.flyingLeap);
  const actor = {
    type: "npc", conditions: liveConditions ? new LiveConditions(conditions) : conditions,
    items: items ?? [glide, leap], itemTypes: { action: items ?? [glide, leap] },
    system: { movement: { speeds: { land: { value: speed } } } },
    getFlag: vi.fn((m, k) => flags[`${m}.${k}`]), setFlag: vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; }),
  };
  const token = { x: 0, y: 0, width: 1, height: 1, elevation };
  token.update = vi.fn(async function (changes) { Object.assign(this, changes); });
  const combatant = { id: "c1", name: "Desmohund", isDefeated: false, actor, token };
  const foe = { id: "f1", name: "Hero", isDefeated: false, token: { x: foeSquares * 100, y: 0, width: 1, height: 1 }, actor: {} };
  const combat = { id: "k1", round: 3, turn: 1, scene: { grid: { size: 100, distance: 5 } }, combatants: [combatant, foe] };
  const core = {
    detectableOpponents: vi.fn(() => [foe]),
    chebyshevSquares: vi.fn((a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 100),
    pf2eDistanceFeet: vi.fn((a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 100) * 5),
    planStrideToward: vi.fn(() => plan),
    stepToward: vi.fn(async () => { if (moved === "moved" || moved === "disrupted") token.x = 6 * 100; return moved; }),
    postNpcSelfUsage: vi.fn(async () => {}),
  };
  return { actor, token, combatant, foe, combat, core, glide, leap, flags };
}
const entriesFor = (s, remaining = 3) => s.actor.itemTypes.action.flatMap((it) => glideEntries(s.combat, s.combatant, it, remaining, s.core));
const run = (s, it) => executeGlide(s.combat, s.combatant, it, { family: it === s.leap ? "flyingLeap" : "glide" }, s.core);

beforeEach(() => setGlideTable(TABLE));

describe("glideEntries (the offer)", () => {
  it("offers Glide (1 action) and Flying Leap (2 actions) toward a foe beyond a Stride, as npcSelf entries", () => {
    const s = setup({ foeSquares: 10 });
    const out = entriesFor(s);
    expect(out.map((e) => [e.family, e.name, e.cost, e.slug])).toEqual([["glide", "Glide", 1, "glide"], ["flyingLeap", "Flying Leap", 2, "flying-leap"]]);
    expect(out[0]).toMatchObject({ itemId: s.glide.id, targetId: null, affectedIds: [], traits: [] });
    expect(out[0].summary).toMatch(/30 ft/);
    expect(out[1].summary).toMatch(/10 ft up/);
  });
  it("Flying Leap is for closing: not offered for a foe within a Stride, Glide still is", () => {
    const s = setup({ foeSquares: 5 });
    expect(entriesFor(s).map((e) => e.family)).toEqual(["glide"]);
  });
  it("respects the actions left", () => {
    const s = setup({ foeSquares: 10 });
    expect(entriesFor(s, 1).map((e) => e.family)).toEqual(["glide"]);
    expect(entriesFor(s, 0)).toEqual([]);
  });
  it.each(["immobilized", "grabbed", "restrained"])("neither is offered while %s (plain and live-shaped conditions)", (slug) => {
    for (const liveConditions of [false, true]) expect(entriesFor(setup({ conditions: [{ slug }], liveConditions, foeSquares: 10 }))).toEqual([]);
  });
  it("neither is offered with no forward cell (the stride plan fails) or with no foe", () => {
    for (const plan of ["already-there", "no-route", "blocked", "no-speed"]) expect(entriesFor(setup({ plan, foeSquares: 10 })), plan).toEqual([]);
    const s = setup({ foeSquares: 10 });
    s.core.detectableOpponents.mockReturnValue([]);
    expect(entriesFor(s)).toEqual([]);
  });
  it("plans the forward cell with the Glide's 30 ft, toward the nearest foe", () => {
    const s = setup({ foeSquares: 10 });
    const far = { ...s.foe, id: "f2", token: { x: 2000, y: 0, width: 1, height: 1 } };
    s.core.detectableOpponents.mockReturnValue([far, s.foe]);
    entriesFor(s);
    expect(s.core.planStrideToward).toHaveBeenCalledWith(s.combat, s.combatant, s.foe, 10, { maxFeet: 30 });
  });
  it("the Wereant Disciple's Flying Leap, a drifted text and a changed cost are not offered", () => {
    const wer = item(slice.wereantDisciple.flyingLeap);
    const drift = item(slice.desmohund.glide, { system: { ...slice.desmohund.glide.system, description: { value: "<p>Changed.</p>" } } });
    const cost = item(slice.desmohund.glide, { system: { ...slice.desmohund.glide.system, actions: { value: 2 } } });
    expect(entriesFor(setup({ items: [wer, drift, cost], foeSquares: 10 }))).toEqual([]);
  });
});

describe("executeGlide", () => {
  it("Glide moves up to 30 ft toward the nearest foe, lowers the elevation by 5, writes the glided flag and the usage card", async () => {
    const s = setup({ elevation: 10, foeSquares: 10 });
    const r = await run(s, s.glide);
    expect(s.core.stepToward).toHaveBeenCalledWith(s.combat, s.combatant, s.foe, 10, { maxFeet: 30 });
    expect(s.token.elevation).toBe(5);
    expect(s.token.update).toHaveBeenCalledWith({ elevation: 5 }, { pf2edcScripted: true });
    expect(s.actor.setFlag).toHaveBeenCalledWith(MODULE, "glidedTurn", { round: 3, turn: 1 });
    expect(s.core.postNpcSelfUsage).toHaveBeenCalledWith(s.glide);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(r.text).toMatch(/Glide/);
    expect(r.text).toMatch(/elevation 10 ft to 5 ft/);
  });
  it("a token on the ground stays there: no elevation write at all, never negative", async () => {
    const s = setup({ elevation: 0, foeSquares: 10 });
    await run(s, s.glide);
    expect(s.token.elevation).toBe(0);
    expect(s.token.update).not.toHaveBeenCalled();
    const low = setup({ elevation: 3, foeSquares: 10 });
    await run(low, low.glide);
    expect(low.token.elevation).toBe(0);
    for (const [changes] of low.token.update.mock.calls) expect(changes.elevation).toBeGreaterThanOrEqual(0);
  });
  it("a token whose elevation is missing or junk reads as the ground", async () => {
    for (const elevation of [undefined, null, "x"]) {
      const s = setup({ foeSquares: 10 });
      s.token.elevation = elevation;
      expect((await run(s, s.glide)).performed).toBe(true);
      expect(s.token.update).not.toHaveBeenCalled();
    }
  });
  it("Flying Leap rises 10 ft first, then glides, ending 5 ft below the peak", async () => {
    const s = setup({ elevation: 0, foeSquares: 10 });
    const order = [];
    s.token.update.mockImplementation(async function (c) { order.push(["update", c.elevation]); Object.assign(this, c); });
    s.core.stepToward.mockImplementation(async () => { order.push(["move", s.token.elevation]); s.token.x = 600; return "moved"; });
    const r = await run(s, s.leap);
    expect(order).toEqual([["update", 10], ["move", 10], ["update", 5]]);
    expect(s.token.elevation).toBe(5);
    expect(s.actor.setFlag).toHaveBeenCalledWith(MODULE, "glidedTurn", { round: 3, turn: 1 });
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/Flying Leap/);
    expect(r.text).toMatch(/10 ft up/);
  });
  it("a Glide whose move cannot be made spends nothing and undoes a Flying Leap's rise", async () => {
    for (const moved of ["no-route", "blocked", "no-speed", "already-there", "no-closer"]) {
      const s = setup({ elevation: 0, foeSquares: 10, moved });
      const r = await run(s, s.leap);
      expect(r, moved).toEqual({ performed: false });
      expect(s.token.elevation, moved).toBe(0);
      expect(s.actor.setFlag).not.toHaveBeenCalled();
      expect(s.core.postNpcSelfUsage).not.toHaveBeenCalled();
    }
  });
  it("a disrupted move still counts as the glide", async () => {
    const s = setup({ elevation: 5, foeSquares: 10, moved: "disrupted" });
    const r = await run(s, s.glide);
    expect(r.performed).toBe(true);
    expect(s.token.elevation).toBe(0);
    expect(s.actor.setFlag).toHaveBeenCalled();
  });
  it("re-reads everything now: Immobilized, a drifted text or no foe returns performed false and changes nothing", async () => {
    const stuck = setup({ elevation: 10, foeSquares: 10, conditions: [{ slug: "immobilized" }] });
    expect(await run(stuck, stuck.glide)).toEqual({ performed: false });
    expect(stuck.token.update).not.toHaveBeenCalled();
    const drifted = setup({ elevation: 10, foeSquares: 10 });
    drifted.glide.system.description.value = "<p>Changed.</p>";
    expect(await run(drifted, drifted.glide)).toEqual({ performed: false });
    const alone = setup({ elevation: 10, foeSquares: 10 });
    alone.core.detectableOpponents.mockReturnValue([]);
    expect(await run(alone, alone.glide)).toEqual({ performed: false });
    expect(alone.core.stepToward).not.toHaveBeenCalled();
  });
  it("a flag write that fails does not undo the move and never throws", async () => {
    const s = setup({ elevation: 10, foeSquares: 10 });
    s.actor.setFlag.mockRejectedValue(new Error("nope"));
    const r = await run(s, s.glide);
    expect(r.performed).toBe(true);
    expect(s.token.elevation).toBe(5);
  });
});
