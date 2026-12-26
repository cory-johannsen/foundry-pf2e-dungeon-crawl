// tests/npc-carry-move.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  strideByPosture,
  applyAgentDecision,
  getPendingAgentTurn,
  computeNpcMoveEntries,
  beginCarryOrRelease,
  finishCarry,
} from "../scripts/dungeon-combat.mjs";
import { recordGrab, clearGrab, grabRecordOf, setGrabCarry, resolveGrabRider, postStrikeRiderReminder } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable, carryForbidsFly } from "../scripts/npc-carry.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1385 Task 3: a grab survives its carrier's own move when the reviewed
// carry table allows it, and the carried token comes along. Ability texts
// are the real pf2e 8.7.2 items from the sweep fixture.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const realItem = (name, actor) => {
  const f = fixture.entries.find((e) => e.name === name && e.actors.includes(actor));
  return { type: "action", name, system: { description: { value: f.item.system.description.value } } };
};
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/** A combatant on the board: elevation tracked on the token, conditions mutable. */
function mk({ id, gx, gy, disposition, speeds = { land: 30 }, size = "med", type = "npc", items = [], conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type, speed: speeds.land ?? 0 });
  for (const [mode, value] of Object.entries(speeds)) c.actor.system.movement.speeds[mode] = { value };
  c.actor.system.traits.size.value = size;
  c.actor.items = items;
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.increaseCondition = vi.fn(async function (slug) {
    this.conditions = [...this.conditions, { slug }];
  });
  c.actor.decreaseCondition = vi.fn(async function (slug) {
    this.conditions = this.conditions.filter((x) => x.slug !== slug);
  });
  return c;
}

/** A carrier at (1,1) holding `pc` (west of it) Grabbed; `gob` is far east. */
async function board({ item, carrierSpeeds, captive = {}, extra = [], width = 24, abilities = [] }) {
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, speeds: carrierSpeeds ?? { land: 30 }, items: item ? [item] : [] });
  carrier.actor.itemTypes.action = abilities;
  const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character", conditions: ["grabbed"], ...captive });
  const gob = mk({ id: "gob", gx: width - 2, gy: 1, disposition: 1 });
  const others = [pc, gob, ...extra];
  const combat = makeCombat(carrier, others, { picks: [], width });
  combat.turns = [carrier, ...others];
  combat.combatants = Object.assign([carrier, ...others], { get: (id) => [carrier, ...others].find((c) => c.id === id) });
  combat.round = 1;
  await recordGrab(combat, carrier, pc, { limb: "jaws" });
  return { combat, carrier, pc, gob };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

const PREDATORY = () => realItem("Predatory Grab", "Jungle Drake");

describe("strideByPosture keeps a permitted grab and brings the creature along", () => {
  it("Predatory Grab: the record survives a Stride and the captive ends adjacent to the carrier", async () => {
    const { combat, carrier, pc, gob } = await board({ item: PREDATORY() });
    expect(await strideByPosture(combat, carrier, "approach", gob)).toBe("moved");
    expect(cellOf(carrier).gx).toBeGreaterThan(3);
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc", carry: { mode: "stride", restoreElevation: 0, encumberedApplied: false } });
    expect(cheb(cellOf(pc), cellOf(carrier))).toBe(1);
    expect(pc.token.move).toHaveBeenCalledWith(expect.objectContaining({ x: pc.token.x, y: pc.token.y, action: "displace" }), { pf2edcScripted: true });
    expect(pc.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(pc.actor.conditions.map((c) => c.slug)).toContain("grabbed");
  });

  it("a creature with no carry ability still releases the grab when it moves (unchanged)", async () => {
    const { combat, carrier, pc, gob } = await board({ item: null });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(pc.actor.decreaseCondition).toHaveBeenCalledWith("grabbed", { forceRemove: true });
    expect(cellOf(pc)).toEqual({ gx: 0, gy: 1 });
  });

  it("a captive over the entry's size limit releases (Giant Worker Ant, Large or smaller)", async () => {
    const { combat, carrier, pc, gob } = await board({ item: realItem("Haul Away", "Giant Worker Ant"), captive: { size: "huge" } });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(pc.actor.conditions.map((c) => c.slug)).not.toContain("grabbed");
  });

  it("a Restrained captive is not carried by an entry that lists only Grabbed", async () => {
    const { combat, carrier, pc, gob } = await board({ item: PREDATORY(), captive: { conditions: ["restrained"] } });
    pc.actor.conditions = [{ slug: "grabbed" }, { slug: "restrained" }];
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabRecordOf(combat, "carrier")).toBeNull();
  });

  it("a swim move by a creature whose entry does not list swim releases (Haul Away is Stride only)", async () => {
    const { combat, carrier, gob } = await board({ item: realItem("Haul Away", "Giant Worker Ant"), carrierSpeeds: { land: 30, swim: 30 } });
    await strideByPosture(combat, carrier, "approach", gob, { mode: "swim" });
    expect(grabRecordOf(combat, "carrier")).toBeNull();
  });

  it("a swim move by a non-carrier releases the grab as today", async () => {
    const { combat, carrier, gob } = await board({ item: null, carrierSpeeds: { land: 30, swim: 30 } });
    await strideByPosture(combat, carrier, "approach", gob, { mode: "swim" });
    expect(grabRecordOf(combat, "carrier")).toBeNull();
  });
  it("a move that goes nowhere (no steps) leaves the record alone", async () => {
    const { combat, carrier, pc } = await board({ item: PREDATORY() });
    await strideByPosture(combat, carrier, "approach", pc);
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc" });
  });
});

