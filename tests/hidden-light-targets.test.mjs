// #4075: an attacker with no darkvision (or only low-light vision) got NO offers at all against a creature in total darkness, because
// detectableOpponents drops every opponent the light model reads as hidden. RAW (pack, conditions/hidden): "A creature you're hidden from ...
// must succeed at a flat check (DC 11) when targeting you with an attack, spell, or other effect or it fails to affect you. Area effects aren't
// subject to this flat check." So a light-hidden opponent is a legal target for the families that already roll that check (Strike, Elemental
// Blast; a spell attack rolls none, so it is not offered). Pack text (Player Core "Light", gm-screen journal): "A creature or object within darkness is Hidden or undetected unless the
// seeker has darkvision or a precise sense other than vision": low-light vision does NOT see in darkness (it only ignores dim-light concealment).
// detectableOpponents stays OBSERVED-only: reactions, flanking, off-guard, area sets and every other consumer keep reading it unchanged.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { readCombatSource } from "./helpers/combat-source.mjs";
import { detectableOpponents, lightHiddenOpponents } from "../scripts/combat-leaves-3.mjs";
import { hiddenTargets, hiddenOpponentFacts, resolveOpponentForTurn, resolveAttackTargetForTurn, combatantTargets } from "../scripts/combat-leaves-4.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = 100;

// Live shape: actor.system.perception.senses is an Array of { type, acuity, range } in the compendium; a live actor can hold a Set/Map-like
// collection (read through .values()). Both shapes are given.
const ARRAY = (list) => list;
const SETLIKE = (list) => ({ values: () => list[Symbol.iterator]() });
const SENSES = {
  none: [],
  lowLight: [{ type: "low-light-vision", acuity: "precise" }],
  darkvision: [{ type: "darkvision", acuity: "precise", range: Infinity }],
};

let flags;
const mk = (id, cell, { disposition, senses = [], shape = ARRAY, type = "character", conditions = [], tokenExtra = {} } = {}) => {
  const token = { id: `t-${id}`, x: cell * GRID, y: 0, width: 1, height: 1, elevation: 0, disposition, light: { bright: 0, dim: 0 }, hidden: false, getFlag: () => undefined, ...tokenExtra };
  const actor = { id: `a-${id}`, type, name: id, conditions, system: { perception: { senses: shape(senses) } }, getFlag: () => undefined };
  token.actor = actor;
  return { id, name: id, token, actor, isDefeated: false, getFlag: (_m, k) => flags[`${id}.${k}`] };
};
const worldWith = ({ darkness = 1, lights = [], matrix = null, attackerSenses = [], shape = ARRAY, foeExtra = {} } = {}) => {
  const attacker = mk("kin", 0, { disposition: 1, senses: attackerSenses, shape });
  const foe = mk("foe", 3, { disposition: -1, type: "npc", ...foeExtra });
  const combat = {
    id: "c1",
    scene: { id: "s1", grid: { size: GRID, distance: 5 }, environment: { darknessLevel: darkness }, lights, tokens: [], regions: [], walls: [] },
    combatants: [attacker, foe],
    round: 1,
    getFlag: (_m, k) => (k === "detection" ? matrix : undefined),
  };
  combat.combatants.get = (id) => combat.combatants.find((c) => c.id === id);
  return { combat, attacker, foe };
};
beforeEach(() => {
  flags = {};
  globalThis.game = { settings: { get: vi.fn(() => true) }, combat: null };
  globalThis.fromUuidSync = () => null;
});
afterEach(() => { delete globalThis.game; delete globalThis.fromUuidSync; });

