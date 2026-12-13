// #2190: a reaction the caster uses on their own turn wastes a pending spellshape (the Spellshape trait:
// "any action (including free actions and reactions) other than casting a spell"). resolveReactions is the
// one dispatcher every reaction funnels through.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveReactions, getAgentTurnState, setAgentTurnState } from "../scripts/dungeon-combat.mjs";
import { reactionWastesSpellshape } from "../scripts/spellshape-pending.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const RECORD = { slug: "test-reach", modification: { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } }, setAtAction: 1 };
beforeEach(() => installGlobals());

describe("reactionWastesSpellshape (#2190)", () => {
  it("is true only for a reaction spent on the reactor's own turn", () => {
    expect(reactionWastesSpellshape({ currentCombatantId: "c", reactorId: "c", free: false })).toBe(true);
    expect(reactionWastesSpellshape({ currentCombatantId: "c", reactorId: "c" })).toBe(true);
    expect(reactionWastesSpellshape({ currentCombatantId: "x", reactorId: "c", free: false })).toBe(false);
    expect(reactionWastesSpellshape({ currentCombatantId: "c", reactorId: "c", free: true })).toBe(false);
    expect(reactionWastesSpellshape({ reactorId: "c" })).toBe(false);
    expect(reactionWastesSpellshape()).toBe(false);
  });
});

describe("resolveReactions and a pending spellshape (#2190)", () => {
  const def = (extra = {}) => ({ id: "reactiveStrike", label: "Reactive Strike", priority: 1, policy: () => true, ...extra });
  async function setup() {
    const caster = makeCombatant({ id: "caster", gx: 0, gy: 0, disposition: -1, type: "character" });
    const other = makeCombatant({ id: "other", gx: 3, gy: 0, disposition: 1, type: "npc" });
    const combat = makeCombat(caster, [other], { picks: null });
    await setAgentTurnState(combat, "caster", { ...getAgentTurnState(combat, "caster"), actionsRemaining: 2, mapIncrement: 1, pendingSpellshape: RECORD });
    return { caster, other, combat };
  }
  const event = (reactor, mover, d = def()) => ({ trigger: "movement", mover, options: [{ reactor, def: d, ctx: {} }] });

  it("a reaction on the caster's own turn drops the record and leaves the rest of the turn state alone", async () => {
    const { caster, other, combat } = await setup();
    const ran = await resolveReactions(combat, event(caster, other), async () => ({}));
    expect(ran).toHaveLength(1);
    const ts = getAgentTurnState(combat, "caster");
    expect(ts.pendingSpellshape).toBeNull();
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(1);
  });
  it("a reaction on someone else's turn leaves the caster's record alone and writes nothing", async () => {
    const { caster, other, combat } = await setup();
    combat.combatant = other;
    const spy = vi.spyOn(combat, "setFlag");
    await resolveReactions(combat, event(caster, other), async () => ({}));
    expect(spy.mock.calls.filter((c) => c[1] === "agentTurnState")).toEqual([]); // #2143: the offered-options log writes agentLog, not the turn state
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toEqual(RECORD);
  });
  it("a free option does not waste it", async () => {
    const { caster, other, combat } = await setup();
    await resolveReactions(combat, event(caster, other, def({ free: true })), async () => ({}));
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toEqual(RECORD);
  });
  it("an execute that throws keeps the record, and a later reactor still resolves", async () => {
    const { caster, other, combat } = await setup();
    const third = makeCombatant({ id: "third", gx: 5, gy: 0, disposition: 1, type: "npc" });
    combat.combatants.push(third);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const execute = vi.fn(async (o) => { if (o.reactor.id === "caster") throw new Error("boom"); return {}; });
    const ran = await resolveReactions(combat, { trigger: "movement", mover: other, options: [{ reactor: caster, def: def(), ctx: {} }, { reactor: third, def: def(), ctx: {} }] }, execute);
    expect(ran.map((r) => r.reactor.id)).toEqual(["third"]);
    expect(getAgentTurnState(combat, "caster").pendingSpellshape).toEqual(RECORD);
  });
  it("a reactor with no pending record causes no write", async () => {
    const { caster, other, combat } = await setup();
    await setAgentTurnState(combat, "caster", { ...getAgentTurnState(combat, "caster"), pendingSpellshape: null });
    const spy = vi.spyOn(combat, "setFlag");
    await resolveReactions(combat, event(caster, other), async () => ({}));
    expect(spy.mock.calls.filter((c) => c[1] === "agentTurnState")).toEqual([]); // #2143: the offered-options log writes agentLog, not the turn state
  });
});
