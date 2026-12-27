import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";
import { sideTokenDisposition } from "../scripts/controlled-creature.mjs";
import { dispositionOpponents } from "../scripts/technology-control.mjs";
import { eligibleBodyguards } from "../scripts/icy-protection.mjs";
import { sideActorUuids } from "../scripts/dispelling-spellstrike.mjs";
import { isFoeCorpse } from "../scripts/combat-primitives.mjs";
import { checkHealPool, trampleParties } from "../scripts/combat-leaves-2.mjs";
import { reportMoveOverlap } from "../scripts/combat-leaves.mjs";
import { shouldDismiss } from "../scripts/aura-linked-save.mjs";
import { applyDetection } from "../scripts/combat-leaves-4.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #3289: every side question reads a controlled creature's side from its CONTROLLER (#2965). The cast: P a party member (token
// disposition 1), E1 and E2 hostile (-1), T a party-token thrall held by E1 (an unlinked synthetic-actor token with the live record
// flag), H a hostile held by P. A creature with no record keeps its own side.
const record = (controllerId) => ({ controllerId, key: "k", label: "L", kind: "unlimited", startRound: 1, startTurn: 0, resave: null, conditionAdded: false, armed: true });

function cast(shape = "collection") {
  const mk = (id, disposition, extra = {}) => {
    const c = combatant(id, disposition === undefined ? {} : { disposition, flags: extra.record ? { controlled: record(extra.record) } : {} });
    Object.assign(c.token, { x: extra.x ?? 0, y: 0, width: 1, height: 1, actorLink: false, actor: c.actor });
    c.actor.uuid = `Actor.${id}`;
    c.actor.system.traits.size = { value: "med" };
    c.actor.token = c.token;
    c.tokenId = c.token.id;
    return c;
  };
  const P = mk("P", 1, { x: 300 });
  const E1 = mk("E1", -1, { x: 100 });
  const E2 = mk("E2", -1, { x: 200 });
  const T = mk("T", 1, { record: "E1", x: 400 });
  const H = mk("H", -1, { record: "P", x: 500 });
  const N = mk("N", 0, { record: "E1", x: 600 });
  const U = mk("U", 1, { x: 700 }); // a party member with no record
  const combat = combatOf([P, E1, E2, T, H, N, U], { shape });
  combat.setFlag = vi.fn(async () => {});
  combat.scene = { id: "s", grid: { size: 100, distance: 5 }, tokens: [] };
  return { combat, P, E1, E2, T, H, N, U };
}
const ids = (list) => list.map((c) => c.id).sort();

