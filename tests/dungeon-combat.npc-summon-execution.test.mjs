import { describe, it, expect, vi, beforeEach } from "vitest";

const spawnCreatures = vi.fn();
vi.mock("../scripts/foundry-api.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  makeFoundryApi: () => ({ spawnCreatures, findCreatures: vi.fn().mockResolvedValue([]) }),
}));

const {
  executeNpcSummonCandidate,
  executeCommandMinionCandidate,
  executeDismissSummonCandidate,
  playMinionCommand,
} = await import("../scripts/dungeon-combat.mjs");

const STEED = "<p>The dullahan summons a war horse with elite adjustments and the fiend and unholy traits. This steed remains until it is slain, the dullahan Dismisses this effect, or the dullahan Summons a Steed again.</p>";
const SPIDERS = "<p>The morrigna summons a @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Giant Tarantula] or @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Spider Swarm]. These spiders have the summoned trait and remain for 10 minutes or until reduced to 0 Hit Points, whichever comes first. The morrigna does not need to Sustain the Spell to direct these summoned creatures, and the morrigna can have any number of summoned spiders in existence at once.</p>";
const AQUATIC = "<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The triton blows into a conch shell, casting a 2nd-rank @UUID[Compendium.pf2e.spells-srd.Item.Summon Animal] spell. The triton can summon only an aquatic creature, such as a dolphin, octopus, ray, sea snake, or electric eel. This creature remains until it is slain, the triton Dismisses it, or the triton summons another ally.</p>";
const BLADES = "<p><strong>Frequency</strong> once per hour</p><hr /><p><strong>Effect</strong> The bikkhasura summons six blades made out of spiritual energy. The blades either appear in the bikkhasura's hands or foat next to the bikkhasura until the asura directs one or spends an Interact action to grab it.</p>";

function actionItem(id, name, html, { actions = 2, frequency = null } = {}) {
  return {
    id, name, type: "action", slug: null,
    toMessage: vi.fn(),
    update: vi.fn(),
    system: { actionType: { value: "action" }, actions: { value: actions }, traits: { value: [] }, frequency, selfEffect: null, description: { value: html } },
  };
}

function minion(id, summonerId, itemId, { hp = 10, tokenId = `t-${id}`, actorId = `a-${id}` } = {}) {
  const flags = { minionOf: summonerId, agentControlled: true };
  return {
    id, name: id, isDefeated: false, tokenId, actorId,
    actor: { id: actorId, name: id, system: { attributes: { hp: { value: hp } } } },
    token: { id: tokenId, getFlag: (_ns, k) => (k === "summon" ? { itemId, summonerCombatantId: summonerId } : undefined) },
    getFlag: (_ns, k) => flags[k],
  };
}

let created;
let deletedCombatants;
let deletedTokens;
let deletedActors;
let actorUpdates;

function setup(items, { minions = [], flags = {} } = {}) {
  const actor = {
    id: "sa", uuid: "Actor.sa", type: "npc", items, itemTypes: { action: items },
    getFlag: (_ns, k) => flags[k],
    setFlag: vi.fn(async (_ns, k, v) => { flags[k] = v; }),
    system: { attributes: { hp: { value: 10, max: 10 } } },
  };
  const combatant = { id: "cb1", name: "Summoner", actor, token: { disposition: -1 }, isDefeated: false, initiative: 15, getFlag: () => undefined };
  const combat = {
    id: "c1", round: 1,
    scene: {
      id: "s1", grid: { size: 100, distance: 5 },
      tokens: { get: () => ({}) },
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedTokens.push(...ids)),
    },
    combatants: [combatant, ...minions],
    getFlag: () => undefined,
    createEmbeddedDocuments: vi.fn(async (_t, data) => { created.push(...data); return [{ id: "cbNew" }]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => deletedCombatants.push(...ids)),
  };
  return { combat, combatant, actor };
}

const ref = { pack: "pf2e.pathfinder-monster-core", id: "h1", name: "War Horse", level: 1 };

beforeEach(() => {
  created = [];
  deletedCombatants = [];
  deletedTokens = [];
  deletedActors = [];
  actorUpdates = [];
  spawnCreatures.mockReset();
  spawnCreatures.mockResolvedValue([{ name: "War Horse", actorId: "newActor", tokenId: "newToken" }]);
  const summonActor = {
    system: { traits: { value: ["animal"] }, attributes: { hp: { max: 40 } } },
    items: [
      { id: "coin", type: "treasure", name: "Gold Pieces", system: { stackGroup: "coins" } },
      { id: "hoof", type: "melee", name: "Hoof", system: {} },
    ],
    update: vi.fn(async (u) => actorUpdates.push(u)),
    deleteEmbeddedDocuments: vi.fn(),
    delete: vi.fn(async () => deletedActors.push("newActor")),
  };
  globalThis.game = {
    time: { worldTime: 1000 },
    actors: { get: (id) => (id === "newActor" ? summonActor : null) },
    packs: { get: () => ({ getDocument: async () => ({ items: [{ type: "melee", name: "Hoof" }] }) }) },
  };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(), getWhisperRecipients: () => [] };
  globalThis.game.__summonActor = summonActor;
});