describe("Speed fraction", () => {
  it("Roc Carry: a fly move is capped at half Speed (planned and executed)", async () => {
    const { combat, carrier, pc, gob } = await board({ item: realItem("Carry", "Roc"), carrierSpeeds: { land: 20, fly: 60 }, captive: { size: "med" }, width: 30 });
    expect(await strideByPosture(combat, carrier, "approach", gob, { mode: "fly" })).toBe("moved");
    // 60 ft = 12 squares; half = 6.
    expect(cellOf(carrier).gx).toBe(1 + 6);
    expect(carrier.token.elevation).toBe(10);
    expect(pc.token.elevation).toBe(10);
    expect(grabRecordOf(combat, "carrier").carry).toMatchObject({ mode: "fly", restoreElevation: 0 });
    // The same roc with no captive flies the full 12 squares.
    const lone = mk({ id: "lone", gx: 1, gy: 1, disposition: -1, speeds: { land: 20, fly: 60 }, items: [realItem("Carry", "Roc")] });
    const gob2 = mk({ id: "g2", gx: 28, gy: 1, disposition: 1 });
    const c2 = makeCombat(lone, [gob2], { picks: [], width: 30 });
    c2.combatants = Object.assign([lone, gob2], { get: (id) => [lone, gob2].find((c) => c.id === id) });
    await strideByPosture(c2, lone, "approach", gob2, { mode: "fly" });
    expect(cellOf(lone).gx).toBe(1 + 12);
  });

  it("beginCarryOrRelease returns floor(speedSquares x speedFraction) and keeps the record", async () => {
    const { combat, carrier } = await board({ item: realItem("Carry", "Roc"), carrierSpeeds: { land: 20, fly: 60 } });
    const begun = await beginCarryOrRelease(combat, carrier, "fly", { speedSquares: 11 });
    expect(begun).toEqual({ carrying: true, maxSquares: 5 });
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc" });
  });

  it("an entry at full Speed returns no cap", async () => {
    const { combat, carrier } = await board({ item: PREDATORY() });
    expect(await beginCarryOrRelease(combat, carrier, "stride", { speedSquares: 6 })).toEqual({ carrying: true, maxSquares: null });
  });

  it("a non-carrier: releases and reports not carrying", async () => {
    const { combat, carrier, pc } = await board({ item: null });
    expect(await beginCarryOrRelease(combat, carrier, "land", { speedSquares: 6 })).toEqual({ carrying: false, maxSquares: null });
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(pc.actor.decreaseCondition).toHaveBeenCalled();
  });
});

