// #2968 (follow-up): "Critical Failure: You don't get free, and you can't attempt to Escape again until your next turn" (pf2e 8.7.2
// actions/basic/escape.json). A critical failure on ANY Escape bars every Escape that round: the mist, rune, web (and ended-by Escape),
// swallow, attach and generic grab Escapes all record it through the one shared executeEscapeMist hook, and computeHeldEscapeEntries
// offers none of them again that round. The flag is a Combat flag written with Foundry's merge semantics. An Interact toward an ended-by
// effect is not an Escape and stays offered.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeEscapeMist } from "../scripts/area-move.mjs";
import { mistDeps } from "../scripts/combat-leaves-2.mjs";
import { runeDeps, webDeps } from "../scripts/combat-leaves-3.mjs";
import { executeEscapeRune } from "../scripts/area-move.mjs";
import { executeEscapeWeb } from "../scripts/flash-web.mjs";
import { executeAttachEscape } from "../scripts/attach-rider.mjs";
import { setAttach } from "../scripts/attach-record.mjs";
import { computeHeldEscapeEntries } from "../scripts/combat-leaves-4.mjs";
import { escapeBlockedThisRound, blockEscape } from "../scripts/escape-block.mjs";
import { escapeGrabCandidates, executeEscapeGrab } from "../scripts/escape-grab.mjs";
import { FakeCollection, mergeFlag, liveActor, liveCombatant } from "./helpers/live-grab-combat.mjs";
import { makeCombatant as attachCombatant, makeCombat as attachCombat, recorderDeps } from "./helpers/attach-fixture.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const MODULE = "pf2e-dungeon-crawl";
const FLASH = "flashWeb";

