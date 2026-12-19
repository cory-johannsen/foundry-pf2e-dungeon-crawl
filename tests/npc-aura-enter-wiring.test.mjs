import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { MODULE, FAMILY, REAL_HTML, NAME, makeCombat, flagStore } from "./helpers/aura-enter-fixture.mjs";

// #2545 Task 5: the wiring. module.mjs is loaded the way tests/module-load-safety.test.mjs loads it (a recording Hooks, no `game`), then the
// registered handlers are driven in the order Foundry fires them: preUpdateToken -> updateToken for a creature stepping into a live-shaped
// warden's aura, then updateCombat for the turn events, through the REAL dungeon-combat (rollNpcAbilitySave, applyConditionWithReactions, the
// condition expiry store) and the shipped table. It must fail while the row, the hook registration or the turn-change call is absent.
const SHIPPED = readFileSync(new URL("../data/npc-aura-enter-table.json", import.meta.url), "utf8");

function stubHooks() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = {
    on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1),
    once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1),
    callAll: () => {}, call: () => {},
  };
  delete globalThis.game;
  globalThis.foundry = {
    applications: { api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} }, apps: {}, ux: {}, sheets: {}, instances: new Map() },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}

/** Live-shaped world: a scene, a warden token and actor (Set traits, both radius flag namespaces), a PC with a will save, conditions and a flag store. */
function world(degrees) {
  const scene = { id: "s1", grid: { size: 100, distance: 5 }, tokens: [] };
  const item = { id: "aura1", name: NAME, type: "action", system: { description: { value: REAL_HTML }, traits: { value: ["aura", "primal", "visual", "water"] } } };
  const wToken = { id: "tw", uuid: "Scene.s1.Token.tw", x: 0, y: 0, width: 1, height: 1, parent: scene };
  const warden = {
    id: "w", name: "Warden of Oceans and Rivers", tokenId: "tw", token: wToken, isDefeated: false,
    actor: { id: "aw", uuid: "Actor.aw", name: "Warden of Oceans and Rivers", type: "npc", traits: new Set(["elemental"]), system: { traits: { value: ["elemental"] } }, flags: { system: { bioluminescentMaelstrom: { radius: 30 } }, pf2e: { bioluminescentMaelstrom: { radius: 30 } } }, itemTypes: { action: [item] }, items: [item] },
  };
  const store = flagStore();
  const conditions = [];
  const other = { slug: "dazzled", id: "other-dazzle", flags: { [MODULE]: { sourceFamily: "some-other-source", sourceActorId: "ax" } }, delete: vi.fn(async () => {}) };
  conditions.push(other);
  const made = [];
  const hToken = { id: "th", uuid: "Scene.s1.Token.th", x: 12 * 100, y: 0, width: 1, height: 1, parent: scene };
  const hero = {
    id: "hero", name: "Hero", tokenId: "th", token: hToken, isDefeated: false,
    actor: {
      id: "ah", uuid: "Actor.ah", name: "Hero", type: "character", traits: new Set(["humanoid"]), system: { traits: { value: ["humanoid"] }, attributes: { hp: { value: 30, max: 30 } } }, flags: {},
      conditions, itemTypes: { condition: conditions, effect: [], action: [] }, items: [], attributes: { immunities: [] },
      getFlag: store.getFlag, setFlag: store.setFlag, createEmbeddedDocuments: vi.fn(async () => []),
      saves: { will: { mod: 10, roll: vi.fn(async () => ({ degreeOfSuccess: degrees.shift() ?? 2, total: 20, dice: [{ total: 10 }] })) } },
      getCondition: (slug) => conditions.find((c) => c.slug === slug && c !== other) ?? null,
      increaseCondition: vi.fn(async (slug) => {
        const m = { slug, id: `made${made.length}`, flags: { [MODULE]: {} }, setFlag: vi.fn(async (_s, k, v) => { m.flags[MODULE][k] = v; }), delete: vi.fn(async () => { conditions.splice(conditions.indexOf(m), 1); }) };
        made.push(m);
        conditions.push(m);
        return m;
      }),
    },
  };
  // A second player character: the turns pass between the hero and it, so no NPC turn is auto-played by the module's own handlers.
  const ally = { id: "ally", name: "Ally", tokenId: "ta", token: { id: "ta", x: 14 * 100, y: 0, width: 1, height: 1, parent: scene }, isDefeated: false, actor: { id: "aa", name: "Ally", type: "character", traits: new Set(["humanoid"]), system: { traits: { value: ["humanoid"] } }, flags: {}, conditions: [], itemTypes: { action: [] }, items: [] } };
  for (const c of [warden, hero, ally]) { c.getFlag = () => undefined; c.setFlag = async () => {}; } // other modules' updateCombat handlers read combatant flags
  const combat = makeCombat([warden, hero, ally], { round: 2, turn: 1, previous: null });
  combat.scene = scene;
  const cs = flagStore({ dungeonSlot: "slot-1" });
  const flags = cs.flags;
  combat.getFlag = cs.getFlag;
  combat.setFlag = cs.setFlag;
  combat.flags = flags;
  combat.combatant = warden;
  return { scene, warden, hero, combat, made, other, flags };
}

