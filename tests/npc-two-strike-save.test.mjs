// #2379 Task 4: Stunning Flurry (six hashes) and Aging Strikes through the REAL entry points (getPendingAgentTurn -> applyAgentDecision ->
// executeNpcTwoStrike -> executeTwoUnarmedStrikes), with the real pf2e 8.7.2 item text (tests/fixtures/npc-strike-save-slice.json).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setTwoStrikeTable, validateTwoStrikeTable, twoStrikeEntryFor } from "../scripts/npc-two-strike.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { irabelSetup, pending, turnState } from "./helpers/irabel-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-strike-save-slice.json").entries;
const TABLES = { "npc-gated-self-abilities": load("data/npc-gated-self-abilities.json"), "npc-two-strike-abilities": load("data/npc-two-strike-abilities.json") };
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => { setTwoStrikeTable(null); setGatedTable(null); });
afterEach(() => { setTwoStrikeTable(null); setGatedTable(null); vi.restoreAllMocks(); });

/** The real item `name` of `actor`, as an owned action item. */
function realItem(actor, name, id) {
  const f = slice.find((e) => e.actor === actor && e.name === name);
  const item = structuredClone(f.item);
  return { ...item, id, uuid: `Actor.irabel.Item.${id}`, slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

function board({ actor, name, outcomes = ["success", "success"], save = "failure", conditions = {}, damage = 8 } = {}) {
  const item = realItem(actor, name, "ab1");
  const s = irabelSetup({ flurry: item, withStance: false, outcomes, damage, critical: damage * 2 });
  const foe = s.foes[0];
  const roll = vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(save) }));
  foe.actor.saves = { fortitude: { roll }, reflex: { roll }, will: { roll } };
  foe.actor.getCondition = (slug) => (conditions[slug] > 0 ? { slug, value: conditions[slug] } : null); // live: an absent condition is null, a present valued one has value >= 1
  foe.actor.update = vi.fn(async (c) => { if (c["system.attributes.hp.value"] === 0) foe.actor.system.attributes.hp.value = 0; });
  const killed = [];
  foe.toggleDefeated = vi.fn(async function () { this.isDefeated = true; killed.push(foe.id); });
  // the foes are party characters (the fixture default): the module marks one dead by status, not by the defeat seam
  foe.actor.toggleStatusEffect = vi.fn(async (slug, o) => { if (slug === "dead" && o?.active) killed.push(foe.id); });
  return { ...s, item, foe, roll, killed };
}
const pickOf = (item) => ({ type: "npcSelf", slug: item.name.toLowerCase().replace(/ /g, "-"), targetId: "foe", rationale: "x" });
async function run(b) {
  turnState(b.combat).maneuverPicks = [pickOf(b.item)];
  await pending(api, b);
  await api.applyAgentDecision(b.combat, "irabel", `npcSelf:${b.item.id}:foe`, "r");
}
const conds = (foe) => foe.actor.increaseCondition.mock.calls.map(([slug, o]) => [slug, o?.value ?? null]);
const logText = (b) => JSON.stringify(b.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1));

describe("the table", () => {
  const { entries, problems } = validateTwoStrikeTable(TABLES["npc-two-strike-abilities"]);
  it("loads with no problems and holds Irabel's entry plus the six Stunning Flurry hashes and Aging Strikes", () => {
    expect(problems).toEqual([]);
    const flurries = entries.filter((e) => e.name === "Stunning Flurry");
    expect(flurries).toHaveLength(6);
    expect(entries.filter((e) => e.name === "Aging Strikes")).toHaveLength(1);
    expect(entries.some((e) => e.name === "Flurry of Blows")).toBe(true);
  });
  it.each([
    ["Abbot Tsujon", 39], ["Ghessa", 19], ["Ghessa (5-6)", 23], ["Iroran Mummy", 29], ["Kurobozu", 22], ["Monk of Kugaptee", 22], ["The Chewer", 22],
  ])("%s's real Stunning Flurry matches an entry whose save is Fortitude DC %i", (actor, dc) => {
    const entry = twoStrikeEntryFor(realItem(actor, "Stunning Flurry", "x"), entries);
    expect(entry?.save).toMatchObject({ type: "fortitude", dc, traits: ["incapacitation"] });
  });
  it("a changed text drops the entry", () => {
    const item = realItem("Kurobozu", "Stunning Flurry", "x");
    item.system.description.value += "<p>Extra.</p>";
    expect(twoStrikeEntryFor(item, entries)).toBeNull();
  });
});

