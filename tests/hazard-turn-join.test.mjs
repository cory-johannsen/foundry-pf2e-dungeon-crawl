import { describe, it, expect, vi } from "vitest";
import { isComplexHazard, isHazardCombatant, joinHazard, leaveHazard, moduleCombatOn } from "../scripts/hazard-turn.mjs";

// #2664: live shape: actor.type "hazard", system.details.isComplex boolean (read from HazardPF2e); combatant flags via getFlag.
const MODULE = "pf2e-dungeon-crawl";
const hazard = (complex, extra = {}) => ({ id: "tok1", actor: { id: "a1", type: "hazard", system: { details: { isComplex: complex } } }, parent: { id: "sc1" }, ...extra });
const makeCombat = (existing = []) => {
  const combatants = [...existing];
  return {
    scene: { id: "sc1" },
    combatants,
    createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((r, i) => { const c = { id: `c${i}`, ...r }; combatants.push(c); return c; })),
    rollInitiative: vi.fn(async () => {}),
  };
};

describe("isComplexHazard", () => {
  it("true only for a hazard actor flagged complex", () => {
    expect(isComplexHazard(hazard(true).actor)).toBe(true);
    expect(isComplexHazard(hazard(false).actor)).toBe(false);
    expect(isComplexHazard({ type: "npc", system: { details: { isComplex: true } } })).toBe(false);
    expect(isComplexHazard(null)).toBe(false);
  });
});
describe("joinHazard", () => {
  it("a complex hazard becomes one flagged combatant and rolls initiative without a dialog", async () => {
    const combat = makeCombat();
    const r = await joinHazard(combat, hazard(true));
    expect(r).toEqual({ joined: true, combatantId: "c0" });
    expect(combat.createEmbeddedDocuments.mock.calls[0][1][0]).toMatchObject({ tokenId: "tok1", actorId: "a1", flags: { [MODULE]: { hazardCombatant: true } } });
    expect(combat.rollInitiative).toHaveBeenCalledWith(["c0"], { skipDialog: true });
  });
  it("a simple hazard never joins", async () => {
    const combat = makeCombat();
    expect(await joinHazard(combat, hazard(false))).toEqual({ joined: false, reason: "simple" });
    expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("is idempotent for a token already in the combat", async () => {
    const combat = makeCombat([{ id: "cx", tokenId: "tok1" }]);
    expect(await joinHazard(combat, hazard(true))).toEqual({ joined: false, combatantId: "cx", reason: "already" });
    expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("with no combat nothing happens", async () => {
    expect(await joinHazard(null, hazard(true))).toEqual({ joined: false, reason: "noCombat" });
  });
  it("never throws when creation fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const combat = makeCombat();
    combat.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    expect((await joinHazard(combat, hazard(true))).joined).toBe(false);
    warn.mockRestore();
  });
});
describe("isHazardCombatant / leaveHazard / moduleCombatOn", () => {
  const flagged = (id, tokenId) => ({ id, tokenId, getFlag: (s, k) => (s === MODULE && k === "hazardCombatant" ? true : undefined), delete: vi.fn(async () => {}) });
  it("reads the flag from a document (getFlag) or a source (flags)", () => {
    expect(isHazardCombatant(flagged("c", "t"))).toBe(true);
    expect(isHazardCombatant({ flags: { [MODULE]: { hazardCombatant: true } } })).toBe(true);
    expect(isHazardCombatant({ flags: {} })).toBe(false);
  });
  it("leaveHazard deletes only the flagged combatant of that token", async () => {
    const mine = flagged("c1", "tok1"); const other = flagged("c2", "tok2"); const pc = { id: "c3", tokenId: "tok1", getFlag: () => undefined, delete: vi.fn() };
    expect(await leaveHazard({ combatants: [pc, other, mine] }, { id: "tok1" })).toBe(true);
    expect(mine.delete).toHaveBeenCalled(); expect(other.delete).not.toHaveBeenCalled(); expect(pc.delete).not.toHaveBeenCalled();
  });
  it("moduleCombatOn finds the flagged combat of the scene only", () => {
    const mk = (sceneId, flags) => ({ scene: { id: sceneId }, getFlag: (s, k) => flags[k] });
    const a = mk("sc1", { dungeonSlot: 2 }); const b = mk("sc2", { encounterId: "e" }); const c = mk("sc1", {});
    expect(moduleCombatOn({ id: "sc1" }, [c, a, b])).toBe(a);
    expect(moduleCombatOn({ id: "sc3" }, [a, b])).toBeNull();
  });
});
