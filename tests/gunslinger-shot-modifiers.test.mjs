// #1879: the Gunslinger shot-modifier feats -- Sniper's Aim, Vital Shot, Headshot, Twin Shot Knockdown --
// through the Gunslinger vocabulary and executor, with the real pf2e 8.7.2 feat text (from the audit fixture) and the
// real compendium weapons (tests/fixtures/gunslinger-firearm-slice.json).
//
// LIVE shapes (read-only query of the 14.371 world, pf2e 8.7.2): Sniper's Aim is a `feat` and Vital Shot an `action`
// item; both carry a toggleable `RollOption` rule (`snipers-aim`, `vital-shot`) in the default "all" domain, and
// `traits.value` is an Array. The live actor has `toggleRollOption(domain, option, itemId, value)`. The toggle mock
// below refuses an option the item does not carry, so a mistyped option name fails here as it would live. The rule
// elements themselves (the +2, the extra die, the bleed) are evaluated by pf2e and are not re-implemented.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/light-adapter.mjs", async (orig) => ({ ...(await orig()), visibilityBetween: vi.fn(() => "clear") }));

import { visibilityBetween } from "../scripts/light-adapter.mjs";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat, lightFlatCheckMisses, rememberHeadshotDamage } from "../scripts/dungeon-combat.mjs";
import { findGunslingerFeat, firearmFacts, headshotMemoryFromFlag, headshotMemoryToFlag, twinShotPair } from "../scripts/firearm-state.mjs";
import { readActorImmunity } from "../scripts/npc-ability-immunity-record.mjs";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { makeCombatant, lowerHpOnDamage } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;

/** The live rule elements of the two toggle feats (pf2e 8.7.2, read from the live world). */
const LIVE_RULES = {
  "snipers-aim": [
    { key: "RollOption", option: "snipers-aim", toggleable: true },
    { key: "FlatModifier", predicate: ["snipers-aim"], selector: "ranged-attack-roll", type: "circumstance", value: 2 },
    { key: "Note", predicate: ["target:condition:concealed"], selector: "ranged-attack-roll", text: "PF2E.SpecificRule.SnipersAim.Note", title: "{item|name}" },
    { key: "AdjustModifier", predicate: ["snipers-aim"], selector: "strike-attack-roll", slug: "kickback", suppress: true },
  ],
  "vital-shot": [
    { key: "RollOption", option: "vital-shot", toggleable: true },
    { key: "DamageDice", diceNumber: 1, predicate: ["vital-shot", "target:condition:off-guard"], selector: "ranged-strike-damage" },
    { key: "DamageDice", damageType: "bleed", diceNumber: "ternary(gte(@actor.level,15),3,ternary(gte(@actor.level,9),2,1))", dieSize: "d6", predicate: ["vital-shot", "target:condition:off-guard"], selector: "ranged-strike-damage" },
  ],
};

/** A feat or action item built from its audit row (the real description, traits and cost). */
export function shotItem(slug, id = `id-${slug}`) {
  const e = AUDIT.find((x) => x.slug === slug);
  return {
    id, slug, name: e.name, type: e.type,
    system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] }, rules: LIVE_RULES[slug] ?? [] },
  };
}

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.game.time = { worldTime: 1000 };
  globalThis.game.settings = { get: () => undefined };
  visibilityBetween.mockReset();
  visibilityBetween.mockReturnValue("clear");
});

function foeAt(id, gx, { initiative = 8, conditions = [] } = {}) {
  const c = makeCombatant({ id, gx, gy: 0, disposition: 1 });
  c.initiative = initiative;
  c.actor.uuid = `Actor.${id}`;
  c.actor.items = [];
  c.actor.conditions = conditions;
  return c;
}
const asFoe = (c) => ({ id: c.id, name: c.id, tokenUuid: c.token.uuid, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / 100), distanceFeet: Math.abs(c.token.x / 100) * 5, token: c.token, actor: c.actor });

/** A flat check rolls this total (`flat.total`); the d20 is the only Roll the module makes in these tests. */
let flatTotal = 20;
let flatRolls = 0;
function installFlatRoll() {
  flatRolls = 0;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { flatRolls += 1; this.total = flatTotal; return this; }
    async toMessage() {}
  };
}

/**
 * A gunslinger holding `weapon` with the feat `featSlug`, one or more foes, and a Strike whose roll records the
 * roll options that were switched on at that moment. `outcome` is the attack's outcome (or a list, one per Strike).
 */
