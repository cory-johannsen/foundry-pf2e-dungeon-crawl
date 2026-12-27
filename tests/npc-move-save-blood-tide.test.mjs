/**
 * #3849: Blood Tide (Tide Giant, pf2e 8.7.2, Monster Core 2): "The tide giant Swims, or Swims twice if their cloak of high tide is active. ...
 * @Damage[2d8[piercing],2d6[bleed]] damage (@Check[reflex|dc:24|basic] save) to each enemy the giant moves within 10 feet of during their
 * movement. Each creature can be affected only once during a single use of Blood Tide." The item is the REAL pack item (tests/fixtures/
 * npc-move-save-slice.json). Live shapes: `actor.rollOptions.all["cloak-of-high-tide"]` is a boolean present only while the cloak is on; a
 * combatant's token is a TokenDocument (`x`/`y` pixels, `width`/`height` cells); size is the slug `system.traits.size.value`; the walked path is
 * an Array of `{ gx, gy }` cells including the start; the damage line has no `options:area-damage`, so the damage is not area damage.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  validateMoveSaveTable, setMoveSaveTable, moveSaveDescriptor, moveSaveEntryFor, passbySet, setFor, SETS,
} from "../scripts/npc-move-save.mjs";
import { applyMoveDamage, finishMoveSave } from "../scripts/npc-move-save-execute.mjs";
import { executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = read("data/npc-move-save-abilities.json");
const { entries } = validateMoveSaveTable(raw);
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const real = slice.find((s) => s.name === "Blood Tide");
const bloodTide = () => entries.find((e) => e.name === "Blood Tide");
const itemOf = (extra = {}) => Object.assign(structuredClone({ ...real.item, id: "bt1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }, extra);
const row = (cells) => cells.map(([gx, gy]) => ({ gx, gy }));
const ids = (list) => list.map((c) => c.id);

const mk = (id, gx, gy, disposition) => {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.token.elevation = 0;
  return c;
};
/** A creature whose Reflex save rolls `degree` (0 critical failure .. 3 critical success); the chat card carries the outcome, as the module's save reader expects. */
const withSave = (c, degree) => {
  const outcome = ["criticalFailure", "failure", "success", "criticalSuccess"][degree];
  c.actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); return { degreeOfSuccess: degree }; }) } };
  return c;
};

describe("the pack facts this row stands on", () => {
  it("the real item is two actions, primal and water, and its text says Swims, twice with the cloak, 10 feet, DC 24 basic Reflex, once per use", () => {
    expect(real.item.system.actions.value).toBe(2);
    expect(real.item.system.traits.value).toEqual(["primal", "water"]);
    const text = real.item.system.description.value;
    expect(text).toContain("The tide giant Swims, or Swims twice if their cloak of high tide is active.");
    expect(text).toContain("@Damage[2d8[piercing],2d6[bleed]]");
    expect(text).toContain("@Check[reflex|dc:24|basic]");
    expect(text).toContain("to each enemy the giant moves within 10 feet of during their movement");
    expect(text).toContain("Each creature can be affected only once during a single use of Blood Tide.");
    expect(text).not.toContain("area-damage");
  });
});

