// tests/npc-impale.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  applyAgentDecision,
  computeNpcMoveEntries,
  strideByPosture,
  attemptEscapeFromGrab,
  grabHolding,
  impaleActionDescriptor,
} from "../scripts/dungeon-combat.mjs";
import {
  recordGrab,
  grabEntriesOf,
  grabRecordOf,
  isImpaled,
  carrierHasImpaled,
  clearGrabsInvolving,
  handleGrabConditionRemoved,
} from "../scripts/dungeon-strike-riders.mjs";
import { releaseExpiredGrab } from "../scripts/npc-move-trailing.mjs";
import { setCarryTable, validateCarryTable, carryAllowance } from "../scripts/npc-carry.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1863: Impaling Charge (horned dragons, Athervox, Cuetzmonquali) on the
// real pf2e 8.7.2 item text. A hit impales: Grabbed, carried by every later
// Stride, held without the carrier's actions, no second creature impaled.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const realItem = (name, actor, id = "ab1") => {
  const f = fixture.entries.find((e) => e.name === name && e.actors.includes(actor));
  return {
    id, name, slug: null, type: "action",
    system: { actionType: { value: f.item.system.actionType.value }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: f.item.system.description.value } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
};
const ROWS = [["Horned Dragon (Young)", "dragon"], ["Athervox", "Athervox"], ["Cuetzmonquali", "Cuetzmonquali"]];
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

/** A combatant whose condition list really changes. */
function live(c, { conditions = [], size = "med" } = {}) {
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.actor.system.traits.size.value = size;
  c.token.elevation = 0;
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

function strikeWith(slug, outcome) {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  }
  return strike;
}

/** The carrier (west) with `item` and a horn Strike, a target `gob` 6 squares east. */
function board({ actorName = "Horned Dragon (Young)", outcome = "success", gobConditions = [], gobSize = "med", gobAt = 6 } = {}) {
  const item = realItem("Impaling Charge", actorName);
  const horn = strikeWith("horn", outcome);
  const mover = live(makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: [horn], speed: 30 }), { size: "lg" });
  mover.actor.items = [item];
  const gob = live(makeCombatant({ id: "gob", gx: gobAt, gy: 1, disposition: 1 }), { conditions: gobConditions, size: gobSize });
  const combat = makeCombat(mover, [gob], { picks: [{ type: "npcMove", slug: "impaling-charge", targetId: "gob" }], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, gob];
  combat.combatants = Object.assign([mover, gob], { get: (id) => [mover, gob].find((c) => c.id === id) });
  return { combat, mover, gob, item, horn };
}
const use = (combat) => applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