export function setup({
  featSlug, weapon = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), weapons = null, foes = [foeAt("orc", 2)], actions = 3,
  outcome = "success", extraFeats = [], level = 6, memory = null, save = "failure", immunityUntil = null, classDc = 24,
} = {}) {
  const outcomes = Array.isArray(outcome) ? [...outcome] : null;
  const held = weapons ?? [weapon];
  const rolled = [];
  const strikes = held.map((w) => {
    const st = firearmStrike(w);
    st.variants.forEach((v, i) => {
      v.index = i;
      v.roll = vi.fn(async (args) => {
        rolled.push({ variant: i, weaponId: w.id, args, options: { ...(gunslinger.actor.rollOptions?.all ?? {}) } });
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes ? outcomes.shift() : outcome } } }, rolls: [{}] });
        await w.consumeAmmo();
      });
    });
    st.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 7 }) }));
    st.critical = st.damage;
    return st;
  });
  const strike = strikes[0];
  const feat = featSlug ? shotItem(featSlug) : null;
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: held, stack: [ammoItem(held[0].system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes, picks: [], actionsRemaining: actions,
    feats: [...(feat ? [feat] : []), ...extraFeats].filter((i) => i.type === "feat"), strikes,
  });
  // LIVE shape: Vital Shot is an `action` item (pf2e.actionspf2e), listed in itemTypes.action, not itemTypes.feat.
  actor.itemTypes.action = [...(feat ? [feat] : []), ...extraFeats].filter((i) => i.type === "action");
  actor.level = level;
  actor.rollOptions = { all: {} };
  const items = [...(feat ? [feat] : []), ...extraFeats];
  actor.toggleRollOption = vi.fn(async (domain, option, itemId, value) => {
    const item = items.find((i) => i.id === itemId);
    const rule = (item?.system.rules ?? []).find((r) => r.key === "RollOption" && r.option === option && r.toggleable === true);
    if (!rule) throw new Error(`no toggleable RollOption "${option}" on item ${itemId}`);
    actor.rollOptions[domain] = { ...actor.rollOptions[domain], [option]: value };
    return true;
  });
  const flags = {};
  // LIVE shapes: the class DC is `actor.classDC.dc.value` (Statistic); the Gunslinger's Headshot memory is an array flag.
  actor.classDC = classDc === null ? null : { slug: "gunslinger", dc: { value: classDc } };
  actor.classDCs = actor.classDC ? [actor.classDC] : [];
  if (memory) flags.headshotMemory = headshotMemoryToFlag(memory);
  for (const foe of foes) {
    foe.actor.saves = { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: ["criticalFailure", "failure", "success", "criticalSuccess"].indexOf(save) })) } };
    foe.actor.update = vi.fn(async (changes) => { if ("system.attributes.hp.value" in changes) foe.actor.system.attributes.hp.value = changes["system.attributes.hp.value"]; });
    foe.toggleDefeated = vi.fn(async () => { foe.isDefeated = true; });
    lowerHpOnDamage(foe); // #3058: Headshot's memory needs a Strike that damaged the foe, so the hit really lowers its HP
    foe.actor.traits = new Set(foe.actor.traits ?? []);
  }
  actor.getFlag = vi.fn((_m, k) => flags[k]);
  actor.setFlag = vi.fn(async (_m, k, v) => { flags[k] = v; });
  combat.round = 1;
  combat.turns = [gunslinger, ...foes];
  combat.combatants = Object.assign([gunslinger, ...foes], { get: (id) => [gunslinger, ...foes].find((c) => c.id === id) });
  gunslinger.initiative = 15;
  if (immunityUntil !== null) {
    // the live record shape (#1817): `{ "<source key, dots as underscores>": { "<slug>": <worldTime expiry> } }`
    flags.npcAbilityImmunity = { [foes[0].token.uuid.replace(/\./g, "_")]: { headshot: immunityUntil } };
  }
  const entries = (extra = {}) => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, ...extra });
  const entry = entries()[0];
  if (entry) turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, entries, candidate, weapon: held[0], weapons: held, strike, strikes, foes, flags, rolled, feat };
}
export const run = (s) => executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);

describe("the pinned text (all four feats)", () => {
  for (const [slug, kind, replace] of [
    ["snipers-aim", "snipersAim", ["+2 circumstance bonus", "+3 circumstance bonus"]],
    ["vital-shot", "vitalShot", ["an extra die of weapon damage", "an extra die of weapon healing"]],
    ["headshot", "headshot", ["within the last minute", "within the last hour"]],
    ["twin-shot-knockdown", "twinShotKnockdown", ["If both Strikes are successful", "If either Strike is successful"]],
  ]) {
    it(`${slug}: the real pf2e 8.7.2 text is accepted; a drifted text disables only this entry`, () => {
      expect(findGunslingerFeat(shotItem(slug))).toMatchObject({ kind });
      const drifted = shotItem(slug);
      drifted.system.description.value = drifted.system.description.value.replace(replace[0], replace[1]);
      expect(drifted.system.description.value).not.toBe(shotItem(slug).system.description.value);
      expect(findGunslingerFeat(drifted)).toBeNull();
    });
  }
});

