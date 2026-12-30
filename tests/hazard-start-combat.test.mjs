import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #4308: a complex hazard whose reaction fires with no combat on a dungeon scene starts the party-plus-hazard combat, once, then joins it.
vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const dungeonRunner = await import("../scripts/dungeon-runner.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const leaf = await import("../scripts/hazard-start-combat.mjs");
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
  leaf.setHazardCombatStarter(null);
});

const move = (t) => ({ x: t.x });
const NOTE = "PF2EDC.Dungeon.Trap.Reaction.InitiativeNote";
const keysOf = (created) => env.whispers(created).map((w) => w.key);
const complex = (over = {}) => ({ id: "ht", actor: { type: "hazard", system: { details: { isComplex: true } } }, ...over });
const scene = (id = "sc") => ({ id });

describe("startHazardCombat (#4308)", () => {
  const ok = (over = {}) => ({ combatsOn: () => [], getRunState: () => ({ seed: "s" }), startCombat: vi.fn(async () => ({ id: "cmb" })), ...over });
  it("a complex hazard on a dungeon scene with no combat starts a party-only combat flagged hazard:<token id>, once", async () => {
    const deps = ok();
    const r = await leaf.startHazardCombat(scene(), complex(), deps);
    expect(r).toEqual({ started: true, combat: { id: "cmb" } });
    expect(deps.startCombat).toHaveBeenCalledTimes(1);
    expect(deps.startCombat).toHaveBeenCalledWith({ id: "sc" }, "encounterId", "hazard:ht", {});
  });
  it("a simple hazard, a scene with ANY combat (module or not), a scene with no run state: the named reason and startCombat is never called", async () => {
    for (const [hz, over, reason] of [
      [complex({ actor: { type: "hazard", system: { details: { isComplex: false } } } }), {}, "simple"],
      [complex({ actor: { type: "npc" } }), {}, "simple"],
      [complex(), { combatsOn: () => [{ id: "c1" }] }, "exists"],
      [complex(), { getRunState: () => null }, "notDungeon"],
      [complex(), { getRunState: () => undefined }, "notDungeon"],
    ]) {
      const deps = ok(over);
      const r = await leaf.startHazardCombat(scene(), hz, deps);
      expect(r).toEqual({ started: false, reason });
      expect(deps.startCombat).not.toHaveBeenCalled();
    }
  });
  it("two hazards firing together on one scene create ONE combat; the second waits and answers busy", async () => {
    let resolve;
    const deps = ok({ startCombat: vi.fn(() => new Promise((r) => { resolve = r; })) });
    const a = leaf.startHazardCombat(scene(), complex({ id: "h1" }), deps);
    const b = leaf.startHazardCombat(scene(), complex({ id: "h2" }), deps);
    let bDone = false;
    void b.then(() => { bDone = true; });
    await Promise.resolve();
    expect(bDone).toBe(false);
    resolve({ id: "cmb" });
    expect((await a).started).toBe(true);
    expect(await b).toEqual({ started: false, reason: "busy" });
    expect(deps.startCombat).toHaveBeenCalledTimes(1);
  });
  it("the scene is reserved before the latch is awaited (a second hazard cannot slip in), and another scene is independent", async () => {
    let release;
    const claim = vi.fn(() => new Promise((r) => { release = r; }));
    const deps = ok();
    const a = leaf.startHazardCombat(scene(), complex({ id: "h1" }), { ...deps, claim });
    const b = leaf.startHazardCombat(scene(), complex({ id: "h2" }), deps);
    const other = await leaf.startHazardCombat(scene("sc2"), complex({ id: "h3" }), ok());
    expect(other.started).toBe(true);
    release(true);
    await a;
    expect(await b).toEqual({ started: false, reason: "busy" });
    expect(deps.startCombat).toHaveBeenCalledTimes(1);
  });
  it("a claim that answers false (already tried) creates nothing; the claim runs before startCombat", async () => {
    const order = [];
    const deps = ok({ startCombat: vi.fn(async () => { order.push("start"); return { id: "c" }; }) });
    expect(await leaf.startHazardCombat(scene(), complex(), { ...deps, claim: async () => { order.push("claim"); return false; } })).toEqual({ started: false, reason: "latched" });
    expect(deps.startCombat).not.toHaveBeenCalled();
    await leaf.startHazardCombat(scene(), complex(), { ...deps, claim: async () => { order.push("claim"); return true; } });
    expect(order).toEqual(["claim", "claim", "start"]);
  });
  it("no eligible token (null) is noEligible; a throw is failed (logged #4308), never a rejection; the scene is released after either", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await leaf.startHazardCombat(scene(), complex(), ok({ startCombat: async () => null }))).toEqual({ started: false, reason: "noEligible" });
    expect(await leaf.startHazardCombat(scene(), complex(), ok({ startCombat: async () => { throw new Error("boom"); } }))).toEqual({ started: false, reason: "failed" });
    expect(warn.mock.calls[0][0]).toContain("#4308");
    expect((await leaf.startHazardCombat(scene(), complex(), ok())).started).toBe(true);
    warn.mockRestore();
  });
  it("without a production starter or injected one the answer is failed and nothing is claimed", async () => {
    const claim = vi.fn(async () => true);
    expect(await leaf.startHazardCombat(scene(), complex(), { combatsOn: () => [], getRunState: () => ({}), claim })).toEqual({ started: false, reason: "failed" });
    expect(claim).not.toHaveBeenCalled();
  });
  it("the module-set starter and the live combats collection are the defaults", async () => {
    const start = vi.fn(async () => ({ id: "cmb" }));
    leaf.setHazardCombatStarter(start);
    globalThis.game = { combats: { contents: [{ id: "elsewhere", scene: { id: "other" } }] } };
    dungeonRunner.getRunState.mockReturnValue({ seed: "s" });
    expect((await leaf.startHazardCombat(scene(), complex())).started).toBe(true);
    globalThis.game = { combats: { contents: [{ id: "here", scene: { id: "sc" } }] } };
    expect(await leaf.startHazardCombat(scene(), complex())).toEqual({ started: false, reason: "exists" });
    expect(start).toHaveBeenCalledTimes(1);
  });
});