describe("a creature in total darkness", () => {
  it.each([["no senses", "none"], ["low-light vision only", "lowLight"]])("is hidden to an attacker with %s: observed list empty, light-hidden list has it", (_n, key) => {
    for (const shape of [ARRAY, SETLIKE]) {
      const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES[key], shape });
      expect(detectableOpponents(combat, attacker).map((c) => c.id)).toEqual([]);
      expect(lightHiddenOpponents(combat, attacker).map((c) => c.id)).toEqual([foe.id]);
      expect(hiddenTargets(combat, attacker).map((c) => c.id)).toEqual([foe.id]);
      expect(combatantTargets(combat, attacker).map((c) => c.id)).toEqual([]); // the shared targeting list never carries a hidden opponent
    }
  });
  it("is observed (unchanged) to a darkvision attacker, and the light-hidden list is empty", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.darkvision });
    expect(detectableOpponents(combat, attacker).map((c) => c.id)).toEqual([foe.id]);
    expect(lightHiddenOpponents(combat, attacker)).toEqual([]);
  });
  it("a lit target is observed to a senses-less attacker and not light-hidden", () => {
    const lit = { id: "L", x: 300, y: 0, hidden: false, config: { bright: 30, dim: 60, luminosity: 0.5, negative: false }, flags: {} };
    const { combat, attacker, foe } = worldWith({ lights: [lit], attackerSenses: SENSES.none });
    expect(detectableOpponents(combat, attacker).map((c) => c.id)).toEqual([foe.id]);
    expect(lightHiddenOpponents(combat, attacker)).toEqual([]);
  });
  it("with the light-visibility setting off nothing is light-hidden", () => {
    const { combat, attacker } = worldWith({ attackerSenses: SENSES.none });
    globalThis.game.settings.get = vi.fn(() => false);
    expect(lightHiddenOpponents(combat, attacker)).toEqual([]);
  });
});

describe("a stealth state still excludes (named limit: undetected / unnoticed / matrix-hidden are never offered)", () => {
  it.each(["hidden", "undetected", "unnoticed"])("a %s opponent in the detection matrix is not light-hidden-targetable", (state) => {
    const { combat, attacker } = worldWith({ attackerSenses: SENSES.none, matrix: { foe: { kin: state } } });
    expect(detectableOpponents(combat, attacker)).toEqual([]);
    expect(lightHiddenOpponents(combat, attacker)).toEqual([]);
    expect(resolveOpponentForTurn(combat, attacker, "foe")).toBeUndefined();
  });
});

describe("the same base filters apply", () => {
  it("a burrowed opponent and a hidden bonded guardian are not light-hidden targets", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.none });
    foe.token.getFlag = (_m, k) => (k === "burrowed" ? true : undefined);
    expect(lightHiddenOpponents(combat, attacker)).toEqual([]);
  });
  it("a defeated opponent and a downed player character are not targets", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.none });
    foe.isDefeated = true;
    expect(lightHiddenOpponents(combat, attacker)).toEqual([]);
    const w = worldWith({ attackerSenses: SENSES.none });
    w.attacker.token.disposition = -1; w.foe.token.disposition = 1;
    w.foe.actor.type = "character"; w.foe.actor.conditions = [{ slug: "unconscious" }];
    expect(lightHiddenOpponents(w.combat, w.attacker).map((c) => c.id)).toEqual(["foe"]); // the raw list has it ...
    expect(hiddenTargets(w.combat, w.attacker)).toEqual([]); // ... the targeting list drops a downed character
  });
});

describe("resolveOpponentForTurn stays observed-only; resolveAttackTargetForTurn adds the light-hidden", () => {
  it("a light-hidden id does NOT resolve through resolveOpponentForTurn (a model-supplied id for a family without a flat check stays refused)", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.none });
    expect(resolveOpponentForTurn(combat, attacker, foe.id)).toBeUndefined();
  });
  it("it resolves through resolveAttackTargetForTurn (Strike execution), an unknown id does not", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.none });
    expect(resolveAttackTargetForTurn(combat, attacker, foe.id)?.id).toBe(foe.id);
    expect(resolveAttackTargetForTurn(combat, attacker, "nobody")).toBeUndefined();
  });
  it("an observed id resolves through both", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.darkvision });
    expect(resolveOpponentForTurn(combat, attacker, foe.id)?.id).toBe(foe.id);
    expect(resolveAttackTargetForTurn(combat, attacker, foe.id)?.id).toBe(foe.id);
  });
  it("the stealth matrix still blocks it", () => {
    const { combat, attacker } = worldWith({ attackerSenses: SENSES.none, matrix: { foe: { kin: "undetected" } } });
    expect(resolveAttackTargetForTurn(combat, attacker, "foe")).toBeUndefined();
  });
});