describe("the impaled grab record", () => {
  const pair = () => {
    const carrier = live(makeCombatant({ id: "c", gx: 1, gy: 1, disposition: -1 }));
    const pc = live(makeCombatant({ id: "pc", gx: 0, gy: 1, disposition: 1 }), { conditions: ["grabbed"] });
    const combat = makeCombat(carrier, [pc], { picks: [] });
    combat.combatants = Object.assign([carrier, pc], { get: (id) => [carrier, pc].find((x) => x.id === id) });
    return { carrier, pc, combat };
  };

  it("stores impaled and the Escape DC with no expiry, and the carrier's turn start never releases it", async () => {
    const { carrier, pc, combat } = pair();
    await recordGrab(combat, carrier, pc, { limb: "horn", impaled: true, escapeDc: 40, single: false });
    const record = grabRecordOf(combat, "c");
    expect(record).toMatchObject({ targetId: "pc", impaled: true, escapeDc: 40 });
    expect(record.expiresOnGrabberTurn).toBeUndefined();
    expect(isImpaled(record)).toBe(true);
    combat.round = 5;
    expect(await releaseExpiredGrab(combat, carrier, { grabRecordOf, grabEntriesOf, releaseGrab: vi.fn(async () => true) })).toBe(false);
    expect(grabRecordOf(combat, "c")).toMatchObject({ impaled: true });
  });

  it("an impaled grab with no Escape DC stores none (the carrier's Athletics DC applies)", async () => {
    const { carrier, pc, combat } = pair();
    await recordGrab(combat, carrier, pc, { limb: "horn", impaled: true, escapeDc: null, single: false });
    const record = grabRecordOf(combat, "c");
    expect(record.impaled).toBe(true);
    expect("escapeDc" in record).toBe(false);
  });

  it("a re-record of the same target keeps impaled and the DC", async () => {
    const { carrier, pc, combat } = pair();
    await recordGrab(combat, carrier, pc, { limb: "horn", impaled: true, escapeDc: 40, single: false });
    await recordGrab(combat, carrier, pc, { limb: "claw" });
    expect(grabRecordOf(combat, "c")).toMatchObject({ impaled: true, escapeDc: 40 });
  });

  it("carrierHasImpaled: true only for an impaled, live record; a plain grab and a timed (#1038) grab are false", async () => {
    const { carrier, pc, combat } = pair();
    await recordGrab(combat, carrier, pc, { limb: "jaws" });
    expect(carrierHasImpaled(combat, "c")).toBe(false);
    await recordGrab(combat, carrier, pc, { limb: "tusk", expiresOnGrabberTurn: true, escapeDc: 20 });
    expect(carrierHasImpaled(combat, "c")).toBe(false);
    await recordGrab(combat, carrier, pc, { limb: "horn", impaled: true, single: false });
    expect(carrierHasImpaled(combat, "c")).toBe(true);
    expect(isImpaled(null)).toBe(false);
    // A stale record (the captive lost its grab condition) never blocks a new impale.
    pc.actor.conditions = [];
    expect(carrierHasImpaled(combat, "c")).toBe(false);
    expect(carrierHasImpaled(combat, "nobody")).toBe(false);
  });

  it("is cleared with the captive's defeat and when its Grabbed condition leaves", async () => {
    const { carrier, pc, combat } = pair();
    await recordGrab(combat, carrier, pc, { limb: "horn", impaled: true, single: false });
    await clearGrabsInvolving(combat, "pc");
    expect(grabRecordOf(combat, "c")).toBeNull();
    await recordGrab(combat, carrier, pc, { limb: "horn", impaled: true, single: false });
    pc.actor.conditions = [];
    await handleGrabConditionRemoved({ type: "condition", slug: "grabbed", actor: pc.actor }, { combats: [combat], isGm: true });
    expect(grabRecordOf(combat, "c")).toBeNull();
  });
});

describe("impaleActionDescriptor", () => {
  it.each(ROWS)("is offered for %s's real text while nothing is impaled", (actorName) => {
    const { combat, mover, item } = board({ actorName });
    const d = impaleActionDescriptor(combat, mover, item);
    expect(d).toBeTruthy();
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({ kind: "move", modes: ["land"], strike: { limbs: ["horn"], timing: "end" } });
    const expectedDc = actorName === "Cuetzmonquali" ? 40 : null;
    expect(d.plan.grabOnHit).toMatchObject({ impaled: true, escapeDc: expectedDc, untilNextTurn: false, criticalRestrainedRounds: actorName === "Cuetzmonquali" ? 1 : null });
  });

  it("is null with a creature already impaled, but not with a plain grab", async () => {
    const { combat, mover, gob, item } = board();
    await recordGrab(combat, mover, gob, { limb: "claw" });
    gob.actor.conditions = [{ slug: "grabbed" }];
    expect(impaleActionDescriptor(combat, mover, item)).toBeTruthy();
    await recordGrab(combat, mover, gob, { limb: "horn", impaled: true, single: false });
    expect(impaleActionDescriptor(combat, mover, item)).toBeNull();
  });

  it("is null on a drifted text, another ability and a non-action", () => {
    const { combat, mover, item } = board();
    const drifted = { ...item, system: { ...item.system, description: { value: item.system.description.value.replace("horn Strike", "tail Strike") } } };
    expect(impaleActionDescriptor(combat, mover, drifted)).toBeNull();
    expect(impaleActionDescriptor(combat, mover, { ...item, name: "Gore" })).toBeNull();
    expect(impaleActionDescriptor(combat, mover, { ...item, system: { ...item.system, actionType: { value: "passive" } } })).toBeNull();
    expect(impaleActionDescriptor(combat, mover, null)).toBeNull();
  });

  it("is listed by computeNpcMoveEntries, and dropped once a creature is impaled", async () => {
    const { combat, mover, gob } = board();
    expect(computeNpcMoveEntries(combat, mover, [gob], 3).map((e) => e.name)).toContain("Impaling Charge");
    await recordGrab(combat, mover, gob, { limb: "horn", impaled: true, single: false });
    gob.actor.conditions = [{ slug: "grabbed" }];
    expect(computeNpcMoveEntries(combat, mover, [gob], 3).map((e) => e.name)).not.toContain("Impaling Charge");
  });
});

