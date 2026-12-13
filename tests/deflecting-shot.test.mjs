import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectAllyAcBonusOptions, executeAcBonusReaction, attackReactionContext } from "../scripts/dungeon-combat.mjs";
import { reactionItemsFor, REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";
import { deflectingShotWeapon } from "../scripts/firearm-state.mjs";
import { liveWeapon } from "./helpers/firearm-fixture.mjs";

// #1880: Deflecting Shot (gunslinger 10; pf2e 8.7.2 feats/class/gunslinger/level-10). The feat item is the real
// compendium text; the weapons are live-shaped (tests/helpers/firearm-fixture.mjs, subitems for loaded rounds).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/gunslinger-triggered-feats-slice.json", import.meta.url), "utf8"));
const FEAT = SLICE.feats["deflecting-shot"];
const GRID = 100;

function install() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return d; }, getWhisperRecipients: () => [] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } } },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get: () => null },
    combats: { contents: [], get: () => null },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [] } },
    packs: { get: () => null },
    pf2e: { Modifier: class {} },
  };
}

function mk({ id, x, y = 1000, disposition, type = "character", items = [], weapons = [], agent = true, conditions = [] }) {
  const flags = { agentControlled: agent };
  const held = new Set(conditions);
  const actor = {
    id: `${id}-actor`, uuid: `Actor.${id}`, type, level: 10,
    items: [...items, ...weapons],
    itemTypes: { weapon: weapons },
    hasCondition: (s) => held.has(s),
    attributes: {},
    system: { details: { level: { value: 10 } }, actions: [], attributes: { hp: { value: 60 } }, movement: { speeds: { land: { value: 25 } } } },
  };
  Object.defineProperty(actor, "conditions", { get: () => [...held].map((slug) => ({ slug })) });
  const token = { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, update: vi.fn() };
  return { id, name: id, tokenId: `${id}-token`, isDefeated: false, token, actor, getFlag: (_m, k) => flags[k] };
}

function combatOf(list, extraFlags = {}) {
  const flags = { dungeonSlot: 1, ...extraFlags };
  return {
    id: "c1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...list], { get: (id) => list.find((c) => c.id === id) }),
    scene: { id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    flags,
  };
}

const msg = () => ({
  id: "m1",
  flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", dc: { value: 15 }, options: ["melee", "action:strike"] } } },
  rolls: [{ total: 16, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }],
});
const ctx = () => attackReactionContext(msg(), "success");

// the ally (target) at (10,10); the gunslinger at (12,10) is 10 ft away; the orc at (10,13)
const setup = ({ weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })], gunX = 1200, conditions = [], gunExtra = {} } = {}) => {
  const gun = mk({ id: "gun", x: gunX, disposition: 1, items: [structuredClone(FEAT)], weapons, conditions, ...gunExtra });
  const ally = mk({ id: "ally", x: 1000, disposition: 1, type: "character", agent: false });
  const orc = mk({ id: "orc", x: 1000, y: 1300, disposition: -1, type: "npc", agent: false });
  return { gun, ally, orc, combat: combatOf([orc, ally, gun]) };
};