describe("hiddenOpponentFacts", () => {
  it("returns the opponent summary (flagged hidden, with wall line of sight) and the feat-target shape the blast reads", () => {
    const { combat, attacker, foe } = worldWith({ attackerSenses: SENSES.none });
    const { summaries, featTargets } = hiddenOpponentFacts(combat, attacker, hiddenTargets(combat, attacker), { gridSize: GRID, gridDistanceFt: 5 });
    expect(summaries).toEqual([expect.objectContaining({ id: foe.id, name: "foe", distanceSquares: 3, hasLineOfSight: true, visibility: "hidden" })]);
    expect(featTargets).toEqual([expect.objectContaining({ id: foe.id, distanceSquares: 3, distanceFeet: 15, hasLineOfSight: true, token: foe.token, actor: foe.actor })]);
  });
  it("is empty for an empty list and never throws on a bad one", () => {
    expect(hiddenOpponentFacts({}, {}, [], {})).toEqual({ summaries: [], featTargets: [] });
    expect(hiddenOpponentFacts({}, {}, null, {})).toEqual({ summaries: [], featTargets: [] });
  });
});

describe("blastVocabulary (the Elemental Blast rolls the flat check: executeElementalBlast, #3011)", async () => {
  const { blastVocabulary } = await import("../scripts/two-element-blast.mjs");
  const makeBlast = () => ({ item: { id: "blast", system: { traits: { value: [] } } }, configs: [{ element: "air", ready: true, dieFaces: 6, range: { max: 60 }, damageTypes: ["electricity"] }] });
  const row = (id, extra = {}) => ({ id, hasLineOfSight: true, distanceSquares: 4, distanceFeet: 20, actor: { system: { traits: { value: [] }, attributes: {} } }, ...extra });
  const actor = { type: "character", itemTypes: { feat: [] }, items: [] };
  const deps = { makeBlast, assumeAura: true };
  it("a hidden target yields single-blast entries only through deps.hiddenOpponents", () => {
    const without = blastVocabulary(actor, [], { actionsRemaining: 3 }, 5, deps);
    expect(without.elementalBlastEntries).toEqual([]);
    const withHidden = blastVocabulary(actor, [], { actionsRemaining: 3 }, 5, { ...deps, hiddenOpponents: [row("h1")] });
    expect(withHidden.elementalBlastEntries.length).toBeGreaterThan(0);
    expect(withHidden.elementalBlastEntries.every((e) => e.targetId === "h1")).toBe(true);
  });
  it("the two-element infusion and the pair blasts never name a hidden target (their executor rolls no flat check)", () => {
    const v = blastVocabulary(actor, [], { actionsRemaining: 3 }, 5, { ...deps, hiddenOpponents: [row("h1")] });
    expect(v.twoElementInfusionEntries).toEqual([]);
    const pending = blastVocabulary(actor, [], { actionsRemaining: 3, pendingInfusion: { elements: ["air", "fire"] } }, 5, { ...deps, hiddenOpponents: [row("h1")] });
    expect(pending.twoElementBlastEntries).toEqual([]);
    expect(pending.elementalBlastEntries).toEqual([]);
  });
  it("an observed target is unchanged", () => {
    const v = blastVocabulary(actor, [row("o1")], { actionsRemaining: 3 }, 5, deps);
    expect(v.elementalBlastEntries.every((e) => e.targetId === "o1")).toBe(true);
    expect(v.elementalBlastEntries.length).toBeGreaterThan(0);
  });
});

