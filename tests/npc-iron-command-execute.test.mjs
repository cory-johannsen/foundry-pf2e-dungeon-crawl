// #4189 Task 3: executing an NPC's Iron Command with the row's own numbers and the spirit/void picker, over the real pf2e 8.7.2 texts and the real resolver.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveAllyProtection } from "../scripts/dungeon-combat.mjs";
import { pickIronCommandType, ironCommandTypeProfile } from "../scripts/npc-reactions-ally.mjs";
import { ironCommandEnemyPolicy } from "../scripts/enemy-choice.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const PACKS = requirePf2eDataDir().packsDir;
const FILES = {
  interrogator: "pfs-season-3-bestiary/3-04/tyrannical-interrogator.json",
  bheldis: "blood-lords-bestiary/book-6-ghost-kings-rage/seldeg-bheldis.json",
  bhedlis: "claws-of-the-tyrant-bestiary/3-of-blood-and-faith/seldeg-bhedlis.json",
};
const packItem = (k) => JSON.parse(readFileSync(join(PACKS, FILES[k]), "utf8")).items.find((i) => i.name === "Iron Command");
const live = (item) => ({ id: `i-${item.name}`, name: item.name, type: "action", system: structuredClone(item.system) });
const GRID = 100;
const EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2a6fuugiPpICe3Li";

function install({ troopPresentProne = false } = {}) {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: `m${ChatMessage.calls.length}`, ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [] } },
    packs: { get: () => null },
  };
  const rolls = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 7; rolls.push(this); } async evaluate() { return this; } }] } };
  globalThis.fromUuid = vi.fn(async () => { throw new Error("the pack effect must not be read on the NPC path"); });
  return rolls;
}

function creature({ id, x = 0, y = 0, disposition, type = "npc", items = [], agentControlled = true, level = 5, hp = 30, immunities = [], resistances = [], weaknesses = [], traits = [] }) {
  const flags = { agentControlled };
  const held = new Map();
  const ops = [], created = [], damageCalls = [];
  const coll = Object.assign([...items], { contents: [...items], get: (i) => items.find((e) => e.id === i) });
  return {
    id, name: id, isDefeated: false, ops, created, damageCalls, held,
    token: { id: `${id}-token`, uuid: `Scene.s.Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`, uuid: `Actor.${id}`, type, level, items: coll, traits: new Set(traits),
      attributes: { immunities, resistances, weaknesses },
      get conditions() { return [...held.values()]; },
      hasCondition: (s) => held.has(s), getCondition: (s) => held.get(s) ?? null,
      increaseCondition: vi.fn(async (slug) => { held.set(slug, { slug, value: 1 }); ops.push([slug, 1]); }),
      applyDamage: vi.fn(async (a) => { damageCalls.push(a); ops.push(["damage", a.damage?.formula]); }),
      createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.push(...docs); return docs; }),
      system: { details: { level: { value: level } }, attributes: { hp: { value: hp } } },
    },
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null, scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; }, flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

// the foe is a character-type hero (live: a PC-side token); `mindless` forces Refuse, otherwise the policy reads the row's dice
const duel = (k, { foe = {}, boss = {}, item = live(packItem(k)) } = {}) => {
  const reactor = creature({ id: "boss", x: 0, disposition: -1, items: [item], level: 12, ...boss });
  const enemy = creature({ id: "hero", x: 100, disposition: 1, type: "npc", ...foe });
  return { reactor, enemy, combat: makeCombat([enemy, reactor]) };
};
const run = async (s, hp) => {
  const p = await resolveAllyProtection(s.combat, s.enemy, s.reactor, { allowNpc: true, incomingDamage: 4 });
  if (hp != null) s.reactor.actor.system.attributes.hp.value = hp;
  if (p.after) await p.after();
  return p;
};
const effects = (s) => s.reactor.created.filter((d) => d.type === "effect");