describe("npcSummon execution (#983)", () => {
  it("summons the creature as a minion combatant, applies elite and traits, strips loot, announces, spends a frequency use", async () => {
    const item = actionItem("i1", "Summon Steed", STEED);
    const { combat, combatant } = setup([item]);
    const result = await executeNpcSummonCandidate(combat, combatant, { shape: "namedCreature", itemId: "i1", creatureRef: ref });
    expect(result).toMatchObject({ performed: true, text: "summoned a War Horse", attacks: 0 });
    expect(spawnCreatures).toHaveBeenCalledWith(
      [{ pack: ref.pack, id: "h1" }],
      expect.objectContaining({ nearActorId: "sa", disposition: -1, extraFlags: { "pf2e-dungeon-crawl": { summon: expect.objectContaining({ itemId: "i1", summonerCombatantId: "cb1", expiresAtWorldTime: null, persistsUntil: "untilSlainDismissedReplaced" }) } } }),
    );
    expect(created[0]).toMatchObject({ tokenId: "newToken", flags: { "pf2e-dungeon-crawl": { minionOf: "cb1", agentControlled: true } } });
    const summonActor = globalThis.game.__summonActor;
    expect(actorUpdates[0]).toEqual({ "system.traits.value": ["animal", "summoned", "fiend", "unholy"], "system.attributes.adjustment": "elite" });
    expect(summonActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["coin"]);
    expect(item.toMessage).toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith({ content: expect.stringContaining("summons a <strong>War Horse</strong>") });
  });

  it("sets an expiry from the ability's duration (Spider Minions: 10 minutes of game time)", async () => {
    const { combat, combatant } = setup([actionItem("i1", "Spider Minions", SPIDERS, { actions: 3 })]);
    await executeNpcSummonCandidate(combat, combatant, { shape: "namedCreature", itemId: "i1", creatureRef: { ...ref, name: "Giant Tarantula" } });
    const record = spawnCreatures.mock.calls[0][1].extraFlags["pf2e-dungeon-crawl"].summon;
    expect(record).toMatchObject({ expiresAtWorldTime: 1600, persistsUntil: "duration", createdAtWorldTime: 1000 });
  });

  it("replaces the summoner's existing summon of this item, including one past its slain threshold but not yet cleaned up (Review Focus)", async () => {
    const stale = minion("old1", "cb1", "i1", { hp: 0 });
    const other = minion("other", "cb1", "i2");
    const { combat, combatant } = setup([actionItem("i1", "Summon Steed", STEED)], { minions: [stale, other] });
    await executeNpcSummonCandidate(combat, combatant, { shape: "namedCreature", itemId: "i1", creatureRef: ref });
    expect(deletedCombatants).toEqual(["old1"]);
    expect(deletedTokens).toEqual(["t-old1"]);
  });

  it("rolls back (deletes the token and actor, spends nothing) when combatant creation fails", async () => {
    const item = actionItem("i1", "Summon Steed", STEED, {});
    const { combat, combatant } = setup([item]);
    combat.createEmbeddedDocuments = vi.fn().mockRejectedValue(new Error("no seat"));
    const result = await executeNpcSummonCandidate(combat, combatant, { shape: "namedCreature", itemId: "i1", creatureRef: ref });
    expect(result).toEqual({ performed: false });
    expect(deletedTokens).toContain("newToken");
    expect(deletedActors).toContain("newActor");
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });

  it("returns performed:false when nothing could be spawned", async () => {
    spawnCreatures.mockResolvedValue([]);
    const { combat, combatant } = setup([actionItem("i1", "Summon Steed", STEED)]);
    expect(await executeNpcSummonCandidate(combat, combatant, { shape: "namedCreature", itemId: "i1", creatureRef: ref })).toEqual({ performed: false });
  });

  it("casts the chosen summonSpell creature with no spell slot consumed, spending only the frequency use", async () => {
    const item = actionItem("i1", "Summon Aquatic Ally", AQUATIC, { actions: 3, frequency: { max: 1, per: "day", value: 1 } });
    const { combat, combatant } = setup([item]);
    const result = await executeNpcSummonCandidate(combat, combatant, { shape: "summonSpell", itemId: "i1", creatureRef: { ...ref, name: "Dolphin" } });
    expect(result.performed).toBe(true);
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    // summonSpell has no adjustment of its own: only the summoned trait is added.
    expect(actorUpdates[0]).toEqual({ "system.traits.value": ["animal", "summoned"] });
  });

  it("refuses a frequency-spent or stale ability", async () => {
    const spent = actionItem("i1", "Summon Aquatic Ally", AQUATIC, { actions: 3, frequency: { max: 1, per: "day", value: 0 } });
    const { combat, combatant } = setup([spent]);
    expect(await executeNpcSummonCandidate(combat, combatant, { shape: "summonSpell", itemId: "i1", creatureRef: ref })).toEqual({ performed: false });
    expect(await executeNpcSummonCandidate(combat, combatant, { shape: "summonSpell", itemId: "gone", creatureRef: ref })).toEqual({ performed: false });
  });

  it("records the conjured objects from the reviewed definition and reports the dispel rule", async () => {
    const item = actionItem("i1", "Spirit Blades", BLADES, { actions: 1, frequency: { max: 1, per: "PT1H", value: 1 } });
    const flags = {};
    const { combat, combatant, actor } = setup([item], { flags });
    const result = await executeNpcSummonCandidate(combat, combatant, { shape: "conjuredObjects", itemId: "i1", creatureRef: null });
    expect(result).toMatchObject({ performed: true, text: "conjured 6 spirit blades" });
    expect(actor.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "conjured", { i1: expect.objectContaining({ count: 6, dispelDC: 42, counteractRank: 10 }) });
    expect(result.gmNote).toContain("DC 42");
    expect(spawnCreatures).not.toHaveBeenCalled();
  });
});