describe("Sniper's Aim: vocabulary", () => {
  it("is offered for a ranged weapon and a foe in range, 2 actions, with its live (rule-bearing) item", () => {
    const s = setup({ featSlug: "snipers-aim" });
    expect(s.entries()).toHaveLength(1);
    expect(s.entry).toMatchObject({ gunslingerKind: "snipersAim", cost: 2, targetId: "orc" });
    expect(s.entry.summary).toMatch(/\+2/);
  });
  it("is offered for a crossbow, and for a ranged weapon that is not a firearm (a bow, thrown weapon)", () => {
    expect(setup({ featSlug: "snipers-aim", weapon: liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 }) }).entries()).toHaveLength(1);
  });
  it("one candidate per foe in range; none past the weapon's maximum range", () => {
    expect(setup({ featSlug: "snipers-aim", foes: [foeAt("a", 2), foeAt("b", 4)] }).entries().map((e) => e.targetId)).toEqual(["a", "b"]);
    expect(setup({ featSlug: "snipers-aim", foes: [foeAt("far", 60)] }).entries()).toEqual([]); // 300 ft; the pistol's maximum range is 240 ft
  });
  it("is not offered with an empty weapon, a melee weapon, no wielded weapon or one action", () => {
    expect(setup({ featSlug: "snipers-aim", weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "snipers-aim", weapon: liveWeapon("longsword", { handsHeld: 1 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "snipers-aim", weapon: liveWeapon("flintlock-pistol", { handsHeld: 0, rounds: 1 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "snipers-aim", actions: 1 }).entries()).toEqual([]);
  });
  it("makes a Strike, so a finisher bars it", () => {
    const s = setup({ featSlug: "snipers-aim" });
    expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: false } })).toHaveLength(1);
    expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: true } })).toEqual([]);
  });
});

describe("Sniper's Aim: execution", () => {
  it("switches the feat's own snipers-aim option on for exactly the one Strike, then off", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim" });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.rolled).toHaveLength(1);
    expect(s.rolled[0].options).toEqual({ "snipers-aim": true }); // on while the attack was rolled
    expect(s.actor.rollOptions.all).toEqual({ "snipers-aim": false }); // and off afterwards
    expect(s.actor.toggleRollOption.mock.calls.map((c) => c.slice(0, 4))).toEqual([
      ["all", "snipers-aim", "id-snipers-aim", true],
      ["all", "snipers-aim", "id-snipers-aim", false],
    ]);
  });
  it("rolls at the turn's multiple attack penalty and reports the Strike", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim", outcome: "criticalSuccess" });
    turnState(s.combat).mapIncrement = 1;
    const result = await run(s);
    expect(s.rolled[0].variant).toBe(1);
    expect(result.strikeRecords).toEqual([{ slug: s.entry.weaponSlug, targetId: "orc", outcome: "criticalSuccess" }]);
  });
  it("the option is switched off even when the Strike throws", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim" });
    s.strike.variants.forEach((v) => { v.roll = vi.fn(async () => { throw new Error("roll broke"); }); });
    await expect(run(s)).rejects.toThrow("roll broke");
    expect(s.actor.rollOptions.all["snipers-aim"]).toBe(false);
  });
  it("a toggle that cannot be set spends nothing and rolls nothing", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim" });
    s.actor.toggleRollOption = vi.fn(async () => { throw new Error("no such toggle"); });
    expect(await run(s)).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
  });
  it("a concealed target gets no flat check: the Strike is rolled whatever a flat d20 would have shown", async () => {
    installFlatRoll();
    flatTotal = 1; // would fail DC 5
    visibilityBetween.mockReturnValue("concealed");
    const s = setup({ featSlug: "snipers-aim" });
    await run(s);
    expect(flatRolls).toBe(0);
    expect(s.rolled).toHaveLength(1);
  });
  it("a clear target rolls no flat check", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim" });
    await run(s);
    expect(flatRolls).toBe(0);
  });
  it("is re-read now: a weapon no longer wielded, a target out of range or a pick for another feat spends nothing", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim" });
    s.weapon.system.equipped = { carryType: "stowed", handsHeld: 0 };
    expect(await run(s)).toEqual({ performed: false });
    const far = setup({ featSlug: "snipers-aim" });
    far.foes[0].token.x = 60 * 100;
    expect(await run(far)).toEqual({ performed: false });
    expect(far.rolled).toHaveLength(0);
  });
});