describe("pickIronCommandType", () => {
  const P = (o = {}) => ({ immune: [], resist: {}, weak: {}, ...o });
  it("spirit on a tie and on an empty profile", () => {
    expect(pickIronCommandType(P())).toBe("spirit");
    expect(pickIronCommandType(P({ resist: { spirit: 5, void: 5 } }))).toBe("spirit");
  });
  it("void when spirit has the higher resistance", () => {
    expect(pickIronCommandType(P({ resist: { spirit: 5, void: 2 } }))).toBe("void");
  });
  it("void when only spirit is immune; spirit when only void is immune; spirit when both are", () => {
    expect(pickIronCommandType(P({ immune: ["spirit"] }))).toBe("void");
    expect(pickIronCommandType(P({ immune: ["void"] }))).toBe("spirit");
    expect(pickIronCommandType(P({ immune: ["spirit", "void"] }))).toBe("spirit");
  });
  it("a spirit weakness beats a void resistance; a void weakness beats a spirit one of less", () => {
    expect(pickIronCommandType(P({ weak: { spirit: 5 }, resist: { void: 3 } }))).toBe("spirit");
    expect(pickIronCommandType(P({ weak: { void: 5, spirit: 2 } }))).toBe("void");
  });
});

describe("ironCommandTypeProfile reads the live IWR shape (arrays on attributes; a Set-like collection also works)", () => {
  it("keeps the highest of several entries of one type", () => {
    expect(ironCommandTypeProfile({ attributes: { resistances: [{ type: "spirit", value: 5 }, { type: "spirit", value: 2 }] } }).resist).toEqual({ spirit: 5 });
  });
  it("reads resistances, weaknesses and immunities from arrays and from a Set", () => {
    const actor = { attributes: { immunities: new Set([{ type: "void" }]), resistances: [{ type: "spirit", value: 4 }], weaknesses: [{ type: "void", value: 2 }] } };
    expect(ironCommandTypeProfile(actor)).toEqual({ immune: ["void"], resist: { spirit: 4 }, weak: { void: 2 } });
  });
  it("unreadable data counts as none", () => {
    expect(ironCommandTypeProfile({})).toEqual({ immune: [], resist: {}, weak: {} });
    expect(ironCommandTypeProfile(null)).toEqual({ immune: [], resist: {}, weak: {} });
  });
});

describe("the foe's policy reads the row's dice", () => {
  it("1 die refuses (3.5 <= 5), 2 dice kneel (7 > 5), and the level table is used without dice", () => {
    expect(ironCommandEnemyPolicy({ dice: 1, level: 19 })).toBe("refuse");
    expect(ironCommandEnemyPolicy({ dice: 2, level: 1 })).toBe("kneel");
    expect(ironCommandEnemyPolicy({ level: 19 })).toBe("kneel");
    expect(ironCommandEnemyPolicy({ level: 1 })).toBe("refuse");
  });
});