beforeEach(() => {
  globalThis.game = { settings: { get: () => false }, modules: { get: () => ({ version: "0" }) }, i18n: { format: (k) => k }, user: { isGM: true } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

for (const shape of ["collection", "array"]) {
  describe(`controlled creatures read the controller's side (${shape} combatants)`, () => {
    it("sideTokenDisposition: a token id resolves its combatant and answers the controller's side; no record or no combatant falls back", () => {
      const { combat } = cast(shape);
      expect(sideTokenDisposition(combat, "t-T", 1)).toBe(-1); // T's token is friendly, its side is E1's
      expect(sideTokenDisposition(combat, "t-U", 1)).toBe(1); // no record: its own
      expect(sideTokenDisposition(combat, "t-H", -1)).toBe(1);
      expect(sideTokenDisposition(combat, "t-none", 0)).toBe(0); // not a combatant: the scene token's value
      expect(sideTokenDisposition(null, "t-T", 1)).toBe(1); // no combat
    });

    it("technology-control fallback opponents: a thrall's opponents are its controller's opponents", () => {
      const { combat, T, U, P } = cast(shape);
      expect(ids(dispositionOpponents(combat, T))).toEqual(["H", "P", "U"]); // H is held by P
      expect(ids(dispositionOpponents(combat, U))).toEqual(["E1", "E2", "N", "T"]);
      expect(dispositionOpponents(combat, P).some((c) => c.id === "T")).toBe(true); // T fights for E1
    });

    it("Icy Protection: a thrall is the controller's ally for bodyguards, not the party's", () => {
      const { combat, E2, U } = cast(shape);
      const ok = ids(eligibleBodyguards(combat, E2, {}, { measureFeet: () => 5 }));
      expect(ok).toContain("T");
      expect(ok).toContain("E1");
      expect(ok).not.toContain("U");
      expect(ids(eligibleBodyguards(combat, U, {}, { measureFeet: () => 5 }))).not.toContain("T");
    });

    it("Dispelling Spellstrike's own-side uuids follow the controller", () => {
      const { combat, E2, T, U } = cast(shape);
      expect(sideActorUuids(combat, E2)).toContain("Actor.T");
      expect(sideActorUuids(combat, E2)).not.toContain("Actor.U");
      expect(sideActorUuids(combat, T)).toEqual(expect.arrayContaining(["Actor.E1", "Actor.E2", "Actor.T"]));
      expect(sideActorUuids(combat, T)).not.toContain("Actor.P");
      expect(sideActorUuids(combat, U)).toContain("Actor.U");
    });

    it("isFoeCorpse: a thrall's foes are the controller's foes", () => {
      const { combat, T, U } = cast(shape);
      expect(isFoeCorpse(combat, T, { tokenId: "t-E2" })).toBe(false);
      expect(isFoeCorpse(combat, T, { tokenId: "t-P" })).toBe(true);
      expect(isFoeCorpse(combat, U, { tokenId: "t-T" })).toBe(true); // T fights for E1
      expect(isFoeCorpse(combat, U, { tokenId: "t-P" })).toBe(false); // unchanged without a record
    });

    it("checkHealPool: a hazard token's side is read against the thrall's controller's side", () => {
      const { combat, T, U } = cast(shape);
      const hazard = (d) => ({ id: `hz${d}`, name: "hz", actor: { type: "hazard" }, disposition: d });
      combat.scene.tokens = [hazard(-1)];
      expect(checkHealPool(combat, T).find((p) => p.c.isHazardToken).side).toBe("ally");
      expect(checkHealPool(combat, U).find((p) => p.c.isHazardToken).side).toBe("enemy");
    });

    it("shouldDismiss: a thrall dismisses its controller's side's effects, not the party's", () => {
      const { combat, T, E2, P } = cast(shape);
      const effect = { flags: { [M]: { dismissible: { sourceActorUuid: "Actor.T" } } } };
      expect(shouldDismiss(effect, T, E2, combat)).toBe(true);
      expect(shouldDismiss(effect, T, P, combat)).toBe(false);
      expect(shouldDismiss(effect, T, E2)).toBe(false); // no combat: T's own (party) side against a hostile
    });

    it("trampleParties: the thrall's opponents are eligible, its controller's side blocks; a neutral held by an enemy counts as hostile", () => {
      const { combat, T, P } = cast(shape);
      const sizeOk = (r) => r.eligible.map((e) => e.id).sort();
      const asT = trampleParties(combat, T, "huge", 100);
      expect(sizeOk(asT)).toEqual(["H", "P", "U"]);
      expect(asT.blockers).toHaveLength(3); // E1, E2, N
      const asP = trampleParties(combat, P, "huge", 100);
      expect(sizeOk(asP)).toContain("N"); // its own disposition is neutral, its side (E1's) is not
      expect(sizeOk(asP)).toContain("T");
    });

    it("applyDetection: observers are the opponents of the sneaker's controller's side", async () => {
      const { combat, T, E1, E2, P, U } = cast(shape);
      const d = { chat: vi.fn(async () => {}), hasCondition: () => false, setCondition: vi.fn(async () => {}), coverBonus: () => 0 };
      for (const c of [E1, E2, P, U, T]) c.actor.perception = { dc: { value: 15 } };
      await applyDetection(combat, combat.combatants, [{ combatant: T, result: 10 }], d, new Set());
      const row = combat.getFlag(M, "detection") ?? null;
      const matrix = combat.setFlag.mock.calls.find((c) => c[1] === "detection")[2];
      const observers = Object.keys(matrix.T ?? {}).sort();
      expect(observers).toEqual(["H", "P", "U"]); // T sneaks for E1: P, U and P's thrall H see it; E1, E2 and N do not
      expect(row).toBeNull();
    });

    it("reportMoveOverlap: the payload's mover and occupants carry the side's disposition", async () => {
      const { combat, T, E2 } = cast(shape);
      T.token.x = E2.token.x; // overlap
      await reportMoveOverlap({
        combat, combatant: T, kind: "stride", startCell: { gx: 0, gy: 0 }, goalCell: { gx: 2, gy: 0 }, path: [], steps: [], occupantsSnapshot: [],
        speedSquares: 1, stopWithin: 0, gridSize: 100,
      });
      const payload = console.warn.mock.calls.at(-1)[1];
      expect(payload.mover.disposition).toBe(-1);
      expect(payload.liveOthers.find((o) => o.id === "P").disposition).toBe(1);
      expect(payload.liveOthers.find((o) => o.id === "N").disposition).toBe(-1); // neutral token held by E1
      expect(payload.liveOthers.find((o) => o.id === "T")).toBeUndefined();
    });
  });
}

describe("call sites that are too heavy to run here keep the side reading in their source", () => {
  const read = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("both summon spawns carry the summoner's side", () => {
    const text = read("dungeon-combat.mjs");
    expect(text.match(/disposition: sideCombatant\(combat, combatant\)\.token\?\.disposition \?\? -1,/g)).toHaveLength(2);
  });
  it("the prose-zone dispositionOf resolves through sideTokenDisposition", () => {
    expect(read("module.mjs")).toMatch(/dispositionOf: \(tokenId, scene\) => sideTokenDisposition\(/);
  });
});
