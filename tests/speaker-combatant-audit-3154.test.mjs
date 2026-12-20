import { describe, it, expect, afterEach } from "vitest";
import { findCombatantForSpeaker, findSceneCombatantForSpeaker } from "../scripts/save-speaker-combatant.mjs";
import { sameSpeaker } from "../scripts/combat-primitives.mjs";

// #3154 (refs #3135): pf2e names only a LINKED token in a chat message speaker, so an unlinked actor's roll (or a base-actor roll from a
// script) has `speaker.actor` and no `speaker.token`. These pin the shared lookups every migrated handler goes through.
class Coll extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
}
const mk = (id, tokenId, actorId) => ({ id, tokenId, actor: actorId ? { id: actorId } : null });
const combatOf = (list, sceneId = "s1", asCollection = false) => ({ id: `combat-${sceneId}`, scene: { id: sceneId }, combatants: asCollection ? new Coll(list) : list });
afterEach(() => { delete globalThis.game; });

describe("findCombatantForSpeaker (#3154 additions)", () => {
  it("looks the token up in the combats it is given, not only in game.combats", () => {
    const a = mk("c1", "t1", "a1");
    const combat = combatOf([a]);
    globalThis.game = { combats: { contents: [] } };
    expect(findCombatantForSpeaker({ token: "t1" }, [combat])).toEqual({ combat, combatant: a });
  });
  it("uses the given token lookup (a handler's injected dep) for a token, and the actor for none", () => {
    const a = mk("c1", "t1", "a1");
    const combat = combatOf([a]);
    const seen = [];
    const byToken = (id) => (seen.push(id), id === "t1" ? { combat, combatant: a } : null);
    expect(findCombatantForSpeaker({ token: "t1" }, [combat], byToken)?.combatant).toBe(a);
    expect(findCombatantForSpeaker({ token: "nope", actor: "a1" }, [combat], byToken)).toBeNull();
    expect(findCombatantForSpeaker({ actor: "a1" }, [combat], byToken)?.combatant).toBe(a);
    expect(seen).toEqual(["t1", "nope"]);
  });
  it("resolves with Array, Set and Collection combatants alike", () => {
    const a = mk("c1", "t1", "a1");
    for (const combatants of [[a], new Set([a]), new Coll([a])]) {
      expect(findCombatantForSpeaker({ actor: "a1" }, [{ combatants }])?.combatant).toBe(a);
    }
  });
  it("matches nothing for two holders of the actor, an unknown token, a null actor and a missing speaker", () => {
    const c = combatOf([mk("c1", "t1", "a1"), mk("c2", "t2", "a1")]);
    expect(findCombatantForSpeaker({ actor: "a1" }, [c])).toBeNull();
    expect(findCombatantForSpeaker({ actor: "a1", token: "zz" }, [c])).toBeNull();
    expect(findCombatantForSpeaker({ actor: null, token: null }, [c])).toBeNull();
    expect(findCombatantForSpeaker(undefined, [c])).toBeNull();
  });
});

describe("findSceneCombatantForSpeaker", () => {
  const isModule = (c) => c.module !== false;
  const message = (speaker) => ({ speaker });
  it.each([[false], [true]])("finds a linked token and an unlinked actor on the message's scene (Collection: %s)", (asCollection) => {
    const a = mk("c1", "t1", "a1");
    const combat = combatOf([a, mk("c2", "t2", "a2")], "s1", asCollection);
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", token: "t1" }), isModule, [combat])).toEqual({ combat, combatant: a });
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a1", token: null }), isModule, [combat])).toEqual({ combat, combatant: a });
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a1" }), isModule, [combat])).toEqual({ combat, combatant: a });
  });
  it("is scoped to the speaker's scene and to the module's own combats", () => {
    const other = combatOf([mk("c1", "t1", "a1")], "s2");
    const foreign = { ...combatOf([mk("c3", "t3", "a3")], "s1"), module: false };
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", token: "t1" }), isModule, [other])).toBeNull();
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a1" }), isModule, [other])).toBeNull();
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", token: "t3" }), isModule, [foreign])).toBeNull();
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a3" }), isModule, [foreign])).toBeNull();
  });
  it("needs a scene, and matches nothing for two holders, an unknown token, a null actor or no speaker", () => {
    const combat = combatOf([mk("c1", "t1", "a1"), mk("c2", "t2", "a1")]);
    expect(findSceneCombatantForSpeaker(message({ token: "t1" }), isModule, [combat])).toBeNull();
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a1" }), isModule, [combat])).toBeNull();
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a1", token: "zz" }), isModule, [combat])).toBeNull();
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: null, token: null }), isModule, [combat])).toBeNull();
    expect(findSceneCombatantForSpeaker({}, isModule, [combat])).toBeNull();
    expect(findSceneCombatantForSpeaker(null, isModule, [combat])).toBeNull();
  });
  it("defaults to game.combats", () => {
    const a = mk("c1", "t1", "a1");
    const combat = combatOf([a]);
    globalThis.game = { combats: { contents: [combat] } };
    expect(findSceneCombatantForSpeaker(message({ scene: "s1", actor: "a1" }), isModule)?.combatant).toBe(a);
  });
});

describe("sameSpeaker", () => {
  it("tokens decide when either side has one; the actor decides when neither does; nothing matches nothing", () => {
    expect(sameSpeaker({ token: "t" }, { token: "t", actor: "x" })).toBe(true);
    expect(sameSpeaker({ token: "t", actor: "a" }, { token: "u", actor: "a" })).toBe(false);
    expect(sameSpeaker({ token: "t", actor: "a" }, { actor: "a" })).toBe(false);
    expect(sameSpeaker({ actor: "a" }, { actor: "a", token: null })).toBe(true);
    expect(sameSpeaker({ actor: "a" }, { actor: "b" })).toBe(false);
    expect(sameSpeaker({}, {})).toBe(false);
    expect(sameSpeaker({ actor: null }, { actor: null })).toBe(false);
    expect(sameSpeaker(undefined, undefined)).toBe(false);
  });
});
