import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable, strikeSaveEntryFor } from "../scripts/npc-strike-save.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { setNpcAbilityImmunityUntil } from "../scripts/combat-leaves-2.mjs";
import { executeStrikeThenSave } from "../scripts/npc-strike-save-execute.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { controlledOf } from "../scripts/controlled-creature.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #2965 Task 4: Spectral Corruption (Specter, Poisoning Room Specter) end to end through the real getPendingAgentTurn rebuild and
// applyAgentDecision, with the REAL pf2e 8.7.2 item text (tests/fixtures/spectral-corruption-items.json) and the shipped table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIX = load("tests/fixtures/spectral-corruption-items.json");
const SPECTER = FIX.creatures.find((c) => c.creature === "Specter");
const POISONING = FIX.creatures.find((c) => c.creature === "Poisoning Room Specter");
const TABLE = validateStrikeSaveTable(load("data/npc-strike-save-abilities.json")).entries;
const M = "pf2e-dungeon-crawl";

beforeEach(() => { installStrikeGlobals(); setStrikeSaveTable(TABLE); globalThis.CONFIG.PF2E.actionTraits = { incapacitation: "Incapacitation", mental: "Mental", curse: "Curse", divine: "Divine" }; });
afterEach(() => { setStrikeSaveTable(null); });

const asItem = (c, over = {}) => ability({ name: "Spectral Corruption", description: c.spectralCorruption.description, cost: 2, traits: c.spectralCorruption.traits, ...over });

/** A foe `pc` (living by default) with the live actor shape: Set/Array traits, hp {value,max,temp} in both places, flags on the combatant. */
function foe(id, gx, gy = 1, { save = "failure", traits = [], hp = 40, flags = {} } = {}) {
  const pc = opponent(id, gx, gy, { saveOutcome: save, hp });
  pc.actor.system.traits = { value: traits };
  pc.actor.traits = new Set(traits);
  pc.actor.system.attributes.hp = { value: hp, max: hp, temp: 0 };
  pc.actor.attributes = { immunities: [], hp: pc.actor.system.attributes.hp };
  const store = { ...flags };
  pc.getFlag = (m, k) => (m === M ? structuredClone(store[k]) : undefined);
  pc.setFlag = vi.fn(async (m, k, v) => { store[k] = structuredClone(v); });
  pc.unsetFlag = vi.fn(async (m, k) => { delete store[k]; });
  pc.flags = { [M]: store };
  pc.actor.applyDamage = vi.fn(async ({ damage }) => { const h = pc.actor.system.attributes.hp; h.value = Math.max(0, h.value - (Number(damage?.total) || 0)); });
  return pc;
}

function board({ creature = SPECTER, outcomes = ["success"], save = "failure", foes = null, specterTemp = 0, damageTotal = 7, traitsOfFoe = [] } = {}) {
  const item = asItem(creature);
  const blow = strike("vile-touch", { outcomes, damageTypes: ["void"] });
  blow.damage = vi.fn(async () => ({ total: damageTotal, alter: async () => ({ total: damageTotal * 2 }) }));
  blow.critical = vi.fn(async () => ({ total: damageTotal * 2, alter: async () => ({ total: damageTotal * 4 }) }));
  const pc = foe("pc", 2, 1, { save, traits: traitsOfFoe });
  const list = foes ?? [pc];
  const { npc, combat } = setup({ item, strikes: [blow], opponents: list, picks: [{ type: "npcStrike", slug: "spectral-corruption", targetId: list[0].id }] });
  npc.actor.system.attributes.hp = { value: 60, max: 60, temp: specterTemp };
  npc.actor.attributes = { immunities: [], hp: npc.actor.system.attributes.hp };
  npc.actor.update = vi.fn(async function (d) { if ("system.attributes.hp.temp" in d) this.system.attributes.hp.temp = d["system.attributes.hp.temp"]; });
  npc.actor.name = "Specter";
  npc.name = "Specter";
  return { item, blow, pc, npc, combat, creature };
}
const decide = (b, id = "pc") => applyAgentDecision(b.combat, "npc", `npcStrike:ab1:${id}`, "r");
const conditions = (pc) => pc.actor.increaseCondition.mock.calls.map(([slug, opts]) => [slug, opts?.value ?? null]);
const temp = (b) => b.npc.actor.system.attributes.hp.temp;

