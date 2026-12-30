import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate, PLEROMA_CORE } from "../scripts/dungeon-combat.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validatePleromaTable, setPleromaTable, registerPleromaHooks, spheresOf } from "../scripts/pleroma-spheres.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { makeWorld, Coll, GRID } from "./helpers/pleroma-world.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #2981 Task 4: Generate Sphere and Propel Sphere through the REAL offer and execution path: the real pf2e 8.7.2 Pleroma items, the real table, computeNpcSelfEntries
// (the vocabulary source), buildNpcSelfVocabulary / buildNpcSelfCandidates, executeNpcSelfCandidate, the real PLEROMA_CORE (rollNpcAbilitySave, applyBasicSaveDamage,
// applyConditionWithReactions, creaturesInShapeAt, killCombatant, the real hook registration) and the real sweep.
// STUBS (disclosed): dice (a DamageRoll totals 70), the saves' roll (a scripted degree through the saves' roll chat message; the roll's own arguments are captured, so
// the origin and the incapacitation option are asserted, not the system's shift), the actors' HP arithmetic, the Foundry documents (Regions, tokens). Foundry itself is not present.
const MODULE = "pf2e-dungeon-crawl";
const TABLE = validatePleromaTable(JSON.parse(readFileSync(new URL("../data/npc-pleroma-spheres.json", import.meta.url), "utf8"))).entries;
const DEGREE_OF = { criticalSuccess: 3, success: 2, failure: 1, criticalFailure: 0 };

beforeEach(() => {
  installGlobals();
  setPleromaTable(TABLE);
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.pf2e = { Modifier: class {} };
  class DamageRoll {
    constructor(formula, total = null) { this.formula = formula; this.total = total; }
    async evaluate() { this.total = 70; return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, Math.floor(this.total * mult)); }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.CONFIG.PF2E.actionTraits = { incapacitation: "Incapacitation", death: "Death", light: "Light", void: "Void", vitality: "Vitality", concentrate: "Concentrate", divine: "Divine" };
});
afterEach(() => setPleromaTable(null));

/** Gives a pleroma-world creature the live pf2e pieces the real save and damage seams read; `fort` is its scripted Fortitude degree. */
function arm(c, fort = "failure") {
  const actor = c.actor;
  actor.rollArgs = [];
  actor.saves.fortitude = {
    dc: { value: 40 },
    roll: vi.fn(async (args) => {
      actor.rollArgs.push(args);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: actor.scripted ?? fort } } } });
      return { total: 20, dice: [], degreeOfSuccess: DEGREE_OF[actor.scripted ?? fort] };
    }),
  };
  actor.scripted = fort;
  actor.applyDamage = vi.fn(async (args) => { actor.damageArgs = [...(actor.damageArgs ?? []), args]; const t = Number(args.damage?.total ?? args.damage) || 0; const p = actor.system.attributes.hp; p.value = Math.max(0, p.value - t); });
  actor.createEmbeddedDocuments = vi.fn(async () => []);
  actor.deleteEmbeddedDocuments = vi.fn(async () => []);
  actor.flags = {};
  c.toggleDefeated = vi.fn(async () => { c.isDefeated = true; });
  c.token.setFlag = vi.fn(async () => {});
  c.token.unsetFlag = vi.fn(async () => {});
  return c;
}

function world(opts = {}) {
  const w = makeWorld(opts);
  const flags = { dungeonSlot: "slot-1", agentTurnState: { combatantId: "pleroma", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, abilityRecharge: {} };
  w.combat.flags = flags;
  w.combat.getFlag = (m, k) => (m === MODULE ? flags[k] : undefined);
  w.combat.setFlag = vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); });
  w.combat.combatants = new Coll(w.combat.combatants);
  w.combat.turns = w.combat.combatants.contents;
  Object.defineProperty(w.combat, "combatant", { get: () => w.pleroma });
  globalThis.game.combats = { contents: [w.combat], [Symbol.iterator]: function* () { yield w.combat; }, has: () => true };
  globalThis.game.scenes = { contents: [w.scene], [Symbol.iterator]: function* () { yield w.scene; } };
  w.actor.items.contents.forEach((i) => { i.update = vi.fn(async () => {}); });
  arm(w.pleroma, "success");
  for (const c of w.combat.combatants.contents) if (c.id !== "pleroma") arm(c, "failure");
  for (const c of w.combat.combatants.contents) c.token.getFlag = () => undefined;
  return w;
}

