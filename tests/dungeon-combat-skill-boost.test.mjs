import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectSkillBoostOptions, commitSkillBoost } from "../scripts/npc-skill-reaction-rolls.mjs";
import { installCheckRollWrapper, skillBoostIntercept, CHECK_ROLL_MODIFIERS } from "../scripts/check-roll-intercept.mjs";
import { resetInterceptionState } from "../scripts/reaction-intercept.mjs";
import { setSkillReactionTable, validateSkillReactionTable } from "../scripts/npc-skill-reactions.mjs";
import { isModuleCombat } from "../scripts/dungeon-combat.mjs";

// #1893: Nanite Surge (+2 status to its own skill check, with the pack's glow effect) and Quick Lesson (+2
// circumstance to an ally's skill check or attack roll) over the REAL pf2e 8.7.2 items, through the real table,
// collector, the Check.roll wrapper's GM intercept and the commit. Guidance Through Tales, Indispensable Savvy and
// Rewind Fate are `off` rows and offer nothing.

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-skill-reactions-slice.json", import.meta.url), "utf8"));
const table = validateSkillReactionTable(JSON.parse(readFileSync(new URL("../data/npc-skill-reactions.json", import.meta.url), "utf8"))).entries;
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const glowSource = JSON.parse(readFileSync(`${PACKS}/bestiary-effects/effect-nanite-surge-glow.json`, "utf8"));
const HASH = { nanite: "03c5c97d523e06", lesson: "1615d24ada464d", guidance: "1fd850772059d1", savvy: "13a60f3572150a", rewind: "0b259ebc20f4d2" };

function realItem(hash) {
  const r = slice.find((x) => x.descriptionHash === hash && x.system.actionType.value === "reaction");
  if (!r) throw new Error(`no fixture item ${hash}`);
  return { id: `item-${hash}`, type: "action", name: r.name, uuid: `Item.item-${hash}`, system: JSON.parse(JSON.stringify(r.system)), update: vi.fn(async () => {}) };
}

class ConditionCollection {
  constructor(slugs) { this.map = new Map(slugs.map((s, i) => [`c${i}`, { id: `c${i}`, slug: s }])); }
  [Symbol.iterator]() { return this.map.values(); }
}

let created;
function installFoundryStubs() {
  created = [];
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s), mergeObject: (a, b) => ({ ...a, ...b, flags: { ...(a?.flags ?? {}), ...(b?.flags ?? {}) } }) } };
  globalThis.ChatMessage = { calls: [], create: vi.fn(async (data) => { ChatMessage.calls.push(data); return { id: `m${ChatMessage.calls.length}`, ...data }; }) };
  const effectIndex = [{ _id: glowSource._id, name: glowSource.name }, { _id: "AAAAAAAAAAAAAAAA", name: "Effect: Other" }];
  globalThis.game = {
    user: { id: "gm1", isGM: true },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: () => undefined },
    actors: { party: { members: [] } },
    packs: { get: (id) => (id === "pf2e.bestiary-effects" ? { getIndex: async () => effectIndex, getDocument: async (id2) => ({ toObject: () => JSON.parse(JSON.stringify({ ...glowSource, _id: id2 })) }) } : null) },
    pf2e: { Modifier: class { constructor(data) { Object.assign(this, data); } } },
  };
}

function combatant({ id, x = 0, y = 0, disposition = -1, items = [], agentControlled = true, name = id, conditions = [] }) {
  const flags = { agentControlled };
  const actor = {
    id: `${id}-actor`, uuid: `Actor.${id}`, type: "npc", items,
    conditions: new ConditionCollection(conditions),
    created: [],
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { actor.created.push(...docs); created.push(...docs); return docs; }),
  };
  return {
    id, name, tokenId: `${id}-token`, isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor,
  };
}

function makeCombat(combatants, { round = 1, walls = [] } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: walls } },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const ctx = (over = {}) => ({ type: "skill-check", slug: "stealth", dc: 25, options: [], ...over });

beforeEach(() => {
  resetInterceptionState();
  installFoundryStubs();
  setSkillReactionTable(table);
});

