// tests/npc-punishing-momentum.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries, applyAgentDecision, getPendingAgentTurn, strideByPosture, registerCarryFallApplier } from "../scripts/dungeon-combat.mjs";
import { recordGrab, grabRecordOf, clearGrab, setCarryFallApplier } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { setCreatureLog, emptyLog, rollTurn } from "../scripts/creature-events.mjs";
import { buildNpcMoveVocabulary } from "../scripts/agent-candidates.mjs";
import { describeNpcMove } from "../scripts/npc-move-parse.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1864: Punishing Momentum. Real pf2e 8.7.2 text (the Wyvern's), the reviewed carry-table row.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const textOf = (actor) => fixture.entries.find((e) => e.name === "Punishing Momentum" && e.actors.includes(actor)).item.system.description.value;
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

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

const DIVE = { round: 1, index: 0, worldTime: 0, kind: "strike", name: "Powerful Dive", outcome: "success", targetIds: ["pc"], damagedIds: ["pc"], limb: "claw", grabbedIds: ["pc"] }; // #2397: the gate wants the grabbed id

/** A wyvern at (1,1) holding `pc` (west of it) Grabbed; `gob` far east. Powerful Dive is in its log unless `dive` is false. */
async function board({ dive = true, description, actor = "Wyvern", stinger = true, width = 30 } = {}) {
  const item = momentumItem(actor, description);
  const strike = stinger ? makeStrike(makeWeapon({ id: "stinger-w", slug: "stinger" })) : null;
  if (strike) for (const v of strike.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, speeds: { land: 20, fly: 60 }, items: [item], actions: strike ? [strike] : [] });
  carrier.actor.itemTypes.action = [item];
  const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character", conditions: ["grabbed"] });
  const gob = mk({ id: "gob", gx: width - 2, gy: 1, disposition: 1 });
  const others = [pc, gob];
  const combat = makeCombat(carrier, others, { picks: [], width });
  combat.turns = [carrier, ...others];
  combat.combatants = Object.assign([carrier, ...others], { get: (id) => [carrier, ...others].find((c) => c.id === id) });
  combat.round = 1;
  await recordGrab(combat, carrier, pc, { limb: "claw" });
  if (dive) await setCreatureLog(combat, "carrier", { ...emptyLog(), current: [DIVE] });
  return { combat, carrier, pc, gob, item, strike };
}

const entriesOf = (b) => computeNpcMoveEntries(b.combat, b.carrier, [b.pc, b.gob], 3);
const named = (entries, slug) => entries.find((e) => e.slug === slug);

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

