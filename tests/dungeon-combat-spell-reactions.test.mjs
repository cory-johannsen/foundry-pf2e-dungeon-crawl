import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  rollSaveWithReactions,
  castSpellAndApplySave,
  castAreaSpellAndApplySaves,
  getReactionUsed,
  collectPlayerSpellReactionOptions,
  commitPlayerSpellReaction,
} from "../scripts/dungeon-combat.mjs";

const GRID = 100;
let settings;
let idCounter;
let combatCounter = 0;
let messageCounter = 0;

function installStubs({ gmLess = true } = {}) {
  idCounter = 0;
  settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "", dungeonRuns: gmLess ? { scene1: { hostUserId: "player1" } } : {} };
  globalThis.foundry = { utils: { randomID: () => `rid${++idCounter}`, escapeHTML: (s) => String(s) } };
  globalThis.Roll = class {
    async evaluate() {
      this.total = 2;
      return this;
    }
  };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `chat${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
  };
}

const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });

/** A save statistic that rolls the next scripted `{ outcome, total, natural }`
 * and posts the matching chat message, recording every roll() argument. */
function saveStat(script) {
  const calls = [];
  return {
    calls,
    roll: async (args) => {
      calls.push(args);
      const next = script.shift() ?? { outcome: "success", total: 20, natural: 10 };
      game.messages.contents.push({
        id: `save${game.messages.contents.length}`,
        flags: { pf2e: { context: { type: "saving-throw", outcome: next.outcome } } },
        rolls: [{ total: next.total, ...d20(next.natural) }],
      });
      return { total: next.total, ...d20(next.natural), degreeOfSuccess: ["criticalFailure", "failure", "success", "criticalSuccess"].indexOf(next.outcome) };
    },
  };
}

function reactionItem(name, { frequency = null, description = "" } = {}) {
  const item = {
    id: `i-${name}`,
    type: "action",
    name,
    updates: [],
    system: { actionType: { value: "reaction" }, description: { value: description }, ...(frequency ? { frequency: { ...frequency } } : {}) },
  };
  item.update = async (u) => {
    item.updates.push(u);
    if (u["system.frequency.value"] != null) item.system.frequency.value = u["system.frequency.value"];
  };
  return item;
}

function creature({ id, x = 0, y = 0, disposition = -1, items = [], saves = {}, agentControlled = true, type = "npc", conditions = {} } = {}) {
  const flags = { agentControlled };
  const actor = {
    id: `${id}-actor`,
    uuid: `Actor.${id}`,
    type,
    items,
    saves,
    increased: [],
    getCondition: (slug) => conditions[slug] ?? null,
    increaseCondition: async (slug) => actor.increased.push(slug),
    system: { attributes: { hp: { value: 30 } } },
    applyDamage: async (a) => (actor.damage ??= []).push(a),
  };
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor,
  };
}

function makeCombat(combatants, { round = 1, current = null } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatCounter}`,
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: current,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  for (const c of combatants) c.combat = combat;
  game.combats.contents.push(combat);
  return combat;
}

const saves = (reflex, will = null, fortitude = null) => ({ reflex, ...(will ? { will } : {}), ...(fortitude ? { fortitude } : {}) });



const RUNE_TEXT =
  "<p><strong>Trigger</strong> The dragon is the target of a spell that requires a saving throw</p><hr /><p><strong>Effect</strong> The dragon attempts to unmake the spell's foundational runes. They attempt to counteract the spell (counteract rank 7th, counteract modifier [[/r 1d20+26 #Counteract]]{+26}). If successful, the dragon is unaffected by the spell; other subjects are affected by the spell normally. The dragon can't use Canceling Rune again for [[/gmr 1d4 #Recharge Canceling Rune]]{1d4 rounds}.</p>";
const COUNTERSPELL_TEXT =
  "<p><strong>Trigger</strong> A creature casts a spell the lich has prepared.</p><hr /><p><strong>Effect</strong> The lich expends a prepared spell to counter the triggering creature's casting of that same spell. The lich loses its spell slot as if it had cast the triggering spell. The lich then attempts to counteract the triggering spell.</p>";
const RETUNE_TEXT =
  "<p><strong>Trigger</strong> The melody on the wind is targeted by a spell with the auditory trait</p><p><strong>Effect</strong> The melody on the wind attempts to counteract the spell. If it succeeds, the spell effect is caught in a blast of wind that sweeps it back to its origin, affecting the caster. Targets of the triggering effect other than the melody on the wind are still affected normally.</p>";