describe("collectSkillBoostOptions: Nanite Surge, the creature's OWN skill check (#1893)", () => {
  const setup = (over = {}) => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)], ...over });
    const other = combatant({ id: "other", x: 100 });
    return { android, other, combat: makeCombat([android, other]) };
  };

  it("offers the real item for its own skill check", () => {
    const { android, combat } = setup();
    const out = collectSkillBoostOptions(combat, android, ctx());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reactor: android, row: { key: "skill-reaction|nanite-surge", kind: "ownBoost", bonus: { value: 2, type: "status" } } });
  });

  it("not for an attack roll, a perception check, a saving throw, another creature's check, or a check with no DC", () => {
    const { android, other, combat } = setup();
    for (const type of ["attack-roll", "perception-check", "saving-throw", "flat-check"]) expect(collectSkillBoostOptions(combat, android, ctx({ type })), type).toEqual([]);
    expect(collectSkillBoostOptions(combat, other, ctx())).toEqual([]);
    expect(collectSkillBoostOptions(combat, android, ctx({ dc: undefined }))).toEqual([]);
  });

  it("not with the reaction spent, a defeated reactor, a player-controlled reactor or a changed text", () => {
    const a = setup();
    a.combat.flags.reactionUsed = { android: 1 };
    expect(collectSkillBoostOptions(a.combat, a.android, ctx())).toEqual([]);
    installFoundryStubs();
    const b = setup();
    b.android.isDefeated = true;
    expect(collectSkillBoostOptions(b.combat, b.android, ctx())).toEqual([]);
    installFoundryStubs();
    expect(collectSkillBoostOptions(...(() => { const s = setup({ agentControlled: false }); return [s.combat, s.android, ctx()]; })())).toEqual([]);
    installFoundryStubs();
    const d = setup();
    d.android.actor.items[0].system.description.value = d.android.actor.items[0].system.description.value.replace("+2 status", "+3 status");
    expect(collectSkillBoostOptions(d.combat, d.android, ctx())).toEqual([]);
  });
});

describe("collectSkillBoostOptions: Quick Lesson, an ally it can see and who can hear it (#1893)", () => {
  const setup = ({ allyX = 400, allyDisposition = -1, conditions = [], walls = [] } = {}) => {
    const takulu = combatant({ id: "takulu", items: [realItem(HASH.lesson)] });
    const ally = combatant({ id: "ally", x: allyX, disposition: allyDisposition, conditions });
    return { takulu, ally, combat: makeCombat([takulu, ally], { walls }) };
  };

  it.each(["skill-check", "attack-roll"])("offers the real item for an ally's %s", (type) => {
    const { takulu, ally, combat } = setup();
    const out = collectSkillBoostOptions(combat, ally, ctx({ type }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reactor: takulu, row: { key: "skill-reaction|quick-lesson", kind: "allyBoost", bonus: { value: 2, type: "circumstance" } } });
  });

  it("never to an enemy, to itself, for a saving throw or a perception check", () => {
    const enemy = setup({ allyDisposition: 1 });
    expect(collectSkillBoostOptions(enemy.combat, enemy.ally, ctx())).toEqual([]);
    installFoundryStubs();
    const s = setup();
    expect(collectSkillBoostOptions(s.combat, s.takulu, ctx())).toEqual([]);
    for (const type of ["saving-throw", "perception-check"]) expect(collectSkillBoostOptions(s.combat, s.ally, ctx({ type })), type).toEqual([]);
  });

  it("not for an ally that cannot hear it (Deafened, in the live collection shape)", () => {
    const deaf = setup({ conditions: ["deafened"] });
    expect(collectSkillBoostOptions(deaf.combat, deaf.ally, ctx())).toEqual([]);
    installFoundryStubs();
    const okay = setup({ conditions: ["frightened"] });
    expect(collectSkillBoostOptions(okay.combat, okay.ally, ctx())).toHaveLength(1);
  });

  it("not for an ally it cannot see (a wall between them); an open door does not block", () => {
    const wall = { c: [200, 0, 200, 100], move: 20, door: 0, ds: 0 };
    const s = setup({ walls: [wall] });
    expect(collectSkillBoostOptions(s.combat, s.ally, ctx())).toEqual([]);
    s.combat.scene.walls = { contents: [{ ...wall, door: 1, ds: 1 }] };
    expect(collectSkillBoostOptions(s.combat, s.ally, ctx())).toHaveLength(1);
  });

  it("no range beyond sight and hearing is invented: a distant ally in clear sight still qualifies", () => {
    const s = setup({ allyX: 3000 });
    expect(collectSkillBoostOptions(s.combat, s.ally, ctx())).toHaveLength(1);
  });

  it("not once its reaction is spent", () => {
    const s = setup();
    s.combat.flags.reactionUsed = { takulu: 1 };
    expect(collectSkillBoostOptions(s.combat, s.ally, ctx())).toEqual([]);
  });
});