describe("the flat check Sniper's Aim skips (#1879): only the concealed one", () => {
  const who = () => ({ name: "gs", token: {} });
  const foe = () => ({ name: "orc", token: {} });
  it("concealed: the DC 5 check is rolled normally, and skipped with ignoreConcealment", async () => {
    installFlatRoll();
    visibilityBetween.mockReturnValue("concealed");
    flatTotal = 4;
    expect(await lightFlatCheckMisses({}, who(), foe())).toBe(true);
    expect(flatRolls).toBe(1);
    flatRolls = 0;
    expect(await lightFlatCheckMisses({}, who(), foe(), { ignoreConcealment: true })).toBe(false);
    expect(flatRolls).toBe(0);
  });
  it("hidden: Hidden is not concealment, so the DC 11 check is still rolled with ignoreConcealment (10 misses, 11 hits)", async () => {
    installFlatRoll();
    visibilityBetween.mockReturnValue("hidden");
    flatTotal = 10;
    expect(await lightFlatCheckMisses({}, who(), foe(), { ignoreConcealment: true })).toBe(true);
    flatTotal = 11;
    expect(await lightFlatCheckMisses({}, who(), foe(), { ignoreConcealment: true })).toBe(false);
    expect(flatRolls).toBe(2);
  });
  it("clear: nothing rolled either way", async () => {
    installFlatRoll();
    expect(await lightFlatCheckMisses({}, who(), foe(), { ignoreConcealment: true })).toBe(false);
    expect(flatRolls).toBe(0);
  });
});

describe("Vital Shot: vocabulary", () => {
  it("is an action item live (not a feat) and is still found: offered for a ranged weapon and a foe in range, 2 actions", () => {
    const s = setup({ featSlug: "vital-shot" });
    expect(s.feat.type).toBe("action");
    expect(s.actor.itemTypes.feat).not.toContain(s.feat);
    expect(s.actor.itemTypes.action).toContain(s.feat);
    expect(s.entries()).toHaveLength(1);
    expect(s.entry).toMatchObject({ gunslingerKind: "vitalShot", cost: 2, targetId: "orc" });
    expect(s.entry.summary).toMatch(/Off-Guard/);
  });
  it("is offered for a crossbow; one candidate per foe in range; none past the maximum range", () => {
    expect(setup({ featSlug: "vital-shot", weapon: liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 }) }).entries()).toHaveLength(1);
    expect(setup({ featSlug: "vital-shot", foes: [foeAt("a", 2), foeAt("b", 4)] }).entries().map((e) => e.targetId)).toEqual(["a", "b"]);
    expect(setup({ featSlug: "vital-shot", foes: [foeAt("far", 60)] }).entries()).toEqual([]);
  });
  it("is not offered with an empty weapon, a melee weapon, nothing wielded or one action", () => {
    expect(setup({ featSlug: "vital-shot", weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "vital-shot", weapon: liveWeapon("longsword", { handsHeld: 1 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "vital-shot", weapon: liveWeapon("flintlock-pistol", { handsHeld: 0, rounds: 1 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "vital-shot", actions: 1 }).entries()).toEqual([]);
  });
  it("both toggle feats can sit on one actor: each is offered on its own item", () => {
    const s = setup({ featSlug: "vital-shot", extraFeats: [shotItem("snipers-aim")] });
    expect(s.entries().map((e) => e.gunslingerKind).sort()).toEqual(["snipersAim", "vitalShot"]);
  });
});

describe("Vital Shot: execution", () => {
  it("switches the action's own vital-shot option on for exactly the one Strike, then off", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "vital-shot" });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.rolled).toHaveLength(1);
    expect(s.rolled[0].options).toEqual({ "vital-shot": true });
    expect(s.actor.rollOptions.all).toEqual({ "vital-shot": false });
    expect(s.actor.toggleRollOption.mock.calls.map((c) => c.slice(0, 4))).toEqual([
      ["all", "vital-shot", "id-vital-shot", true],
      ["all", "vital-shot", "id-vital-shot", false],
    ]);
  });
  it("the option stays on across the damage roll: still on when the damage is rolled, off only after", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "vital-shot", outcome: "success" });
    let atDamage = null;
    s.strike.damage = vi.fn(async () => { atDamage = { ...s.actor.rollOptions.all }; return { total: 7, alter: async () => ({ total: 7 }) }; });
    await run(s);
    expect(atDamage).toEqual({ "vital-shot": true });
  });
  it("does not touch concealment: a concealed target still gets its flat check", async () => {
    installFlatRoll();
    visibilityBetween.mockReturnValue("concealed");
    flatTotal = 1;
    const s = setup({ featSlug: "vital-shot" });
    expect(await run(s)).toMatchObject({ performed: true, strikeRecords: [{ outcome: "failure" }] });
    expect(flatRolls).toBe(1);
    expect(s.rolled).toHaveLength(0);
  });
  it("does not leave a snipers-aim option on, and the option is switched off even when the Strike throws", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "vital-shot" });
    s.strike.variants.forEach((v) => { v.roll = vi.fn(async () => { throw new Error("roll broke"); }); });
    await expect(run(s)).rejects.toThrow("roll broke");
    expect(s.actor.rollOptions.all).toEqual({ "vital-shot": false });
  });
  it("a toggle that cannot be set spends nothing", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "vital-shot" });
    s.actor.toggleRollOption = vi.fn(async () => { throw new Error("no such toggle"); });
    expect(await run(s)).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
  });
});

