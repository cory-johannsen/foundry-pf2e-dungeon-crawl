import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateTriggerTable, chooseWardType } from "../scripts/npc-trigger-abilities.mjs";
import * as ta from "../scripts/npc-trigger-abilities.mjs";
import { REACTION_DEFS } from "../scripts/npc-reactions.mjs";

// #1699 Task 5: executing the six free trigger abilities, against the real pf2e 8.7.2 item texts, the
// reviewed table and the real linked-effect rules (tests/fixtures/npc-trigger-slice.json).
const MODULE_ID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const TABLE = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const entryOf = (name) => TABLE.find((e) => e.name === name);
const defOf = (id) => REACTION_DEFS.find((d) => d.id === id);

/** The real item data with the document-ish members the executors use. */
function itemOf(name, { frequencyValue } = {}) {
  const raw = structuredClone(slice.entries.find((e) => e.name === name).item);
  const item = { ...raw, id: `item-${name}`, uuid: `Item.${name}`, system: { ...raw.system } };
  if (item.system.frequency && frequencyValue !== undefined) item.system.frequency = { ...item.system.frequency, value: frequencyValue };
  item.update = vi.fn(async (changes) => {
    if ("system.frequency.value" in changes) item.system.frequency.value = changes["system.frequency.value"];
  });
  return item;
}

function who(id, { temp = 0, hp = 50, defeated = false, items = [] } = {}) {
  const created = [];
  const actor = {
    id, uuid: `Actor.${id}`, name: id, items,
    system: { attributes: { hp: { value: hp, max: 100, temp } } },
    createdSource: created,
  };
  return { id, name: id, isDefeated: defeated, actor, token: { uuid: `Token.${id}` } };
}

/** The real compendium effect rules from the fixture, behind a toObject() that hands out a fresh copy. */
function effectDoc(uuid) {
  const data = slice.linkedEffects[uuid];
  if (!data) return null;
  return { name: data.name, slug: data.name.toLowerCase(), toObject: () => structuredClone({ name: data.name, type: "effect", system: { duration: data.duration, rules: data.rules }, flags: {} }) };
}

let created; // [{ recipient actor id, source }]
let board; // { allies, enemies }
let saves; // target id -> outcome
let distances; // target id -> feet
let oppTypes;
let tempAfterEffect; // what a worst-case TempHP rule would write on creating the warded effect
function makeDeps(over = {}) {
  return {
    applyNpcSelfHeal: vi.fn(async (_r, _i, d) => ({ performed: true, healed: 55, text: `heals 55 HP`, tone: "success", formula: d.params.formula })),
    rollSave: vi.fn(async (_r, target) => saves[target.id] ?? "failure"),
    loadEffect: vi.fn(async (uuid) => effectDoc(uuid)),
    effectSource: (reactor, item, effect, recipient) => {
      const s = effect.toObject();
      s.flags = { ...s.flags, [MODULE_ID]: { agentSelfEffect: true } };
      s.system.context = { origin: { actor: reactor.actor.uuid, item: item.uuid }, target: { actor: recipient.actor.uuid } };
      return s;
    },
    createEffectItem: vi.fn(async (actor, source) => {
      created.push({ id: actor.id, source });
      if (source.name === "Effect: Warded Casting" && tempAfterEffect !== null) actor.system.attributes.hp.temp = tempAfterEffect;
      return { id: `eff-${created.length}` };
    }),
    grantTempHp: vi.fn(async (actor, amount) => {
      const cur = actor.system.attributes.hp.temp ?? 0;
      actor.system.attributes.hp.temp = Math.max(cur, amount);
    }),
    postUsage: vi.fn(async (item) => {
      const f = item.system.frequency;
      if (f && f.value > 0) await item.update({ "system.frequency.value": f.value - 1 });
    }),
    emanation: vi.fn(() => board),
    distanceFeet: vi.fn((_c, _a, b) => distances[b.id] ?? 5),
    opponentStrikeTypes: vi.fn(() => oppTypes),
    ...over,
  };
}
const runKind = (kind, args, deps) => ta.executeTriggerAbility({ def: REACTION_DEFS.find((d) => d.kind === kind), ...args }, deps);
const rulesOf = (c) => c.source.system.rules;
const choiceRule = (c, flag) => rulesOf(c).find((r) => r.key === "ChoiceSet" && r.flag === flag);