/** A combat whose Combat flags merge like Foundry's. */
function mergingCombat(over = {}) {
  const flags = {};
  return {
    id: "c1", round: 2, flags, combatants: new FakeCollection(),
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v && typeof v === "object" && !Array.isArray(v) ? mergeFlag(flags[k], v) : v; }),
    ...over,
  };
}
const withMsgs = () => { globalThis.game = { ...(globalThis.game ?? {}), messages: { contents: [] }, users: { activeGM: { isSelf: true } }, combats: { contents: [] } }; };
const rollTo = (outcome) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); });
beforeEach(() => { withMsgs(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("executeEscapeMist's critical-failure hook (#2968)", () => {
  const run = async (outcome, deps = {}) => {
    const blockEscape = vi.fn(async () => {});
    const c = { id: "c", name: "C", actor: { skills: { athletics: { mod: 5 } } } };
    const r = await executeEscapeMist(c, { markerOf: () => ({ escapeDC: 20 }), rollSkill: async () => outcome, free: async () => {}, blockEscape, ...deps });
    return { r, blockEscape, c };
  };
  it("calls blockEscape with the creature on a critical failure only", async () => {
    const hit = await run("criticalFailure");
    expect(hit.blockEscape).toHaveBeenCalledTimes(1);
    expect(hit.blockEscape.mock.calls[0][0]).toBe(hit.c);
    for (const o of ["failure", "success", "criticalSuccess", null]) expect((await run(o)).blockEscape).not.toHaveBeenCalled();
  });
  it("a deps without blockEscape is unchanged, and a throwing hook never throws", async () => {
    expect((await run("criticalFailure", { blockEscape: undefined })).r).toMatchObject({ performed: true, freed: false });
    expect((await run("criticalFailure", { blockEscape: async () => { throw new Error("x"); } })).r).toMatchObject({ performed: true, freed: false });
  });
});

describe("every older Escape executor bars further Escapes this round on a critical failure (#2968)", () => {
  const held = (id = "v") => {
    const c = liveCombatant(id, {});
    c.actor.skills = { athletics: { mod: 5, roll: rollTo("criticalFailure") } };
    return c;
  };
  it("mist", async () => {
    const combat = mergingCombat(); const c = held();
    c.token.getFlag = () => ({ zoneRegionId: "r", escapeDC: 20 });
    const r = await executeEscapeMist(c, mistDeps(combat));
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(escapeBlockedThisRound(combat, "v")).toBe(true);
  });
  it("rune", async () => {
    const combat = mergingCombat(); const c = held();
    c.token.getFlag = () => ({ zoneRegionId: "r", escapeDC: 20 });
    await executeEscapeRune(c, runeDeps(combat));
    expect(escapeBlockedThisRound(combat, "v")).toBe(true);
  });
  it("web (and an ended-by Escape, which runs the same executor)", async () => {
    const combat = mergingCombat(); const c = held();
    Object.defineProperty(c.actor, "itemTypes", { configurable: true, value: { effect: [{ id: "m1", type: "effect", isExpired: false, flags: { [MODULE]: { agentSelfEffect: true, [FLASH]: { sourceTokenId: "t", lockedCondition: "sickened", escapeDc: 20 } } }, system: { duration: { value: -1, unit: "unlimited", expiry: null } } }], condition: [] } });
    await executeEscapeWeb(c, webDeps(combat));
    expect(escapeBlockedThisRound(combat, "v")).toBe(true);
  });
  it("attach", async () => {
    const bug = attachCombatant({ id: "bug", gx: 2, gy: 2, size: "tiny" });
    const host = attachCombatant({ id: "host", gx: 3, gy: 2, size: "lg" });
    const combat = attachCombat([bug, host]);
    await setAttach(combat, bug, host, {});
    const { deps } = recorderDeps(combat, { rollSkill: async () => "criticalFailure" });
    host.actor.skills = { athletics: { mod: 3 } };
    await executeAttachEscape(combat, host, { attackerId: "bug" }, deps);
    expect(escapeBlockedThisRound(combat, "host")).toBe(true);
  });
  it("swallow", async () => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    globalThis.game.users = { activeGM: { isSelf: true } };
    const { executeSwallowEscape } = await import("../scripts/combat-leaves-4.mjs");
    const npc = makeCombatant({ id: "npc", gx: 3, gy: 1, disposition: -1 });
    const pc = makeCombatant({ id: "pc", gx: 3, gy: 1, disposition: 1 });
    for (const c of [npc, pc]) { c.actor.conditions = []; c.token.elevation = 0; c.actor.itemTypes.effect = []; }
    const combat = makeCombat(npc, [pc], { picks: [], width: 20 });
    combat.combatants = Object.assign([npc, pc], { get: (id) => [npc, pc].find((c) => c.id === id) });
    combat.unsetFlag = vi.fn(async () => {});
    await combat.setFlag(MODULE, "swallows", { pc: { swallowerId: "npc", damage: "(2d10)[bludgeoning]", rupture: 20, size: "huge", targetSize: "med", escapeDc: 27, restoreElevation: 0, effectIds: [], appliedConditions: [] } });
    pc.actor.skills = { athletics: { mod: 5 } };
    const r = await executeSwallowEscape(combat, pc, { rollSkill: async () => "criticalFailure" });
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(escapeBlockedThisRound(combat, "pc")).toBe(true);
  });
  it("a success or failure never bars", async () => {
    for (const outcome of ["success", "failure"]) {
      const combat = mergingCombat(); const c = held();
      c.actor.skills.athletics.roll = rollTo(outcome);
      c.token.getFlag = () => ({ zoneRegionId: "r", escapeDC: 20 });
      await executeEscapeMist(c, mistDeps(combat));
      expect(escapeBlockedThisRound(combat, "v")).toBe(false);
    }
  });
});

describe("the bar covers every Escape builder (#2968)", () => {
  it("computeHeldEscapeEntries offers no escape* entry for a barred creature, in this round only", async () => {
    const combat = mergingCombat();
    const c = liveCombatant("v", {});
    c.actor.skills = { athletics: { mod: 5 } };
    c.token.getFlag = () => ({ zoneRegionId: "r", escapeDC: 20 });
    const types = () => computeHeldEscapeEntries(combat, c, 3).map((e) => e.type);
    expect(types()).toEqual(expect.arrayContaining(["escapeMist", "escapeRune"]));
    await blockEscape(combat, "v");
    expect(types().filter((t) => t.startsWith("escape"))).toEqual([]);
    expect(computeHeldEscapeEntries(combat, liveCombatant("other", {}), 3)).toEqual([]);
    combat.round += 1;
    expect(types()).toEqual(expect.arrayContaining(["escapeMist", "escapeRune"]));
  });
  it("the web, swallow and attach builders are gated too", async () => {
    // web: a Flash Web marker on the actor
    const web = mergingCombat(); const w = liveCombatant("w", {});
    Object.defineProperty(w.actor, "itemTypes", { configurable: true, value: { effect: [{ id: "m1", type: "effect", isExpired: false, flags: { [MODULE]: { agentSelfEffect: true, [FLASH]: { sourceTokenId: "t", lockedCondition: "sickened", escapeDc: 20 } } }, system: { duration: { value: -1, unit: "unlimited", expiry: null } } }], condition: [] } });
    w.actor.type = "npc";
    const webTypes = () => computeHeldEscapeEntries(web, w, 3).map((e) => e.type);
    expect(webTypes()).toContain("escapeWeb");
    await blockEscape(web, "w");
    expect(webTypes()).not.toContain("escapeWeb");
    // swallow: a swallow record on the combat
    const sw = mergingCombat(); const p = liveCombatant("p", {});
    p.actor.type = "npc"; p.actor.hasPlayerOwner = false;
    sw.combatants = new FakeCollection([[p.id, p]]);
    await sw.setFlag(MODULE, "swallows", { p: { swallowerId: "npc", escapeDc: 27 } });
    const swTypes = () => computeHeldEscapeEntries(sw, p, 3).map((e) => e.type);
    expect(swTypes()).toContain("escapeSwallow");
    await blockEscape(sw, "p");
    expect(swTypes()).not.toContain("escapeSwallow");
    // attach: an attacher on the host
    const bug = attachCombatant({ id: "bug", gx: 2, gy: 2, size: "tiny" });
    const host = attachCombatant({ id: "host", gx: 3, gy: 2, size: "lg" });
    const at = attachCombat([bug, host]);
    at.combatants = new FakeCollection([[bug.id, bug], [host.id, host]]);
    await setAttach(at, bug, host, {});
    const atTypes = () => computeHeldEscapeEntries(at, host, 3).map((e) => e.type);
    expect(atTypes()).toContain("escapeAttach");
    await blockEscape(at, "host");
    expect(atTypes()).not.toContain("escapeAttach");
  });
  it("a critical failure of the mist Escape bars the grab Escape, and the other way round", async () => {
    // a creature held by a grab AND a mist
    const g = liveCombatant("g", { traits: ["monster"] });
    g.actor.type = "npc"; g.actor.getStatistic = () => ({ dc: { value: 20 } });
    const v = liveCombatant("v", { conditions: ["grabbed"] });
    v.actor.type = "npc"; v.actor.hasPlayerOwner = false;
    v.actor.skills = { athletics: { mod: 5, roll: rollTo("criticalFailure") } };
    v.token.getFlag = () => ({ zoneRegionId: "r", escapeDC: 20 });
    const combat = mergingCombat();
    combat.combatants = new FakeCollection([[g.id, g], [v.id, v]]);
    await combat.setFlag(MODULE, "grabs", { g: { targets: [{ targetId: "v", targetActorUuid: "Actor.v", limb: "claw", round: 1, condition: "grabbed" }] } });
    expect(escapeGrabCandidates(v, { combat })).toHaveLength(1);
    await executeEscapeMist(v, mistDeps(combat));
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
    // the other way: a grab Escape critical failure hides the mist Escape
    const combat2 = mergingCombat();
    combat2.combatants = combat.combatants;
    await combat2.setFlag(MODULE, "grabs", combat.getFlag(MODULE, "grabs"));
    const [cand] = escapeGrabCandidates(v, { combat: combat2 });
    await executeEscapeGrab(combat2, v, cand, { rollSkill: async () => "criticalFailure", say: async () => {} });
    expect(computeHeldEscapeEntries(combat2, v, 3).filter((e) => e.type.startsWith("escape"))).toEqual([]);
  });
});
