import { describe, it, expect, vi, afterEach } from "vitest";
import { removeFlaggedCondition, makeAuraEnterDeps, rememberBeforeMove, checkAuraEntry, runAuraEnterTurnEvents, registerAuraEnterHooks } from "../scripts/npc-aura-enter-hooks.mjs";
import { setAuraEnterTable } from "../scripts/npc-aura-enter.mjs";
import { MODULE, FAMILY, row, makeWarden, makeCreature, makeCombat, G } from "./helpers/aura-enter-fixture.mjs";

// #2545: the Foundry-side helpers of npc-aura-enter-hooks.mjs, with live-shaped condition items and a fake AURA_ENTER_CORE.
afterEach(() => { setAuraEnterTable(null); delete globalThis.game; vi.restoreAllMocks(); });

const cond = (id, family, by) => ({ id, slug: "dazzled", flags: { [MODULE]: { sourceFamily: family, sourceActorId: by } }, delete: vi.fn(async () => {}) });
const core = (over = {}) => ({
  isActiveGmClient: () => true, isModuleCombat: () => true, auraCenterOf: (c) => c.token, pf2eDistanceFeet: vi.fn(() => 10),
  rollNpcAbilitySave: vi.fn(async () => "success"), applyConditionWithReactions: vi.fn(async () => true),
  scheduleConditionRemoval: vi.fn(async (c, t, slug, opts, d) => d.endOfNextTurn(c, t.id)), recordNpcAbilityExpiry: vi.fn(), whisperGmContent: vi.fn(), ...over,
});

describe("removeFlaggedCondition", () => {
  it("removes only the item with the family AND the source actor, in the live itemTypes shape and the plain conditions shape", async () => {
    const mine = cond("m", FAMILY, "aw");
    const otherFamily = cond("f", "else", "aw");
    const otherActor = cond("a", FAMILY, "ax");
    const creature = { actor: { itemTypes: { condition: [mine, otherFamily, otherActor] } } };
    expect(await removeFlaggedCondition(creature, "dazzled", { sourceFamily: FAMILY, sourceActorId: "aw" })).toBe(true);
    expect(mine.delete).toHaveBeenCalledTimes(1);
    expect(otherFamily.delete).not.toHaveBeenCalled();
    expect(otherActor.delete).not.toHaveBeenCalled();
    const plain = cond("p", FAMILY, "aw");
    expect(await removeFlaggedCondition({ actor: { conditions: [plain] } }, "dazzled", { sourceFamily: FAMILY, sourceActorId: undefined })).toBe(true);
    expect(await removeFlaggedCondition({ actor: { conditions: [] } }, "dazzled", { sourceFamily: FAMILY })).toBe(false);
  });
});

describe("makeAuraEnterDeps", () => {
  it("schedules a removal through the core with the end of the target's next turn", async () => {
    const warden = makeWarden();
    const hero = makeCreature({ id: "hero" });
    const combat = makeCombat([warden, hero], { round: 2, turn: 0 });
    const c = core();
    const deps = makeAuraEnterDeps(combat, c);
    await deps.scheduleRemoval(combat, hero, "dazzled", { until: "endOfNextTurn", source: "x" });
    expect(c.recordNpcAbilityExpiry).toBeDefined();
    const [, , , , d] = c.scheduleConditionRemoval.mock.calls[0];
    expect(d.record).toBe(c.recordNpcAbilityExpiry);
    expect(d.endOfNextTurn(combat, "hero")).toEqual({ round: 3, turn: 0 });
  });
});

describe("the hook handlers", () => {
  const world = () => {
    const warden = makeWarden();
    const hero = makeCreature({ gx: 12 });
    const combat = makeCombat([warden, hero]);
    hero.token.parent = combat.scene;
    globalThis.game = { combats: { contents: [combat] }, time: { worldTime: 1 } };
    return { warden, hero, combat };
  };
  it("checkAuraEntry runs for the combat of the token's own scene, not another scene's", async () => {
    const near = (a, t) => (t.x < 1000 ? 10 : 100);
    const w = world();
    setAuraEnterTable([row()]);
    const other = makeCombat([w.warden, w.hero]);
    other.scene = { id: "other" };
    const own = core({ pf2eDistanceFeet: vi.fn(near) });
    globalThis.game.combats.contents = [w.combat];
    rememberBeforeMove(w.hero.token, { x: 500 });
    w.hero.token.x = 500;
    await checkAuraEntry(w.hero.token, { x: 500 }, own);
    expect(own.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    const w2 = world();
    const other2 = makeCombat([w2.warden, w2.hero]);
    other2.scene = { id: "other" };
    globalThis.game.combats.contents = [other2];
    const c = core({ pf2eDistanceFeet: vi.fn(near) });
    rememberBeforeMove(w2.hero.token, { x: 500 });
    w2.hero.token.x = 500;
    await checkAuraEntry(w2.hero.token, { x: 500 }, c);
    expect(c.rollNpcAbilitySave).not.toHaveBeenCalled();
    void other;
  });
  it("checkAuraEntry acts only for the active GM", async () => {
    const w = world();
    setAuraEnterTable([row()]);
    const c = core({ isActiveGmClient: () => false, pf2eDistanceFeet: vi.fn(() => 10) });
    rememberBeforeMove(w.hero.token, { x: 5 });
    const spy = vi.spyOn(w.combat, "getFlag");
    await checkAuraEntry(w.hero.token, { x: 5 }, c);
    expect(spy).not.toHaveBeenCalled();
  });
  it("runAuraEnterTurnEvents does nothing without a turn or round change, and falls back to the combatant seen current last time", async () => {
    const w = world();
    setAuraEnterTable([row()]);
    await w.combat.setFlag(MODULE, "auraEnterHeld", [{ creatureId: "hero", bearerId: "w", entryKey: row().key }]);
    const c = core({ pf2eDistanceFeet: vi.fn(() => 10) });
    w.combat.combatant = w.hero;
    w.combat.previous = { combatantId: "hero", round: 1, turn: 1 };
    await runAuraEnterTurnEvents(w.combat, { hp: 1 }, c);
    expect(c.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(c.isActiveGmClient).toBeDefined();
    // first change: nobody previous; hero is current (turn start, held and inside): remembered as current
    await runAuraEnterTurnEvents(w.combat, { turn: 1 }, c);
    // second change: no combat.previous; the remembered hero's turn ended: the re-save rolls
    w.combat.previous = null;
    w.combat.combatant = w.warden;
    await runAuraEnterTurnEvents(w.combat, { turn: 2 }, c);
    expect(c.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
  });
  it("updateCombatant lifts only for a defeat; deleteCombatant lifts the warden's holds", async () => {
    const w = world();
    setAuraEnterTable([row()]);
    await w.combat.setFlag(MODULE, "auraEnterHeld", [{ creatureId: "hero", bearerId: "w", entryKey: row().key }]);
    w.warden.parent = w.combat;
    const hooks = { on: vi.fn((n, fn) => (hooks[n] = fn)) };
    registerAuraEnterHooks(hooks, core());
    await hooks.updateCombatant(w.warden, { name: "x" });
    expect(w.combat.getFlag(MODULE, "auraEnterHeld")).toHaveLength(1);
    await hooks.deleteCombatant(w.warden);
    expect(w.combat.getFlag(MODULE, "auraEnterHeld")).toEqual([]);
  });
});
void G;
