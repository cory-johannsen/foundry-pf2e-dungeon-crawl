import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyDefeatIfReducedToZero, applyDuePendingReawakens, collectOtherDeathReactionOptions } from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;

let settings;
let idCounter;
let combatCounter = 0;

function installFoundryStubs({ gmLessSceneId = null, agentServiceUrl = "" } = {}) {
  idCounter = 0;
  settings = {
    movementStepDelayMs: 0,
    agentServiceUrl,
    agentServiceApiKey: "k",
    dungeonRuns: gmLessSceneId ? { [gmLessSceneId]: { hostUserId: "player1" } } : {},
  };
  globalThis.foundry = { utils: { randomID: () => `rid${++idCounter}` } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: {
      contents: [],
      get(id) {
        return this.contents.find((m) => m.id === id) ?? null;
      },
    },
    combats: {
      contents: [],
      find(fn) {
        return this.contents.find(fn);
      },
      filter(fn) {
        return this.contents.filter(fn);
      },
      has(id) {
        return this.contents.some((c) => c.id === id);
      },
      get(id) {
        return this.contents.find((c) => c.id === id) ?? null;
      },
    },
    settings: { get: (_m, key) => settings[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: {
      Modifier: class {
        constructor(data) {
          Object.assign(this, data);
        }
      },
    },
  };
}

function d20(face) {
  return { dice: [{ faces: 20, results: [{ result: face, active: true }] }] };
}

/** A Strike action whose roll posts an attack-roll message with the given
 * total/dc/natural/outcome and records every roll() argument. */
function strikeAction({ slug = "claw", label = "Claw", reach = null, outcome = "success", total = 25, dc = 20, natural = 10, damageTotal = 6, attackEffects = [] } = {}) {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug,
    label,
    traits: reach ? [{ name: `reach-${reach}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: attackEffects } } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: dc }, options: ["melee"] } } },
            rolls: [{ total, ...d20(natural) }],
          });
        },
      },
    ],
    damage: async () => ({ total: damageTotal }),
  };
}

function reactionItem(name, rules = []) {
  return { type: "action", name, system: { actionType: { value: "reaction" }, rules } };
}

const TWISTING_TAIL_RULES = [
  { key: "RollOption", option: "twisting-tail", toggleable: true, domain: "attack-roll" },
  { key: "FlatModifier", predicate: ["twisting-tail"], selector: "tail-attack", type: "untyped", value: -2 },
];

function npc({ id, x = 0, y = 0, disposition = -1, items = [], strikes = [], shield = null, agentControlled = true, name = id } = {}) {
  const flags = { agentControlled };
  const applyDamageCalls = [];
  return {
    id,
    name,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type: "npc",
      items,
      attributes: { shield },
      system: { actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => applyDamageCalls.push(args),
    },
    applyDamageCalls,
  };
}

function pc({ id = "pc", x = 0, y = 0, agentControlled = false } = {}) {
  const c = npc({ id, x, y, disposition: 1, agentControlled, name: "Hero" });
  c.actor.id = "pc-actor";
  c.actor.type = "character";
  c.actor.conditions = [];
  return c;
}

function makeCombat({ combatants, round = 1, sceneId = "scene1", combatant = null } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatCounter}`,
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant,
    scene: { id: sceneId, grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}


const GLOSSARY = "@Localize[PF2E.NPC.Abilities.Glossary.Ferocity]";
const ferocityItem = (name = "Ferocity", html = `<p>${GLOSSARY}</p>`) => {
  const i = reactionItem(name);
  i.system.description = { value: html };
  return i;
};

/** An NPC at 0 HP with Ferocity-style plumbing: records HP updates, condition
 * increases and defeat toggles. */
function dyingNpc({ id = "zombie", items = [], strikes = [], wounded = 0, x = 0, y = 0, hp = 0 } = {}) {
  const c = npc({ id, items, strikes, x, y });
  c.actor.system.attributes.hp.value = hp;
  c.actor.updates = [];
  c.actor.increased = [];
  c.actor.update = async (u) => {
    c.actor.updates.push(u);
    if (u["system.attributes.hp.value"] != null) c.actor.system.attributes.hp.value = u["system.attributes.hp.value"];
  };
  c.actor.getCondition = (slug) => (slug === "wounded" && wounded ? { value: wounded } : null);
  c.actor.increaseCondition = async (slug) => c.actor.increased.push(slug);
  c.toggles = 0;
  c.toggleDefeated = async () => {
    c.toggles++;
    c.isDefeated = !c.isDefeated;
  };
  return c;
}


const reactionWithText = (name, html) => {
  const i = reactionItem(name);
  i.system.description = { value: html };
  return i;
};

const SOUL_FEAST = "<p><strong>Trigger</strong> A creature adjacent to the lifeleecher dies</p><hr /><p>regaining @Damage[2d8[healing]] Hit Points.</p>";
const PRESERVE = "<p><strong>Trigger</strong> A living creature within 30 feet is reduced to 0 Hit Points</p>";
const REAWAKEN = "<p><strong>Trigger</strong> A living creature the resurrection dragon can see dies</p>";

/** A standing agent NPC that can heal/log: hp tracking + applyDamage. */
function reactor({ id, items, x = 0, y = 0, hp = 10, max = 40, disposition = -1 }) {
  const c = npc({ id, items, x, y, disposition });
  c.actor.system.attributes.hp = { value: hp, max };
  c.actor.system.traits = { value: [] };
  c.actor.applyDamage = async ({ damage }) => {
    c.actor.system.attributes.hp.value = Math.min(max, c.actor.system.attributes.hp.value - damage);
    c.healed = (c.healed ?? 0) - damage;
  };
  return c;
}

function tokenFlags(c) {
  const flags = {};
  c.token.getFlag = (_m, k) => flags[k];
  c.token.setFlag = async (_m, k, v) => {
    flags[k] = v;
  };
  c.token.unsetFlag = async (_m, k) => {
    delete flags[k];
  };
  c.tokenFlags = flags;
}

describe("#1019 Soul Feast", () => {
  beforeEach(() => {
    installFoundryStubs();
    globalThis.Roll = class {
      constructor(f) {
        this.formula = f;
      }
      async evaluate() {
        this.total = 9;
        return this;
      }
    };
  });

  it("heals the lifeleecher when an adjacent creature dies, and not when it is farther away", async () => {
    const near = reactor({ id: "leech", items: [reactionWithText("Soul Feast", SOUL_FEAST)], x: 100, hp: 10 });
    const far = reactor({ id: "farleech", items: [reactionWithText("Soul Feast", SOUL_FEAST)], x: 500, hp: 10 });
    const victim = dyingNpc({ id: "goblin", disposition: 1 });
    const combat = makeCombat({ combatants: [pc({ x: 900 }), near, far, victim] });
    victim.parent = combat;
    await applyDefeatIfReducedToZero(victim);
    expect(victim.toggles).toBe(1);
    expect(near.healed).toBe(9);
    expect(far.healed).toBeUndefined();
    expect(combat.flags.reactionUsed).toEqual({ leech: 1 });
  });

  it("never triggers on its own death", async () => {
    const leech = dyingNpc({ id: "leech", items: [reactionWithText("Soul Feast", SOUL_FEAST)] });
    const combat = makeCombat({ combatants: [pc({ x: 900 }), leech] });
    expect(collectOtherDeathReactionOptions(combat, leech, "died")).toEqual([]);
  });

  it("skips a reactor that is not agent-controlled", async () => {
    const near = reactor({ id: "leech", items: [reactionWithText("Soul Feast", SOUL_FEAST)], x: 100 });
    near.getFlag = () => undefined;
    const victim = dyingNpc({ id: "goblin" });
    const combat = makeCombat({ combatants: [pc({ x: 900 }), near, victim] });
    expect(collectOtherDeathReactionOptions(combat, victim, "died")).toEqual([]);
  });
});

describe("#1019 Preserve Prey", () => {
  beforeEach(() => installFoundryStubs());

  function setup(heroX = 300) {
    const zecui = reactor({ id: "zecui", items: [reactionWithText("Preserve Prey", PRESERVE)], x: 0 });
    const hero = pc({ x: heroX });
    hero.actor.system.attributes.hp.value = 0;
    hero.actor.system.traits = { value: [] };
    hero.actor.increased = [];
    hero.actor.getCondition = () => null;
    hero.actor.increaseCondition = async (slug) => hero.actor.increased.push(slug);
    const actorFlags = {};
    hero.actor.getFlag = (_m, k) => actorFlags[k];
    hero.actor.setFlag = async (_m, k, v) => {
      actorFlags[k] = v;
    };
    hero.actorFlags = actorFlags;
    const combat = makeCombat({ combatants: [hero, zecui] });
    hero.parent = combat;
    return { zecui, hero, combat };
  }

  it("a living creature within 30 ft goes unconscious without dying and records the counteract marker", async () => {
    const { hero, combat } = setup();
    await applyDefeatIfReducedToZero(hero);
    expect(hero.actor.increased).toEqual(["unconscious"]);
    expect(hero.actorFlags.preservePrey).toMatchObject({ reactorId: "zecui", counteractModifier: 15 });
    expect(combat.flags.reactionUsed).toEqual({ zecui: 1 });
  });

  it("is not offered beyond 30 feet: the creature starts dying as normal", async () => {
    const { hero } = setup(900);
    await applyDefeatIfReducedToZero(hero);
    expect(hero.actor.increased).toEqual(["dying"]);
  });
});

describe("#1019 Responsive Recovery", () => {
  beforeEach(() => installFoundryStubs());

  function healSpell(rolled = 12) {
    const spell = {
      id: "heal1",
      slug: "heal",
      system: { description: { value: '<span class="action-glyph">2</span> ... increase the hit points restored by 8.' } },
      rollDamage: async () => ({ total: rolled }),
    };
    const entry = { id: "entry1", system: {}, spells: { contents: [spell] }, cast: vi.fn(async () => {}) };
    return { spell, entry };
  }

  function setup({ withHeal = true } = {}) {
    const { entry } = healSpell();
    const warpriest = reactor({ id: "warpriest", items: [reactionWithText("Responsive Recovery", "<p>Strides</p>")], x: 100 });
    warpriest.actor.spellcasting = { contents: withHeal ? [entry] : [] };
    const ally = dyingNpc({ id: "ally", x: 200 });
    ally.actor.system.attributes.hp = { value: 0, max: 40 };
    ally.actor.system.traits = { value: [] };
    ally.actor.applyDamage = async ({ damage }) => {
      ally.actor.system.attributes.hp.value -= damage;
    };
    const combat = makeCombat({ combatants: [pc({ x: 900 }), warpriest, ally] });
    ally.parent = combat;
    return { warpriest, ally, entry, combat };
  }

  it("casts Heal on the ally before it falls; the ally is never defeated", async () => {
    const { ally, entry, combat } = setup();
    await applyDefeatIfReducedToZero(ally);
    expect(entry.cast).toHaveBeenCalledTimes(1);
    expect(ally.actor.system.attributes.hp.value).toBe(20); // 12 + 8
    expect(ally.toggles).toBe(0);
    expect(combat.flags.reactionUsed).toEqual({ warpriest: 1 });
  });

  it("is not offered without a prepared Heal: the ally is defeated as normal", async () => {
    const { ally, combat } = setup({ withHeal: false });
    await applyDefeatIfReducedToZero(ally);
    expect(ally.toggles).toBe(1);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("#1019 Reawaken!", () => {
  beforeEach(() => installFoundryStubs());

  function setup({ allyDisposition = -1 } = {}) {
    const dragon = reactor({ id: "dragon", items: [reactionWithText("Reawaken!", REAWAKEN)], x: 300 });
    const victim = dyingNpc({ id: "goblin", x: 0 });
    victim.token.disposition = allyDisposition;
    victim.actor.system.traits = { value: [] };
    victim.updates = [];
    victim.update = async (u) => victim.updates.push(u);
    tokenFlags(victim);
    const hero = pc({ x: 900 });
    const combat = makeCombat({ combatants: [hero, dragon, victim] });
    combat.turns = [hero, dragon, victim];
    combat.turn = 0;
    victim.parent = combat;
    return { dragon, victim, combat };
  }

  it("returns an allied creature to life, once, with Dying 1 queued for the start of its next turn", async () => {
    const { victim, combat } = setup();
    await applyDefeatIfReducedToZero(victim);
    expect(victim.toggles).toBe(2); // defeated, then returned to life
    expect(victim.isDefeated).toBe(false);
    expect(victim.tokenFlags.resurrected).toBe("dragon");
    expect(combat.flags.pendingReawakens).toEqual([{ combatantId: "goblin", reactorName: "dragon", dueAt: { round: 1, turn: 2 } }]);

    victim.actor.increased = [];
    combat.turn = 2;
    expect(await applyDuePendingReawakens(combat)).toBe(true);
    expect(victim.actor.increased).toEqual(["dying"]);
    expect(victim.updates).toEqual([{ defeated: true }]);
    expect(combat.flags.pendingReawakens).toEqual([]);
  });

  it("never resurrects the same creature twice", async () => {
    const { dragon, victim, combat } = setup();
    victim.tokenFlags.resurrected = "someone";
    expect(collectOtherDeathReactionOptions(combat, victim, "died")).toEqual([]);
    expect(dragon).toBeTruthy();
  });

  it("does not return an opposing NPC to life (not willing)", async () => {
    const { victim, combat } = setup({ allyDisposition: 1 });
    expect(collectOtherDeathReactionOptions(combat, victim, "died")).toEqual([]);
  });

  it("does not return a non-living creature to life", async () => {
    const { victim, combat } = setup();
    victim.actor.system.traits = { value: ["undead"] };
    expect(collectOtherDeathReactionOptions(combat, victim, "died")).toEqual([]);
  });
});

describe("#1019 Material Leap", () => {
  beforeEach(() => installFoundryStubs());

  const LEAP = "<p>leaps between planes</p>";

  function setup(plane) {
    const nam = reactor({ id: "namorrodor", items: [reactionWithText("Material Leap", LEAP)], x: 300 });
    nam.actor.system.perception = { senses: [{ type: "lifesense", range: 30 }] };
    const victim = dyingNpc({ id: "goblin", x: 0 });
    victim.token.disposition = 1;
    victim.actor.system.traits = { value: [] };
    const combat = makeCombat({ combatants: [pc({ x: 900 }), nam, victim] });
    combat.scene.getFlag = (_m, k) => (k === "plane" ? plane : undefined);
    victim.parent = combat;
    return { nam, victim, combat };
  }

  it("is only offered on a scene tagged as the Shadow Plane, and only announces (the token never moves)", async () => {
    const off = setup(undefined);
    expect(collectOtherDeathReactionOptions(off.combat, off.victim, "died")).toEqual([]);

    const { nam, victim } = setup("shadow");
    const x = nam.token.x;
    await applyDefeatIfReducedToZero(victim);
    expect(nam.token.x).toBe(x);
    expect(ChatMessage.calls.some((c) => c.whisper && /Material Leap/.test(c.content))).toBe(true);
  });

  it("needs the victim within the lifesense range", async () => {
    const { nam, victim, combat } = setup("shadow");
    nam.token.x = 900; // 9 squares = 45+ ft > 30 ft lifesense
    expect(collectOtherDeathReactionOptions(combat, victim, "died")).toEqual([]);
  });
});
