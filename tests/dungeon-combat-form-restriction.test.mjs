import { describe, it, expect, beforeEach, vi } from "vitest";
import { getPendingAgentTurn, strikeUsable } from "../scripts/dungeon-combat.mjs";
import { buildCandidateList } from "../scripts/agent-candidates.mjs";
import { enterForm, leaveForm, formNote } from "../scripts/form-state.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1077: a form that can't attack removes the Strike candidates; spells stay.

function wire(actor, flags = {}) {
  actor.getFlag = (_ns, k) => flags[k];
  actor.setFlag = vi.fn(async (_ns, k, v) => { flags[k] = v; });
  actor.unsetFlag = vi.fn(async (_ns, k) => { delete flags[k]; });
  const effects = new Map([["fx1", { id: "fx1" }]]);
  actor.items = Object.assign([], { get: (id) => effects.get(id) });
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const id of ids) effects.delete(id); });
  return flags;
}
const meleeStrike = (actor, slug = "fist") => {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  weapon.actor = actor;
  weapon.system = { ...(weapon.system ?? {}), range: null, traits: { value: [] } };
  return makeStrike(weapon);
};
const rangedStrike = (actor, slug = "bow") => {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  weapon.actor = actor;
  weapon.system = { ...(weapon.system ?? {}), range: { increment: 30 }, traits: { value: [] } };
  return makeStrike(weapon);
};
const dustForm = (over = {}) => ({ slug: "dust-form", name: "Crystalline Dust Form", entryKey: "k", effectUuid: "Actor.npc.Item.fx1", dismissCost: 1, restricts: ["melee-attack", "ranged-attack"], ...over });

function setup({ strikes }) {
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, actions: [] });
  const flags = wire(npc.actor);
  npc.actor.system.actions = strikes(npc.actor);
  const pc = makeCombatant({ id: "pc", gx: 2, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(npc, [pc], { picks: null, actionsRemaining: 3, width: 12 });
  combat.turns = [npc, pc];
  for (const c of [npc, pc]) c.parent = combat;
  return { npc, pc, combat, flags };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.packs = { get: () => null };
});

describe("Strike restriction by form (#1077)", () => {
  it("strikeUsable is false for a restricted kind only while the form lasts", async () => {
    const s = setup({ strikes: (a) => [meleeStrike(a), rangedStrike(a)] });
    const [melee, ranged] = s.npc.actor.system.actions;
    expect([strikeUsable(melee), strikeUsable(ranged)]).toEqual([true, true]);
    await enterForm(s.npc.actor, dustForm({ restricts: ["melee-attack"] }));
    expect([strikeUsable(melee), strikeUsable(ranged)]).toEqual([false, true]);
    await leaveForm(s.npc.actor);
    expect([strikeUsable(melee), strikeUsable(ranged)]).toEqual([true, true]);
  });

  it("in dust form the turn offers no Strike candidates and the context says why; they return after the form", async () => {
    const s = setup({ strikes: (a) => [meleeStrike(a)] });
    const before = await getPendingAgentTurn(s.combat);
    expect(before.candidates.some((c) => c.type === "strike")).toBe(true);
    expect(before.context.self.formNote).toBeUndefined();

    await enterForm(s.npc.actor, dustForm());
    const during = await getPendingAgentTurn(s.combat);
    expect(during.candidates.some((c) => c.type === "strike")).toBe(false);
    expect(during.context.self.formNote).toBe("in Crystalline Dust Form: cannot Strike");

    await leaveForm(s.npc.actor);
    const after = await getPendingAgentTurn(s.combat);
    expect(after.candidates.some((c) => c.type === "strike")).toBe(true);
  });

  it("formNote reads per restriction", async () => {
    const s = setup({ strikes: () => [] });
    expect(formNote(s.npc.actor)).toBeNull();
    await enterForm(s.npc.actor, dustForm({ restricts: ["ranged-attack"] }));
    expect(formNote(s.npc.actor)).toBe("in Crystalline Dust Form: cannot make ranged Strikes");
  });

  it("a ready spell candidate is unaffected by the restriction", () => {
    const spell = { id: "sp1", slug: "ray", label: "Ray", cost: 2, rangeSquares: 6, save: null, basic: false, entryId: "e1" };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const opponents = [{ id: "pc", name: "pc", distanceSquares: 2, hp: 10, hasLineOfSight: true }];
    const list = buildCandidateList({ opponents, readyActions: [], readySpells: [spell], turnState });
    expect(list.some((c) => c.type === "cast" && c.id === "cast:ray:pc")).toBe(true);
    expect(list.some((c) => c.type === "strike")).toBe(false);
  });
});
