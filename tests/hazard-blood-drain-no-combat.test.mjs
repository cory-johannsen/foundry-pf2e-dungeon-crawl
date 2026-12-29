import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #4187: Drain Blood fires with NO module combat running. The wired save core's REAL immunity reader and degree applier get a null combat there:
// the live console read "#3251: the save step failed: can't access property getFlag, combat is null" and nothing was rolled. The other Blood Drain tests stub both members.
vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const dungeonRunner = await import("../scripts/dungeon-runner.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { setHazardReactionTable, validateHazardReactionTable, resetHazardDriftWarnings } = await import("../scripts/hazard-reactions.mjs");
const { getNpcAbilityImmunityUntil } = await import("../scripts/combat-leaves.mjs");
const { ENDED_BY_CORE } = await import("../scripts/combat-ability-reactions.mjs");
const { liveHazard } = await import("./helpers/hazard-pack.mjs");
const env = await import("./helpers/hazard-runtime-env.mjs");
const { installGlobals, creature, tokenDoc, makeScene, hazardToken } = env;

const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const REACTIONS = validateHazardReactionTable(load("data/hazard-reactions.json"));
let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(REACTIONS.entries);
  runtime.installHazardReactions();
  dungeonRunner.getRunState.mockReset();
});

/** The wired core's real members (immunity reader, degree applier); only the save roll and the damage applier are faked, as in the wiring's own tests. */
function realCore() {
  const damage = [];
  return {
    damage,
    rollSave: vi.fn(async (_c, target, _item, desc) => {
      const r = await target.actor.saves?.[desc.save]?.roll?.({ dc: { value: desc.dc } });
      return ["criticalFailure", "failure", "success", "criticalSuccess"][r?.degreeOfSuccess] ?? null;
    }),
    applyDegree: ENDED_BY_CORE.applyDegree,
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target) => { damage.push({ id: target.actor.id, outcome }); }),
    getImmunityUntil: getNpcAbilityImmunityUntil,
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
  const core = realCore();
  const join = vi.fn(async () => ({ joined: true, combatantId: "cb1" }));
  const deps = { isPartyActor: () => true, roomRect: () => ({ gx: 10, gy: 0, gw: 8, gh: 8 }), saveCore: core, post: vi.fn(async () => {}), joinHazard: join };
  return { trap, trapTok, pc, pcTok, scene, core, join, deps, inRoom, out };
}
const move = (t) => ({ x: t.x });

describe("#4187 Drain Blood with no module combat", () => {
  it("the save step runs: the mover rolls Fortitude, takes the damage and gains drained 1 (no 'combat is null' crash)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { pc, pcTok, core, deps } = setup({ moverOutcome: "failure" });
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(warn.mock.calls.map((c) => String(c[1] ?? c[0])).filter((m) => /combat is null|getFlag/.test(m))).toEqual([]);
    expect(core.rollSave).toHaveBeenCalledTimes(1);
    expect(core.damage).toEqual([{ id: "pc1", outcome: "failure" }]);
    expect(pc.increaseCondition).toHaveBeenCalledWith("drained");
    warn.mockRestore();
  });

  const keysOf = (created) => env.whispers(created).map((w) => w.key);
  const NOTE = "PF2EDC.Dungeon.Trap.Reaction.InitiativeNote";

  it("a firing with no combat leaves the hazard free to join a combat that starts later (the join is retried; the note is not repeated)", async () => {
    const a = setup({ others: [{ id: "pc2", name: "Seoni" }, { id: "pc3", name: "Amiri" }] });
    a.deps.joinHazard = vi.fn()
      .mockResolvedValueOnce({ joined: false, reason: "noCombat" })
      .mockResolvedValueOnce({ joined: false, reason: "noCombat" })
      .mockResolvedValueOnce({ joined: true, combatantId: "cb1" });
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    await runtime.handleHazardRoomEntry(a.inRoom[0].t, move(a.inRoom[0].t), a.deps);
    expect(keysOf(g.created).filter((k) => k === NOTE)).toHaveLength(1); // once per hazard, though two firings had no combat
    await runtime.handleHazardRoomEntry(a.inRoom[1].t, move(a.inRoom[1].t), a.deps); // a combat exists now
    expect(a.deps.joinHazard).toHaveBeenCalledTimes(3);
    const latch = a.trap.getFlag("pf2e-dungeon-crawl", "hazardReactionLatch");
    expect(Object.entries(latch).filter(([k]) => k.endsWith("|initiative")).map(([, v]) => v)).toEqual([true]);
  });

  it("once joined, later firings do not join again", async () => {
    const a = setup({ others: [{ id: "pc2", name: "Seoni" }] });
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    await runtime.handleHazardRoomEntry(a.inRoom[0].t, move(a.inRoom[0].t), a.deps);
    expect(a.join).toHaveBeenCalledTimes(1);
  });

  it("a hazard already in the combat is not a failed join: no note, and the join is latched", async () => {
    const a = setup({ others: [{ id: "pc2", name: "Seoni" }] });
    a.deps.joinHazard = vi.fn(async () => ({ joined: false, combatantId: "cb9", reason: "already" }));
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    await runtime.handleHazardRoomEntry(a.inRoom[0].t, move(a.inRoom[0].t), a.deps);
    expect(keysOf(g.created)).not.toContain(NOTE);
    expect(a.deps.joinHazard).toHaveBeenCalledTimes(1);
  });

  it("after a reset (the latch keys are false, not absent) the hazard joins again", async () => {
    const a = setup({}, );
    await a.trap.setFlag("pf2e-dungeon-crawl", "hazardReactionLatch", { "blood-drain-drain-blood|initiative": false, "blood-drain-drain-blood|initiativeNote": false });
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    expect(a.join).toHaveBeenCalledTimes(1);
  });

  it("a reset clears the note latch with the others", async () => {
    const { clearApproachLatches } = await import("../scripts/hazard-activity.mjs");
    expect(clearApproachLatches({ "k|initiative": true, "k|initiativeNote": true, other: true }, "k")).toEqual({ "k|initiative": false, "k|initiativeNote": false, other: true });
  });
});