describe("the Blood Tide row", () => {
  it("is in the table, pinned to the real item's hash, and the table still validates with no problems", () => {
    expect(validateMoveSaveTable(raw).problems).toEqual([]);
    expect(SETS).toContain("passby");
    const e = bloodTide();
    expect(e).toBeDefined();
    expect(e.key).toBe("move-save|blood-tide|tide-giant");
    expect(e.descriptionHash).toBe(real.descriptionHash);
    expect(e).toMatchObject({ cost: 2, set: "passby", setParams: { feet: 10 }, foesOnly: true, aiOffered: true, save: { type: "reflex", dc: 24, traits: [] } });
    expect(e.move).toMatchObject({ modes: ["swim"], repeat: 1, repeatWhen: { cloakActive: 2 }, speedFactor: 1, straightLine: false });
    expect(e.move.overWaterOnly).toBeUndefined();
    expect(e.damage).toEqual([{ formula: "2d8", type: "piercing" }, { formula: "2d6", type: "bleed" }]);
    for (const d of ["criticalSuccess", "success", "failure", "criticalFailure"]) expect(e.degrees[d]).toEqual({ none: true });
  });
  it("matches the real item, and not a changed text (the row stays off)", () => {
    setMoveSaveTable(entries);
    expect(moveSaveEntryFor(itemOf())?.name).toBe("Blood Tide");
    const changed = itemOf();
    changed.system.description.value = changed.system.description.value.replace("2d8", "3d8");
    expect(moveSaveEntryFor(changed)).toBeNull();
    const dc = itemOf();
    dc.system.description.value = dc.system.description.value.replace("dc:24", "dc:30");
    expect(moveSaveEntryFor(dc)).toBeNull();
    setMoveSaveTable(null);
  });
});

describe("the validator", () => {
  const base = () => structuredClone(bloodTide());
  const check = (edit) => { const e = base(); edit(e); return validateMoveSaveTable({ entries: [e] }); };
  it("accepts the new fields", () => {
    expect(check(() => {}).problems).toEqual([]);
  });
  it("passby needs setParams.feet, like near", () => {
    expect(check((e) => { delete e.setParams; }).problems.join(" ")).toMatch(/passby entry needs setParams\.feet/);
    expect(check((e) => { e.setParams = { feet: 0 }; }).problems.join(" ")).toMatch(/setParams\.feet/);
    expect(check((e) => { e.setParams = { feet: 10, extra: 1 }; }).problems.join(" ")).toMatch(/unknown field/);
  });
  it("foesOnly must be a boolean", () => {
    expect(check((e) => { e.foesOnly = "yes"; }).problems.join(" ")).toMatch(/foesOnly must be a boolean/);
    expect(check((e) => { e.foesOnly = false; }).problems).toEqual([]);
  });
  it("damage must be a non-empty array of { formula, type }, and is refused on a strikeDamage or trample row", () => {
    expect(check((e) => { e.damage = []; }).problems.join(" ")).toMatch(/damage must be a non-empty array/);
    expect(check((e) => { e.damage = [{ formula: "2d8" }]; }).problems.join(" ")).toMatch(/damage needs/);
    expect(check((e) => { e.damage = [{ formula: "banana", type: "piercing" }]; }).problems.join(" ")).toMatch(/damage needs/);
    expect(check((e) => { e.damage = [{ formula: "2d8", type: "piercing", extra: 1 }]; }).problems.join(" ")).toMatch(/unknown field/);
    expect(check((e) => { e.strikeDamage = { limb: "jaws" }; e.set = "path"; delete e.setParams; }).problems.join(" ")).toMatch(/damage is not for a strikeDamage entry/);
    expect(check((e) => { e.set = "trample"; delete e.setParams; e.trample = { maxSize: "huge", limb: "body", mode: "swim" }; }).problems.join(" ")).toMatch(/damage is not for a trample entry/);
  });
  it("repeatWhen is { cloakActive: positive integer } and nothing else", () => {
    expect(check((e) => { e.move.repeatWhen = { cloakActive: 0 }; }).problems.join(" ")).toMatch(/repeatWhen/);
    expect(check((e) => { e.move.repeatWhen = { cloakActive: 2, other: 3 }; }).problems.join(" ")).toMatch(/repeatWhen/);
    expect(check((e) => { e.move.repeatWhen = { somethingElse: 2 }; }).problems.join(" ")).toMatch(/repeatWhen/);
    expect(check((e) => { e.move.repeatWhen = 2; }).problems.join(" ")).toMatch(/repeatWhen/);
  });
  it("the other fields are refused on a row of another set, as before: setParams on a path row, none of the new ones needed", () => {
    expect(check((e) => { e.set = "path"; }).problems.join(" ")).toMatch(/setParams is only for/);
  });
  it("a row with none of the new fields validates as before", () => {
    const heavy = entries.find((e) => e.name === "Heavy Stride");
    expect(heavy.damage).toBeUndefined();
    expect(heavy.foesOnly).toBeUndefined();
    expect(heavy.move.repeatWhen).toBeUndefined();
  });
});

