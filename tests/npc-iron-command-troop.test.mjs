// #4305: Iron Command's 15 feet is measured from the NEAREST segment of a troop attacker (RAW: distance runs between the nearest squares of the two creatures; a troop occupies all its segments' squares), not from its main token.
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
const token = (id, [cx, cy]) => ({ id, uuid: `Token.${id}`, x: cx * GRID, y: cy * GRID, width: 1, height: 1, disposition: -1 });
/** The Interrogator (reactor, party side) at cell (0, 0) and a Skeleton Infantry troop: ONE combatant whose `token` is the main token and `tokens` all its segments (live shape: tokens repeats the main token). */
function scene(segmentCells) {
  const reactor = creature({ id: "boss", x: 0, y: 0, disposition: 1, items: [live(packItem("interrogator"))] });
  reactor.actor.type = "npc";
  const toks = segmentCells.map((c, i) => token(`seg${i}`, c));
  const troop = {
    id: "troop", name: "Skeleton Infantry", isDefeated: false, token: toks[0], tokens: [toks[0], ...toks],
    flags: { "pf2e-dungeon-crawl": { agentControlled: true } }, getFlag: (_m, k) => ({ agentControlled: true })[k],
    actor: { id: "troop-actor", type: "npc", level: 6, items: Object.assign([], { contents: [] }), traits: new Set(["troop"]), conditions: [], hasCondition: () => false, system: { traits: { value: ["troop"] }, details: { level: { value: 6 } }, attributes: { hp: { value: 120, thresholds: [{ hp: 80, segments: 3 }] } } } },
  };
  return { reactor, troop, combat: makeCombat([reactor, troop]) };
}
const collect = (s) => collectChampionOptions(s.combat, s.troop, s.reactor, OPTS).map((o) => o.def.id);

describe("Iron Command reach against a troop attacker (#4305)", () => {
  beforeEach(installFoundryStubs);
  // cell distance n = n * 5 ft (an orthogonal line: n squares between the reactor's square and the segment's)
  it("is offered when a NON-main segment is within 15 ft though the main token is 25 ft away", () => {
    expect(collect(scene([[5, 0], [3, 0], [6, 0], [5, 1]]))).toEqual(["iron-command-npc"]);
  });
  it("RAW counting: 15 ft is 3 squares apart (two empty squares between); three empty squares is 20 ft and is not in reach", () => {
    expect(collect(scene([[3, 0], [4, 0], [3, 1], [4, 1]]))).toEqual(["iron-command-npc"]); // nearest segment at 3 squares = 15 ft
    expect(collect(scene([[4, 0], [5, 0], [4, 1], [5, 1]]))).toEqual([]); // nearest at 4 squares = 20 ft
  });
  it("the main token being the nearest is unchanged", () => {
    expect(collect(scene([[3, 0], [6, 0], [7, 0], [8, 0]]))).toEqual(["iron-command-npc"]);
  });
  it("a one-token attacker (a troop with a single segment, or any other creature) measures from its own token", () => {
    const s = scene([[3, 0]]);
    s.troop.tokens = [s.troop.token];
    expect(collect(s)).toEqual(["iron-command-npc"]);
    const far = scene([[4, 0]]);
    far.troop.tokens = [far.troop.token];
    expect(collect(far)).toEqual([]);
  });
});

describe("a champion's own Iron Command against a troop attacker (#4305)", () => {
  beforeEach(installFoundryStubs);
  it("uses the nearest segment too (the self case's aura)", () => {
    const champItem = { type: "action", name: "Iron Command", system: { actionType: { value: "reaction" }, rules: [] } };
    for (const [cells, expected] of [[[[6, 0], [3, 0]], ["iron-command"]], [[[6, 0], [5, 0]], []]]) {
      const reactor = creature({ id: "champ", x: 0, y: 0, disposition: 1, type: "character", items: [champItem] });
      const s = scene(cells);
      s.combat.combatants[0] = reactor;
      const got = collectChampionOptions(s.combat, s.troop, reactor, OPTS).map((o) => o.def.id);
      expect(got.length).toBe(expected.length);
    }
  });
});

describe("Hurl Javelins!'s candidate keeps its placement note (#4305)", () => {
  it("buildNpcSelfCandidates copies the vocabulary entry's placementNote onto the chosen candidate", async () => {
    const { buildNpcSelfCandidates } = await import("../scripts/agent-candidates.mjs");
    const placementNote = { label: "Hurl Javelins!", why: "most foes caught", chosen: { centre: "F1", radiusFeet: 10, foes: 1, allies: 0, rows: [] }, others: [] };
    const vocabulary = [{ type: "npcSelf", family: "basicBurst", itemId: "i1", slug: "hurl-javelins", name: "Hurl Javelins!", cost: 2, targetId: "t1", traits: [], summary: "s", modeIndex: 0, placementNote }];
    const [candidate] = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "hurl-javelins", targetId: "t1" }] });
    expect(candidate.placementNote).toEqual(placementNote);
    const [bare] = buildNpcSelfCandidates({ npcSelfVocabulary: [{ ...vocabulary[0], placementNote: undefined }], picks: [{ type: "npcSelf", slug: "hurl-javelins", targetId: "t1" }] });
    expect("placementNote" in bare).toBe(false);
  });
});
