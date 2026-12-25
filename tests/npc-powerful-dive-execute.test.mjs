import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { validateDiveTable, setDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { executeDiveOnHit, heldIdsOf } from "../scripts/npc-powerful-dive-execute.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { getCreatureLog } from "../scripts/creature-events.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2397: Powerful Dive offered and executed through the real offer path and executor, on the real pf2e 8.7.2 item text.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = read("tests/fixtures/npc-powerful-dive-slice.json").entries;
const { entries: TABLE } = validateDiveTable(read("data/npc-powerful-dive.json"));
const WYVERN = SLICE.find((e) => e.carriers[0] === "Wyvern");

function diveItem() {
  const src = structuredClone(WYVERN.item);
  return { id: "dive1", name: src.name, slug: null, type: "action", system: src.system, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function momentumItem() {
  return { id: "pm1", name: "Punishing Momentum", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: "<p>x</p>" } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function clawStrike(outcome) {
  const strike = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }));
  for (const v of strike.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); });
  return strike;
}

/** A Large flyer at the west, a Medium PC `gx` squares east. `elevation` is the live Token document's own number. */
function board({ outcome = "success", gx = 6, elevation = 10, carrierSize = "lg", targetSize = "med", targetElevation = 0, withMomentum = true, targetDisposition = 1 } = {}) {
  const item = diveItem();
  const items = withMomentum ? [item, momentumItem()] : [item];
  const carrier = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: items, actions: [clawStrike(outcome)], speed: 20 });
  carrier.actor.system.movement.speeds.fly = { value: 60 };
  carrier.actor.system.traits.size.value = carrierSize;
  carrier.actor.items = items;
  carrier.token.elevation = elevation;
  carrier.token.update = vi.fn(async (d) => { Object.assign(carrier.token, d); });
  const pc = makeCombatant({ id: "pc", gx, gy: 1, disposition: targetDisposition, type: "character" });
  pc.actor.system.traits.size.value = targetSize;
  pc.token.elevation = targetElevation;
  const combat = makeCombat(carrier, [pc], { picks: [{ type: "npcMove", slug: "powerful-dive", targetId: "pc" }], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [carrier, pc];
  combat.combatants = Object.assign([carrier, pc], { get: (id) => [carrier, pc].find((c) => c.id === id) });
  combat.round = 1;
  return { combat, carrier, pc, item };
}
const dives = (b) => computeNpcMoveEntries(b.combat, b.carrier, [b.pc], 3).filter((e) => e.slug === "powerful-dive");
const run = (b) => applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  setDiveTable(TABLE);
});
afterEach(() => setDiveTable(null));

describe("offered only when the dive is legal (#2397)", () => {
  it("an airborne carrier 30 ft from a same-or-smaller enemy is offered the dive, a 2-action Fly with the claw", () => {
    const entries = dives(board());
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "strike", mode: "fly", cost: 2 });
  });
  it("not offered with the carrier on the ground: it cannot descend 10 feet", () => {
    expect(dives(board({ elevation: 0 }))).toEqual([]);
  });
  it("not offered against a target at the carrier's own height (no descent)", () => {
    expect(dives(board({ targetElevation: 10 }))).toEqual([]);
  });
  it("not offered when the walk would be under 20 feet: the target is 20 ft away, 15 ft of walk", () => {
    expect(dives(board({ gx: 4 }))).toEqual([]);
  });
  it("offered at the exact limit: 25 ft away is 20 ft of walk", () => {
    expect(dives(board({ gx: 5 }))).toHaveLength(1);
  });
  it("not offered when the target is already in reach (no forward movement)", () => {
    expect(dives(board({ gx: 1 }))).toEqual([]);
  });
  it("not offered against a Larger enemy, offered against the same size", () => {
    expect(dives(board({ targetSize: "huge" }))).toEqual([]);
    expect(dives(board({ targetSize: "lg" }))).toHaveLength(1);
  });
  it("not offered with the table unloaded or the text changed", () => {
    setDiveTable(null);
    expect(dives(board())).toEqual([]);
    setDiveTable(TABLE);
    const b = board();
    b.item.system.description.value = b.item.system.description.value.replace("at least 20 feet", "at least 10 feet");
    expect(dives(b)).toEqual([]);
  });
});

