import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable, strikeSaveEntryFor } from "../scripts/npc-strike-save.mjs";
import { setNpcAbilityImmunityUntil } from "../scripts/combat-leaves-2.mjs";
import { extraDieFor } from "../scripts/npc-strike-save-execute.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #2758 Task 1: Isolating Lash (Soul Skelm, Transformed Bremix) end to end through the real getPendingAgentTurn rebuild and
// applyAgentDecision, with the REAL pf2e 8.7.2 item text (tests/fixtures/isolating-lash-item.json) and the shipped table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/isolating-lash-item.json").item;
const TABLE = validateStrikeSaveTable(load("data/npc-strike-save-abilities.json")).entries;
const M = "pf2e-dungeon-crawl";

beforeEach(() => { installStrikeGlobals(); setStrikeSaveTable(TABLE); });
afterEach(() => { setStrikeSaveTable(null); });

const merge = (into, from) => {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === "object" && !Array.isArray(v)) into[k] = merge(into[k] && typeof into[k] === "object" ? into[k] : {}, v);
    else into[k] = v;
  }
  return into;
};

/** The skelm (Isolating Lash, a Spiked Chain Strike 2d8+12 slashing), the target `pc` 2 squares away and `ally` beside it. */
function board({ outcomes = ["success"], save = "failure", alliesOnBoard = true } = {}) {
  const item = ability({ name: REAL.name, description: REAL.system.description.value, cost: 2 });
  const blow = strike("spiked-chain", { outcomes });
  blow.item.system.damageRolls = { 0: { damage: "2d8+12", damageType: "slashing" } };
  const pc = opponent("pc", 2, 1, { saveOutcome: save });
  const ally = opponent("ally", 5, 3, {});
  const { npc, combat } = setup({ item, strikes: [blow], opponents: [pc], allies: alliesOnBoard ? [ally] : [], picks: [{ type: "npcStrike", slug: "isolating-lash", targetId: "pc" }] });
  const store = { ...Object.fromEntries([]) };
  const flagGet = combat.getFlag;
  combat.getFlag = (m, key) => (key in store ? structuredClone(store[key]) : flagGet(m, key));
  const flagSet = combat.setFlag;
  combat.setFlag = async (m, key, value) => {
    if (key === "detection" || key === "isolation") { store[key] = merge(store[key] ?? {}, structuredClone(value)); return; }
    return flagSet(m, key, value);
  };
  combat.unsetFlag = async (m, key) => { delete store[key]; };
  combat.store = store;
  return { item, blow, pc, ally, npc, combat };
}
const decide = (b) => applyAgentDecision(b.combat, "npc", "npcStrike:ab1:pc", "r");
const increases = (c) => c.actor.increaseCondition.mock.calls.map(([slug, opts]) => [slug, opts?.value ?? null]);
const damaged = (pc, formula) => pc.actor.applyDamage.mock.calls.some(([a]) => a.damage?.formula === formula);

describe("the table entry", () => {
  it("is pinned to the pack text and its Will DC", () => {
    const item = { name: REAL.name, system: REAL.system };
    expect(strikeSaveEntryFor(item, TABLE)).toMatchObject({ key: "strike-save|isolating-lash-09fc30", save: { type: "will", dc: 29 } });
    const drift = { name: REAL.name, system: { description: { value: REAL.system.description.value.replace("dc:29", "dc:30") } } };
    expect(strikeSaveEntryFor(drift, TABLE)).toBeNull();
    const reworded = { name: REAL.name, system: { description: { value: REAL.system.description.value.replace("one", "two") } } };
    expect(strikeSaveEntryFor(reworded, TABLE)).toBeNull();
  });
  it("the three new fields are rejected on a trigger entry and in another shape", () => {
    const base = TABLE.find((e) => e.name === "Isolating Lash");
    const check = (over) => validateStrikeSaveTable({ entries: [{ ...structuredClone(base), ...over }] }).problems.join("\n");
    expect(check({})).toBe("");
    expect(check({ family: "trigger", trigger: "ownStrikeHit" })).toMatch(/only for a strike entry/);
    expect(check({ extraDamageDie: false })).toMatch(/extraDamageDie must be true/);
    expect(check({ bonusDamage: { formula: "1d6", type: "fire" } })).toMatch(/exclusive/);
    expect(check({ selfConditions: [] })).toMatch(/non-empty/);
    expect(check({ selfConditions: [{ slug: "off-guard", durationSeconds: "later" }] })).toMatch(/durationSeconds/);
    expect(check({ isolate: { seconds: 0 } })).toMatch(/isolate must be/);
    expect(check({ save: { ...base.save, type: "fortitude" } })).toMatch(/Will save/);
  });
  it("extraDieFor reads the Strike's own die size and type", () => {
    expect(extraDieFor({ system: { damageRolls: { a: { damage: "2d8+12", damageType: "slashing" } } } })).toEqual({ formula: "1d8", type: "slashing" });
    expect(extraDieFor({ system: { damageRolls: { a: { damage: "3d12", damageType: "piercing" } } } })).toEqual({ formula: "1d12", type: "piercing" });
    expect(extraDieFor({ system: {} })).toBeNull();
  });
});