const BASE_MEMORY = { orc: { "flintlock-pistol": 990 } }; // damaged ten seconds ago with the same weapon (worldTime 1000)

describe("Headshot: vocabulary", () => {
  it("is offered after the Gunslinger damaged the target with the same weapon within a minute, 2 actions", () => {
    const s = setup({ featSlug: "headshot", memory: BASE_MEMORY });
    expect(s.entries()).toHaveLength(1);
    expect(s.entry).toMatchObject({ gunslingerKind: "headshot", cost: 2, targetId: "orc" });
    expect(s.entry.summary).toMatch(/Fortitude/);
  });
  it("is offered for a crossbow too (it is a crossbow or firearm Strike)", () => {
    expect(setup({ featSlug: "headshot", weapon: liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 }), memory: { orc: { "hand-crossbow": 990 } } }).entries()).toHaveLength(1);
  });
  it("the minute is 60 s of world time: a hit 60 s ago counts, 61 s ago does not", () => {
    globalThis.game.time.worldTime = 1050;
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY }).entries()).toHaveLength(1); // 60 s
    globalThis.game.time.worldTime = 1051;
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY }).entries()).toEqual([]); // 61 s
  });
  it("is not offered with no memory, a malformed memory, another weapon's hit or another target's", () => {
    expect(setup({ featSlug: "headshot" }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: { orc: { "hand-crossbow": 990 } } }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: { goblin: { "flintlock-pistol": 990 } } }).entries()).toEqual([]);
    const bad = setup({ featSlug: "headshot" });
    bad.flags.headshotMemory = "not an array";
    expect(bad.entries()).toEqual([]);
  });
  it("is not offered at a headless target (an ooze, a dullahan), whichever live trait shape says so", () => {
    const ooze = foeAt("orc", 2);
    ooze.actor.system.traits.value = ["ooze"]; // the live Array shape
    expect(setup({ featSlug: "headshot", foes: [ooze], memory: BASE_MEMORY }).entries()).toEqual([]);
    const gel = foeAt("orc", 2);
    gel.actor.traits = new Set(["ooze"]); // the live Set shape
    const s = setup({ featSlug: "headshot", foes: [gel], memory: BASE_MEMORY });
    s.foes[0].actor.traits = new Set(["ooze"]);
    expect(s.entries()).toEqual([]);
    const dullahan = foeAt("orc", 2);
    dullahan.actor.name = "Dullahan";
    expect(setup({ featSlug: "headshot", foes: [dullahan], memory: BASE_MEMORY }).entries()).toEqual([]);
  });
  it("is not offered while the target holds a live 1-day immunity on the Gunslinger's record; it is once that expires", () => {
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, immunityUntil: 1000 + 86400 }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, immunityUntil: 1000 }).entries()).toHaveLength(1); // expired this second
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, immunityUntil: 500 }).entries()).toHaveLength(1);
  });
  it("is not offered without a class DC, with an empty weapon, a melee weapon, nothing wielded or one action", () => {
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, classDc: null }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, weapon: liveWeapon("longsword", { handsHeld: 1 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, weapon: liveWeapon("flintlock-pistol", { handsHeld: 0, rounds: 1 }) }).entries()).toEqual([]);
    expect(setup({ featSlug: "headshot", memory: BASE_MEMORY, actions: 1 }).entries()).toEqual([]);
  });
});

