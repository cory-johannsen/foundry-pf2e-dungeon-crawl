import { describe, it, expect, beforeEach, vi } from "vitest";
import { getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { enterForm, leaveForm } from "../scripts/form-state.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1554: the manipulate-action / cast-spell restrictions through the real candidate list and decision path.

function wire(actor, flags = {}) {
  actor.getFlag = (_ns, k) => flags[k];
  actor.setFlag = vi.fn(async (_ns, k, v) => { flags[k] = v; });
  actor.unsetFlag = vi.fn(async (_ns, k) => { delete flags[k]; });
  const effects = new Map([["fx1", { id: "fx1" }]]);
  actor.items = Object.assign([], { get: (id) => effects.get(id) });
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const id of ids) effects.delete(id); });
}
const strikeOf = (actor) => {
  const weapon = makeWeapon({ id: "w-fist", slug: "fist" });
  weapon.actor = actor;
  weapon.system = { ...(weapon.system ?? {}), range: null, traits: { value: [] } };
  return makeStrike(weapon);
};
const form = (restricts) => ({ slug: "sand-form", name: "Sand Form", entryKey: "k", effectUuid: "Actor.npc.Item.fx1", dismissCost: 1, restricts });

function setup() {
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, actions: [] });
  wire(npc.actor);
  npc.actor.system.actions = [strikeOf(npc.actor)];
  const pc = makeCombatant({ id: "pc", gx: 2, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(npc, [pc], { picks: null, actionsRemaining: 3, width: 12 });
  combat.turns = [npc, pc];
  for (const c of [npc, pc]) c.parent = combat;
  return { npc, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.packs = { get: () => null };
});

describe("form restrictions through the turn (#1554)", () => {
  it("manipulate-action removes the Strike candidate (Strikes carry the attack trait) and the context says why; moves and end turn remain", async () => {
    const s = setup();
    const before = await getPendingAgentTurn(s.combat);
    expect(before.candidates.some((c) => c.type === "strike")).toBe(true);

    await enterForm(s.npc.actor, form(["cast-spell", "activate-item", "manipulate-action"]));
    const during = await getPendingAgentTurn(s.combat);
    expect(during.candidates.some((c) => c.type === "strike")).toBe(false);
    // Only the Strike goes: every other candidate (moves, end turn) is unchanged.
    expect(during.candidates.map((c) => c.id)).toEqual(before.candidates.filter((c) => c.type !== "strike").map((c) => c.id));
    expect(during.candidates.some((c) => c.type === "endTurn")).toBe(true);
    expect(during.context.self.formNote).toBe("in Sand Form: cannot cast spells, cannot activate items, cannot use attack or manipulate actions");

    await leaveForm(s.npc.actor);
    expect((await getPendingAgentTurn(s.combat)).candidates.some((c) => c.type === "strike")).toBe(true);
  });

  it("a form with only cast-spell leaves the Strike alone", async () => {
    const s = setup();
    await enterForm(s.npc.actor, form(["cast-spell"]));
    expect((await getPendingAgentTurn(s.combat)).candidates.some((c) => c.type === "strike")).toBe(true);
  });

  it("a candidate chosen before the form began is not executed", async () => {
    const s = setup();
    const before = await getPendingAgentTurn(s.combat);
    const strike = before.candidates.find((c) => c.type === "strike");
    await enterForm(s.npc.actor, form(["manipulate-action"]));
    const rolled = vi.fn();
    s.npc.actor.system.actions[0].variants = [{ roll: rolled }];
    const out = await applyAgentDecision(s.combat, "npc", strike.id);
    expect(rolled).not.toHaveBeenCalled();
    // The pending list is rebuilt for the decision, so the stale Strike is simply no longer there.
    expect(out).toBeNull();
  });
});