describe("moveSaveDescriptor: the Swim count follows the cloak", () => {
  const holder = (cloak) => {
    const c = makeCombatant({ id: "giant", gx: 1, gy: 3, disposition: -1 });
    c.actor.rollOptions = { all: cloak === undefined ? {} : { "cloak-of-high-tide": cloak } };
    return c;
  };
  beforeEach(() => setMoveSaveTable(entries));
  afterEach(() => setMoveSaveTable(null));
  it("one Swim with the cloak inactive (the option absent, or false) and two with it active", () => {
    expect(moveSaveDescriptor(holder(undefined), itemOf()).plan.repeat).toBe(1);
    expect(moveSaveDescriptor(holder(false), itemOf()).plan.repeat).toBe(1);
    expect(moveSaveDescriptor(holder(true), itemOf()).plan.repeat).toBe(2);
  });
  it("a combatant with no actor or no roll options reads as inactive, never throwing", () => {
    expect(moveSaveDescriptor({}, itemOf()).plan.repeat).toBe(1);
    expect(moveSaveDescriptor({ actor: {} }, itemOf()).plan.repeat).toBe(1);
  });
  it("the plan is a swim move and carries the entry; a row without repeatWhen plans exactly as before", () => {
    const plan = moveSaveDescriptor(holder(true), itemOf()).plan;
    expect(plan).toMatchObject({ kind: "move", modes: ["swim"], speedFactor: 1, moveSave: { entry: { name: "Blood Tide" } } });
    const heavy = slice.find((s) => s.name === "Heavy Stride");
    const hItem = Object.assign(structuredClone({ ...heavy.item, id: "hs1" }), { slug: null });
    expect(moveSaveDescriptor(holder(true), hItem).plan.repeat).toBe(1);
  });
});

