import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { collectDeathReactionOptions } from "../scripts/combat-leaves-4.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  applyDefeatIfReducedToZero,
  autoDefeatZeroHpNpcs,
  hasPendingBlasts,
  detonateDuePendingBlasts,
  handleSelfDestructCancelCheck,
  autoResolveIfDecided,
} from "../scripts/dungeon-combat.mjs";
import { resolvingCombatIds } from "../scripts/combat-primitives.mjs";
import { trackHookChain } from "../scripts/hook-chains.mjs";
import { writeCorpseRecord } from "../scripts/corpses.mjs";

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

describe("#959 Ferocity at the damage seam", () => {
  beforeEach(() => installFoundryStubs());

  it("stays at 1 HP, increases Wounded, and cancels the defeat", async () => {
    const z = dyingNpc({ items: [ferocityItem()] });
    const combat = makeCombat({ combatants: [pc(), z] });
    z.parent = combat;

    await applyDefeatIfReducedToZero(z);

    expect(z.actor.updates).toEqual([{ "system.attributes.hp.value": 1 }]);
    expect(z.actor.increased).toEqual(["wounded"]);
    expect(z.toggles).toBe(0);
    expect(z.isDefeated).toBe(false);
    expect(combat.flags.reactionUsed).toEqual({ zombie: 1 });
  });

  it("is defeated as normal once Wounded is already 3", async () => {
    const z = dyingNpc({ items: [ferocityItem()], wounded: 3 });
    const combat = makeCombat({ combatants: [pc(), z] });
    z.parent = combat;
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([]);
    expect(z.toggles).toBe(1);
  });

  it("is defeated as normal for a creature with no death reaction", async () => {
    const z = dyingNpc();
    const combat = makeCombat({ combatants: [pc(), z] });
    z.parent = combat;
    await applyDefeatIfReducedToZero(z);
    expect(z.toggles).toBe(1);
  });

  it("never double-fires for one drop: a concurrent second path waits and the reaction runs once", async () => {
    const z = dyingNpc({ items: [ferocityItem()] });
    const combat = makeCombat({ combatants: [pc(), z] });
    z.parent = combat;
    await Promise.all([applyDefeatIfReducedToZero(z), applyDefeatIfReducedToZero(z)]);
    expect(z.actor.increased).toEqual(["wounded"]);
    expect(z.toggles).toBe(0);
  });

  it("does not run for a creature the module does not control", async () => {
    const z = dyingNpc({ items: [ferocityItem()] });
    z.getFlag = () => undefined;
    const combat = makeCombat({ combatants: [pc(), z] });
    z.parent = combat;
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([]);
    expect(z.toggles).toBe(1);
  });

  it("system-applied damage: undoes the system's automatic defeat when Ferocity cancels it", async () => {
    const z = dyingNpc({ items: [ferocityItem()] });
    z.isDefeated = true; // the system already marked it defeated
    z.actorId = z.actor.id;
    const combat = makeCombat({ combatants: [pc(), z] });
    combat.flags.dungeonSlot = 1;
    z.parent = combat;

    await autoDefeatZeroHpNpcs(z.actor, { system: { attributes: { hp: { value: 0 } } } });

    expect(z.actor.updates).toEqual([{ "system.attributes.hp.value": 1 }]);
    expect(z.isDefeated).toBe(false);
  });
});

