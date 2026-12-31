import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { runGiggles } from "../scripts/form-giggles.mjs";
import { endOfTargetsNextTurn } from "../scripts/dungeon-combat.mjs";

// #1972: Cloud of Giggles -- "If the dragon ends their turn sharing the same space as other creatures, each of those
// creatures must attempt a Will save or be Off-Guard from a fit of giggles until the end of the dragon's next turn."

const G = 100;

/** An actor in the cloud form (live shape: plain flag object; the effect item is found by id in `actor.items`). */
function dragonActor({ giggles = { dc: 41 }, inForm = true } = {}) {
  const store = inForm ? { form: { slug: "cloud-of-giggles", name: "Cloud of Giggles", entryKey: "k", effectUuid: "Actor.d.Item.fx1", dismissCost: 1, restricts: [], shareSpaces: true, onlyFly: true, ...(giggles ? { giggles } : {}) } } : {};
  return { id: "d", uuid: "Actor.d", items: Object.assign([], { get: (id) => (id === "fx1" ? { id } : undefined) }), getFlag: (_n, k) => store[k], unsetFlag: vi.fn(async () => {}) };
}
const token = (gx, gy, size = 1) => ({ x: gx * G, y: gy * G, width: size, height: size });
const creature = (id, gx, gy, { size = 1, defeated = false, wrap = false } = {}) => ({ id, name: id, isDefeated: defeated, actor: { id }, token: wrap ? { id, document: token(gx, gy, size) } : token(gx, gy, size) });

let combatNo = 0;
function setup({ victims, dragon = {}, giggles, inForm, round = 3, turn = 1 } = {}) {
  const d = { id: "dragon", name: "Dragon", isDefeated: false, actor: dragonActor({ giggles, inForm }), token: token(5, 5, 3), ...dragon };
  const combat = { id: `c${++combatNo}`, round, turn, scene: { grid: { size: G } }, turns: [], combatants: [d, ...victims] };
  combat.turns = combat.combatants;
  const outcomes = {};
  const deps = {
    rollWill: vi.fn(async (_c, _d, victim) => outcomes[victim.id] ?? "success"),
    applyOffGuard: vi.fn(async () => true),
    endOfNextTurn: endOfTargetsNextTurn,
  };
  return { combat, dragon: d, deps, outcomes };
}

