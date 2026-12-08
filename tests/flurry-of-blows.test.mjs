import { describe, it, expect, vi } from "vitest";
import { onFlurryCard, registerFlurryOfBlowsHooks } from "../scripts/flurry-of-blows.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function makeStrike({ outcomes = [2, 2] } = {}) {
  const rolls = [];
  const variants = [0, 1, 2].map((i) => ({
    roll: vi.fn(async () => {
      rolls.push(i);
      return { degreeOfSuccess: outcomes[rolls.length - 1] ?? 0 };
    }),
  }));
  return {
    type: "strike", ready: true, totalModifier: 7, variants, rolls,
    item: { system: { category: "unarmed" }, isMelee: true },
  };
}

function world({ strike = makeStrike(), agent = false, current = true, defeated = false, log = [{ msgId: "m1" }], targets, hostile = true } = {}) {
  const targetCombatant = { id: "c2", tokenId: "t2", isDefeated: false, token: { id: "t2" }, actor: { attributes: {} } };
  const mover = {
    id: "c1", tokenId: "t1", isDefeated: defeated,
    getFlag: (scope, key) => (scope === MODULE_ID && key === "agentControlled" ? agent : undefined),
    flags: { [TRACKER_NAMESPACE]: { log } },
    actor: { system: { actions: [strike] } },
  };
  const all = [mover, targetCombatant];
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } },
    combatant: current ? mover : { id: "other" },
    combatants: { find: (fn) => all.find(fn), get: (id) => all.find((c) => c.id === id) },
  };
  const tokenOf = (id) => ({ id, document: { id } });
  const game = {
    user: { id: "u1", targets: targets ?? new Set([tokenOf("t2")]) },
    combats: { contents: [combat], get: () => combat },
  };
  return { mover, combat, game, strike, targetCombatant, tokenOf };
}
const card = (over = {}) => ({
  id: "m1", author: { id: "u1" }, speaker: { scene: "s1", token: "t1" },
  flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:flurry-of-blows"] } } },
  ...over,
});
const mkDeps = (w, over = {}) => ({
  game: w.game, log: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() }, notify: vi.fn(),
  sleepFn: vi.fn(async () => {}), isModuleCombat: () => true,
  areHostile: () => true, chebyshevSquares: () => 1, actionReachSquares: () => 1,
  withDialogsSuppressed: async (_g, fn) => fn(),
  rollStrikeDamage: vi.fn(async (_s, { outcome }) => ({ total: 6, outcome })),
  postDamage: vi.fn(async () => {}),
  wouldDefeat: () => false,
  isFlourish: () => false,
  ...over,
});
const NS = "PF2EDC.Dungeon.Combat.Flurry";