describe("Headshot: execution", () => {
  const saveCalls = (s) => s.foes[0].actor.saves.fortitude.roll.mock.calls;
  it("a critical success rolls the target's Fortitude save against the class DC with the death and incapacitation traits", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess", save: "success" });
    await run(s);
    expect(saveCalls(s)).toHaveLength(1);
    expect(saveCalls(s)[0][0]).toMatchObject({ dc: { value: 24 } });
    expect(saveCalls(s)[0][0].extraRollOptions).toEqual(expect.arrayContaining(["death", "incapacitation"]));
  });
  it("a failed save kills the target and writes no immunity", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess", save: "failure" });
    const result = await run(s);
    expect(s.foes[0].actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 0 });
    expect(s.foes[0].toggleDefeated).toHaveBeenCalled();
    expect(result.results.map((r) => r.text).join("\n")).toMatch(/dies/);
    expect(s.flags.npcAbilityImmunity).toBeUndefined();
  });
  it("a critical failure kills too", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess", save: "criticalFailure" });
    await run(s);
    expect(s.foes[0].toggleDefeated).toHaveBeenCalled();
  });
  it("a passed save leaves the target alive and immune for a day, keyed by the target on the Gunslinger; Headshot is then not offered", async () => {
    installFlatRoll();
    for (const save of ["success", "criticalSuccess"]) {
      const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess", save });
      await run(s);
      expect(s.foes[0].toggleDefeated).not.toHaveBeenCalled();
      expect(readActorImmunity(s.actor, "Scene.s.Token.orc", "headshot")).toBe(1000 + 86400);
      expect(s.entries()).toEqual([]); // the live flag now carries the immunity
    }
  });
  it("a hit that is not a critical success forces no save", async () => {
    installFlatRoll();
    for (const outcome of ["success", "failure", "criticalFailure"]) {
      const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome });
      expect(await run(s)).toMatchObject({ performed: true, attacks: 1 });
      expect(saveCalls(s)).toHaveLength(0);
      expect(s.foes[0].toggleDefeated).not.toHaveBeenCalled();
    }
  });
  it("a critical success that already defeated the target rolls no save", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess" });
    s.strike.critical = vi.fn(async () => { s.foes[0].isDefeated = true; return { total: 14, alter: async () => ({ total: 14 }) }; }); // a critical hit rolls the critical damage
    await run(s);
    expect(saveCalls(s)).toHaveLength(0);
  });
  it("is re-read now: a minute that has passed, a headless target, a live immunity, no class DC or an unloaded weapon spends nothing and rolls nothing", async () => {
    installFlatRoll();
    const stale = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess" });
    globalThis.game.time.worldTime = 1100; // the offer was made at 1000; the pick runs later
    expect(await run(stale)).toEqual({ performed: false });
    globalThis.game.time.worldTime = 1000;
    const headless = setup({ featSlug: "headshot", memory: BASE_MEMORY });
    headless.foes[0].actor.system.traits.value = ["ooze"];
    expect(await run(headless)).toEqual({ performed: false });
    const immune = setup({ featSlug: "headshot", memory: BASE_MEMORY });
    immune.flags.npcAbilityImmunity = { Scene_s_Token_orc: { headshot: 90000 } };
    expect(await run(immune)).toEqual({ performed: false });
    const noDc = setup({ featSlug: "headshot", memory: BASE_MEMORY });
    noDc.actor.classDC = null;
    noDc.actor.classDCs = [];
    expect(await run(noDc)).toEqual({ performed: false });
    const unloaded = setup({ featSlug: "headshot", memory: BASE_MEMORY });
    unloaded.weapon.subitems = [];
    expect(await run(unloaded)).toEqual({ performed: false });
    for (const s of [stale, headless, immune, noDc, unloaded]) expect(s.rolled).toHaveLength(0);
  });
  it("an unanswered save is reported to the GM and the target is neither killed nor marked immune", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "headshot", memory: BASE_MEMORY, outcome: "criticalSuccess" });
    s.foes[0].actor.saves.fortitude.roll = vi.fn(async () => undefined); // pf2e returned no roll (cancelled or timed out)
    const result = await run(s);
    expect(result.gmNote).toMatch(/resolve it by hand/);
    expect(s.foes[0].toggleDefeated).not.toHaveBeenCalled();
    expect(s.flags.npcAbilityImmunity).toBeUndefined();
  });
});