describe("Fly restriction (Predatory Grab)", () => {
  it("carryForbidsFly: only for a flyOnlyIfCarriedCanFly entry and a captive that cannot Fly", () => {
    const drake = { items: [PREDATORY()] };
    expect(carryForbidsFly({ actor: drake, targetActor: { system: { movement: { speeds: {} } } }, table: TABLE })).toBe(true);
    expect(carryForbidsFly({ actor: drake, targetActor: { system: { movement: { speeds: { fly: { value: 20 } } } } }, table: TABLE })).toBe(false);
    expect(carryForbidsFly({ actor: { items: [realItem("Carry", "Roc")] }, targetActor: { system: { movement: { speeds: {} } } }, table: TABLE })).toBe(false);
    expect(carryForbidsFly({ actor: { items: [] }, targetActor: {}, table: TABLE })).toBe(false);
    // #3775: the shared reader: a compendium-shaped captive (no prepared movement.speeds) with a source fly entry can Fly
    const pack = { _source: { system: { attributes: { speed: { value: 25, otherSpeeds: [{ type: "fly", value: 40 }] } } } } };
    expect(carryForbidsFly({ actor: drake, targetActor: pack, table: TABLE })).toBe(false);
  });

  it("a Fly move is not planned for a non-flying captive; a Stride still carries it", async () => {
    const { combat, carrier, pc, gob } = await board({ item: PREDATORY(), carrierSpeeds: { land: 30, fly: 60 } });
    expect(await strideByPosture(combat, carrier, "approach", gob, { mode: "fly" })).toBe("carry-blocked");
    expect(cellOf(carrier)).toEqual({ gx: 1, gy: 1 });
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc" });
    expect(carrier.token.elevation).toBe(0);
    expect(await strideByPosture(combat, carrier, "approach", gob)).toBe("moved");
    expect(cheb(cellOf(pc), cellOf(carrier))).toBe(1);
  });

  it("a flying captive is carried on a Fly move and takes the carrier's elevation", async () => {
    const { combat, carrier, pc, gob } = await board({ item: PREDATORY(), carrierSpeeds: { land: 30, fly: 60 }, captive: { speeds: { land: 25, fly: 30 } } });
    expect(await strideByPosture(combat, carrier, "approach", gob, { mode: "fly" })).toBe("moved");
    expect(grabRecordOf(combat, "carrier").carry).toMatchObject({ mode: "fly" });
    expect(carrier.token.elevation).toBe(10);
    expect(pc.token.elevation).toBe(10);
  });

  it("a later move keeps the ORIGINAL elevation to restore, and landing brings the captive down", async () => {
    const { combat, carrier, pc, gob } = await board({ item: PREDATORY(), carrierSpeeds: { land: 30, fly: 60 }, captive: { speeds: { land: 25, fly: 30 } } });
    await strideByPosture(combat, carrier, "approach", gob, { mode: "fly" });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabRecordOf(combat, "carrier").carry).toMatchObject({ mode: "stride", restoreElevation: 0 });
    expect(carrier.token.elevation).toBe(0);
    expect(pc.token.elevation).toBe(0);
  });
});

describe("Encumbered", () => {
  it("applied once through the native condition, recorded, and not re-applied by a second move", async () => {
    const { combat, carrier, gob } = await board({ item: realItem("Haul Away", "Giant Worker Ant"), captive: { size: "med" }, width: 40 });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(carrier.actor.increaseCondition).toHaveBeenCalledWith("encumbered");
    expect(grabRecordOf(combat, "carrier").carry.encumberedApplied).toBe(true);
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).toHaveBeenCalledTimes(1);
  });

  it("a Small captive does not encumber", async () => {
    const { combat, carrier, gob } = await board({ item: realItem("Haul Away", "Giant Worker Ant"), captive: { size: "sm" } });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).not.toHaveBeenCalled();
    expect(grabRecordOf(combat, "carrier").carry.encumberedApplied).toBe(false);
  });

  it("Encumbered already present before the carry is left in place afterwards", async () => {
    const { combat, carrier, gob } = await board({ item: realItem("Haul Away", "Giant Worker Ant"), captive: { size: "med" } });
    carrier.actor.conditions = [{ slug: "encumbered" }];
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).not.toHaveBeenCalled();
    expect(grabRecordOf(combat, "carrier").carry.encumberedApplied).toBe(false);
    const { releaseGrab } = await import("../scripts/dungeon-strike-riders.mjs");
    await releaseGrab(combat, carrier);
    expect(carrier.actor.decreaseCondition).not.toHaveBeenCalledWith("encumbered", expect.anything());
    expect(carrier.actor.conditions.map((c) => c.slug)).toContain("encumbered");
  });

  it("releasing a carry the module encumbered removes Encumbered", async () => {
    const { combat, carrier, gob } = await board({ item: realItem("Haul Away", "Giant Worker Ant"), captive: { size: "med" } });
    await strideByPosture(combat, carrier, "approach", gob);
    const { releaseGrab } = await import("../scripts/dungeon-strike-riders.mjs");
    await releaseGrab(combat, carrier);
    expect(carrier.actor.conditions.map((c) => c.slug)).not.toContain("encumbered");
  });
});