describe("runGiggles (#1972)", () => {
  it("rolls once for each creature sharing the space; a failure is Off-Guard until the end of the DRAGON's next turn, the saver gets nothing", async () => {
    const a = creature("a", 5, 5); // inside the 3x3 cloud (5..7)
    const b = creature("b", 7, 7, { wrap: true }); // the cloud's far corner, via a Token placeable
    const s = setup({ victims: [a, b], turn: 2 });
    s.outcomes.a = "failure";
    s.outcomes.b = "success";
    const result = await runGiggles(s.combat, s.dragon, s.deps);
    expect(result).toEqual({ saved: ["b"], giggling: ["a"] });
    expect(s.deps.rollWill).toHaveBeenCalledTimes(2);
    expect(s.deps.applyOffGuard).toHaveBeenCalledTimes(1);
    const [victim, opts] = s.deps.applyOffGuard.mock.calls[0].slice(-2);
    expect(victim).toBe(a);
    // The dragon is slot 0 of the turn order: its next turn ends when slot 1 starts, next round.
    expect(opts.until).toEqual({ round: 4, turn: 1 });
  });

  it("the expiry is the dragon's slot, not the victim's (a victim acting later in the order)", async () => {
    const early = creature("early", 6, 6);
    const late = creature("late", 5, 6);
    const s = setup({ victims: [early, late], turn: 0, round: 5 });
    s.combat.turns = [early, s.dragon, late]; // dragon is slot 1; the combat is on slot 2 after its turn ended
    s.combat.turn = 2;
    s.outcomes.late = "criticalFailure";
    await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.applyOffGuard.mock.calls[0].at(-1).until).toEqual({ round: 6, turn: 2 });
  });

  it("success and critical success are fine; failure and critical failure giggle", async () => {
    const vs = ["cs", "s", "f", "cf"].map((id, i) => creature(id, 5 + (i % 3), 5));
    const s = setup({ victims: vs });
    Object.assign(s.outcomes, { cs: "criticalSuccess", s: "success", f: "failure", cf: "criticalFailure" });
    expect(await runGiggles(s.combat, s.dragon, s.deps)).toEqual({ saved: ["cs", "s"], giggling: ["f", "cf"] });
  });

  it("rolls nothing when nobody shares the space (adjacent squares do not count)", async () => {
    const s = setup({ victims: [creature("near", 8, 5), creature("above", 5, 4), creature("far", 20, 20)] });
    expect(await runGiggles(s.combat, s.dragon, s.deps)).toEqual({ saved: [], giggling: [] });
    expect(s.deps.rollWill).not.toHaveBeenCalled();
    expect(s.deps.applyOffGuard).not.toHaveBeenCalled();
  });

  it("never rolls for the dragon itself, nor for a defeated creature", async () => {
    const s = setup({ victims: [creature("dead", 6, 6, { defeated: true }), creature("alive", 6, 5)] });
    await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.rollWill.mock.calls.map((c) => c[2].id)).toEqual(["alive"]);
  });

  it("uses the record's DC (41 for the Ancient, 45 for the Archdragon)", async () => {
    for (const dc of [41, 45]) {
      const s = setup({ victims: [creature("a", 6, 6)], giggles: { dc } });
      await runGiggles(s.combat, s.dragon, s.deps);
      expect(s.deps.rollWill.mock.calls[0][3]).toBe(dc);
    }
  });

  it("rolls once per creature per dragon turn (a second call, e.g. a duplicated hook, rolls nothing), and again the next round", async () => {
    const s = setup({ victims: [creature("a", 6, 6)] });
    s.outcomes.a = "failure";
    await runGiggles(s.combat, s.dragon, s.deps);
    const again = await runGiggles(s.combat, s.dragon, s.deps);
    expect(again).toEqual({ saved: [], giggling: [] });
    expect(s.deps.rollWill).toHaveBeenCalledTimes(1);
    s.combat.round += 1;
    await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.rollWill).toHaveBeenCalledTimes(2);
  });

  it("does nothing for a dragon not in the form, or in a form without giggles", async () => {
    for (const over of [{ inForm: false }, { giggles: null }]) {
      const s = setup({ victims: [creature("a", 6, 6)], ...over });
      expect(await runGiggles(s.combat, s.dragon, s.deps)).toEqual({ saved: [], giggling: [] });
      expect(s.deps.rollWill).not.toHaveBeenCalled();
    }
  });

  it("a throwing roll, or a throwing apply, for one creature does not stop the next", async () => {
    const s = setup({ victims: [creature("a", 5, 5), creature("b", 6, 5), creature("c", 7, 5)] });
    s.deps.rollWill = vi.fn(async (_c, _d, v) => {
      if (v.id === "a") throw new Error("roll failed");
      return "failure";
    });
    s.deps.applyOffGuard = vi.fn(async (_c, _d, v) => {
      if (v.id === "b") throw new Error("apply failed");
      return true;
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runGiggles(s.combat, s.dragon, s.deps);
    // "a" never rolled (its roll threw); "b" failed the save (its Off-Guard threw); "c" giggles.
    expect(result.giggling).toEqual(["b", "c"]);
    expect(s.deps.rollWill).toHaveBeenCalledTimes(3);
    expect(s.deps.applyOffGuard).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });
});

