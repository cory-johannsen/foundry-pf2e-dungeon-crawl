// tests/dungeon-combat-carry-fall.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { registerCarryFallApplier, applyFallToCombatant } from "../scripts/dungeon-combat.mjs";
import {
  recordGrab,
  releaseGrab,
  clearGrabsInvolving,
  setGrabCarry,
  handleGrabConditionRemoved,
  setCarryFallApplier,
} from "../scripts/dungeon-strike-riders.mjs";

// #1868: the real fall applier (damage, defeat, Prone) registered into the riders module, driven
// through the real release paths of a carry.

function makeCombatant(id, { type = "npc", hp = 40, elevation = 0, conditions = [] } = {}) {
  const actor = {
    id: `actor-${id}`,
    type,
    uuid: `Actor.${id}`,
    conditions: conditions.map((slug) => ({ slug })),
    traits: new Set(),
    items: [],
    itemTypes: { weapon: [], action: [], feat: [], effect: [] },
    system: { attributes: { hp: { value: hp, max: hp } }, traits: { value: [], size: { value: "med" } } },
    getFlag: () => undefined,
    isImmuneTo: vi.fn(() => false),
    getCondition: vi.fn(() => null),
    applyDamage: vi.fn(async ({ damage }) => {
      actor.system.attributes.hp.value -= damage.total;
    }),
    increaseCondition: vi.fn(async function (slug) {
      this.conditions = [...this.conditions, { slug }];
    }),
    decreaseCondition: vi.fn(async function (slug) {
      this.conditions = this.conditions.filter((c) => c.slug !== slug);
    }),
  };
  const token = { x: 0, y: 0, width: 1, height: 1, elevation, update: vi.fn(async function (d) { Object.assign(this, d); }) };
  return {
    id,
    name: id,
    isDefeated: false,
    actor,
    token,
    getFlag: () => undefined,
    toggleDefeated: vi.fn(async function () { this.isDefeated = true; }),
  };
}

function makeCombat(combatants) {
  const flags = {};
  const combat = {
    id: "c1",
    round: 1,
    turn: 0,
    combatants,
    turns: combatants,
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    scene: { id: "s", grid: { size: 100, distance: 5 }, regions: [], walls: { contents: [] }, tokens: [], getFlag: () => undefined },
  };
  for (const c of combatants) c.parent = combat;
  return combat;
}

async function carryAt(altitude, { hp = 40, restore = 0, extra = [] } = {}) {
  const roc = makeCombatant("roc", { conditions: ["encumbered"] });
  const pc = makeCombatant("pc", { type: "character", hp, elevation: altitude, conditions: ["grabbed"] });
  const combat = makeCombat([roc, pc, ...extra]);
  await recordGrab(combat, roc, pc, { limb: "Talon" });
  await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: restore, encumberedApplied: true });
  return { roc, pc, combat };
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
  vi.restoreAllMocks();
});

const hurt = (c) => c.actor.applyDamage.mock.calls.map(([a]) => a.damage.total);
const prone = (c) => c.actor.conditions.some((x) => x.slug === "prone");

describe("a carried creature released aloft (#1868)", () => {
  it("Escape (the grab condition removed): 30 ft takes 15 bludgeoning damage and lands Prone", async () => {
    const { pc, combat } = await carryAt(30);
    pc.actor.conditions = []; // Grabbed removed by the Escape
    await handleGrabConditionRemoved({ type: "condition", slug: "grabbed", actor: pc.actor }, { combats: [combat], isGm: true });
    expect(hurt(pc)).toEqual([15]);
    expect(pc.actor.applyDamage.mock.calls[0][0].token).toBe(pc.token);
    expect(prone(pc)).toBe(true);
    expect(pc.token.elevation).toBe(0);
  });

  it("the carrier's defeat applies it", async () => {
    const { pc, combat } = await carryAt(30);
    await clearGrabsInvolving(combat, "roc");
    expect(hurt(pc)).toEqual([15]);
    expect(prone(pc)).toBe(true);
  });

  it("a release at ground level does nothing", async () => {
    const { roc, pc, combat } = await carryAt(0);
    await releaseGrab(combat, roc);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(prone(pc)).toBe(false);
  });

  it("a re-grab of a different creature applies the fall to the old one only", async () => {
    const gob = makeCombatant("gob", { conditions: ["grabbed"] });
    const { roc, pc, combat } = await carryAt(30, { extra: [gob] });
    await recordGrab(combat, roc, gob, { limb: "Talon" });
    expect(hurt(pc)).toEqual([15]);
    expect(gob.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("two captives released in one call: each falls once, to the right creature", async () => {
    const roc = makeCombatant("roc", { conditions: ["encumbered"] });
    const a = makeCombatant("a", { elevation: 20, conditions: ["grabbed"] });
    const b = makeCombatant("b", { elevation: 40, conditions: ["grabbed"] });
    const combat = makeCombat([roc, a, b]);
    await recordGrab(combat, roc, a, { limb: "Talon", single: false });
    await recordGrab(combat, roc, b, { limb: "Talon", single: false });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0 }, { targetId: "a" });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0 }, { targetId: "b" });
    await releaseGrab(combat, roc);
    expect(hurt(a)).toEqual([10]);
    expect(hurt(b)).toEqual([20]);
    expect(prone(a) && prone(b)).toBe(true);
  });

  it("a fall that reduces the captive to 0 HP defeats it and the carrier still loses Encumbered", async () => {
    const npc = makeCombatant("gob", { hp: 10, elevation: 30, conditions: ["grabbed"] });
    const roc = makeCombatant("roc", { conditions: ["encumbered"] });
    const combat = makeCombat([roc, npc]);
    await recordGrab(combat, roc, npc, { limb: "Talon" });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    await releaseGrab(combat, roc);
    expect(hurt(npc)).toEqual([15]);
    expect(npc.toggleDefeated).toHaveBeenCalled();
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
  });

  it("a failing damage application is noted to the GM and the release still completes", async () => {
    const { roc, pc, combat } = await carryAt(30);
    pc.actor.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    await releaseGrab(combat, roc);
    expect(pc.token.elevation).toBe(0);
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
    const notes = globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content).join("");
    expect(notes).toContain("resolve by hand");
  });

  it("with no applier registered (fresh module state) only the note is written", async () => {
    setCarryFallApplier(null);
    const { roc, pc, combat } = await carryAt(30);
    await releaseGrab(combat, roc);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content).join("")).toContain("resolve by hand");
  });
});

describe("applyFallToCombatant (#1868, shared with #1104's forced-move falls)", () => {
  it("rolls the damage, applies it to the token and adds Prone only when the fall says so", async () => {
    const t = makeCombatant("t", { type: "character" });
    await applyFallToCombatant(null, t, { damage: 7, damageType: "bludgeoning", prone: true });
    expect(hurt(t)).toEqual([7]);
    expect(prone(t)).toBe(true);
    const u = makeCombatant("u", { type: "character" });
    await applyFallToCombatant(null, u, { damage: 7, damageType: "bludgeoning", prone: false });
    expect(prone(u)).toBe(false);
  });
});