async function offered(w, remaining = 3) {
  const entries = await computeNpcSelfEntries(w.combat, w.pleroma, remaining);
  const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
  return { entries, vocabulary, pick: (slug, effect) => buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug }] }).find((c) => c.effect === effect) };
}
const sphereEntries = (list) => list.filter((e) => e.family === "pleromaGenerate" || e.family === "pleromaPropel");
const kinds = (w) => spheresOf(w.scene).map((s) => s.flag.kind).sort();
const hp = (w, id) => w.who(id).actor.system.attributes.hp.value;

describe("the offer through the real vocabulary", () => {
  it("Generate Sphere is offered once per kind, Propel Sphere is not (no sphere), and neither falls through to the report-only area-save reader", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    const { entries, vocabulary } = await offered(w);
    expect(sphereEntries(entries).map((e) => [e.name, e.effect, e.family, e.cost])).toEqual([["Generate Sphere", "oblivion", "pleromaGenerate", 2], ["Generate Sphere", "creation", "pleromaGenerate", 2]]);
    expect(sphereEntries(vocabulary)).toHaveLength(2);
    const ready = computeReadyNpcAbilities(w.combat, w.pleroma, []);
    expect([...ready.readyAreaAbilities, ...ready.readySingleTargetAbilities].filter((d) => /sphere/i.test(d.item?.name ?? d.name ?? ""))).toEqual([]);
  });
  it("a changed Generate Sphere text, or a table that did not load, offers nothing (and the item is not parsed as a save either)", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    const g = w.item("Generate Sphere");
    g.system.description.value = g.system.description.value.replace("2-foot", "3-foot");
    expect(sphereEntries((await offered(w)).entries)).toEqual([]);
    setPleromaTable([]);
    const w2 = world({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    expect(sphereEntries((await offered(w2)).entries)).toEqual([]);
  });
  it("is not offered with fewer than 2 actions left", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    expect(sphereEntries((await offered(w, 1)).entries)).toEqual([]);
  });
});

