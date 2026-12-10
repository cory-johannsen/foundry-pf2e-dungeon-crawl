// tests/npc-carry-vocabulary.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { recordGrab, grabRecordOf, releaseGrab } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { buildMovementCandidates } from "../scripts/agent-candidates.mjs";
import { describeNpcMove } from "../scripts/npc-move-parse.mjs";
import { G, installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1385 Task 4: the model-facing vocabulary. Every ordinary move of a carrier
// that really carries is labelled "carrying <captive>"; an `action` entry of
// the reviewed table (Haul Away, Slither) is offered as its own carry move,
// only while the grab is live.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const realItem = (name, actor, extra = {}) => {
  const f = fixture.entries.find((e) => e.name === name && e.actors.includes(actor));
  return {
    id: `${name}-id`, type: "action", name,
    system: { actionType: { value: "action" }, description: { value: f.item.system.description.value }, traits: { value: [] }, frequency: null },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
    ...extra,
  };
};
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

function mk({ id, gx, gy, disposition, speeds = { land: 30 }, size = "med", type = "npc", items = [], conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type, speed: speeds.land ?? 0 });
  for (const [mode, value] of Object.entries(speeds)) c.actor.system.movement.speeds[mode] = { value };
  c.actor.system.traits.size.value = size;
  c.actor.items = items;
  c.actor.itemTypes.action = items.filter((i) => i.type === "action");
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

async function board({ items = [], grabbed = true, captive = {}, speeds, width = 24, picks = [] }) {
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, items, speeds });
  const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character", conditions: grabbed ? ["grabbed"] : [], ...captive });
  const gob = mk({ id: "gob", gx: width - 2, gy: 1, disposition: 1 });
  const combat = makeCombat(carrier, [pc, gob], { picks, width });
  combat.turns = [carrier, pc, gob];
  combat.combatants = Object.assign([carrier, pc, gob], { get: (id) => [carrier, pc, gob].find((c) => c.id === id) });
  combat.round = 1;
  if (grabbed) await recordGrab(combat, carrier, pc, { limb: "jaws" });
  return { combat, carrier, pc, gob };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

const summaryOf = (pending, id) => pending.candidates.find((c) => c.id === id)?.summary;

