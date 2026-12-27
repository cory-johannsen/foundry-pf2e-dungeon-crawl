import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const dungeonRunner = await import("../scripts/dungeon-runner.mjs");
const { roomRect } = await import("../scripts/dungeon-layout.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { setHazardReactionTable, validateHazardReactionTable, resetHazardDriftWarnings, hazardReactionsFor } = await import("../scripts/hazard-reactions.mjs");
const { descriptionHash } = await import("../scripts/npc-prose-table.mjs");
const { validateRoutineTable, routineFor, runRoutine } = await import("../scripts/hazard-turn.mjs");
const { rollHazardDamage } = await import("../scripts/hazard-routine-save.mjs");
const { liveHazard, packHazard } = await import("./helpers/hazard-pack.mjs");
const env = await import("./helpers/hazard-runtime-env.mjs");
const { installGlobals, whispers, creature, tokenDoc, makeScene, hazardToken, DEGREE } = env;

// #2749: the Blood Drain trap (level 6, shades-of-blood-bestiary, pf2e 8.7.2). Pack text, Drain Blood (reaction): "Trigger: A living creature enters the room of their own
// accord. Effect: The trap drains the blood from all living creatures in the room ... All living creatures in the room are dealt (2d6+8) void damage (basic Fortitude DC 26).
// On a failure, a creature increases the value of their drained condition by 1. The trap then rolls initiative." Routine (1 action): the same damage and save to all living
// creatures in the room. Reset: "The trap automatically deactivates after 1 minute. It resets in 1 hour."
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const REACTIONS = validateHazardReactionTable(load("data/hazard-reactions.json"));
const ROUTINES = validateRoutineTable(load("data/hazard-routines.json"));
const KEY = "PF2EDC.Dungeon.Trap.Reaction.";
const keysOf = (created) => whispers(created).map((w) => w.key);

let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(REACTIONS.entries);
  runtime.installHazardReactions();
  dungeonRunner.getRunState.mockReset();
});

const OUTCOME = { criticalFailure: "criticalFailure", failure: "failure", success: "success", criticalSuccess: "criticalSuccess" };

/** The wired save core, faked at its four seams but with the real shapes: rollSave reads the target's own Fortitude Statistic. */
function saveCore() {
  const damage = [];
  return {
    damage,
    rollSave: vi.fn(async (_c, target, _item, desc) => {
      const r = await target.actor.saves?.[desc.save]?.roll?.({ dc: { value: desc.dc } });
      return ["criticalFailure", "failure", "success", "criticalSuccess"][r?.degreeOfSuccess] ?? null;
    }),
    applyDegree: vi.fn(async () => "no effect"),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { damage.push({ id: target.actor.id, formula: roll.formula, outcome }); }),
    getImmunityUntil: vi.fn(() => 0),
  };
}

/** A Blood Drain trap in a room (cells 10..17 x 0..7), a party creature stepping into it, and whoever else stands in the room. */
function setup({ others = [], outsiders = [], moverOutcome = "failure", hazardActorFlags = {}, hazardFlags = {} } = {}) {
  const trap = liveHazard("blood-drain", { flags: hazardActorFlags });
  trap.system.details.isComplex = true;
  const trapTok = hazardToken(trap, 12, 2, { flags: { dungeonSlot: "room-a", ...hazardFlags } });
  const pc = creature("pc1", "Valeros", { outcome: moverOutcome, mods: { fortitude: 5 } });
  const pcTok = tokenDoc(pc, 11, 3);
  const tokens = [trapTok, pcTok];
  const inRoom = [];
  others.forEach(({ id, name, over = {}, hidden = false, at = [13, 4], opts = {} }) => {
    const c = Object.assign(creature(id, name, { mods: { fortitude: 5 }, ...opts }), over);
    const t = tokenDoc(c, at[0], at[1], { hidden });
    tokens.push(t);
    inRoom.push({ c, t });
  });
  const out = outsiders.map(({ id, name }) => {
    const c = creature(id, name, { mods: { fortitude: 5 } });
    const t = tokenDoc(c, 30, 3);
    tokens.push(t);
    return { c, t };
  });
  const scene = makeScene(tokens);
  dungeonRunner.getRunState.mockReturnValue({ seed: "s", layoutPositionByRoomId: { "room-a": { rank: 0, col: 0 } } });
  const core = saveCore();
  const join = vi.fn(async () => ({ joined: true, combatantId: "cb1" }));
  const deps = { isPartyActor: () => true, roomRect: () => ({ gx: 10, gy: 0, gw: 8, gh: 8 }), saveCore: core, post: vi.fn(async () => {}), joinHazard: join };
  return { trap, trapTok, pc, pcTok, scene, core, join, deps, inRoom, out };
}
const move = (t) => ({ x: t.x });
const hitsOf = (core, id) => core.damage.filter((d) => d.id === id);

