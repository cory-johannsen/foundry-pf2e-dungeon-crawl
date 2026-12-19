// #2162: the two extraTargets executors at the executor boundary (the core helpers are stubs; the wiring test drives the real
// turn path). Live shapes used: the attack message `flags.pf2e.context.outcome` and `rolls[0]` ({ total, dice: [d20] }),
// `actor.attributes.ac.value` (and `actor.armorClass.value` for a second fixture), `actor.attributes.immunities`, the spell's
// `system.range.value` string and `system.duration` object, a variant from `spell.loadVariant({ castRank })`.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { castSplit, castSplitShot, castSplitHex, lowerRankVariant } from "../scripts/spellshape-extra-targets.mjs";

const SHOT = { kind: "extraTargets", count: 1, mode: "singleRollHalf" };
const HEX = { kind: "extraTargets", count: 1, mode: "lowerRank" };

let prev;
beforeEach(() => {
  prev = { showCheckDialogs: true, showDamageDialogs: true };
  globalThis.game = { user: { flags: { pf2e: { settings: prev } }, update: vi.fn(async () => {}) }, messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const alterRoll = (calls) => ({ total: 10, alter: vi.fn(async (m) => { calls.push(m); return { total: 10 * m, mult: m }; }) });

function target(id, { ac = 15, ac2 = false, crit = false, saves = { will: {} } } = {}) {
  const actor = { saves, increaseCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}), attributes: { immunities: crit ? [{ type: "critical-hits" }] : [] } };
  if (ac2) actor.armorClass = { value: ac }; else actor.attributes.ac = { value: ac };
  return { id, name: id, token: { id: `tok-${id}` }, actor };
}

/** An attack-roll message the way pf2e posts it: outcome in flags, the d20 in rolls[0]. */
const attackMessage = (outcome, total, natural) => ({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }] });

function world({ level = 9, kind = "attack", spellOver = {}, entryOver = {} } = {}) {
  const alters = [];
  const log = { rolls: [], damageRolls: [] };
  const variant = { id: "sp1", isVariant: true, system: {}, rollAttack: null, rollDamage: null };
  const spell = {
    id: "sp1", name: "Spell", rank: 3, system: { traits: { value: kind === "hex" ? ["hex"] : ["attack"] }, duration: { value: "", sustained: false }, level: { value: 1 }, range: { value: "30 feet" }, location: {} },
    loadVariant: vi.fn(() => variant),
    rollAttack: vi.fn(async (_e, n, opts) => { log.rolls.push({ n, opts }); game.messages.contents.push(spell.__msg); }),
    rollDamage: vi.fn(async (opts) => { log.damageRolls.push(opts); return alterRoll(alters); }),
    ...spellOver,
  };
  variant.rollAttack = vi.fn(async (_e, n, opts) => { log.rolls.push({ n, opts, variant: true }); game.messages.contents.push(variant.__msg ?? spell.__msg); });
  variant.rollDamage = spell.rollDamage;
  const entry = { id: "e1", statistic: { dc: { value: 20 } }, system: { prepared: { value: "innate" }, slots: {} }, spells: { contents: [spell] }, ...entryOver };
  const combatant = { id: "c1", name: "Mage", token: { id: "tok-c" }, actor: { level, spellcasting: { contents: [entry] } }, combat: null };
  const first = target("A");
  const second = target("B", { ac: 15 });
  const all = { A: first, B: second };
  const core = {
    castSpellEntry: vi.fn(async () => {}),
    applyAttackSpellOutcome: vi.fn(async () => {}),
    applySaveSpellOutcome: vi.fn(async (_c, t) => (t.id === "A" ? "failure" : "criticalFailure")),
    applyDefeatIfReducedToZero: vi.fn(async () => {}),
    resolveOpponent: vi.fn((_combat, _c, id) => all[id]),
    inRangeAndSight: vi.fn(() => true),
  };
  const combat = { scene: { grid: { size: 100, distance: 5 } } };
  const base = { spellId: "sp1", entryId: "e1", targetId: "A", cost: 2, save: "will", summary: "Spell vs A" };
  const candidate = (type, mod, mode) => ({ ...base, type, id: `${type}:spell:A`, spellshape: { slug: "split", modification: mod, baseSummary: "Spell vs A", extraTargets: { mode, secondTargetId: "B", secondTargetName: "B" } } });
  return { alters, log, spell, variant, entry, combatant, first, second, all, core, combat, candidate };
}