describe("the reviewed rows", () => {
  it.each([[SPECTER, "1fedff20ba46fc"], [POISONING, "19d06be9c12da3"]])("%# one row per text, pinned by hash, matching the real item", (c, hash) => {
    const item = asItem(c);
    expect(descriptionHash(item.system.description.value)).toBe(hash);
    const entry = strikeSaveEntryFor(item, TABLE);
    expect(entry).toMatchObject({ name: "Spectral Corruption", family: "strike", requiresDamage: true, selfTempHp: 5, descriptionHash: hash, limb: "vile-touch", save: { type: "will", dc: 24 } });
    expect(entry.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 60 });
    expect(entry.degrees.success.conditions).toEqual([{ slug: "stupefied", value: 2, durationSeconds: 3600 }]);
    expect(entry.degrees.failure.control).toEqual({ kind: "untilEndOfNextTurn" });
    expect(entry.degrees.criticalFailure.control).toEqual({ kind: "unlimited", resave: { save: "will", dc: 24 } });
  });
  it("a changed text or DC drops the row", () => {
    const dc25 = asItem(SPECTER, { description: SPECTER.spectralCorruption.description.replace("dc:24", "dc:25") });
    expect(strikeSaveEntryFor(dc25, TABLE)).toBeNull();
    const edited = asItem(SPECTER, { description: SPECTER.spectralCorruption.description.replace("5 temporary", "6 temporary") });
    expect(strikeSaveEntryFor(edited, TABLE)).toBeNull();
  });
  const havePack = checkPf2eDataDir().ok;
  it.runIf(havePack)("the committed fixture is the real pack text", () => {
    const { packsDir } = resolvePf2eDataDir();
    for (const c of FIX.creatures) {
      const real = JSON.parse(readFileSync(`${packsDir}/${c.file}`, "utf8")).items.find((i) => i.name === "Spectral Corruption");
      expect(real.system.description.value).toBe(c.spectralCorruption.description);
    }
  });
  it("the validator accepts control only on a strike entry, with a known kind", () => {
    const base = TABLE.find((e) => e.name === "Spectral Corruption");
    const bad = (mut) => validateStrikeSaveTable({ entries: [mut(structuredClone(base))] });
    expect(bad((e) => e).problems).toEqual([]);
    expect(bad((e) => { e.degrees.failure.control.kind = "forever"; return e; }).problems.join()).toMatch(/control/);
    expect(bad((e) => { e.family = "trigger"; e.trigger = "ownStrikeHit"; return e; }).problems.join()).toMatch(/control|selfTempHp|requiresDamage/);
    expect(bad((e) => { delete e.requiresDamage; return e; }).problems.join()).toMatch(/selfTempHp needs requiresDamage/);
    expect(bad((e) => { e.selfTempHp = 0; return e; }).problems.join()).toMatch(/selfTempHp/);
  });
});

describe("the offer", () => {
  it("is offered against a living foe in reach, with a summary naming the save and the control", async () => {
    const b = board();
    const pending = await getPendingAgentTurn(b.combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "strikeThenSave", targetId: "pc", cost: 2 })]);
    expect(pending.npcStrikeVocabulary[0].summary).toMatch(/Will DC 24/);
  });
  it("is not offered against a creature that is not living (undead, construct) or out of reach", async () => {
    expect((await getPendingAgentTurn(board({ traitsOfFoe: ["undead"] }).combat)).npcStrikeVocabulary).toEqual([]);
    expect((await getPendingAgentTurn(board({ traitsOfFoe: ["construct"] }).combat)).npcStrikeVocabulary).toEqual([]);
  });
  it("lists a target that is not immune and not already controlled before one that is", async () => {
    // "a" is held by another party member: still a foe of the specter, so still offered, but last
    const controlled = foe("a", 2, 1, { flags: { controlled: { controllerId: "b", key: "k", kind: "unlimited" } } });
    const fresh = foe("b", 1, 2, {});
    const b = board({ foes: [controlled, fresh] });
    const pending = await getPendingAgentTurn(b.combat);
    expect(pending.npcStrikeVocabulary.map((o) => o.targetId)).toEqual(["b", "a"]);
  });
});

describe("the offer, immunity", () => {
  it("a foe immune to the ability (a critical success within the last minute) is offered after one that is not", async () => {
    const immune = foe("a", 2, 1, {});
    const fresh = foe("b", 1, 2, {});
    const b = board({ foes: [immune, fresh] });
    await setNpcAbilityImmunityUntil(b.combat, b.item.id, "a", 5000);
    const pending = await getPendingAgentTurn(b.combat);
    expect(pending.npcStrikeVocabulary.map((o) => o.targetId)).toEqual(["b", "a"]);
  });
});

