import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1702: the Strike executor switches the akata's own Grasping Tendrils roll option on for a target inside its cone.

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
});

async function strikeAt({ inside }) {
  const claw = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
  const toggles = [];
  claw.variants[0].roll = vi.fn(async () => {
    toggles.push(actor.toggleRollOption.mock.calls.length);
    globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
  });
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [], actions: [claw], speed: 30 });
  mover.token.id = "tok-npc"; // the fixture's tokens carry no id
  const actor = mover.actor;
  actor.toggleRollOption = vi.fn(async () => {});
  actor.items = [{ id: "gt", name: "Grasping Tendrils", system: { rules: [
    { key: "RollOption", option: "grasping-tendrils", predicate: ["self:effect:grasping-tendrils"], toggleable: true },
    { key: "FlatModifier", predicate: ["grasping-tendrils"], selector: "strike-attack-roll", type: "circumstance", value: 2 },
  ] } }];
  const foe = makeCombatant({ id: "foe", gx: 1, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(mover, [foe], { picks: [], width: 16, actionsRemaining: 3 });
  combat.turns = [mover, foe];
  const region = {
    id: "r1", testPoint: () => inside,
    getFlag: (ns, k) => (ns === MODULE_ID && k === "zone" ? { sourceTokenId: mover.token.id, itemKey: "grasping-tendrils|busoborn-akata" } : undefined),
  };
  combat.scene = { ...(combat.scene ?? {}), grid: { size: 100, distance: 5 }, regions: [region] };
  await applyAgentDecision(combat, "npc", "strike:claw:foe", "r");
  return { actor, toggles };
}

describe("the Strike executor and Grasping Tendrils (#1702)", () => {
  it("toggles the option on for the roll and off afterwards when the target is in the cone", async () => {
    const { actor, toggles } = await strikeAt({ inside: true });
    expect(toggles).toEqual([1]); // on before the attack roll
    expect(actor.toggleRollOption.mock.calls.map((c) => [c[1], c[3]])).toEqual([["grasping-tendrils", true], ["grasping-tendrils", false]]);
  });
  it("does not toggle for a target outside the cone", async () => {
    const { actor } = await strikeAt({ inside: false });
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
});
