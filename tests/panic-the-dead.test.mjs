import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  PANIC_THE_DEAD, isPanicTheDead, panicFeatState, isUndeadActor, panicTheDeadRider, blockedByFearImmunity, startOfNextTurnOf,
  applyPanicTheDead, handlePanicSaveMessage,
} from "../scripts/panic-the-dead.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2590 Panic the Dead (cleric level 2, pf2e 8.7.2): a Heal that damages an undead whose basic Fortitude save fails also makes it Frightened 1;
// a critical failure also gives Fleeing until the start of the Cleric's next turn. Mindless undead are not immune for being mindless.
const REAL = JSON.parse(readFileSync(new URL("./fixtures/panic-the-dead-real.json", import.meta.url), "utf8"));
const feat = () => ({ id: "f1", slug: "panic-the-dead", name: "Panic the Dead", system: structuredClone(REAL.system) });
const caster = (feats = [feat()]) => ({ name: "Threepwood", itemTypes: { feat: feats } });
// Live shapes: actor.traits is a Set; actor.attributes.immunities is an array of objects with type and test(Set).
const undeadActor = ({ mindless = false, frightened = null, immunities = [] } = {}) => ({
  name: "Ghoul", traits: new Set(["undead", ...(mindless ? ["mindless"] : [])]),
  attributes: { immunities },
  getCondition: (s) => (s === "frightened" && frightened ? { value: frightened } : null),
  increaseCondition: vi.fn(async () => ({})), conditions: [],
});
const immunity = (type, matches) => ({ type, test: (opts) => matches.some((m) => opts.has(m)) });

describe("the pin", () => {
  it("is the real feat text; a one-word change or another slug is not", () => {
    expect(PANIC_THE_DEAD.descriptionHash).toBe("1182c62910557a");
    expect(isPanicTheDead(feat())).toBe(true);
    const drifted = feat();
    drifted.system.description.value = drifted.system.description.value.replace("terror", "joy");
    expect(isPanicTheDead(drifted)).toBe(false);
    expect(isPanicTheDead({ ...feat(), slug: "other" })).toBe(false);
    expect(panicFeatState(caster())).toBe("ok");
    expect(panicFeatState(caster([drifted]))).toBe("drifted");
    expect(panicFeatState(caster([]))).toBe("none");
  });
});

describe("panicTheDeadRider", () => {
  const base = { spellSlug: "heal", casterActor: caster(), targetActor: undeadActor() };
  it("failure: Frightened 1; critical failure: also Fleeing", () => {
    expect(panicTheDeadRider({ ...base, outcome: "failure" })).toEqual({ frightened: 1, fleeing: false });
    expect(panicTheDeadRider({ ...base, outcome: "criticalFailure" })).toEqual({ frightened: 1, fleeing: true });
  });
  it("nothing for a success, a living target, another spell, a caster without the feat, or a drifted text", () => {
    expect(panicTheDeadRider({ ...base, outcome: "success" })).toBeNull();
    expect(panicTheDeadRider({ ...base, outcome: "criticalSuccess" })).toBeNull();
    expect(panicTheDeadRider({ ...base, outcome: "failure", targetActor: { traits: new Set(["humanoid"]) } })).toBeNull();
    expect(panicTheDeadRider({ ...base, outcome: "failure", spellSlug: "harm" })).toBeNull();
    expect(panicTheDeadRider({ ...base, outcome: "failure", casterActor: caster([]) })).toBeNull();
    const d = feat();
    d.system.description.value += " x";
    expect(panicTheDeadRider({ ...base, outcome: "failure", casterActor: caster([d]) })).toBeNull();
  });
  it("undead detection reads the live Set and falls back to the source array", () => {
    expect(isUndeadActor({ traits: new Set(["undead"]) })).toBe(true);
    expect(isUndeadActor({ system: { traits: { value: ["undead"] } } })).toBe(true);
    expect(isUndeadActor({ traits: new Set(["construct"]) })).toBe(false);
    expect(isUndeadActor(null)).toBe(false);
  });
});

describe("blockedByFearImmunity", () => {
  it("a mindless undead's mental immunity does not block it; a fear or a Frightened immunity does", () => {
    expect(blockedByFearImmunity(undeadActor({ mindless: true, immunities: [immunity("mental", ["item:trait:mental"]), immunity("poison", ["damage:poison"])] }), "frightened")).toBe(false);
    expect(blockedByFearImmunity(undeadActor({ immunities: [immunity("fear-effects", ["item:trait:fear"])] }), "frightened")).toBe(true);
    expect(blockedByFearImmunity(undeadActor({ immunities: [immunity("frightened", ["item:slug:frightened"])] }), "frightened")).toBe(true);
    expect(blockedByFearImmunity(undeadActor({ immunities: [immunity("frightened", ["item:slug:frightened"])] }), "fleeing")).toBe(false);
  });
});

