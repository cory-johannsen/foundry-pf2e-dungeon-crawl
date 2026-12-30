// #4263: the resistance-bypass grab (Crush Chitin, #2023/#3546) offers the damaged creature's damage reactions. With the #963 wrapper up the bypass rides in the
// applyDamage args as the one-shot `pf2edcIwr` key, so the ally's resistance effect and the bypass count in the SAME call; with the wrapper down the bypass stays on
// its own adjust-call-restore window and no reaction is offered (the held window cannot span the effect creation: it re-prepares the actor's IWR arrays).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { offerEnemyDamageReactions, setDamageReactionsCore } from "../scripts/damage-reactions.mjs";
import { applyDamageWithProtection, executeNpcSelfCandidate, grabSaveCandidates } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyViewAdjustments } from "../scripts/iwr-adjustments.mjs";
import { IWR_ARGS_KEY, markDamageWrapperInstalled, isDamageWrapperInstalled, iwrKeysSeen, noteIwrKeySeen, resetDamageWrapperState } from "../scripts/damage-wrapper-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const ADJ = [{ source: "Crush Chitin", stackKey: "Crush Chitin", kind: "resistanceReduction", amount: 5, types: ["physical", "piercing"], appliesTo: "creatures" }];

describe("offerEnemyDamageReactions with iwrAdjustments (unit, injected deps)", () => {
  const combat = { id: "c" };
  const attacker = { id: "a" };
  let target, deps, installed, seen, plain, opts;
  beforeEach(() => {
    target = { id: "t", token: { id: "tok" }, actor: { name: "Victim", applyDamage: vi.fn(async () => {}) } };
    installed = true;
    seen = 0;
    plain = vi.fn(async () => {});
    opts = { iwrAdjustments: ADJ, plainBypass: plain };
    deps = {
      resolveAllyProtection: vi.fn(async () => ({ resistance: 5 })),
      applyDamageWithProtection: vi.fn(async () => { seen += 1; }),
      bypass: { installed: () => installed, keysSeen: () => seen, key: IWR_ARGS_KEY },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("wrapper up: the one damage call carries the key and goes through the protection step", async () => {
    const args = { damage: { total: 9 }, token: target.token };
    await offerEnemyDamageReactions(combat, attacker, target, args, deps, opts);
    expect(deps.resolveAllyProtection).toHaveBeenCalledWith(combat, attacker, target, expect.objectContaining({ allowNpc: true, incomingDamage: 9 }));
    expect(deps.applyDamageWithProtection).toHaveBeenCalledTimes(1);
    expect(deps.applyDamageWithProtection).toHaveBeenCalledWith(target.actor, { ...args, [IWR_ARGS_KEY]: ADJ }, { resistance: 5 });
    expect(args[IWR_ARGS_KEY], "the caller's args are not mutated").toBeUndefined();
    expect(plain).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });
  it("wrapper up but the key never arrived: the #3546 warning fires", async () => {
    deps.applyDamageWithProtection = vi.fn(async () => {});
    await offerEnemyDamageReactions(combat, attacker, target, { damage: { total: 9 } }, deps, opts);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn.mock.calls[0][0]).toContain("#3546");
  });
  it("a negated hit applies no damage and raises no key warning", async () => {
    deps.resolveAllyProtection = vi.fn(async () => ({ negate: true }));
    deps.applyDamageWithProtection = vi.fn(applyDamageWithProtection);
    await offerEnemyDamageReactions(combat, attacker, target, { damage: { total: 9 } }, deps, opts);
    expect(target.actor.applyDamage).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });
  it("wrapper down: the bypass's own window applies the damage once and no reaction is asked", async () => {
    installed = false;
    const args = { damage: { total: 9 }, token: target.token };
    await offerEnemyDamageReactions(combat, attacker, target, args, deps, opts);
    expect(plain).toHaveBeenCalledTimes(1);
    expect(plain).toHaveBeenCalledWith(target.actor, args, ADJ);
    expect(deps.resolveAllyProtection).not.toHaveBeenCalled();
    expect(deps.applyDamageWithProtection).not.toHaveBeenCalled();
  });
  it("wrapper down: onReactionsSkipped is called once with the reason; wrapper up: never; a throwing callback never escapes", async () => {
    installed = false;
    const skipped = vi.fn();
    await offerEnemyDamageReactions(combat, attacker, target, { damage: { total: 9 } }, deps, { ...opts, onReactionsSkipped: skipped });
    expect(skipped).toHaveBeenCalledTimes(1);
    expect(skipped).toHaveBeenCalledWith("the applyDamage wrapper is not installed");
    expect(plain).toHaveBeenCalledTimes(1);
    await offerEnemyDamageReactions(combat, attacker, target, { damage: { total: 9 } }, deps, { ...opts, onReactionsSkipped: () => { throw new Error("cb"); } });
    expect(plain).toHaveBeenCalledTimes(2);
    installed = true;
    const quiet = vi.fn();
    await offerEnemyDamageReactions(combat, attacker, target, { damage: { total: 9 } }, deps, { ...opts, onReactionsSkipped: quiet });
    expect(quiet).not.toHaveBeenCalled();
    deps.resolveAllyProtection = vi.fn(async () => { throw new Error("boom"); });
    await offerEnemyDamageReactions(combat, attacker, target, { damage: { total: 9 } }, deps, { ...opts, onReactionsSkipped: quiet });
    expect(quiet, "a failed reaction step is not a wrapper-down skip").not.toHaveBeenCalled();
  });
  it("no wrapper state handed in at all counts as wrapper down: the bypass, no reaction", async () => {
    delete deps.bypass;
    const args = { damage: { total: 9 }, token: target.token };
    await offerEnemyDamageReactions(combat, attacker, target, args, deps, opts);
    expect(plain).toHaveBeenCalledWith(target.actor, args, ADJ);
    expect(deps.applyDamageWithProtection).not.toHaveBeenCalled();
  });
  it("module.mjs hands the core the wrapper state (source pin: installed, keysSeen and the one-shot key)", () => {
    const text = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(text).toMatch(/setDamageReactionsCore\(\{ resolveAllyProtection, applyDamageWithProtection, bypass: \{ installed: isDamageWrapperInstalled, keysSeen: iwrKeysSeen, key: IWR_ARGS_KEY \} \}\)/);
  });
  it("a throwing reaction step falls back to ONE bypass call with the original args (the bypass is kept)", async () => {
    deps.resolveAllyProtection = vi.fn(async () => { throw new Error("boom"); });
    const args = { damage: { total: 9 }, token: target.token };
    await offerEnemyDamageReactions(combat, attacker, target, args, deps, opts);
    expect(plain).toHaveBeenCalledTimes(1);
    expect(plain).toHaveBeenCalledWith(target.actor, args, ADJ);
    expect(target.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("no combat or attacker: the bypass call, exactly as today", async () => {
    const args = { damage: { total: 9 } };
    await offerEnemyDamageReactions(null, null, target, args, deps, opts);
    expect(plain).toHaveBeenCalledWith(target.actor, args, ADJ);
    expect(deps.resolveAllyProtection).not.toHaveBeenCalled();
  });
  it("an empty adjustment list is an ordinary offer (no key, no bypass call)", async () => {
    const args = { damage: { total: 9 } };
    await offerEnemyDamageReactions(combat, attacker, target, args, deps, { ...opts, iwrAdjustments: [] });
    expect(deps.applyDamageWithProtection).toHaveBeenCalledWith(target.actor, args, { resistance: 5 });
    expect(plain).not.toHaveBeenCalled();
  });
});

// The real driver: Crush Chitin through executeNpcSelfCandidate over the pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-grab-save-slice.json").entries;
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
let outcome;
let log; // ordered events on the victim
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  resetDamageWrapperState();
  outcome = "failure";
  log = [];
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; }
    async evaluate() { this.total = 10; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); return r; }
    async toMessage() {}
  }];
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ type: "effect", name: "Effect: Crush Chitin", flags: {}, system: { rules: [], duration: { value: 1, unit: "rounds", expiry: "turn-start" } } }), slug: "effect-crush-chitin" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { setGrabSaveTable(null); setDamageReactionsCore(null); resetDamageWrapperState(); vi.restoreAllMocks(); });

