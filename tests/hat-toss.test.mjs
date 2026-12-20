import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setHatTossTable, validateHatTossTable } from "../scripts/hat-toss.mjs";
import { setStrikeSaveTable } from "../scripts/npc-strike-save.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #2758 Task 3: Hat Toss end to end through the real getPendingAgentTurn rebuild and applyAgentDecision with the REAL pf2e 8.7.2 item
// text (tests/fixtures/hat-toss-item.json) and the shipped table. Dice are scripted: the attack's total and natural die, the 1d4+1.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/hat-toss-item.json").item;
const TABLE = validateHatTossTable(load("data/npc-hat-toss.json")).entries;
const M = "pf2e-dungeon-crawl";

let rolled;
let dice;
beforeEach(() => {
  installStrikeGlobals();
  setStrikeSaveTable([]);
  setHatTossTable(TABLE);
  rolled = [];
  dice = { attackTotal: 25, natural: 15, duration: 2 };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; rolled.push(formula); }
    async evaluate() {
      if (this.formula.startsWith("1d20")) { this.total = dice.attackTotal; this.dice = [{ faces: 20, results: [{ result: dice.natural, active: true }] }]; }
      else this.total = dice.duration;
      return this;
    }
    async toMessage() {}
  };
});
afterEach(() => { setHatTossTable(null); delete globalThis.Roll; });

function board({ at = 4, save = "failure", mapIncrement = 0, caster = false, ac = 20 } = {}) {
  const item = ability({ name: REAL.name, description: REAL.system.description.value, cost: 1, traits: REAL.system.traits.value });
  const pc = opponent("pc", 1 + at, 1, { saveOutcome: save, ac });
  if (caster) pc.actor.spellcasting = { contents: [{}] };
  const { npc, combat } = setup({ item, opponents: [pc], mapIncrement, picks: [{ type: "npcStrike", slug: "hat-toss", targetId: "pc" }] });
  combat.unsetFlag = async () => {};
  return { item, pc, npc, combat };
}
const decide = (b) => applyAgentDecision(b.combat, "npc", "npcStrike:ab1:pc", "r");
const conds = (pc) => pc.actor.increaseCondition.mock.calls.map(([slug, o]) => [slug, o?.value ?? null]);
const saveDc = (pc) => pc.actor.saves.will.roll.mock.calls.at(-1)?.[0]?.dc?.value;
const expiries = (combat) => combat.getFlag(M, "npcAbilityExpiry") ?? [];

describe("the offer", () => {
  it("is offered at cost 1 against a foe within six range increments, not beyond", async () => {
    const near = await getPendingAgentTurn(board({ at: 20 }).combat);
    expect(near.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "hatToss", targetId: "pc", cost: 1 })]);
    expect(near.npcStrikeVocabulary[0].summary).toMatch(/\+27.*Will DC 33/);
    expect((await getPendingAgentTurn(board({ at: 30 }).combat)).npcStrikeVocabulary).toEqual([]); // 150 ft > 6 x 20 ft
  });
});

