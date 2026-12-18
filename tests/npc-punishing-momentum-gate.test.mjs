import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { recordGrab, clearGrab } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { setCreatureLog, emptyLog, usedAbilityRecently, buildEvent, predicateProblems } from "../scripts/creature-events.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2397: Punishing Momentum is gated on the creature Powerful Dive Grabbed: the dive's event carries `grabbedIds`, and the
// four reviewed entries' `usedAbilityRecently` requirement adds `target: "held"` (some recorded grabbed id is still held).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW_TABLE = load("data/npc-carry-abilities.json");
const TABLE = validateCarryTable(RAW_TABLE).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const textOf = (actor) => fixture.entries.find((e) => e.name === "Punishing Momentum" && e.actors.includes(actor)).item.system.description.value;

function momentumItem(actor = "Wyvern", description = textOf(actor)) {
  return {
    id: "pm1", name: "Punishing Momentum", slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

function mk({ id, gx, gy, disposition, speeds = { land: 30 }, size = "med", type = "npc", items = [], conditions = [], actions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type, speed: speeds.land ?? 0, actions });
  for (const [mode, value] of Object.entries(speeds)) c.actor.system.movement.speeds[mode] = { value };
  c.actor.system.traits.size.value = size;
  c.actor.items = items;
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

const DIVE = (extra = {}) => ({ round: 1, index: 0, worldTime: 0, kind: "move", name: "Powerful Dive", targetIds: ["pc"], damagedIds: ["pc"], ...extra });

async function board({ events, actor = "Wyvern", held = true, holds = "pc" } = {}) {
  const item = momentumItem(actor);
  const strike = makeStrike(makeWeapon({ id: "stinger-w", slug: "stinger" }));
  for (const v of strike.variants) v.roll = vi.fn(async () => {});
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, speeds: { land: 20, fly: 60 }, items: [item], actions: [strike] });
  carrier.actor.itemTypes.action = [item];
  const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character", conditions: ["grabbed"] });
  const gob = mk({ id: "gob", gx: 28, gy: 1, disposition: 1 });
  const pc2 = mk({ id: "pc2", gx: 0, gy: 2, disposition: 1, type: "character", conditions: ["grabbed"] });
  const others = [pc, pc2, gob];
  const combat = makeCombat(carrier, others, { picks: [], width: 30 });
  combat.turns = [carrier, ...others];
  combat.combatants = Object.assign([carrier, ...others], { get: (id) => [carrier, ...others].find((c) => c.id === id) });
  combat.round = 1;
  if (held) await recordGrab(combat, carrier, holds === "pc2" ? pc2 : pc, { limb: "claw" });
  await setCreatureLog(combat, "carrier", { ...emptyLog(), current: events });
  return { combat, carrier, pc, pc2, gob };
}
const offered = (b) => computeNpcMoveEntries(b.combat, b.carrier, [b.pc, b.pc2, b.gob], 3).filter((e) => e.slug.startsWith("punishing-momentum")).map((e) => e.slug);

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

describe("usedAbilityRecently with target: held", () => {
  const P = { type: "usedAbilityRecently", name: "Powerful Dive", window: "turn", kind: "any", target: "held" };
  const log = (e) => ({ ...emptyLog(), current: [e] });
  it("is true only while a creature the dive grabbed is still held", () => {
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: ["pc"] })), P, { heldIds: ["pc"] })).toBe(true);
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: ["pc", "x"] })), P, { heldIds: ["x", "y"] })).toBe(true);
  });
  it("is false after the release, for another creature, with nothing held, and with no recorded id (fails closed)", () => {
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: ["pc"] })), P, { heldIds: [] })).toBe(false);
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: ["pc"] })), P, { heldIds: ["other"] })).toBe(false);
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: ["pc"] })), P)).toBe(false);
    expect(usedAbilityRecently(log(DIVE()), P, { heldIds: ["pc"] })).toBe(false);
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: [] })), P, { heldIds: ["pc"] })).toBe(false);
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: "pc" })), P, { heldIds: ["pc"] })).toBe(false);
  });
  it("a predicate without target behaves exactly as before", () => {
    const { target: _t, ...plain } = P;
    expect(usedAbilityRecently(log(DIVE()), plain)).toBe(true);
    expect(usedAbilityRecently(log(DIVE({ grabbedIds: ["pc"] })), plain, { heldIds: [] })).toBe(true);
  });
  it("the validator accepts target: held and nothing else", () => {
    expect(predicateProblems(P)).toEqual([]);
    expect(predicateProblems({ ...P, target: "all" }).join(" ")).toMatch(/target/);
    expect(predicateProblems({ ...P, target: true }).join(" ")).toMatch(/target/);
  });
});