function victimActor() {
  const store = new Map([["grabbed", { slug: "grabbed", value: 1, system: {} }]]);
  const seenResist = [];
  const actor = {
    id: "v1", uuid: "Actor.v1", type: "character", flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: 60, max: 60, temp: 0 } }, traits: { value: [] } },
    attributes: { resistances: [{ type: "piercing", value: 8, exceptions: [], doubleVs: [] }], weaknesses: [], immunities: [] },
    seenResist,
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} }; c.value += value; store.set(slug, c); return c; }),
    // the system's applyDamage as the #963 wrapper + pf2e behave: the key is read, counted, applied to the view and stripped; the arrays are read before the first await
    applyDamage: vi.fn(async function (args) {
      let view = null;
      if (args[IWR_ARGS_KEY]) { noteIwrKeySeen(); view = applyViewAdjustments(actor, args[IWR_ARGS_KEY]); }
      seenResist.push(actor.attributes.resistances.map((r) => [r.type, r.value]));
      log.push("damage");
      await null;
      view?.restore();
    }),
    update: vi.fn(async () => {}), toggleStatusEffect: vi.fn(async () => {}), getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      if (String(docs?.[0]?.name).includes("Crush Chitin")) return [{ id: "fx" }]; // the AC effect the failed save applies
      log.push("effect-created");
      actor.attributes.resistances.push({ type: "all-damage", value: 5, exceptions: [], doubleVs: [] }); // the ally resistance, as the re-prepared arrays carry it
      return [{ id: "ally-fx" }];
    }),
    deleteEmbeddedDocuments: vi.fn(async () => { log.push("effect-deleted"); actor.attributes.resistances = actor.attributes.resistances.filter((r) => r.type !== "all-damage"); }),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}