describe("passbySet: everyone within N feet of the mover at ANY cell of the walk, once each", () => {
  const mover = () => mk("mover", 0, 0, -1);
  const opts = (extra = {}) => ({ gridSize: G, gridDistanceFt: 5, ...extra });
  const path = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);
  it("takes a creature within 10 feet at one cell of the walk, and not one 15 feet from every cell", () => {
    const m = mover(), near = mk("near", 3, 2, 1), far = mk("far", 3, 3, 1);
    expect(ids(passbySet({ combatants: [m, near, far] }, m, path, opts({ feet: 10 })))).toEqual(["near"]);
  });
  it("includes a creature within range of the start cell only", () => {
    const m = mover(), behind = mk("behind", 0, 2, 1);
    expect(ids(passbySet({ combatants: [m, behind] }, m, path, opts({ feet: 10 })))).toEqual(["behind"]);
  });
  it("a creature passed on the way out and the way back (the walk crosses it twice) is in the set once", () => {
    const m = mover(), c = mk("c", 3, 1, 1);
    const there = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0]]);
    expect(ids(passbySet({ combatants: [m, c] }, m, there, opts({ feet: 10 })))).toEqual(["c"]);
  });
  it("never the mover or a defeated creature; an empty or malformed path or no feet gives []", () => {
    const m = mover(), dead = mk("dead", 2, 1, 1);
    dead.isDefeated = true;
    expect(passbySet({ combatants: [m, dead] }, m, path, opts({ feet: 10 }))).toEqual([]);
    const c = mk("c", 2, 1, 1);
    for (const p of [[], null, undefined, [{ gx: "x" }], "nope"]) expect(passbySet({ combatants: [m, c] }, m, p, opts({ feet: 10 }))).toEqual([]);
    expect(passbySet({ combatants: [m, c] }, m, path, opts())).toEqual([]);
    expect(passbySet({ combatants: [c] }, null, path, opts({ feet: 10 }))).toEqual([]);
  });
  it("requires drops what the entry rules out, as the other sets do", () => {
    const m = mover(), live = mk("live", 2, 1, 1), ooze = mk("ooze", 3, 1, 1);
    ooze.actor.name = "ooze";
    const set = passbySet({ combatants: [m, live, ooze] }, m, path, opts({ feet: 10, requires: "breathing", doesNotBreathe: (a) => a.name === "ooze" }));
    expect(ids(set)).toEqual(["live"]);
  });
  it("setFor dispatches to it with the entry's feet, and foesOnly keeps only the mover's opponents (allies and neutrals are left out)", () => {
    const m = mover(), foe = mk("foe", 2, 1, 1), ally = mk("ally", 3, 1, -1), neutral = mk("neutral", 4, 1, 0);
    const combat = { combatants: [m, foe, ally, neutral] };
    const e = bloodTide();
    const opponentsOf = (_c, mv) => [foe, neutral].filter((c) => c.id !== mv.id).filter((c) => c.id === "foe");
    expect(ids(setFor(e, combat, m, path, opts({ opponentsOf })))).toEqual(["foe"]);
    expect(ids(setFor({ ...e, foesOnly: false }, combat, m, path, opts({ opponentsOf })))).toEqual(["foe", "ally", "neutral"]);
  });
  it("foesOnly with no opponents helper fails closed (nobody is hit)", () => {
    const m = mover(), foe = mk("foe", 2, 1, 1);
    expect(setFor(bloodTide(), { combatants: [m, foe] }, m, path, opts())).toEqual([]);
  });
});

