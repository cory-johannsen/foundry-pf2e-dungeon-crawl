// #4228: a complex hazard with 0/0 HP (Blood Drain) must never be defeated by "0 HP": the updateActor seam (autoDefeatZeroHpNpcs) and the damage seam (applyDefeatIfReducedToZero)
// read hp.value 0 as "reduced to zero", toggleDefeated sets the dead status, and core's skipDefeated then skips its routine turn from round 2 on. LIVE shapes: a hazard actor has
// type "hazard", system.attributes.hp {value, max}, a statuses Set; a combatant has defeated, getter isDefeated (defeated || the actor's dead status), toggleDefeated, update.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { autoDefeatZeroHpNpcs, applyDefeatIfReducedToZero } from "../scripts/dungeon-combat.mjs";
import { joinHazard } from "../scripts/hazard-turn.mjs";
import { hazardHasNoHp, clearHazardDefeated } from "../scripts/hazard-hp.mjs";

const MODULE = "pf2e-dungeon-crawl";
let toggles;
let statusCalls;

function makeActor({ type = "hazard", value = 0, max = 0, complex = true, dead = false, id = "a1" } = {}) {
  const statuses = new Set(dead ? ["dead"] : []);
  const actor = {
    id, type, statuses,
    system: { attributes: { hp: { value, max } }, details: { isComplex: complex, level: { value: 3 } } },
    toggleStatusEffect: vi.fn(async (slug, o) => { statusCalls.push([slug, o]); if (o?.active === false) statuses.delete(slug); else statuses.add(slug); }),
    getFlag: () => undefined,
    increaseCondition: async () => {}, toObject: () => ({ items: [] }), inventory: { coins: {} },
  };
  return actor;
}
function makeCombatant(actor, { id = "c1", hazard = true, defeated = false } = {}) {
  const c = {
    id, actorId: actor.id, tokenId: `tok-${id}`, actor, defeated,
    get isDefeated() { return this.defeated || this.actor.statuses.has("dead"); },
    token: { disposition: -1, update: async () => {} },
    getFlag: (m, k) => (hazard && m === MODULE && k === "hazardCombatant" ? true : undefined),
    toggleDefeated: vi.fn(async function () { toggles.push(id); this.defeated = !this.isDefeated; await actor.toggleStatusEffect("dead", { overlay: true }); }),
    update: vi.fn(async function (d) { if ("defeated" in d) this.defeated = d.defeated; }),
  };
  return c;
}
function install(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = { id: "combat1", combatants, scene: { id: "scene1", tokens: [], deleteEmbeddedDocuments: async () => {} }, getFlag: (_m, k) => flags[k], delete: async () => {} };
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: async () => {}, createDocuments: async () => [] };
  globalThis.game = { user: { isGM: true }, users: { activeGM: { isSelf: true } }, actors: { party: { members: [{ id: "pc" }] } }, combats: { find: (fn) => [combat].find(fn), filter: (fn) => [combat].filter(fn), has: () => true, contents: [combat] } };
  return combat;
}
beforeEach(() => { toggles = []; statusCalls = []; });

describe("hazardHasNoHp (#4228)", () => {
  it("true only for a hazard whose max HP is 0 (the pack's Blood Drain shape), not a hazard with HP, an NPC or null", () => {
    expect(hazardHasNoHp(makeActor())).toBe(true);
    expect(hazardHasNoHp(makeActor({ value: 0, max: 20 }))).toBe(false);
    expect(hazardHasNoHp(makeActor({ type: "npc", value: 0, max: 0 }))).toBe(false);
    expect(hazardHasNoHp(null)).toBe(false);
    expect(hazardHasNoHp({ type: "hazard", system: {} })).toBe(false); // unreadable: not "no HP"
  });
});

