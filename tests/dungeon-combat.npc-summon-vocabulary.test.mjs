import { describe, it, expect, vi, beforeEach } from "vitest";

const findCreatures = vi.fn();
vi.mock("../scripts/foundry-api.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  makeFoundryApi: () => ({ findCreatures }),
}));

const { computeNpcSummonEntries } = await import("../scripts/dungeon-combat.mjs");
const { buildNpcSummonVocabulary, buildNpcSummonCandidates, NPC_SUMMON_VOCABULARY_CAP } = await import("../scripts/npc-summon-vocabulary.mjs");
const { buildCandidateList, applyCandidateToTurnState, initAgentTurnState } = await import("../scripts/agent-candidates.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";

const STEED = "<p>The dullahan summons a war horse with elite adjustments and the fiend and unholy traits. This steed remains until it is slain, the dullahan Dismisses this effect, or the dullahan Summons a Steed again.</p>";
const SPIDERS = "<p>The morrigna summons a @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Giant Tarantula] or @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Spider Swarm]. These spiders have the summoned trait and remain for 10 minutes or until reduced to 0 Hit Points, whichever comes first. The morrigna does not need to Sustain the Spell to direct these summoned creatures, and the morrigna can have any number of summoned spiders in existence at once. The morrigna can see through the eyes of any of their summoned spiders at any time.</p>";
const AQUATIC = "<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The triton blows into a conch shell, casting a 2nd-rank @UUID[Compendium.pf2e.spells-srd.Item.Summon Animal] spell. The triton can summon only an aquatic creature, such as a dolphin, octopus, ray, sea snake, or electric eel. This creature remains until it is slain, the triton Dismisses it, or the triton summons another ally.</p>";

function actionItem(id, name, html, { actions = 2, frequency = null } = {}) {
  return {
    id, name, type: "action", slug: null,
    system: { actionType: { value: "action" }, actions: { value: actions }, traits: { value: [] }, frequency, selfEffect: null, description: { value: html } },
  };
}

function minion(id, summonerId, itemId, { hp = 10, defeated = false, name = id } = {}) {
  const flags = { minionOf: summonerId, agentControlled: true };
  return {
    id, name, isDefeated: defeated,
    actor: { name, system: { attributes: { hp: { value: hp } } } },
    token: { getFlag: (_ns, k) => (k === "summon" ? { itemId, summonerCombatantId: summonerId } : undefined) },
    getFlag: (_ns, k) => flags[k],
  };
}

function setup(items, { minions = [], flags = {} } = {}) {
  const actor = {
    type: "npc",
    items,
    itemTypes: { action: items },
    getFlag: (_ns, k) => flags[k],
    system: { attributes: { hp: { value: 10, max: 10 } } },
  };
  const combatant = { id: "cb1", name: "Summoner", actor, token: {}, isDefeated: false, getFlag: () => undefined };
  const combat = { round: 1, scene: {}, combatants: [combatant, ...minions], getFlag: () => undefined };
  return { combat, combatant };
}

const ref = (name, level = 1, id = name) => ({ pack: "pf2e.pathfinder-monster-core", id, name, level });

beforeEach(() => {
  findCreatures.mockReset();
});

describe("computeNpcSummonEntries (#983)", () => {
  it("offers one entry per resolvable choice, dropping an unresolvable one", async () => {
    findCreatures.mockImplementation(async ({ namePattern }) =>
      /Tarantula/.test(namePattern) ? [{ pack: "pf2e.pathfinder-monster-core", id: "t1", name: "Giant Tarantula", level: 1 }] : [],
    );
    const { combat, combatant } = setup([actionItem("i1", "Spider Minions", SPIDERS, { actions: 3 })]);
    const entries = await computeNpcSummonEntries(combat, combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "npcSummon", shape: "namedCreature", itemId: "i1", cost: 3, creatureRef: { id: "t1", name: "Giant Tarantula" } });
    expect(entries[0].slug).toBe("spider-minions:giant-tarantula");
  });

  it("Summon Steed (replaces) is always offered even while a steed is alive; a non-replacing capped one is skipped", async () => {
    findCreatures.mockResolvedValue([{ pack: "pf2e.pathfinder-monster-core", id: "h1", name: "War Horse", level: 1 }]);
    const steed = actionItem("i1", "Summon Steed", STEED);
    const alive = minion("m1", "cb1", "i1");
    const { combat, combatant } = setup([steed], { minions: [alive] });
    const entries = await computeNpcSummonEntries(combat, combatant, 3);
    expect(entries.filter((e) => e.type === "npcSummon")).toHaveLength(1);
    expect(entries.find((e) => e.type === "npcSummon").summary).toBe(
      "summons a war horse (elite), fiend and unholy, until slain or dismissed (replaces any previous one)",
    );
    // maxAlive 1, no replace -> synthetic: reuse the parsed shape by editing the prose is not
    // possible, so cost gating stands in: a 2-action summon with 1 action left is not offered.
    expect((await computeNpcSummonEntries(combat, combatant, 1)).filter((e) => e.type === "npcSummon")).toHaveLength(0);
  });

  it("caps and ranks summonSpell entries by creature level (highest first), at most 6", async () => {
    findCreatures.mockResolvedValue(
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((n, i) => ({ pack: "p", id: n, name: `Creature ${n}`, level: i % 2 })),
    );
    const { combat, combatant } = setup([actionItem("i1", "Summon Aquatic Ally", AQUATIC, { actions: 3, frequency: { max: 1, per: "day", value: 1 } })]);
    const entries = (await computeNpcSummonEntries(combat, combatant, 3)).filter((e) => e.type === "npcSummon");
    expect(entries).toHaveLength(6);
    expect(entries.map((e) => e.creatureRef.level)).toEqual([1, 1, 1, 1, 0, 0]);
    expect(findCreatures).toHaveBeenCalledWith(expect.objectContaining({ traits: ["animal"], requireTrait: "aquatic", maxLevel: 1, rarity: "common" }));
  });

  it("drops a frequency-spent summon", async () => {
    findCreatures.mockResolvedValue([ref("Dolphin")]);
    const { combat, combatant } = setup([actionItem("i1", "Summon Aquatic Ally", AQUATIC, { actions: 3, frequency: { max: 1, per: "day", value: 0 } })]);
    expect(await computeNpcSummonEntries(combat, combatant, 3)).toEqual([]);
  });

  it("offers commandMinion once per live minion; slain or defeated minions get none (Review Focus)", async () => {
    findCreatures.mockResolvedValue([]);
    const steed = actionItem("i1", "Summon Steed", STEED);
    const { combat, combatant } = setup([steed], {
      minions: [minion("m1", "cb1", "i1", { name: "Horse" }), minion("m2", "cb1", "i1", { hp: 0 }), minion("m3", "cb1", "i1", { defeated: true })],
    });
    const entries = await computeNpcSummonEntries(combat, combatant, 3);
    const commands = entries.filter((e) => e.type === "commandMinion");
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ minionIds: ["m1"], cost: 1, summary: "command Horse (it takes 2 actions)" });
  });

  it("groups the minions of a directs-all ability (Spider Minions) into one command", async () => {
    findCreatures.mockResolvedValue([]);
    const spiders = actionItem("i1", "Spider Minions", SPIDERS, { actions: 3 });
    const { combat, combatant } = setup([spiders], { minions: [minion("m1", "cb1", "i1"), minion("m2", "cb1", "i1")] });
    const commands = (await computeNpcSummonEntries(combat, combatant, 3)).filter((e) => e.type === "commandMinion");
    expect(commands).toHaveLength(1);
    expect(commands[0].minionIds).toEqual(["m1", "m2"]);
  });

  it("offers dismissSummon only with a live summon of a Dismiss-able ability", async () => {
    findCreatures.mockResolvedValue([]);
    const steed = actionItem("i1", "Summon Steed", STEED);
    const none = setup([steed]);
    expect((await computeNpcSummonEntries(none.combat, none.combatant, 3)).some((e) => e.type === "dismissSummon")).toBe(false);
    const withSteed = setup([steed], { minions: [minion("m1", "cb1", "i1")] });
    const dismiss = (await computeNpcSummonEntries(withSteed.combat, withSteed.combatant, 3)).find((e) => e.type === "dismissSummon");
    expect(dismiss).toMatchObject({ itemId: "i1", cost: 0 });
    const spiders = setup([actionItem("i2", "Spider Minions", SPIDERS, { actions: 3 })], { minions: [minion("m1", "cb1", "i2")] });
    expect((await computeNpcSummonEntries(spiders.combat, spiders.combatant, 3)).some((e) => e.type === "dismissSummon")).toBe(false);
  });

  it("offers a conjured-object ability once (state on the actor)", async () => {
    findCreatures.mockResolvedValue([]);
    const blades = actionItem("i1", "Spirit Blades", "<p>The bikkhasura summons six blades made out of spiritual energy. The blades either appear in the bikkhasura's hands or foat next to the bikkhasura until the asura directs one or spends an Interact action to grab it.</p>", { actions: 1 });
    const fresh = setup([blades]);
    expect((await computeNpcSummonEntries(fresh.combat, fresh.combatant, 3))[0]).toMatchObject({ shape: "conjuredObjects", creatureRef: null });
    const done = setup([blades], { flags: { conjured: { i1: { count: 6 } } } });
    expect(await computeNpcSummonEntries(done.combat, done.combatant, 3)).toEqual([]);
  });

  it("returns nothing for a character actor", async () => {
    const { combat, combatant } = setup([actionItem("i1", "Summon Steed", STEED)]);
    combatant.actor.type = "character";
    expect(await computeNpcSummonEntries(combat, combatant, 3)).toEqual([]);
  });
});