function setup({ others = [] } = {}) {
  const trap = liveHazard("blood-drain", {});
  trap.system.details.isComplex = true;
  const trapTok = hazardToken(trap, 12, 2, { flags: { dungeonSlot: "room-a" } });
  const pc = creature("pc1", "Valeros", { outcome: "failure", mods: { fortitude: 5 } });
  const pcTok = tokenDoc(pc, 11, 3);
  const tokens = [trapTok, pcTok];
  const inRoom = others.map(({ id, name }) => {
    const c = creature(id, name, { mods: { fortitude: 5 } });
    const t = tokenDoc(c, 13, 4);
    tokens.push(t);
    return { c, t };
  });
  const sc = makeScene(tokens);
  dungeonRunner.getRunState.mockReturnValue({ seed: "s", layoutPositionByRoomId: { "room-a": { rank: 0, col: 0 } } });
  const core = { rollSave: vi.fn(async () => "failure"), applyDegree: ENDED_BY_CORE.applyDegree, applyBasicSaveDamage: vi.fn(async () => {}), getImmunityUntil: getNpcAbilityImmunityUntil };
  const deps = { isPartyActor: () => true, roomRect: () => ({ gx: 10, gy: 0, gw: 8, gh: 8 }), saveCore: core, post: vi.fn(async () => {}) };
  return { trap, trapTok, pc, pcTok, sc, deps, inRoom };
}
const latchOf = (trap) => trap.getFlag("pf2e-dungeon-crawl", "hazardReactionLatch") ?? {};

