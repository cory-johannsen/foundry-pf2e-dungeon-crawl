import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, getAgentTurnState, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { devourBonusFor } from "../scripts/last-strike-followups.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals, withConditions } from "./helpers/npc-strike-fixture.mjs";

// #2792, #2794, #2795: the whole path through the REAL seams. A live-shaped creature (Set traits, itemTypes.effect, Array conditions, hp.temp) makes a real
// Strike through applyAgentDecision (which records the turn's lastAction); the real candidate builder (getPendingAgentTurn) offers the reviewed follow-up
// only against that Strike's target; the real executor (applyAgentDecision on the offered id) applies it through the table, the executors and the deps bag.
// Stubs are only the dice and the saves. Drain Dreams (#2793) is run by the event-history table (#1688), so it is not offered here.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIXTURE = load("tests/fixtures/npc-last-strike-followups-8.7.2.json");
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const textOf = (name) => FIXTURE.items.find((i) => i.name === name).system.description.value;

beforeEach(() => {
  installStrikeGlobals();
  globalThis.game.time = { worldTime: 5000 };
  setGrabSaveTable(TABLE);
});

/** A PC in the live shape: hp with temp, Set traits, effects in `items` and `itemTypes.effect`, a Fortitude save whose result is the chat message the module reads. */
function pcAt(id, gx, gy, { traits = ["human", "humanoid"], saveOutcome = "failure", hp = 40, immuneBleed = false } = {}) {
  const c = opponent(id, gx, gy, { hp });
  withConditions(c, []);
  const effects = [];
  c.actor.itemTypes.effect = effects;
  c.actor.items = effects;
  c.actor.uuid = `Actor.${id}`;
  c.actor.system.attributes.hp.max = hp;
  c.actor.system.attributes.hp.temp = 0;
  c.actor.system.traits.value = [...traits];
  c.actor.traits = new Set(traits);
  c.actor.attributes.immunities = immuneBleed ? [{ type: "bleed", exceptions: [] }] : [];
  c.actor.applyDamage = vi.fn(async ({ damage }) => {
    if (!/persistent|bleed/.test(String(damage.formula))) { // #3058: the Strike's own damage comes off HP, as the system's applyDamage does (the Blood Draw bleed below is the rider's)
      c.actor.system.attributes.hp.value -= Number(damage.total ?? damage) || 0;
      return;
    }
    if (immuneBleed) return;
    if (/persistent|bleed/.test(String(damage.formula))) c.actor.conditions.push({ slug: "persistent-damage", system: { persistent: { damageType: "bleed" } } });
  });
  c.actor.saves.fortitude = {
    roll: vi.fn(async () => {
      game.messages.contents.push({ flags: { pf2e: { context: { outcome: saveOutcome } } }, rolls: [{ total: 15, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }] });
      return { total: 15, degreeOfSuccess: ["criticalFailure", "failure", "success", "criticalSuccess"].indexOf(saveOutcome) };
    }),
  };
  c.actor.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `fx${id}${effects.length}`, ...structuredClone(s) }; effects.push(e); return e; }));
  c.actor.deleteEmbeddedDocuments = vi.fn(async () => []);
  c.actor.update = vi.fn(async (patch) => { if ("system.attributes.hp.temp" in patch) c.actor.system.attributes.hp.temp = patch["system.attributes.hp.temp"]; });
  return c;
}

/** The creature with the follow-up item and a Strike of `limb` that lands `outcomes`; its own effects are recorded like a live actor's. */
function world({ name, limb, pcs, outcomes = ["success"], extraStrikes = [] }) {
  const item = ability({ name, description: textOf(name) });
  // the turn's picks carry the follow-up for the first PC: the candidate exists only once the vocabulary offers it
  const picks = [{ type: "npcSelf", slug: name.toLowerCase().replace(/ /g, "-"), targetId: pcs[0].id }];
  const w = setup({ item, strikes: [strike(limb, { outcomes }), ...extraStrikes], opponents: pcs, picks, actionsRemaining: 6, npcGx: 1, npcGy: 1 });
  const effects = [];
  w.npc.actor.itemTypes.effect = effects;
  w.npc.actor.items = [item, ...effects];
  w.npc.actor.uuid = "Actor.npc";
  w.npc.actor.system.attributes.hp = { value: 20, max: 60, temp: 0 };
  w.npc.actor.update = vi.fn(async (patch) => { if ("system.attributes.hp.temp" in patch) w.npc.actor.system.attributes.hp.temp = patch["system.attributes.hp.temp"]; });
  w.npc.actor.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `n${effects.length}`, ...structuredClone(s) }; effects.push(e); return e; }));
  w.item = item;
  w.effects = effects;
  return w;
}
const strikeAt = (w, limb, pc = "pc") => applyAgentDecision(w.combat, "npc", `strike:${limb}:${pc}`, "r");
const followups = async (w) => (await getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.family === "grabSave");
const take = (w, name) => applyAgentDecision(w.combat, "npc", `npcSelf:${w.item.id}:pc`, "r");

