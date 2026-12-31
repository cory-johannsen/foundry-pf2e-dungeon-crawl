import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { creaturesBySegment } from "../scripts/troop-area-fanout.mjs";
import { troopTokens, segmentViewOf } from "../scripts/troop-segments.mjs";
import { trickShotBurstVictims } from "../scripts/trick-shot.mjs";
import { executeReloadCompositionFeat } from "../scripts/reload-composition-feats.mjs";
import { explodeFirearm } from "../scripts/combat-strike-reactions.mjs";
import "../scripts/dungeon-combat.mjs"; // registers the combat seams the shared damage-and-save body calls
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";

// #4431 item 9: the player feat explosions (Spinning Crush, Scatter Blast, Trick Shot) test every segment token of a troop, and each reached segment saves by itself
// (Troop Defenses, NPC Core p. 231). LIVE SHAPE: a troop is ONE combatant (`token` = the lead), CombatantPF2e#tokens = [lead, lead, other], and the segments'
// synthetic actors SHARE the base actor's id (worker-1's #4448 finding), so everything here keys on the segment TOKEN id, never the actor id.
const G = 100;
const cell = (gx, gy) => ({ x: gx * G, y: gy * G, width: 1, height: 1 });

function makeTroop({ id = "troop", lead, other }) {
  const seg = (tid, [gx, gy]) => ({ id: tid, ...cell(gx, gy), actor: { id: "base-actor", type: "npc", system: { traits: { value: ["troop"] }, attributes: { hp: { value: 50, max: 50 } } } } });
  const t1 = seg("t1", lead);
  const t2 = seg("t2", other);
  const c = { id, name: id, isDefeated: false, actor: t1.actor, token: t1 };
  Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
  return c;
}
const tokenIds = (list) => list.map((c) => c.token.id);

describe("creaturesBySegment", () => {
  const troop = makeTroop({ lead: [20, 20], other: [1, 1] });
  const plain = { id: "gob", token: { id: "tg", ...cell(2, 2) }, actor: { id: "gob" } };
  const near = (token) => token.x < 5 * G;
  it("a troop gives a segment view per reached token (the far lead is not), a plain creature itself, in list order", () => {
    const got = creaturesBySegment([troop, plain], troopTokens, segmentViewOf, near);
    expect(tokenIds(got)).toEqual(["t2", "tg"]);
    expect(got[0].id).toBe("troop");
    expect(got[1]).toBe(plain);
  });
  it("a plain creature the area does not reach is left out", () => {
    const far = { id: "far", token: { id: "tf", ...cell(30, 30) }, actor: { id: "far" } };
    expect(creaturesBySegment([far, plain], troopTokens, segmentViewOf, near)).toEqual([plain]);
  });
  it("both segments reached: two entries; none reached: nothing; the shared actor id never merges segments", () => {
    const both = makeTroop({ lead: [1, 3], other: [1, 1] });
    expect(tokenIds(creaturesBySegment([both], troopTokens, segmentViewOf, near)).sort()).toEqual(["t1", "t2"]);
    expect(creaturesBySegment([troop], troopTokens, segmentViewOf, () => false)).toEqual([]);
    expect(creaturesBySegment(null, troopTokens, segmentViewOf, near)).toEqual([]);
  });
});

describe("Trick Shot's burst reaches each segment (#4431)", () => {
  const core = { pf2eDistanceFeet: (a, b, size, feet) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / size * feet, REACH_EPSILON: 1e-6, hasLineOfSight: () => true };
  const combat = (list) => ({ scene: { grid: { size: G, distance: 5 } }, combatants: list });
  const object = { token: cell(5, 5) };
  it("only a NON-lead segment within 10 feet: that segment is the victim, as its own view", () => {
    const t = makeTroop({ lead: [30, 30], other: [6, 5] });
    const victims = trickShotBurstVictims(combat([t]), object, core);
    expect(tokenIds(victims)).toEqual(["t2"]);
  });
  it("line of effect is read per segment token (one segment behind a wall is not reached)", () => {
    const t = makeTroop({ lead: [6, 5], other: [4, 5] });
    const los = { ...core, hasLineOfSight: (_c, _from, token) => token.id !== "t1" };
    expect(tokenIds(trickShotBurstVictims(combat([t]), object, los))).toEqual(["t2"]);
  });
  it("a plain creature is the plain combatant", () => {
    const gob = makeCombatant({ id: "gob", gx: 6, gy: 5, disposition: 1 });
    expect(trickShotBurstVictims(combat([gob]), object, core)).toEqual([gob]);
  });
});