describe("Headshot: the memory the funnel writes (#1879)", () => {
  const record = (over = {}) => ({ slug: "flintlock-pistol", targetId: "orc", outcome: "success", ...over });
  it("records a damaging hit per target and weapon on a Gunslinger who owns Headshot, as a stored array", async () => {
    const s = setup({ featSlug: "headshot" });
    await rememberHeadshotDamage(s.gunslinger, [record()]);
    expect(s.flags.headshotMemory).toEqual([{ targetId: "orc", weaponKey: "flintlock-pistol", at: 1000 }]);
    expect(headshotMemoryFromFlag(s.flags.headshotMemory)).toEqual({ orc: { "flintlock-pistol": 1000 } });
  });
  it("records a critical success and every Strike of a multi-Strike action", async () => {
    const s = setup({ featSlug: "headshot" });
    await rememberHeadshotDamage(s.gunslinger, [record({ outcome: "criticalSuccess" }), record({ slug: "hand-crossbow", targetId: "goblin" })]);
    expect(headshotMemoryFromFlag(s.flags.headshotMemory)).toEqual({ orc: { "flintlock-pistol": 1000 }, goblin: { "hand-crossbow": 1000 } });
  });
  it("a miss, a hit marked as dealing no damage and a record with no weapon or target are not remembered", async () => {
    const s = setup({ featSlug: "headshot" });
    await rememberHeadshotDamage(s.gunslinger, [record({ outcome: "failure" }), record({ outcome: "criticalFailure" }), record({ damaged: false }), record({ slug: null }), record({ targetId: null })]);
    expect(s.actor.setFlag).not.toHaveBeenCalled();
  });
  it("prunes what is older than a minute and keeps the newer write (a replaced array, not a merged object)", async () => {
    const s = setup({ featSlug: "headshot", memory: { old: { "flintlock-pistol": 100 }, orc: { "flintlock-pistol": 990 } } });
    await rememberHeadshotDamage(s.gunslinger, [record({ slug: "hand-crossbow" })]);
    expect(headshotMemoryFromFlag(s.flags.headshotMemory)).toEqual({ orc: { "flintlock-pistol": 990, "hand-crossbow": 1000 } });
  });
  it("writes nothing for an actor that does not own Headshot, and never throws when the write fails", async () => {
    const plain = setup({ featSlug: "snipers-aim" });
    await rememberHeadshotDamage(plain.gunslinger, [record()]);
    expect(plain.actor.setFlag).not.toHaveBeenCalled();
    const s = setup({ featSlug: "headshot" });
    s.actor.setFlag = vi.fn(async () => { throw new Error("flag write failed"); });
    await expect(rememberHeadshotDamage(s.gunslinger, [record()])).resolves.toBeUndefined();
  });
  it("is written by the real turn funnel: a Sniper's Aim hit made through applyAgentDecision is remembered for the next Headshot", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim", extraFeats: [shotItem("headshot")], weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 2 }), outcome: "success" });
    expect(s.entries().map((e) => e.gunslingerKind)).toEqual(["snipersAim"]); // no memory yet: no Headshot offer
    await applyAgentDecision(s.combat, "gs", `feat:${s.entry.itemId}:${s.entry.targetId}:${s.entry.slug}`);
    expect(s.rolled).toHaveLength(1);
    expect(headshotMemoryFromFlag(s.flags.headshotMemory)).toEqual({ orc: { [s.entry.weaponSlug]: 1000 } });
    expect(s.entries().map((e) => e.gunslingerKind).sort()).toEqual(["headshot", "snipersAim"]); // now it is offered
  });
  it("#3058: a hit fully absorbed by resistance deals no damage, so nothing is remembered and Headshot is not offered", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "snipers-aim", extraFeats: [shotItem("headshot")], weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 2 }), outcome: "success" });
    for (const c of s.combat.turns ?? []) if (c.id === "orc") c.actor.applyDamage = vi.fn(async () => {}); // resistance takes all of it
    await applyAgentDecision(s.combat, "gs", `feat:${s.entry.itemId}:${s.entry.targetId}:${s.entry.slug}`);
    expect(s.rolled).toHaveLength(1);
    expect(headshotMemoryFromFlag(s.flags.headshotMemory)).toEqual({});
    expect(s.entries().map((e) => e.gunslingerKind)).toEqual(["snipersAim"]);
  });
});

const pistols = (extra = {}) => [
  liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1, ...extra }),
  liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1, ...extra }), // an identical second pistol: the same slug, its own item id
];

describe("twinShotPair: a loaded crossbow or firearm in each hand", () => {
  const actorWith = (...weapons) => ({ itemTypes: { weapon: weapons }, items: weapons });
  it("two loaded one-handed firearms, or a firearm and a crossbow, make a pair", () => {
    const [a, b] = pistols();
    expect(twinShotPair(actorWith(a, b))).toEqual([a, b]);
    const crossbow = liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 });
    expect(twinShotPair(actorWith(a, crossbow))).toEqual([a, crossbow]);
  });
  it("one loaded and one empty, a two-handed weapon, one weapon, a melee weapon or an unheld weapon give null", () => {
    const [a, b] = pistols();
    expect(twinShotPair(actorWith(a, liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })))).toBeNull();
    expect(twinShotPair(actorWith(a, liveWeapon("flintlock-pistol", { handsHeld: 2, rounds: 1 })))).toBeNull(); // a pistol held in both hands is one weapon in two hands
    expect(twinShotPair(actorWith(a))).toBeNull();
    expect(twinShotPair(actorWith(a, liveWeapon("longsword", { handsHeld: 1 })))).toBeNull();
    expect(twinShotPair(actorWith(a, liveWeapon("flintlock-pistol", { handsHeld: 0, rounds: 1 })))).toBeNull();
    expect(twinShotPair(actorWith())).toBeNull();
    expect(twinShotPair(null)).toBeNull();
    expect(twinShotPair(actorWith(a, b, liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })))).toBeNull(); // three held weapons are not one per hand
  });
  it("a broken or jammed weapon does not count", () => {
    const [a, b] = pistols();
    b.isBroken = true;
    expect(twinShotPair(actorWith(a, b))).toBeNull();
  });
});