describe("Stunning Flurry (both Strikes must hit)", () => {
  it("both hit: combined damage, Fortitude DC 22 with the incapacitation trait, Stunned 1 on a failure", async () => {
    const b = board({ actor: "Kurobozu", name: "Stunning Flurry" });
    await run(b);
    expect(b.foe.actor.applied).toHaveLength(1); // combined
    const arg = b.roll.mock.calls[0][0];
    expect(arg.dc).toEqual({ value: 22 });
    expect(arg.extraRollOptions).toContain("incapacitation");
    expect(conds(b.foe)).toEqual([["stunned", 1]]);
  });
  it("a critical failure gives Stunned 3; a success none", async () => {
    const crit = board({ actor: "Kurobozu", name: "Stunning Flurry", save: "criticalFailure" });
    await run(crit);
    expect(conds(crit.foe)).toEqual([["stunned", 3]]);
    const ok = board({ actor: "Kurobozu", name: "Stunning Flurry", save: "success" });
    await run(ok);
    expect(conds(ok.foe)).toEqual([]);
    expect(ok.roll).toHaveBeenCalledTimes(1);
  });
  it("only one Strike hit: no save", async () => {
    const b = board({ actor: "Kurobozu", name: "Stunning Flurry", outcomes: ["success", "failure"] });
    await run(b);
    expect(b.roll).not.toHaveBeenCalled();
    expect(conds(b.foe)).toEqual([]);
  });
  it("does not offer the Monk of Kugaptee's text unless it matches (hash pinned)", async () => {
    const b = board({ actor: "Monk of Kugaptee", name: "Stunning Flurry" });
    await run(b);
    expect(b.roll.mock.calls[0][0].dc).toEqual({ value: 22 });
  });
});

describe("Abbot Tsujon's Stunning Flurry (either Strike that hits and deals damage)", () => {
  it("one hit that deals damage saves (DC 39)", async () => {
    const b = board({ actor: "Abbot Tsujon", name: "Stunning Flurry", outcomes: ["success", "failure"] });
    await run(b);
    expect(b.roll.mock.calls[0][0].dc).toEqual({ value: 39 });
    expect(conds(b.foe)).toEqual([["stunned", 1]]);
  });
  it("two misses make no save", async () => {
    const b = board({ actor: "Abbot Tsujon", name: "Stunning Flurry", outcomes: ["failure", "failure"] });
    await run(b);
    expect(b.roll).not.toHaveBeenCalled();
  });
  it("a hit that deals no damage (the damage was resisted away) makes no save", async () => {
    const b = board({ actor: "Abbot Tsujon", name: "Stunning Flurry", outcomes: ["success", "failure"], damage: 0 });
    await run(b);
    expect(b.roll).not.toHaveBeenCalled();
  });
});