describe("onFlurryCard", () => {
  it("rolls both Strikes at MAP steps [v, v+1] and posts combined damage once", async () => {
    const w = world(); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(w.strike.rolls).toEqual([0, 1]);
    expect(deps.rollStrikeDamage).toHaveBeenCalledTimes(2);
    for (const call of deps.rollStrikeDamage.mock.calls) expect(call[1].createMessage).toBe(false);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(2);
  });

  it("starts from the current MAP step", async () => {
    const w = world({ log: [{ msgId: "m1" }, { msgId: "a", isMapRelevant: true, type: "attack" }] });
    await onFlurryCard(card(), mkDeps(w));
    expect(w.strike.rolls).toEqual([1, 2]);
  });

  it("posts a single hit's damage once when only one Strike hits", async () => {
    const w = world({ strike: makeStrike({ outcomes: [0, 3] }) }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.rollStrikeDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(1);
    expect(deps.postDamage.mock.calls[0][0].hits[0].outcome).toBe("criticalSuccess");
  });

  it("posts no damage when both Strikes miss", async () => {
    const w = world({ strike: makeStrike({ outcomes: [0, 0] }) }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(w.strike.rolls).toEqual([0, 1]);
    expect(deps.postDamage).not.toHaveBeenCalled();
  });

  it("skips the second Strike when the first hit alone would defeat the target", async () => {
    const w = world(); const deps = mkDeps(w, { wouldDefeat: () => true });
    await onFlurryCard(card(), deps);
    expect(w.strike.rolls).toEqual([0]);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(1);
  });

  it.each([
    ["another user's card", { author: { id: "u2" } }, {}, {}],
    ["an AI-controlled combatant", {}, { agent: true }, {}],
    ["not the combatant's turn", {}, { current: false }, {}],
    ["a defeated combatant", {}, { defeated: true }, {}],
    ["outside a module combat", {}, {}, { isModuleCombat: () => false }],
    ["another feat", { flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:defensive-advance"] } } } }, {}, {}],
  ])("does nothing for %s", async (_n, msgOver, worldOver, depsOver) => {
    const w = world(worldOver); const deps = mkDeps(w, depsOver);
    await onFlurryCard(card(msgOver), deps);
    expect(w.strike.rolls).toEqual([]);
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.postDamage).not.toHaveBeenCalled();
  });

  it("logs a debug line at a silent early return", async () => {
    const w = world({ agent: true }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.log.debug).toHaveBeenCalled();
    expect(deps.log.debug.mock.calls[0][0]).toMatch(/^pf2e-dungeon-crawl \| #1718:/);
  });

  it("notifies and rolls nothing with no target", async () => {
    const w = world({ targets: new Set() }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NoTarget`);
    expect(w.strike.rolls).toEqual([]);
  });

  it("notifies and rolls nothing with two targets", async () => {
    const w0 = world(); const w = world({ targets: new Set([w0.tokenOf("t2"), w0.tokenOf("t3")]) }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.MultipleTargets`);
    expect(w.strike.rolls).toEqual([]);
  });

  it("notifies and rolls nothing for an ally", async () => {
    const w = world(); const deps = mkDeps(w, { areHostile: () => false });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NotHostile`);
    expect(w.strike.rolls).toEqual([]);
  });

  it("notifies and rolls nothing for a defeated target or self", async () => {
    const w = world(); w.targetCombatant.isDefeated = true; const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NotHostile`);
    const w2 = world({ targets: new Set([world().tokenOf("t1")]) }); const deps2 = mkDeps(w2);
    await onFlurryCard(card(), deps2);
    expect(deps2.notify).toHaveBeenCalledWith(`${NS}.NotHostile`);
    expect(w2.strike.rolls).toEqual([]);
  });

  it("notifies when there is no unarmed Strike in reach", async () => {
    const w = world(); const deps = mkDeps(w, { chebyshevSquares: () => 3 });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NoStrike`);
    expect(w.strike.rolls).toEqual([]);
    const armed = world({ strike: { ...makeStrike(), item: { system: { category: "martial" }, isMelee: true } } });
    const d2 = mkDeps(armed);
    await onFlurryCard(card(), d2);
    expect(d2.notify).toHaveBeenCalledWith(`${NS}.NoStrike`);
  });

  it("refuses a second flourish this turn", async () => {
    const w = world({ log: [{ msgId: "old" }, { msgId: "m1" }] });
    const deps = mkDeps(w, { isFlourish: (id) => id === "old" });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.FlourishUsed`);
    expect(w.strike.rolls).toEqual([]);
  });

  it("logs a thrown Strike error once and does not escape", async () => {
    const w = world(); const deps = mkDeps(w);
    w.strike.variants[0].roll = vi.fn(async () => { throw new Error("boom"); });
    await expect(onFlurryCard(card(), deps)).resolves.toBeUndefined();
    expect(deps.log.error).toHaveBeenCalledTimes(1);
  });
});

describe("registerFlurryOfBlowsHooks", () => {
  it("registers createChatMessage", () => {
    const on = vi.fn();
    registerFlurryOfBlowsHooks({ on });
    expect(on).toHaveBeenCalledWith("createChatMessage", expect.any(Function));
  });
});