describe("Spinning Crush saves per adjacent segment (#4431)", () => {
  const weapon = { id: "w1", name: "Hand Cannon", type: "weapon", system: { group: "firearm", runes: {}, usage: { value: "held-in-one-hand" }, ammo: { capacity: 1 }, equipped: { carryType: "held", handsHeld: 1 } }, subitems: [{ type: "ammo", quantity: 1 }] };
  const shooter = (gx, gy) => {
    const c = makeCombatant({ id: "me", gx, gy, disposition: -1 });
    c.actor.itemTypes.weapon = [weapon];
    c.actor.system.abilities = { str: { mod: 2 } };
    return c;
  };
  const run = async (me, others) => {
    const rollSharedDamageAndSaves = vi.fn(async () => ({ results: [], lines: [] }));
    const core = { classDcOf: () => 20, chebyshevSquares: (a, b, size) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / size, spendFirearmRound: vi.fn(async () => true), rollSharedDamageAndSaves, pushTokenAway: vi.fn(async () => {}) };
    const combat = { scene: { grid: { size: G, distance: 5 } }, combatants: [me, ...others] };
    await executeReloadCompositionFeat(combat, me, { weaponId: "w1" }, { feat: { kind: "spinningCrush" }, item: { name: "Spinning Crush" } }, core);
    return rollSharedDamageAndSaves.mock.calls[0]?.[2] ?? null;
  };
  beforeEach(() => installGlobals());
  it("only a NON-lead segment adjacent: it is the one victim (the lead is far away); both adjacent: two", async () => {
    const me = shooter(5, 5);
    expect(tokenIds(await run(me, [makeTroop({ lead: [30, 30], other: [6, 5] })]))).toEqual(["t2"]);
    expect(tokenIds(await run(me, [makeTroop({ lead: [4, 5], other: [6, 5] })])).sort()).toEqual(["t1", "t2"]);
  });
  it("nothing adjacent: the feat is not performed and no round is spent; a plain creature is the plain combatant", async () => {
    const me = shooter(5, 5);
    expect(await run(me, [makeTroop({ lead: [30, 30], other: [20, 20] })])).toBeNull();
    const gob = makeCombatant({ id: "gob", gx: 6, gy: 5, disposition: 1 });
    expect(await run(me, [gob])).toEqual([gob]);
  });
});

describe("Scatter Blast's explosion saves per segment within 20 feet (#4431)", () => {
  const DEG = ["criticalFailure", "failure", "success", "criticalSuccess"];
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(f) { this.formula = f; this.total = 10; }
      async evaluate() { return this; }
      async alter(m) { const r = new DamageRoll(`${this.formula}x${m}`); r.total = 10 * m; return r; }
      toMessage = vi.fn(async () => {});
    }];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
  });
  const saving = (actor, outcome) => {
    actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); return { degreeOfSuccess: DEG.indexOf(outcome) }; }) } };
    actor.applyDamage = vi.fn(async () => {});
  };
  const fire = async (others) => {
    const me = makeCombatant({ id: "me", gx: 5, gy: 5, disposition: -1 });
    const weapon = { id: "w1", name: "Blunderbuss", type: "weapon", system: { hp: { value: 10, max: 10 } }, update: vi.fn(async () => {}) };
    me.actor.system.actions = [{ type: "strike", item: { id: "w1" }, damage: async () => "1d6 bludgeoning" }];
    me.actor.system.proficiencies = { classDCs: {} };
    saving(me.actor, "success"); // the shooter is in its own explosion ("creatures within 20 feet")
    for (const o of others) for (const a of new Set([o.actor, ...Array.from(o.tokens ?? []).map((t) => t.actor)])) saving(a, "failure");
    const combat = { scene: { grid: { size: G, distance: 5 } }, combatants: [me, ...others], getFlag: () => undefined };
    const out = await explodeFirearm(combat, me, weapon);
    return { out, combat };
  };
  it("a NON-lead segment within 20 feet and the lead far away: one explosion save, on that segment's token", async () => {
    const t = makeTroop({ lead: [40, 40], other: [7, 5] });
    const { out } = await fire([t]);
    const saved = out.results.map((r) => r.target?.token?.id ?? r.targetId);
    expect(saved).toContain("t2");
    expect(saved).not.toContain("t1");
    expect(saved).toHaveLength(2); // the shooter and the one segment
  });
  it("source pin: the victims are the segment-aware list", () => {
    const src = readFileSync("scripts/combat-strike-reactions.mjs", "utf8");
    expect(src).toContain("const victims = creaturesBySegment(\n    combat.combatants.filter((c) => c.token && !c.isDefeated), troopTokens, segmentViewOf,");
  });
});
