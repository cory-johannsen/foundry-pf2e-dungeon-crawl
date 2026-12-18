import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeNpcMoveEntries, executeNpcMoveCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateDiveTable, setDiveTable, getDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { getCreatureLog } from "../scripts/creature-events.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2397: the whole chain with the real tables and the real pf2e 8.7.2 texts: the table loads on both paths it is read on,
// the dive's Grab writes the event, and Punishing Momentum is offered the same turn only for the creature the dive Grabbed.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = read("data/npc-powerful-dive.json");
const { entries: DIVE_TABLE } = validateDiveTable(RAW);
const CARRY = validateCarryTable(read("data/npc-carry-abilities.json")).entries;
const SLICE = read("tests/fixtures/npc-powerful-dive-slice.json").entries;
const CARRY_SLICE = read("tests/fixtures/npc-carry-ability-slice.json").entries;

const item = (id, name, description, cost) => ({ id, name, slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
const diveText = (actor) => SLICE.find((e) => e.carriers[0] === actor).item.system.description.value;
const momentumText = (actor) => CARRY_SLICE.find((e) => e.name === "Punishing Momentum" && e.actors.includes(actor)).item.system.description.value;
function clawStrike(outcome) {
  const strike = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }));
  for (const v of strike.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); });
  return strike;
}
const stinger = () => { const s = makeStrike(makeWeapon({ id: "stinger-w", slug: "stinger" })); for (const v of s.variants) v.roll = vi.fn(async () => {}); return s; };

function board({ actor = "Wyvern", outcome = "success", elevation = 10, withMomentum = true } = {}) {
  const items = [item("dive1", "Powerful Dive", diveText(actor), 2), ...(withMomentum ? [item("pm1", "Punishing Momentum", momentumText(actor), 1)] : [])];
  const carrier = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: items, actions: [clawStrike(outcome), stinger()], speed: 20 });
  carrier.actor.system.movement.speeds.fly = { value: 60 };
  carrier.actor.system.traits.size.value = "lg";
  carrier.actor.items = items;
  carrier.token.elevation = elevation;
  carrier.token.update = vi.fn(async (d) => { Object.assign(carrier.token, d); });
  const pc = makeCombatant({ id: "pc", gx: 6, gy: 1, disposition: 1, type: "character" });
  pc.token.elevation = 0;
  const gob = makeCombatant({ id: "gob", gx: 14, gy: 1, disposition: 1 });
  gob.token.elevation = 0;
  for (const c of [pc, gob]) {
    c.actor.conditions = [];
    c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  }
  const combat = makeCombat(carrier, [pc, gob], { picks: [{ type: "npcMove", slug: "powerful-dive", targetId: "pc" }], width: 24, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [carrier, pc, gob];
  combat.combatants = Object.assign([carrier, pc, gob], { get: (id) => [carrier, pc, gob].find((c) => c.id === id) });
  combat.round = 1;
  return { combat, carrier, pc, gob };
}
const names = (b) => computeNpcMoveEntries(b.combat, b.carrier, [b.pc, b.gob], 3).map((e) => e.slug);

let fetched;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  fetched = [];
  setDiveTable(null);
  setCarryTable(CARRY);
  globalThis.fetch = vi.fn(async (url) => {
    fetched.push(String(url));
    return String(url).includes("npc-powerful-dive") ? { ok: true, json: async () => RAW } : { ok: false, status: 404, json: async () => ({}) };
  });
});
afterEach(() => { setDiveTable(null); setCarryTable(null); vi.restoreAllMocks(); delete globalThis.fetch; });

describe("the table is loaded on both paths the descriptor is read on", () => {
  it("the executor path loads it", async () => {
    const b = board();
    await executeNpcMoveCandidate(b.combat, b.carrier, { itemId: "dive1", targetId: "pc", posture: "approach" });
    expect(fetched.some((u) => u.includes("npc-powerful-dive"))).toBe(true);
    expect(getDiveTable()).toHaveLength(4);
  });
  it("the agent's offer path loads it before it builds the move entries", async () => {
    const b = board();
    await getPendingAgentTurn(b.combat);
    expect(fetched.some((u) => u.includes("npc-powerful-dive"))).toBe(true);
  });
});

describe("the chain: dive, Grab, Punishing Momentum the same turn", () => {
  beforeEach(() => setDiveTable(DIVE_TABLE));
  it.each(["Wyvern", "Bloom Wyvern", "Bloodwing", "Minognos-Ushad"])("%s: a dive that Grabs offers Punishing Momentum, with the stinger Strike, for the grabbed creature", async (actor) => {
    const b = board({ actor });
    expect(names(b)).toContain("powerful-dive");
    expect(names(b)).not.toContain("punishing-momentum");
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(getCreatureLog(b.combat, "npc").current.at(-1)).toMatchObject({ name: "Powerful Dive", grabbedIds: ["pc"] });
    const after = names(b);
    expect(after).toEqual(expect.arrayContaining(["punishing-momentum", "punishing-momentum:stinger"]));
    expect(after).not.toContain("powerful-dive"); // the carrier landed: it cannot dive again
  });
  it("a dive that misses offers no Punishing Momentum", async () => {
    const b = board({ outcome: "failure" });
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(names(b).filter((s) => s.startsWith("punishing-momentum"))).toEqual([]);
  });
  it("a dive that knocked Prone (no Punishing Momentum item) offers none", async () => {
    const b = board({ withMomentum: false });
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(b.pc.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(names(b).filter((s) => s.startsWith("punishing-momentum"))).toEqual([]);
  });
});

describe("a carrier that starts the turn on the ground", () => {
  beforeEach(() => setDiveTable(DIVE_TABLE));
  it("is not offered the dive (RAW: it cannot descend 10 feet); the AI has no plain Fly to chain, so only its land moves are offered", () => {
    const b = board({ elevation: 0 });
    const offered = names(b);
    expect(offered).not.toContain("powerful-dive");
    expect(offered.filter((s) => s.startsWith("punishing-momentum"))).toEqual([]);
    expect(offered).toEqual([]); // no other move ability in this carrier: nothing flies it up
  });
});