describe("executed (#2397)", () => {
  it("a hit Grabs the target as a free action, records the grabbed id, lands at the target's height and logs the dive", async () => {
    const b = board({ outcome: "success" });
    await run(b);
    const strike = b.carrier.actor.itemTypes.weapon; // eslint-disable-line no-unused-vars
    expect(b.pc.actor.increaseCondition).toHaveBeenCalledWith("grabbed");
    expect(b.pc.actor.increaseCondition).not.toHaveBeenCalledWith("prone");
    expect(b.combat.getFlag("pf2e-dungeon-crawl", "grabs").npc.targets[0]).toMatchObject({ targetId: "pc" });
    expect(b.carrier.token.elevation).toBe(0);
    const event = getCreatureLog(b.combat, "npc").current.at(-1);
    expect(event).toMatchObject({ name: "Powerful Dive", kind: "strike", targetIds: ["pc"], grabbedIds: ["pc"] });
    const state = b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState");
    expect(state.actionsRemaining).toBe(1); // the Grab is free: only the dive's 2 actions
  });
  it("a miss grabs nothing, records no grabbed id and still lands", async () => {
    const b = board({ outcome: "failure" });
    await run(b);
    expect(b.pc.actor.increaseCondition).not.toHaveBeenCalled();
    expect(b.carrier.token.elevation).toBe(0);
    const event = getCreatureLog(b.combat, "npc").current.at(-1);
    expect(event).toMatchObject({ name: "Powerful Dive", targetIds: ["pc"] });
    expect(event).not.toHaveProperty("grabbedIds");
  });
  it("a critical hit grabs too", async () => {
    const b = board({ outcome: "criticalSuccess" });
    await run(b);
    expect(b.pc.actor.increaseCondition).toHaveBeenCalledWith("grabbed");
  });
  it("a carrier with no Punishing Momentum knocks the target Prone instead and records no grabbed id", async () => {
    const b = board({ withMomentum: false });
    await run(b);
    expect(b.pc.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(b.pc.actor.increaseCondition).not.toHaveBeenCalledWith("grabbed");
    expect(getCreatureLog(b.combat, "npc").current.at(-1)).not.toHaveProperty("grabbedIds");
  });
  it("a stale pick against a target that became Larger is not executed and spends nothing", async () => {
    const b = board();
    b.pc.actor.system.traits.size.value = "huge";
    await run(b);
    expect(b.pc.actor.increaseCondition).not.toHaveBeenCalled();
    expect(b.carrier.token.elevation).toBe(10);
  });
});

describe("executeDiveOnHit's held-before snapshot (#3734)", () => {
  const held = async (b) => {
    b.pc.actor.conditions = [{ slug: "grabbed" }]; // a hold only counts while the target carries the condition
    b.pc.actor.increaseCondition = vi.fn(async () => {});
    await recordGrab(b.combat, b.carrier, b.pc, { limb: "talon", holdsByLimb: true, condition: "grabbed" });
  };
  it("heldIdsOf lists the creatures the carrier holds", async () => {
    const b = board();
    expect(heldIdsOf(b.combat, b.carrier)).toEqual([]);
    await held(b);
    expect(heldIdsOf(b.combat, b.carrier)).toEqual(["pc"]);
  });
  it("a target held BEFORE the claw keeps the Prone rule: no new grabbedIds", async () => {
    const b = board();
    await held(b);
    const r = await executeDiveOnHit(b.combat, b.carrier, b.pc, "success", { dive: {} }, "claw", ["pc"]);
    expect(r).toMatchObject({ action: "prone", grabbedIds: [] });
    expect(b.pc.actor.increaseCondition).toHaveBeenCalledWith("prone");
  });
  it("a target held only AFTER the claw (not in the snapshot) is the claw's Grab: grabbedIds, nothing added", async () => {
    const b = board();
    await held(b);
    const r = await executeDiveOnHit(b.combat, b.carrier, b.pc, "success", { dive: {} }, "claw", []);
    expect(r).toMatchObject({ action: "claw-grab", grabbedIds: ["pc"] });
    expect(b.pc.actor.increaseCondition).not.toHaveBeenCalled();
  });
  it("held neither before nor after (the rider failed): the dive's own Grab runs", async () => {
    const b = board();
    const r = await executeDiveOnHit(b.combat, b.carrier, b.pc, "success", { dive: {} }, "claw", []);
    expect(r.action).toBe("grab");
    expect(b.pc.actor.increaseCondition).toHaveBeenCalledWith("grabbed");
  });
});