describe("finishCarry: placement and failure", () => {
  async function carryingBoard() {
    const b = await board({ item: PREDATORY() });
    await setGrabCarry(b.combat, "carrier", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    b.carrier.token.x = 5 * G;
    b.carrier.token.y = 1 * G;
    return b;
  }

  it("places the captive in the first open ring cell nearest the pre-move cell (gy, then gx on ties)", async () => {
    const { combat, carrier, pc } = await carryingBoard();
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(true);
    expect(cellOf(pc)).toEqual({ gx: 4, gy: 0 });
    expect(pc.token.move).toHaveBeenLastCalledWith({ x: 4 * G, y: 0, elevation: 0, action: "displace" }, { pf2edcScripted: true });
  });

  it("skips occupied squares", async () => {
    const blocker = mk({ id: "blk", gx: 4, gy: 0, disposition: 1 });
    const { combat, carrier, pc } = await (async () => {
      const b = await board({ item: PREDATORY(), extra: [blocker] });
      await setGrabCarry(b.combat, "carrier", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
      b.carrier.token.x = 5 * G;
      return b;
    })();
    await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(cellOf(pc)).toEqual({ gx: 4, gy: 1 });
  });

  it("no open adjacent square: the grab is released, the captive stays put, the GM is told", async () => {
    const ring = [];
    for (const [gx, gy] of [[4, 0], [5, 0], [6, 0], [4, 1], [6, 1], [4, 2], [5, 2], [6, 2]]) ring.push(mk({ id: `r${gx}${gy}`, gx, gy, disposition: 1 }));
    const b = await board({ item: PREDATORY(), extra: ring });
    await setGrabCarry(b.combat, "carrier", { mode: "stride", restoreElevation: 0, encumberedApplied: false });
    b.carrier.token.x = 5 * G;
    const out = await finishCarry(b.combat, b.carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(false);
    expect(grabRecordOf(b.combat, "carrier")).toBeNull();
    expect(cellOf(b.pc)).toEqual({ gx: 0, gy: 1 });
    expect(b.pc.actor.decreaseCondition).toHaveBeenCalledWith("grabbed", { forceRemove: true });
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ whisper: ["gm1"], content: expect.stringContaining("no open square") }));
  });

  it("a placement that throws releases the grab and never throws", async () => {
    const { combat, carrier, pc } = await carryingBoard();
    pc.token.move = vi.fn(async () => {
      throw new Error("boom");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(false);
    expect(grabRecordOf(combat, "carrier")).toBeNull();
  });

  it("a defeated carrier: the record is cleared, the captive stays put, its elevation restored", async () => {
    const { combat, carrier, pc } = await carryingBoard();
    await setGrabCarry(combat, "carrier", { mode: "fly", restoreElevation: 0 });
    pc.token.elevation = 10;
    carrier.isDefeated = true;
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(false);
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(cellOf(pc)).toEqual({ gx: 0, gy: 1 });
    expect(pc.token.elevation).toBe(0);
  });

  it("a record without a carry block does nothing", async () => {
    const { combat, carrier, pc } = await board({ item: PREDATORY() });
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(false);
    expect(pc.token.update).not.toHaveBeenCalled();
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc" });
  });
});

describe("two grabbers: only the carrier's own record moves", () => {
  it("the other grabber's record and captive are untouched", async () => {
    const other = mk({ id: "other", gx: 3, gy: 2, disposition: -1 });
    const captive2 = mk({ id: "pc2", gx: 3, gy: 0, disposition: 1, type: "character", conditions: ["grabbed"] });
    const { combat, carrier, gob } = await board({ item: PREDATORY(), extra: [other, captive2] });
    await recordGrab(combat, other, captive2, { limb: "claw" });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabRecordOf(combat, "carrier").carry).toBeTruthy();
    expect(grabRecordOf(combat, "other")).toEqual({ targetId: "pc2", targetActorUuid: "Actor.pc2", limb: "claw", round: 1 });
    expect(cellOf(captive2)).toEqual({ gx: 3, gy: 0 });
    expect(captive2.token.update).not.toHaveBeenCalled();
  });
});

describe("NPC move-ability executor", () => {
  const GALLOP = "<p>The riding horse Strides twice. It has a +10-foot circumstance bonus to its Speed during these Strides.</p>";
  const JAUNT = "<p>The poracha teleports up to 40 feet to a location it can see.</p>";
  const RUSH = "<p>The cave bear Strides and makes a Strike at the end of that movement. During the Stride, it gains a +10-foot circumstance bonus to its Speed.</p>";
  const ability = (id, name, description, cost = 2) => ({
    id, name, slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  });
  async function abilityBoard(abilityItem, opts = {}) {
    const b = await board({ item: PREDATORY(), abilities: [abilityItem], ...opts });
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: abilityItem.name.toLowerCase().replace(/ /g, "-"), targetId: "gob" }];
    return b;
  }

  it("a Stride-based ability keeps the grab and the captive follows", async () => {
    const { combat, carrier, pc } = await abilityBoard(ability("g1", "Gallop", GALLOP));
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "carrier", "npcMove:g1:approach:gob", "r");
    expect(cellOf(carrier).gx).toBeGreaterThan(8);
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc", carry: { mode: "stride" } });
    expect(cheb(cellOf(pc), cellOf(carrier))).toBe(1);
  });

  it("a teleport never carries: the grab releases", async () => {
    const { combat, pc } = await abilityBoard(ability("j1", "Jaunt", JAUNT, 1), { width: 10 });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "carrier", "npcMove:j1:next-to:gob", "r");
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(pc.actor.decreaseCondition).toHaveBeenCalled();
  });

  it("a move that also Strikes (not modeled as a carry) releases as today", async () => {
    const claw = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
    const { combat, carrier, pc } = await abilityBoard(ability("r1", "Rush", RUSH), {});
    carrier.actor.system.actions = [claw];
    carrier.actor.itemTypes.weapon = [];
    combat.combatants.find((c) => c.id === "gob").token.x = 9 * G;
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "carrier", "npcMove:r1:approach:gob", "r");
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(pc.actor.decreaseCondition).toHaveBeenCalled();
  });

  it("the Speed cap shows in the planned entry: a roc's fly ability is half-length while carrying", async () => {
    const FLY = "<p>The roc Flies up to its Speed.</p>";
    const item = ability("f1", "Wing Dash", FLY, 1);
    const roc = await board({ item: realItem("Carry", "Roc"), abilities: [item], carrierSpeeds: { land: 20, fly: 60 } });
    const [entry] = computeNpcMoveEntries(roc.combat, roc.carrier, [roc.gob], 3);
    expect(entry).toMatchObject({ mode: "fly", speedSquares: 6, feet: 30 });
    // A creature with no live grab keeps its whole Speed.
    const free = await board({ item: realItem("Carry", "Roc"), abilities: [item], carrierSpeeds: { land: 20, fly: 60 } });
    const { releaseGrab } = await import("../scripts/dungeon-strike-riders.mjs");
    await releaseGrab(free.combat, free.carrier);
    const [entry2] = computeNpcMoveEntries(free.combat, free.carrier, [free.gob], 3);
    expect(entry2).toMatchObject({ speedSquares: 12, feet: 60 });
  });

  it("a Fly ability is not planned for a Predatory Grab drake with a non-flying captive", async () => {
    const item = ability("f1", "Wing Dash", "<p>The drake Flies up to its Speed.</p>", 1);
    const b = await board({ item: PREDATORY(), abilities: [item], carrierSpeeds: { land: 30, fly: 60 } });
    expect(computeNpcMoveEntries(b.combat, b.carrier, [b.gob], 3)).toEqual([]);
  });
});