describe("a complex hazard with no combat starts one (#4308)", () => {
  it("noCombat: the combat is started, the hazard joins it, |initiative is latched and the by-hand note is NOT whispered", async () => {
    const a = setup();
    a.deps.joinHazard = vi.fn().mockResolvedValueOnce({ joined: false, reason: "noCombat" }).mockResolvedValueOnce({ joined: true, combatantId: "cb1" });
    a.deps.startCombat = vi.fn(async () => ({ started: true, combat: { id: "cmb" } }));
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    expect(a.deps.startCombat).toHaveBeenCalledTimes(1);
    expect(a.deps.startCombat.mock.calls[0][0]).toBe(a.sc);
    expect(a.deps.startCombat.mock.calls[0][1]).toBe(a.trapTok);
    expect(a.deps.joinHazard).toHaveBeenCalledTimes(2);
    expect(keysOf(g.created)).not.toContain(NOTE);
    expect(Object.entries(latchOf(a.trap)).filter(([k]) => k.endsWith("|initiative")).map(([, v]) => v)).toEqual([true]);
  });
  it("the |start latch is written BEFORE startCombat runs, and a second firing never starts another", async () => {
    const a = setup({ others: [{ id: "pc2", name: "Seoni" }] });
    let latchAtStart = null;
    a.deps.joinHazard = vi.fn(async () => ({ joined: false, reason: "noCombat" }));
    a.deps.startCombat = vi.fn(async (_s, _t, opts) => {
      await opts.claim();
      latchAtStart = Object.keys(latchOf(a.trap)).filter((k) => k.endsWith("|start"));
      return { started: false, reason: "noEligible" };
    });
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    expect(latchAtStart).toHaveLength(1);
    // the claim is the latch: a second claim answers false
    const claim = a.deps.startCombat.mock.calls[0][2].claim;
    expect(await claim()).toBe(false);
  });
  it("a failed or refused start whispers the existing note once and never throws", async () => {
    for (const answer of [{ started: false, reason: "failed" }, { started: false, reason: "exists" }, { started: false, reason: "notDungeon" }, { started: false, reason: "latched" }, { started: false, reason: "noEligible" }]) {
      g = installGlobals();
      setHazardReactionTable(REACTIONS.entries);
      const a = setup({ others: [{ id: "pc2", name: "Seoni" }] });
      a.deps.joinHazard = vi.fn(async () => ({ joined: false, reason: "noCombat" }));
      a.deps.startCombat = vi.fn(async () => answer);
      await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
      await runtime.handleHazardRoomEntry(a.inRoom[0].t, move(a.inRoom[0].t), a.deps);
      expect(keysOf(g.created).filter((k) => k === NOTE)).toHaveLength(1);
      expect(a.deps.joinHazard).toHaveBeenCalledTimes(2); // one per firing: a refused start adds no extra join
    }
  });
  it("busy (another hazard's start was in flight) joins the combat that one made", async () => {
    const a = setup();
    a.deps.joinHazard = vi.fn().mockResolvedValueOnce({ joined: false, reason: "noCombat" }).mockResolvedValueOnce({ joined: true, combatantId: "cb2" });
    a.deps.startCombat = vi.fn(async () => ({ started: false, reason: "busy" }));
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    expect(a.deps.joinHazard).toHaveBeenCalledTimes(2);
    expect(keysOf(g.created)).not.toContain(NOTE);
  });
  it("already and simple are unchanged: no start is attempted", async () => {
    for (const answer of [{ joined: false, combatantId: "cb9", reason: "already" }, { joined: false, reason: "simple" }, { joined: true, combatantId: "cb1" }]) {
      const a = setup();
      a.deps.joinHazard = vi.fn(async () => answer);
      a.deps.startCombat = vi.fn(async () => ({ started: true }));
      await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
      expect(a.deps.startCombat).not.toHaveBeenCalled();
    }
  });
  it("end to end through the leaf and the module-set starter: a scene with a run state and no combat starts one flagged hazard:<token id>", async () => {
    const a = setup();
    const created = [];
    leaf.setHazardCombatStarter(vi.fn(async (sc, k, v, o) => { created.push([sc.id, k, v, o]); return { id: "cmb" }; }));
    a.deps.joinHazard = vi.fn().mockResolvedValueOnce({ joined: false, reason: "noCombat" }).mockResolvedValueOnce({ joined: true, combatantId: "cb1" });
    await runtime.handleHazardRoomEntry(a.pcTok, move(a.pcTok), a.deps);
    expect(created).toEqual([["scene1", "encounterId", `hazard:${a.trapTok.id}`, {}]]);
    expect(keysOf(g.created)).not.toContain(NOTE);
  });
});

describe("the party-plus-hazard combat is a module combat that does not resolve at the start (#4308)", () => {
  it("moduleCombatOn finds an encounterId combat, combatSideStatus reports neither side decided, and only party tokens are combatants", async () => {
    const hz = await import("../scripts/hazard-turn.mjs");
    const leaves = await import("../scripts/combat-leaves.mjs");
    const flag = (flags) => ({ getFlag: (m, k) => flags[k] });
    const party = (id) => ({ id, isDefeated: false, token: { disposition: 1 }, actor: { id, type: "character" }, getFlag: () => undefined });
    const hazard = { id: "hz", isDefeated: false, token: { disposition: -1 }, actor: { id: "hza", type: "hazard" }, getFlag: (m, k) => (k === "hazardCombatant" ? true : undefined) };
    const combat = { id: "cmb", scene: { id: "scene1" }, ...flag({ encounterId: "hazard:ht" }), combatants: [party("a"), party("b"), hazard], getFlag: (m, k) => ({ encounterId: "hazard:ht" })[k] };
    expect(hz.moduleCombatOn({ id: "scene1" }, { contents: [combat] })).toBe(combat);
    expect(leaves.combatSideStatus(combat)).toEqual({ hostilesDefeated: false, partyDefeated: false });
    expect(hz.isHazardCombatant(hazard)).toBe(true);
    // the party is down: the module resolves it as a defeat, the hazard never decides the fight
    for (const c of combat.combatants.slice(0, 2)) c.isDefeated = true;
    expect(leaves.combatSideStatus(combat)).toEqual({ hostilesDefeated: false, partyDefeated: true });
    const trapTok = { id: "ht", getFlag: (m, k) => (k === "trapHazard" ? true : k === "encounterId" ? "hazard:ht" : undefined) };
    const pcTok = { id: "t1", actor: { id: "a" }, getFlag: () => undefined };
    const sceneStub = { tokens: [trapTok, pcTok] };
    globalThis.game.actors = { get: () => null, party: { members: [{ id: "a" }] } };
    expect(leaves.combatantTokens(sceneStub, "encounterId", "hazard:ht").map((t) => t.id)).toEqual(["t1"]);
  });
});
