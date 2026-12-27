// tests/dungeon-combat-carry-landing.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { registerCarryFallApplier } from "../scripts/dungeon-combat.mjs";
import { recordGrab, releaseGrab, clearGrabsInvolving, setGrabCarry, setCarryFallApplier, setCarryLandingApplier } from "../scripts/dungeon-strike-riders.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2220: the REAL landing applier (registered by registerCarryFallApplier) driven through the real release of a
// carry: DC 15 Reflex through rollSaveWithReactions, then bludgeoning damage by degree through the shared fall
// applier. pf2e GM screen, "Falling on a Creature": critical success none, success one-quarter, failure half,
// critical failure the full falling damage taken. Wiring check: unregistering the landing applier must fail it.

function makeCombatant(id, { type = "npc", hp = 40, elevation = 0, x = 300, y = 200, conditions = [], save = null } = {}) {
  const actor = {
    id: `actor-${id}`, type, uuid: `Actor.${id}`,
    conditions: conditions.map((slug) => ({ slug })),
    traits: new Set(), items: [], itemTypes: { weapon: [], action: [], feat: [], effect: [] },
    system: { attributes: { hp: { value: hp, max: hp } }, traits: { value: [], size: { value: "med" } } },
    getFlag: () => undefined, isImmuneTo: vi.fn(() => false), getCondition: vi.fn(() => null),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value -= damage.total; }),
    increaseCondition: vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; }),
    decreaseCondition: vi.fn(async function (slug) { this.conditions = this.conditions.filter((c) => c.slug !== slug); }),
  };
  if (save) {
    // Live shape: a Statistic whose roll() posts a chat message carrying flags.pf2e.context.outcome.
    actor.saves = { reflex: { roll: vi.fn(async (args) => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: save } } } }); return { total: 20, dice: [], options: args }; }) } };
  }
  const token = { id: `t-${id}`, x, y, width: 1, height: 1, elevation, update: vi.fn(async function (d) { Object.assign(this, d); }) };
  return { id, name: id, isDefeated: false, actor, token, getFlag: () => undefined, toggleDefeated: vi.fn(async function () { this.isDefeated = true; }) };
}

function makeCombat(combatants, regions = []) {
  const flags = {};
  const combat = {
    id: "c1", round: 1, turn: 0, combatants, turns: combatants,
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: { id: "s", grid: { size: 100, distance: 5 }, regions, walls: { contents: [] }, tokens: [], getFlag: () => undefined },
  };
  for (const c of combatants) c.parent = combat;
  return combat;
}

async function drop({ save, altitude = 30, occupantElevation = 0, regions = [] } = {}) {
  const roc = makeCombatant("roc", { conditions: ["encumbered"], x: 900, y: 900 });
  const pc = makeCombatant("pc", { type: "character", elevation: altitude, conditions: ["grabbed"] });
  const gob = makeCombatant("gob", { elevation: occupantElevation, save });
  const combat = makeCombat([roc, pc, gob], regions);
  await recordGrab(combat, roc, pc, { limb: "Talon" });
  await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
  return { roc, pc, gob, combat };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = { PF2E: { actionTraits: {} }, Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { this.total = Number.parseInt(this.f, 10); return this; } }] } };
  globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true }, combats: { has: () => false }, messages: { contents: [] }, actors: { party: { members: [] } }, scenes: { viewed: { id: "s" } }, packs: new Map() };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  registerCarryFallApplier();
});
afterEach(() => {
  setCarryFallApplier(null);
  setCarryLandingApplier(null);
  vi.restoreAllMocks();
});

const hurt = (c) => c.actor.applyDamage.mock.calls.map(([a]) => a.damage.total);
const prone = (c) => c.actor.conditions.some((x) => x.slug === "prone");
const notes = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content).join("");

describe("landing on a creature through the real release (#2220)", () => {
  it.each([
    ["criticalSuccess", []],
    ["success", [3]],
    ["failure", [7]],
    ["criticalFailure", [15]],
  ])("a 30 ft fall (damage 15), occupant %s: occupant takes %j, faller still takes 15 and is Prone", async (save, expected) => {
    const { roc, pc, gob, combat } = await drop({ save });
    await releaseGrab(combat, roc);
    expect(gob.actor.saves.reflex.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 15 } }));
    expect(hurt(gob)).toEqual(expected);
    expect(prone(gob)).toBe(false);
    expect(hurt(pc)).toEqual([15]);
    expect(prone(pc)).toBe(true);
  });

  it("the carrier's defeat path (clearGrabsInvolving) lands on the occupant too", async () => {
    const { gob, combat } = await drop({ save: "criticalFailure" });
    await clearGrabsInvolving(combat, "roc");
    expect(hurt(gob)).toEqual([15]);
  });

  it("a landing damage that drops the occupant to 0 defeats it", async () => {
    const { roc, gob, combat } = await drop({ save: "criticalFailure" });
    gob.actor.system.attributes.hp.value = 10;
    await releaseGrab(combat, roc);
    expect(gob.toggleDefeated).toHaveBeenCalled();
  });

  it("over water the occupant is hurt by the reduced fall (30 ft: 5, success quarter: 1)", async () => {
    const water = { behaviors: { contents: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }] }, testPoint: () => true };
    const { roc, pc, gob, combat } = await drop({ save: "success", regions: [water] });
    await releaseGrab(combat, roc);
    expect(hurt(pc)).toEqual([5]);
    expect(hurt(gob)).toEqual([1]);
  });

  it("an occupant 10 ft above is not landed on; no save is rolled", async () => {
    const { roc, gob, combat } = await drop({ save: "failure", occupantElevation: 10 });
    await releaseGrab(combat, roc);
    expect(gob.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(hurt(gob)).toEqual([]);
  });

  it("an occupant with no Reflex save is a GM resolve-by-hand note; the faller is still hurt and the release stands", async () => {
    const { roc, pc, gob, combat } = await drop({ save: null });
    await releaseGrab(combat, roc);
    expect(hurt(gob)).toEqual([]);
    expect(hurt(pc)).toEqual([15]);
    expect(notes()).toContain("gob is landed on by pc");
    expect(notes()).toContain("resolve by hand");
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
  });

  it("WIRING: with the landing applier unregistered (the mutation) the occupant is never saved or hurt", async () => {
    const { roc, gob, combat } = await drop({ save: "criticalFailure" });
    setCarryLandingApplier(null);
    await releaseGrab(combat, roc);
    expect(hurt(gob)).toEqual([]);
    expect(notes()).toContain("resolve by hand");
  });

  it("registerCarryFallApplier registers the landing applier (source pin)", () => {
    const src = readCombatSource();
    const body = src.slice(src.indexOf("export function registerCarryFallApplier"));
    expect(body.slice(0, body.indexOf("\n}\n"))).toContain("setCarryLandingApplier(");
  });
});
