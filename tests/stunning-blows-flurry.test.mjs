import { describe, it, expect, vi, beforeEach } from "vitest";
import { onFlurryCard, handleStunningBlowsRelay } from "../scripts/flurry-of-blows.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const feat = { slug: "stunning-blows", type: "feat" };

function strikeOf(outcomes) {
  let n = 0;
  const variants = [0, 1, 2].map(() => ({ roll: vi.fn(async () => ({ degreeOfSuccess: outcomes[n++] ?? 0 })) }));
  return { type: "strike", ready: true, totalModifier: 7, variants, item: { system: { category: "unarmed" }, isMelee: true } };
}

// #1720 live shapes: UserTargets (Set subclass) of Token objects, EmbeddedCollection (Map subclass).
class LiveToken { constructor(id) { this.document = { id }; } get id() { return this.document.id; } }
class LiveUserTargets extends Set {}
class LiveCollection extends Map {
  find(fn) { for (const v of this.values()) if (fn(v)) return v; return undefined; }
  get contents() { return [...this.values()]; }
}

function world({ outcomes = [2, 2], toggle = true, hasFeat = true, isGM = false, damageDealt = 6, owner = true, enemies = ["t2"], live = false } = {}) {
  const enemyCombatants = enemies.map((tid) => ({
    id: `c${tid.slice(1)}`, tokenId: tid, name: `Enemy ${tid}`, isDefeated: false, token: { id: tid },
    actor: { system: { attributes: { hp: { value: 30, temp: 0 } } } },
  }));
  const targetCombatant = enemyCombatants[0];
  const hp = targetCombatant.actor.system.attributes.hp;
  const mover = {
    id: "c1", tokenId: "t1", isDefeated: false, token: { id: "t1" },
    getFlag: () => false,
    flags: { [TRACKER_NAMESPACE]: { log: [{ msgId: "m1" }] } },
    actor: {
      system: { actions: [strikeOf(outcomes)] },
      items: hasFeat ? [feat] : [],
      rules: [{ key: "RollOption", option: "stunning-blows", value: toggle }],
      testUserPermission: () => owner,
    },
  };
  const all = [mover, ...enemyCombatants];
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } },
    combatant: mover,
    combatants: live
      ? new LiveCollection(all.map((c) => [c.id, c]))
      : { find: (fn) => all.find(fn), get: (id) => all.find((c) => c.id === id) },
  };
  const emit = vi.fn();
  const game = {
    user: { id: "u1", isGM, targets: live ? new LiveUserTargets(enemies.map((i) => new LiveToken(i))) : new Set(enemies.map((i) => ({ id: i, document: { id: i } }))) },
    users: { get: (id) => ({ id }) },
    combats: { contents: [combat], get: () => combat },
    socket: { emit },
  };
  const postDamage = vi.fn(async ({ target }) => { target.actor.system.attributes.hp.value -= damageDealt; });
  return { mover, combat, game, targetCombatant, enemyCombatants, emit, postDamage };
}
const card = () => ({
  id: "m1", author: { id: "u1" }, speaker: { scene: "s1", token: "t1" },
  flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:flurry-of-blows"] } } },
});
const mkDeps = (w, over = {}) => ({
  game: w.game, log: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() }, notify: vi.fn(),
  sleepFn: vi.fn(async () => {}), isModuleCombat: () => true,
  areHostile: () => true, chebyshevSquares: () => 1, actionReachSquares: () => 1,
  withDialogsSuppressed: async (_g, fn) => fn(),
  rollStrikeDamage: vi.fn(async (_s, { outcome }) => ({ total: 6, outcome })),
  postDamage: w.postDamage, wouldDefeat: () => false, isFlourish: () => false,
  resolveStunning: vi.fn(async () => ({ fired: true, text: "stunned!" })),
  pickTargets: vi.fn(async (_e, defaults) => defaults),
  announceTargets: vi.fn(async () => {}),
  ...over,
});

beforeEach(() => {
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getSpeaker: () => ({}) };
});