describe.each([
  ["Blood Draw", "proboscis", /takes 1d4 bleed damage \(1d6 if it is an animal\)/],
  ["Devour", "jaws", /takes 1d6 persistent bleed damage and the user gains \+2 to Demoralize it for 1 minute/],
  ["Taste Blood", "fangs", /\(a living humanoid\) makes a Fortitude DC 21 save or becomes Drained 1/],
])("%s is offered only straight after its Strike", (name, limb, summary) => {
  it("not before any Strike; offered against the Strike's target after a hit; not after a miss, another limb or another target", async () => {
    const pc = pcAt("pc", 2, 1);
    const other = pcAt("other", 1, 2);
    const claw = strike("claw", { outcomes: ["success"] });
    const w = world({ name, limb, pcs: [pc, other], extraStrikes: [claw] });
    expect(await followups(w)).toEqual([]); // no recorded Strike
    await strikeAt(w, limb);
    const offered = await followups(w);
    expect(offered.map((e) => [e.name, e.targetId])).toEqual([[name, "pc"]]);
    expect(offered[0].summary).toMatch(summary);
    expect(offered[0].summary).toMatch(new RegExp(`successful ${limb} Strike`));
    await strikeAt(w, limb, "other"); // a later Strike at another creature moves the offer
    expect((await followups(w)).map((e) => e.targetId)).toEqual(["other"]);
    await strikeAt(w, "claw", "pc"); // another limb: no longer offered
    expect(await followups(w)).toEqual([]);
  });
  it("not after a miss", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = world({ name, limb, pcs: [pc], outcomes: ["failure"] });
    await strikeAt(w, limb);
    expect(getAgentTurnState(w.combat, "npc").lastAction.strike.hit).toBe(false);
    expect(await followups(w)).toEqual([]);
  });
  it("a critical hit offers it too, and the follow-up is not a Strike, so it cannot follow itself", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = world({ name, limb, pcs: [pc], outcomes: ["criticalSuccess"] });
    await strikeAt(w, limb);
    expect((await followups(w)).map((e) => e.targetId)).toEqual(["pc"]);
    await take(w, name);
    expect(await followups(w)).toEqual([]);
  });
});

describe("Blood Draw end to end (#2792)", () => {
  it("the result card says the damage landed (the persistent bleed the system applied) or that an immune creature took none", async () => {
    for (const [immuneBleed, text] of [[false, /Hero|pc takes 1d4 bleed damage/], [true, /takes no bleed damage \(immune\)/]]) {
      const pc = pcAt("pc", 2, 1, { immuneBleed });
      const w = world({ name: "Blood Draw", limb: "proboscis", pcs: [pc] });
      await strikeAt(w, "proboscis");
      const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.item.id, targetId: "pc" });
      expect(r.text).toMatch(text);
      expect(r.tone).toBe(immuneBleed ? "failure" : "success");
    }
  });
  it("an animal takes 1d6 bleed through applyDamage, a human 1d4, and the card names the damage", async () => {
    for (const [traits, formula] of [[["animal"], "1d6"], [["human", "humanoid"], "1d4"]]) {
      const pc = pcAt("pc", 2, 1, { traits });
      const w = world({ name: "Blood Draw", limb: "proboscis", pcs: [pc] });
      await strikeAt(w, "proboscis");
      const before = pc.actor.applyDamage.mock.calls.length;
      await take(w, "Blood Draw");
      expect(pc.actor.applyDamage.mock.calls.length).toBe(before + 1);
      expect(pc.actor.applyDamage.mock.calls.at(-1)[0].damage.formula).toBe(`(${formula})[bleed]`);
      expect(w.item.toMessage).toHaveBeenCalledTimes(1);
      expect(pc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    }
  });
  it("a bleed-immune creature takes none (the system's own answer) and the action is still spent", async () => {
    const pc = pcAt("pc", 2, 1, { immuneBleed: true });
    const w = world({ name: "Blood Draw", limb: "proboscis", pcs: [pc] });
    await strikeAt(w, "proboscis");
    await take(w, "Blood Draw");
    expect(pc.actor.conditions).toEqual([]);
    const last = getAgentTurnState(w.combat, "npc").lastAction;
    expect(last.strike).toBeNull(); // the follow-up is recorded as the last action and is not a Strike
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
  });
});

describe("Devour end to end (#2794)", () => {
  it("1d6 persistent bleed, the +2 effect naming the target for 60 s of world time, and it survives the combat-end sweep", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = world({ name: "Devour", limb: "jaws", pcs: [pc] });
    await strikeAt(w, "jaws");
    await take(w, "Devour");
    expect(pc.actor.applyDamage.mock.calls.at(-1)[0].damage.formula).toBe("(1d6)[persistent,bleed]");
    expect(pc.actor.conditions.some((c) => c.slug === "persistent-damage")).toBe(true);
    expect(devourBonusFor(w.npc.actor, "pc", 5000)).toBe(2);
    expect(devourBonusFor(w.npc.actor, "other", 5000)).toBe(0);
    expect(devourBonusFor(w.npc.actor, "pc", 5060)).toBe(0);
    await cleanupAgentSelfEffectsPass(w.combat);
    expect(w.effects.filter((e) => e.flags?.[MODULE]?.devoured)).toHaveLength(1);
  });
});