describe("#959 Strike before dying", () => {
  beforeEach(() => installFoundryStubs());

  it("makes a reaction Strike with the named limb before being defeated", async () => {
    const claw = strikeAction({ slug: "claw", label: "Claw" });
    const jaws = strikeAction({ slug: "jaws", label: "Jaws" });
    const reefclaw = dyingNpc({ id: "reefclaw", items: [reactionItem("Death Frenzy")], strikes: [jaws, claw], x: 100 });
    const hero = pc();
    const combat = makeCombat({ combatants: [hero, reefclaw] });
    reefclaw.parent = combat;

    await applyDefeatIfReducedToZero(reefclaw);

    expect(claw.rollCalls).toHaveLength(1);
    expect(jaws.rollCalls).toHaveLength(0);
    expect(reefclaw.toggles).toBe(1); // still defeated afterwards
    expect(combat.flags.reactionUsed).toEqual({ reefclaw: 1 });
  });

  it("does not spend the reaction when no opponent is in reach", async () => {
    const claw = strikeAction({ slug: "claw", label: "Claw" });
    const reefclaw = dyingNpc({ id: "reefclaw", items: [reactionItem("Death Frenzy")], strikes: [claw], x: 1000 });
    const combat = makeCombat({ combatants: [pc(), reefclaw] });
    reefclaw.parent = combat;
    await applyDefeatIfReducedToZero(reefclaw);
    expect(claw.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(reefclaw.toggles).toBe(1);
  });
});

const SELF_DESTRUCT_HTML =
  "<p>A clockwork dragon must use this reaction unless specifically programmed otherwise by its creator.</p><hr /><p>@Damage[12d10[piercing]|options:area-damage] in a @Template[emanation|distance:40] (@Check[reflex|dc:37|basic|options:area-effect]). Cancel with @Check[thievery|dc:37|traits:action:disable-a-device].</p>";

describe("#959 Self-Destruct lifecycle", () => {
  beforeEach(() => installFoundryStubs());

  function setup() {
    const dragonItem = reactionItem("Self-Destruct");
    dragonItem.system.description = { value: SELF_DESTRUCT_HTML };
    const dragon = dyingNpc({ id: "dragon", items: [dragonItem], x: 500, y: 500 });
    const hero = pc({ x: 600, y: 500 });
    hero.actorId = "pc-actor";
    const goblin = npc({ id: "goblin", x: 9000, y: 9000 }); // keeps the fight undecided
    const combat = makeCombat({ combatants: [hero, dragon, goblin] });
    combat.turns = [hero, dragon, goblin];
    combat.turn = 0;
    dragon.parent = combat;
    return { dragon, hero, combat };
  }

  it("records a pending blast for the dragon's next turn, still defeats it, and holds resolution", async () => {
    const { dragon, combat } = setup();
    await applyDefeatIfReducedToZero(dragon);
    expect(dragon.toggles).toBe(1);
    expect(hasPendingBlasts(combat)).toBe(true);
    expect(combat.flags.pendingBlasts[0]).toMatchObject({ reactorId: "dragon", detonateAt: { round: 1, turn: 1 } });
  });

  it("an adjacent successful Disable a Device check cancels it; a failure or a distant creature does not", async () => {
    const { dragon, hero, combat } = setup();
    await applyDefeatIfReducedToZero(dragon);
    const check = (total) => ({
      speaker: { actor: "pc-actor" },
      flags: { pf2e: { context: { options: ["action:disable-a-device"] } } },
      rolls: [{ total }],
    });
    await handleSelfDestructCancelCheck(check(30));
    expect(hasPendingBlasts(combat)).toBe(true);
    hero.token.x = 1500; // not adjacent
    await handleSelfDestructCancelCheck(check(40));
    expect(hasPendingBlasts(combat)).toBe(true);
    hero.token.x = 600;
    await handleSelfDestructCancelCheck(check(40));
    expect(hasPendingBlasts(combat)).toBe(false);
  });

  it("detonates only once the dragon's next turn is reached", async () => {
    const { dragon, hero, combat } = setup();
    hero.token.x = 5000; // out of the blast so no save machinery is needed
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 0;
    expect(await detonateDuePendingBlasts(combat)).toBe(false);
    expect(hasPendingBlasts(combat)).toBe(true);
    combat.turn = 1;
    expect(await detonateDuePendingBlasts(combat)).toBe(true);
    expect(hasPendingBlasts(combat)).toBe(false);
    expect(ChatMessage.calls.at(-1).content).toContain("SelfDestructBlastChat");
  });

  it("#3385: a creature inside the blast takes it as area damage (the pack's @Damage carries options:area-damage)", async () => {
    const { dragon, hero, combat } = setup();
    hero.actor.saves = { reflex: { roll: async () => ({ degreeOfSuccess: 1 }) } };
    hero.actor.system.attributes.hp.max = 30;
    globalThis.CONFIG = { ...(globalThis.CONFIG ?? {}), Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 20; } async evaluate() { return this; } async alter() { return this; } }] } };
    globalThis.game.messages ??= { contents: [] };
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 1;
    expect(await detonateDuePendingBlasts(combat)).toBe(true);
    expect(hero.applyDamageCalls).toHaveLength(1);
    expect([...hero.applyDamageCalls[0].rollOptions]).toEqual(["area-damage"]);
  });
});