describe("Predatory Grab is a grab rider", () => {
  const attacker = (outcome) => ({
    id: "carrier",
    name: "Drake",
    actor: {
      items: [{ type: "action", name: "Predatory Grab", system: { slug: "predatory-grab" } }],
      skills: { athletics: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); } } },
    },
  });
  const strike = { label: "Fangs", item: { type: "melee", slug: "fangs", system: { attackEffects: { value: ["predatory-grab"] } } } };

  it("a hit with a predatory-grab Strike grapples and records the grab on the drake", async () => {
    const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1 });
    pc.actor.saves = { fortitude: { dc: { value: 18 } } };
    const drake = attacker("success");
    const combat = { round: 1, combatants: [drake, pc], getFlag: () => undefined, setFlag: vi.fn(async function () {}) };
    const flags = {};
    combat.getFlag = (_m, k) => flags[k];
    combat.setFlag = async (_m, k, v) => { flags[k] = v; };
    const result = await resolveGrabRider(drake, pc, strike, "success", combat);
    expect(result).toBe("success");
    expect(pc.actor.increaseCondition).toHaveBeenCalledWith("grabbed");
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc", limb: "fangs" });
  });

  it("the stale 'resolve this manually' reminder is not posted for it", async () => {
    await postStrikeRiderReminder({ name: "Drake", actor: { items: [{ type: "action", name: "Predatory Grab", system: { slug: "predatory-grab" } }] } }, strike, "success");
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
});