describe("the 'carrying <name>' label on ordinary moves", () => {
  it("buildMovementCandidates labels approach and retreat candidates when told a creature is carried", () => {
    const opponents = [{ id: "a", name: "Goblin", distanceSquares: 6 }, { id: "b", name: "Orc", distanceSquares: 1 }];
    const list = buildMovementCandidates({ opponents, hasRangedOrReach: true, carrying: "Bob" });
    expect(list.map((c) => c.summary)).toEqual(["Move toward Goblin, carrying Bob", "Move away from Orc, carrying Bob"]);
    expect(buildMovementCandidates({ opponents, hasRangedOrReach: true }).map((c) => c.summary)).toEqual(["Move toward Goblin", "Move away from Orc"]);
  });

  it("describeNpcMove adds the label to a plain move and rewrites a carry action's verb", () => {
    const plan = { kind: "move", modes: ["land"], speedFactor: 1, repeat: 1, strike: null };
    expect(describeNpcMove(plan, { mode: "land", feet: 30, posture: "approach", targetName: "Goblin", carrying: "Bob" })).toBe("Stride, 30 ft in all toward Goblin; can trigger reactions; carrying Bob");
    expect(describeNpcMove(plan, { mode: "land", feet: 30, posture: "approach", targetName: "Goblin", carrying: "Bob", carryAction: true })).toBe("Stride carrying Bob, 30 ft in all toward Goblin; can trigger reactions");
    expect(describeNpcMove(plan, { mode: "land", feet: 30, posture: "approach", targetName: "Goblin" })).toBe("Stride, 30 ft in all toward Goblin; can trigger reactions");
  });

  it("a Predatory Grab drake with a live grab sees its Stride labelled with the captive", async () => {
    const { combat } = await board({ items: [realItem("Predatory Grab", "Jungle Drake")] });
    expect(summaryOf(await getPendingAgentTurn(combat), "stride:approach:gob")).toBe("Move toward gob, carrying pc");
  });

  it("no label for a creature that cannot carry, one whose grab is gone, or an over-size captive", async () => {
    const plain = await board({ items: [] });
    expect(summaryOf(await getPendingAgentTurn(plain.combat), "stride:approach:gob")).toBe("Move toward gob");
    const released = await board({ items: [realItem("Predatory Grab", "Jungle Drake")] });
    await releaseGrab(released.combat, released.carrier);
    expect(summaryOf(await getPendingAgentTurn(released.combat), "stride:approach:gob")).toBe("Move toward gob");
    const huge = await board({ items: [realItem("Haul Away", "Giant Worker Ant")], captive: { size: "huge" } });
    expect(summaryOf(await getPendingAgentTurn(huge.combat), "stride:approach:gob")).toBe("Move toward gob");
  });

  it("an ordinary movement ability (Gallop) of a carrier is labelled too, without one otherwise", async () => {
    const gallop = { id: "g1", name: "Gallop", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: "<p>The riding horse Strides twice. It has a +10-foot circumstance bonus to its Speed during these Strides.</p>" } }, update: vi.fn(), toMessage: vi.fn() };
    const { combat } = await board({ items: [realItem("Predatory Grab", "Jungle Drake"), gallop], picks: [{ type: "npcMove", slug: "gallop", targetId: "gob" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcMoveVocabulary.find((v) => v.slug === "gallop").summary).toContain("carrying pc");
    const lone = await board({ items: [gallop], grabbed: false });
    expect((await getPendingAgentTurn(lone.combat)).npcMoveVocabulary.find((v) => v.slug === "gallop").summary).not.toContain("carrying");
  });
});

describe("action entries are offered as their own carry move", () => {
  const ant = (extra = {}) => board({ items: [realItem("Haul Away", "Giant Worker Ant")], speeds: { land: 50 }, picks: [{ type: "npcMove", slug: "haul-away", targetId: "gob" }], ...extra });

  it("Haul Away is offered while the grab is live, as 'Stride carrying <name>'", async () => {
    const { combat } = await ant();
    const pending = await getPendingAgentTurn(combat);
    const entry = pending.npcMoveVocabulary.find((v) => v.slug === "haul-away");
    expect(entry).toMatchObject({ type: "npcMove", kind: "move", name: "Haul Away", cost: 1, posture: "approach", targetId: "gob" });
    expect(entry.summary.startsWith("Stride carrying pc")).toBe(true);
    expect(pending.candidates.map((c) => c.id)).toContain("npcMove:Haul Away-id:approach:gob");
  });

  it("is not offered with no grab, a stale record, or an over-size captive", async () => {
    const none = await ant({ grabbed: false });
    expect((await getPendingAgentTurn(none.combat)).npcMoveVocabulary).toEqual([]);
    const stale = await ant();
    stale.pc.actor.conditions = []; // the condition was removed behind the record's back
    expect((await getPendingAgentTurn(stale.combat)).npcMoveVocabulary).toEqual([]);
    const huge = await ant({ captive: { size: "huge" } });
    expect((await getPendingAgentTurn(huge.combat)).npcMoveVocabulary).toEqual([]);
  });

  it("executing it Strides, spends the action, carries and encumbers (Medium captive)", async () => {
    const { combat, carrier, pc } = await ant();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "carrier", "npcMove:Haul Away-id:approach:gob", "r");
    expect(cellOf(carrier).gx).toBeGreaterThan(8);
    expect(Math.max(Math.abs(cellOf(pc).gx - cellOf(carrier).gx), Math.abs(cellOf(pc).gy - cellOf(carrier).gy))).toBe(1);
    expect(grabRecordOf(combat, "carrier")).toMatchObject({ targetId: "pc", carry: { mode: "stride", encumberedApplied: true } });
    expect(carrier.actor.increaseCondition).toHaveBeenCalledWith("encumbered");
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("executing it after the grab ended does nothing and spends nothing", async () => {
    const { combat, carrier } = await ant();
    await getPendingAgentTurn(combat);
    await releaseGrab(combat, carrier);
    const before = cellOf(carrier);
    await applyAgentDecision(combat, "carrier", "npcMove:Haul Away-id:approach:gob", "r");
    expect(cellOf(carrier)).toEqual(before);
  });

  it("Slither is offered as one move whose modes include swim: a faster swim Speed is chosen (Garadasura)", async () => {
    const { combat, carrier, gob } = await board({ items: [realItem("Slither", "Garadasura")], speeds: { land: 10, swim: 40 } });
    const [entry] = computeNpcMoveEntries(combat, carrier, [gob], 3);
    expect(entry).toMatchObject({ name: "Slither", mode: "swim", feet: 20, speedSquares: 4, carryAction: true, carrying: "pc" });
    expect(entry.plan.modes).toEqual(["land", "swim"]);
  });

  it("a swim-only action entry (Drag Under) is offered as a swim move carrying the captive", async () => {
    const { combat, carrier, gob } = await board({ items: [realItem("Drag Under", "Shui Gui")], speeds: { land: 30, swim: 30 } });
    const entries = computeNpcMoveEntries(combat, carrier, [gob], 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "Drag Under", mode: "swim", feet: 15, carryAction: true });
    expect(entries[0].carrying).toBe("pc");
  });

  it("Predatory Grab (passive) offers no action of its own", async () => {
    const { combat, carrier, gob } = await board({ items: [realItem("Predatory Grab", "Jungle Drake")] });
    expect(computeNpcMoveEntries(combat, carrier, [gob], 3)).toEqual([]);
    expect((await getPendingAgentTurn(combat)).npcMoveVocabulary).toEqual([]);
  });
});
