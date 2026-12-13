import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable } from "../scripts/npc-strike-save.mjs";
import { setNpcAbilityImmunityUntil } from "../scripts/combat-leaves-2.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #2379 Task 2: the five single-Strike actives (Calculated Blow, Concussive Blow, Create Boulder, Shadowed Blade, Stunning Strike)
// end to end through the real getPendingAgentTurn rebuild and applyAgentDecision, with the REAL pf2e 8.7.2 item text
// (tests/fixtures/npc-strike-save-slice.json) and the shipped table. The opponent's save is scripted by its `saveOutcome`.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-strike-save-slice.json").entries;
const TABLE = validateStrikeSaveTable(load("data/npc-strike-save-abilities.json")).entries;
const real = (actor, name) => slice.find((f) => f.actor === actor && f.name === name);
const mine = (f, over = {}) => ability({ name: f.name, description: f.item.system.description.value, cost: f.item.system.actions.value ?? 1, ...over });

beforeEach(() => { installStrikeGlobals(); setStrikeSaveTable(TABLE); });
afterEach(() => { setStrikeSaveTable(null); });

/** One NPC with the real ability, one Strike (`limb`), one foe adjacent (or `at` squares), the save scripted by `save`. */
function board({ actor, name, limb = "fist", outcomes = ["success"], save = "failure", at = 2, picks = null, strikes = null }) {
  const f = real(actor, name);
  const item = mine(f);
  const blow = strike(limb, { outcomes });
  if (limb === "rock") blow.item.system.range = 60; // a thrown rock: a ranged Strike with a 60 ft first increment
  const pc = opponent("pc", at, 1, { saveOutcome: save });
  const { npc, combat } = setup({ item, strikes: strikes ?? [blow], opponents: [pc], picks: picks ?? [{ type: "npcStrike", slug: name.toLowerCase().replace(/ /g, "-"), targetId: "pc" }] });
  return { f, item, blow, pc, npc, combat };
}
const decide = (b) => applyAgentDecision(b.combat, "npc", "npcStrike:ab1:pc", "r");
const conditions = (pc) => pc.actor.increaseCondition.mock.calls.map(([slug, opts]) => [slug, opts?.value ?? null]);
const damaged = (pc, formula) => pc.actor.applyDamage.mock.calls.some(([a]) => a.damage?.formula === formula);

describe("the offer", () => {
  it("each active is offered against a foe in reach with its own summary, at the item's cost", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow" });
    const pending = await getPendingAgentTurn(b.combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "strikeThenSave", targetId: "pc", cost: 2 })]);
    expect(pending.npcStrikeVocabulary[0].summary).toMatch(/Fortitude DC 23.*Clumsy 2/);
  });
  it("is not offered when no foe is in the Strike's reach, or the creature has no such Strike", async () => {
    expect((await getPendingAgentTurn(board({ actor: "Gurgist Mauler", name: "Calculated Blow", at: 9 }).combat)).npcStrikeVocabulary).toEqual([]);
    expect((await getPendingAgentTurn(board({ actor: "Harmona", name: "Concussive Blow", limb: "claw" }).combat)).npcStrikeVocabulary).toEqual([]); // no beak
  });
});

describe("Calculated Blow", () => {
  it("a hit adds 1d8 precision damage and a failed Fortitude save gives Clumsy 2; a success gives nothing", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow", save: "failure" });
    await decide(b);
    expect(b.blow.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(damaged(b.pc, "1d8[precision]")).toBe(true);
    expect(b.pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 23 } }));
    expect(conditions(b.pc)).toContainEqual(["clumsy", 2]);
    expect(turnState(b.combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 1 });
    const ok = board({ actor: "Gurgist Mauler", name: "Calculated Blow", save: "success" });
    await decide(ok);
    expect(damaged(ok.pc, "1d8[precision]")).toBe(true);
    expect(conditions(ok.pc)).toEqual([]);
  });
  it("a critical hit doubles the precision damage", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow", outcomes: ["criticalSuccess"] });
    b.pc.actor.applyDamage.mockClear();
    await decide(b);
    const dealt = b.pc.actor.applyDamage.mock.calls.map(([a]) => a.damage).find((d) => d?.formula === "1d8[precision]" || d?.total === 12);
    expect(dealt?.total).toBe(12);
  });
  it("a miss makes no save and adds no damage", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow", outcomes: ["failure"] });
    await decide(b);
    expect(b.pc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(damaged(b.pc, "1d8[precision]")).toBe(false);
    expect(conditions(b.pc)).toEqual([]);
  });
  it("a hit that dealt no damage still rolls the save (the text says on a hit)", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow" });
    b.blow.damage = vi.fn(async () => ({ total: 0, alter: async () => ({ total: 0 }) }));
    await decide(b);
    expect(b.pc.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(conditions(b.pc)).toContainEqual(["clumsy", 2]);
  });
});

describe("Concussive Blow", () => {
  it("a beak Strike hit: Stunned 1 on a failure, Stunned 2 on a critical failure; with no Fly Speed the Fly is a GM note", async () => {
    const fail = board({ actor: "Harmona", name: "Concussive Blow", limb: "beak", save: "failure" });
    await decide(fail);
    expect(conditions(fail.pc)).toContainEqual(["stunned", 1]);
    const crit = board({ actor: "Harmona", name: "Concussive Blow", limb: "beak", save: "criticalFailure" });
    await decide(crit);
    expect(conditions(crit.pc)).toContainEqual(["stunned", 2]);
    const log = crit.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
    expect(JSON.stringify(log)).toMatch(/Fly/);
  });
});

