import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseMovementAbility, describeNpcMove, npcMoveBudget, REVIEWED_RIDER_HASHES } from "../scripts/npc-move-parse.mjs";
import { validateMoveSaveTable, setMoveSaveTable, moveSaveDescriptor } from "../scripts/npc-move-save.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { computeNpcMoveEntries, executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { npcMoveDescriptorFor, planNpcMove } from "../scripts/combat-leaves-4.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3258 Task 2: the Bog Strider's Water Sprint (pf2e 8.7.2, 3 actions, descriptionHash 15ce36722e559f): "Strides up to three times in a
// straight line across smooth water. They can make a single Strike against a creature at the end of this movement."
// STORAGE PATH (the plan left it to the builder): the move-save table (data/npc-move-save-abilities.json) cannot hold the row, because every
// entry there needs a `save`, `degrees` and an affected `set`, and Water Sprint has none; the move grammar's own reviewed-text path
// (npc-move-parse.mjs REVIEWED_RIDER_HASHES, pinned by `descriptionHash` and the action cost 3) does: it reads the two sentences and builds
// the ordinary move plan (repeat 3, straightLine, an end Strike) plus `overWaterOnly: true`. The same field is also accepted, as a boolean
// defaulting to false, in the move-save table's `move` object (validateMoveSaveTable), the one other place a move object is validated.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = read("tests/fixtures/npc-move-ability-slice.json").entries;
const sprintFixture = slice.find((e) => e.actor === "Bog Strider" && e.name === "Water Sprint");
const sprintItem = () => ({ name: "Water Sprint", ...structuredClone(sprintFixture.item) });
const withText = (html, actions = 3) => { const i = sprintItem(); i.system.description.value = html; i.system.actions.value = actions; return i; };

describe("the Water Sprint row parses as a reviewed, hash-pinned move", () => {
  it("the fixture is the pf2e 8.7.2 text with hash 15ce36722e559f and its expected kind is move", () => {
    expect(descriptionHash(sprintItem().system.description.value)).toBe("15ce36722e559f");
    expect(sprintFixture.expected).toBe("move");
    expect(REVIEWED_RIDER_HASHES["15ce36722e559f"]).toEqual({ id: "water-sprint", cost: 3 });
  });
  it("is offered as a 3-action land move: three Strides, straight line, over smooth water, then one melee Strike at the end", () => {
    const d = parseMovementAbility(sprintItem());
    expect(d).toMatchObject({ cost: 3, frequency: null, rechargeFormula: null, mode: "auto" });
    expect(d.plan).toMatchObject({ kind: "move", modes: ["land"], speedFactor: 1, repeat: 3, fixedFeet: null, bonusFeet: 0, straightLine: true, overWaterOnly: true, suppressReactions: false, strike: { limbs: [], timing: "end" } });
  });
  it("a changed text matches nothing (the same sentences with another creature, a changed number, or a missing Strike sentence)", () => {
    const html = sprintFixture.item.system.description.value;
    expect(parseMovementAbility(withText(html.replace("bog strider", "frog")))).toBeNull();
    expect(parseMovementAbility(withText(html.replace("three times", "twice")))).toBeNull();
    expect(parseMovementAbility(withText(html.replace(" across smooth water", "")))).toBeNull();
    expect(parseMovementAbility(withText("<p>The bog strider Strides up to three times in a straight line across smooth water.</p>"))).toBeNull();
  });
  it("the action cost is pinned too: 2 actions is not the reviewed ability", () => {
    expect(parseMovementAbility(withText(sprintFixture.item.system.description.value, 2))).toBeNull();
  });
  it("no other plan carries the field (it is absent, never false, so every other entry is unchanged)", () => {
    const stride = parseMovementAbility({ type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: "<p>The horse Strides twice.</p>" } } });
    expect("overWaterOnly" in stride.plan).toBe(false);
  });
  it("the budget is three Strides' worth of squares; the description says it needs smooth water", () => {
    const d = parseMovementAbility(sprintItem());
    expect(npcMoveBudget(d.plan, { land: 25 }, 5)).toEqual({ mode: "land", squares: 15, feet: 75 });
    expect(describeNpcMove(d.plan, { mode: "land", feet: 75, posture: "approach", targetName: "Hero" })).toMatch(/three times.*straight line.*smooth water.*then Strike/);
  });
});

describe("overWaterOnly in the move-save table's move object", () => {
  const table = read("data/npc-move-save-abilities.json");
  const row = (move) => ({ ...structuredClone(table), entries: [{ ...structuredClone(table.entries[0]), move: { ...table.entries[0].move, ...move } }] });
  it("is a boolean when present (default false) and anything else is a problem", () => {
    expect(validateMoveSaveTable(row({ overWaterOnly: true })).problems).toEqual([]);
    expect(validateMoveSaveTable(row({ overWaterOnly: false })).problems).toEqual([]);
    expect(validateMoveSaveTable(table).problems).toEqual([]);
    expect(validateMoveSaveTable(row({ overWaterOnly: "yes" })).problems.join(" ")).toMatch(/overWaterOnly must be a boolean/);
  });
});