describe("Trample with a carried captive", () => {
  it("the carried creature is not trampled and stays grabbed, brought along", async () => {
    const TRAMPLE = "<p>Medium or smaller, hoof, @Check[reflex|dc:18|basic]</p><hr /><p>@Localize[PF2E.NPC.Abilities.Glossary.Trample]</p>";
    const trample = {
      id: "tr1", name: "Trample", slug: null, type: "action",
      system: { actionType: { value: "action" }, actions: { value: 3 }, traits: { value: [] }, frequency: null, description: { value: TRAMPLE } },
      update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
    };
    const hoof = makeStrike(makeWeapon({ id: "w1", slug: "hoof" }));
    hoof.damage = vi.fn(async () => ({ total: 10, alter: vi.fn(async () => ({ total: 5 })) }));
    const victim = mk({ id: "v", gx: 5, gy: 1, disposition: 1 });
    victim.actor.saves = { reflex: { roll: vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); }) } };
    const b = await board({ item: realItem("Grabbing Trunk", "Elephant"), abilities: [trample], extra: [victim], carrierSpeeds: { land: 40 } });
    b.carrier.actor.system.actions = [hoof];
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "trample", targetId: "gob" }];
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "carrier", "npcMove:tr1:approach:gob", "r");
    expect(victim.actor.applyDamage).toHaveBeenCalled();
    expect(b.pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(grabRecordOf(b.combat, "carrier")).toMatchObject({ targetId: "pc", carry: { mode: "stride" } });
    expect(cheb(cellOf(b.pc), cellOf(b.carrier))).toBe(1);
  });
});

