// #2353: recovering from Light of Avarice's sickness: a 1-action Retch with a Will DC 29 save instead of a Fortitude save. The
// Sickened rule (conditions pack): a success reduces the value by 1, a critical success by 2. Reaching 0 ends the Slowed and grants a
// 24-hour immunity; a failed retch spends the action and changes nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { retchOutcome, withRetchCandidates, executeRetch } from "../scripts/light-of-avarice-retch.mjs";
import { reconcileActor } from "../scripts/light-of-avarice-conditions.mjs";
import { eligibleItems, castItems } from "../scripts/light-of-avarice-cast.mjs";
import { MID, makeItem, makeActor, makeCombat, tokenFor, makeGate, loaEffects, immunityEffects, grantedValues, useSpies } from "./helpers/light-of-avarice-world.mjs";

useSpies(vi.fn);
const NOW = 5000;
const glow = (over = {}) => ({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60, combatId: "combat1", expiresAtRound: 13, ...over });
const sword = (over = {}) => makeItem({ name: "Longsword", type: "weapon", carryType: "held", handsHeld: 1, flag: glow(), ...over });
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

/** A sickened creature: `items` glowing, its effects created, in a combat. */
async function sickened({ items = [sword()], hasPlayerOwner = false, outcome = "success" } = {}) {
  const actor = makeActor({ id: "victim", name: "Victim", type: "npc", items, hasPlayerOwner });
  const token = tokenFor(actor, { id: "victimTok", gx: 1, disposition: 1 });
  const { combat, rows } = makeCombat({ tokens: [token], combatants: [{ actor, token }] });
  await reconcileActor(actor, NOW);
  const rollSave = vi.fn(async () => outcome);
  const deps = { rollSaveWithReactions: rollSave, worldTime: () => NOW };
  return { actor, combat, combatant: rows[0], deps, rollSave, items };
}

describe("retchOutcome (the Sickened rule: success -1, critical success -2, never below 0)", () => {
  it.each([
    ["criticalSuccess", 2, 0], ["success", 2, 1], ["failure", 2, 2], ["criticalFailure", 2, 2],
    ["criticalSuccess", 1, 0], ["success", 1, 0], ["failure", 1, 1], ["criticalFailure", 1, 1],
  ])("%s at Sickened %i leaves %i", (outcome, value, expected) => {
    expect(retchOutcome(outcome, value)).toEqual({ newValue: expected });
  });

  it("an unreadable outcome changes nothing", () => {
    expect(retchOutcome(null, 2)).toEqual({ newValue: 2 });
    expect(retchOutcome(undefined, 2)).toEqual({ newValue: 2 });
    expect(retchOutcome("bogus", 2)).toEqual({ newValue: 2 });
  });
});

describe("withRetchCandidates", () => {
  const list = () => [{ id: "stride", type: "stride" }, { id: "endTurn", type: "endTurn" }];

  it("adds a 1-action Retch before End turn for an AI creature with the effect", async () => {
    const { combat, combatant } = await sickened();
    const out = withRetchCandidates(list(), combat, combatant, 3);
    expect(out.map((c) => c.type)).toEqual(["stride", "retch", "endTurn"]);
    const retch = out.find((c) => c.type === "retch");
    expect(retch).toMatchObject({ id: "retch:lightOfAvarice", cost: 1, dc: 29 });
    expect(retch.summary).toMatch(/Will DC 29/);
  });

  it("appends it when the list has no End turn", async () => {
    const { combat, combatant } = await sickened();
    expect(withRetchCandidates([{ id: "x", type: "stride" }], combat, combatant, 3).map((c) => c.type)).toEqual(["stride", "retch"]);
  });

  it("is not offered without the effect, with no action left, or to a player-controlled creature", async () => {
    const plain = makeActor({ id: "p", items: [] });
    const tok = tokenFor(plain, { id: "pt" });
    const { combat, rows } = makeCombat({ tokens: [tok], combatants: [{ actor: plain, token: tok }] });
    expect(withRetchCandidates(list(), combat, rows[0], 3)).toEqual(list());
    const s = await sickened();
    expect(withRetchCandidates(list(), s.combat, s.combatant, 0)).toEqual(list());
    const pc = await sickened({ hasPlayerOwner: true });
    expect(withRetchCandidates(list(), pc.combat, pc.combatant, 3)).toEqual(list());
  });

  it("is offered once however many glowing items the creature holds", async () => {
    const { combat, combatant } = await sickened({ items: [sword({ name: "A" }), sword({ name: "B" })] });
    expect(withRetchCandidates(list(), combat, combatant, 3).filter((c) => c.type === "retch")).toHaveLength(1);
  });

  it("never throws on a half-built combatant", () => {
    expect(withRetchCandidates(list(), null, null, 3)).toEqual(list());
    expect(withRetchCandidates(list(), {}, { actor: {} }, 3)).toEqual(list());
  });
});