// ---- the planner and the offer, in a live-shaped scene -----------------------------------------------------------------------------------
describe("a move-save row with overWaterOnly carries the field into its plan, and the planner enforces it for a plain move too", () => {
  const saveSlice = read("tests/fixtures/npc-move-save-slice.json").entries;
  const heavy = saveSlice.find((e) => e.name === "Heavy Stride");
  const table = (overWaterOnly) => {
    const t = structuredClone(read("data/npc-move-save-abilities.json"));
    const e = t.entries.find((x) => x.name === "Heavy Stride");
    if (overWaterOnly !== undefined) e.move.overWaterOnly = overWaterOnly;
    return validateMoveSaveTable(t).entries;
  };
  afterEach(() => setMoveSaveTable(null));
  const item = () => Object.assign(structuredClone({ ...heavy.item, id: "hs" }), { slug: null });
  it("true is carried, false and absent leave the plan field absent", () => {
    for (const [value, expected] of [[true, true], [false, undefined], [undefined, undefined]]) {
      setMoveSaveTable(table(value));
      const d = moveSaveDescriptor(makeCombatant({ id: "x", gx: 0, gy: 0, disposition: -1 }), item());
      expect(d.plan.overWaterOnly, String(value)).toBe(expected);
    }
  });
  it("planNpcMove refuses the plain move with no smooth water line and allows it over water", () => {
    setMoveSaveTable(table(true));
    const make = (regions) => {
      const w = setup({ regions });
      w.mover.actor.items = [];
      w.mover.actor.flags = { "pf2e-dungeon-crawl": { walkOnWater: true } };
      return { ...w, d: moveSaveDescriptor(w.mover, item()) };
    };
    const dry = make([]);
    expect(planNpcMove(dry.combat, dry.mover, dry.d, "approach", dry.t)).toMatchObject({ ok: false, reason: "not-smooth-water" });
    const wet = make([region("water", row(1, 9))]);
    expect(planNpcMove(wet.combat, wet.mover, wet.d, "approach", wet.t).ok).toBe(true);
  });
});

const MOD = "pf2e-dungeon-crawl";
/** A terrain Region of `kind` over grid `cells` ([gx, gy]); the fixture grid is 100 px. Optionally a PF2e difficult-terrain feature. */
const region = (kind, cells) => ({
  behaviors: [{ type: `${MOD}.terrain`, system: { kind } }],
  testPoint: ({ x, y }) => cells.some(([gx, gy]) => Math.floor(x / 100) === gx && Math.floor(y / 100) === gy),
});
const difficult = (cells) => ({
  behaviors: [{ type: "environmentFeature", system: { terrain: { difficult: 1 } } }],
  testPoint: ({ x, y }) => cells.some(([gx, gy]) => Math.floor(x / 100) === gx && Math.floor(y / 100) === gy),
});
const row = (from, to, gy = 0) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, gy]);
const STRIDE_BOG = "<p>The bog strider can stand and move on the surface of water or other liquids without falling through. The bog strider can go underwater if they wish, but they must @UUID[Compendium.pf2e.actionspf2e.Item.Swim] to do so.</p>";
const waterStride = (html = STRIDE_BOG) => ({ name: "Water Stride", type: "action", slug: null, system: { slug: null, actionType: { value: "passive" }, description: { value: html } } });
const jaws = () => {
  const s = makeStrike(makeWeapon({ id: "jaws-w", slug: "jaws" }));
  s.label = "Jaws";
  for (const v of s.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  return s;
};
const hero = (id, gx) => { const c = makeCombatant({ id, gx, gy: 0, disposition: 1 }); c.token.elevation = 0; return c; };

/** A Bog Strider (speed 25) at (0,0), the hero at (10,0), the given Regions; `walker` gives it the live Water Stride passive. */
function setup({ regions = [], walker = true, stride = STRIDE_BOG, actions = 3, hx = 10, speed = 25 } = {}) {
  const item = Object.assign(sprintItem(), { id: "ws", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
  const t = hero("t", hx);
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 0, disposition: -1, action: [item], actions: [jaws()] });
  mover.actor.type = "npc";
  mover.actor.system.movement.speeds = { land: { value: speed } };
  mover.actor.items = walker ? [waterStride(stride)] : [];
  mover.token.elevation = 0;
  const combat = makeCombat(mover, [t], { picks: [], width: 14, actionsRemaining: actions, mapIncrement: 0 });
  combat.scene.height = 100;
  combat.scene.regions = regions;
  combat.turns = [mover, t];
  combat.combatants = Object.assign([mover, t], { get: (id) => [mover, t].find((c) => c.id === id) });
  return { combat, mover, t, item, descriptor: npcMoveDescriptorFor(combat, mover, item) };
}
const offered = ({ combat, mover, t }, actions = 3) => computeNpcMoveEntries(combat, mover, [t], actions).filter((e) => e.itemId === "ws");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; return this; } async alter() { return { total: 14 }; } }];
});
afterEach(() => { vi.restoreAllMocks(); });

