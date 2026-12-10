// tests/dungeon-combat-npc-trample.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #986: Trample end-to-end through the real getPendingAgentTurn rebuild.
const TRAMPLE =
  "<p>Medium or smaller, hoof, @Check[reflex|dc:18|basic]</p><hr /><p>@Localize[PF2E.NPC.Abilities.Glossary.Trample]</p>";

function trampleItem() {
  return {
    id: "tr1",
    name: "Trample",
    slug: null,
    type: "action",
    system: { actionType: { value: "action" }, actions: { value: 3 }, traits: { value: [] }, frequency: null, description: { value: TRAMPLE } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A hostile with a scripted basic-Reflex outcome. */
function victim({ id, gx, gy = 1, outcome = "failure", size = "med", disposition = 1 }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.actor.system.traits.size.value = size;
  c.actor.saves = {
    reflex: {
      roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      }),
    },
  };
  return c;
}

function setup({ opponents, allies = [], picks = [{ type: "npcMove", slug: "trample", targetId: opponents[0]?.id }], speed = 25, actionsRemaining = 3, width = 16 }) {
  const hoof = makeStrike(makeWeapon({ id: "w1", slug: "hoof" }));
  const baseRoll = { total: 10, alter: vi.fn(async (m) => ({ total: 10 * m, scaled: m })) };
  hoof.damage = vi.fn(async () => baseRoll);
  const item = trampleItem();
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: [hoof], speed });
  const combat = makeCombat(mover, [...opponents, ...allies], { picks, width, actionsRemaining });
  combat.turns = [mover, ...opponents, ...allies];
  combat.combatants = Object.assign([mover, ...opponents, ...allies], { get: (id) => [mover, ...opponents, ...allies].find((c) => c.id === id) });
  return { mover, combat, hoof, baseRoll, item };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
});