beforeEach(() => {
  created = [];
  board = { allies: [], enemies: [] };
  saves = {};
  distances = {};
  oppTypes = [];
  tempAfterEffect = null;
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
});

describe("#1699 dispatch", () => {
  it("each free kind has an executor and an unknown kind does nothing", async () => {
    expect(await ta.executeTriggerAbility({ def: { kind: "ferocity" } }, makeDeps())).toEqual({});
    for (const id of ["lifedrinker", "thus-always-to-tyrants", "numbing-strike", "warded-casting", "pallid-curse"]) expect(defOf(id)).toBeTruthy();
  });
});

describe("Lifedrinker (healOnKill)", () => {
  const args = (over = {}) => {
    const reactor = who("balor", { hp: 40 });
    const subject = who("victim", { hp: 0, defeated: true });
    const item = itemOf("Lifedrinker");
    return { combat: {}, reactor, subject, item, entry: entryOf("Lifedrinker"), ctx: { item, subject }, ...over };
  };

  it("heals the table's (10d8+80) once, posts the usage card and reports a heal", async () => {
    const deps = makeDeps();
    const a = args();
    const out = await runKind("healOnKill", a, deps);
    expect(deps.applyNpcSelfHeal).toHaveBeenCalledTimes(1);
    expect(deps.applyNpcSelfHeal.mock.calls[0][2]).toEqual({ params: { formula: "10d8+80" } });
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ performed: true, tone: "success" });
    expect(out.text).toMatch(/55/);
  });
  it("a defeated reactor aborts with nothing spent", async () => {
    const deps = makeDeps();
    const out = await runKind("healOnKill", args({ reactor: who("balor", { defeated: true }) }), deps);
    expect(out.performed).toBe(false);
    expect(deps.applyNpcSelfHeal).not.toHaveBeenCalled();
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
  it("a victim that stands again (stale death) aborts with nothing spent", async () => {
    const deps = makeDeps();
    const out = await runKind("healOnKill", args({ subject: who("victim", { hp: 12 }) }), deps);
    expect(out.performed).toBe(false);
    expect(deps.applyNpcSelfHeal).not.toHaveBeenCalled();
  });
  it("a failed heal posts no usage card", async () => {
    const deps = makeDeps({ applyNpcSelfHeal: vi.fn(async () => ({ performed: false })) });
    const out = await runKind("healOnKill", args(), deps);
    expect(out.performed).toBe(false);
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
});

describe("Thus Always to Tyrants (killAura)", () => {
  const sentinel = () => who("sentinel", { hp: 40 });
  const args = (over = {}) => {
    const item = itemOf("Thus Always to Tyrants", { frequencyValue: 1 });
    const subject = who("tyrant", { hp: 0, defeated: true });
    return { combat: {}, reactor: sentinel(), subject, item, entry: entryOf("Thus Always to Tyrants"), ctx: { item, subject }, ...over };
  };

  it("allies in the 15-ft emanation get the effect with the ally choice (+1), preset without touching the compendium doc", async () => {
    board = { allies: [who("a1"), who("a2")], enemies: [] };
    const deps = makeDeps();
    const out = await runKind("killAura", args(), deps);
    expect(deps.emanation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "sentinel" }), 15);
    expect(created.map((c) => c.id)).toEqual(["a1", "a2"]);
    for (const c of created) {
      expect(choiceRule(c, "targetType").selection).toBe(1);
      expect(c.source.flags.pf2e.rulesSelections.targetType).toBe(1);
      expect(c.source.system.duration).toMatchObject({ unit: "rounds", value: 1 });
    }
    expect(out.performed).toBe(true);
    // the compendium doc itself was never mutated
    const fresh = effectDoc("Compendium.pf2e.bestiary-effects.Item.MMTeeCVAr6rDgYtI").toObject();
    expect(fresh.system.rules.find((r) => r.key === "ChoiceSet").selection).toBeUndefined();
  });
  it("an enemy that fails the Will DC 18 save gets the effect with the enemy choice (-1); one that passes does not", async () => {
    board = { allies: [], enemies: [who("e-fail"), who("e-pass"), who("e-crit")] };
    saves = { "e-fail": "failure", "e-pass": "success", "e-crit": "criticalFailure" };
    const deps = makeDeps();
    await runKind("killAura", args(), deps);
    expect(deps.rollSave).toHaveBeenCalledTimes(3);
    expect(deps.rollSave.mock.calls[0][3]).toMatchObject({ save: "will", dc: 18 });
    expect(created.map((c) => c.id).sort()).toEqual(["e-crit", "e-fail"]);
    for (const c of created) expect(choiceRule(c, "targetType").selection).toBe(-1);
  });
  it("a critical success also avoids it", async () => {
    board = { allies: [], enemies: [who("e")] };
    saves = { e: "criticalSuccess" };
    await runKind("killAura", args(), makeDeps());
    expect(created).toEqual([]);
  });
  it("uses the item's frequency exactly once and posts the usage card", async () => {
    board = { allies: [who("a1")], enemies: [who("e1")] };
    const a = args();
    const deps = makeDeps();
    await runKind("killAura", a, deps);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
    expect(a.item.system.frequency.value).toBe(0);
  });
  it("a used-up frequency aborts with nothing spent", async () => {
    board = { allies: [who("a1")], enemies: [who("e1")] };
    const a = args({ item: itemOf("Thus Always to Tyrants", { frequencyValue: 0 }) });
    const deps = makeDeps();
    const out = await runKind("killAura", a, deps);
    expect(out.performed).toBe(false);
    expect(created).toEqual([]);
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
  it("a defeated reactor or a standing victim aborts", async () => {
    const deps = makeDeps();
    expect((await runKind("killAura", args({ reactor: who("sentinel", { defeated: true }) }), deps)).performed).toBe(false);
    expect((await runKind("killAura", args({ subject: who("tyrant", { hp: 9 }) }), deps)).performed).toBe(false);
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
});

describe("Numbing Strike (ownStrikeEffect)", () => {
  const args = (over = {}) => {
    const item = itemOf("Numbing Strike");
    const target = who("foe", { hp: 30 });
    return { combat: {}, reactor: who("lograsi"), item, entry: entryOf("Numbing Strike"), target, ctx: { target, item }, ...over };
  };

  it("applies the linked effect to the Strike's target, with Lograsi as origin so the 1-round turn-end expiry counts from her turn", async () => {
    const a = args();
    const deps = makeDeps();
    const out = await runKind("ownStrikeEffect", a, deps);
    expect(created).toHaveLength(1);
    expect(created[0].id).toBe("foe");
    expect(created[0].source.name).toBe("Effect: Numbing Strike");
    expect(created[0].source.system.context.origin.actor).toBe("Actor.lograsi");
    expect(created[0].source.system.duration).toMatchObject({ expiry: "turn-end", unit: "rounds", value: 1 });
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
    expect(out.performed).toBe(true);
  });
  it("a defeated target aborts with nothing spent", async () => {
    const deps = makeDeps();
    const out = await runKind("ownStrikeEffect", args({ target: who("foe", { defeated: true }) }), deps);
    expect(out.performed).toBe(false);
    expect(created).toEqual([]);
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
  it("an effect that cannot be created spends nothing", async () => {
    const deps = makeDeps({ loadEffect: vi.fn(async () => null) });
    const out = await runKind("ownStrikeEffect", args(), deps);
    expect(out.performed).toBe(false);
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
});

describe("Warded Casting (wardedCasting)", () => {
  const args = (over = {}) => {
    const item = itemOf("Warded Casting", { frequencyValue: 1 });
    return { combat: {}, reactor: who("emaliza", { temp: 0 }), item, entry: entryOf("Warded Casting"), ctx: { item }, ...over };
  };

  it("presets the resistance choice to the type most opponents' Strikes deal (cold), and grants 20 temp HP", async () => {
    oppTypes = [["cold", "slashing"], ["cold"], ["fire"]];
    const a = args();
    const deps = makeDeps();
    const out = await runKind("wardedCasting", a, deps);
    expect(created).toHaveLength(1);
    expect(created[0].id).toBe("emaliza");
    expect(choiceRule(created[0], "resistance").selection).toBe("cold");
    expect(created[0].source.flags.pf2e.rulesSelections.resistance).toBe("cold");
    expect(a.reactor.actor.system.attributes.hp.temp).toBe(20);
    expect(out.performed).toBe(true);
    expect(out.text).toMatch(/cold/);
  });
  it("matches chooseWardType (no data falls back to fire)", async () => {
    oppTypes = [];
    await runKind("wardedCasting", args(), makeDeps());
    expect(choiceRule(created[0], "resistance").selection).toBe(chooseWardType([]));
    expect(chooseWardType([])).toBe("fire");
  });
  it("keeps a larger existing temp HP value even when the effect's TempHP rule overwrites it", async () => {
    tempAfterEffect = 20; // worst case: the rule element writes 20 over the 35
    const a = args({ reactor: who("emaliza", { temp: 35 }) });
    await runKind("wardedCasting", a, makeDeps());
    expect(a.reactor.actor.system.attributes.hp.temp).toBe(35);
  });
  it("raises a smaller existing temp HP value to 20", async () => {
    const a = args({ reactor: who("emaliza", { temp: 5 }) });
    await runKind("wardedCasting", a, makeDeps());
    expect(a.reactor.actor.system.attributes.hp.temp).toBe(20);
  });
  it("uses the frequency once and posts the usage card; a used-up one aborts", async () => {
    const a = args();
    const deps = makeDeps();
    await runKind("wardedCasting", a, deps);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
    expect(a.item.system.frequency.value).toBe(0);
    const deps2 = makeDeps();
    created = [];
    const out = await runKind("wardedCasting", args({ item: itemOf("Warded Casting", { frequencyValue: 0 }) }), deps2);
    expect(out.performed).toBe(false);
    expect(created).toEqual([]);
    expect(deps2.postUsage).not.toHaveBeenCalled();
  });
  it("a defeated reactor aborts", async () => {
    const out = await runKind("wardedCasting", args({ reactor: who("emaliza", { defeated: true }) }), makeDeps());
    expect(out.performed).toBe(false);
    expect(created).toEqual([]);
  });
});

describe("Pallid Curse (curseOnDamage)", () => {
  const args = (over = {}) => {
    const item = itemOf("Pallid Curse", { frequencyValue: 1 });
    const target = who("victim", { hp: 30 });
    return { combat: {}, reactor: who("guardian"), item, entry: entryOf("Pallid Curse"), target, ctx: { target, item, distanceFeet: 30 }, ...over };
  };
  const alter = (c) => rulesOf(c).find((r) => r.key === "GrantItem" && r.alterations)?.alterations[0];

  it("rolls Fortitude at the table's DC 32", async () => {
    const deps = makeDeps();
    saves = { victim: "failure" };
    await runKind("curseOnDamage", args(), deps);
    expect(deps.rollSave.mock.calls[0][3]).toMatchObject({ save: "fortitude", dc: 32 });
  });
  it("critical success: nothing applies and no GM note, but the use is spent", async () => {
    saves = { victim: "criticalSuccess" };
    const a = args();
    const deps = makeDeps();
    const out = await runKind("curseOnDamage", a, deps);
    expect(created).toEqual([]);
    expect(out.gmNote).toBeUndefined();
    expect(out.performed).toBe(true);
    expect(a.item.system.frequency.value).toBe(0);
  });
  it("success: the Success effect (Sickened 1 granted by default, weakness void 5, 1 round), no note", async () => {
    saves = { victim: "success" };
    const out = await runKind("curseOnDamage", args(), makeDeps());
    expect(created).toHaveLength(1);
    expect(created[0].source.name).toBe("Effect: Pallid Curse (Success)");
    expect(created[0].id).toBe("victim");
    expect(alter(created[0])).toBeUndefined(); // Sickened keeps its default value 1
    expect(rulesOf(created[0]).find((r) => r.key === "GrantItem").uuid).toMatch(/Sickened/);
    expect(rulesOf(created[0]).find((r) => r.key === "Weakness")).toMatchObject({ type: "void", value: 5 });
    expect(created[0].source.system.duration).toMatchObject({ unit: "rounds", value: 1 });
    expect(out.gmNote).toBeUndefined();
  });
  it("failure: the Failure effect with the weakness choice preset to 5 (Sickened altered to 2) and the undead-rise note", async () => {
    saves = { victim: "failure" };
    const out = await runKind("curseOnDamage", args(), makeDeps());
    expect(created).toHaveLength(1);
    expect(created[0].source.name).toBe("Effect: Pallid Curse (Failure)");
    expect(choiceRule(created[0], "pallidCurse").selection).toBe(5);
    expect(created[0].source.flags.pf2e.rulesSelections.pallidCurse).toBe(5);
    expect(alter(created[0])).toMatchObject({ property: "badge-value", value: 2 });
    expect(out.gmNote).toMatch(/rises as an undead/);
  });
  it("critical failure: the SAME Failure effect with the choice preset to 10, same note, no copy and no separate Sickened", async () => {
    saves = { victim: "criticalFailure" };
    const out = await runKind("curseOnDamage", args(), makeDeps());
    expect(created).toHaveLength(1);
    expect(created[0].source.name).toBe("Effect: Pallid Curse (Failure)");
    expect(choiceRule(created[0], "pallidCurse").selection).toBe(10);
    expect(created[0].source.flags.pf2e.rulesSelections.pallidCurse).toBe(10);
    expect(alter(created[0])).toMatchObject({ value: 2 });
    expect(out.gmNote).toMatch(/rises as an undead/);
    // the compendium doc is untouched
    expect(effectDoc("Compendium.pf2e.bestiary-effects.Item.iZgvkZJ14Su7jWNE").toObject().system.rules.find((r) => r.key === "ChoiceSet").selection).toBeUndefined();
  });
  it("the unlimited-duration curse is not tagged to be dropped at combat end; the timed Success effect is", async () => {
    saves = { victim: "failure" };
    await runKind("curseOnDamage", args(), makeDeps());
    expect(created[0].source.flags[MODULE_ID]?.agentSelfEffect).toBeUndefined();
    created = [];
    saves = { victim: "success" };
    await runKind("curseOnDamage", args(), makeDeps());
    expect(created[0].source.flags[MODULE_ID].agentSelfEffect).toBe(true);
  });
  it("frequency is used exactly once and the usage card posted", async () => {
    saves = { victim: "failure" };
    const a = args();
    const deps = makeDeps();
    await runKind("curseOnDamage", a, deps);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
    expect(a.item.system.frequency.value).toBe(0);
  });
  it("stale: target now beyond 30 ft, defeated, or frequency used up rolls no save and spends nothing", async () => {
    for (const over of [
      () => { distances = { victim: 35 }; return args(); },
      () => args({ target: who("victim", { defeated: true }) }),
      () => args({ item: itemOf("Pallid Curse", { frequencyValue: 0 }) }),
      () => args({ reactor: who("guardian", { defeated: true }) }),
    ]) {
      const deps = makeDeps();
      const out = await runKind("curseOnDamage", over(), deps);
      expect(out.performed).toBe(false);
      expect(deps.rollSave).not.toHaveBeenCalled();
      expect(deps.postUsage).not.toHaveBeenCalled();
      expect(created).toEqual([]);
      distances = {};
    }
  });
  it("a save that cannot be rolled spends nothing", async () => {
    const deps = makeDeps({ rollSave: vi.fn(async () => null) });
    const out = await runKind("curseOnDamage", args(), deps);
    expect(out.performed).toBe(false);
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
});

describe("presetChoices", () => {
  const source = () => effectDoc("Compendium.pf2e.bestiary-effects.Item.dLqBmcqrLnw0lPHK").toObject();
  it("presets a legal value and mirrors it into rulesSelections without mutating the input", () => {
    const src = source();
    const out = ta.presetChoices(src, { resistance: "acid" });
    expect(out.system.rules.find((r) => r.key === "ChoiceSet").selection).toBe("acid");
    expect(out.flags.pf2e.rulesSelections.resistance).toBe("acid");
    expect(src.system.rules.find((r) => r.key === "ChoiceSet").selection).toBeUndefined();
  });
  it("returns null for an illegal value or an unknown flag", () => {
    expect(ta.presetChoices(source(), { resistance: "sonic" })).toBeNull();
    expect(ta.presetChoices(source(), { nothing: "acid" })).toBeNull();
  });
  it("no choose map returns the source unchanged", () => {
    const src = source();
    expect(ta.presetChoices(src, undefined)).toBe(src);
  });
});

// #4512: the aura's size is read from the item's own text; the newer pf2e form "@Template[emanation|distance:N]" (no "type:", as Zoaem's text) must read too, and an unreadable size is
// never a silent nothing.
const withTemplate = (item, tpl) => { const c = { ...item, system: { ...item.system, description: { ...item.system.description, value: item.system.description.value.replace(/@Template\[[^\]]*\]/, tpl) } } }; return c; };
describe("the kill aura reads either @Template form and never fails silently (#4512)", () => {
  const sentinel = () => who("sentinel", { hp: 40 });
  const run = async (item, over = {}) => {
    const subject = who("tyrant", { hp: 0, defeated: true });
    const deps = makeDeps(over);
    const out = await runKind("killAura", { combat: {}, reactor: sentinel(), subject, item, entry: entryOf("Thus Always to Tyrants"), ctx: { item, subject } }, deps);
    return { out, deps };
  };
  const tyrants = () => itemOf("Thus Always to Tyrants", { frequencyValue: 1 });
  it("emanationFeet: both forms give 15; a text with no emanation template gives null", () => {
    expect(ta.emanationFeet(withTemplate(tyrants(), "@Template[type:emanation|distance:15]"))).toBe(15);
    expect(ta.emanationFeet(withTemplate(tyrants(), "@Template[emanation|distance:15]"))).toBe(15);
    expect(ta.emanationFeet(withTemplate(tyrants(), "@Template[emanation|distance:15]{15 feet}"))).toBe(15);
    expect(ta.emanationFeet(withTemplate(tyrants(), "@Template[burst|distance:15]"))).toBeNull();
  });
  it("the bare form performs: the emanation is asked for 15 ft, the usage card is posted and the use is spent", async () => {
    board = { allies: [who("a1")], enemies: [who("e1")] };
    const { out, deps } = await run(withTemplate(tyrants(), "@Template[emanation|distance:15]"));
    expect(out.performed).toBe(true);
    expect(deps.emanation).toHaveBeenCalledWith(expect.anything(), expect.anything(), 15);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
  });
  it("nobody in range still performs: the card is posted and says 0 and 0 (a RAW-correct empty aura is not silent)", async () => {
    board = { allies: [], enemies: [] };
    const { out, deps } = await run(tyrants());
    expect(out.performed).toBe(true);
    expect(out.text).toMatch(/^0 allies gain .*0 enemies take/);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
  });
  it("an unreadable size performs nothing but tells the GM why (name, reason), instead of returning silently", async () => {
    const whisperGm = vi.fn(async () => {});
    const { out, deps } = await run(withTemplate(tyrants(), "an area"), { whisperGm });
    expect(out.performed).toBe(false);
    expect(deps.postUsage).not.toHaveBeenCalled();
    expect(whisperGm).toHaveBeenCalledTimes(1);
    expect(whisperGm.mock.calls[0][0]).toMatch(/Thus Always to Tyrants.*emanation/);
  });
  it("a missing whisper dep never breaks the skip", async () => {
    const { out } = await run(withTemplate(tyrants(), "an area"), { whisperGm: undefined });
    expect(out.performed).toBe(false);
  });
});

describe("emanationFeet", () => {
  it("reads the radius from the item's own @Template", () => {
    expect(ta.emanationFeet(itemOf("Thus Always to Tyrants"))).toBe(15);
    expect(ta.emanationFeet(itemOf("Lifedrinker"))).toBeNull();
  });
});