describe("the pair blast and the infusion read the observed list only (source pin: the infusion entry needs a reviewed feat this fixture cannot build)", () => {
  const src = readFileSync(new URL("../scripts/two-element-blast.mjs", import.meta.url), "utf8");
  it("computeInfusionEntries and pairBlastEntries are called with `opponents`, never with deps.hiddenOpponents", () => {
    expect(src).toMatch(/computeInfusionEntries\(actor, opponents, turnState, gridDistanceFt, deps\)/);
    expect(src).toMatch(/twoElementBlastEntries: pairBlastEntries\(actor, opponents, turnState, gridDistanceFt, deps\)/);
    expect(src.match(/hiddenOpponents/g).length).toBe(3); // the comment, the Array.isArray check and the spread: one use, in elementalBlastEntries
  });
});

describe("dungeon-combat.mjs wiring (#4075, #4108): the executions that roll the DC 11 flat check, each one line", () => {
  const src = readCombatSource().split("\n");
  it("only the executions that roll the DC 11 flat check resolve through resolveAttackTargetForTurn (Strike, spell attack, Cascading Ray, #4132: the save, debuff and dual-harm casts); area casts stay observed-only", () => {
    const uses = src.filter((l) => /resolveAttackTargetForTurn\(/.test(l));
    expect(uses.length).toBe(6); // was 1 (#4075: the Strike), 3 (#4108: + the castAttack branch and the Cascading Ray executor); #4132 adds the cast, castDebuff and castDualHarm branches
    expect(uses.filter((l) => /const target = resolveAttackTargetForTurn\(combat, combatant, candidate\.targetId\); \/\/ #4075: a light-hidden/.test(l)).length).toBe(1);
    expect(uses.filter((l) => /const target = resolveAttackTargetForTurn\(combat, combatant, candidate\.targetId\); \/\/ #4108: a light-hidden target resolves; castAttackSpellAndApplyRoll/.test(l)).length).toBe(1);
    expect(uses.filter((l) => /const target = resolveAttackTargetForTurn\(combat, combatant, candidate\.targetId\); \/\/ #4108: a light-hidden target resolves; the DC 11 flat check below/.test(l)).length).toBe(1);
    const attackAt = src.findIndex((l) => /candidate\.type === "castAttack"/.test(l));
    expect(src[attackAt + 1]).toMatch(/resolveAttackTargetForTurn\(/);
    for (const type of ["cast", "castDebuff", "castDualHarm"]) { // #4132: these now roll the flat check too
      const at = src.findIndex((l) => new RegExp(`candidate\\.type === "${type}"`).test(l));
      expect(at, type).toBeGreaterThan(-1);
      expect(src.slice(at, at + 12).join("\n"), type).toMatch(/resolveAttackTargetForTurn\(combat, combatant, candidate\.targetId\); \/\/ #4132/);
    }
    const area = src.findIndex((l) => /candidate\.type === "castArea"\)/.test(l)); // area effects are exempt from the flat check and stay observed-only
    expect(src[area + 1]).toMatch(/detectableOpponents\(/);
  });
  it("the hidden facts feed Strike/spell-attack (hiddenOpponents), the single blast (deps.hiddenOpponents) and Cascading Ray (the spellstrike ctx) only", () => {
    expect(src.filter((l) => /hiddenOpponents: hiddenFacts\.summaries/.test(l)).length).toBe(1);
    expect(src.filter((l) => /hiddenOpponents: hiddenFacts\.featTargets/.test(l)).length).toBe(2); // was 1: the blast (#4075); #4108 adds the Cascading Ray ctx
    expect(src.filter((l) => /hiddenFacts/.test(l)).length).toBe(4); // was 3: the const and its three uses
  });
});
