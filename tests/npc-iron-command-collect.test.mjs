// #4189 Task 2: collecting the NPC Iron Command option (the damaged creature itself, the damaging enemy within 15 ft), over the real pf2e 8.7.2 texts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { collectChampionOptions } from "../scripts/combat-leaves-3.mjs";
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

function installFoundryStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid" } };
  globalThis.ChatMessage = { create: async (d) => d, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    packs: { get: () => null },
  };
}

// Live shape: an actor with a Collection-like `items` (array with .contents), a Set of traits, flags AND getFlag.
function creature({ id, x = 0, y = 0, disposition, type = "npc", items = [], agentControlled = true, level = 5, hp = 30 }) {
  const flags = { agentControlled };
  const coll = Object.assign([...items], { contents: [...items], get: (i) => items.find((e) => e.id === i) });
  return {
    id, name: id, isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition },
    flags: { "pf2e-dungeon-crawl": flags },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`, type, level, items: coll, traits: new Set(),
      conditions: [], hasCondition: () => false,
      system: { details: { level: { value: level } }, attributes: { hp: { value: hp } } },
    },
  };
}

function makeCombat(combatants, flags = { dungeonSlot: 1 }) {
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null, scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; }, flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const OPTS = { allowNpc: true, includeSelf: true, trigger: "enemyDamagesAlly" };
// the reactor sits at x=0; the enemy `feet` away on the x axis (a 100 px cell is 5 ft)
const duel = (k, { feet = 15, enemyDisposition = 1, reactorOver = {}, item = live(packItem(k)) } = {}) => {
  const reactor = creature({ id: "boss", x: 0, disposition: -1, items: [item], ...reactorOver });
  const enemy = creature({ id: "hero", x: (feet / 5) * GRID, disposition: enemyDisposition, type: "character" });
  return { reactor, enemy, combat: makeCombat([enemy, reactor]) };
};
const collect = (s, o = {}) => collectChampionOptions(s.combat, s.enemy, s.reactor, { ...OPTS, ...o });

describe("#4189 collecting the NPC Iron Command", () => {
  beforeEach(installFoundryStubs);

  it("is offered at 15 ft and not at 20 ft", () => {
    const near = collect(duel("bheldis", { feet: 15 }));
    expect(near.map((o) => o.def.id)).toEqual(["iron-command-npc"]);
    expect(collect(duel("bheldis", { feet: 20 }))).toEqual([]);
  });
  it("each of the three real texts yields its own numbers on ctx.ironCommand", () => {
    expect(collect(duel("interrogator"))[0].ctx.ironCommand).toEqual({ dice: 2, extra: 1 });
    expect(collect(duel("bheldis"))[0].ctx.ironCommand).toEqual({ dice: 5, extra: 3 });
    expect(collect(duel("bhedlis"))[0].ctx.ironCommand).toEqual({ dice: 6, extra: 3 });
  });
  it("the reactor must be the damaged creature: an NPC Interrogator damaged as an ally (another creature is the target) gets no option", () => {
    const s = duel("interrogator");
    const victim = creature({ id: "minion", x: 0, y: 100, disposition: -1, type: "npc" });
    s.combat.combatants.push(victim);
    expect(collectChampionOptions(s.combat, s.enemy, victim, OPTS)).toEqual([]);
  });
  it("a non-hostile damager (same side as the reactor) is not offered", () => {
    expect(collect(duel("bheldis", { enemyDisposition: -1 }))).toEqual([]);
  });
  it("an unreadable text is never offered (a second damage enricher), nor is an unpinned one", () => {
    const item = live(packItem("bheldis"));
    item.system.description.value += " @Damage[1d6[mental]]";
    expect(collect(duel("bheldis", { item }))).toEqual([]);
  });
  it("a defeated reactor, a spent reaction and allowNpc false each offer nothing", () => {
    const dead = duel("bheldis");
    dead.reactor.isDefeated = true;
    expect(collect(dead)).toEqual([]);
    const spent = duel("bheldis");
    spent.combat.flags.reactionUsed = { boss: 1 };
    expect(collect(spent)).toEqual([]);
    expect(collect(duel("bheldis"), { allowNpc: false })).toEqual([]);
  });
  it("the champion's Iron Command on a character reactor is collected as before (no ironCommand numbers)", () => {
    const champItem = { type: "action", name: "Iron Command", system: { actionType: { value: "reaction" }, rules: [] } };
    const reactor = creature({ id: "champ", x: 0, disposition: 1, type: "character", items: [champItem] });
    const enemy = creature({ id: "orc", x: 100, disposition: -1, type: "npc", agentControlled: false });
    const combat = makeCombat([enemy, reactor]);
    const opts = collectChampionOptions(combat, enemy, reactor, { includeSelf: true, trigger: "enemyDamagesAlly" });
    expect(opts.map((o) => o.def.id)).toEqual(["iron-command"]);
    expect(opts[0].ctx.ironCommand).toBeUndefined();
  });
});