describe("#2749 Drain Blood: a living creature enters the room", () => {
  it("every living creature in the room (the mover too) rolls Fortitude DC 26 once and takes the 2d6+8 void damage by degree", async () => {
    const { pc, pcTok, core, deps, inRoom } = setup({ others: [{ id: "pc2", name: "Seoni" }, { id: "gob", name: "Goblin", opts: { type: "npc" } }] });
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    for (const c of [pc, ...inRoom.map((x) => x.c)]) {
      expect(c.saves.fortitude.roll, c.name).toHaveBeenCalledTimes(1);
      expect(c.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(26);
    }
    expect(core.rollSave).toHaveBeenCalledTimes(3);
    expect(core.rollSave.mock.calls[0][3]).toMatchObject({ save: "fortitude", dc: 26 });
    expect(g.damageRolls).toHaveLength(1); // a hazard rolls its damage once
    expect(g.damageRolls[0].formula).toBe("(2d6+8)[void]");
  });

  it.each([
    ["criticalFailure", 2, true],
    ["failure", 1, true],
    ["success", 0.5, false],
    ["criticalSuccess", 0, false],
  ])("a %s: damage x%s, drained +1 is %s", async (outcome, mult, drained) => {
    const { pc, pcTok, core, deps } = setup({ moverOutcome: outcome });
    const seen = [];
    core.applyBasicSaveDamage.mockImplementation(async (_roll, o) => { seen.push(o); });
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    // the routine save step scales through applyBasicSaveDamage (x0.5 success, x1 failure, x2 critical failure); a x0 degree takes nothing
    expect(seen).toEqual(mult === 0 ? [] : [outcome]);
    expect(pc.increaseCondition).toHaveBeenCalledTimes(drained ? 1 : 0);
    if (drained) expect(pc.increaseCondition).toHaveBeenCalledWith("drained");
  });

  it("a construct, an undead and a creature outside the room are untouched", async () => {
    const { pcTok, core, deps, inRoom, out } = setup({
      others: [{ id: "con", name: "Golem", over: { modeOfBeing: "construct" }, opts: { type: "npc" } }, { id: "und", name: "Ghoul", over: { modeOfBeing: "undead" }, opts: { type: "npc" } }, { id: "liv", name: "Seoni" }],
      outsiders: [{ id: "far", name: "Far Away" }],
    });
    inRoom[0].c.traits = new Set(["construct"]);
    inRoom[1].c.traits = new Set(["undead"]);
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(inRoom[0].c.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(inRoom[1].c.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(out[0].c.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(inRoom[2].c.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(core.rollSave).toHaveBeenCalledTimes(2); // the mover and the living creature
  });

  it("the live shape: pf2e's own modeOfBeing alone (no trait on the actor) keeps an undead or a construct out; traits alone do too", async () => {
    const { pcTok, core, deps, inRoom } = setup({
      others: [{ id: "u", name: "Ghoul", over: { modeOfBeing: "undead" }, opts: { type: "npc" } }, { id: "c", name: "Golem", opts: { type: "npc" } }],
    });
    inRoom[1].c.traits = new Set(["construct"]); // traits only; modeOfBeing stays "living"
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(inRoom[0].c.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(inRoom[1].c.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(core.rollSave).toHaveBeenCalledTimes(1);
  });

  it("a hidden bonded guardian in the room is an ordinary target (area effects apply to both ward and guardian, #2857)", async () => {
    const { pcTok, core, deps, inRoom } = setup({ others: [{ id: "guard", name: "Tattoo Guardian", hidden: true, at: [11, 3] }] });
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(inRoom[0].c.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(core.rollSave).toHaveBeenCalledTimes(2);
  });

  it("a Stealthy creature still triggers it: the text has no Stealth clause (unlike Spew Toxins)", async () => {
    const { pc, pcTok, core, deps } = setup();
    pc.system.exploration = [];
    pc.items = [{ id: "i1", slug: "avoid-notice" }];
    pc.system.exploration = ["i1"];
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(core.rollSave).toHaveBeenCalledTimes(1);
  });

  it("the trap then rolls initiative: it joins the combat once; with no combat the GM note stands, once", async () => {
    const a = setup({ others: [{ id: "pc2", name: "Seoni" }] });
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    await runtime.handleHazardRoomEntry(a.inRoom[0].t, move(a.inRoom[0].t), a.deps);
    expect(a.join).toHaveBeenCalledTimes(1);
    expect(keysOf(g.created)).not.toContain(`${KEY}InitiativeNote`);
    const b = setup();
    b.deps.joinHazard = vi.fn(async () => ({ joined: false, reason: "noCombat" }));
    await runtime.handleHazardRoomEntry(b.pcTok, move(b.pcTok), b.deps);
    expect(keysOf(g.created).filter((k) => k === `${KEY}InitiativeNote`)).toHaveLength(1);
  });

  it("fires once per entering creature (the latch), not on every step inside the room", async () => {
    const { pcTok, core, deps } = setup();
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(core.rollSave).toHaveBeenCalledTimes(1);
  });

  it("a disabled trap does nothing; a non-party token does not trigger it; the card names the 1-minute deactivation and 1-hour reset note", async () => {
    const d = setup({ hazardActorFlags: { trapDisabled: true } });
    await runtime.handleHazardRoomEntry(d.pcTok, move(d.pcTok), d.deps);
    expect(d.core.rollSave).not.toHaveBeenCalled();
    const n = setup();
    n.deps.isPartyActor = () => false;
    await runtime.handleHazardRoomEntry(n.pcTok, move(n.pcTok), n.deps);
    expect(n.core.rollSave).not.toHaveBeenCalled();
    const ok = setup();
    await runtime.handleHazardRoomEntry(ok.pcTok, move(ok.pcTok), ok.deps);
    expect(keysOf(g.created)).toContain(`${KEY}BloodDrainNote`);
  });

  it("works with the real roomRect and run-state shape (a creature at the real room's first cell)", async () => {
    const { pcTok, core, trapTok } = setup();
    const rect = roomRect("s", "room-a", 0, 0);
    pcTok.x = rect.gx * 100;
    pcTok.y = rect.gy * 100;
    trapTok.x = (rect.gx + 1) * 100;
    trapTok.y = (rect.gy + 1) * 100;
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), { isPartyActor: () => true, saveCore: core, post: vi.fn(async () => {}), joinHazard: vi.fn(async () => ({ joined: true })) });
    expect(core.rollSave).toHaveBeenCalledTimes(1);
  });

  it("with no wired save core the GM is told and nothing is rolled", async () => {
    const { pcTok, deps } = setup();
    deps.saveCore = null;
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(keysOf(g.created)).toContain(`${KEY}AreaSaveUnavailableNote`);
  });
});

describe("#2749 the shipped rows pin the real pack text", () => {
  const pack = packHazard("blood-drain");
  it("the reaction row matches the real hazard's Drain Blood item (live Collection shape) and is the areaSave kind on entersRoom", () => {
    const trap = liveHazard("blood-drain");
    const rows = hazardReactionsFor(trap, REACTIONS.entries);
    expect(rows.map((r) => r.key)).toEqual(["blood-drain-drain-blood"]);
    expect(rows[0].trigger).toEqual({ kind: "entersRoom" });
    expect(rows[0].resolve.kind).toBe("areaSave");
    expect(rows[0].resolve.save).toMatchObject({ targets: "hazardArea", living: true, save: { type: "fortitude", dc: 26 }, damage: { formula: "2d6+8", type: "void" } });
    expect(descriptionHash(pack.items.find((i) => i.name === "Drain Blood").system.description.value)).toBe(rows[0].descriptionHash);
  });
  it("the routine row matches the hazard's routine text and repeats the same living save on the hazard's initiative", () => {
    const trap = liveHazard("blood-drain");
    trap.system.details.routine = pack.system.details.routine;
    const row = routineFor(trap, ROUTINES.entries);
    expect(row?.name).toBe("Blood Drain");
    expect(row.steps).toHaveLength(1);
    expect(row.steps[0]).toMatchObject({ action: "save", targets: "hazardArea", living: true, save: { type: "fortitude", dc: 26 }, damage: { formula: "2d6+8", type: "void" } });
    expect(row.steps[0].degrees.failure.increaseConditions).toEqual(["drained"]);
    expect(row.steps[0].degrees.criticalFailure.increaseConditions).toEqual(["drained"]);
    expect(row.steps[0].degrees.success.increaseConditions).toBeUndefined();
    expect(pack.system.initiative ?? pack.system.attributes?.stealth?.value).toBeDefined();
  });
});

describe("#2749 the routine: on its initiative the trap drains every living creature in the room again", () => {
  it("a construct in the room is skipped by the living filter; living creatures save and take the damage by degree", async () => {
    const trap = liveHazard("blood-drain");
    trap.system.details.routine = packHazard("blood-drain").system.details.routine;
    trap.system.details.isComplex = true;
    const trapTok = hazardToken(trap, 12, 2, { flags: { dungeonSlot: "room-a" } });
    const a = creature("a", "Valeros", { mods: { fortitude: 5 }, outcome: "failure" });
    const k = creature("k", "Golem", { mods: { fortitude: 5 }, type: "npc" });
    k.traits = new Set(["construct"]);
    k.modeOfBeing = "construct";
    const tokens = [trapTok, tokenDoc(a, 11, 3), tokenDoc(k, 13, 4)];
    const scene = makeScene(tokens);
    scene.tiles = [{ x: 1000, y: 0, width: 800, height: 800, getFlag: (_m, key) => (key === "dungeonRoomBuilt" ? "room-a" : undefined) }];
    const mk = (actor, tok) => ({ id: `c-${actor.id}`, tokenId: tok.id, name: actor.name, actor, token: tok, isDefeated: false, getFlag: () => undefined });
    const hazardCombatant = { ...mk(trap, trapTok), getFlag: (_m, key) => (key === "hazardCombatant" ? true : undefined) };
    const combat = { id: "cb", round: 1, scene, combatants: [hazardCombatant, mk(a, tokens[1]), mk(k, tokens[2])] };
    const core = saveCore();
    const row = routineFor(trap, ROUTINES.entries);
    await runRoutine(combat, hazardCombatant, row, { saveCore: core, post: vi.fn(async () => {}), whisper: vi.fn(async () => {}) });
    expect(a.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(k.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(a.increaseCondition).toHaveBeenCalledWith("drained");
  });
});

describe("#2749 the validator", () => {
  const row = () => structuredClone(REACTIONS.entries.find((e) => e.key === "blood-drain-drain-blood"));
  const check = (e) => validateHazardReactionTable({ entries: [e] });
  it("accepts the shipped areaSave row", () => {
    expect(check(row()).problems).toEqual([]);
  });
  it("rejects areaSave on any other trigger, a missing save step, a bad step, and a save field on another kind", () => {
    const wrongTrigger = row();
    wrongTrigger.trigger = { kind: "tripWire" };
    expect(check(wrongTrigger).problems.join(" ")).toMatch(/areaSave/);
    const noSave = row();
    delete noSave.resolve.save;
    expect(check(noSave).problems.join(" ")).toMatch(/save/);
    const bad = row();
    bad.resolve.save.save.dc = -1;
    expect(check(bad).problems.join(" ")).toMatch(/dc/);
    const other = structuredClone(REACTIONS.entries.find((e) => e.key === "spew-toxins"));
    other.resolve.save = row().resolve.save;
    expect(check(other).problems.join(" ")).toMatch(/areaSave/);
  });
});

describe("#2749 living: true on a save step", () => {
  it("the routine validator accepts a boolean and rejects anything else", async () => {
    const { validateSaveStep } = await import("../scripts/hazard-routine-save.mjs");
    const step = structuredClone(ROUTINES.entries.find((e) => e.name === "Blood Drain").steps[0]);
    expect(validateSaveStep(step)).toEqual([]);
    step.living = "yes";
    expect(validateSaveStep(step).join(" ")).toMatch(/living/);
  });
  it("pf2e's own modeOfBeing alone (live shape, no trait on the actor) is enough to leave a target out", async () => {
    const { runSaveStep } = await import("../scripts/hazard-routine-save.mjs");
    const step = structuredClone(ROUTINES.entries.find((e) => e.name === "Blood Drain").steps[0]);
    const living = creature("l", "Living");
    const golem = creature("g", "Golem", { modeOfBeing: "construct", type: "npc" }); // traits stay an empty Set
    const core = saveCore();
    const t = (c) => ({ id: c.id, name: c.name, actor: c, token: {} });
    expect(await runSaveStep(null, { id: "h", name: "Blood Drain", actor: { name: "Blood Drain" } }, step, { ...core, post: vi.fn(), targets: [t(living), t(golem)], rollDamage: async () => ({ formula: "x" }) })).toBe(1);
    expect(golem.saves.fortitude.roll).not.toHaveBeenCalled();
  });
  it("runSaveStep leaves a non-living target out and saves the rest", async () => {
    const { runSaveStep } = await import("../scripts/hazard-routine-save.mjs");
    const step = structuredClone(ROUTINES.entries.find((e) => e.name === "Blood Drain").steps[0]);
    const living = creature("l", "Living");
    const undead = creature("u", "Ghoul", { modeOfBeing: "undead", type: "npc" });
    undead.traits = new Set(["undead"]);
    const core = saveCore();
    const t = (c) => ({ id: c.id, name: c.name, actor: c, token: {} });
    const handled = await runSaveStep(null, { id: "h", name: "Blood Drain", actor: { name: "Blood Drain" } }, step, { ...core, post: vi.fn(), targets: [t(living), t(undead)], rollDamage: async () => ({ formula: "x" }) });
    expect(handled).toBe(1);
    expect(undead.saves.fortitude.roll).not.toHaveBeenCalled();
  });
});

void DEGREE; void OUTCOME; void rollHazardDamage;