function world() {
  const f = SLICE.find((e) => e.name === "Crush Chitin" && e.actor === "Khravgodon");
  const item = { ...structuredClone(f.item), id: "it1", uuid: "Actor.c1.Item.it1", slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  const npcActor = { id: "c1", uuid: "Actor.c1", type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], melee: [], condition: [] }, system: { attributes: { hp: { value: 50, max: 50, temp: 0 } }, traits: { value: [] } }, attributes: { resistances: [], weaknesses: [], immunities: [] }, getRollData: () => ({}), update: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => []), saves: {}, conditions: [], getCondition: () => null };
  npcActor.items = [item];
  const v = { id: "v1", name: "v1", isDefeated: false, actor: victimActor(), toggleDefeated: vi.fn(async () => {}), token: { id: "vt", x: 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } };
  const npc = { id: "c1", name: "c1", isDefeated: false, actor: npcActor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: { c1: { targets: [{ targetId: "v1", round: 2, limb: "jaws" }] } } };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, v], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, val) => { flags[k] = val; }), unsetFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  v.combat = combat; npc.combat = combat;
  return { combat, npc, v, item };
}
const run = async (w) => {
  const live = await grabSaveCandidates(w.combat, w.npc, w.item);
  expect(live.map((l) => l.target.id), "offered").toContain("v1");
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.item.id, targetId: "v1" });
};
const realCore = (over = {}) => ({
  resolveAllyProtection: vi.fn(async () => ({ resistance: 5, after: vi.fn() })),
  applyDamageWithProtection,
  bypass: { installed: isDamageWrapperInstalled, keysSeen: iwrKeysSeen, key: IWR_ARGS_KEY },
  ...over,
});

describe("Crush Chitin through the real executor (#4263)", () => {
  it("wrapper up: ONE applyDamage call carries the bypass and the ally resistance exists during it and is removed after; the reactor's after step runs once", async () => {
    markDamageWrapperInstalled();
    const after = vi.fn(() => log.push("after"));
    const core = realCore({ resolveAllyProtection: vi.fn(async () => ({ resistance: 5, after })) });
    setDamageReactionsCore(core);
    const w = world();
    const r = await run(w);
    expect(r.performed).toBe(true);
    const a = w.v.actor;
    expect(a.applyDamage).toHaveBeenCalledTimes(1);
    expect(a.seenResist[0], "bypass reduced piercing 8 to 3 AND the ally's all-damage 5 is in force").toEqual([["piercing", 3], ["all-damage", 5]]);
    expect(log.filter((e) => e !== "after" || true)).toEqual(["effect-created", "damage", "effect-deleted", "after"]);
    expect(core.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(core.resolveAllyProtection.mock.calls[0][1]).toBe(w.npc);
    expect(after).toHaveBeenCalledTimes(1);
    expect(a.attributes.resistances.map((x) => [x.type, x.value])).toEqual([["piercing", 8]]);
    expect(console.warn).not.toHaveBeenCalled();
  });
  it("wrapper up, a negated hit applies no damage", async () => {
    markDamageWrapperInstalled();
    setDamageReactionsCore(realCore({ resolveAllyProtection: vi.fn(async () => ({ negate: true })) }));
    const w = world();
    await run(w);
    expect(w.v.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("wrapper up, a throwing reaction step: one plain damage call that still carries the bypass", async () => {
    markDamageWrapperInstalled();
    setDamageReactionsCore(realCore({ resolveAllyProtection: vi.fn(async () => { throw new Error("boom"); }) }));
    const w = world();
    await run(w);
    expect(w.v.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.v.actor.seenResist[0]).toEqual([["piercing", 3]]);
  });
  it("wrapper down: the bypass applies as before (piercing 8 to 3), once, no reaction asked", async () => {
    const core = realCore();
    setDamageReactionsCore(core);
    const w = world();
    await run(w);
    expect(core.resolveAllyProtection).not.toHaveBeenCalled();
    expect(w.v.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.v.actor.seenResist[0]).toEqual([["piercing", 3]]);
  });
});