describe("player Flurry + Stunning Blows (#1751)", () => {
  it("a GM client resolves the save once after the damage lands and posts one line", async () => {
    const w = world({ isGM: true }); const d = mkDeps(w);
    await onFlurryCard(card(), d);
    expect(d.resolveStunning).toHaveBeenCalledTimes(1);
    const args = d.resolveStunning.mock.calls[0][0];
    expect(args.appliedDamage).toBe(6);
    expect(args.outcomes).toEqual(["success", "success"]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(w.emit).not.toHaveBeenCalled();
  });

  it("a player client relays the request to the GM instead of resolving", async () => {
    const w = world({ isGM: false }); const d = mkDeps(w);
    await onFlurryCard(card(), d);
    expect(d.resolveStunning).not.toHaveBeenCalled();
    expect(w.emit).toHaveBeenCalledTimes(1);
    expect(w.emit.mock.calls[0][1]).toMatchObject({ type: "stunningBlowsRelay", combatId: "k1", monkId: "c1", targetId: "c2", appliedDamage: 6, cardId: "m1" });
  });

  it.each([
    ["both Strikes miss", { outcomes: [0, 0] }],
    ["the hit is fully resisted (no HP lost)", { damageDealt: 0 }],
    ["the toggle is off", { toggle: false }],
    ["the Monk has no feat", { hasFeat: false }],
  ])("rolls no save when %s", async (_n, over) => {
    const w = world({ isGM: true, ...over }); const d = mkDeps(w);
    await onFlurryCard(card(), d);
    expect(d.resolveStunning).not.toHaveBeenCalled();
    expect(w.emit).not.toHaveBeenCalled();
  });

  it("a throwing resolver is logged and the Flurry still resolved", async () => {
    const w = world({ isGM: true });
    const d = mkDeps(w, { resolveStunning: vi.fn(async () => { throw new Error("boom"); }) });
    await onFlurryCard(card(), d);
    expect(w.postDamage).toHaveBeenCalledTimes(1);
    expect(d.log.error).toHaveBeenCalledTimes(1);
    expect(d.log.error.mock.calls[0][0]).toContain("#1751:");
  });
});

describe.each([["plain Set", false], ["live UserTargets of Tokens", true]])("Stunning Blows per creature (%s)", (_n, live) => {
  it("GM client: two creatures both hit resolve twice, each with its own target, outcomes and damage", async () => {
    const w = world({ isGM: true, live, enemies: ["t2", "t3"], outcomes: [3, 2] }); const d = mkDeps(w);
    await onFlurryCard(card(), d);
    expect(d.resolveStunning).toHaveBeenCalledTimes(2);
    const [a, b] = d.resolveStunning.mock.calls.map((c) => c[0]);
    expect(a.target.id).toBe("c2"); expect(a.outcomes).toEqual(["criticalSuccess"]); expect(a.appliedDamage).toBe(6);
    expect(b.target.id).toBe("c3"); expect(b.outcomes).toEqual(["success"]); expect(b.appliedDamage).toBe(6);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(2);
  });

  it("only creature B hit: Stunning Blows once, for B", async () => {
    const w = world({ isGM: true, live, enemies: ["t2", "t3"], outcomes: [0, 2] }); const d = mkDeps(w);
    await onFlurryCard(card(), d);
    expect(d.resolveStunning).toHaveBeenCalledTimes(1);
    expect(d.resolveStunning.mock.calls[0][0].target.id).toBe("c3");
  });

  it("a failure on creature A's save does not stop creature B's", async () => {
    const w = world({ isGM: true, live, enemies: ["t2", "t3"] });
    const resolveStunning = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ fired: true, text: "B stunned" });
    const d = mkDeps(w, { resolveStunning });
    await onFlurryCard(card(), d);
    expect(resolveStunning).toHaveBeenCalledTimes(2);
    expect(d.log.error).toHaveBeenCalledTimes(1);
    expect(resolveStunning.mock.calls[1][0].target.id).toBe("c3");
  });

  it("player client: two relays, one per creature, on the same card", async () => {
    const w = world({ isGM: false, live, enemies: ["t2", "t3"] }); const d = mkDeps(w);
    await onFlurryCard(card(), d);
    expect(w.emit).toHaveBeenCalledTimes(2);
    const payloads = w.emit.mock.calls.map((c) => c[1]);
    expect(payloads.map((p) => p.targetId)).toEqual(["c2", "c3"]);
    for (const p of payloads) expect(p).toMatchObject({ type: "stunningBlowsRelay", combatId: "k1", monkId: "c1", cardId: "m1", appliedDamage: 6, outcomes: ["success"] });
  });

  it("the same creature picked twice runs Stunning Blows once, as today", async () => {
    const w = world({ isGM: true, live, enemies: ["t2", "t3"] });
    const d = mkDeps(w, { pickTargets: vi.fn(async (eligible) => ({ first: eligible[0], second: eligible[0] })) });
    await onFlurryCard(card(), d);
    expect(d.resolveStunning).toHaveBeenCalledTimes(1);
    expect(d.resolveStunning.mock.calls[0][0].outcomes).toEqual(["success", "success"]);
  });
});