describe("Twin Shot Knockdown: vocabulary", () => {
  it("is offered with a loaded firearm or crossbow in each hand and a foe in range of both, 2 actions", () => {
    const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols() });
    expect(s.entries()).toHaveLength(1);
    expect(s.entry).toMatchObject({ gunslingerKind: "twinShotKnockdown", cost: 2, targetId: "orc" });
    expect(s.entry.summary).toMatch(/Prone/);
  });
  it("one candidate per foe, and none past the shorter maximum range of the pair", () => {
    expect(setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), foes: [foeAt("a", 2), foeAt("b", 4)] }).entries().map((e) => e.targetId)).toEqual(["a", "b"]);
    // a flintlock pistol reaches 240 ft; a hand crossbow 6 x 60 ft = 360 ft: the pair reaches 240 ft
    const mixed = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })];
    expect(setup({ featSlug: "twin-shot-knockdown", weapons: mixed, foes: [foeAt("near", 40)] }).entries()).toHaveLength(1); // 200 ft
    expect(setup({ featSlug: "twin-shot-knockdown", weapons: mixed, foes: [foeAt("far", 60)] }).entries()).toEqual([]); // 300 ft
  });
  it("is not offered with one weapon, an empty second weapon, a two-handed weapon, a melee weapon or one action", () => {
    expect(setup({ featSlug: "twin-shot-knockdown" }).entries()).toEqual([]);
    expect(setup({ featSlug: "twin-shot-knockdown", weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] }).entries()).toEqual([]);
    expect(setup({ featSlug: "twin-shot-knockdown", weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("longsword", { handsHeld: 1 })] }).entries()).toEqual([]);
    expect(setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), actions: 1 }).entries()).toEqual([]);
  });
});

describe("Twin Shot Knockdown: execution", () => {
  const conditionsOf = (c) => c.actor.increaseCondition.mock.calls.map((x) => x[0]);
  it("fires each weapon once, at the same target, the second a step further down the multiple attack penalty", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), outcome: ["success", "success"] });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(s.rolled.map((r) => [r.weaponId, r.variant])).toEqual([[s.weapons[0].id, 0], [s.weapons[1].id, 1]]); // two identical pistols: each fires its own Strike
    expect(result.strikeRecords.map((r) => r.targetId)).toEqual(["orc", "orc"]);
  });
  it("starts from the turn's multiple attack penalty", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), outcome: ["success", "success"] });
    turnState(s.combat).mapIncrement = 1;
    await run(s);
    expect(s.rolled.map((r) => r.variant)).toEqual([1, 2]);
  });
  it("knocks the target Prone only when both Strikes are successful (a success or a critical success each)", async () => {
    installFlatRoll();
    for (const outcome of [["success", "success"], ["criticalSuccess", "success"], ["success", "criticalSuccess"], ["criticalSuccess", "criticalSuccess"]]) {
      const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), outcome });
      await run(s);
      expect(conditionsOf(s.foes[0])).toEqual(["prone"]);
    }
    for (const outcome of [["failure", "success"], ["success", "failure"], ["failure", "failure"], ["criticalFailure", "criticalSuccess"], ["criticalSuccess", "criticalFailure"]]) {
      const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), outcome });
      await run(s);
      expect(conditionsOf(s.foes[0])).toEqual([]);
    }
  });
  it("skips the second Strike when the first defeated the target, and knocks nothing Prone", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), outcome: ["criticalSuccess", "success"] });
    s.strikes[0].critical = vi.fn(async () => { s.foes[0].isDefeated = true; return { total: 14, alter: async () => ({ total: 14 }) }; });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.rolled).toHaveLength(1);
    expect(conditionsOf(s.foes[0])).toEqual([]);
  });
  it("an already Prone target is not knocked Prone again (and nothing throws)", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols(), outcome: ["success", "success"] });
    s.foes[0].actor.conditions = [{ slug: "prone" }];
    s.foes[0].actor.getCondition = vi.fn((slug) => (slug === "prone" ? { slug: "prone" } : null));
    s.foes[0].actor.itemTypes.condition = [{ slug: "prone" }];
    await run(s);
    expect(conditionsOf(s.foes[0])).toEqual([]);
  });
  it("is re-read now: a pair that no longer holds, or a target out of range, spends nothing", async () => {
    installFlatRoll();
    const s = setup({ featSlug: "twin-shot-knockdown", weapons: pistols() });
    s.weapons[1].subitems = [];
    expect(await run(s)).toEqual({ performed: false });
    const far = setup({ featSlug: "twin-shot-knockdown", weapons: pistols() });
    far.foes[0].token.x = 60 * 100;
    expect(await run(far)).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
    expect(far.rolled).toHaveLength(0);
  });
  it("both Strikes reach the turn funnel's records, so Headshot's memory sees each weapon (through the real funnel)", async () => {
    installFlatRoll();
    const crossbow = liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 });
    const s = setup({ featSlug: "twin-shot-knockdown", extraFeats: [shotItem("headshot")], weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), crossbow], outcome: ["success", "success"] });
    await applyAgentDecision(s.combat, "gs", `feat:${s.entry.itemId}:${s.entry.targetId}:${s.entry.slug}`);
    expect(headshotMemoryFromFlag(s.flags.headshotMemory)).toEqual({ orc: { "flintlock-pistol": 1000, "hand-crossbow": 1000 } });
  });
});