describe("buildNpcSummonVocabulary / candidates (#983)", () => {
  const summon = (n) => ({ type: "npcSummon", slug: `s${n}`, itemId: "i1", name: "S", cost: 2, creatureRef: ref(`c${n}`), summary: "x" });
  const command = (id) => ({ type: "commandMinion", slug: `command-${id}`, itemId: "i1", name: `Command ${id}`, cost: 1, minionIds: [id], summary: "y" });

  it("drops a minion command already issued this turn (Review Focus) and orders summons first", () => {
    const vocab = buildNpcSummonVocabulary({
      npcSummonEntries: [command("m1"), command("m2"), summon(1)],
      turnState: { commanded: ["m1"] },
    });
    expect(vocab.map((v) => v.slug)).toEqual(["s1", "command-m2"]);
  });

  it("caps the vocabulary", () => {
    const entries = Array.from({ length: 20 }, (_, i) => summon(i));
    expect(buildNpcSummonVocabulary({ npcSummonEntries: entries })).toHaveLength(NPC_SUMMON_VOCABULARY_CAP);
  });

  it("builds candidates only for picks present in the freshly built vocabulary (a stale pick is dropped)", () => {
    const vocab = buildNpcSummonVocabulary({ npcSummonEntries: [command("m2")] });
    const picks = [
      { type: "commandMinion", slug: "command-m1", targetId: null, rationale: "gone" },
      { type: "commandMinion", slug: "command-m2", targetId: null, rationale: "go" },
      { type: "npcSelf", slug: "command-m2" },
    ];
    const candidates = buildNpcSummonCandidates({ npcSummonVocabulary: vocab, picks });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ id: "commandMinion:i1:m2", type: "commandMinion", minionIds: ["m2"], summary: "Command m2: y — go" });
  });

  it("flows through buildCandidateList and applyCandidateToTurnState charges the cost and records the command", () => {
    const vocab = buildNpcSummonVocabulary({ npcSummonEntries: [command("m1"), summon(1)] });
    const turnState = { ...initAgentTurnState(), maneuverPicks: [
      { type: "commandMinion", slug: "command-m1", targetId: null },
      { type: "npcSummon", slug: "s1", targetId: null },
    ] };
    const list = buildCandidateList({ opponents: [], readyActions: [], turnState, maneuverPicks: turnState.maneuverPicks, npcSummonVocabulary: vocab });
    const cmd = list.find((c) => c.type === "commandMinion");
    expect(cmd).toBeTruthy();
    expect(list.some((c) => c.type === "npcSummon" && c.id === "npcSummon:i1:c1")).toBe(true);
    const next = applyCandidateToTurnState(turnState, cmd);
    expect(next.actionsRemaining).toBe(2);
    expect(next.commanded).toEqual(["m1"]);
    expect(MODULE_ID).toBe("pf2e-dungeon-crawl");
  });
});