describe("Split Shot (singleRollHalf)", () => {
  const shot = (w) => w.candidate("castAttack", SHOT, "singleRollHalf");
  it("one cast and ONE attack roll whatever the number of targets, against the first target (one MAP increment)", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 17, 12);
    const out = await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(out).toBe("success");
    expect(w.spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.log.rolls[0].n).toBe(1);
    expect(w.log.rolls[0].opts.target).toBe(w.first.actor);
    expect(w.core.castSpellEntry).toHaveBeenCalledTimes(1);
  });
  it("the first target resolves through applyAttackSpellOutcome unchanged, with the roll's natural d20", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 17, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.core.applyAttackSpellOutcome).toHaveBeenCalledTimes(1);
    expect(w.core.applyAttackSpellOutcome).toHaveBeenCalledWith(w.combatant, w.first, w.spell, "success", null, { natural: 12 });
  });
  it("a roll below the second target's AC misses it and deals nothing, even when the first target was hit", async () => {
    const w = world();
    w.second.actor.attributes.ac.value = 25;
    w.spell.__msg = attackMessage("success", 17, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.spell.rollDamage).not.toHaveBeenCalled();
    expect(w.second.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("a hit on the second target deals half: the damage roll is altered by 0.5 and applied with the degree", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 17, 12); // 17 vs AC 15: success
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(w.log.damageRolls[0]).toMatchObject({ target: { document: w.second.token }, outcome: "success" });
    expect(w.alters).toEqual([0.5]);
    expect(w.second.actor.applyDamage).toHaveBeenCalledWith({ damage: { total: 5, mult: 0.5 }, token: w.second.token, outcome: "success" });
    expect(w.core.applyDefeatIfReducedToZero).toHaveBeenCalledWith(w.second);
  });
  it("a critical hit on the second target is doubled THEN halved: one alteration of 1x (net the rolled damage)", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 25, 12); // 25 vs AC 15: critical success
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.alters).toEqual([1]);
    expect(w.second.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ outcome: "criticalSuccess" }));
  });
  it("a second target immune to critical hits is not doubled: a critical hit is half damage", async () => {
    const w = world();
    w.second = target("B", { ac: 15, crit: true });
    w.all.B = w.second;
    w.spell.__msg = attackMessage("success", 25, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.alters).toEqual([0.5]);
  });
  it("a natural 20 raises the second target's degree (degreeVsDc)", async () => {
    const w = world();
    w.spell.__msg = attackMessage("failure", 12, 20); // 12 vs AC 15 is a failure; natural 20 makes it a success
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.alters).toEqual([0.5]);
  });
  it("the second target gets no rider, condition or spellshape effect: only the halved damage", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 25, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.core.applyAttackSpellOutcome).toHaveBeenCalledTimes(1);
    expect(w.second.actor.increaseCondition).not.toHaveBeenCalled();
    expect(w.second.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("reads the second target's AC from actor.armorClass when attributes.ac is absent (the other live shape)", async () => {
    const w = world();
    w.second = target("B", { ac: 15, ac2: true });
    w.all.B = w.second;
    w.spell.__msg = attackMessage("success", 17, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.alters).toEqual([0.5]);
  });
  it("a second target that is no longer a legal opponent: a normal single-target cast and a GM note", async () => {
    const w = world();
    w.all.B = undefined;
    w.spell.__msg = attackMessage("success", 17, 12);
    expect(await castSplitShot(w.combat, w.combatant, shot(w), w.core)).toBe("success");
    expect(w.spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.spell.rollDamage).not.toHaveBeenCalled();
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0].content).toMatch(/no longer/i);
    expect(ChatMessage.create.mock.calls[0][0].whisper).toEqual(["gm1"]);
  });
  it("a second target now out of range or sight falls back the same way", async () => {
    const w = world();
    w.core.inRangeAndSight = vi.fn((_c, _m, t) => t.id !== "B");
    w.spell.__msg = attackMessage("success", 17, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    expect(w.spell.rollDamage).not.toHaveBeenCalled();
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
  });
  it("a throwing second-target step is caught: the first target's result stands", async () => {
    const w = world();
    w.spell.rollDamage = vi.fn(async () => { throw new Error("boom"); });
    w.spell.__msg = attackMessage("success", 17, 12);
    expect(await castSplitShot(w.combat, w.combatant, shot(w), w.core)).toBe("success");
    expect(console.error).toHaveBeenCalled();
  });
  it("the first target no longer resolved: nothing is cast and null is returned (the record is kept)", async () => {
    const w = world();
    w.all.A = undefined;
    expect(await castSplitShot(w.combat, w.combatant, shot(w), w.core)).toBeNull();
    expect(w.core.castSpellEntry).not.toHaveBeenCalled();
  });
  it("the check and damage dialogs are switched off for the cast and restored after, also when it throws", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 17, 12);
    await castSplitShot(w.combat, w.combatant, shot(w), w.core);
    const calls = game.user.update.mock.calls.map((c) => c[0]);
    expect(calls[0]).toEqual({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
    expect(calls.at(-1)).toEqual({ "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": true });
    game.user.update.mockClear();
    w.core.castSpellEntry = vi.fn(async () => { throw new Error("no cast"); });
    await expect(castSplitShot(w.combat, w.combatant, shot(w), w.core)).rejects.toThrow("no cast");
    expect(game.user.update.mock.calls.at(-1)[0]).toEqual({ "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": true });
  });
});