describe("handleStunningBlowsRelay: two creatures on one card", () => {
  const msg = (over = {}) => ({
    type: "stunningBlowsRelay", combatId: "k1", monkId: "c1", targetId: "c2", outcomes: ["success"], appliedDamage: 5, cardId: "card-x", ...over,
  });
  it("resolves both creatures of one card but refuses a repeat of the same card and creature", async () => {
    const w = world({ isGM: true, enemies: ["t2", "t3"] }); const d = mkDeps(w);
    expect(await handleStunningBlowsRelay(msg({ cardId: "card-two" }), "u2", d)).toBe(true);
    expect(await handleStunningBlowsRelay(msg({ cardId: "card-two", targetId: "c3" }), "u2", d)).toBe(true);
    expect(await handleStunningBlowsRelay(msg({ cardId: "card-two" }), "u2", d)).toBe(false);
    expect(await handleStunningBlowsRelay(msg({ cardId: "card-two", targetId: "c3" }), "u2", d)).toBe(false);
    expect(d.resolveStunning).toHaveBeenCalledTimes(2);
  });
});

describe("handleStunningBlowsRelay (GM side)", () => {
  const msg = (over = {}) => ({
    type: "stunningBlowsRelay", combatId: "k1", monkId: "c1", targetId: "c2", outcomes: ["success", "failure"], appliedDamage: 5, cardId: `card-${Math.random()}`, ...over,
  });

  it("resolves for a sender who owns the Monk, once per Flurry card", async () => {
    const w = world({ isGM: true }); const d = mkDeps(w);
    const m = msg();
    expect(await handleStunningBlowsRelay(m, "u2", d)).toBe(true);
    expect(await handleStunningBlowsRelay(m, "u2", d)).toBe(false);
    expect(d.resolveStunning).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a non-GM client", { isGM: false }, {}],
    ["a sender who does not own the Monk", { isGM: true, owner: false }, {}],
    ["a missing combatant", { isGM: true }, { targetId: "nope" }],
    ["no hit outcomes", { isGM: true }, { outcomes: ["bogus"] }],
  ])("ignores %s", async (_n, worldOver, msgOver) => {
    const w = world(worldOver); const d = mkDeps(w);
    expect(await handleStunningBlowsRelay(msg(msgOver), "u2", d)).toBe(false);
    expect(d.resolveStunning).not.toHaveBeenCalled();
  });

  it("keeps all three outcomes of a Triangle Shot relay (#1754)", async () => {
    const w = world({ isGM: true }); const d = mkDeps(w);
    expect(await handleStunningBlowsRelay(msg({ outcomes: ["success", "failure", "criticalSuccess"] }), "u2", d)).toBe(true);
    expect(d.resolveStunning.mock.calls[0][0].outcomes).toEqual(["success", "failure", "criticalSuccess"]);
  });

  it("ignores a request when it is not the Monk's turn", async () => {
    const w = world({ isGM: true }); w.combat.combatant = { id: "other" }; const d = mkDeps(w);
    expect(await handleStunningBlowsRelay(msg(), "u2", d)).toBe(false);
    expect(d.resolveStunning).not.toHaveBeenCalled();
  });
});