const DWEOMER_TEXT =
  "<p><strong>Trigger</strong> The dweomercat is targeted by a spell or is within the area of a spell as it's cast</p><p><strong>Effect</strong> The effect occurs before the dweomercat is affected by the triggering spell.</p><p><strong>Arcane</strong> Magical feedback deals @Damage[4d6[force]] damage to the triggering spellcaster (@Check[reflex|dc:22|basic] save).</p><p><strong>Primal</strong> The dweomercat gains 10 temporary Hit Points.</p>";
const CAPTURE_TEXT =
  "<p><strong>Trigger</strong> The dragon succeeds or critically succeeds on a saving throw against a spell</p><p><strong>Effect</strong> They attempt to counteract the spell (counteract rank 7, counteract modifier [[/r 1d20+28 #Counteract]]{+28}). If successful, the dragon is unaffected by the spell and regains one expended spontaneous spell slot; other subjects are affected by the spell normally.</p>";
const REFLECT_TEXT =
  "<p><strong>Trigger</strong> The silver dragon critically succeeds at a saving throw against a spell, or a caster trying to target the dragon critically fails their attack roll.</p><p><strong>Effect</strong> The spell is reflected back upon the caster, with the effect of Spell Turning.</p>";

function fireball({ rank = 3, traits = [] } = {}) {
  const damageRoll = { alter: async (mult) => ({ scaledBy: mult }) };
  return { id: "s1", name: "Fireball", slug: "fireball", rank, system: { traits: { value: traits }, level: { value: rank }, location: {} }, rollDamage: async () => damageRoll };
}

function mageWith(spell, { id = "mage", tradition = "arcane", saveStat = null } = {}) {
  const caster = creature({ id, disposition: 1, saves: saveStat ? saves(saveStat) : {} });
  const entry = { id: "e1", tradition, cast: async () => {}, statistic: { dc: { value: 20 } }, spells: { contents: [spell] } };
  caster.actor.spellcasting = { contents: [entry] };
  return caster;
}

let order;
beforeEach(() => {
  installStubs();
  order = [];
});
afterEach(() => vi.restoreAllMocks());
const hot = () => vi.spyOn(Math, "random").mockReturnValue(0.99); // natural 20
const cold = () => vi.spyOn(Math, "random").mockReturnValue(0); // natural 1

describe("Canceling Rune (#1021)", () => {
  it("counteracts for the dragon alone: no save, no damage; the other target is hit; reaction spent, recharge set", async () => {
    hot();
    const dragonStat = saveStat([]);
    const orcStat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const dragon = creature({ id: "dragon", items: [reactionItem("Canceling Rune", { description: RUNE_TEXT })], saves: saves(dragonStat) });
    const orc = creature({ id: "orc", saves: saves(orcStat) });
    const spell = fireball();
    const caster = mageWith(spell);
    const combat = makeCombat([caster, dragon, orc]);
    const out = await castAreaSpellAndApplySaves(caster, [dragon, orc], "s1", "e1", "reflex");
    expect(out).toEqual([
      { targetId: "dragon", outcome: "criticalSuccess" },
      { targetId: "orc", outcome: "failure" },
    ]);
    expect(dragonStat.calls).toHaveLength(0);
    expect(dragon.actor.damage ?? []).toHaveLength(0);
    expect(orc.actor.damage).toHaveLength(1);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    expect(combat.flags.abilityRecharge.dragon["canceling-rune"].availableAtRound).toBeGreaterThan(1);
    expect(ChatMessage.calls.some((c) => c.content.includes("SpellReactionChat") && c.content.includes("unaffected"))).toBe(true);
  });

  it("a failed counteract leaves the dragon to save normally (a rank-10 spell vs rank 7 on a bad roll)", async () => {
    cold();
    const dragonStat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const dragon = creature({ id: "dragon", items: [reactionItem("Canceling Rune", { description: RUNE_TEXT })], saves: saves(dragonStat) });
    const caster = mageWith(fireball({ rank: 9 }));
    const combat = makeCombat([caster, dragon]);
    const out = await castSpellAndApplySave(caster, dragon, "s1", "e1", "reflex");
    expect(out).toBe("failure");
    expect(dragonStat.calls).toHaveLength(1);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true); // the reaction is spent either way
  });

  it("is not offered while recharging, to an ally's spell, or with edited text", async () => {
    hot();
    for (const [desc, ally, recharging] of [[RUNE_TEXT, false, true], [RUNE_TEXT, true, false], [RUNE_TEXT.replace("requires a saving throw", "is anything"), false, false]]) {
      const stat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
      const dragon = creature({ id: "dragon", disposition: ally ? 1 : -1, items: [reactionItem("Canceling Rune", { description: desc })], saves: saves(stat) });
      const caster = mageWith(fireball());
      const combat = makeCombat([caster, dragon]);
      if (recharging) combat.flags.abilityRecharge = { dragon: { "canceling-rune": { availableAtRound: 5 } } };
      const out = await castSpellAndApplySave(caster, dragon, "s1", "e1", "reflex");
      expect(out).toBe("failure");
      expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    }
  });
});