describe("Deflecting Shot (#1880)", () => {
  beforeEach(install);

  it("is a registry row on its own trigger and the real item matches it", () => {
    expect(REACTION_TRIGGERS).toContain("allyTargetedByAttack");
    expect(FEAT.system.actionType.value).toBe("reaction");
    const { gun } = setup();
    const row = reactionItemsFor(gun.actor).find((f) => f.def.id === "deflecting-shot");
    expect(row.def).toMatchObject({ kind: "allyAcBonus", acBonus: 2, triggers: ["allyTargetedByAttack"] });
  });

  describe("deflectingShotWeapon: a wielded, loaded firearm or crossbow whose first range increment reaches the ally", () => {
    const actorOf = (weapons) => ({ items: weapons, itemTypes: { weapon: weapons } });
    it("flintlock pistol (increment 40 ft)", () => {
      const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
      expect(deflectingShotWeapon(actorOf([pistol]), 40)).toBe(pistol);
      expect(deflectingShotWeapon(actorOf([pistol]), 45)).toBeNull();
    });
    it("a crossbow counts, an empty or unwielded one does not", () => {
      const loaded = liveWeapon("crossbow", { handsHeld: 2, rounds: 1 });
      expect(deflectingShotWeapon(actorOf([loaded]), 120)).toBe(loaded);
      expect(deflectingShotWeapon(actorOf([liveWeapon("crossbow", { handsHeld: 2, rounds: 0 })]), 10)).toBeNull();
      expect(deflectingShotWeapon(actorOf([liveWeapon("crossbow", { carryType: "worn", rounds: 1 })]), 10)).toBeNull();
    });
    it("a jammed or broken firearm does not", () => {
      const jammed = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
      jammed.flags = { "pf2e-dungeon-crawl": { jammed: true } };
      expect(deflectingShotWeapon(actorOf([jammed]), 10)).toBeNull();
      expect(deflectingShotWeapon(actorOf([liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1, broken: true })]), 10)).toBeNull();
    });
    it("picks a weapon that reaches when the first does not", () => {
      const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
      const crossbow = liveWeapon("crossbow", { handsHeld: 2, rounds: 1 });
      expect(deflectingShotWeapon(actorOf([pistol, crossbow]), 100)).toBe(crossbow);
    });
  });

  it("is offered to an AI gunslinger for an ally hit within the first range increment", () => {
    const { gun, ally, orc, combat } = setup();
    const options = collectAllyAcBonusOptions(combat, orc, ally, ctx());
    expect(options).toHaveLength(1);
    expect(options[0].reactor).toBe(gun);
    expect(options[0].def.id).toBe("deflecting-shot");
    expect(options[0].def.policy(options[0].ctx)).toBe(true); // 16 vs 15 -> 17: a miss
    expect(options[0].def.policy({ ...options[0].ctx, rollTotal: 30 })).toBe(false);
  });

  it.each([
    ["the ally is past the first range increment", { gunX: 1900 }],
    ["no loaded firearm or crossbow", { weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] }],
    ["the gunslinger is Unconscious (cannot see the attacker)", { conditions: ["unconscious"] }],
    ["a human-controlled gunslinger", { gunExtra: { agent: false } }],
  ])("is not offered when %s", (_n, o) => {
    const { ally, orc, combat } = setup(o);
    expect(collectAllyAcBonusOptions(combat, orc, ally, ctx())).toHaveLength(0);
  });

  it("is not offered for the gunslinger's own attack roll, nor once the reaction is spent, nor when the attacker is unseen", () => {
    const { gun, ally, orc, combat } = setup();
    expect(collectAllyAcBonusOptions(combat, orc, gun, ctx())).toHaveLength(0); // the target itself uses its own reactions
    combat.flags.reactionUsed = { gun: 1 };
    expect(collectAllyAcBonusOptions(combat, orc, ally, ctx())).toHaveLength(0);
    const unseen = setup();
    unseen.combat.flags.detection = { orc: { gun: "hidden" } }; // stateFor(matrix, attackerId, reactorId): the gunslinger cannot see the orc
    expect(collectAllyAcBonusOptions(unseen.combat, unseen.orc, unseen.ally, ctx())).toHaveLength(0);
  });

  it("is not offered for an enemy of the attacker's side (an ally of the attacker never protects its victim)", () => {
    const { orc, combat } = setup();
    const orcMate = mk({ id: "mate", x: 1000, y: 1400, disposition: -1, type: "npc", agent: false });
    combat.combatants.push(orcMate);
    expect(collectAllyAcBonusOptions(combat, orc, orcMate, ctx())).toHaveLength(0);
  });

  it("executing: spends the reaction, records the miss for the paired damage roll, and never moves or fells anyone", async () => {
    const { gun, ally, orc, combat } = setup();
    const [chosen] = collectAllyAcBonusOptions(combat, orc, ally, ctx());
    const r = await executeAcBonusReaction(combat, chosen, orc, null, { attackMessageId: "m1" });
    expect(r.turnedToMiss).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ gun: 1 });
    expect(combat.flags.reactionAttackMisses.m1).toMatchObject({ reactorId: "gun", defId: "deflecting-shot" });
    expect(gun.token.update).not.toHaveBeenCalled();
    // spends no ammunition: the pistol keeps its round
    expect(gun.actor.itemTypes.weapon[0].subitems[0].quantity).toBe(1);
    expect(ChatMessage.calls[0].content).toContain("ally");
  });
});

describe("Deflecting Shot at the AI Strike seam (#1880)", () => {
  beforeEach(install);

  it("a monster's hit on an ally is turned into a miss by the gunslinger, through rollAndApplyStrike's own seam", async () => {
    const { __test__applyTargetedByAttackReactions } = await import("../scripts/dungeon-combat.mjs");
    const { gun, ally, orc, combat } = setup();
    const out = await __test__applyTargetedByAttackReactions(combat, orc, ally, msg(), "success");
    expect(out).not.toBe("success");
    expect(combat.flags.reactionUsed).toEqual({ gun: 1 });
  });

  it("leaves the hit alone when +2 would not matter, and never reacts twice in a round", async () => {
    const { __test__applyTargetedByAttackReactions } = await import("../scripts/dungeon-combat.mjs");
    const { ally, orc, combat } = setup();
    const big = msg();
    big.rolls[0].total = 30;
    expect(await __test__applyTargetedByAttackReactions(combat, orc, ally, big, "success")).toBe("success");
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});
