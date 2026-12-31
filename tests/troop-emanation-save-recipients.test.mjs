import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveAreaSegmentRecipients } from "../scripts/combat-leaves-2.mjs";
import { executeKillAura } from "../scripts/npc-trigger-abilities.mjs";
import { executeUnleashPsyche } from "../scripts/unleash-psyche.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4431 item 8 (#4393 audit): the emanation save routes (Thus Always to Tyrants' kill aura, Unleash Psyche) take every troop SEGMENT inside the emanation, each judged by its own
// token and saving on its own ("make any checks or saves separately for each segment", NPC Core p. 231). LIVE shape (#4448): a troop's segment actors share the base actor id.
beforeEach(() => stubGlobals());

function world(cells, { troopDisposition = -1 } = {}) {
  const bearer = plainCombatant("bearer", 0, 0, { disposition: 1 });
  const t = troopCombatant("tr", cells, { size: 1, disposition: troopDisposition });
  t.actors.forEach((a) => { a.id = "a-base"; });
  const combat = makeCombat([bearer, t.combatant], t.tokens);
  combat.combatants = [bearer, t.combatant];
  return { bearer, t, combat };
}
const segs = (list) => list.map((c) => c.segmentTokenId ?? null);

describe("resolveAreaSegmentRecipients (#4431)", () => {
  it("returns each troop segment inside the radius by its OWN token; a segment outside is left out even when the lead token is inside", () => {
    const w = world([[2, 0], [12, 0]]); // lead 2 squares (10 ft) out, the other 12 squares
    const { enemies } = resolveAreaSegmentRecipients(w.combat, w.bearer, 30);
    expect(segs(enemies)).toEqual([w.t.tokens[0].id]);
  });
  it("includes a segment inside when the LEAD token is outside", () => {
    const w = world([[12, 0], [2, 0]]);
    const { enemies } = resolveAreaSegmentRecipients(w.combat, w.bearer, 30);
    expect(segs(enemies)).toEqual([w.t.tokens[1].id]);
  });
  it("both segments inside: two entries sharing the combatant id, each its own actor token", () => {
    const w = world([[2, 0], [3, 0]]);
    const { enemies } = resolveAreaSegmentRecipients(w.combat, w.bearer, 30);
    expect(enemies.map((e) => e.id)).toEqual(["tr", "tr"]);
    expect(segs(enemies)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
  });
  it("a plain creature is one entry as before; allies and enemies are still split", () => {
    const w = world([[2, 0], [3, 0]]);
    const friend = plainCombatant("friend", 1, 1, { disposition: 1 });
    w.combat.combatants = [w.bearer, friend, w.t.combatant];
    const { allies, enemies } = resolveAreaSegmentRecipients(w.combat, w.bearer, 30);
    expect(allies.map((c) => c.id)).toEqual(["friend"]);
    expect(enemies).toHaveLength(2);
  });
});

// Far-edge rule (NPC Core p. 231; #2530): a segment is caught by an emanation only when fully within. Added late, after the implementation.
describe("a 2x2 segment half inside the emanation is not caught (#4431)", () => {
  it("squares 5-6 (far edge 30 ft) is caught; squares 6-7 (near 25, far 35) is not", () => {
    const bearer = plainCombatant("bearer", 0, 0, { disposition: 1 });
    const t = troopCombatant("tr", [[5, 0], [6, 0]], { size: 2, disposition: -1 });
    t.actors.forEach((a) => { a.id = "a-base"; });
    const combat = makeCombat([bearer, t.combatant], t.tokens);
    combat.combatants = [bearer, t.combatant];
    expect(segs(resolveAreaSegmentRecipients(combat, bearer, 30).enemies)).toEqual([t.tokens[0].id]);
  });
});

describe("Unleash Psyche against a troop (#4431)", () => {
  const entry = { psyche: { damage: { feet: 30, save: { stat: "reflex", dc: 20 }, formula: "2d6", type: "mental" } } };
  it("every segment inside saves on its own and the failing one takes the damage on its own actor", async () => {
    const w = world([[2, 0], [3, 0]]);
    const rollSave = vi.fn(async (_r, target) => (target.segmentTokenId === w.t.tokens[0].id ? "failure" : "success"));
    const applyFullDamage = vi.fn(async () => {});
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.f = f; } async evaluate() { return this; } }] } };
    const reactor = { ...w.bearer, actor: { ...w.bearer.actor, system: { attributes: { hp: { value: 10, max: 100 } }, traits: { value: [] } }, itemTypes: { effect: [] }, createEmbeddedDocuments: async () => [], deleteEmbeddedDocuments: async () => [] } };
    await executeUnleashPsyche({ combat: w.combat, reactor, item: { name: "Unleash Psyche", system: { traits: { value: [] } } }, entry }, { emanation: resolveAreaSegmentRecipients, rollSave, applyFullDamage, applyCondition: vi.fn(), postUsage: vi.fn() });
    expect(rollSave).toHaveBeenCalledTimes(2);
    expect(applyFullDamage).toHaveBeenCalledTimes(1);
    expect(applyFullDamage.mock.calls[0][1].segmentTokenId).toBe(w.t.tokens[0].id);
  });
});

describe("the kill aura against a troop (#4431)", () => {
  it("each enemy segment inside saves; an ally troop gets the effect once, not once per segment", async () => {
    const w = world([[2, 0], [3, 0]]);
    const ally = troopCombatant("al", [[1, 1], [2, 1]], { size: 1, disposition: 1 });
    ally.actors.forEach((a) => { a.id = "a-ally-base"; });
    w.combat.combatants = [w.bearer, w.t.combatant, ally.combatant];
    const entry = { save: { stat: "will", dc: 20 }, effects: [{ to: "alliesInEmanation", uuid: "u1" }, { to: "enemiesInEmanation", uuid: "u2", on: ["failure", "criticalFailure"] }] };
    const item = { name: "Thus Always to Tyrants", system: { traits: { value: [] }, description: { value: "<p>@Template[type:emanation|distance:30]</p>" } } };
    const rollSave = vi.fn(async () => "failure");
    const createEffectItem = vi.fn(async () => {});
    const deps = { emanation: resolveAreaSegmentRecipients, rollSave, loadEffect: async () => ({ toObject: () => ({}) }), effectSource: () => ({ flags: {}, system: {} }), createEffectItem, postUsage: vi.fn() };
    const reactor = { ...w.bearer, actor: { ...w.bearer.actor, system: { ...w.bearer.actor.system, attributes: { hp: { value: 10, max: 30 } } } } };
    await executeKillAura({ combat: w.combat, reactor, subject: { isDefeated: true }, item, entry }, deps);
    expect(rollSave).toHaveBeenCalledTimes(2); // two enemy segments
    expect(createEffectItem).toHaveBeenCalledTimes(2 + 1); // one effect on each failing enemy segment, ONE on the ally troop
  });
});

describe("wiring (#4431)", () => {
  it("both emanation save callers get the per-segment resolver", () => {
    expect(readFileSync(new URL("../scripts/combat-ability-reactions.mjs", import.meta.url), "utf8")).toMatch(/emanation: resolveAreaSegmentRecipients,/);
    expect(readFileSync(new URL("../scripts/combat-spell-executors.mjs", import.meta.url), "utf8")).toMatch(/emanation: resolveAreaSegmentRecipients, rollSave: rollNpcAbilitySave/);
  });
});