describe("Counterspell (#1021)", () => {
  function lich({ prepared = true, expended = false } = {}) {
    const spell = { id: "fb1", name: "Fireball", slug: "fireball", rank: 3, system: { level: { value: 3 }, location: {} } };
    const entry = {
      id: "le",
      updates: [],
      system: { prepared: { value: "prepared" }, slots: { slot3: { value: 0, max: 1, prepared: prepared ? [{ id: "fb1", expended }] : [] } } },
      statistic: { check: { mod: 28 } },
      spells: { contents: prepared ? [spell] : [] },
    };
    entry.update = async (u) => {
      entry.updates.push(u);
      entry.system.slots.slot3.prepared = u["system.slots.slot3.prepared"];
    };
    const l = creature({ id: "lich", items: [reactionItem("Counterspell", { description: COUNTERSPELL_TEXT })], saves: saves(saveStat([])) });
    l.actor.spellcasting = { contents: [entry] };
    return { l, entry };
  }

  it("expends the matching prepared spell and cancels the whole casting for every target", async () => {
    hot();
    const { l, entry } = lich();
    const stat = saveStat([]);
    const orc = creature({ id: "orc", saves: saves(stat) });
    const caster = mageWith(fireball());
    const combat = makeCombat([caster, l, orc]);
    const out = await castAreaSpellAndApplySaves(caster, [orc], "s1", "e1", "reflex");
    expect(out).toEqual([{ targetId: "orc", outcome: "criticalSuccess" }]);
    expect(stat.calls).toHaveLength(0);
    expect(orc.actor.damage ?? []).toHaveLength(0);
    expect(entry.updates[0]["system.slots.slot3.prepared"]).toEqual([{ id: "fb1", expended: true }]);
    expect(getReactionUsed(combat, "lich", 1)).toBe(true);
  });

  it("does nothing -- no slot spent, nothing announced -- without the matching spell, with it already expended, or out of sight of nothing", async () => {
    hot();
    for (const opts of [{ prepared: false }, { expended: true }]) {
      const { l, entry } = lich(opts);
      const stat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
      const orc = creature({ id: "orc", saves: saves(stat) });
      const caster = mageWith(fireball());
      const combat = makeCombat([caster, l, orc]);
      ChatMessage.calls.length = 0;
      const out = await castSpellAndApplySave(caster, orc, "s1", "e1", "reflex");
      expect(out).toBe("failure");
      expect(entry.updates).toHaveLength(0);
      expect(getReactionUsed(combat, "lich", 1)).toBe(false);
      expect(ChatMessage.calls.filter((c) => c.content.includes("SpellReactionChat"))).toHaveLength(0);
    }
  });

  it("a failed counteract still spends the slot and the reaction, and the spell resolves", async () => {
    cold();
    const { l, entry } = lich();
    const stat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const orc = creature({ id: "orc", saves: saves(stat) });
    const caster = mageWith(fireball());
    const combat = makeCombat([caster, l, orc]);
    expect(await castSpellAndApplySave(caster, orc, "s1", "e1", "reflex")).toBe("failure");
    expect(entry.updates).toHaveLength(1);
    expect(getReactionUsed(combat, "lich", 1)).toBe(true);
  });
});

describe("Retune (#1021)", () => {
  function melody() {
    const m = creature({ id: "melody", items: [reactionItem("Retune", { description: RETUNE_TEXT })], saves: saves(saveStat([])) });
    m.actor.skills = { performance: { check: { mod: 25 } } };
    m.actor.level = 8;
    return m;
  }
  it("sweeps an auditory spell back: the melody is unaffected, the caster saves and takes the damage; others are hit normally", async () => {
    hot();
    const casterStat = saveStat([{ outcome: "failure", total: 5, natural: 3 }]);
    const orcStat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const m = melody();
    const orc = creature({ id: "orc", saves: saves(orcStat) });
    const spell = fireball({ rank: 3, traits: ["auditory", "sonic"] });
    const caster = mageWith(spell, { saveStat: casterStat });
    makeCombat([caster, m, orc]);
    const out = await castAreaSpellAndApplySaves(caster, [m, orc], "s1", "e1", "reflex");
    expect(out[0]).toEqual({ targetId: "melody", outcome: "criticalSuccess" });
    expect(orc.actor.damage).toHaveLength(1);
    expect(casterStat.calls).toHaveLength(1);
    expect(caster.actor.damage).toHaveLength(1);
  });
  it("is not offered for a spell without the auditory trait", async () => {
    hot();
    const stat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const m = melody();
    m.actor.saves = saves(stat);
    const caster = mageWith(fireball());
    const combat = makeCombat([caster, m]);
    expect(await castSpellAndApplySave(caster, m, "s1", "e1", "reflex")).toBe("failure");
    expect(getReactionUsed(combat, "melody", 1)).toBe(false);
  });
});