describe("the off rows offer nothing (#1893)", () => {
  it.each([["guidance"], ["savvy"], ["rewind"]])("%s", (who) => {
    const reactor = combatant({ id: "r", items: [realItem(HASH[who])] });
    const ally = combatant({ id: "a", x: 100 });
    const combat = makeCombat([reactor, ally]);
    for (const type of ["skill-check", "attack-roll", "saving-throw"]) {
      expect(collectSkillBoostOptions(combat, reactor, ctx({ type })), `${who} own ${type}`).toEqual([]);
      expect(collectSkillBoostOptions(combat, ally, ctx({ type })), `${who} ally ${type}`).toEqual([]);
    }
  });
});

describe("commitSkillBoost (#1893)", () => {
  async function chosenFor(hash, rollerOf) {
    const reactor = combatant({ id: "reactor", items: [realItem(hash)] });
    const ally = combatant({ id: "ally", x: 100 });
    const combat = makeCombat([reactor, ally]);
    const roller = rollerOf === "self" ? reactor : ally;
    const [chosen] = collectSkillBoostOptions(combat, roller, ctx());
    return { reactor, ally, roller, combat, chosen };
  }

  it("Nanite Surge: spends the reaction, returns the +2 status modifier, creates the real glow effect on the reactor and says so", async () => {
    const { reactor, combat, chosen, roller } = await chosenFor(HASH.nanite, "self");
    const result = await commitSkillBoost(combat, chosen, roller, { slug: "stealth" }, ctx());
    expect(result.penalty).toEqual({ slug: "nanite-surge", label: "Nanite Surge", modifier: 2, type: "status" });
    expect(combat.flags.reactionUsed).toEqual({ reactor: 1 });
    expect(reactor.actor.created).toHaveLength(1);
    const effect = reactor.actor.created[0];
    expect(effect.name).toBe("Effect: Nanite Surge (Glow)");
    expect(effect.system.rules[0]).toMatchObject({ key: "TokenLight", value: { dim: 10 } });
    expect(effect.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
    expect(effect.flags[MODULE]).toMatchObject({ agentSelfEffect: true });
    expect(effect._stats.compendiumSource).toBe(`Compendium.pf2e.bestiary-effects.Item.${glowSource._id}`);
    expect(ChatMessage.calls.at(-1).content).toContain("Nanite Surge");
  });

  it("Quick Lesson: the +2 circumstance modifier goes to the ALLY's roll; no effect is created", async () => {
    const { reactor, combat, chosen, roller } = await chosenFor(HASH.lesson, "ally");
    const result = await commitSkillBoost(combat, chosen, roller, { slug: "stealth" }, ctx());
    expect(result.penalty).toEqual({ slug: "quick-lesson", label: "Quick Lesson", modifier: 2, type: "circumstance" });
    expect(combat.flags.reactionUsed).toEqual({ reactor: 1 });
    expect(reactor.actor.created).toEqual([]);
  });

  it("a reaction spent in the meantime gives nothing and spends nothing", async () => {
    const { combat, chosen, roller } = await chosenFor(HASH.lesson, "ally");
    combat.flags.reactionUsed = { reactor: 1 };
    const result = await commitSkillBoost(combat, chosen, roller, { slug: "stealth" }, ctx());
    expect(result.penalty).toBeNull();
    expect(ChatMessage.calls).toHaveLength(0);
  });

  it("a failing glow effect never costs the bonus", async () => {
    const { reactor, combat, chosen, roller } = await chosenFor(HASH.nanite, "self");
    reactor.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await commitSkillBoost(combat, chosen, roller, { slug: "stealth" }, ctx());
    err.mockRestore();
    expect(result.penalty).toMatchObject({ modifier: 2, type: "status" });
  });
});

describe("skillBoostIntercept and the real wrapper (#1893)", () => {
  const rollContext = (id, over = {}) => ({ type: "skill-check", token: { id: `${id}-token` }, actor: { id: `${id}-actor` }, dc: { value: 25 }, options: new Set(["action:hide"]), createMessage: true, ...over });
  function wire(combat, { collect, commit } = {}) {
    const intercept = skillBoostIntercept({
      getCombat: () => (isModuleCombat(combat) ? combat : null),
      collectOptions: collect ?? collectSkillBoostOptions,
      commit: commit ?? commitSkillBoost,
    });
    const check = { slug: "stealth", pushed: [], push(m) { this.pushed.push(m); } };
    const original = vi.fn(async () => ({ total: 12 }));
    const checkClass = { roll: original };
    installCheckRollWrapper({ checkClass, intercept, modifierClass: game.pf2e.Modifier });
    return { check, original, checkClass };
  }

  it("Nanite Surge end to end: the +2 status Modifier is pushed on the check BEFORE the original rolls, once", async () => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)] });
    const combat = makeCombat([android]);
    combat.started = true;
    const { check, original, checkClass } = wire(combat);
    let pushedAtRoll = null;
    original.mockImplementation(async () => { pushedAtRoll = check.pushed.length; return { total: 20 }; });
    await checkClass.roll(check, rollContext("android"));
    expect(pushedAtRoll).toBe(1);
    expect(check.pushed[0]).toMatchObject({ slug: "nanite-surge", modifier: 2, type: "status", label: "Nanite Surge" });
    expect(check.pushed[0]).toBeInstanceOf(game.pf2e.Modifier);
    expect(combat.flags.reactionUsed).toEqual({ android: 1 });
    // a second roll the same round: the reaction is spent, nothing pushed
    check.pushed.length = 0;
    await checkClass.roll(check, rollContext("android"));
    expect(check.pushed).toEqual([]);
  });

  it("Quick Lesson on an ally's attack roll through the wrapper", async () => {
    const takulu = combatant({ id: "takulu", items: [realItem(HASH.lesson)] });
    const ally = combatant({ id: "ally", x: 200 });
    const combat = makeCombat([takulu, ally]);
    const { check, checkClass } = wire(combat);
    await checkClass.roll(check, rollContext("ally", { type: "attack-roll", dc: { slug: "ac", value: 22 } }));
    expect(check.pushed[0]).toMatchObject({ slug: "quick-lesson", modifier: 2, type: "circumstance" });
  });

  it("two reactors give two modifiers (a status and a circumstance bonus); one reaction each", async () => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)] });
    const takulu = combatant({ id: "takulu", x: 100, items: [realItem(HASH.lesson)] });
    const combat = makeCombat([android, takulu]);
    const { check, checkClass } = wire(combat);
    await checkClass.roll(check, rollContext("android"));
    expect(check.pushed.map((m) => `${m.type}:${m.slug}`).sort()).toEqual(["circumstance:quick-lesson", "status:nanite-surge"]);
    expect(combat.flags.reactionUsed).toEqual({ android: 1, takulu: 1 });
  });

  it("ignores a check type it does not cover, a secret check, a check with no DC, no combat and an unknown roller", async () => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)] });
    const combat = makeCombat([android]);
    const { check, checkClass } = wire(combat);
    for (const over of [{ type: "saving-throw" }, { type: "perception-check" }, { options: new Set(["secret"]) }, { dc: undefined }, { token: { id: "nobody" }, actor: { id: "nobody" } }]) {
      await checkClass.roll(check, rollContext("android", over));
    }
    expect(check.pushed).toEqual([]);
    expect(combat.flags.reactionUsed).toBeUndefined();
    const noCombat = wire(combat);
    const intercept = skillBoostIntercept({ getCombat: () => null, collectOptions: () => [{}], commit: vi.fn() });
    expect(await intercept(noCombat.check, rollContext("android"))).toBeNull();
  });

  it("a commit that throws is skipped and the roll still happens", async () => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)] });
    const combat = makeCombat([android]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { check, original, checkClass } = wire(combat, { commit: async () => { throw new Error("nope"); } });
    await checkClass.roll(check, rollContext("android"));
    err.mockRestore();
    expect(original).toHaveBeenCalledTimes(1);
    expect(check.pushed).toEqual([]);
  });

  it("the intercept's own guards hold even with a collector that offers everything (type, DC), one boost per reactor, a throwing commit skipped", async () => {
    const a = combatant({ id: "a" });
    const b = combatant({ id: "b", x: 100 });
    const combat = makeCombat([a, b]);
    const opt = (reactor) => ({ reactor, row: { key: "skill-reaction|x", name: "X", bonus: { value: 2, type: "status" } }, item: {} });
    const commit = vi.fn(async (_c, chosen) => ({ penalty: { slug: `s-${chosen.reactor.id}`, label: "X", modifier: 2, type: "status" } }));
    const all = vi.fn(() => [opt(a), opt(a), opt(b)]);
    const intercept = skillBoostIntercept({ getCombat: () => combat, collectOptions: all, commit });
    for (const over of [{ type: "saving-throw" }, { type: "perception-check" }, { dc: undefined }]) {
      expect(await intercept({ slug: "x" }, rollContext("a", over)), JSON.stringify(over)).toBeNull();
    }
    expect(all).not.toHaveBeenCalled();
    const result = await intercept({ slug: "x" }, rollContext("a"));
    expect(commit).toHaveBeenCalledTimes(2); // a once (not twice), b once
    expect(result[CHECK_ROLL_MODIFIERS]).toHaveLength(2);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const throwing = skillBoostIntercept({ getCombat: () => combat, collectOptions: () => [opt(a)], commit: async () => { throw new Error("x"); } });
    await expect(throwing({ slug: "x" }, rollContext("a"))).resolves.toBeNull();
    err.mockRestore();
  });

  it("the kill switch off: nothing is offered or pushed", async () => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)] });
    const combat = makeCombat([android]);
    const collect = vi.fn(collectSkillBoostOptions);
    const intercept = skillBoostIntercept({ getCombat: () => combat, collectOptions: collect, commit: commitSkillBoost });
    const check = { slug: "stealth", pushed: [], push(m) { this.pushed.push(m); } };
    installCheckRollWrapper({ checkClass: (globalThis.cc = { roll: vi.fn(async () => ({})) }), intercept, enabled: () => false, modifierClass: game.pf2e.Modifier });
    await globalThis.cc.roll(check, rollContext("android"));
    expect(collect).not.toHaveBeenCalled();
    expect(check.pushed).toEqual([]);
  });

  it("the modifier key the wrapper reads is the one the intercept returns", async () => {
    const android = combatant({ id: "android", items: [realItem(HASH.nanite)] });
    const combat = makeCombat([android]);
    const intercept = skillBoostIntercept({ getCombat: () => combat, collectOptions: collectSkillBoostOptions, commit: commitSkillBoost });
    const result = await intercept({ slug: "stealth" }, rollContext("android"));
    expect(Object.keys(result)).toEqual([CHECK_ROLL_MODIFIERS]);
  });
});

describe("module wiring (#1893)", () => {
  it("check-roll-install.mjs puts the boost intercept after the AC-bonus and action-skill ones", () => {
    const src = readFileSync(new URL("../scripts/check-roll-install.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/skillBoostIntercept\(\{/);
    expect(src).toMatch(/\(await acBonus\(check, context\)\) \?\? \(await skillReaction\(check, context\)\) \?\? skillBoost\(check, context\)/);
  });
});