describe("#1906: carrying a grabbed creature through a swim move", () => {
  const SWIM = { land: 10, swim: 40 };
  const CASES = [
    ["Pull Under", "Drthak", 0.5],
    ["Aquatic Drag", "Platecarpus", 0.5],
    ["Aquatic Drag", "Tylosaurus", 0.5],
    ["Drag Under", "Shui Gui", 0.5],
    ["Into the Deep", "Old Thrasher", 1],
    ["Slither", "Giant Anaconda", 0.5],
  ];

  for (const [name, actor, fraction] of CASES) {
    it(`${actor}'s ${name}: a swim move keeps the grab, caps at ${fraction} Speed and brings the captive along`, async () => {
      const { combat, carrier, pc, gob } = await board({ item: realItem(name, actor), carrierSpeeds: SWIM, width: 30 });
      expect(await strideByPosture(combat, carrier, "approach", gob, { mode: "swim" })).toBe("moved");
      // 40 ft = 8 squares.
      expect(cellOf(carrier).gx).toBe(1 + Math.floor(8 * fraction));
      expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc", carry: { mode: "swim", restoreElevation: 0 } });
      expect(cheb(cellOf(pc), cellOf(carrier))).toBe(1);
      expect(pc.token.move).toHaveBeenCalledWith(expect.objectContaining({ x: pc.token.x, y: pc.token.y, action: "displace" }), { pf2edcScripted: true });
      expect(pc.actor.conditions.map((c) => c.slug)).toContain("grabbed");
    });
  }

  it("Slither carries on a stride too, but a Fly move does not carry", async () => {
    const { combat, carrier, gob } = await board({ item: realItem("Slither", "Giant Anaconda"), carrierSpeeds: { land: 30, swim: 30, fly: 30 } });
    expect(await beginCarryOrRelease(combat, carrier, "stride", { speedSquares: 6 })).toEqual({ carrying: true, maxSquares: 3 });
    expect(await beginCarryOrRelease(combat, carrier, "swim", { speedSquares: 6 })).toEqual({ carrying: true, maxSquares: 3 });
    expect(await beginCarryOrRelease(combat, carrier, "fly", { speedSquares: 6 })).toEqual({ carrying: false, maxSquares: null });
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    void gob;
  });

  it("Pull Under carries a Restrained captive (its entry lists Grabbed or Restrained)", async () => {
    const { combat, carrier, pc } = await board({ item: realItem("Pull Under", "Drthak"), carrierSpeeds: SWIM });
    pc.actor.conditions = [{ slug: "restrained" }];
    expect(await beginCarryOrRelease(combat, carrier, "swim", { speedSquares: 8 })).toEqual({ carrying: true, maxSquares: 4 });
  });

  it("a drifted description (changed hash) releases", async () => {
    const item = realItem("Drag Under", "Shui Gui");
    item.system.description.value += "<p>Changed.</p>";
    const { combat, carrier, gob } = await board({ item, carrierSpeeds: SWIM });
    await strideByPosture(combat, carrier, "approach", gob, { mode: "swim" });
    expect(grabRecordOf(combat, "carrier")).toBeNull();
  });

  it("Graem and Grinlowe's Pull Under (a maze spell) is not in the table", () => {
    const pull = TABLE.filter((e) => e.name === "Pull Under");
    expect(pull).toHaveLength(1);
    expect(pull[0].heldBy).toEqual(["Drthak"]);
  });
});

