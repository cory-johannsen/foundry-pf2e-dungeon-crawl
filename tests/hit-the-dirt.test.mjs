import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectDefensiveReactionOptions, executeAcBonusReaction, attackReactionContext } from "../scripts/dungeon-combat.mjs";
import { reactionItemsFor } from "../scripts/npc-reactions.mjs";

// #1880: Hit the Dirt! (pf2e 8.7.2 feats/class/gunslinger/level-1). The item is the real compendium text
// (tests/fixtures/gunslinger-triggered-feats-slice.json); the live shape of a character feat is a `feat` item with
// actionType reaction, which is what isReactionActionItem accepts.
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/gunslinger-triggered-feats-slice.json", import.meta.url), "utf8"));
const DIRT = SLICE.feats["hit-the-dirt"];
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

function mk({ id, x, y = 1000, disposition, type = "npc", items = [], speed = 30, conditions = [], agent = true, updateFails = false }) {
  const flags = { agentControlled: agent };
  const held = new Set(conditions);
  const actor = {
    id: `${id}-actor`,
    uuid: `Actor.${id}`,
    type,
    level: 3,
    items,
    conditions: [],
    hasCondition: (s) => held.has(s),
    attributes: {},
    system: { details: { level: { value: 3 } }, actions: [], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: speed } } } },
    increaseCondition: vi.fn(async (s) => { held.add(s); }),
  };
  Object.defineProperty(actor, "conditions", { get: () => [...held].map((slug) => ({ slug })) });
  const token = {
    id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition,
    update: vi.fn(async (d) => { if (updateFails) throw new Error("blocked"); Object.assign(token, d); }),
  };
  return { id, name: id, tokenId: `${id}-token`, isDefeated: false, token, actor, getFlag: (_m, k) => flags[k] };
}

function combatOf(list) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "c1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...list], { get: (id) => list.find((c) => c.id === id) }),
    scene: { id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    flags,
  };
  return combat;
}

const attackMessage = ({ options = ["ranged", "action:strike", "self:action:slug:strike"], action = "strike" } = {}) => ({
  id: "m1",
  flags: { pf2e: { context: { type: "attack-roll", action, outcome: "success", dc: { value: 15 }, options } } },
  rolls: [{ total: 16, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }],
});

const ctxFor = (msg = attackMessage()) => attackReactionContext(msg, "success");
const setup = (o = {}) => {
  const gun = mk({ id: "gun", x: 1000, disposition: 1, type: "character", items: [structuredClone(DIRT)], ...o });
  const orc = mk({ id: "orc", x: 1400, disposition: -1, agent: false });
  return { gun, orc, combat: combatOf([orc, gun]) };
};

