import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeNpcMoveEntries, executeNpcMoveCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateDiveTable, setDiveTable, getDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { getCreatureLog } from "../scripts/creature-events.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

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
function clawStrike(outcome, attackEffects = null) {
  const strike = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }));
  if (attackEffects) strike.item.system.attackEffects = { value: attackEffects }; // #3734: the live shape, { value: [...] }
  for (const v of strike.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); });
  return strike;
}
const stinger = () => { const s = makeStrike(makeWeapon({ id: "stinger-w", slug: "stinger" })); for (const v of s.variants) v.roll = vi.fn(async () => {}); return s; };

function board({ actor = "Wyvern", outcome = "success", elevation = 10, withMomentum = true, clawEffects = null, athletics = null } = {}) {
  const items = [item("dive1", "Powerful Dive", diveText(actor), 2), ...(withMomentum ? [item("pm1", "Punishing Momentum", momentumText(actor), 1)] : [])];
  const carrier = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: items, actions: [clawStrike(outcome, clawEffects), stinger()], speed: 20 });
  if (athletics) carrier.actor.skills = { athletics: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: athletics } } }, rolls: [] }); }) } };
  carrier.actor.system.movement.speeds.fly = { value: 60 };
  carrier.actor.system.traits.size.value = "lg";
  carrier.actor.items = items;
  carrier.token.elevation = elevation;
  carrier.token.update = vi.fn(async (d) => { Object.assign(carrier.token, d); });
  const pc = makeCombatant({ id: "pc", gx: 6, gy: 1, disposition: 1, type: "character" });
  pc.token.elevation = 0;
  const gob = makeCombatant({ id: "gob", gx: 14, gy: 1, disposition: 1 });
  gob.token.elevation = 0;
  pc.actor.saves = { fortitude: { dc: { value: 20 } } };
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

// #3734: the claw's own Grab rider (attackEffects ["grab"], Athletics vs Fortitude) is the dive's one free effect when it takes.
const data = checkPf2eDataDir();
const bloom = () => JSON.parse(readFileSync(`${data.packsDir}/kingmaker-bestiary/bloom-wyvern.json`, "utf8")).items;
const conds = (b) => b.pc.actor.increaseCondition.mock.calls.map((c) => c[0]);
const lastEvent = (b) => getCreatureLog(b.combat, "npc").current.at(-1);
const grabRecords = (b) => b.combat.getFlag("pf2e-dungeon-crawl", "grabs")?.npc?.targets ?? [];

describe("#3734: the real Bloom Wyvern claw carries the grab rider, in the live shape", () => {
  it("Claw has attackEffects grab; Powerful Dive and Punishing Momentum are items", () => {
    const items = bloom();
    expect(items.find((i) => i.name === "Claw").system.attackEffects.value).toEqual(["grab"]);
    expect(items.filter((i) => ["Powerful Dive", "Punishing Momentum"].includes(i.name))).toHaveLength(2);
  });
});

describe("#3734: a dive whose claw rider Grabbed the target takes that as its free effect", () => {
  beforeEach(() => setDiveTable(DIVE_TABLE));
  it.each(["success", "criticalSuccess"])("claw %s + rider Grabbed: Grabbed only, never Prone, grabbedIds in the event, grab recorded, 1 action left, Punishing Momentum offered", async (outcome) => {
    const b = board({ actor: "Bloom Wyvern", outcome, clawEffects: bloom().find((i) => i.name === "Claw").system.attackEffects.value, athletics: "success" });
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(conds(b)).toEqual(["grabbed"]);
    expect(b.pc.actor.conditions.map((c) => c.slug)).toEqual(["grabbed"]);
    expect(lastEvent(b)).toMatchObject({ name: "Powerful Dive", kind: "strike", targetIds: ["pc"], grabbedIds: ["pc"] });
    expect(grabRecords(b)).toHaveLength(1);
    expect(grabRecords(b)[0]).toMatchObject({ targetId: "pc" });
    expect(b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").actionsRemaining).toBe(1);
    expect(names(b)).toEqual(expect.arrayContaining(["punishing-momentum", "punishing-momentum:stinger"]));
  });
  it("without a Punishing Momentum item the claw's Grab still stands, with no Prone", async () => {
    const b = board({ withMomentum: false, clawEffects: ["grab"], athletics: "success" });
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(conds(b)).toEqual(["grabbed"]);
  });
  it("a claw that hits but whose rider fails gets the dive's own Grab (existing behaviour)", async () => {
    const b = board({ clawEffects: ["grab"], athletics: "failure" });
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(conds(b)).toEqual(["grabbed"]);
    expect(lastEvent(b)).toMatchObject({ grabbedIds: ["pc"] });
  });
  it("a claw that misses does nothing: no Grab, no Prone, no grabbedIds", async () => {
    const b = board({ outcome: "failure", clawEffects: ["grab"], athletics: "success" });
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(conds(b)).toEqual([]);
    expect(lastEvent(b)).not.toHaveProperty("grabbedIds");
  });
});

describe("#3734: the held-before snapshot call-through in dungeon-combat.mjs (a dive's own move releases holds, so only the source pins it)", () => {
  const src = readCombatSource();
  it("snapshots what the carrier holds BEFORE the claw Strike and hands it to executeDiveOnHit", () => {
    const snap = src.indexOf("const heldBeforeDive = plan.dive ? heldIdsOf(combat, combatant) : [];");
    const strike = src.indexOf("const outcome = await rollAndApplyStrikeAtVariant(", snap);
    const call = src.indexOf("executeDiveOnHit(combat, combatant, target, outcome, plan, action.slug, heldBeforeDive)");
    expect(snap).toBeGreaterThan(0);
    expect(strike).toBeGreaterThan(snap);
    expect(strike - snap).toBeLessThan(300); // the same block, directly before the Strike
    expect(call).toBeGreaterThan(strike);
  });
});