describe("Alter Dweomer (#1021)", () => {
  function cat(stat) {
    const c = creature({ id: "cat", items: [reactionItem("Alter Dweomer", { description: DWEOMER_TEXT })], saves: saves(stat) });
    return c;
  }
  it("arcane: the caster takes feedback damage (basic Reflex save) BEFORE the cat's own save", async () => {
    const casterStat = { calls: [], roll: async () => { order.push("casterSave"); game.messages.contents.push({ id: "m", flags: { pf2e: { context: { type: "saving-throw", outcome: "failure" } } }, rolls: [{ total: 5 }] }); return { total: 5 }; } };
    const catStat = { calls: [], roll: async () => { order.push("catSave"); game.messages.contents.push({ id: "m2", flags: { pf2e: { context: { type: "saving-throw", outcome: "failure" } } }, rolls: [{ total: 5 }] }); return { total: 5 }; } };
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter() { return this; } }] } };
    const c = cat(catStat);
    const caster = mageWith(fireball(), { saveStat: casterStat });
    const feedback = [];
    caster.actor.applyDamage = async (a) => { feedback.push(a); order.push(`feedback:${a.damage.formula}`); };
    const combat = makeCombat([caster, c]);
    await castSpellAndApplySave(caster, c, "s1", "e1", "reflex");
    expect(order.slice(0, 3)).toEqual(["casterSave", "feedback:(4d6)[force]", "catSave"]);
    expect(feedback[0].rollOptions, "#3385: the feedback hits the one caster, not an area").toBeUndefined();
    expect(getReactionUsed(combat, "cat", 1)).toBe(true);
  });
  it("primal: the cat gains the item's temporary Hit Points", async () => {
    const stat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const c = cat(stat);
    c.actor.updates = [];
    c.actor.update = async (u) => c.actor.updates.push(u);
    const caster = mageWith(fireball(), { tradition: "primal" });
    makeCombat([caster, c]);
    await castSpellAndApplySave(caster, c, "s1", "e1", "reflex");
    expect(c.actor.updates).toEqual([{ "system.attributes.hp.temp": 10 }]);
  });
  it("an unknown tradition is not offered", async () => {
    const stat = saveStat([{ outcome: "failure", total: 8, natural: 5 }]);
    const c = cat(stat);
    const caster = mageWith(fireball(), { tradition: null });
    const combat = makeCombat([caster, c]);
    await castSpellAndApplySave(caster, c, "s1", "e1", "reflex");
    expect(getReactionUsed(combat, "cat", 1)).toBe(false);
  });
});