describe("Hit the Dirt! (#1880)", () => {
  beforeEach(install);

  it("the real feat item is a reaction the registry recognises", () => {
    expect(DIRT.system.actionType.value).toBe("reaction");
    const { gun } = setup();
    expect(reactionItemsFor(gun.actor).map((f) => f.def.id)).toContain("hit-the-dirt");
  });

  it("attackReactionContext tells a Strike from a spell attack", () => {
    expect(ctxFor().isStrike).toBe(true);
    // live spell attack options (read 14.371): item:ranged, action:cast-a-spell, no plain "ranged" and no action:strike
    const spell = attackMessage({ options: ["action:cast-a-spell", "item:ranged", "item:type:spell"], action: "cast-a-spell" });
    expect(ctxFor(spell).isStrike).toBe(false);
    expect(ctxFor(spell).isPhysicalRanged).toBe(false);
  });

  it("is offered against a ranged Strike, with the Leap cell planned away from the attacker", () => {
    const { gun, orc, combat } = setup();
    const options = collectDefensiveReactionOptions(combat, gun, orc, "targetedByAttack", ctxFor());
    expect(options).toHaveLength(1);
    expect(options[0].def.id).toBe("hit-the-dirt");
    expect(options[0].ctx.leapCell).toEqual({ gx: 7, gy: 10 });
    expect(options[0].def.policy(options[0].ctx)).toBe(true); // 16 vs 15 -> 17: a miss
  });

  it("is not offered against a melee Strike or a spell attack", () => {
    const { gun, orc, combat } = setup();
    const melee = attackMessage({ options: ["melee", "action:strike"] });
    expect(collectDefensiveReactionOptions(combat, gun, orc, "targetedByAttack", ctxFor(melee))).toHaveLength(0);
    const spell = attackMessage({ options: ["action:cast-a-spell", "item:ranged"], action: "cast-a-spell" });
    expect(collectDefensiveReactionOptions(combat, gun, orc, "targetedByAttack", ctxFor(spell))).toHaveLength(0);
  });

  it("policy says no without a Leap cell (Speed under 15, immobilized, boxed in) or when the bonus would not matter", () => {
    const slow = setup({ speed: 10 });
    const [o] = collectDefensiveReactionOptions(slow.combat, slow.gun, slow.orc, "targetedByAttack", ctxFor());
    expect(o.ctx.leapCell ?? null).toBeNull();
    expect(o.def.policy(o.ctx)).toBe(false);
    const stuck = setup({ conditions: ["immobilized"] });
    const [s] = collectDefensiveReactionOptions(stuck.combat, stuck.gun, stuck.orc, "targetedByAttack", ctxFor());
    expect(s.def.policy(s.ctx)).toBe(false);
    const fine = setup();
    const [f] = collectDefensiveReactionOptions(fine.combat, fine.gun, fine.orc, "targetedByAttack", { ...ctxFor(), rollTotal: 30 });
    expect(f.def.policy(f.ctx)).toBe(false);
  });

  it("executing: spends the reaction, Leaps to the cell, lands Prone, and the hit becomes a miss", async () => {
    const { gun, orc, combat } = setup();
    const [chosen] = collectDefensiveReactionOptions(combat, gun, orc, "targetedByAttack", ctxFor());
    const r = await executeAcBonusReaction(combat, chosen, orc, null, { attackMessageId: "m1" });
    expect(r.turnedToMiss).toBe(true);
    expect([gun.token.x / GRID, gun.token.y / GRID]).toEqual([7, 10]);
    expect(gun.token.update).toHaveBeenCalledWith({ x: 700, y: 1000 }, { pf2edcScripted: true });
    expect(gun.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(combat.flags.reactionUsed).toEqual({ gun: 1 });
    expect(combat.flags.reactionAttackMisses.m1.defId).toBe("hit-the-dirt");
  });

  it("a failed Leap still lands Prone (the text says regardless), and an already Prone reactor is not knocked down twice", async () => {
    const failing = setup({ updateFails: true });
    const [c1] = collectDefensiveReactionOptions(failing.combat, failing.gun, failing.orc, "targetedByAttack", ctxFor());
    await executeAcBonusReaction(failing.combat, c1, failing.orc, null, {});
    expect(failing.gun.token.x).toBe(1000);
    expect(failing.gun.actor.increaseCondition).toHaveBeenCalledWith("prone");
    const down = setup({ conditions: ["prone"] });
    const [c2] = collectDefensiveReactionOptions(down.combat, down.gun, down.orc, "targetedByAttack", ctxFor());
    await executeAcBonusReaction(down.combat, c2, down.orc, null, {});
    expect(down.gun.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("Nimble Dodge style acBonus rows do not Leap or fall Prone", async () => {
    const { orc } = setup();
    const thief = mk({ id: "thief", x: 1000, disposition: 1, type: "character", items: [{ type: "feat", name: "Nimble Dodge", system: { actionType: { value: "reaction" }, rules: [] } }] });
    const combat = combatOf([orc, thief]);
    const [chosen] = collectDefensiveReactionOptions(combat, thief, orc, "targetedByAttack", ctxFor());
    await executeAcBonusReaction(combat, chosen, orc, null, {});
    expect(thief.token.update).not.toHaveBeenCalled();
    expect(thief.actor.increaseCondition).not.toHaveBeenCalled();
  });
});

describe("Hit the Dirt! and the pre-roll intercept (#1880)", () => {
  it("the pre-roll AC-bonus intercept never picks it (it Leaps, so it waits for the result)", async () => {
    const { acBonusIntercept } = await import("../scripts/check-roll-intercept.mjs");
    install();
    const { gun, orc, combat } = setup();
    globalThis.game.combats = { contents: [combat] };
    const commit = vi.fn();
    const intercept = acBonusIntercept({
      getCombat: () => combat,
      collectOptions: (c, t, a, base) => collectDefensiveReactionOptions(c, t, a, "targetedByAttack", base),
      commit,
    });
    const out = await intercept({}, { type: "attack-roll", dc: { slug: "ac", value: 15 }, target: { token: { id: gun.token.id } }, token: { id: orc.token.id }, options: ["ranged", "action:strike"], action: "strike" });
    expect(out).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });
});