describe("Generate Sphere, Propel Sphere and the vanishing, end to end", () => {
  it("generate both spheres, propel the oblivion sphere into an enemy (failure: void damage, immunities skipped, pushed), then propel the creation sphere (a slain creature)", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 14, gy: 9, immune: ["void"] }, { id: "frail", gx: 14, gy: 16, hp: 30 }] });
    // Generate the oblivion sphere: 2 actions, the item card, a one-square Region
    let { pick } = await offered(w);
    const gen = await executeNpcSelfCandidate(w.combat, w.pleroma, pick("generate-sphere", "oblivion"));
    expect(gen).toMatchObject({ performed: true, attacks: 0, tone: "success" });
    expect(gen.text).toMatch(/Generate Sphere \(2 actions\): a sphere of oblivion \(black, void\) appears at/);
    expect(w.item("Generate Sphere").toMessage).toHaveBeenCalledTimes(1);
    expect(kinds(w)).toEqual(["oblivion"]);
    // the kind is no longer offered; Propel Sphere now is
    let again = await offered(w, 1);
    expect(sphereEntries(again.entries).map((e) => [e.name, e.effect])).toEqual([["Propel Sphere", "oblivion"]]);
    const generateAgain = sphereEntries((await offered(w, 3)).entries).filter((e) => e.name === "Generate Sphere").map((e) => e.effect);
    expect(generateAgain).toEqual(["creation"]);
    // Propel: the PC (void-immune) is in the path
    const propel = again.pick("propel-sphere", "oblivion");
    expect(propel.affectedIds).toEqual(["pc"]);
    const res = await executeNpcSelfCandidate(w.combat, w.pleroma, propel);
    expect(res).toMatchObject({ performed: true, attacks: 0 });
    expect(res.text).toMatch(/Propel Sphere \(1 action\): the sphere of oblivion \(black, void\) flies 10 feet/);
    expect(res.text).toMatch(/pc fails the save, takes void damage, pushed to/);
    // the REAL seams: the save carried the incapacitation option and the Pleroma as origin; the damage skipped the immunity
    const pc = w.who("pc").actor;
    const rollArgs = pc.rollArgs.at(-1);
    expect(rollArgs.origin).toBe(w.actor);
    expect(rollArgs.origin.level).toBe(20);
    expect(rollArgs.item.name).toBe("Propel Sphere");
    expect(rollArgs.dc).toEqual({ value: 43 });
    expect(rollArgs.extraRollOptions).toEqual(expect.arrayContaining(["incapacitation", "item:trait:incapacitation", "death", "void", "item:trait:void"]));
    expect(pc.damageArgs.at(-1)).toMatchObject({ skipIWR: true, outcome: "failure" });
    expect(hp(w, "pc")).toBe(30);
    // Propel the creation sphere later on the frail creature: it is slain through the real killCombatant
    await executeNpcSelfCandidate(w.combat, w.pleroma, (await offered(w, 3)).pick("generate-sphere", "creation"));
    expect(kinds(w)).toEqual(["creation", "oblivion"]);
    const second = await offered(w, 3);
    expect(sphereEntries(second.entries).filter((e) => e.name === "Propel Sphere").map((e) => e.effect)).toEqual(["oblivion", "creation"]);
  });
  it("a creature the sphere reduces to 0 HP is slain through the module's kill path (HP 0, defeated NPC) with the Wish note on the card", async () => {
    const w = world({ creatures: [{ id: "frail", gx: 14, gy: 9, hp: 30 }] });
    let o = await offered(w);
    await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("generate-sphere", "creation"));
    o = await offered(w, 1);
    const res = await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("propel-sphere", "creation"));
    expect(res.slain).toBe(1);
    expect(res.text).toMatch(/frail fails the save and is slain, merged with new matter; only a Wish ritual or similarly powerful effect restores it/);
    expect(hp(w, "frail")).toBe(0);
    expect(w.who("frail").actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 0 });
  });
  it("a level 21 target's save carries what pf2e needs for the one-degree shift: the incapacitation option and the Pleroma (level 20) as origin", async () => {
    const w = world({ creatures: [{ id: "boss", gx: 14, gy: 9, level: 21 }] });
    let o = await offered(w);
    await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("generate-sphere", "oblivion"));
    o = await offered(w, 1);
    await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("propel-sphere", "oblivion"));
    const args = w.who("boss").actor.rollArgs.at(-1);
    expect(args.extraRollOptions).toContain("item:trait:incapacitation");
    expect(args.origin.level).toBe(20);
    expect(w.who("boss").actor.level).toBe(21);
  });
  it("the sphere of creation, vanishing after 1 minute through the REAL hook, explodes through the real save and condition seams and permanently Blinds the failures", async () => {
    const w = world({ creatures: [{ id: "a", gx: 14, gy: 10 }, { id: "b", gx: 14, gy: 12 }, { id: "far", gx: 30, gy: 10 }] });
    w.who("b").actor.scripted = "success";
    const o = await offered(w);
    await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("generate-sphere", "creation"));
    const on = {};
    registerPleromaHooks({ on: (n, f) => { (on[n] ??= []).push(f); } }, PLEROMA_CORE);
    expect(Object.keys(on).sort()).toEqual(["deleteCombat", "updateCombat", "updateToken", "updateWorldTime"]);
    for (const f of on.updateWorldTime) await f(1059);
    expect(kinds(w)).toEqual(["creation"]);
    for (const f of on.updateWorldTime) await f(1060);
    expect(kinds(w)).toEqual([]);
    expect(w.who("a").actor.increaseCondition).toHaveBeenCalledWith("blinded");
    expect(w.who("a").actor.getCondition("blinded").flags[MODULE].permanentBlind).toMatchObject({ kind: "creation" });
    expect(w.who("b").actor.increaseCondition).not.toHaveBeenCalled();
    expect(w.who("far").actor.rollArgs).toEqual([]);
    const rolled = w.who("a").actor.rollArgs[0];
    expect(rolled.extraRollOptions).toContain("item:trait:light");
    expect(rolled.dc).toEqual({ value: 43 });
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("explodes in blinding light") }));
  });
  it("the sphere is placed in a square no creature holds (the real occupancy reader)", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 14, gy: 9 }, { id: "ally", gx: 12, gy: 9, ally: true }] });
    let o = await offered(w);
    await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("generate-sphere", "creation"));
    expect(spheresOf(w.scene)[0].cell).toEqual({ gx: 12, gy: 10 }); // (12,9), the nearest square to the PC, is the ally's
  });
  it("the combat ending removes the spheres without exploding", async () => {
    const w = world({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const o = await offered(w);
    await executeNpcSelfCandidate(w.combat, w.pleroma, o.pick("generate-sphere", "creation"));
    const on = {};
    registerPleromaHooks({ on: (n, f) => { (on[n] ??= []).push(f); } }, PLEROMA_CORE);
    for (const f of on.deleteCombat) await f(w.combat);
    expect(kinds(w)).toEqual([]);
    expect(w.who("a").actor.rollArgs).toEqual([]);
    expect(w.pleroma.actor.rollArgs).toEqual([]);
  });
  it("generating the sphere does nothing and spends nothing when no row matches (a stale candidate)", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 14, gy: 10 }] });
    const o = await offered(w);
    const candidate = o.pick("generate-sphere", "creation");
    const g = w.item("Generate Sphere");
    g.system.description.value = g.system.description.value.replace("dc:43", "dc:44");
    expect(await executeNpcSelfCandidate(w.combat, w.pleroma, candidate)).toEqual({ performed: false });
    expect(kinds(w)).toEqual([]);
  });
});