// The wiring: the module's own Will save (rollSaveWithReactions) and condition path, and the expiry record.
describe("runGigglesAtEndOfTurn wiring (#1972)", () => {
  const FLAG = "npcAbilityExpiry";
  const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

  /** A victim whose Will save lands on `outcome`; the system posts the chat message the module reads the outcome from (live shape). */
  function victimCombatant(id, gx, gy, outcome, { offGuard = false } = {}) {
    const actor = {
      id, type: "npc", uuid: `Actor.${id}`,
      saves: { will: { roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
        return { degreeOfSuccess: DEGREES.indexOf(outcome) === 0 ? 0 : DEGREES.indexOf(outcome), total: 20 };
      }) } },
      getCondition: vi.fn((slug) => (slug === "off-guard" && offGuard ? { slug, value: null } : null)),
      increaseCondition: vi.fn(async (slug) => ({ slug, setFlag: vi.fn(async () => {}) })),
      itemTypes: { reaction: [], action: [] }, items: [],
    };
    return { id, name: id, isDefeated: false, actor, token: token(gx, gy), getFlag: () => undefined };
  }

  function world({ victims, flags = {} }) {
    const d = { id: "dragon", name: "Dragon", isDefeated: false, actor: dragonActor(), token: token(5, 5, 3), getFlag: () => undefined };
    const store = { ...flags };
    const combat = {
      id: `w${++combatNo}`, round: 2, turn: 1, scene: { grid: { size: G } }, flags: store,
      combatants: [d, ...victims], turns: [d, ...victims],
      getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }),
    };
    d.combat = combat;
    for (const v of victims) v.combat = combat;
    globalThis.game = { messages: { contents: [] }, users: { activeGM: { isSelf: true } }, time: { worldTime: 0 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
    globalThis.foundry = { utils: {} };
    return { combat, dragon: d, store };
  }

  it("rolls the module's Will save at the record's DC and gives a failure Off-Guard, recorded to end with the dragon's next turn", async () => {
    const { runGigglesAtEndOfTurn } = await import("../scripts/dungeon-combat.mjs");
    const a = victimCombatant("a", 6, 6, "failure");
    const b = victimCombatant("b", 7, 7, "success");
    const far = victimCombatant("far", 20, 20, "failure");
    const w = world({ victims: [a, b, far] });
    await runGigglesAtEndOfTurn(w.dragon, w.combat);
    expect(a.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 41 }, createMessage: true }));
    expect(far.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(a.actor.increaseCondition).toHaveBeenCalledWith("off-guard");
    expect(b.actor.increaseCondition).not.toHaveBeenCalled();
    // dragon = slot 0, the combat has moved on to slot 1 of round 2: its next turn ends at the start of slot 1, round 3.
    expect(w.store[FLAG]).toEqual([
      expect.objectContaining({ targetId: "a", conditionSlug: "off-guard", source: "Cloud of Giggles", expiry: { untilRoundTurn: { round: 3, turn: 1 } } }),
    ]);
  });

  it("a creature that fails again replaces its earlier Cloud entry (so the old expiry cannot strip the new Off-Guard); other entries stay", async () => {
    const { runGigglesAtEndOfTurn } = await import("../scripts/dungeon-combat.mjs");
    const a = victimCombatant("a", 6, 6, "criticalFailure", { offGuard: true });
    const old = { targetId: "a", conditionSlug: "off-guard", source: "Cloud of Giggles", expiry: { untilRoundTurn: { round: 2, turn: 1 } }, expiresAtWorldTime: null };
    const other = { targetId: "a", conditionSlug: "off-guard", source: "Sly Disarm", expiry: { untilRoundTurn: { round: 2, turn: 1 } }, expiresAtWorldTime: null };
    const w = world({ victims: [a], flags: { [FLAG]: [old, other] } });
    await runGigglesAtEndOfTurn(w.dragon, w.combat);
    expect(a.actor.increaseCondition).not.toHaveBeenCalled(); // already Off-Guard: no stacking
    expect(w.store[FLAG]).toEqual([other, expect.objectContaining({ targetId: "a", source: "Cloud of Giggles", expiry: { untilRoundTurn: { round: 3, turn: 1 } } })]);
  });

  it("an Off-Guard from some other source, with no Cloud entry of ours, is left alone (nothing recorded)", async () => {
    const { runGigglesAtEndOfTurn } = await import("../scripts/dungeon-combat.mjs");
    const a = victimCombatant("a", 6, 6, "failure", { offGuard: true });
    const w = world({ victims: [a] });
    await runGigglesAtEndOfTurn(w.dragon, w.combat);
    expect(w.store[FLAG]).toBeUndefined();
  });

  it("module.mjs runs it from the pf2e.endTurn hook, inside the active-GM gate", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const hook = src.slice(src.indexOf('Hooks.on("pf2e.endTurn", (combatant, encounter) => {'));
    const body = hook.slice(0, hook.indexOf("});"));
    expect(body.indexOf("activeGM")).toBeGreaterThan(-1);
    expect(body.indexOf("runGigglesAtEndOfTurn(combatant")).toBeGreaterThan(body.indexOf("activeGM"));
  });
});

// #4431: a troop shares the space when ANY segment token does, and each such segment saves by itself.
// Live shape (tests/troop-area-spell-per-segment.test.mjs): one combatant, `tokens` = [lead, lead, other], segment tokens carry their own actor, `traits.value` an Array with "troop".
describe("runGiggles saves once per troop segment (#4431)", () => {
  const troop = (id, lead, other) => {
    const seg = (suffix, [gx, gy]) => ({ id: `${id}-${suffix}`, ...token(gx, gy), actor: { id: `${id}-${suffix}`, type: "npc", system: { traits: { value: ["troop"] } } } });
    const t1 = seg("1", lead);
    const t2 = seg("2", other);
    const c = { id, name: id, isDefeated: false, actor: t1.actor, token: t1 };
    Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
    return c;
  };
  it("only a NON-lead segment inside the cloud: that segment saves once, as its own view (the lead is outside)", async () => {
    const t = troop("troop", [0, 0], [6, 6]);
    const s = setup({ victims: [t] });
    s.outcomes.troop = "failure";
    const result = await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.rollWill).toHaveBeenCalledTimes(1);
    const victim = s.deps.rollWill.mock.calls[0][2];
    expect(victim.id).toBe("troop");
    expect(victim.token.id).toBe("troop-2");
    expect(victim.actor.id).toBe("troop-2");
    expect(result).toEqual({ saved: [], giggling: ["troop"] });
    expect(s.deps.applyOffGuard.mock.calls[0][2].token.id).toBe("troop-2");
  });
  it("both segments inside: two saves, one per segment token, and the once-per-turn guard is per segment", async () => {
    const t = troop("troop", [5, 5], [7, 7]);
    const s = setup({ victims: [t] });
    await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.rollWill.mock.calls.map((c) => c[2].token.id).sort()).toEqual(["troop-1", "troop-2"]);
    await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.rollWill).toHaveBeenCalledTimes(2); // the same turn again rolls nobody twice
  });
  it("a plain creature is still the plain combatant (no view)", async () => {
    const a = creature("a", 5, 5);
    const s = setup({ victims: [a] });
    await runGiggles(s.combat, s.dragon, s.deps);
    expect(s.deps.rollWill.mock.calls[0][2]).toBe(a);
  });
});