describe("#1862: Rough Rampage damage and Clumsy on the carried creature", () => {
  const rampageItem = () => {
    const base = realItem("Rough Rampage", "Sorvuth-ka");
    return { ...base, id: "rr1", slug: null, system: { ...base.system, actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
  };
  let damageRolls;
  beforeEach(() => {
    damageRolls = [];
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula) { this.formula = formula; this.total = 40; damageRolls.push(this); }
        async evaluate() { return this; }
        async alter(multiplier) { const r = new DamageRoll(`${this.formula}x${multiplier}`); r.total = 40 * multiplier; return r; }
        toMessage = vi.fn(async () => {});
      },
    ];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
  });

  /** A real-valued Clumsy on the captive (increaseCondition adds, decreaseCondition lowers by 1 or removes). */
  function clumsyAware(c, start = 0) {
    c.actor.conditions = [...c.actor.conditions.filter((x) => x.slug !== "clumsy"), ...(start ? [{ slug: "clumsy", value: start }] : [])];
    c.actor.getCondition = (slug) => c.actor.conditions.find((x) => x.slug === slug) ?? null;
    c.actor.increaseCondition = vi.fn(async function (slug, opts = {}) {
      const have = this.conditions.find((x) => x.slug === slug);
      if (have && have.value != null) have.value += opts.value ?? 1;
      else this.conditions.push(opts.value != null ? { slug, value: opts.value } : { slug });
      return { slug, setFlag: vi.fn() };
    });
    c.actor.decreaseCondition = vi.fn(async function (slug, opts = {}) {
      const have = this.conditions.find((x) => x.slug === slug);
      if (!have) return;
      if (opts.forceRemove || have.value == null || have.value <= 1) this.conditions = this.conditions.filter((x) => x !== have);
      else have.value -= 1;
    });
  }
  const saveOutcome = (c, outcome) => {
    c.actor.saves = {
      fortitude: {
        roll: vi.fn(async () => {
          globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
          return { degreeOfSuccess: 1 };
        }),
      },
    };
  };
  async function rampage({ outcome = "failure", clumsy = 0, speed = 30, mutate } = {}) {
    const item = rampageItem();
    const b = await board({ item, abilities: [item], carrierSpeeds: { land: speed } });
    clumsyAware(b.pc, clumsy);
    saveOutcome(b.pc, outcome);
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "rough-rampage", targetId: "gob" }];
    await getPendingAgentTurn(b.combat);
    if (mutate) mutate(b);
    await applyAgentDecision(b.combat, "carrier", "npcMove:rr1:approach:gob", "r");
    return b;
  }
  const clumsyOf = (c) => c.actor.conditions.find((x) => x.slug === "clumsy")?.value ?? 0;

  it("Strides at full Speed with the captive, rolls 11d6 once and the Fortitude save at DC 48", async () => {
    const b = await rampage({ outcome: "failure" });
    expect(cellOf(b.carrier).gx).toBe(1 + 6); // 30 ft, no half-Speed cut
    expect(cheb(cellOf(b.pc), cellOf(b.carrier))).toBe(1);
    expect(damageRolls.filter((r) => !r.formula.includes("x"))).toHaveLength(1);
    expect(damageRolls[0].formula).toBe("(11d6)[bludgeoning]");
    expect(b.pc.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(b.pc.actor.saves.fortitude.roll.mock.calls[0][0].dc).toEqual({ value: 48 });
    expect(b.pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["criticalSuccess", 0, 0],
    ["success", 20, 0],
    ["failure", 40, 2],
    ["criticalFailure", 80, 3],
  ])("a %s save takes %i damage and Clumsy %i", async (outcome, damage, clumsy) => {
    const b = await rampage({ outcome });
    if (damage) expect(b.pc.actor.applyDamage.mock.calls[0][0].damage.total).toBe(damage);
    else expect(b.pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(clumsyOf(b.pc)).toBe(clumsy);
    expect(grabRecordOf(b.combat, "carrier").carry.clumsyApplied?.value ?? 0).toBe(clumsy);
  });

  it("a captive that is no longer held when the rider runs takes nothing", async () => {
    const b = await rampage({
      mutate: (x) => {
        // the grab ends (Escape) just as the Stride resolves: the record is gone before the rider
        x.pc.token.move = vi.fn(async function () { await clearGrab(x.combat, "carrier"); });
      },
    });
    expect(b.pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(clumsyOf(b.pc)).toBe(0);
  });

  it("a defeated captive takes nothing", async () => {
    const b = await rampage({ mutate: (x) => { x.pc.isDefeated = true; } });
    expect(b.pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(clumsyOf(b.pc)).toBe(0);
  });

  it("a carrier whose Stride does not move it (disrupted at the start) does not hit a captive that never moved", async () => {
    const b = await rampage({
      mutate: (x) => {
        x.carrier.token.move = vi.fn(async () => false);
        x.carrier.token.update = vi.fn(async () => false);
      },
    });
    expect(cellOf(b.carrier)).toEqual({ gx: 1, gy: 1 });
    expect(b.pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(clumsyOf(b.pc)).toBe(0);
  });

  it("a failed save roll is reported to the GM and the move stands", async () => {
    const b = await rampage({ mutate: (x) => { x.pc.actor.saves.fortitude.roll = vi.fn(async () => { throw new Error("boom"); }); } });
    expect(cellOf(b.carrier).gx).toBe(7);
    expect(grabRecordOf(b.combat, "carrier")).toMatchObject({ targetId: "pc" });
    expect(clumsyOf(b.pc)).toBe(0);
  });

  it("a second Rampage on an already Clumsy 2 captive: Clumsy never lowers, a higher value replaces", async () => {
    const b = await rampage({ outcome: "criticalFailure", clumsy: 2 });
    expect(clumsyOf(b.pc)).toBe(3);
    const low = await rampage({ outcome: "failure", clumsy: 3 });
    expect(clumsyOf(low.pc)).toBe(3);
  });
});