describe("Punishing Momentum is offered only after a Powerful Dive grab this turn (#1864)", () => {
  it("offers the half-Speed Fly carry and the stinger Strike together", async () => {
    const b = await board();
    const entries = entriesOf(b);
    const fly = named(entries, "punishing-momentum");
    expect(fly).toMatchObject({ kind: "move", mode: "fly", feet: 30, carrying: "pc", carryAction: true });
    const stinger = named(entries, "punishing-momentum:stinger");
    expect(stinger).toMatchObject({ kind: "strike", variant: "stinger", cost: 1, strikeOptions: [{ posture: "approach", targetId: "pc" }] });
  });

  it("the model-facing vocabulary lists both options with a description", async () => {
    const b = await board();
    const vocab = buildNpcMoveVocabulary({
      npcMoveEntries: entriesOf(b),
      opponents: [{ id: "pc", name: "Pc", distanceSquares: 1 }, { id: "gob", name: "Gob", distanceSquares: 28 }],
      describe: (entry, { posture, targetName }) => describeNpcMove(entry.plan, { mode: entry.mode, feet: entry.feet, posture, targetName, carrying: entry.carrying ?? null, carryAction: entry.carryAction === true, variant: entry.variant ?? null }),
    });
    expect(vocab.map((v) => `${v.slug}|${v.targetId}`)).toEqual(expect.arrayContaining(["punishing-momentum|gob", "punishing-momentum:stinger|pc"]));
    expect(vocab.find((v) => v.variant === "stinger").summary).toMatch(/stinger.*\+2 circumstance/i);
    expect(vocab.find((v) => !v.variant && v.slug === "punishing-momentum").summary).toMatch(/carrying pc.*drops the creature/i);
  });

  it.each([
    ["no Powerful Dive event this turn", { dive: false }],
    ["a drifted text", { description: "<p>The wyvern can Fly at full Speed while holding the creature.</p>" }],
  ])("is not offered with %s", async (_label, opts) => {
    const b = await board(opts);
    expect(named(entriesOf(b), "punishing-momentum")).toBeUndefined();
    expect(named(entriesOf(b), "punishing-momentum:stinger")).toBeUndefined();
  });

  it("is not offered when the Powerful Dive was last turn", async () => {
    const b = await board();
    await setCreatureLog(b.combat, "carrier", rollTurn({ ...emptyLog(), current: [DIVE] }));
    expect(entriesOf(b).filter((e) => e.slug.startsWith("punishing-momentum"))).toEqual([]);
  });

  it("is not offered with no live grab record, or after the creature Escapes", async () => {
    const b = await board();
    await clearGrab(b.combat, "carrier");
    expect(entriesOf(b).filter((e) => e.slug.startsWith("punishing-momentum"))).toEqual([]);
  });

  it("is not offered with an unreadable or malformed log (fails closed)", async () => {
    const b = await board();
    const real = b.combat.getFlag;
    b.combat.getFlag = (m, key) => { if (key === "creatureEvents") throw new Error("boom"); return real(m, key); };
    expect(entriesOf(b).filter((e) => e.slug.startsWith("punishing-momentum"))).toEqual([]);
    b.combat.getFlag = (m, key) => (key === "creatureEvents" ? "garbage" : real(m, key));
    expect(entriesOf(b).filter((e) => e.slug.startsWith("punishing-momentum"))).toEqual([]);
  });

  it("the stinger option needs a ready stinger Strike; the Fly option does not", async () => {
    const b = await board({ stinger: false });
    expect(named(entriesOf(b), "punishing-momentum")).toBeTruthy();
    expect(named(entriesOf(b), "punishing-momentum:stinger")).toBeUndefined();
  });

  it("every Powerful Dive wording (the real texts of all four creatures) matches a row", async () => {
    for (const actor of ["Wyvern", "Bloom Wyvern", "Minognos-Ushad", "Bloodwing"]) {
      const b = await board({ actor });
      expect(named(entriesOf(b), "punishing-momentum"), actor).toBeTruthy();
    }
  });

  it("an ordinary Fly move by the wyvern does not carry the creature (the row is not a passive carry)", async () => {
    const b = await board();
    expect(await strideByPosture(b.combat, b.carrier, "approach", b.gob, { mode: "fly" })).toBe("moved");
    expect(grabRecordOf(b.combat, "carrier")).toBeNull();
    expect(cellOf(b.carrier).gx).toBe(1 + 12); // full 60 ft, not half
  });
});