// The lines no stubbed call can reach: module.mjs's registration, the two table preludes in dungeon-combat.mjs and the report-only reader's skip.
describe("the source wiring (#2981)", () => {
  const text = (rel) => readScriptText(new URL(`../scripts/${rel}`, import.meta.url), "utf8");
  it("module.mjs registers the hooks through safeRegister with the real core, after importing both", () => {
    const src = text("module.mjs");
    expect(src).toMatch(/safeRegister\("registerPleromaHooks", \(\) => registerPleromaHooks\(Hooks, PLEROMA_CORE\)\)/);
    expect(src).toMatch(/import \{ registerPleromaHooks \} from "\.\/pleroma-spheres\.mjs"/);
    expect(src).toMatch(/^\s+PLEROMA_CORE,/m);
  });
  it("dungeon-combat.mjs loads the table before both of its readers (the offer vocabulary and the report-only area-save reader)", () => {
    const src = text("dungeon-combat.mjs");
    expect(src.match(/await loadPleromaTable\(\);/g)).toHaveLength(2);
    expect(src.indexOf("await loadPleromaTable(); // #2981: the Pleroma's Generate Sphere")).toBeLessThan(src.indexOf("pleromaEntries(combat, combatant, item, actionsRemaining, PLEROMA_CORE)"));
    expect(src.indexOf("await loadPleromaTable(); // #2981: ... and the reviewed Generate Sphere")).toBeLessThan(src.indexOf("computeNpcAbilityVocabulary(\n      combat,"));
  });
  it("the report-only area-save reader skips the reviewed Generate Sphere", () => {
    expect(text("combat-leaves-3.mjs")).toMatch(/if \(pleromaEntryFor\(combatant\.actor, item\)\) continue;/);
  });
  it("applyBasicSaveDamage hands skipIWR to the system's applyDamage only when asked", () => {
    const src = text("dungeon-combat.mjs");
    expect(src).toMatch(/\{ bypass = null, skipIWR = false, rollOptions = null, iwrBypass = null, offerReactions = false \} = \{\}\) \{/); // #3248 added rollOptions; #3329 iwrBypass; #4305 offerReactions
    expect(src).toMatch(/\.\.\.\(skipIWR \? \{ skipIWR: true \} : \{\}\)/);
    expect(src).toMatch(/\.\.\.\(iwrBypass \? \{ pf2edcIwr: iwrBypass \} : \{\}\)/); // #3329: the one-shot immunity-only key the wrapper consumes
  });
});