// #4343: Self-Destruct never armed live because pf2e 8.7.2's cancel clause is `[[/act disable-device dc=N]]`. The REAL pack texts (item description html) drive the real defeat flow.
describe("#4343 Self-Destruct arms from the real pf2e 8.7.2 texts", () => {
  beforeEach(() => installFoundryStubs());
  const packText = (rel) => {
    const actor = JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, "pathfinder-monster-core-2", rel), "utf8"));
    return actor.items.find((i) => i.name === "Self-Destruct").system.description.value;
  };
  function setup(html) {
    const item = reactionItem("Self-Destruct");
    item.system.description = { value: html };
    const spy = dyingNpc({ id: "spy", items: [item], x: 500, y: 500 });
    const hero = pc({ x: 600, y: 500 });
    hero.actorId = "pc-actor";
    const goblin = npc({ id: "goblin", x: 9000, y: 9000 });
    const combat = makeCombat({ combatants: [hero, spy, goblin] });
    combat.turns = [hero, spy, goblin];
    combat.turn = 0;
    spy.parent = combat;
    return { spy, hero, combat };
  }
  it.each([
    ["clockwork-spy.json", 16],
    ["clockwork-dragon.json", 37],
  ])("%s: the defeat records a pending blast with the pack's cancel DC and says so in the start chat", async (file, dc) => {
    const { spy, combat } = setup(packText(file));
    await applyDefeatIfReducedToZero(spy);
    expect(spy.toggles).toBe(1);
    expect(hasPendingBlasts(combat)).toBe(true);
    expect(combat.flags.pendingBlasts[0]).toMatchObject({ reactorId: "spy", detonateAt: { round: 1, turn: 1 }, params: { cancel: { statistic: "thievery", dc } } });
    expect(ChatMessage.calls.at(-1).content).toContain("SelfDestructStartChat");
    expect(ChatMessage.calls.at(-1).content).toContain(`"dc":${dc}`);
    expect(ChatMessage.calls.at(-1).content).toContain('"statistic":"thievery"');
  });
  it("the cancel check meets the pack DC: below it the blast stays, at it the blast is cancelled", async () => {
    const { spy, combat } = setup(packText("clockwork-spy.json"));
    await applyDefeatIfReducedToZero(spy);
    const check = (total) => ({ speaker: { actor: "pc-actor" }, flags: { pf2e: { context: { options: ["action:disable-a-device"] } } }, rolls: [{ total }] });
    await handleSelfDestructCancelCheck(check(15));
    expect(hasPendingBlasts(combat)).toBe(true);
    await handleSelfDestructCancelCheck(check(16));
    expect(hasPendingBlasts(combat)).toBe(false);
  });
  it("an unreadable Self-Destruct text is loud: one console warning naming #4343 and the creature, still no blast", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { spy, combat } = setup("<p>It explodes eventually.</p>");
    await applyDefeatIfReducedToZero(spy);
    expect(hasPendingBlasts(combat)).toBe(false);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("#4343"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/Self-Destruct/);
    collectDeathReactionOptions(combat, combat.combatants.find((c) => c.id === "spy"), { allowDefeated: true }); // the same creature and text again: still one line
    expect(warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("#4343"))).toHaveLength(1);
    warn.mockRestore();
  });
});