describe("dismissSummon execution (#983)", () => {
  it("removes the summoner's summons of that ability", async () => {
    const { combat, combatant } = setup([actionItem("i1", "Summon Steed", STEED)], { minions: [minion("m1", "cb1", "i1")] });
    const result = await executeDismissSummonCandidate(combat, combatant, { itemId: "i1" });
    expect(result).toMatchObject({ performed: true, text: "dismissed m1" });
    expect(deletedCombatants).toEqual(["m1"]);
  });

  it("is a no-op with nothing to dismiss", async () => {
    const { combat, combatant } = setup([actionItem("i1", "Summon Steed", STEED)]);
    expect(await executeDismissSummonCandidate(combat, combatant, { itemId: "i1" })).toEqual({ performed: false });
  });
});

describe("commandMinion execution (#983)", () => {

  it("a minion far from its foe strides, then strikes once adjacent: a two-action turn", async () => {
    const m = minion("m1", "cb1", "i1");
    const { combat } = setup([], { minions: [m] });
    // The real nearestOpponent reads token positions: a foe 4 squares away.
    const enemy = { id: "foe", name: "foe", isDefeated: false, actor: { system: { attributes: { hp: { value: 5 } } } }, token: { x: 400, y: 0, width: 1, height: 1, disposition: 1 }, getFlag: () => undefined };
    m.token = { ...m.token, x: 0, y: 0, width: 1, height: 1, disposition: -1 };
    combat.combatants = [m, enemy];
    // Out of reach until the Stride lands it adjacent.
    const strike = vi.fn(async () => (enemy.token.x <= 100 ? { hit: true } : null));
    const moveAndAdvance = vi.fn(async () => { enemy.token.x = 100; });
    const result = await playMinionCommand(combat, m, { move: moveAndAdvance, strike });
    expect(moveAndAdvance).toHaveBeenCalledTimes(1);
    expect(strike).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ strikes: 1, moves: 1 });
  });

  it("executeCommandMinionCandidate commands only live minions that belong to this summoner (a slain one makes it stale)", async () => {
    const live = minion("m1", "cb1", "i1");
    const slain = minion("m2", "cb1", "i1", { hp: 0 });
    const foreign = minion("m3", "cbOther", "i1");
    const { combat, combatant } = setup([], { minions: [live, slain, foreign] });
    const deps = { move: vi.fn(), strike: vi.fn(), strikeAt: vi.fn() };
    const none = await executeCommandMinionCandidate(combat, combatant, { minionIds: ["m2", "m3", "gone"] }, deps);
    expect(none).toEqual({ performed: false });
    const ok = await executeCommandMinionCandidate(combat, combatant, { minionIds: ["m1", "m2"] }, deps);
    expect(ok.performed).toBe(true);
    expect(ok.text).toBe("commanded: m1 held position");
  });

  it("a minion's own action set never includes summoning, cost spells or spells: it only strikes and strides", async () => {
    const m = minion("m1", "cb1", "i1");
    m.token = { ...m.token, x: 0, y: 0, width: 1, height: 1, disposition: -1 };
    const enemy = { id: "foe", name: "foe", isDefeated: false, actor: { system: { attributes: { hp: { value: 5 } } } }, token: { x: 100, y: 0, width: 1, height: 1, disposition: 1 }, getFlag: () => undefined };
    const { combat } = setup([], { minions: [m] });
    combat.combatants = [m, enemy];
    const strike = vi.fn().mockResolvedValue({ hit: true });
    const strikeAt = vi.fn().mockResolvedValue({ hit: true });
    m.actor.system.actions = [{ type: "strike", ready: true, slug: "hoof" }];
    const result = await playMinionCommand(combat, m, { move: vi.fn(), strike, strikeAt });
    expect(result.strikes).toBe(2);
    // the second Strike takes the multiple attack penalty (variant index 1)
    expect(strikeAt).toHaveBeenCalledWith(combat, m, enemy, "hoof", 1);
  });
});
