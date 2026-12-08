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

function world({ outcomes = [2, 2], toggle = true, hasFeat = true, isGM = false, damageDealt = 6, owner = true } = {}) {
  const hp = { value: 30, temp: 0 };
  const targetCombatant = { id: "c2", tokenId: "t2", name: "Ogre", isDefeated: false, token: { id: "t2" }, actor: { system: { attributes: { hp } } } };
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
  const all = [mover, targetCombatant];
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } },
    combatant: mover,
    combatants: { find: (fn) => all.find(fn), get: (id) => all.find((c) => c.id === id) },
  };
  const emit = vi.fn();
  const game = {
    user: { id: "u1", isGM, targets: new Set([{ id: "t2", document: { id: "t2" } }]) },
    users: { get: (id) => ({ id }) },
    combats: { contents: [combat], get: () => combat },
    socket: { emit },
  };
  const postDamage = vi.fn(async () => { hp.value -= damageDealt; });
  return { mover, combat, game, targetCombatant, emit, postDamage };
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

  it("ignores a request when it is not the Monk's turn", async () => {
    const w = world({ isGM: true }); w.combat.combatant = { id: "other" }; const d = mkDeps(w);
    expect(await handleStunningBlowsRelay(msg(), "u2", d)).toBe(false);
    expect(d.resolveStunning).not.toHaveBeenCalled();
  });
});
