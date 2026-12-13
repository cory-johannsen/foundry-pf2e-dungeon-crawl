import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { postStrikeRiderReminder } from "../scripts/dungeon-strike-riders.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { HASHES, realDrainBlood } from "./helpers/drain-variants-pack.mjs";

// #2369 wiring: the Anophilex's REAL Drain Blood text through BOTH Strike call sites (a plain candidate Strike, rollAndApplyStrike, and a
// reaction Strike, Avenging Bite, which runs rollAndApplyStrikeAtVariant), the real save, condition and restricted-Quickened seams, and
// the GM reminder. Written BEFORE the implementation (red first). Only Foundry itself is faked.
const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const ANOPHILEX_TEXT = () => structuredClone(realDrainBlood(HASHES.anophilex).item);

let settings;
let saveOutcome; // the target's Fortitude outcome
function installFoundryStubs() {
  settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "k", dungeonRuns: {} };
  globalThis.foundry = { utils: { randomID: () => `rid${Math.random()}`, mergeObject: (a, b) => ({ ...a, system: { ...a.system, ...b.system } }) } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => { ChatMessage.calls.push(data); return { id: `msg${ChatMessage.calls.length}`, ...data }; },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class { constructor(data) { Object.assign(this, data); } } },
  };
}

const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });
/** A Strike action whose roll posts an attack-roll message with the given outcome; `effects` is the live Array on the melee item. */
function strikeAction({ slug = "jaws", label = "Jaws", outcome = "success", effects = ["drain-blood"] } = {}) {
  const rollCalls = [];
  return {
    type: "strike", ready: true, slug, label, traits: [],
    item: { slug, isRanged: false, system: { attackEffects: { value: effects } } },
    rollCalls,
    variants: [{ roll: async (args) => { rollCalls.push(args); game.messages.contents.push({ id: `atk${game.messages.contents.length}`, flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options: ["melee"] } } }, rolls: [{ total: 25, ...d20(10) }] }); } }],
    damage: async () => ({ total: 6 }),
    critical: async () => ({ total: 12 }),
  };
}

/** The Anophilex-side actor: items is the live actor.items (an Array here), created effects are recorded. */
function anophilex({ id = "anop", strikes, items }) {
  const created = [];
  return {
    id, name: id, tokenId: `${id}-token`, isDefeated: false,
    token: { id: `${id}-token`, x: 0, y: 0, width: 1, height: 1, disposition: -1, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => ({ agentControlled: true })[key],
    created,
    actor: {
      id: `${id}-actor`, uuid: `Actor.${id}`, type: "npc", items, attributes: { shield: null },
      system: { actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async () => {},
      createEmbeddedDocuments: async (_t, srcs) => { created.push(...srcs); return srcs; },
    },
  };
}
/** The target in the LIVE shape: `conditions` iterates condition items; a persistent bleed is { slug: "persistent-damage", system.persistent.damageType }. */
function target({ id = "pcx", persistent = [], y = 100 } = {}) {
  const store = new Map();
  const conds = persistent.map((damageType) => ({ slug: "persistent-damage", system: { persistent: { damageType } } }));
  const actor = {
    id: "pc-actor", uuid: "Actor.pcx", type: "character", items: [], attributes: { shield: null },
    system: { actions: [], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
    applyDamage: async () => {},
    get conditions() { return [...conds, ...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {} }; c.value += value; store.set(slug, c); return c; }),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: saveOutcome } } } }); return { total: 15, dice: [] }; }) } },
  };
  return { id, name: "Hero", tokenId: `${id}-token`, isDefeated: false, token: { id: `${id}-token`, x: 0, y, width: 1, height: 1, disposition: 1, move: async () => {} }, getFlag: () => false, actor };
}
function makeCombat(combatants, round = 3) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: combatants[0], scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; }, flags,
  };
  game.combats.contents.push(combat);
  return combat;
}
const reminders = () => ChatMessage.calls.filter((c) => /Rider effect/.test(c.content ?? ""));

beforeEach(() => { installFoundryStubs(); setGrabSaveTable(TABLE); saveOutcome = "failure"; });