describe("the move event carries grabbedIds", () => {
  const cand = { type: "npcMove", kind: "move", slug: "powerful-dive", targetId: "pc" };
  it("a dive result that grabbed writes them; one that did not writes none", () => {
    expect(buildEvent(cand, { move: { mode: "fly", feet: 40 }, grabbedIds: ["pc"] }, { name: "Powerful Dive" })).toMatchObject({ kind: "move", name: "Powerful Dive", grabbedIds: ["pc"] });
    expect(buildEvent(cand, { move: { mode: "fly", feet: 40 } }, { name: "Powerful Dive" })).not.toHaveProperty("grabbedIds");
    expect(buildEvent(cand, { move: { mode: "fly", feet: 40 }, grabbedIds: [] }, { name: "Powerful Dive" })).not.toHaveProperty("grabbedIds");
  });
  it("a move-plus-Strike candidate (the dive: kind strike) logs the Strike it made and the creatures it Grabbed", () => {
    const rec = [{ slug: "claw", targetId: "pc", outcome: "success" }];
    const hit = buildEvent({ type: "npcMove", kind: "strike" }, { grabbedIds: ["pc"] }, { name: "Powerful Dive", strikeRecords: rec });
    expect(hit).toMatchObject({ kind: "strike", name: "Powerful Dive", targetIds: ["pc"], grabbedIds: ["pc"] });
    const prone = buildEvent({ type: "npcMove", kind: "strike" }, {}, { name: "Powerful Dive", strikeRecords: rec });
    expect(prone).not.toHaveProperty("grabbedIds");
  });
});

describe("the four reviewed entries", () => {
  it("each requires a Powerful Dive grab of a creature still held", () => {
    const rows = TABLE.filter((e) => e.name === "Punishing Momentum");
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.requires).toEqual([{ type: "usedAbilityRecently", name: "Powerful Dive", window: "turn", kind: "any", target: "held" }]);
  });
});

describe("Punishing Momentum through the real offer path", () => {
  it("is offered after a dive that Grabbed the creature still held", async () => {
    const b = await board({ events: [DIVE({ grabbedIds: ["pc"] })] });
    expect(offered(b)).toEqual(expect.arrayContaining(["punishing-momentum", "punishing-momentum:stinger"]));
  });
  it.each(["Wyvern", "Bloom Wyvern", "Minognos-Ushad", "Bloodwing"])("%s: offered after a Grab", async (actor) => {
    const b = await board({ actor, events: [DIVE({ grabbedIds: ["pc"] })] });
    expect(offered(b)).toContain("punishing-momentum");
  });
  it("is not offered after a dive that knocked Prone (no grabbed id)", async () => {
    const b = await board({ events: [DIVE()] });
    expect(offered(b)).toEqual([]);
  });
  it("is not offered when the carrier now holds a different creature than the dive grabbed", async () => {
    expect(offered(await board({ events: [DIVE({ grabbedIds: ["pc"] })], holds: "pc2" }))).toEqual([]);
    expect(offered(await board({ events: [DIVE({ grabbedIds: ["pc2"] })], holds: "pc2" }))).toContain("punishing-momentum");
  });
  it("is not offered after a Grab of a different creature, or once the creature is released", async () => {
    expect(offered(await board({ events: [DIVE({ grabbedIds: ["someone-else"] })] }))).toEqual([]);
    const b = await board({ events: [DIVE({ grabbedIds: ["pc"] })] });
    await clearGrab(b.combat, "carrier");
    expect(offered(b)).toEqual([]);
  });
});