// #4348: the Juggernaut's damage type is read from the actor's power source flag before the blast is armed.
describe("#4348 Juggernaut Self-Destruct arms from the actor's power source", () => {
  beforeEach(() => installFoundryStubs());
  const html = JSON.parse(readFileSync(join(requirePf2eDataDir().packsDir, "pathfinder-npc-core", "engineer", "juggernaut.json"), "utf8")).items.find((i) => i.name === "Self-Destruct").system.description.value;
  function setup(flags) {
    const item = reactionItem("Self-Destruct");
    item.system.description = { value: html };
    const jug = dyingNpc({ id: "jug", items: [item], x: 500, y: 500 });
    jug.actor.flags = flags;
    const hero = pc({ x: 600, y: 500 });
    hero.actorId = "pc-actor";
    const goblin = npc({ id: "goblin", x: 9000, y: 9000 });
    const combat = makeCombat({ combatants: [hero, jug, goblin] });
    combat.turns = [hero, jug, goblin];
    combat.turn = 0;
    jug.parent = combat;
    return { jug, combat };
  }
  it.each(["cold", "fire", "Poison"])("power source %s: the pending blast holds the literal type, 30 ft, DC 33 and the reactor's next turn", async (v) => {
    const { jug, combat } = setup({ system: { powerSource: v } });
    await applyDefeatIfReducedToZero(jug);
    expect(hasPendingBlasts(combat)).toBe(true);
    expect(combat.flags.pendingBlasts[0]).toMatchObject({ reactorId: "jug", detonateAt: { round: 1, turn: 1 }, params: { damageType: v.toLowerCase(), distanceFeet: 30, dc: 33 } });
    expect("damageTypeFrom" in combat.flags.pendingBlasts[0].params).toBe(false);
  });
  it("no power-source flag (only the item's rules exist): no blast, and one #4343 line naming the flag, still one after a second look", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { jug, combat } = setup({});
    await applyDefeatIfReducedToZero(jug);
    expect(hasPendingBlasts(combat)).toBe(false);
    const lines = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("#4343"));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatch(/powerSource/);
    collectDeathReactionOptions(combat, combat.combatants.find((c) => c.id === "jug"), { allowDefeated: true });
    expect(lines()).toHaveLength(1);
    warn.mockRestore();
  });
  it("an invalid flag value does not arm", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { jug, combat } = setup({ system: { powerSource: "acid" } });
    await applyDefeatIfReducedToZero(jug);
    expect(hasPendingBlasts(combat)).toBe(false);
    vi.restoreAllMocks();
  });
});