describe("executeRetch", () => {
  it("rolls Will against the effect's own DC (29) for the creature itself", async () => {
    const s = await sickened();
    await executeRetch(s.combat, s.combatant, s.deps);
    expect(s.rollSave).toHaveBeenCalledTimes(1);
    const [, source, target, slug, dc] = s.rollSave.mock.calls[0];
    expect(source).toBe(s.combatant);
    expect(target).toBe(s.combatant);
    expect([slug, dc]).toEqual(["will", 29]);
  });

  it("a success on Sickened 2 leaves Sickened 1 and the Slow in place, one effect, no immunity", async () => {
    const s = await sickened({ outcome: "success" });
    const out = await executeRetch(s.combat, s.combatant, s.deps);
    expect(out).toMatchObject({ performed: true, attacks: 0 });
    const effects = loaEffects(s.actor);
    expect(effects).toHaveLength(1);
    expect(grantedValues(effects[0])).toEqual({ sickened: 1, slowed: 1 });
    expect(effects[0].flags[MID].lightOfAvariceEffect).toMatchObject({ itemId: s.items[0].id, sickenedValue: 1, retchDc: 29, sourceTokenId: "demonTok" });
    expect(immunityEffects(s.actor)).toEqual([]);
    expect(out.text).toMatch(/Sickened 1/);
  });

  it("a critical success on Sickened 2 reaches 0: the effect (and its Slow) ends and a 24-hour immunity is granted", async () => {
    const s = await sickened({ outcome: "criticalSuccess" });
    const out = await executeRetch(s.combat, s.combatant, s.deps);
    expect(loaEffects(s.actor)).toEqual([]);
    const immune = immunityEffects(s.actor);
    expect(immune).toHaveLength(1);
    expect(immune[0].system.duration).toMatchObject({ value: 24, unit: "hours" });
    expect(immune[0].system.start.value).toBe(NOW);
    expect(out.text).toMatch(/immune/i);
    expect(out.text).toMatch(/Slowed/);
  });

  it("two successes in a row take Sickened 2 to 0, ending the Slow and granting the immunity", async () => {
    const s = await sickened({ outcome: "success" });
    await executeRetch(s.combat, s.combatant, s.deps);
    await executeRetch(s.combat, s.combatant, s.deps);
    expect(loaEffects(s.actor)).toEqual([]);
    expect(immunityEffects(s.actor)).toHaveLength(1);
  });

  it("a success on Sickened 1 reaches 0 (a critical success on 1 clamps at 0 too)", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const s = await sickened({ outcome });
      await executeRetch(s.combat, s.combatant, s.deps); // 2 -> 1 or 0
      if (outcome === "success") await executeRetch(s.combat, s.combatant, s.deps); // 1 -> 0
      expect(loaEffects(s.actor), outcome).toEqual([]);
      expect(immunityEffects(s.actor), outcome).toHaveLength(1);
    }
  });

  it.each(["failure", "criticalFailure"])("a %s spends the action (performed) and changes nothing", async (outcome) => {
    const s = await sickened({ outcome });
    const before = loaEffects(s.actor).map((e) => e.id);
    const out = await executeRetch(s.combat, s.combatant, s.deps);
    expect(out.performed).toBe(true);
    expect(loaEffects(s.actor).map((e) => e.id)).toEqual(before);
    expect(grantedValues(loaEffects(s.actor)[0])).toEqual({ sickened: 2, slowed: 1 });
    expect(immunityEffects(s.actor)).toEqual([]);
  });

  it("with two glowing items the one sickness is retched away at once: both effects drop together, one immunity", async () => {
    const s = await sickened({ items: [sword({ name: "A" }), sword({ name: "B" })], outcome: "success" });
    await executeRetch(s.combat, s.combatant, s.deps);
    expect(loaEffects(s.actor).map((e) => grantedValues(e).sickened)).toEqual([1, 1]);
    await executeRetch(s.combat, s.combatant, s.deps);
    expect(loaEffects(s.actor)).toEqual([]);
    expect(immunityEffects(s.actor)).toHaveLength(1);
  });

  it("does nothing (action unspent) with no effect, or when the Will save cannot be rolled", async () => {
    const plain = makeActor({ id: "p" });
    const tok = tokenFor(plain, { id: "pt" });
    const { combat, rows } = makeCombat({ tokens: [tok], combatants: [{ actor: plain, token: tok }] });
    expect((await executeRetch(combat, rows[0], { rollSaveWithReactions: vi.fn(async () => "success"), worldTime: () => NOW })).performed).toBe(false);
    const s = await sickened();
    s.rollSave.mockResolvedValue(null);
    expect((await executeRetch(s.combat, s.combatant, s.deps)).performed).toBe(false);
    expect(grantedValues(loaEffects(s.actor)[0])).toEqual({ sickened: 2, slowed: 1 });
  });

  it("a failed recreate leaves the old effect and spends nothing", async () => {
    const s = await sickened({ outcome: "success" });
    s.actor.createEmbeddedDocuments = async () => { throw new Error("denied"); };
    const out = await executeRetch(s.combat, s.combatant, s.deps);
    expect(out.performed).toBe(false);
    expect(grantedValues(loaEffects(s.actor)[0])).toEqual({ sickened: 2, slowed: 1 });
  });

  it("a reconcile that starts while the retch is rewriting waits for it: one delete, one effect left at Sickened 1", async () => {
    const s = await sickened({ outcome: "success" });
    const gate = makeGate();
    const original = s.actor.deleteEmbeddedDocuments;
    s.actor.deleteEmbeddedDocuments = vi.fn(async (...args) => { await new Promise((r) => gate.defer(r)); return original(...args); });
    const retch = executeRetch(s.combat, s.combatant, s.deps);
    await tick(); await tick();
    expect(gate.pending).toHaveLength(1); // the new effect exists, the old one is not yet deleted
    const overlapping = reconcileActor(s.actor, NOW);
    await tick(); await tick();
    expect(s.actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    while (gate.pending.length) { gate.release(); await tick(); }
    await Promise.all([retch, overlapping]);
    expect(s.actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const effects = loaEffects(s.actor);
    expect(effects).toHaveLength(1);
    expect(grantedValues(effects[0]).sickened).toBe(1);
  });

  it("after the immunity a creature stays unaffected: the pass does not recreate the effect, and a later cast gives the item a glow but no condition", async () => {
    const s = await sickened({ outcome: "criticalSuccess" });
    await executeRetch(s.combat, s.combatant, s.deps);
    await reconcileActor(s.actor, NOW);
    expect(loaEffects(s.actor)).toEqual([]);
    // a later cast by the same demon at an item the immune creature holds
    const demon = makeActor({ id: "demonActor", name: "Nalfeshnee", traitList: ["demon"] });
    const dTok = tokenFor(demon, { id: "demonTok", gx: 0, disposition: -1 });
    const fresh = sword({ name: "Fresh", flag: undefined });
    s.actor.addItem(fresh);
    s.items[0].system.equipped = { carryType: "stowed", handsHeld: 0 };
    const c = makeCombat({ tokens: [dTok, s.combatant.token], combatants: [{ actor: demon, token: dTok }, { actor: s.actor, token: s.combatant.token }] });
    const rows = eligibleItems(c.combat, c.rows[0], { rangeFeet: 60, now: NOW }).filter((r) => r.item.id === fresh.id);
    const roll = vi.fn(async () => "failure");
    await castItems(c.combat, c.rows[0], rows, { op: "lightOfAvarice", rangeFeet: 60, maxItems: 4, glowSeconds: 60, saveDc: 34 }, { rollSaveWithReactions: roll, worldTime: () => NOW });
    expect(roll).not.toHaveBeenCalled();
    expect(loaEffects(s.actor)).toEqual([]);
  });

  it("never throws: a deleted actor mid-retch is an unperformed action", async () => {
    const s = await sickened({ outcome: "success" });
    s.actor.deleteEmbeddedDocuments = async () => { throw new Error("actor deleted"); };
    s.actor.createEmbeddedDocuments = async () => { throw new Error("actor deleted"); };
    await expect(executeRetch(s.combat, s.combatant, s.deps)).resolves.toMatchObject({ performed: false });
  });
});