describe("startOfNextTurnOf", () => {
  const combat = (turn, round = 2) => ({ round, turn, turns: [{ id: "a" }, { id: "cleric" }, { id: "b" }] });
  it("this round when the Cleric acts later, else next round; null when absent", () => {
    expect(startOfNextTurnOf(combat(0), "cleric")).toEqual({ round: 2, turn: 1 });
    expect(startOfNextTurnOf(combat(1), "cleric")).toEqual({ round: 3, turn: 1 });
    expect(startOfNextTurnOf(combat(2), "cleric")).toEqual({ round: 3, turn: 1 });
    expect(startOfNextTurnOf(combat(0), "gone")).toBeNull();
  });
});

describe("applyPanicTheDead", () => {
  const mk = (over = {}) => {
    const target = { id: "t", name: "Ghoul", actor: undeadActor(over.actor) };
    const clericC = { id: "cleric", name: "Threepwood", actor: caster() };
    const combat = { round: 2, turn: 0, turns: [{ id: "a" }, { id: "cleric" }] };
    const deps = { recordExpiry: vi.fn(async () => {}), note: vi.fn(async () => {}) };
    return { target, caster: clericC, combat, deps };
  };
  it("Frightened 1 once on a failure; Frightened + tracked Fleeing on a critical failure", async () => {
    const f = mk();
    await applyPanicTheDead({ frightened: 1, fleeing: false }, f, f.deps);
    expect(f.target.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(f.target.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    expect(f.deps.recordExpiry).not.toHaveBeenCalled();
    const c = mk();
    await applyPanicTheDead({ frightened: 1, fleeing: true }, c, c.deps);
    expect(c.target.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    expect(c.target.actor.increaseCondition).toHaveBeenCalledWith("fleeing");
    expect(c.deps.recordExpiry).toHaveBeenCalledWith(c.combat, { targetId: "t", conditionSlug: "fleeing", expiry: { untilRoundTurn: { round: 2, turn: 1 } }, source: "Panic the Dead" });
    expect(c.deps.note).toHaveBeenCalledTimes(1);
  });
  it("a mindless undead is affected; a fear immunity blocks only that condition; an existing Frightened 2 is not lowered", async () => {
    const m = mk({ actor: { mindless: true, immunities: [immunity("mental", ["item:trait:mental"])] } });
    await applyPanicTheDead({ frightened: 1, fleeing: false }, m, m.deps);
    expect(m.target.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    const i = mk({ actor: { immunities: [immunity("fear-effects", ["item:trait:fear"])] } });
    await applyPanicTheDead({ frightened: 1, fleeing: true }, i, i.deps);
    expect(i.target.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(i.target.actor.increaseCondition).toHaveBeenCalledWith("fleeing");
    const two = mk({ actor: { frightened: 2 } });
    await applyPanicTheDead({ frightened: 1, fleeing: false }, two, two.deps);
    expect(two.target.actor.increaseCondition).not.toHaveBeenCalled();
  });
  it("never throws, and tells the GM when a write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = mk();
    f.target.actor.increaseCondition.mockRejectedValue(new Error("no"));
    await expect(applyPanicTheDead({ frightened: 1, fleeing: false }, f, f.deps)).resolves.toBeUndefined();
    expect(f.deps.note.mock.calls.at(-1)[0]).toContain("by hand");
  });
});

describe("handlePanicSaveMessage (a player's sheet cast)", () => {
  // Live card shape: flags.pf2e.context { type, outcome, domains }, flags.pf2e.origin { type, actor, rollOptions }, speaker.token.
  const card = (over = {}, id = "m1") => ({
    id, speaker: { token: "tok" },
    flags: { pf2e: { context: { type: "saving-throw", outcome: "failure", domains: ["fortitude", "saving-throw"], ...over.context }, origin: { type: "spell", actor: "Actor.cleric", rollOptions: ["origin:item:slug:heal", "origin:item:type:spell"], ...over.origin } } },
  });
  const setup = (o = {}) => {
    const target = { id: "t", name: "Ghoul", actor: undeadActor() };
    const combat = { round: 1, turn: 0, turns: [{ id: "cleric" }], combatants: [target, { id: "cleric", actor: caster() }] };
    const apply = vi.fn(async () => {});
    return { target, combat, apply, deps: { isActiveGm: () => true, isModuleRolling: () => false, findCombatant: () => ({ combat, combatant: target }), resolveActor: () => caster(), casterCombatant: (c) => c.combatants[1], apply, driftNote: vi.fn(async () => {}), handled: new Set(), ...o } };
  };
  it("a failed Fortitude save from a Heal cast applies the rider once, even if the card is delivered twice", async () => {
    const s = setup();
    await handlePanicSaveMessage(card(), s.deps);
    await handlePanicSaveMessage(card(), s.deps);
    expect(s.apply).toHaveBeenCalledTimes(1);
    expect(s.apply.mock.calls[0][0]).toEqual({ frightened: 1, fleeing: false });
  });
  // #3154 (refs #3135): pf2e names only a LINKED token in a message speaker, so an unlinked actor's save (or a base-actor roll from a script)
  // carries speaker.actor and no speaker.token. The combatant is then found by the actor id, when exactly one combatant holds it.
  describe("speaker with no token (#3154)", () => {
    const tokenOnly = (target, combat) => (id) => (id === "tok" ? { combat, combatant: target } : null);
    const world = (over = {}) => {
      const s = setup(over);
      s.target.tokenId = "tok";
      s.target.actor.id = "ghoul-actor";
      globalThis.game = { combats: { contents: [s.combat] } };
      s.deps.findCombatant = tokenOnly(s.target, s.combat);
      return s;
    };
    afterEach(() => { delete globalThis.game; });
    it.each([[{ scene: "s1", actor: "ghoul-actor", token: null, alias: "Ghoul" }], [{ actor: "ghoul-actor" }]])("unlinked actor %j applies the rider once", async (speaker) => {
      const s = world();
      await handlePanicSaveMessage({ ...card({}, "u1"), speaker }, s.deps);
      expect(s.apply).toHaveBeenCalledTimes(1);
      expect(s.apply.mock.calls[0][0]).toEqual({ frightened: 1, fleeing: false });
    });
    it("the linked-token shape is unchanged", async () => {
      const s = world();
      await handlePanicSaveMessage({ ...card({}, "u2"), speaker: { scene: "s1", actor: "ghoul-actor", token: "tok" } }, s.deps);
      expect(s.apply).toHaveBeenCalledTimes(1);
    });
    it("a token that matches nothing does not fall back to the actor; two combatants of one actor, an empty speaker and a null actor match nothing", async () => {
      for (const [speaker, twin] of [[{ actor: "ghoul-actor", token: "other" }, false], [{ actor: "ghoul-actor" }, true], [{}, false], [{ actor: null, token: null }, false]]) {
        const s = world();
        if (twin) s.combat.combatants.push({ id: "g2", tokenId: "tok2", actor: { id: "ghoul-actor" } });
        await handlePanicSaveMessage({ ...card({}, `n${Math.random()}`), speaker }, s.deps);
        expect(s.apply).not.toHaveBeenCalled();
      }
    });
    it("a Collection of combatants (iterates its values) resolves the actor", async () => {
      const s = world();
      const list = s.combat.combatants;
      s.combat.combatants = { [Symbol.iterator]: () => list.values(), get contents() { return list; } };
      await handlePanicSaveMessage({ ...card({}, "col"), speaker: { actor: "ghoul-actor" } }, s.deps);
      expect(s.apply).toHaveBeenCalledTimes(1);
    });
  });
  it("a critical failure carries Fleeing", async () => {
    const s = setup();
    await handlePanicSaveMessage(card({ context: { outcome: "criticalFailure" } }, "m2"), s.deps);
    expect(s.apply.mock.calls[0][0]).toEqual({ frightened: 1, fleeing: true });
  });
  it("nothing for another spell, a Will save, a success, a module-rolled save, a non-GM client or a living saver", async () => {
    for (const [message, over] of [
      [card({ origin: { rollOptions: ["origin:item:slug:harm"] } }, "a1"), {}],
      [card({ context: { domains: ["will"] } }, "a2"), {}],
      [card({ context: { outcome: "success" } }, "a3"), {}],
      [card({}, "a4"), { isModuleRolling: () => true }],
      [card({}, "a5"), { isActiveGm: () => false }],
    ]) {
      const s = setup(over);
      await handlePanicSaveMessage(message, s.deps);
      expect(s.apply).not.toHaveBeenCalled();
    }
    const living = setup();
    living.target.actor = { traits: new Set(["humanoid"]) };
    await handlePanicSaveMessage(card({}, "a6"), living.deps);
    expect(living.apply).not.toHaveBeenCalled();
  });
  it("a drifted feat whispers the GM once and applies nothing", async () => {
    const d = feat();
    d.system.description.value += " x";
    const s = setup({ resolveActor: () => caster([d]) });
    await handlePanicSaveMessage(card({}, "b1"), s.deps);
    await handlePanicSaveMessage(card({}, "b2"), s.deps);
    expect(s.apply).not.toHaveBeenCalled();
    expect(s.deps.driftNote).toHaveBeenCalledTimes(1);
  });
  it("never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup({ findCombatant: () => { throw new Error("x"); } });
    await expect(handlePanicSaveMessage(card({}, "c1"), s.deps)).resolves.toBeUndefined();
  });
});

describe("module wiring", () => {
  it("module.mjs registers the chat hook; the AI save seam calls the rider from rollSaveWithReactions", () => {
    const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(mod).toMatch(/Hooks\.on\("createChatMessage",\s*\(message\)\s*=>\s*onPanicSaveMessage\(message,\s*isModuleRollingSave\)\)/);
    const core = readCombatSource();
    expect(core).toContain("panicAfterAiSave(");
  });
});