// #4431: the Off-Guard of a failed segment is on THAT segment's actor, so its expiry entry names the segment and the expiry removes it there.
describe("a troop segment's giggle Off-Guard expires on that segment (#4431)", () => {
  const FLAG = "npcAbilityExpiry";
  const troopWorld = (outcomes) => {
    const seg = (suffix, gx, gy, outcome) => {
      const actor = {
        id: `t-${suffix}`, type: "npc", uuid: `Actor.t-${suffix}`, system: { traits: { value: ["troop"] } },
        saves: { will: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); return { degreeOfSuccess: outcome === "failure" ? 1 : 2, total: 20 }; }) } },
        getCondition: vi.fn(() => null), increaseCondition: vi.fn(async (slug) => ({ slug, setFlag: vi.fn(async () => {}) })), decreaseCondition: vi.fn(async () => {}),
        itemTypes: { reaction: [], action: [] }, items: [],
      };
      return { id: `tok-${suffix}`, ...token(gx, gy), actor };
    };
    const t1 = seg("1", 20, 20, outcomes[0]);
    const t2 = seg("2", 6, 6, outcomes[1]);
    const troop = { id: "troop", name: "troop", isDefeated: false, actor: t1.actor, token: t1, getFlag: () => undefined };
    Object.defineProperty(troop, "tokens", { get: () => [t1, t1, t2], configurable: true });
    const d = { id: "dragon", name: "Dragon", isDefeated: false, actor: dragonActor(), token: token(5, 5, 3), getFlag: () => undefined };
    const store = {};
    const combat = { id: `tw${++combatNo}`, round: 2, turn: 1, scene: { grid: { size: G } }, combatants: [d, troop], turns: [d, troop], getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }) };
    d.combat = combat;
    return { d, combat, store, troop, t1, t2 };
  };
  beforeEach(() => {
    globalThis.game = { ...(globalThis.game ?? {}), messages: { contents: [] }, i18n: { localize: (k) => k, format: (k) => k }, user: { isGM: true }, settings: { get: () => undefined }, time: { worldTime: 0 } };
  });
  it("the non-lead segment fails: Off-Guard lands on its own actor and the entry names the segment; the expiry lifts it from that actor, not the lead's", async () => {
    const { runGigglesAtEndOfTurn } = await import("../scripts/dungeon-combat.mjs");
    const { removeTrackedCondition } = await import("../scripts/combat-leaves.mjs");
    const w = troopWorld(["success", "failure"]);
    await runGigglesAtEndOfTurn(w.d, w.combat);
    expect(w.t2.actor.increaseCondition).toHaveBeenCalledWith("off-guard");
    expect(w.t1.actor.increaseCondition).not.toHaveBeenCalled();
    expect(w.store[FLAG]).toEqual([expect.objectContaining({ targetId: "troop", segmentTokenId: "tok-2", source: "Cloud of Giggles" })]);
    await removeTrackedCondition(w.combat, w.store[FLAG][0]);
    expect(w.t2.actor.decreaseCondition).toHaveBeenCalledWith("off-guard", { forceRemove: true });
    expect(w.t1.actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it("two failed segments keep two entries (one per segment), neither replacing the other", async () => {
    const { runGigglesAtEndOfTurn } = await import("../scripts/dungeon-combat.mjs");
    const w = troopWorld(["failure", "failure"]);
    w.t1.x = 5 * G; w.t1.y = 5 * G;
    await runGigglesAtEndOfTurn(w.d, w.combat);
    expect(w.store[FLAG].map((e) => e.segmentTokenId).sort()).toEqual(["tok-1", "tok-2"]);
  });
  it("an entry with no segment (a plain creature, or one written before this) still lifts the combatant's own actor", async () => {
    const { removeTrackedCondition } = await import("../scripts/combat-leaves.mjs");
    const w = troopWorld(["success", "success"]);
    await removeTrackedCondition(w.combat, { targetId: "troop", conditionSlug: "off-guard", expiry: {} });
    expect(w.t1.actor.decreaseCondition).toHaveBeenCalledWith("off-guard", { forceRemove: true });
  });
});