describe("Impaling Charge executed", () => {
  it.each(ROWS)("%s: a hit Strides, Strikes and leaves the target Grabbed and impaled, with no expiry", async (actorName) => {
    const { combat, mover, gob, horn } = board({ actorName, outcome: "success" });
    await use(combat);
    expect(horn.variants[0].roll).toHaveBeenCalled();
    expect(cellOf(mover).gx).toBeGreaterThan(0);
    expect(gob.actor.conditions.map((c) => c.slug)).toEqual(["grabbed"]);
    const record = grabRecordOf(combat, "npc");
    expect(record).toMatchObject({ targetId: "gob", impaled: true });
    expect(record.expiresOnGrabberTurn).toBeUndefined();
    expect(record.escapeDc).toBe(actorName === "Cuetzmonquali" ? 40 : undefined);
  });

  it("a miss leaves no record and no condition", async () => {
    const { combat, gob } = board({ outcome: "failure" });
    await use(combat);
    expect(grabRecordOf(combat, "npc")).toBeNull();
    expect(gob.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("a critical hit by Cuetzmonquali also makes the creature Restrained for 1 round; a dragon's does not", async () => {
    const cue = board({ actorName: "Cuetzmonquali", outcome: "criticalSuccess" });
    await use(cue.combat);
    expect(cue.gob.actor.conditions.map((c) => c.slug).sort()).toEqual(["grabbed", "restrained"]);
    const expiries = (cue.combat.getFlag("pf2e-dungeon-crawl", "npcAbilityExpiry") ?? []).filter((e) => e.conditionSlug === "restrained");
    expect(expiries).toHaveLength(1);
    expect(expiries[0].expiresAtWorldTime).toBe(globalThis.game.time.worldTime + 6);
    expect(grabRecordOf(cue.combat, "npc")).toMatchObject({ impaled: true, escapeDc: 40 });

    const dragon = board({ outcome: "criticalSuccess" });
    await use(dragon.combat);
    expect(dragon.gob.actor.conditions.map((c) => c.slug)).toEqual(["grabbed"]);
  });

  it("a plain hit by Cuetzmonquali is not Restrained", async () => {
    const { combat, gob } = board({ actorName: "Cuetzmonquali", outcome: "success" });
    await use(combat);
    expect(gob.actor.conditions.map((c) => c.slug)).toEqual(["grabbed"]);
  });

  it("a target immune to Grabbed (the condition never lands) leaves no half record and does not throw", async () => {
    const { combat, gob } = board();
    gob.actor.increaseCondition = vi.fn(async () => {});
    await expect(use(combat)).resolves.not.toThrow();
    expect(grabRecordOf(combat, "npc")).toBeNull();
  });

  it("a target whose actor throws on the condition leaves no record", async () => {
    const { combat, gob } = board();
    gob.actor.increaseCondition = vi.fn(async () => { throw new Error("boom"); });
    await expect(use(combat)).resolves.not.toThrow();
    expect(grabRecordOf(combat, "npc")).toBeNull();
  });
});

describe("the impaled creature stays held and is carried", () => {
  async function impaled(actorName = "Horned Dragon (Young)") {
    const b = board({ actorName, outcome: "success", gobAt: 3 });
    await use(b.combat);
    // A far second creature to Stride toward.
    const far = live(makeCombatant({ id: "far", gx: 16, gy: 1, disposition: 1 }));
    b.combat.combatants.push(far);
    b.combat.turns.push(far);
    return { ...b, far };
  }

  it("a later plain Stride keeps the record and the captive follows the carrier", async () => {
    const { combat, mover, gob, far } = await impaled();
    const before = cellOf(mover);
    expect(await strideByPosture(combat, mover, "approach", far)).toBe("moved");
    expect(cellOf(mover).gx).toBeGreaterThan(before.gx);
    expect(grabRecordOf(combat, "npc")).toMatchObject({ targetId: "gob", impaled: true, carry: { mode: "stride" } });
    expect(Math.max(Math.abs(cellOf(gob).gx - cellOf(mover).gx), Math.abs(cellOf(gob).gy - cellOf(mover).gy))).toBe(1);
    expect(gob.actor.conditions.map((c) => c.slug)).toContain("grabbed");
  });

  it("a plain (non-impaled) grab by the same carrier is still released by a Stride", async () => {
    const b = board({ gobConditions: ["grabbed"], gobAt: 3 });
    await recordGrab(b.combat, b.mover, b.gob, { limb: "claw" });
    const far = live(makeCombatant({ id: "far", gx: 16, gy: 1, disposition: 1 }));
    b.combat.combatants.push(far);
    await strideByPosture(b.combat, b.mover, "approach", far);
    expect(grabRecordOf(b.combat, "npc")).toBeNull();
  });

  it("the row permits only an impaled record (carryAllowance)", async () => {
    const { mover, gob } = board({ gobConditions: ["grabbed"] });
    const base = { actor: mover.actor, targetActor: gob.actor, mode: "stride", table: TABLE };
    expect(carryAllowance({ ...base, grabRecord: { targetId: "gob" } }).carry).toBe(false);
    expect(carryAllowance({ ...base, grabRecord: { targetId: "gob", impaled: true } })).toMatchObject({ carry: true, speedFraction: 1 });
  });

  it("while Restrained by a critical hit, Cuetzmonquali still carries the creature", async () => {
    const { mover, gob } = board({ actorName: "Cuetzmonquali", gobConditions: ["grabbed", "restrained"] });
    expect(carryAllowance({ actor: mover.actor, targetActor: gob.actor, mode: "stride", table: TABLE, grabRecord: { targetId: "gob", impaled: true } }).carry).toBe(true);
  });

  it("Escape: Cuetzmonquali's record sets DC 40, the dragon's none so the carrier's Athletics DC applies", async () => {
    for (const [actorName, expected] of [["Cuetzmonquali", 40], ["Horned Dragon (Young)", 33]]) {
      const { combat, mover, gob } = board({ actorName, outcome: "success" });
      mover.actor.skills = { athletics: { dc: { value: 33 } } };
      mover.actor.getStatistic = () => ({ dc: { value: 33 } });
      await use(combat);
      gob.actor.skills = { athletics: { mod: 5 } };
      const seen = [];
      const res = await attemptEscapeFromGrab(combat, gob, grabHolding(combat, gob, "npc"), {
        rollSkill: async (_a, _slug, dc) => { seen.push(dc); return "failure"; },
      });
      expect(seen, actorName).toEqual([expected]);
      expect(res.freed).toBe(false);
    }
  });

  it("the carrier's defeat clears the impale", async () => {
    const { combat, gob } = await impaled();
    await clearGrabsInvolving(combat, "npc");
    expect(grabRecordOf(combat, "npc")).toBeNull();
    void gob;
  });
});