describe("Isolating Lash", () => {
  it("is offered against a foe in reach at the item's cost of 2", async () => {
    const pending = await getPendingAgentTurn(board().combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "strikeThenSave", targetId: "pc", cost: 2 })]);
    expect(pending.npcStrikeVocabulary[0].summary).toMatch(/one more damage die.*Will DC 29.*Invisible/);
  });
  it("the user is Off-Guard until the start of its next turn, on a miss too", async () => {
    for (const outcomes of [["success"], ["failure"]]) {
      installStrikeGlobals(); setStrikeSaveTable(TABLE);
      const b = board({ outcomes });
      await decide(b);
      expect(increases(b.npc)).toContainEqual(["off-guard", null]);
    }
  });
  it("a hit adds one die of the Strike's size and type (doubled on a critical hit); a miss adds none and makes no save", async () => {
    const hit = board();
    await decide(hit);
    expect(damaged(hit.pc, "1d8[slashing]")).toBe(true);
    const crit = board({ outcomes: ["criticalSuccess"] });
    await decide(crit);
    const dealt = crit.pc.actor.applyDamage.mock.calls.map(([a]) => a.damage).find((d) => d?.total === 12);
    expect(dealt).toBeTruthy();
    const miss = board({ outcomes: ["failure"] });
    await decide(miss);
    expect(damaged(miss.pc, "1d8[slashing]")).toBe(false);
    expect(miss.pc.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it.each([["failure"], ["criticalFailure"]])("a %s Will save makes the target Invisible and unnoticed to and from its ally, and records the 24-hour immunity", async (save) => {
    const b = board({ save });
    await decide(b);
    expect(b.pc.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 29 } }));
    expect(increases(b.pc)).toContainEqual(["invisible", null]);
    expect(b.combat.store.detection).toMatchObject({ pc: { ally: "unnoticed" }, ally: { pc: "unnoticed" } });
    expect(b.combat.store.isolation.pc).toMatchObject({ allyIds: ["ally"], untilWorldTime: 1024 });
    expect(b.combat.getFlag(M, "npcAbilityImmunity").ab1.pc).toBe(1000 + 86400);
  });
  it.each([["success"], ["criticalSuccess"]])("a %s Will save applies nothing but still records the immunity", async (save) => {
    const b = board({ save });
    await decide(b);
    expect(increases(b.pc)).toEqual([]);
    expect(b.combat.store.detection).toBeUndefined();
    expect(b.combat.getFlag(M, "npcAbilityImmunity").ab1.pc).toBe(1000 + 86400);
  });
  it("a second Lash on the same creature within 24 hours gets no save", async () => {
    const b = board({ save: "failure" });
    await setNpcAbilityImmunityUntil(b.combat, b.item.id, "pc", 1000 + 3600);
    await decide(b);
    expect(b.pc.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(b.combat.store.isolation).toBeUndefined();
  });
  it("a target with no allies is still made Invisible, with nothing in the matrix", async () => {
    const b = board({ alliesOnBoard: false });
    await decide(b);
    expect(increases(b.pc)).toContainEqual(["invisible", null]);
    expect(b.combat.store.detection).toBeUndefined();
  });
  it("a failing matrix write leaves the Invisible and adds a GM line", async () => {
    const b = board();
    const set = b.combat.setFlag;
    b.combat.setFlag = async (m, key, value) => { if (key === "detection") throw new Error("write failed"); return set(m, key, value); };
    await decide(b);
    expect(increases(b.pc)).toContainEqual(["invisible", null]);
    expect(JSON.stringify(b.combat.getFlag(M, "agentLog").at(-1))).toMatch(/isolation from its allies failed/);
  });
});