describe("module.mjs aura-enter wiring (#2545)", () => {
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry", "fetch", "ChatMessage", "CONFIG", "CONST", "fromUuid"]) delete globalThis[k];
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function load({ table = SHIPPED } = {}) {
    vi.resetModules();
    const hooks = stubHooks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(table) }));
    await import("../scripts/module.mjs");
    const named = (event, name) => (hooks.on[event] ?? []).filter((fn) => fn.name === name);
    return { hooks, named };
  }
  const arrive = (w, hooks) => {
    installGlobals();
    // The module's own updateCombat handler arms an auto-play delay timer; it never fires here.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.game.i18n = { format: (k) => k, localize: (k) => k };
    globalThis.game.combats = { contents: [w.combat] };
    vi.spyOn(console, "error").mockImplementation(() => {});
    return hooks;
  };
  /** The hero steps to `gx`: preUpdateToken (token still at its old cell), the document moves, updateToken. */
  async function step(w, hooks, gx) {
    const changes = { x: gx * 100 };
    const pre = (hooks.on.preUpdateToken ?? []).find((fn) => fn.name === "auraEnterPreUpdateToken");
    const upd = (hooks.on.updateToken ?? []).find((fn) => fn.name === "auraEnterUpdateToken");
    expect(pre, "preUpdateToken handler registered").toBeTypeOf("function");
    expect(upd, "updateToken handler registered").toBeTypeOf("function");
    pre(w.hero.token, changes);
    w.hero.token.x = gx * 100;
    await upd(w.hero.token, changes);
  }
  async function turnChange(w, hooks, previousId, currentId, round = 2, turn = 1) {
    w.combat.previous = { combatantId: previousId, round, turn };
    w.combat.combatant = w.combat.combatants.get(currentId);
    w.combat.round = round;
    w.combat.turn = turn;
    // Every registered updateCombat handler, as Foundry fires them; the other modules' handlers run against this bare fixture and may fail on their own.
    for (const fn of hooks.on.updateCombat) await Promise.resolve(fn(w.combat, { turn })).catch(() => {});
  }

  it("registers one preUpdateToken, one updateToken, deleteCombat, updateCombatant and deleteCombatant handler at load, and nothing throws", async () => {
    const { named } = await load();
    expect(named("preUpdateToken", "auraEnterPreUpdateToken")).toHaveLength(1);
    expect(named("updateToken", "auraEnterUpdateToken")).toHaveLength(1);
    expect(named("deleteCombat", "auraEnterDeleteCombat")).toHaveLength(1);
    expect(named("updateCombatant", "auraEnterUpdateCombatant")).toHaveLength(1);
    expect(named("deleteCombatant", "auraEnterDeleteCombatant")).toHaveLength(1);
    expect(console.error).not.toHaveBeenCalled();
  }, 60_000);

  it("a PC stepping into the aura rolls Will DC 45, a critical failure holds it; its turn start posts the pull; a passed end-of-turn save lifts only the aura's Dazzled and writes the window", async () => {
    const { hooks } = await load();
    const w = world([0, 3]); // the entry save: critical failure; the end-of-turn save: critical success
    arrive(w, hooks);
    await step(w, hooks, 5);
    // the entry
    const roll = w.hero.actor.saves.will.roll;
    expect(roll).toHaveBeenCalledTimes(1);
    expect(roll.mock.calls[0][0].dc).toEqual({ value: 45 });
    expect(w.hero.actor.increaseCondition).toHaveBeenCalledWith("dazzled");
    expect(w.made[0].setFlag).toHaveBeenCalledWith(MODULE, "sourceFamily", FAMILY);
    expect(w.made[0].setFlag).toHaveBeenCalledWith(MODULE, "sourceActorId", "aw");
    expect(w.flags.auraEnterHeld).toEqual([{ creatureId: "hero", bearerId: "w", entryKey: "bioluminescent-maelstrom|warden-oceans-rivers" }]);
    expect(w.flags.auraEnterPull.hero).toMatchObject({ bearerId: "w", kind: "eachTurn" });
    expect(w.flags.auraEnterInside).toEqual(["w:hero"]);
    const cards = globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content);
    expect(cards.some((c) => c.includes("must use the first action of its turn to move as close to Warden of Oceans and Rivers as possible"))).toBe(true);
    expect(cards.at(-1)).toContain("difficult terrain");
    // a second step inside rolls nothing
    await step(w, hooks, 4);
    expect(roll).toHaveBeenCalledTimes(1);
    // the hero's turn begins (the warden's just ended): the pull again, no save
    globalThis.ChatMessage.create.mockClear();
    await turnChange(w, hooks, "ally", "hero", 3, 1);
    expect(roll).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(w.flags.auraEnterPull.hero.round).toBe(3);
    // the hero's turn ends: the new save succeeds
    await turnChange(w, hooks, "hero", "ally", 3, 2);
    expect(roll).toHaveBeenCalledTimes(2);
    expect(w.flags.auraEnterHeld).toEqual([]);
    expect(w.flags.auraEnterPull.hero).toBeUndefined();
    expect(w.made[0].delete).toHaveBeenCalledTimes(1);
    expect(w.other.delete).not.toHaveBeenCalled();
    expect(w.hero.actor.conditions.map((c) => c.id)).toEqual(["other-dazzle"]);
    expect(w.hero.actor.getFlag(MODULE, "npcAbilityImmunity")).toEqual({ Scene_s1_Token_tw: { "bioluminescent-maelstrom": 1000 + 86400 } });
    // immune: walking out and back in rolls nothing
    await step(w, hooks, 12);
    await step(w, hooks, 5);
    expect(roll).toHaveBeenCalledTimes(2);
  }, 60_000);

  it("leaving the aura lifts the hold, and the combat ending lifts any that remain", async () => {
    const { hooks } = await load();
    const w = world([0]);
    arrive(w, hooks);
    await step(w, hooks, 5);
    expect(w.flags.auraEnterHeld).toHaveLength(1);
    await step(w, hooks, 12);
    expect(w.flags.auraEnterHeld).toEqual([]);
    expect(w.made[0].delete).toHaveBeenCalledTimes(1);
    expect(w.other.delete).not.toHaveBeenCalled();
    const w2 = world([0]);
    arrive(w2, hooks);
    await step(w2, hooks, 5);
    const del = hooks.on.deleteCombat.find((fn) => fn.name === "auraEnterDeleteCombat");
    expect(del).toBeTypeOf("function");
    await del(w2.combat);
    expect(w2.made[0].delete).toHaveBeenCalledTimes(1);
  }, 60_000);

  it("a defeated warden lifts its holds", async () => {
    const { hooks } = await load();
    const w = world([0]);
    arrive(w, hooks);
    await step(w, hooks, 5);
    w.warden.isDefeated = true;
    w.warden.parent = w.combat;
    const upd = hooks.on.updateCombatant.find((fn) => fn.name === "auraEnterUpdateCombatant");
    expect(upd).toBeTypeOf("function");
    await upd(w.warden, { defeated: true });
    expect(w.flags.auraEnterHeld).toEqual([]);
    expect(w.made[0].delete).toHaveBeenCalledTimes(1);
  }, 60_000);

  it("with the row absent from the table nothing rolls", async () => {
    const { hooks } = await load({ table: JSON.stringify({ version: 1, entries: [] }) });
    const w = world([0]);
    arrive(w, hooks);
    await step(w, hooks, 5);
    expect(w.hero.actor.saves.will.roll).not.toHaveBeenCalled();
  }, 60_000);

  it("a non-GM client rolls nothing", async () => {
    const { hooks } = await load();
    const w = world([0]);
    arrive(w, hooks);
    globalThis.game.users = { activeGM: { isSelf: false } };
    await step(w, hooks, 5);
    expect(w.hero.actor.saves.will.roll).not.toHaveBeenCalled();
  }, 60_000);
});
