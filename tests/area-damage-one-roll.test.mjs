import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeUnleashPsyche } from "../scripts/unleash-psyche.mjs";
import { castAreaSpellAndApplySaves } from "../scripts/dungeon-combat.mjs";
import { onceRoll } from "../scripts/area-damage-once.mjs";

// #4485 (owner ruling 2026-12-30): ONE damage roll per area cast or trigger; each creature's save, halving, doubling and resistances apply separately. Live shape (#4448): a troop's segments
// share the base actor id, so the troop's two segments are two entries with the same combatant id.

describe("onceRoll", () => {
  it("calls make once for any number of calls, shares the result, and never calls it when not invoked", async () => {
    const make = vi.fn(async () => ({ total: 7 }));
    const get = onceRoll(make);
    expect(make).not.toHaveBeenCalled();
    const [a, b, c] = [await get(), await get(), await get()];
    expect(make).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });
  it("a make that throws gives null to every caller and is not retried", async () => {
    const make = vi.fn(async () => { throw new Error("boom"); });
    const get = onceRoll(make);
    expect(await get()).toBeNull();
    expect(await get()).toBeNull();
    expect(make).toHaveBeenCalledTimes(1);
  });
});

describe("Unleash Psyche rolls its damage once for the emanation (#4485)", () => {
  let rolls;
  beforeEach(() => {
    rolls = [];
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; rolls.push(this); } async evaluate() { this.total = 7; return this; } }] } };
  });
  const entry = { psyche: { damage: { feet: 20, save: { stat: "reflex", dc: 21 }, formula: "2d6", type: "force" } } };
  const mk = (id, seg = null) => ({ id, name: id, ...(seg ? { segmentTokenId: seg } : {}), actor: { id: "a-base" } });
  const run = async (outcomes, targets) => {
    const applied = [];
    const reactor = { id: "tisbah", name: "Tisbah", actor: { system: { attributes: { hp: { value: 10, max: 100 } }, traits: { value: [] } }, itemTypes: { effect: [] }, createEmbeddedDocuments: async () => [], deleteEmbeddedDocuments: async () => [] }, isDefeated: false };
    const deps = {
      emanation: () => ({ allies: [], enemies: targets }),
      rollSave: vi.fn(async (_r, t) => outcomes[t.segmentTokenId ?? t.id]),
      applyFullDamage: vi.fn(async (roll, t) => { applied.push([t.segmentTokenId ?? t.id, roll]); }),
      applyCondition: vi.fn(async () => {}), postUsage: vi.fn(async () => {}),
    };
    const out = await executeUnleashPsyche({ combat: {}, reactor, item: { name: "Unleash Psyche", system: { traits: { value: [] } } }, entry }, deps);
    return { applied, out, deps };
  };
  it("two segments of one troop and a lone creature, three failures: ONE roll, the same roll object applied to each", async () => {
    const targets = [mk("tr", "s1"), mk("tr", "s2"), mk("orc")];
    const { applied } = await run({ s1: "failure", s2: "criticalFailure", orc: "failure" }, targets);
    expect(rolls).toHaveLength(1);
    expect(applied.map((a) => a[0])).toEqual(["s1", "s2", "orc"]);
    expect(new Set(applied.map((a) => a[1])).size).toBe(1);
    expect(applied[0][1]).toBe(rolls[0]);
  });
  it("a success takes nothing and nobody failing makes no roll at all", async () => {
    const some = await run({ s1: "failure", s2: "success" }, [mk("tr", "s1"), mk("tr", "s2")]);
    expect(some.applied.map((a) => a[0])).toEqual(["s1"]);
    expect(rolls).toHaveLength(1);
    rolls.length = 0;
    const none = await run({ s1: "success", s2: "criticalSuccess" }, [mk("tr", "s1"), mk("tr", "s2")]);
    expect(none.applied).toEqual([]);
    expect(rolls).toHaveLength(0);
  });
  it("a creature with no save result becomes a note and the others still take the shared roll", async () => {
    const { applied, out } = await run({ s1: undefined, s2: "failure" }, [mk("tr", "s1"), mk("tr", "s2")]);
    expect(applied.map((a) => a[0])).toEqual(["s2"]);
    expect(out.gmNote).toMatch(/no reflex save result/);
  });
});

describe("castAreaSpellAndApplySaves rolls the spell's damage once (#4485)", () => {
  function install() {
    globalThis.foundry = { utils: {} };
    globalThis.ChatMessage = { create: async () => {} };
    globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, packs: { get: () => undefined } };
  }
  const roll = (calls) => ({ total: 10, alter: async (m, a) => { calls.push([m, a]); return { total: 10 * m, altered: true }; } });
  const target = (id, outcome, segmentTokenId) => {
    const dmg = [];
    return { id, ...(segmentTokenId ? { segmentTokenId } : {}), token: { id: `tok-${segmentTokenId ?? id}` }, actor: { id: "a-base", saves: { reflex: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); } } }, applyDamage: async (a) => dmg.push(a) }, dmg };
  };
  const setup = (rollDamage) => {
    install();
    const spell = { id: "spell1", system: { damage: { d1: { type: "fire" } }, area: { type: "burst", value: 20 } }, damageKinds: new Set(["damage"]), rollDamage };
    return { spell, combatant: { actor: { spellcasting: { contents: [{ id: "entry1", statistic: { dc: { value: 20 } }, cast: async () => {}, spells: { contents: [spell] } }] } } } };
  };
  it("two creatures and a 2-segment troop with different degrees: rollDamage once with a message, each target scaled from that one roll by its own save", async () => {
    const alters = [];
    const shared = roll(alters);
    const rollDamage = vi.fn(async () => shared);
    const { combatant } = setup(rollDamage);
    const targets = [target("a", "failure"), target("b", "success"), target("tr", "criticalFailure", "s1"), target("tr", "criticalSuccess", "s2")];
    await castAreaSpellAndApplySaves(combatant, targets, "spell1", "entry1", "reflex");
    expect(rollDamage).toHaveBeenCalledTimes(1);
    expect(rollDamage.mock.calls[0][0]).toMatchObject({ createMessage: true });
    expect(alters).toEqual([[0.5, 0], [2, 0]]); // success halves, critical failure doubles, the shared roll itself is only read
    expect(shared.total).toBe(10);
    expect(targets.map((t) => t.dmg.length)).toEqual([1, 1, 1, 0]); // the critical success takes nothing
  });
  it("everyone critically succeeds: still exactly one roll (the spell's own card) and no error", async () => {
    const rollDamage = vi.fn(async () => roll([]));
    const { combatant } = setup(rollDamage);
    const targets = [target("a", "criticalSuccess"), target("tr", "criticalSuccess", "s1")];
    const out = await castAreaSpellAndApplySaves(combatant, targets, "spell1", "entry1", "reflex");
    expect(rollDamage).toHaveBeenCalledTimes(1);
    expect(out).toHaveLength(2);
  });
  it("a roll that fails is a skipped damage and the saves still all happen", async () => {
    const rollDamage = vi.fn(async () => { throw new Error("no roll"); });
    const { combatant } = setup(rollDamage);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const targets = [target("a", "failure"), target("b", "failure")];
    const out = await castAreaSpellAndApplySaves(combatant, targets, "spell1", "entry1", "reflex");
    expect(out.map((o) => o.targetId)).toEqual(["a", "b"]);
    expect(rollDamage).toHaveBeenCalledTimes(1);
  });
});