describe("Aging Strikes (separate damage; Clumsy, Drained and Enfeebled climb)", () => {
  it("both hit: each Strike's own damage, then a failure makes the three conditions 1", async () => {
    const b = board({ actor: "Bythos", name: "Aging Strikes" });
    await run(b);
    expect(b.foe.actor.applied).toHaveLength(2); // not combined
    expect(b.roll.mock.calls[0][0].dc).toEqual({ value: 37 });
    expect(conds(b.foe).sort()).toEqual([["clumsy", 1], ["drained", 1], ["enfeebled", 1]]);
    expect(turnState(b.combat).actionsRemaining).toBe(1);
  });
  it("a critical failure makes them 2; a success none; one hit makes no save", async () => {
    const crit = board({ actor: "Bythos", name: "Aging Strikes", save: "criticalFailure" });
    await run(crit);
    expect(conds(crit.foe).sort()).toEqual([["clumsy", 2], ["drained", 2], ["enfeebled", 2]]);
    const ok = board({ actor: "Bythos", name: "Aging Strikes", save: "success" });
    await run(ok);
    expect(conds(ok.foe)).toEqual([]);
    const one = board({ actor: "Bythos", name: "Aging Strikes", outcomes: ["success", "failure"] });
    await run(one);
    expect(one.roll).not.toHaveBeenCalled();
  });
  it("is cumulative: +1 on top of existing values, capped at 4", async () => {
    const b = board({ actor: "Bythos", name: "Aging Strikes", conditions: { clumsy: 1, drained: 3, enfeebled: 4 } });
    await run(b);
    expect(conds(b.foe).sort()).toEqual([["clumsy", 1], ["drained", 1]]); // increaseCondition by the difference: 1->2, 3->4; enfeebled stays 4
    expect(b.killed).toEqual([]);
  });
  it("a critical failure on top of 3 caps at 4, not 5", async () => {
    const b = board({ actor: "Bythos", name: "Aging Strikes", save: "criticalFailure", conditions: { clumsy: 3, drained: 0, enfeebled: 2 } });
    await run(b);
    expect(conds(b.foe).sort()).toEqual([["clumsy", 1], ["drained", 2], ["enfeebled", 2]]);
  });
  it("when all three reach 4 the creature dies of old age", async () => {
    const b = board({ actor: "Bythos", name: "Aging Strikes", conditions: { clumsy: 3, drained: 3, enfeebled: 3 } });
    await run(b);
    expect(b.killed).toEqual(["foe"]);
    expect(logText(b)).toMatch(/old age/);
  });
  it("a target already at 4 of one and 3 of the others dies; at 4 of one and 2 of another does not", async () => {
    const dies = board({ actor: "Bythos", name: "Aging Strikes", conditions: { clumsy: 4, drained: 3, enfeebled: 3 } });
    await run(dies);
    expect(dies.killed).toEqual(["foe"]);
    const lives = board({ actor: "Bythos", name: "Aging Strikes", conditions: { clumsy: 4, drained: 2, enfeebled: 3 } });
    await run(lives);
    expect(lives.killed).toEqual([]);
    expect(conds(lives.foe).sort()).toEqual([["drained", 1], ["enfeebled", 1]]);
  });
});

describe("the pure rules and the validator", () => {
  it("agingStep: +1 / +2, capped, death only when all three reach the cap", async () => {
    const { agingStep, saveGateHolds } = await import("../scripts/npc-two-strike-save.mjs");
    expect(agingStep({}, 1).next).toEqual({ clumsy: 1, drained: 1, enfeebled: 1 });
    expect(agingStep({ clumsy: 3, drained: 3, enfeebled: 3 }, 2)).toMatchObject({ next: { clumsy: 4, drained: 4, enfeebled: 4 }, dies: true });
    expect(agingStep({ clumsy: 4, drained: 2, enfeebled: 0 }, 1)).toMatchObject({ rises: [{ slug: "drained", value: 3 }, { slug: "enfeebled", value: 1 }], dies: false });
    expect(saveGateHolds("bothHit", { strikeOutcomes: ["success", "criticalSuccess"] })).toBe(true);
    expect(saveGateHolds("bothHit", { strikeOutcomes: ["success"] })).toBe(false); // the second Strike was never made
    expect(saveGateHolds("eitherHitDamaged", { strikeOutcomes: ["failure", "success"], damageDealt: 3 })).toBe(true);
    expect(saveGateHolds("eitherHitDamaged", { strikeOutcomes: ["failure", "success"], damageDealt: 0 })).toBe(false);
    expect(saveGateHolds("nonsense", { strikeOutcomes: ["success", "success"] })).toBe(false);
  });
  const base = () => structuredClone(TABLES["npc-two-strike-abilities"].entries.find((e) => e.name === "Stunning Flurry"));
  const problemsFor = (mut) => { const e = base(); mut(e); return validateTwoStrikeTable({ version: 1, entries: [e] }).problems.join("|"); };
  it("rejects a malformed save block", () => {
    expect(problemsFor(() => {})).toBe("");
    expect(problemsFor((e) => { delete e.when; })).toMatch(/go together/);
    expect(problemsFor((e) => { e.when = "sometimes"; })).toMatch(/when must be/);
    expect(problemsFor((e) => { e.save.type = "luck"; })).toMatch(/save must be/);
    expect(problemsFor((e) => { e.save.dc = 0; })).toMatch(/save must be/);
    expect(problemsFor((e) => { delete e.degrees; })).toMatch(/exactly one of/);
    expect(problemsFor((e) => { e.agingStacks = { failure: 1, criticalFailure: 2, max: 4 }; })).toMatch(/exactly one of/);
    expect(problemsFor((e) => { delete e.degrees.failure; })).toMatch(/all four degrees/);
    expect(problemsFor((e) => { e.combineDamage = "yes"; })).toMatch(/combineDamage/);
    expect(problemsFor((e) => { e.limitations = []; })).toMatch(/limitations/);
  });
});