describe("the seams never defeat an HP-less hazard (#4228)", () => {
  it("autoDefeatZeroHpNpcs (the updateActor hook, any actor update) leaves a 0/0 hazard combatant alone", async () => {
    const hz = makeCombatant(makeActor());
    install([hz]);
    await autoDefeatZeroHpNpcs(hz.actor, { flags: { [MODULE]: { activity: "x" } } });
    expect(toggles).toEqual([]);
    expect(hz.isDefeated).toBe(false);
  });
  it("an HP-less hazard that is already marked dead gets no corpse record from the updateActor seam (added late, after the implementation)", async () => {
    const hz = makeCombatant(makeActor({ dead: true }), { defeated: true });
    const writes = [];
    hz.token = { disposition: -1, update: async (d) => void writes.push(d), setFlag: async (...a) => void writes.push(a), document: { setFlag: async (...a) => void writes.push(a), update: async (d) => void writes.push(d) } };
    install([hz]);
    await autoDefeatZeroHpNpcs(hz.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(writes).toEqual([]);
    expect(toggles).toEqual([]);
  });
  it("applyDefeatIfReducedToZero leaves a 0/0 hazard combatant alone", async () => {
    const hz = makeCombatant(makeActor());
    install([hz]);
    await applyDefeatIfReducedToZero(hz);
    expect(toggles).toEqual([]);
  });
  it("a hazard WITH hit points that is destroyed (0 of 20) is still defeated, as is a 0-HP NPC", async () => {
    const hz = makeCombatant(makeActor({ value: 0, max: 20 }));
    const npc = makeCombatant(makeActor({ type: "npc", value: 0, max: 10, id: "a2" }), { id: "n1", hazard: false });
    install([hz, npc]);
    await autoDefeatZeroHpNpcs(hz.actor);
    await autoDefeatZeroHpNpcs(npc.actor);
    expect(toggles.sort()).toEqual(["c1", "n1"]);
  });
  it("a target with NO combatant (no toggleDefeated) does not throw: the dead status is applied to its actor instead", async () => {
    const actor = makeActor({ type: "npc", value: 0, max: 10, id: "a3" });
    const token = { id: "t", actor, actorId: "a3", getFlag: () => undefined, parent: null, combat: null };
    install([]);
    await expect(applyDefeatIfReducedToZero(token)).resolves.not.toThrow();
    expect(statusCalls.some(([s, o]) => s === "dead" && o?.active === true)).toBe(true);
  });
});

describe("clearHazardDefeated and the join (#4228)", () => {
  it("clears a leftover dead status and defeated flag from an HP-less hazard combatant", async () => {
    const hz = makeCombatant(makeActor({ dead: true }), { defeated: true });
    expect(await clearHazardDefeated(hz)).toBe(true);
    expect(statusCalls).toEqual([["dead", { active: false }]]);
    expect(hz.update).toHaveBeenCalledWith({ defeated: false });
    expect(hz.isDefeated).toBe(false);
  });
  it("touches nothing on a clean hazard, a hazard with HP, or a non-hazard combatant", async () => {
    for (const hz of [makeCombatant(makeActor()), makeCombatant(makeActor({ value: 0, max: 20, dead: true }), { defeated: true }), makeCombatant(makeActor({ type: "npc", dead: true }), { hazard: false, defeated: true })]) {
      expect(await clearHazardDefeated(hz)).toBe(false);
      expect(hz.update).not.toHaveBeenCalled();
    }
    expect(statusCalls).toEqual([]);
  });
  it("the real join path: a Blood Drain-shaped hazard whose token actor still carries the dead status joins NOT defeated", async () => {
    const actor = makeActor({ dead: true });
    const token = { id: "tok1", actor, parent: { id: "sc1" } };
    const combatants = [];
    const combat = {
      scene: { id: "sc1" }, combatants,
      createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((r) => { const c = makeCombatant(actor, { id: "new" }); c.defeated = true; combatants.push(c); return c; })),
      rollInitiative: vi.fn(async () => {}),
    };
    const r = await joinHazard(combat, token);
    expect(r.joined).toBe(true);
    expect(combatants[0].isDefeated).toBe(false);
    expect(actor.statuses.has("dead")).toBe(false);
  });
});

describe("end to end (#4228): the routine's own actor write no longer defeats the hazard", () => {
  it("joined, then an updateActor on it every round: the combatant stays standing for skipDefeated", async () => {
    const actor = makeActor();
    const hz = makeCombatant(actor);
    install([hz]);
    for (let round = 1; round <= 5; round += 1) await autoDefeatZeroHpNpcs(actor, { flags: { [MODULE]: { stamp: round } } });
    expect(hz.isDefeated).toBe(false);
  });
});
