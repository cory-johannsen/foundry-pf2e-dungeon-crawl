import { describe, it, expect, vi } from "vitest";
import { troopTokens, segmentViews, damageActorOf, DAMAGE_VIA_SEGMENT_ACTOR } from "../scripts/troop-segments.mjs";
import { troopCombatant, plainCombatant, makeToken, makeActor } from "./helpers/troop-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2530: the helpers every troop-geometry seam shares. Fixtures start from the real Giant Ant Army pack data
// (helpers/troop-fixture.mjs) with the live shapes: `combatant.tokens` repeats the combatant's own token.

describe("pack data is available", () => {
  it("pf2e data dir resolves", () => { expect(checkPf2eDataDir().ok).toBe(true); });
});

describe("troopTokens", () => {
  it("returns the three distinct segment tokens of a three-segment troop (the duplicated own token removed)", () => {
    const { combatant, tokens } = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]], { own: 1 });
    expect(combatant.tokens).toHaveLength(4); // the live duplicate
    expect(troopTokens(combatant).map((t) => t.id).sort()).toEqual(tokens.map((t) => t.id).sort());
  });
  it("a non-troop gives [token], a missing token gives []", () => {
    const c = plainCombatant("p", 1, 1);
    expect(troopTokens(c)).toEqual([c.token]);
    expect(troopTokens({ token: null })).toEqual([]);
    expect(troopTokens(null)).toEqual([]);
    expect(troopTokens(undefined)).toEqual([]);
  });
  it("a pseudo attacker { token } without tokens gives [token]", () => {
    const token = makeToken("origin", 0, 0, null);
    expect(troopTokens({ token })).toEqual([token]);
  });
  it("a plain NPC whose live combatant.tokens is [token] stays [token]", () => {
    const c = plainCombatant("p", 1, 1);
    c.tokens = [c.token];
    expect(troopTokens(c)).toEqual([c.token]);
  });
  it("a troop with a single segment token gives that token", () => {
    const { combatant, tokens } = troopCombatant("solo", [[0, 0]]);
    expect(troopTokens(combatant)).toEqual([tokens[0]]);
  });
  it("never throws: a tokens getter that throws falls back to the first token", () => {
    const { combatant, tokens } = troopCombatant("ant", [[0, 0], [2, 0]]);
    Object.defineProperty(combatant, "tokens", { get() { throw new Error("gone"); } });
    expect(troopTokens(combatant)).toEqual([tokens[0]]);
  });
  it("a null-actor troop (actor missing) is treated as not a troop", () => {
    const { combatant, tokens } = troopCombatant("ant", [[0, 0], [2, 0]]);
    combatant.actor = null;
    expect(troopTokens(combatant)).toEqual([tokens[0]]);
  });
  it("a segment token without an id is skipped; an off-scene (null) entry is skipped", () => {
    const { combatant, tokens } = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    Object.defineProperty(combatant, "tokens", { get: () => [tokens[0], null, tokens[1], undefined, tokens[2], tokens[0]] });
    expect(troopTokens(combatant).map((t) => t.id)).toEqual([tokens[0].id, tokens[1].id, tokens[2].id]);
  });
});

describe("segmentViews", () => {
  it("one view per segment: token/actor/segmentTokenId of that segment, id and flags from the combatant", () => {
    const { combatant, tokens, actors } = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]]);
    const views = segmentViews(combatant);
    expect(views).toHaveLength(3);
    views.forEach((v, i) => {
      expect(v.token).toBe(tokens[i]);
      expect(v.actor).toBe(actors[i]);
      expect(v.segmentTokenId).toBe(tokens[i].id);
      expect(v.id).toBe("ant");
      expect(v.name).toBe("Giant Ant Army");
      expect(v.isDefeated).toBe(false);
      expect(v.flags).toBe(combatant.flags);
    });
  });
  it("reads isDefeated live from the real combatant", () => {
    const { combatant } = troopCombatant("ant", [[0, 0], [2, 0]]);
    const [v] = segmentViews(combatant);
    combatant.isDefeated = true;
    expect(v.isDefeated).toBe(true);
  });
  it("a method call runs bound to the real combatant", () => {
    const { combatant } = troopCombatant("ant", [[0, 0], [2, 0]]);
    const [v] = segmentViews(combatant);
    expect(v.getFlag("m", "marker")).toBe("marked");
    expect(combatant.getFlag).toHaveBeenCalledTimes(1);
    expect(combatant.getFlag.mock.contexts[0]).toBe(combatant);
  });
  it("a Foundry-style getter runs on the real instance (private-field safe)", () => {
    class Doc { #secret = "s"; get id() { return "d1"; } get secret() { return this.#secret; } get token() { return null; } get actor() { return null; } }
    const real = Object.assign(new Doc(), {});
    const t = makeToken("a", 0, 0, makeActor("x", { troop: true }), { troopId: "g" });
    const u = makeToken("b", 2, 0, makeActor("y", { troop: true }), { troopId: "g" });
    Object.defineProperty(real, "tokens", { get: () => [t, u], configurable: true });
    Object.defineProperty(real, "actor", { get: () => t.actor });
    const [v] = segmentViews(real);
    expect(v.secret).toBe("s");
  });
  it("has/ownKeys forward to the real combatant", () => {
    const { combatant } = troopCombatant("ant", [[0, 0], [2, 0]]);
    const [v] = segmentViews(combatant);
    expect("isDefeated" in v).toBe(true);
    expect(Object.keys(v)).toEqual(expect.arrayContaining(["id", "name"]));
  });
  it("a non-troop gives [combatant] itself (identity)", () => {
    const c = plainCombatant("p", 1, 1);
    const views = segmentViews(c);
    expect(views).toHaveLength(1);
    expect(views[0]).toBe(c);
  });
  it("a single-segment troop gives [combatant] itself", () => {
    const { combatant } = troopCombatant("solo", [[0, 0]]);
    expect(segmentViews(combatant)[0]).toBe(combatant);
  });
  it("a pseudo attacker { token } gives itself", () => {
    const pseudo = { token: makeToken("o", 0, 0, null) };
    expect(segmentViews(pseudo)).toEqual([pseudo]);
    expect(segmentViews(null)).toEqual([]);
  });
  it("a segment token whose actor is null keeps the combatant's actor", () => {
    const { combatant, tokens } = troopCombatant("ant", [[0, 0], [2, 0]]);
    tokens[1].actor = null;
    const views = segmentViews(combatant);
    expect(views[1].actor).toBe(combatant.actor);
  });
});

describe("damageActorOf (fallback, unverified live: the plan's Task 1 damage probe is left to the ops-verifier)", () => {
  it("the shipped fallback applies damage to the combatant's own actor", () => {
    expect(DAMAGE_VIA_SEGMENT_ACTOR).toBe(false);
    const { combatant, actors } = troopCombatant("ant", [[0, 0], [2, 0], [4, 0]], { own: 0 });
    const views = segmentViews(combatant);
    expect(damageActorOf(views[2])).toBe(actors[0]);
    expect(views[2].actor).toBe(actors[2]); // the save still rolls through the segment's own actor
  });
  it("a plain combatant: its own actor; a missing view: null", () => {
    const c = plainCombatant("p", 1, 1);
    expect(damageActorOf(c)).toBe(c.actor);
    expect(damageActorOf(null)).toBeNull();
  });
  it("with the constant flipped, damage goes through the segment's actor", () => {
    const { combatant, actors } = troopCombatant("ant", [[0, 0], [2, 0]]);
    const views = segmentViews(combatant);
    expect(damageActorOf(views[1], { viaSegmentActor: true })).toBe(actors[1]);
  });
});