describe("planNpcMove: Water Sprint needs a clean water line (fail closed)", () => {
  const water = region("water", row(1, 9));
  it("a clean water line to the foe plans a Strike move; its steps are all water squares", () => {
    const w = setup({ regions: [water] });
    const planned = planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t);
    expect(planned).toMatchObject({ ok: true, kind: "strike" });
    expect(planned.steps.length).toBeGreaterThan(5);
    expect(planned.steps.every((c) => c.gx >= 1 && c.gx <= 9 && c.gy === 0)).toBe(true);
    expect(planned.steps.at(-1).gx).toBe(9);
  });
  it("a land square in the line: not planned", () => {
    const w = setup({ regions: [region("water", [...row(1, 4), ...row(6, 9)])] });
    expect(planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t)).toMatchObject({ ok: false, reason: "not-smooth-water" });
  });
  it("a difficult square over the water: not planned (the plain Stride across it still costs extra, the sprint is not offered)", () => {
    const w = setup({ regions: [water, difficult([[4, 0]])] });
    expect(planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t)).toMatchObject({ ok: false, reason: "not-smooth-water" });
  });
  it("no terrain Regions at all (the line cannot be drawn): not planned", () => {
    const w = setup({ regions: [] });
    expect(planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t)).toMatchObject({ ok: false, reason: "not-smooth-water" });
  });
  it("lava in the line: not planned", () => {
    const w = setup({ regions: [water, region("lava", [[5, 0]])] });
    expect(planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t).ok).toBe(false);
  });
  it("a Bog Strider whose Water Stride text changed cannot cross the water: not planned", () => {
    const w = setup({ regions: [water], stride: STRIDE_BOG.replace("stand and move on", "sink beneath") });
    expect(planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t).ok).toBe(false);
  });
  it("a foe on dry ground beside the water is reachable: the line ends on the last water square", () => {
    const w = setup({ regions: [water], hx: 10 });
    expect(planNpcMove(w.combat, w.mover, w.descriptor, "approach", w.t).steps.at(-1)).toMatchObject({ gx: 9, gy: 0 });
  });
});

describe("the offer", () => {
  const water = region("water", row(1, 9));
  it("is offered to a Bog Strider with a foe at the end of a clean water line, as one 3-action strike entry", () => {
    const w = setup({ regions: [water] });
    const e = offered(w);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: "strike", cost: 3 });
    expect(e[0].strikeOptions).toEqual([{ posture: "approach", targetId: "t" }]);
  });
  it("is not offered with fewer than 3 actions, with no foe, over land, or with a land square in the line", () => {
    expect(offered(setup({ regions: [water] }), 2)).toHaveLength(0);
    const w = setup({ regions: [water] });
    expect(computeNpcMoveEntries(w.combat, w.mover, [], 3).filter((e) => e.itemId === "ws")).toHaveLength(0);
    expect(offered(setup({ regions: [] }))).toHaveLength(0);
    expect(offered(setup({ regions: [region("water", [...row(1, 4), ...row(6, 9)])] }))).toHaveLength(0);
  });
  it("a creature with no water-walking source is not offered it even where the line is all water", () => {
    expect(offered(setup({ regions: [water], walker: false }))).toHaveLength(0);
  });
  it("executes three Strides' worth of movement (the full line) and then one Strike through the existing executor", async () => {
    const w = setup({ regions: [water] });
    const strike = w.mover.actor.system.actions[0];
    const result = await executeNpcMoveCandidate(w.combat, w.mover, { itemId: "ws", posture: "approach", targetId: "t", cost: 3 });
    expect(result.performed).toBe(true);
    expect(result.attacks).toBe(1);
    expect(strike.variants.map((v) => v.roll.mock.calls.length)).toEqual([1, 0, 0]);
    expect(Math.round(w.mover.token.x / 100)).toBe(9);
  });
});

const data = checkPf2eDataDir();
describe("the pin is the pf2e 8.7.2 pack text", () => {
  it.skipIf(data.missing)("Bog Strider's Water Sprint has the pinned hash and 3 actions", () => {
    const bog = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary-2/bog-strider.json`, "utf8"));
    const item = bog.items.find((i) => i.name === "Water Sprint");
    expect(descriptionHash(item.system.description.value)).toBe("15ce36722e559f");
    expect(item.system.actions.value).toBe(3);
    expect(parseMovementAbility(item)?.plan?.overWaterOnly).toBe(true);
  });
});