describe("npcMove: trample (#986)", () => {
  it("offers Trample, walks through eligible enemies, rolls damage once and scales it per save", async () => {
    const a = victim({ id: "a", gx: 3, outcome: "criticalSuccess" });
    const b = victim({ id: "b", gx: 5, outcome: "success" });
    const c = victim({ id: "c", gx: 7, outcome: "failure" });
    const d = victim({ id: "d", gx: 9, outcome: "criticalFailure" });
    const { mover, combat, hoof, baseRoll, item } = setup({ opponents: [a, b, c, d] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcMoveVocabulary[0]).toMatchObject({ type: "npcMove", kind: "trample", slug: "trample", cost: 3 });
    expect(pending.npcMoveVocabulary[0].summary).toContain("trampling");
    await applyAgentDecision(combat, "npc", `npcMove:tr1:approach:a`, "r");
    // 25 ft Speed doubled = 10 squares; it lands on the last free square.
    expect(mover.token.x).toBeGreaterThan(9 * G);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(hoof.damage).toHaveBeenCalledTimes(1);
    expect(hoof.damage).toHaveBeenCalledWith(expect.objectContaining({ createMessage: true }));
    // none, half, full, double -- and the shared roll is only scaled via alter().
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
    expect(b.actor.applyDamage.mock.calls[0][0].damage.scaled).toBe(0.5);
    expect(c.actor.applyDamage.mock.calls[0][0].damage).toBe(baseRoll);
    expect(d.actor.applyDamage.mock.calls[0][0].damage.scaled).toBe(2);
    expect(turnState(combat).actionsRemaining).toBe(0);
  });

  it("#1347: the result lists the scaled damage each creature took, with the shared roll's own total", async () => {
    const a = victim({ id: "a", gx: 3, outcome: "criticalSuccess" });
    const b = victim({ id: "b", gx: 5, outcome: "success" });
    const c = victim({ id: "c", gx: 7, outcome: "failure" });
    const d = victim({ id: "d", gx: 9, outcome: "criticalFailure" });
    const { combat } = setup({ opponents: [a, b, c, d] });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:a", "r");
    const entry = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result;
    // The AI Action Log keeps the result's text, which carries the riders line.
    expect(entry.text).toContain("trampled 4: a 0 damage (none, critical success), b 5 damage (half, success), c 10 damage (full, failure), d 20 damage (double, critical failure)");
  });

  it("#1347: an unreadable scaled total keeps the old text for that creature only", async () => {
    const a = victim({ id: "a", gx: 3, outcome: "success" });
    const b = victim({ id: "b", gx: 5, outcome: "failure" });
    const { combat, baseRoll } = setup({ opponents: [a, b] });
    baseRoll.alter = vi.fn(async () => ({ total: undefined }));
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:a", "r");
    const entry = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result;
    expect(entry.text).toContain("a half damage, b 10 damage (full, failure)");
  });

  it("blocks allies and larger hostiles: never trampled, never passed through", async () => {
    const small = victim({ id: "small", gx: 3 });
    const big = victim({ id: "big", gx: 5, size: "lg" });
    const { mover, combat } = setup({ opponents: [small, big], picks: [{ type: "npcMove", slug: "trample", targetId: "small" }] });
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:small", "r");
    expect(big.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(small.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(mover.token.x).toBeLessThan(5 * G);
  });

  it("is not offered when nobody can be trampled (only larger creatures, or allies in the way)", async () => {
    const big = victim({ id: "big", gx: 3, size: "lg" });
    const { combat } = setup({ opponents: [big], picks: [] });
    expect((await getPendingAgentTurn(combat)).npcMoveVocabulary).toEqual([]);
  });

  it("aborts without spending the action when the creature is gone at execution time", async () => {
    const a = victim({ id: "a", gx: 3 });
    const { combat, item } = setup({ opponents: [a] });
    await getPendingAgentTurn(combat);
    a.isDefeated = true;
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:a", "r");
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("a save failure for one creature is skipped; the others still resolve", async () => {
    const a = victim({ id: "a", gx: 3 });
    const b = victim({ id: "b", gx: 5, outcome: "failure" });
    a.actor.saves.reflex.roll = vi.fn(async () => {
      throw new Error("boom");
    });
    const { combat, baseRoll } = setup({ opponents: [a, b], picks: [{ type: "npcMove", slug: "trample", targetId: "a" }] });
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:a", "r");
    expect(b.actor.applyDamage.mock.calls[0][0].damage).toBe(baseRoll);
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
  });

  // #1346: Trample is a hostile action against the creatures it ran over, so
  // an Antagonize floor held on the trampler by exactly those ends (the
  // hostileIds path); a floor from a creature it did not trample stays.
  it("treats the trampled creatures, and only them, as hostile targets (Antagonize floors end)", async () => {
    const a = victim({ id: "a", gx: 3 });
    const big = victim({ id: "big", gx: 5, size: "lg" });
    const ally = makeCombatant({ id: "ally", gx: 1, gy: 3, disposition: -1 });
    const { mover, combat } = setup({ opponents: [a, big], allies: [ally], picks: [{ type: "npcMove", slug: "trample", targetId: "a" }] });
    const entry = { antagonizerUuid: "Actor.x", sinceWorldTime: 0, unsensedSince: null };
    mover.actor.flags = { "pf2e-dungeon-crawl": { antagonize: { a: entry, big: entry, ally: entry } } };
    mover.actor.unsetFlag = vi.fn(async (_s, key) => {
      const map = mover.actor.flags["pf2e-dungeon-crawl"].antagonize;
      if (key === "antagonize") delete mover.actor.flags["pf2e-dungeon-crawl"].antagonize;
      else delete map[key.split(".")[1]];
    });
    globalThis.ChatMessage = globalThis.ChatMessage ?? { create: vi.fn(async () => {}) };
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:a", "r");
    expect(Object.keys(mover.actor.flags["pf2e-dungeon-crawl"].antagonize).sort()).toEqual(["ally", "big"]);
  });

  it("a Trample that runs over no one clears no floor", async () => {
    const a = victim({ id: "a", gx: 3 });
    const { mover, combat } = setup({ opponents: [a] });
    mover.actor.flags = { "pf2e-dungeon-crawl": { antagonize: { a: { antagonizerUuid: "Actor.x", sinceWorldTime: 0, unsensedSince: null } } } };
    mover.actor.unsetFlag = vi.fn(async () => {});
    await getPendingAgentTurn(combat);
    a.isDefeated = true;
    await applyAgentDecision(combat, "npc", "npcMove:tr1:approach:a", "r");
    expect(mover.actor.unsetFlag).not.toHaveBeenCalled();
  });
});