describe("the attack", () => {
  it("rolls 1d20 + 27 against AC and spends the action and the multiple attack penalty", async () => {
    const b = board({ at: 2 });
    await decide(b);
    expect(rolled[0]).toBe("1d20 + 27");
    expect(turnState(b.combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 1 });
  });
  it("takes the multiple attack penalty and -2 per range increment after the first", async () => {
    const b = board({ at: 9, mapIncrement: 1 }); // 45 ft = 3 increments: -5 and -4
    await decide(b);
    expect(rolled[0]).toBe("1d20 + 27 - 9");
  });
  it("a miss makes no save and applies no hat", async () => {
    dice.attackTotal = 5;
    const b = board({});
    await decide(b);
    expect(b.pc.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(conds(b.pc)).toEqual([]);
    expect(b.combat.getFlag(M, "hatToss")).toBeUndefined();
  });
});

describe("the save and the hat", () => {
  it("a hit rolls Will DC 33; a failed save gives Tiring Tricorne (Slowed 1) for the rolled 1d4+1 rounds (2 rounds = 12 s)", async () => {
    const b = board({});
    await decide(b);
    expect(saveDc(b.pc)).toBe(33);
    expect(rolled).toContain("1d4+1");
    expect(conds(b.pc)).toEqual([["slowed", null]].map(([s]) => [s, 1]));
    const entry = expiries(b.combat).find((e) => e.conditionSlug === "slowed");
    expect(entry.expiresAtWorldTime).toBe(1000 + 12);
    expect(b.combat.getFlag(M, "hatToss").pc).toMatchObject({ hat: "Tiring Tricorne", slugs: ["slowed"] });
  });
  it("the duration is rolled when the hat lands (5 rounds = 30 s)", async () => {
    dice.duration = 5;
    const b = board({});
    await decide(b);
    expect(expiries(b.combat).find((e) => e.conditionSlug === "slowed").expiresAtWorldTime).toBe(1000 + 30);
  });
  it("a critical hit gives -4 on the save (DC 37 in effect)", async () => {
    dice.attackTotal = 55; // beats AC 20 by 10 or more
    const b = board({});
    await decide(b);
    expect(saveDc(b.pc)).toBe(37);
    dice.attackTotal = 25;
    const plain = board({});
    await decide(plain);
    expect(saveDc(plain.pc)).toBe(33);
  });
  it.each([["success"], ["criticalSuccess"]])("a %s save applies nothing: the hat falls to pieces", async (save) => {
    const b = board({ save });
    await decide(b);
    expect(conds(b.pc)).toEqual([]);
    expect(b.combat.getFlag(M, "hatToss")).toBeUndefined();
    expect(JSON.stringify(b.combat.getFlag(M, "agentLog").at(-1))).toMatch(/falls to pieces/);
  });
  it("a critical failure applies the hat too", async () => {
    const b = board({ save: "criticalFailure" });
    await decide(b);
    expect(conds(b.pc)).toEqual([["slowed", 1]]);
  });
  it("a spellcaster gets Befuddling Bowler (Stupefied 2)", async () => {
    const b = board({ caster: true });
    await decide(b);
    expect(conds(b.pc)).toEqual([["stupefied", 2]]);
  });
});

describe("one hat at a time", () => {
  it("a second hat removes the first's condition and its tracking before applying the new one", async () => {
    const b = board({});
    await decide(b);
    expect(expiries(b.combat).map((e) => e.conditionSlug)).toEqual(["slowed"]);
    b.pc.actor.conditions = [{ slug: "slowed", value: 1 }];
    b.pc.actor.getCondition = (slug) => b.pc.actor.conditions.find((c) => c.slug === slug) ?? null;
    b.pc.actor.spellcasting = { contents: [{}] }; // the next pick is Befuddling Bowler
    b.combat.getFlag(M, "agentTurnState").maneuverPicks = [{ type: "npcStrike", slug: "hat-toss", targetId: "pc" }];
    await decide(b);
    expect(b.pc.actor.decreaseCondition).toHaveBeenCalledWith("slowed", { forceRemove: true });
    expect(expiries(b.combat).map((e) => e.conditionSlug)).toEqual(["stupefied"]);
    expect(b.combat.getFlag(M, "hatToss").pc).toMatchObject({ hat: "Befuddling Bowler" });
    expect(JSON.stringify(b.combat.getFlag(M, "agentLog").at(-1))).toMatch(/replacing Tiring Tricorne/);
  });
  it("replacing a Fettering Fedora deletes its Speed-penalty effect", async () => {
    const b = board({ caster: true });
    const fedora = { name: "Hat Toss (penalty)", flags: { [M]: { npcAbilityPenalty: true } }, delete: async function () { this.deleted = true; } };
    b.pc.actor.itemTypes.effect = [fedora];
    b.combat.setFlag(M, "hatToss", { pc: { hat: "Fettering Fedora", slugs: [] } });
    await decide(b);
    expect(fedora.deleted).toBe(true);
  });
});

describe("failing steps", () => {
  it("a throwing save leaves the attack and adds a GM line", async () => {
    const b = board({});
    b.pc.actor.saves.will.roll = async () => { throw new Error("no save"); };
    await decide(b);
    expect(JSON.stringify(b.combat.getFlag(M, "agentLog").at(-1))).toMatch(/the save or the hat failed|no save result/);
  });
  it("a stale pick (the foe left range) spends nothing", async () => {
    const b = board({ at: 2 });
    await getPendingAgentTurn(b.combat);
    b.pc.token.x = 40 * 100;
    const before = turnState(b.combat).actionsRemaining;
    await decide(b);
    expect(rolled).toEqual([]);
    expect(turnState(b.combat).actionsRemaining).toBe(before);
  });
});