describe("applyMoveDamage", () => {
  const item = { id: "bt1", name: "Blood Tide", system: { traits: { value: ["primal", "water"] }, description: { value: real.item.system.description.value } } };
  const fakeDeps = (over = {}) => {
    const calls = [];
    return {
      calls,
      setOpts: { gridSize: G, gridDistanceFt: 5, opponentsOf: (c, m) => [...c.combatants].filter((x) => x.id !== m.id && x.token.disposition !== m.token.disposition) },
      nameOf: (id) => id,
      rollSharedDamage: vi.fn(async (mover, victims, opts) => {
        calls.push({ victims: ids(victims), opts });
        return { results: victims.map((v) => ({ targetId: v.id, outcome: "failure", text: "full damage" })), lines: [] };
      }),
      ...over,
    };
  };
  const walk = row([[0, 0], [1, 0], [2, 0], [3, 0]]);
  it("rolls ONE shared damage for the creatures the walk passed: 2d8 piercing and 2d6 bleed, DC 24 Reflex, no area option", async () => {
    const m = mk("mover", 0, 0, -1), a = mk("a", 2, 1, 1), b = mk("b", 3, 2, 1), ally = mk("ally", 2, 0, -1), far = mk("far", 2, 6, 1);
    const d = fakeDeps();
    const out = await applyMoveDamage({ combatants: [m, a, b, ally, far] }, m, item, bloodTide(), walk, d);
    expect(d.rollSharedDamage).toHaveBeenCalledTimes(1);
    expect(d.calls[0].victims).toEqual(["a", "b"]);
    expect(d.calls[0].opts).toMatchObject({ parts: [{ formula: "2d8", type: "piercing" }, { formula: "2d6", type: "bleed" }], save: "reflex", dc: 24, rollOptions: null });
    expect(out.results.map((r) => r.targetId)).toEqual(["a", "b"]);
    expect(out.riders).toEqual(["reflex save: a full damage, b full damage"]);
    expect(out.gmNote).toBeNull();
  });
  it("a damage line carrying options:area-damage makes the damage area damage; this item's does not", async () => {
    const m = mk("mover", 0, 0, -1), a = mk("a", 2, 1, 1);
    const d = fakeDeps();
    const areaItem = { ...item, system: { ...item.system, description: { value: "<p>@Damage[2d8[piercing]|options:area-damage] damage</p>" } } };
    await applyMoveDamage({ combatants: [m, a] }, m, areaItem, bloodTide(), walk, d);
    expect(d.calls[0].opts.rollOptions).toEqual(["area-damage"]);
  });
  it("no creature in range: nothing is rolled and the card says so", async () => {
    const m = mk("mover", 0, 0, -1), far = mk("far", 2, 6, 1);
    const d = fakeDeps();
    const out = await applyMoveDamage({ combatants: [m, far] }, m, item, bloodTide(), walk, d);
    expect(d.rollSharedDamage).not.toHaveBeenCalled();
    expect(out).toEqual({ results: [], riders: ["no creature affected"], gmNote: null });
  });
  it("the hand-resolution lines the roller returns come back as the GM note", async () => {
    const m = mk("mover", 0, 0, -1), a = mk("a", 2, 1, 1);
    const d = fakeDeps({ rollSharedDamage: vi.fn(async () => ({ results: [], lines: ["Blood Tide: the roll failed; resolve it by hand for a."] })) });
    const out = await applyMoveDamage({ combatants: [m, a] }, m, item, bloodTide(), walk, d);
    expect(out.gmNote).toBe("Blood Tide: the roll failed; resolve it by hand for a.");
    expect(out.riders).toEqual(["no creature affected"]);
  });
  it("a throwing roller is logged and left to the GM, never thrown", async () => {
    const m = mk("mover", 0, 0, -1), a = mk("a", 2, 1, 1);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = fakeDeps({ rollSharedDamage: vi.fn(async () => { throw new Error("boom"); }) });
    const out = await applyMoveDamage({ combatants: [m, a] }, m, item, bloodTide(), walk, d);
    expect(out.gmNote).toMatch(/resolve .* by hand/);
    vi.restoreAllMocks();
  });
  it("an entry without damage does nothing", async () => {
    const m = mk("mover", 0, 0, -1);
    expect(await applyMoveDamage({ combatants: [m] }, m, item, entries.find((e) => e.name === "Heavy Stride"), walk, fakeDeps())).toEqual({ results: [], riders: [], gmNote: null });
  });
  it("finishMoveSave routes a damage row here, not to the per-creature save roller", async () => {
    const m = mk("mover", 0, 0, -1), a = mk("a", 2, 1, 1);
    const d = fakeDeps({ rollSave: vi.fn(), applyDegree: vi.fn() });
    const plan = { moveSave: { entry: bloodTide() } };
    const planned = { walk: { start: { gx: 0, gy: 0 }, waypoint: { steps: row([[1, 0], [2, 0], [3, 0]]) } } };
    const result = await finishMoveSave({ combatants: [m, a] }, m, item, plan, planned, { disrupted: false }, {}, { gx: 3, gy: 0 }, d);
    expect(d.rollSharedDamage).toHaveBeenCalledTimes(1);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(result.riders).toEqual(["reflex save: a full damage"]);
  });
});

