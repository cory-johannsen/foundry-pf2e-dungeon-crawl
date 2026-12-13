// #2379 Task 5 WIRING: Thundering Charge (Moose) and Ramming Speed (Bottlenose Dolphin) through the real decision path
// (applyAgentDecision -> npcMove executor -> applyPostHitSave), with the real pf2e 8.7.2 item text.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-strike-save-slice.json", import.meta.url), "utf8")).entries;
const MID = "pf2e-dungeon-crawl";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

function abilityOf(actor, name) {
  const f = slice.find((e) => e.actor === actor && e.name === name);
  const item = structuredClone(f.item);
  return { ...item, id: "ab1", slug: null, type: "action", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

/** A Strike whose attack posts `outcome` and whose damage roll is `dmg` (0 = a hit that dealt nothing). */
function strikeOf(slug, outcome, dmg) {
  const s = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  for (const v of s.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); });
  const roll = { total: dmg, instances: [{ type: "piercing", total: dmg }], alter: async () => roll };
  s.damage = vi.fn(async () => roll);
  s.critical = vi.fn(async () => roll);
  return s;
}

function board({ actor, name, limb, mode, outcome = "success", dmg = 6, save = "failure", size = "med", gx = 6 }) {
  const item = abilityOf(actor, name);
  const strike = strikeOf(limb, outcome, dmg);
  const npc = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: [strike], speed: 30 });
  if (mode === "swim") npc.actor.system.movement.speeds = { swim: { value: 30 } };
  const foe = makeCombatant({ id: "gob", gx, gy: 1, disposition: 1 });
  foe.actor.size = size;
  foe.actor.system.traits = { size: { value: size } };
  foe.actor.system.attributes.hp = { value: 40, max: 40, temp: 0 };
  foe.actor.applyDamage = vi.fn(async ({ damage }) => { foe.actor.system.attributes.hp.value -= damage.total ?? 0; });
  const roll = vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(save) }));
  foe.actor.saves = { fortitude: { roll }, reflex: { roll }, will: { roll } };
  const combat = makeCombat(npc, [foe], { picks: [{ type: "npcMove", slug: name.toLowerCase().replace(/ /g, "-"), targetId: "gob" }], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [npc, foe];
  return { item, npc, foe, combat, roll, strike };
}
const run = async (b) => {
  await applyAgentDecision(b.combat, "npc", "npcMove:ab1:approach:gob", "r");
  return b.combat.getFlag(MID, "agentLog").at(-1).result;
};
const conds = (foe) => foe.actor.increaseCondition.mock.calls.map(([slug, o]) => [slug, o?.value ?? null]);

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(d) { Object.assign(this, d); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 4; return this; } async alter() { return this; } toMessage = vi.fn(async () => {}); }];
});

describe("Thundering Charge (Moose): a creature DAMAGED by the antler Strike saves Fortitude 18 or is Stunned 1", () => {
  it("a damaging hit and a failed save: Stunned 1, and the card says so", async () => {
    const b = board({ actor: "Moose", name: "Thundering Charge", limb: "antler" });
    const result = await run(b);
    expect(b.roll).toHaveBeenCalledTimes(1);
    expect(b.roll.mock.calls[0][0].dc).toEqual({ value: 18 });
    expect(conds(b.foe)).toEqual([["stunned", 1]]);
    expect(result.text).toMatch(/Fortitude DC 18: failed/);
  });
  it("a critical failure is the same Stunned 1; a success applies nothing", async () => {
    const crit = board({ actor: "Moose", name: "Thundering Charge", limb: "antler", save: "criticalFailure" });
    await run(crit);
    expect(conds(crit.foe)).toEqual([["stunned", 1]]);
    const ok = board({ actor: "Moose", name: "Thundering Charge", limb: "antler", save: "success" });
    await run(ok);
    expect(conds(ok.foe)).toEqual([]);
    expect(ok.roll).toHaveBeenCalledTimes(1);
  });
  it("a hit that dealt no damage makes no save", async () => {
    const b = board({ actor: "Moose", name: "Thundering Charge", limb: "antler", dmg: 0 });
    const result = await run(b);
    expect(b.roll).not.toHaveBeenCalled();
    expect(conds(b.foe)).toEqual([]);
    expect(result.text).toMatch(/no damage/);
  });
  it("a miss makes no save; a Large target gets none either", async () => {
    const miss = board({ actor: "Moose", name: "Thundering Charge", limb: "antler", outcome: "failure" });
    await run(miss);
    expect(miss.roll).not.toHaveBeenCalled();
    const large = board({ actor: "Weremoose", name: "Thundering Charge", limb: "antler", size: "lg" });
    const result = await run(large);
    expect(large.roll).not.toHaveBeenCalled();
    expect(result.text).toMatch(/too large/);
  });
  it("the Weremoose's text is DC 17", async () => {
    const b = board({ actor: "Weremoose", name: "Thundering Charge", limb: "antler" });
    await run(b);
    expect(b.roll.mock.calls[0][0].dc).toEqual({ value: 17 });
  });
});

describe("Ramming Speed (Bottlenose Dolphin): a creature HIT by the snout Strike saves Fortitude 16 or is Slowed 1 for 1 round", () => {
  it("swims, hits, and a failed save gives Slowed 1 that expires in 1 round", async () => {
    const b = board({ actor: "Bottlenose Dolphin", name: "Ramming Speed", limb: "snout", mode: "swim" });
    const result = await run(b);
    expect(b.roll.mock.calls[0][0].dc).toEqual({ value: 16 });
    expect(conds(b.foe)).toEqual([["slowed", 1]]);
    expect(result.text).toMatch(/Fortitude DC 16: failed/);
    const expiry = b.combat.getFlag(MID, "npcAbilityExpiry") ?? [];
    expect(JSON.stringify(expiry)).toMatch(/slowed/);
  });
  it("a hit that dealt no damage still saves (the text says hit)", async () => {
    const b = board({ actor: "Bottlenose Dolphin", name: "Ramming Speed", limb: "snout", mode: "swim", dmg: 0 });
    await run(b);
    expect(b.roll).toHaveBeenCalledTimes(1);
    expect(conds(b.foe)).toEqual([["slowed", 1]]);
  });
  it("a Large target saves, a Huge one does not", async () => {
    const lg = board({ actor: "Bottlenose Dolphin", name: "Ramming Speed", limb: "snout", mode: "swim", size: "lg" });
    await run(lg);
    expect(lg.roll).toHaveBeenCalledTimes(1);
    const huge = board({ actor: "Bottlenose Dolphin", name: "Ramming Speed", limb: "snout", mode: "swim", size: "huge" });
    await run(huge);
    expect(huge.roll).not.toHaveBeenCalled();
  });
});