describe("plain candidate Strike (rollAndApplyStrike)", () => {
  const setup = ({ strikeOpts = {}, persistent = ["bleed"], item = ANOPHILEX_TEXT(), round = 3 } = {}) => {
    const jaws = strikeAction(strikeOpts);
    const anop = anophilex({ strikes: [jaws], items: [{ type: "action", name: item.name, system: { ...item.system, slug: "drain-blood" } }] });
    const hero = target({ persistent });
    const combat = makeCombat([anop, hero], round);
    return { anop, hero, combat, jaws };
  };
  it("a jaws hit on a bleeding creature rolls Fortitude DC 30: failure Enfeebled 1, and the anophilex gets restricted Quickened for the NEXT round", async () => {
    const { anop, hero, combat } = setup();
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(hero.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(30);
    expect(hero.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(hero.actor.increaseCondition).toHaveBeenCalledWith("enfeebled", { value: 1 });
    expect(anop.created).toHaveLength(1);
    expect(anop.created[0].flags[MODULE]).toMatchObject({ agentSelfEffect: true, restrictedQuickened: { restrictTo: ["strike", "stride"], round: 4 } });
    // the GM sees one whisper that names the result (and no stale "resolve this manually" rider reminder)
    const notes = ChatMessage.calls.filter((c) => /Drain Blood/.test(c.content ?? "") && Array.isArray(c.whisper));
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toMatch(/Enfeebled 1/);
    expect(notes[0].content).toMatch(/Quickened/);
  });
  it("a critical failure gives Enfeebled 2", async () => {
    saveOutcome = "criticalFailure";
    const { anop, hero, combat } = setup();
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.increaseCondition).toHaveBeenCalledWith("enfeebled", { value: 2 });
    expect(anop.created).toHaveLength(1);
  });
  it.each(["success", "criticalSuccess"])("a %s save gives no Enfeebled but the anophilex still becomes Quickened (the drink happened)", async (o) => {
    saveOutcome = o;
    const { anop, hero, combat } = setup();
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.increaseCondition).not.toHaveBeenCalled();
    expect(anop.created).toHaveLength(1);
  });
  it.each(["failure", "criticalFailure"])("a Strike that %s does nothing: no save, no Enfeebled, no Quickened", async (o) => {
    const { anop, hero, combat } = setup({ strikeOpts: { outcome: o } });
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(hero.actor.increaseCondition).not.toHaveBeenCalled();
    expect(anop.created).toEqual([]);
  });
  it("a critical hit runs the rider once", async () => {
    const { anop, hero, combat } = setup({ strikeOpts: { outcome: "criticalSuccess" } });
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(anop.created).toHaveLength(1);
  });
  it.each([
    ["no persistent damage at all", []],
    ["persistent poison only", ["poison"]],
    ["persistent fire only", ["fire"]],
  ])("a target with %s: nothing", async (_n, persistent) => {
    const { anop, hero, combat } = setup({ persistent });
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(anop.created).toEqual([]);
  });
  it("a bleeding target among several persistent conditions still counts", async () => {
    const { anop, hero, combat } = setup({ persistent: ["fire", "bleed"] });
    await rollAndApplyStrike(combat, anop, hero);
    expect(anop.created).toHaveLength(1);
  });
  it("a Strike without the drain-blood attack effect does nothing", async () => {
    const { anop, hero, combat } = setup({ strikeOpts: { effects: [] } });
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(anop.created).toEqual([]);
  });
  it("a Strike that carries drain-blood but is not the jaws does nothing (jaws only)", async () => {
    const { anop, hero, combat } = setup({ strikeOpts: { slug: "claw", label: "Claw" } });
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(anop.created).toEqual([]);
  });
  it("a changed Drain Blood text (no table entry) does nothing and the old GM reminder still posts", async () => {
    const item = ANOPHILEX_TEXT();
    item.system.description.value = item.system.description.value.replace("drink the blood", "taste the blood");
    const { anop, hero, combat } = setup({ item });
    await rollAndApplyStrike(combat, anop, hero);
    expect(hero.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(anop.created).toEqual([]);
    expect(reminders()).toHaveLength(1);
  });
  it("the automated rider suppresses the GM reminder for the matched Anophilex only", async () => {
    const { anop, hero, combat } = setup();
    await rollAndApplyStrike(combat, anop, hero);
    expect(reminders()).toEqual([]);
    // another creature's Drain Blood (a different text) on a drain-blood Strike still reminds
    const other = anophilex({ id: "blood-hag", strikes: [strikeAction()], items: [{ type: "action", name: "Drain Blood", system: { slug: "drain-blood", description: { value: "<p>Something else entirely.</p>" } } }] });
    const hero2 = target({ id: "pcy" });
    const combat2 = makeCombat([other, hero2]);
    await rollAndApplyStrike(combat2, other, hero2);
    expect(reminders()).toHaveLength(1);
  });
  it("a failing save roll never blocks the Strike's own resolution and creates no Quickened", async () => {
    const { anop, hero, combat } = setup();
    hero.actor.saves.fortitude.roll = vi.fn(async () => { throw new Error("no roll"); });
    await expect(rollAndApplyStrike(combat, anop, hero)).resolves.not.toThrow();
    expect(anop.created).toEqual([]);
  });
});

describe("reaction Strike (the second call site, rollAndApplyStrikeAtVariant)", () => {
  const AVENGING_BITE = "<p><strong>Trigger</strong> A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.</p><hr /><p><strong>Effect</strong> The witchwarg makes a jaws Strike against the triggering creature.</p>";
  it("an Anophilex-text Strike made as a reaction runs the same rider", async () => {
    const jaws = strikeAction();
    const drain = ANOPHILEX_TEXT();
    const warg = anophilex({ id: "warg", strikes: [jaws], items: [
      { id: "ab", type: "action", name: "Avenging Bite", system: { actionType: { value: "reaction" }, rules: [], description: { value: AVENGING_BITE } } },
      { type: "action", name: drain.name, system: { ...drain.system, slug: "drain-blood" } },
    ] });
    warg.token.x = 100; warg.token.disposition = 1;
    const ally = anophilex({ id: "ally", strikes: [] , items: [] });
    ally.token.y = 100; ally.token.disposition = 1; ally.actor.id = "ally-actor";
    const bleeder = target({ id: "gob", persistent: ["bleed"], y: 0 });
    bleeder.token.disposition = -1;
    bleeder.actor.system.actions = [strikeAction({ slug: "stab", label: "Stab", effects: [] })];
    bleeder.getFlag = (_m, key) => ({ agentControlled: true })[key];
    const combat = makeCombat([bleeder, warg, ally]);
    await rollAndApplyStrike(combat, bleeder, ally);
    expect(jaws.rollCalls).toHaveLength(1);
    expect(bleeder.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(warg.created).toHaveLength(1);
    expect(warg.created[0].flags[MODULE].restrictedQuickened).toMatchObject({ restrictTo: ["strike", "stride"], round: 4 });
  });
});

describe("postStrikeRiderReminder itself", () => {
  it("skips the matched Anophilex Drain Blood and keeps every other rider", async () => {
    const anop = anophilex({ strikes: [], items: [{ type: "action", name: "Drain Blood", system: { ...ANOPHILEX_TEXT().system, slug: "drain-blood" } }] });
    await postStrikeRiderReminder(anop, strikeAction(), "success");
    expect(reminders()).toEqual([]);
    await postStrikeRiderReminder(anop, strikeAction({ effects: ["drain-blood", "grab-ish"] }), "success");
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0].content).toMatch(/grab-ish/);
    expect(reminders()[0].content).not.toMatch(/drink the blood/);
  });
  it("a Strike of another limb that carries the drain-blood effect is not automated, so its reminder stays", async () => {
    const anop = anophilex({ strikes: [], items: [{ type: "action", name: "Drain Blood", system: { ...ANOPHILEX_TEXT().system, slug: "drain-blood" } }] });
    await postStrikeRiderReminder(anop, strikeAction({ slug: "claw", label: "Claw" }), "success");
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0].content).toMatch(/drink the blood/);
  });
});