describe("#4189 NPC Iron Command end to end", () => {
  let rolls;
  beforeEach(() => { rolls = install(); });

  it("Kneel applies Prone, spends the reaction, rolls no damage (a 2d6 text policy kneels)", async () => {
    const s = duel("interrogator");
    await run(s);
    expect(s.enemy.ops).toEqual([["prone", 1]]);
    expect(rolls).toHaveLength(0);
    expect(s.combat.flags.reactionUsed).toEqual({ boss: 1 });
  });
  it.each([["interrogator", "2d6[mental]"], ["bheldis", "5d6[mental]"], ["bhedlis", "6d6[mental]"]])("Refuse deals the %s text's dice, not the level table", async (k, formula) => {
    const s = duel(k, { foe: { traits: ["mindless"] } });
    await run(s);
    expect(rolls.map((r) => r.formula)).toEqual([formula]);
    expect(s.enemy.damageCalls).toHaveLength(1);
  });
  it("the extra-damage effect carries the text's number and the chosen type and is bound to the enemy token; the pack effect is never read", async () => {
    const s = duel("bheldis", { foe: { resistances: [{ type: "spirit", value: 5 }] } });
    await run(s);
    const [effect] = effects(s);
    expect(effect.system.rules.find((r) => r.key === "TokenMark")).toMatchObject({ slug: "iron-command", uuid: "Scene.s.Token.hero" });
    expect(effect.system.rules.find((r) => r.key === "FlatModifier")).toMatchObject({ selector: "strike-damage", damageType: "void", value: 3, predicate: ["target:mark:iron-command"] });
    expect(effect.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
    expect(effect.flags["pf2e-dungeon-crawl"].ironCommandEffect).toBe(true);
    expect(globalThis.fromUuid).not.toHaveBeenCalled();
    expect(ChatMessage.calls.map((c) => c.content).join("\n")).toMatch(/void/);
  });
  it("the foe's choice reads the text's dice, not the reactor's level: a level-1 Interrogator text (2 dice) still makes the foe kneel", async () => {
    const s = duel("interrogator", { boss: { level: 1 } });
    await run(s);
    expect(s.enemy.ops).toEqual([["prone", 1]]);
    expect(rolls).toHaveLength(0);
  });
  it("the Interrogator's effect is 1 spirit damage against a plain foe", async () => {
    const s = duel("interrogator");
    await run(s);
    expect(effects(s)[0].system.rules.find((r) => r.key === "FlatModifier")).toMatchObject({ damageType: "spirit", value: 1 });
  });
  it("a reactor dropped to 0 HP by the triggering damage does not resolve", async () => {
    const s = duel("interrogator");
    await run(s, 0);
    expect(s.enemy.ops).toEqual([]);
    expect(effects(s)).toHaveLength(0);
    expect(s.combat.flags.reactionUsed).toEqual({ boss: 1 });
  });
  it("a troop foe: Kneel reads Prone across the segments (another segment already Prone is not knocked down again), and a plain foe is knocked down", async () => {
    const segment = { id: "seg2", uuid: "Actor.seg2", type: "npc", conditions: [{ slug: "prone", system: { slug: "prone" } }], hasCondition: (x) => x === "prone", getCondition: () => ({ slug: "prone" }) };
    const troop = duel("interrogator");
    troop.enemy.actor.traits = new Set(["troop"]);
    troop.enemy.actor.system.traits = { value: ["troop"] };
    troop.enemy.actor.otherSegments = [segment];
    await run(troop);
    expect(troop.enemy.actor.increaseCondition).not.toHaveBeenCalled();
    install();
    const plain = duel("interrogator");
    await run(plain);
    expect(plain.enemy.actor.increaseCondition).toHaveBeenCalledTimes(1);
  });
  it("the champion path is unchanged: no ironCommand numbers gives the level table and the pack effect", async () => {
    const reads = [];
    globalThis.fromUuid = async (u) => { reads.push(u); return u === EFFECT_UUID ? { toObject: () => ({ name: "Effect: Champion's Extra Damage", type: "effect", system: { slug: "x", duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }, rules: [{ key: "TokenMark", slug: "champions-extra-damage" }] } }) } : null; };
    const champItem = { type: "action", name: "Iron Command", system: { actionType: { value: "reaction" }, rules: [] } };
    const reactor = creature({ id: "champ", x: 0, disposition: 1, type: "character", level: 9, items: [champItem] });
    const enemy = creature({ id: "orc", x: 100, disposition: -1, type: "npc", traits: ["mindless"] });
    const combat = makeCombat([enemy, reactor]);
    const p = await resolveAllyProtection(combat, enemy, reactor, { incomingDamage: 4 });
    await p.after();
    expect(rolls.map((r) => r.formula)).toEqual(["3d6[mental]"]);
    expect(reads).toContain(EFFECT_UUID);
  });
});