describe("the real executor: Blood Tide through executeNpcMoveCandidate", () => {
  let damageRolls;
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
    globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
    damageRolls = [];
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula) { this.formula = formula; this.total = 20; damageRolls.push(this); }
        async evaluate() { return this; }
        async alter(multiplier) { const r = new DamageRoll(`${this.formula}x${multiplier}`); r.total = 20 * multiplier; return r; }
        toMessage = vi.fn(async () => {});
      },
    ];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
    setMoveSaveTable(entries);
  });
  afterEach(() => { setMoveSaveTable(null); });

  function setup(foes, { cloak = false } = {}) {
    const giant = makeCombatant({ id: "giant", gx: 1, gy: 3, disposition: -1, action: [itemOf()], speed: 30 });
    giant.actor.system.movement.speeds = { land: { value: 30 }, swim: { value: 50 } };
    giant.actor.rollOptions = { all: cloak ? { "cloak-of-high-tide": true } : {} };
    const target = mk("target", 28, 3, 1);
    const combat = makeCombat(giant, [target, ...foes], { picks: [], width: 32, actionsRemaining: 3, mapIncrement: 0 });
    combat.scene.height = 8 * G;
    combat.turns = [giant, target, ...foes];
    return { giant, combat, target };
  }
  const candidate = { itemId: "bt1", posture: "approach", targetId: "target", cost: 2 };

  it("the cloak off: one Swim; the cloak on: two (twice the distance)", async () => {
    const off = setup([]);
    expect((await executeNpcMoveCandidate(off.combat, off.giant, candidate)).performed).toBe(true);
    const offFeet = off.giant.token.x / G - 1;
    const on = setup([], { cloak: true });
    expect((await executeNpcMoveCandidate(on.combat, on.giant, candidate)).performed).toBe(true);
    const onFeet = on.giant.token.x / G - 1;
    expect(offFeet).toBeGreaterThan(0);
    expect(onFeet).toBe(offFeet * 2);
  });

  it("damages each enemy passed within 10 feet once (2d8 piercing + 2d6 bleed), none outside, none of its own side", async () => {
    // The giant leaves (1, 3) and swims up to row 0 and along it (the planner's own route); a foe within 5 feet of the line would reroute it, so every foe stands two or more rows off.
    const hit = withSave(mk("hit", 6, 2, 1), 1); // two rows off row 0: 10 ft
    const edge = withSave(mk("edge", 9, 2, 1), 1); // 10 ft
    const out = withSave(mk("out", 7, 4, 1), 1); // four rows off: 20 ft
    const ally = withSave(mk("ally", 8, 2, -1), 1);
    const { giant, combat } = setup([hit, edge, out, ally]);
    const result = await executeNpcMoveCandidate(combat, giant, candidate);
    expect(result.performed).toBe(true);
    expect(damageRolls.filter((r) => !r.formula.includes("x"))).toHaveLength(1);
    expect(damageRolls[0].formula).toBe("{(2d8)[piercing],(2d6)[bleed]}");
    expect(hit.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(edge.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(out.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(ally.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(hit.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
    expect(result.riders.join(" ")).toMatch(/reflex save: .*hit/);
  });

  it("an enemy within reach of both Swims (the cloak on) is hit once", async () => {
    const mid = withSave(mk("mid", 6, 2, 1), 1);
    const { giant, combat } = setup([mid], { cloak: true });
    await executeNpcMoveCandidate(combat, giant, candidate);
    expect(mid.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(mid.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["criticalSuccess", 3, 0],
    ["success", 2, 10],
    ["failure", 1, 20],
    ["criticalFailure", 0, 40],
  ])("the basic Reflex save: a %s takes %i of damage", async (_n, degree, total) => {
    const hit = withSave(mk("hit", 6, 2, 1), degree);
    const { giant, combat } = setup([hit]);
    await executeNpcMoveCandidate(combat, giant, candidate);
    if (total === 0) expect(hit.actor.applyDamage).not.toHaveBeenCalled();
    else expect(hit.actor.applyDamage.mock.calls[0][0].damage.total).toBe(total);
  });

  it("the damage is not area damage: no area-damage roll option reaches applyDamage", async () => {
    const hit = withSave(mk("hit", 6, 2, 1), 1);
    const { giant, combat } = setup([hit]);
    await executeNpcMoveCandidate(combat, giant, candidate);
    expect(hit.actor.applyDamage.mock.calls[0][0].rollOptions).toBeUndefined();
  });
});