describe("Split Hex (lowerRank)", () => {
  const hex = (w, type = "cast") => w.candidate(type, HEX, "lowerRank");
  it("casts the hex at maximum rank minus 2 (level 9: rank 5 - 2 = 3) through a variant and the rank option", async () => {
    const w = world({ kind: "hex" });
    await castSplitHex(w.combat, w.combatant, hex(w), w.core);
    expect(w.spell.loadVariant).toHaveBeenCalledWith({ castRank: 3 });
    expect(w.core.castSpellEntry).toHaveBeenCalledTimes(1);
    const [, , castSpell, opts] = w.core.castSpellEntry.mock.calls[0];
    expect(castSpell).toBe(w.variant);
    expect(opts).toMatchObject({ rank: 3, createMessage: true, target: { document: w.first.token } });
  });
  it("the save resolution runs once for EACH target on the lowered variant, each with its own save", async () => {
    const w = world({ kind: "hex" });
    const out = await castSplitHex(w.combat, w.combatant, hex(w), w.core);
    expect(out).toBe("failure");
    expect(w.core.applySaveSpellOutcome.mock.calls.map((c) => [c[1].id, c[2], c[4]])).toEqual([["A", w.variant, "will"], ["B", w.variant, "will"]]);
  });
  it("a castAttack hex rolls its own attack for each target and resolves each through applyAttackSpellOutcome", async () => {
    const w = world({ kind: "hex" });
    w.variant.__msg = attackMessage("success", 17, 12);
    await castSplitHex(w.combat, w.combatant, hex(w, "castAttack"), w.core);
    expect(w.variant.rollAttack).toHaveBeenCalledTimes(2);
    expect(w.core.applyAttackSpellOutcome.mock.calls.map((c) => [c[1].id, c[2], c[3]])).toEqual([["A", w.variant, "success"], ["B", w.variant, "success"]]);
  });
  it("the rank never goes below 1", async () => {
    const w = world({ kind: "hex", level: 1 });
    await castSplitHex(w.combat, w.combatant, hex(w), w.core);
    expect(w.spell.loadVariant).toHaveBeenCalledWith({ castRank: 1 });
  });
  it("a hex with no castable lowered rank returns null without casting", async () => {
    const w = world({ kind: "hex", entryOver: { system: { prepared: { value: "spontaneous" }, slots: { slot3: { value: 0, max: 2 } } } } });
    expect(await castSplitHex(w.combat, w.combatant, hex(w), w.core)).toBeNull();
    expect(w.core.castSpellEntry).not.toHaveBeenCalled();
  });
  it("a cast that throws (a slot the entry cannot spend) returns null and restores the dialogs", async () => {
    const w = world({ kind: "hex" });
    w.core.castSpellEntry = vi.fn(async () => { throw new Error("Slot not given"); });
    expect(await castSplitHex(w.combat, w.combatant, hex(w), w.core)).toBeNull();
    expect(w.core.applySaveSpellOutcome).not.toHaveBeenCalled();
    expect(game.user.update.mock.calls.at(-1)[0]).toEqual({ "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": true });
  });
  it("a second target no longer legal: the hex is cast at its normal rank against the first target, with a GM note", async () => {
    const w = world({ kind: "hex" });
    w.all.B = undefined;
    await castSplitHex(w.combat, w.combatant, hex(w), w.core);
    expect(w.spell.loadVariant).not.toHaveBeenCalled();
    const [, , castSpell, opts] = w.core.castSpellEntry.mock.calls[0];
    expect(castSpell).toBe(w.spell);
    expect(opts).not.toHaveProperty("rank");
    expect(w.core.applySaveSpellOutcome).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0].content).toMatch(/no longer/i);
  });
  it("a throwing second-target resolution is caught and the first target's result stands", async () => {
    const w = world({ kind: "hex" });
    w.core.applySaveSpellOutcome = vi.fn(async (_c, t) => { if (t.id === "B") throw new Error("boom"); return "failure"; });
    expect(await castSplitHex(w.combat, w.combatant, hex(w), w.core)).toBe("failure");
    expect(console.error).toHaveBeenCalled();
  });
  it("the first target without the save statistic: nothing is cast and null is returned", async () => {
    const w = world({ kind: "hex" });
    w.first.actor.saves = {};
    expect(await castSplitHex(w.combat, w.combatant, hex(w), w.core)).toBeNull();
    expect(w.core.castSpellEntry).not.toHaveBeenCalled();
  });
});

describe("lowerRankVariant and castSplit", () => {
  it("lowerRankVariant loads a variant at the rank, or the spell itself when none is needed", () => {
    const v = {};
    expect(lowerRankVariant({ loadVariant: (o) => (o.castRank === 3 ? v : null) }, 3)).toBe(v);
    const s = { loadVariant: () => null };
    expect(lowerRankVariant(s, 1)).toBe(s);
    const bare = {};
    expect(lowerRankVariant(bare, 2)).toBe(bare);
  });
  it("castSplit dispatches on the mode and returns null for an unknown one", async () => {
    const w = world();
    w.spell.__msg = attackMessage("success", 17, 12);
    expect(await castSplit(w.combat, w.combatant, w.candidate("castAttack", SHOT, "singleRollHalf"), w.core)).toBe("success");
    expect(w.alters).toEqual([0.5]);
    expect(await castSplit(w.combat, w.combatant, w.candidate("castAttack", SHOT, "weird"), w.core)).toBeNull();
  });
});