describe("executeStrikeThenSave guards (called directly, as a stale offer would reach it)", () => {
  const entry = TABLE.find((e) => e.name === "Spectral Corruption");
  const core = (over = {}) => ({
    npcStrikeActions: () => [{ slug: "vile-touch", reachSquares: 1 }], getAgentTurnState: () => ({ mapIncrement: 0 }),
    npcStrikeSeries: vi.fn(async () => ["success"]), isHitOutcome: () => true, strikeResultText: () => "hit", strikeTone: () => "success",
    poolOf: vi.fn().mockReturnValueOnce(40).mockReturnValue(33), tempHp: vi.fn(async () => {}), rollSave: vi.fn(async () => "failure"),
    applyDegree: vi.fn(async () => "no effect"), control: vi.fn(async () => "controlled"), getImmunityUntil: () => 0, worldTime: 0, ...over,
  });
  const actor = (traits) => ({ system: { traits: { value: traits } }, isImmuneTo: () => false });
  const item = { id: "i", name: "Spectral Corruption", system: { traits: { value: ["incapacitation"] } } };
  const run = (target, c) => executeStrikeThenSave({ id: "S", name: "S", actor: { system: { attributes: { hp: { temp: 0 } } } } }, { id: "S", name: "S", actor: { system: { attributes: { hp: { temp: 0 } } } } }, item, { params: { entry } }, target, c);
  it("a damaged living target gets the temp HP, the save and the control", async () => {
    const c = core();
    await run({ id: "T", name: "T", actor: actor([]), isDefeated: false }, c);
    expect(c.tempHp).toHaveBeenCalledWith(expect.anything(), 5);
    expect(c.rollSave).toHaveBeenCalledTimes(1);
  });
  it("a target that is not living (it became undead, or is a construct) gets nothing even if its HP dropped", async () => {
    const c = core();
    const res = await run({ id: "T", name: "T", actor: actor(["undead"]), isDefeated: false }, c);
    expect(c.tempHp).not.toHaveBeenCalled();
    expect(c.rollSave).not.toHaveBeenCalled();
    expect(res.results[0].text).toMatch(/not a living creature/);
  });
  it("an unreadable HP pool is told to the GM and nothing is applied", async () => {
    const c = core({ poolOf: () => null });
    const res = await run({ id: "T", name: "T", actor: actor([]), isDefeated: false }, c);
    expect(c.tempHp).not.toHaveBeenCalled();
    expect(c.rollSave).not.toHaveBeenCalled();
    expect(res.gmLines.join()).toMatch(/could not be read/);
  });
});

describe("the Strike, the temporary Hit Points and the save", () => {
  it("a hit that damages a living creature gives the specter 5 temporary HP and rolls Will DC 24 with the ability's traits", async () => {
    const b = board({ save: "success" });
    await decide(b);
    expect(temp(b)).toBe(5);
    const call = b.pc.actor.saves.will.roll.mock.calls[0][0];
    expect(call.dc).toEqual({ value: 24 });
    expect(call.extraRollOptions).toEqual(expect.arrayContaining(["incapacitation", "item:trait:incapacitation", "mental"]));
  });
  it("temporary Hit Points never stack: a larger existing amount stands, a smaller one is raised to 5", async () => {
    const big = board({ specterTemp: 8 });
    await decide(big);
    expect(temp(big)).toBe(8);
    const small = board({ specterTemp: 2 });
    await decide(small);
    expect(temp(small)).toBe(5);
  });
  it("a miss, a hit whose damage is fully resisted, and a hit on a creature that is not living give no temporary HP and no save", async () => {
    const miss = board({ outcomes: ["failure"] });
    await decide(miss);
    const resisted = board({ damageTotal: 0 });
    await decide(resisted);
    const undead = board({ traitsOfFoe: ["undead"] });
    await decide(undead, "pc").catch(() => {}); // not offered, so the stale pick is refused; nothing is applied either way
    for (const b of [miss, resisted, undead]) {
      expect(temp(b)).toBe(0);
      expect(b.pc.actor.saves.will.roll).not.toHaveBeenCalled();
      expect(controlledOf(b.pc)).toBeNull();
    }
  });
  it("a critical success is unaffected and immune to Spectral Corruption for 1 minute (no second save)", async () => {
    const b = board({ save: "criticalSuccess" });
    await decide(b);
    expect(conditions(b.pc)).toEqual([]);
    expect(controlledOf(b.pc)).toBeNull();
    expect(getNpcAbilityImmunityUntil(b.combat, b.item.id, "pc")).toBeGreaterThanOrEqual(1060);
    b.pc.actor.saves.will.roll.mockClear();
    await decide(b);
    expect(b.pc.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it("a success is Stupefied 2 for 1 hour and nothing else", async () => {
    const b = board({ save: "success" });
    await decide(b);
    expect(conditions(b.pc)).toEqual([["stupefied", 2]]);
    expect(controlledOf(b.pc)).toBeNull();
  });
  it("a failure makes a spectral thrall until the end of its next turn", async () => {
    const b = board({ save: "failure" });
    await decide(b);
    expect(controlledOf(b.pc)).toMatchObject({ controllerId: "npc", kind: "untilEndOfNextTurn", resave: null, conditionAdded: true, label: "Spectral Corruption" });
    expect(conditions(b.pc)).toEqual([["controlled", null]]);
  });
  it("a critical failure is unlimited with a new Will DC 24 save at the end of each of its turns, carrying the ability's traits", async () => {
    const b = board({ save: "criticalFailure", creature: POISONING });
    await decide(b);
    const rec = controlledOf(b.pc);
    expect(rec).toMatchObject({ controllerId: "npc", kind: "unlimited" });
    expect(rec.resave).toMatchObject({ save: "will", dc: 24 });
    expect(rec.resave.traits).toEqual(expect.arrayContaining(["incapacitation", "mental"]));
  });
  it("the Strike's own damage and the result card name the outcome", async () => {
    const b = board({ save: "failure" });
    await decide(b);
    const cards = JSON.stringify(globalThis.ChatMessage.create.mock.calls) + JSON.stringify(b.npc.actor.items[0].toMessage.mock.calls);
    expect(cards).toMatch(/controlled by Specter/);
  });
});