// #4370: a delayed blast that kills the LAST foe at turn start must finish hitting everything in its emanation before the combat can end. The live failure (v0.134.747, 2 of 2): the foe's
// death re-checks the combat from the updateActor hook (autoResolveIfDecided); the blast's pending record is already gone, so the combat resolved and was deleted while the blast still
// had creatures to save and take damage, and the turn-start chain kept writing to the deleted combat.
describe("#4370 a blast that kills the last foe finishes before the combat can end", () => {
  beforeEach(() => installFoundryStubs());
  function setup() {
    const dragonItem = reactionItem("Self-Destruct");
    dragonItem.system.description = { value: SELF_DESTRUCT_HTML };
    const dragon = dyingNpc({ id: "dragon", items: [dragonItem], x: 500, y: 500 });
    const goblin = npc({ id: "goblin", x: 400, y: 500 }); // the LAST foe, in the blast, processed FIRST
    const hero = pc({ x: 600, y: 500 }); // party-side, in the blast, processed AFTER the last foe dies
    hero.actorId = "pc-actor";
    const combat = makeCombat({ combatants: [goblin, dragon, hero] });
    combat.turns = [goblin, dragon, hero];
    combat.turn = 0;
    dragon.parent = combat;
    globalThis.CONFIG = { ...(globalThis.CONFIG ?? {}), Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 20; } async evaluate() { return this; } async alter() { return this; } }] } };
    globalThis.game.messages ??= { contents: [] };
    const concurrent = [];
    for (const c of [goblin, hero]) c.actor.saves = { reflex: { roll: async () => ({ degreeOfSuccess: 1 }) } };
    goblin.actor.system.attributes.hp.max = 30;
    hero.actor.system.attributes.hp.max = 30;
    // The goblin dies of the blast; like the live updateActor hook, its death re-checks the combat at once (not awaited by the blast).
    const goblinDamage = goblin.actor.applyDamage;
    goblin.actor.applyDamage = async (args) => {
      await goblinDamage(args);
      goblin.isDefeated = true;
      concurrent.push(autoResolveIfDecided(combat, { anyGm: true }).catch((err) => `threw: ${err?.message}`));
    };
    return { dragon, goblin, hero, combat, concurrent };
  }
  it("the combat is not resolved while the blast runs: the party-side creature still takes the blast, and the combat is still in play", async () => {
    const { dragon, hero, combat, concurrent } = setup();
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 1;
    const stillThere = [];
    const heroDamage = hero.actor.applyDamage;
    hero.actor.applyDamage = async (args) => { stillThere.push(game.combats.has(combat.id)); return heroDamage(args); };
    expect(await detonateDuePendingBlasts(combat)).toBe(true);
    expect(hero.applyDamageCalls).toHaveLength(1);
    expect(stillThere).toEqual([true]);
    expect(await Promise.all(concurrent)).toEqual([null]); // the re-check during the blast resolved nothing
    expect(game.combats.has(combat.id)).toBe(true);
  });
  it("the hold ends with the detonation: the combat is resolvable again afterwards", async () => {
    const { dragon, combat } = setup();
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 1;
    await detonateDuePendingBlasts(combat);
    expect(resolvingCombatIds.has(combat.id)).toBe(false);
  });
  it("the hold ends even when the detonation throws", async () => {
    const { dragon, combat } = setup();
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 1;
    globalThis.ChatMessage = { create: async () => { throw new Error("boom"); } };
    await expect(detonateDuePendingBlasts(combat)).rejects.toThrow("boom");
    expect(resolvingCombatIds.has(combat.id)).toBe(false);
  });
  it("a resolution that already holds the combat keeps its hold: the detonation never releases it", async () => {
    const { dragon, combat } = setup();
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 1;
    resolvingCombatIds.add(combat.id); // another resolution is running
    expect(await detonateDuePendingBlasts(combat)).toBe(true);
    expect(resolvingCombatIds.has(combat.id)).toBe(true);
    resolvingCombatIds.delete(combat.id);
  });
  // Live v0.134.754 (3 of 3): the killed foe's own updateActor chain writes its corpse record on the TOKEN after the blast returned; the end had already deleted the token.
  it("a kill's detached hook chain finishes its token write before the detonation returns (the combat can only end after)", async () => {
    const { dragon, goblin, combat } = setup();
    await applyDefeatIfReducedToZero(dragon);
    combat.turn = 1;
    const scene = { tokens: new Set([goblin.token.id]) };
    scene.tokens.get = () => null;
    goblin.token.parent = scene;
    const writes = [];
    goblin.token.setFlag = async (_m, key) => { if (!scene.tokens.has(goblin.token.id)) throw new Error(`undefined id [${goblin.token.id}] does not exist in the EmbeddedCollection collection`); writes.push(key); };
    const gateOpen = Promise.resolve();
    const chain = trackHookChain(async () => { await gateOpen; await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); await writeCorpseRecord(goblin); });
    const goblinDamage = goblin.actor.applyDamage;
    goblin.actor.applyDamage = async (args) => { await goblinDamage(args); goblin.isDefeated = true; void chain(); }; // the hook fires and is not awaited by the damage path
    goblin.actor.system.attributes.hp.max = 30;
    goblin.getFlag = () => undefined;
    globalThis.game.time = { worldTime: 10 };
    await detonateDuePendingBlasts(combat);
    scene.tokens.delete(goblin.token.id); // the end's token deletion, right after the re-check
    expect(writes.length).toBe(1);
  });
});