describe("Taste Blood end to end (#2795)", () => {
  it.each([["failure", true], ["criticalFailure", true], ["success", false], ["criticalSuccess", false]])("%s: Drained 1 is %s; 5 temp HP and the 1-day immunity every time", async (saveOutcome, drained) => {
    const pc = pcAt("pc", 2, 1, { saveOutcome });
    const w = world({ name: "Taste Blood", limb: "fangs", pcs: [pc] });
    await strikeAt(w, "fangs");
    await take(w, "Taste Blood");
    expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(pc.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(21);
    expect(pc.actor.increaseCondition.mock.calls.some((c) => c[0] === "drained")).toBe(drained);
    expect(w.npc.actor.system.attributes.hp.temp).toBe(5);
    const fx = w.effects.find((e) => e.system?.rules?.[0]?.key === "TempHP");
    expect(fx.system.duration).toMatchObject({ value: 10, unit: "minutes" });
    expect(getNpcAbilityImmunityUntil(w.combat, w.item.id, "pc")).toBe(5000 + 86400);
  });
  it("not offered again within the day, offered again after it, and never for a non-humanoid, an undead or a Strike that dealt no damage", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = world({ name: "Taste Blood", limb: "fangs", pcs: [pc] });
    await strikeAt(w, "fangs");
    await take(w, "Taste Blood");
    await strikeAt(w, "fangs");
    expect(await followups(w)).toEqual([]); // immune for 1 day
    globalThis.game.time.worldTime = 5000 + 86400;
    expect((await followups(w)).map((e) => e.targetId)).toEqual(["pc"]);
    for (const traits of [["beast", "animal"], ["undead", "humanoid"]]) {
      const w2 = world({ name: "Taste Blood", limb: "fangs", pcs: [pcAt("pc", 2, 1, { traits })] });
      await strikeAt(w2, "fangs");
      expect(await followups(w2)).toEqual([]);
    }
    const w3 = world({ name: "Taste Blood", limb: "fangs", pcs: [pcAt("pc", 2, 1)] });
    await strikeAt(w3, "fangs");
    getAgentTurnState(w3.combat, "npc").lastAction.strike.dealtDamage = false; // the record says the Strike did no damage
    expect(await followups(w3)).toEqual([]);
  });
  it("Blood Draw and Devour do not need the damage (a hit that dealt none is still a successful Strike)", async () => {
    for (const [name, limb] of [["Blood Draw", "proboscis"], ["Devour", "jaws"]]) {
      const w = world({ name, limb, pcs: [pcAt("pc", 2, 1)] });
      await strikeAt(w, limb);
      getAgentTurnState(w.combat, "npc").lastAction.strike.dealtDamage = false;
      expect((await followups(w)).map((e) => e.targetId), name).toEqual(["pc"]);
    }
  });
});

// #3232: the LIVE persistent shape. pf2e 8.7.2 DamageInstance#total is 0 for a persistent (bleed) instance that is not evaluated as persistent, its dice
// are rolled but hidden, and applyDamage only puts the persistent-damage condition on the creature (no HP now). The fixtures above roll total 6; these
// run the same real entries with the live roll so a gate on `roll.total > 0` would read "immune".
describe.each([
  ["Blood Draw", "proboscis", /takes 1d4 bleed damage/],
  ["Devour", "jaws", /takes 1d6 persistent bleed damage/],
])("%s with the live persistent roll (total 0, hidden dice) (#3232)", (name, limb, landed) => {
  const liveRoll = () => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(formula) { this.formula = formula; }
      async evaluate() { this.total = 0; this.options = { evaluatePersistent: false }; this.dice = [{ results: [{ result: 4, active: true, hidden: true }] }]; return this; }
      async alter() { return this; }
    }];
  };
  it("the card says the bleed landed and the tone is success, as with the evaluated roll", async () => {
    liveRoll();
    const pc = pcAt("pc", 2, 1);
    const w = world({ name, limb, pcs: [pc] });
    await strikeAt(w, limb);
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.item.id, targetId: "pc" });
    expect(pc.actor.conditions.some((c) => c.slug === "persistent-damage")).toBe(true);
    expect(r.text).toMatch(landed);
    expect(r.text).not.toMatch(/immune/);
    expect(r.tone).toBe("success");
  });
  it("a bleed-immune creature still reads as taking none", async () => {
    liveRoll();
    const pc = pcAt("pc", 2, 1, { immuneBleed: true });
    const w = world({ name, limb, pcs: [pc] });
    await strikeAt(w, limb);
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.item.id, targetId: "pc" });
    expect(r.text).toMatch(/takes no .*bleed damage \(immune\)/);
    if (name === "Blood Draw") expect(r.tone).toBe("failure"); // Devour's effect on the user lands regardless, so its tone stays success
  });
});