describe("the Fly option (#1864)", () => {
  async function fly(mutate) {
    const b = await board();
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "punishing-momentum", targetId: "gob" }];
    await getPendingAgentTurn(b.combat);
    if (mutate) mutate(b);
    await applyAgentDecision(b.combat, "carrier", "npcMove:pm1:approach:gob", "r");
    return b;
  }

  it("flies at half Speed, then the creature lands beside the carrier with the grab and Grabbed removed", async () => {
    const b = await fly();
    expect(cellOf(b.carrier).gx).toBe(1 + 6); // 60 ft fly Speed halved
    expect(b.carrier.token.elevation).toBe(10);
    expect(cheb(cellOf(b.pc), cellOf(b.carrier))).toBe(1);
    expect(b.pc.token.elevation).toBe(0); // dropped to the ground
    expect(grabRecordOf(b.combat, "carrier")).toBeNull();
    expect(b.pc.actor.conditions.map((c) => c.slug)).not.toContain("grabbed");
    expect(turnState(b.combat).actionsRemaining).toBe(2);
  });

  it("#1868: the dropped creature takes the fall from the carrier's flight height (10 ft: 5 bludgeoning, Prone) and no 'by hand' note is left", async () => {
    registerCarryFallApplier();
    try {
      globalThis.CONFIG = { ...(globalThis.CONFIG ?? {}), Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { this.total = Number.parseInt(this.f, 10); return this; } }] } };
      const b = await fly((x) => { x.pc.actor.applyDamage = vi.fn(async () => {}); });
      expect(b.pc.actor.applyDamage).toHaveBeenCalledTimes(1);
      expect(b.pc.actor.applyDamage.mock.calls[0][0].damage.total).toBe(5);
      expect(b.pc.actor.conditions.map((c) => c.slug)).toContain("prone");
      const notes = globalThis.ChatMessage?.create?.mock?.calls?.map(([m]) => m.content).join("") ?? "";
      expect(notes).not.toContain("apply any falling damage by hand");
    } finally {
      setCarryFallApplier(null);
    }
  });

  it("a disrupted move still sets the creature down and releases it", async () => {
    const b = await fly((x) => {
      x.carrier.token.move = vi.fn(async () => false);
      x.carrier.token.update = vi.fn(async () => false);
    });
    expect(grabRecordOf(b.combat, "carrier")).toBeNull();
    expect(b.pc.actor.conditions.map((c) => c.slug)).not.toContain("grabbed");
  });
});

describe("the stinger option (#1864)", () => {
  async function sting(id = "npcMove:pm1:approach:pc:stinger") {
    const b = await board();
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "punishing-momentum:stinger", targetId: "pc" }];
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "carrier", id, "r");
    return b;
  }

  it("Strikes the held creature with the stinger at +2 circumstance on the attack roll only, without moving or releasing", async () => {
    const b = await sting();
    const [call] = b.strike.variants[0].roll.mock.calls;
    expect(call[0].target.document).toBe(b.pc.token);
    expect(call[0].modifiers).toHaveLength(1);
    expect(call[0].modifiers[0]).toMatchObject({ modifier: 2, type: "circumstance" });
    expect(b.strike.damage).not.toHaveBeenCalledWith(expect.objectContaining({ modifiers: expect.anything() }));
    expect(cellOf(b.carrier)).toEqual({ gx: 1, gy: 1 });
    expect(grabRecordOf(b.combat, "carrier")).toMatchObject({ targetId: "pc" });
    expect(b.pc.actor.conditions.map((c) => c.slug)).toContain("grabbed");
    expect(turnState(b.combat).actionsRemaining).toBe(2);
    expect(turnState(b.combat).mapIncrement).toBe(1);
  });

  it("uses the turn's current multiple attack penalty variant", async () => {
    const b = await board();
    const state = b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState");
    state.mapIncrement = 1;
    state.maneuverPicks = [{ type: "npcMove", slug: "punishing-momentum:stinger", targetId: "pc" }];
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "carrier", "npcMove:pm1:approach:pc:stinger", "r");
    expect(b.strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(b.strike.variants[0].roll).not.toHaveBeenCalled();
  });

  it("only the held creature is a legal target: a creature that is not held is refused and nothing is rolled", async () => {
    const b = await board();
    b.gob.token.x = 2 * G; b.gob.token.y = 1 * G; // adjacent and in reach, but not held
    const entries = computeNpcMoveEntries(b.combat, b.carrier, [b.pc, b.gob], 3);
    expect(named(entries, "punishing-momentum:stinger").strikeOptions.map((o) => o.targetId)).toEqual(["pc"]);
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "punishing-momentum:stinger", targetId: "gob" }];
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "carrier", "npcMove:pm1:approach:gob:stinger", "r");
    expect(b.strike.variants[0].roll).not.toHaveBeenCalled();
  });

  it("is not offered when the held creature is out of the stinger's reach", async () => {
    const b = await board();
    b.pc.token.x = 5 * G;
    expect(named(entriesOf(b), "punishing-momentum:stinger")).toBeUndefined();
  });
});