describe("Create Boulder", () => {
  it.each([["Fetch Behemoth"], ["Stone Giant"]])("%s: a rock Strike hit knocks a creature that fails its Reflex save Prone", async (actor) => {
    const fail = board({ actor, name: "Create Boulder", limb: "rock", save: "failure", at: 4 });
    await decide(fail);
    expect(fail.pc.actor.saves.reflex.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 26 } }));
    expect(conditions(fail.pc)).toContainEqual(["prone", null]);
    const crit = board({ actor, name: "Create Boulder", limb: "rock", save: "criticalFailure", at: 4 });
    await decide(crit);
    expect(conditions(crit.pc)).toContainEqual(["prone", null]);
    const ok = board({ actor, name: "Create Boulder", limb: "rock", save: "success", at: 4 });
    await decide(ok);
    expect(conditions(ok.pc)).toEqual([]);
  });
});

describe("Shadowed Blade", () => {
  it("a melee hit and a failed Fortitude save give Blinded, a success nothing, a miss no save", async () => {
    const fail = board({ actor: "Caligni Vanguard", name: "Shadowed Blade", save: "failure" });
    await decide(fail);
    expect(fail.pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 19 } }));
    expect(conditions(fail.pc)).toContainEqual(["blinded", null]);
    const miss = board({ actor: "Caligni Vanguard", name: "Shadowed Blade", outcomes: ["failure"] });
    await decide(miss);
    expect(miss.pc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });
});

describe("Stunning Strike", () => {
  const sneak = (actor) => board({ actor, name: "Stunning Strike", picks: [] });
  it.each([["Operatic Emissary", 34], ["Ulressia The Blessed", 41]])("%s: not offered until a Strike hit that foe this turn, then Stunned 1 / 2 on a failed Fortitude DC %i", async (actor, dc) => {
    const b = sneak(actor);
    expect((await getPendingAgentTurn(b.combat)).npcStrikeVocabulary).toEqual([]);
    await applyAgentDecision(b.combat, "npc", "strike:fist:pc", "r");
    const pending = await getPendingAgentTurn(b.combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "strikeThenSave", targetId: "pc" })]);
    b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcStrike", slug: "stunning-strike", targetId: "pc" }];
    await applyAgentDecision(b.combat, "npc", "npcStrike:ab1:pc", "r");
    expect(b.pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: dc } }));
    expect(conditions(b.pc)).toContainEqual(["stunned", 1]);
  });
  it("a Strike that missed does not unlock it", async () => {
    const b = board({ actor: "Operatic Emissary", name: "Stunning Strike", picks: [], outcomes: ["failure"] });
    await applyAgentDecision(b.combat, "npc", "strike:fist:pc", "r");
    expect((await getPendingAgentTurn(b.combat)).npcStrikeVocabulary).toEqual([]);
  });
});

describe("a pick that is stale spends nothing", () => {
  it("the foe left reach before the decision", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow" });
    await getPendingAgentTurn(b.combat);
    b.pc.token.x = 9 * 100;
    const before = turnState(b.combat).actionsRemaining;
    await decide(b);
    expect(b.blow.variants[0].roll).not.toHaveBeenCalled();
    expect(turnState(b.combat).actionsRemaining).toBe(before);
  });
});

describe("immunity, loading and the Fly", () => {
  it("a target immune to the ability takes the Strike but makes no save", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow" });
    await setNpcAbilityImmunityUntil(b.combat, b.item.id, "pc", (globalThis.game.time?.worldTime ?? 0) + 3600);
    await decide(b);
    expect(b.blow.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(b.pc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(conditions(b.pc)).toEqual([]);
    expect(JSON.stringify(b.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1))).toMatch(/immune/);
  });
  it("a target whose actor is immune (isImmuneTo) makes no save either", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow" });
    b.pc.actor.isImmuneTo = () => true;
    await decide(b);
    expect(b.pc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });
  it("the table is loaded from the shipped file when the cache is empty, for the offer and for the execution", async () => {
    const b = board({ actor: "Gurgist Mauler", name: "Calculated Blow" });
    setStrikeSaveTable(null);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => load("data/npc-strike-save-abilities.json") }));
    try {
      expect((await getPendingAgentTurn(b.combat)).npcStrikeVocabulary).toHaveLength(1);
      setStrikeSaveTable(null);
      await decide(b);
      expect(b.pc.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(globalThis.fetch).toHaveBeenCalledWith("modules/pf2e-dungeon-crawl/data/npc-strike-save-abilities.json");
    } finally { delete globalThis.fetch; }
  });
  it("Concussive Blow: a creature with a Fly Speed flies away after the Strike, hit or miss", async () => {
    for (const outcomes of [["success"], ["failure"]]) {
      installStrikeGlobals(); setStrikeSaveTable(TABLE);
      const b = board({ actor: "Harmona", name: "Concussive Blow", limb: "beak", outcomes, at: 2 });
      b.npc.actor.system.movement.speeds.fly = { value: 40 };
      const before = { x: b.npc.token.x, y: b.npc.token.y };
      await decide(b);
      expect(b.npc.token.x !== before.x || b.npc.token.y !== before.y).toBe(true);
      expect(JSON.stringify(b.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1))).toMatch(/Flies/);
    }
  });
});