describe("Capture Spell and Reflect Spell on the save seam (#1021)", () => {
  function fortune(stat) {
    const d = creature({ id: "fortune", items: [reactionItem("Capture Spell", { description: CAPTURE_TEXT })], saves: saves(stat) });
    const entry = { id: "fe", updates: [], system: { prepared: { value: "spontaneous" }, slots: { slot4: { value: 0, max: 2 }, slot2: { value: 1, max: 1 } } } };
    entry.update = async (u) => entry.updates.push(u);
    d.actor.spellcasting = { contents: [entry] };
    return { d, entry };
  }
  it("a successful save plus a successful counteract leaves the dragon unaffected and restores a slot", async () => {
    hot();
    const stat = saveStat([{ outcome: "success", total: 25, natural: 15 }]);
    const { d, entry } = fortune(stat);
    const caster = mageWith(fireball());
    const combat = makeCombat([caster, d]);
    const out = await castSpellAndApplySave(caster, d, "s1", "e1", "reflex");
    expect(out).toBe("criticalSuccess");
    expect(d.actor.damage ?? []).toHaveLength(0);
    expect(entry.updates).toEqual([{ "system.slots.slot4.value": 1 }]);
    expect(getReactionUsed(combat, "fortune", 1)).toBe(true);
  });
  it("a failed counteract leaves the rolled success standing (half damage)", async () => {
    cold();
    const stat = saveStat([{ outcome: "success", total: 25, natural: 15 }]);
    const { d } = fortune(stat);
    const caster = mageWith(fireball({ rank: 9 }));
    makeCombat([caster, d]);
    expect(await castSpellAndApplySave(caster, d, "s1", "e1", "reflex")).toBe("success");
    expect(d.actor.damage[0]).toMatchObject({ outcome: "success" });
  });
  it("is not offered on a failed save", async () => {
    hot();
    const stat = saveStat([{ outcome: "failure", total: 5, natural: 5 }]);
    const { d } = fortune(stat);
    const caster = mageWith(fireball());
    const combat = makeCombat([caster, d]);
    expect(await castSpellAndApplySave(caster, d, "s1", "e1", "reflex")).toBe("failure");
    expect(getReactionUsed(combat, "fortune", 1)).toBe(false);
  });
  it("a save with no spell attached (a hazard, an ability) never triggers Capture Spell", async () => {
    hot();
    const stat = saveStat([{ outcome: "success", total: 25, natural: 15 }]);
    const { d } = fortune(stat);
    const combat = makeCombat([d]);
    expect(await rollSaveWithReactions(combat, null, d, "reflex", 20)).toBe("success");
    expect(getReactionUsed(combat, "fortune", 1)).toBe(false);
  });
  it("Reflect Spell fires on a critical success only and announces the reflection to the GM-resolved path", async () => {
    const stat = saveStat([{ outcome: "criticalSuccess", total: 35, natural: 15 }]);
    const d = creature({ id: "silver", items: [reactionItem("Reflect Spell", { description: REFLECT_TEXT })], saves: saves(stat) });
    const caster = mageWith(fireball());
    const combat = makeCombat([caster, d]);
    expect(await castSpellAndApplySave(caster, d, "s1", "e1", "reflex")).toBe("criticalSuccess");
    expect(getReactionUsed(combat, "silver", 1)).toBe(true);
    expect(ChatMessage.calls.at(-1).content).toContain("reflected back at mage");
    const stat2 = saveStat([{ outcome: "success", total: 25, natural: 15 }]);
    const d2 = creature({ id: "silver2", items: [reactionItem("Reflect Spell", { description: REFLECT_TEXT })], saves: saves(stat2) });
    const combat2 = makeCombat([mageWith(fireball()), d2]);
    await rollSaveWithReactions(combat2, null, d2, "reflex", 20, { spell: fireball() });
    expect(getReactionUsed(combat2, "silver2", 1)).toBe(false);
  });
});

describe("player-cast spell reactions (#1391)", () => {
  const setup = () => {
    hot();
    const dragonStat = saveStat([]);
    const dragon = creature({ id: "dragon", items: [reactionItem("Canceling Rune", { description: RUNE_TEXT })], saves: saves(dragonStat) });
    const spell = fireball();
    const caster = mageWith(spell, { id: "pc" });
    caster.actor.type = "character";
    const combat = makeCombat([caster, dragon]);
    return { dragon, spell, caster, combat };
  };

  it("collects the reactor's option for a player's casting, then commits only the marked reactors", async () => {
    const { dragon, spell, caster, combat } = setup();
    const options = collectPlayerSpellReactionOptions(combat, caster, [dragon], spell, 20, { tradition: "arcane", requiresSave: true });
    expect(options.map((o) => o.reactor.id)).toEqual(["dragon"]);
    // a marker naming nobody commits nothing
    await commitPlayerSpellReaction(combat, { casterId: "pc", targetIds: ["dragon"], reactorIds: [], dc: 20, tradition: "arcane", requiresSave: true }, spell);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(false);
    const out = await commitPlayerSpellReaction(combat, { casterId: "pc", targetIds: ["dragon"], reactorIds: ["dragon"], dc: 20, tradition: "arcane", requiresSave: true }, spell);
    expect(out.cancelledFor.has("dragon")).toBe(true);
    expect(getReactionUsed(combat, "dragon", 1)).toBe(true);
    expect(ChatMessage.calls.some((c) => c.content.includes("SpellReactionChat"))).toBe(true);
  });

  it("an unknown caster or missing spell commits nothing", async () => {
    const { spell, combat, dragon } = setup();
    await commitPlayerSpellReaction(combat, { casterId: "nobody", targetIds: ["dragon"], reactorIds: ["dragon"], dc: 20 }, spell);
    await commitPlayerSpellReaction(combat, { casterId: "pc", targetIds: ["dragon"], reactorIds: ["dragon"], dc: 20 }, null);
    expect(getReactionUsed(combat, dragon.id, 1)).toBe(false);
  });
});
