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
import { computeGunslingerVocabularyEntries, executeGunslingerFeat, lightFlatCheckMisses } from "../scripts/dungeon-combat.mjs";
import { findGunslingerFeat, firearmFacts } from "../scripts/firearm-state.mjs";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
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
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / 100), distanceFeet: Math.abs(c.token.x / 100) * 5, token: c.token, actor: c.actor });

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
  featSlug, weapon = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), foes = [foeAt("orc", 2)], actions = 3,
  outcome = "success", extraFeats = [], level = 6,
} = {}) {
  const outcomes = Array.isArray(outcome) ? [...outcome] : null;
  const strike = firearmStrike(weapon);
  const rolled = [];
  strike.variants.forEach((v, i) => {
    v.index = i;
    v.roll = vi.fn(async (args) => {
      rolled.push({ variant: i, args, options: { ...(gunslinger.actor.rollOptions?.all ?? {}) } });
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes ? outcomes.shift() : outcome } } }, rolls: [{}] });
      await weapon.consumeAmmo();
    });
  });
  strike.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 7 }) }));
  strike.critical = strike.damage;
  const feat = featSlug ? shotItem(featSlug) : null;
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: [weapon], stack: [ammoItem(weapon.system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes, picks: [], actionsRemaining: actions,
    feats: [...(feat ? [feat] : []), ...extraFeats].filter((i) => i.type === "feat"), strikes: [strike],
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
  actor.getFlag = vi.fn((_m, k) => flags[k]);
  actor.setFlag = vi.fn(async (_m, k, v) => { flags[k] = v; });
  combat.round = 1;
  combat.turns = [gunslinger, ...foes];
  combat.combatants = Object.assign([gunslinger, ...foes], { get: (id) => [gunslinger, ...foes].find((c) => c.id === id) });
  gunslinger.initiative = 15;
  const entries = (extra = {}) => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, ...extra });
  const entry = entries()[0];
  if (entry) turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, entries, candidate, weapon, strike, foes, flags, rolled, feat };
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
