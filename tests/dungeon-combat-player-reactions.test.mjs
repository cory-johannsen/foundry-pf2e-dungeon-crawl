import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  isReactionActor,
  collectDefensiveReactionOptions,
  collectAllyProtectionOptions,
  resolveReactions,
  offerReactiveStrikesAgainst,
  requestPlayerReactionDecision,
  playerReactionRegistry,
  answerPlayerReactionPrompt,
  cancelPlayerReactionPrompts,
  cancelPlayerReactionPromptsForReactor,
} from "../scripts/dungeon-combat.mjs";
import { relayReactionPromptAnswer } from "../scripts/player-reactions.mjs";
const handleReactionPromptAnswer = (msg, senderId) =>
  relayReactionPromptAnswer(msg, senderId, {
    isGM: !!game.user?.isGM,
    getUser: (id) => game.users?.get?.(id),
    answer: answerPlayerReactionPrompt,
  });
import { playerReactionTimeoutMs } from "../scripts/player-reactions.mjs";

// ---- stubs (modelled on tests/dungeon-combat-npc-reactions.test.mjs) ----

function installStubs({ users = [], members = ["pc-actor"] } = {}) {
  let n = 0;
  globalThis.foundry = { utils: { randomID: () => `rid${++n}` } };
  globalThis.ChatMessage = { calls: [], create: async (d) => (ChatMessage.calls.push(d), { id: "m", ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true },
    users: Object.assign([...users], { activeGM: { isSelf: true } }),
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get: () => null },
    combats: { contents: [], get: () => null },
    settings: { get: (_m, key) => ({ dungeonRuns: {}, movementStepDelayMs: 0 })[key] },
    actors: { party: { members: members.map((id) => ({ id })) } },
  };
}

const owner = { id: "p1", active: true, isGM: false };

function combatant({ id, ai, shield = null, items = [], actorId = `${id}-actor`, owned = true, x = 0, y = 0, disposition = 1 }) {
  const flags = { agentControlled: ai };
  return {
    id,
    name: id,
    isDefeated: false,
    token: { id: `${id}-t`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, k) => flags[k],
    actor: {
      id: actorId,
      type: ai ? "npc" : "character",
      items,
      attributes: { shield },
      system: { actions: [], attributes: { hp: { value: 20 } } },
      testUserPermission: (u, lvl) => owned && lvl === "OWNER" && u.id === "p1",
    },
  };
}

const shieldItem = { type: "action", name: "Shield Block", system: { actionType: { value: "reaction" }, rules: [] } };
const SHIELD = { raised: true, broken: false, destroyed: false, hardness: 5, name: "Shield" };

function makeCombat(combatants) {
  const flags = {};
  return {
    id: "c1",
    round: 1,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "s1", grid: { size: 100, distance: 5 }, tokens: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => void (flags[k] = v),
    flags,
  };
}

describe("isReactionActor (#1386)", () => {
  beforeEach(() => installStubs({ users: [owner] }));
  it("an AI-controlled combatant is always a reaction actor", () => {
    expect(isReactionActor(combatant({ id: "m", ai: true }))).toBe(true);
  });
  it("a party combatant with a connected owner only with allowPlayers and an AI source", () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor" });
    expect(isReactionActor(pc)).toBe(false);
    expect(isReactionActor(pc, { allowPlayers: true })).toBe(true);
    expect(isReactionActor(pc, { allowPlayers: true, sourceIsAi: false })).toBe(false);
  });
  it("an offline-owner party combatant is false", () => {
    installStubs({ users: [{ ...owner, active: false }] });
    expect(isReactionActor(combatant({ id: "pc", ai: false, actorId: "pc-actor" }), { allowPlayers: true })).toBe(false);
  });
  it("a non-party non-agent combatant is false", () => {
    expect(isReactionActor(combatant({ id: "x", ai: false, actorId: "other" }), { allowPlayers: true })).toBe(false);
  });
});

describe("collectors with player reactors (#1386)", () => {
  beforeEach(() => installStubs({ users: [owner] }));
  const ctx = { incomingDamage: 10, damageTypes: ["slashing"] };

  it("Shield Block: included for an AI attacker with allowPlayers; excluded for a player attacker and when omitted", () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor", shield: SHIELD, items: [shieldItem] });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const pcAttacker = combatant({ id: "pc2", ai: false, actorId: "other" });
    const combat = makeCombat([pc, goblin, pcAttacker]);
    expect(collectDefensiveReactionOptions(combat, pc, goblin, "damageIncoming", { ...ctx, allowPlayers: true }).map((o) => o.def.id)).toEqual(["shield-block"]);
    expect(collectDefensiveReactionOptions(combat, pc, pcAttacker, "damageIncoming", { ...ctx, allowPlayers: true })).toEqual([]);
    expect(collectDefensiveReactionOptions(combat, pc, goblin, "damageIncoming", ctx)).toEqual([]);
  });
  it("allowPlayers does not leak into the option ctx", () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor", shield: SHIELD, items: [shieldItem] });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const [o] = collectDefensiveReactionOptions(makeCombat([pc, goblin]), pc, goblin, "damageIncoming", { ...ctx, allowPlayers: true });
    expect("allowPlayers" in o.ctx).toBe(false);
  });
  it("a player actor without the reaction item is never included", () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor", shield: SHIELD, items: [] });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    expect(collectDefensiveReactionOptions(makeCombat([pc, goblin]), pc, goblin, "damageIncoming", { ...ctx, allowPlayers: true })).toEqual([]);
  });
  it("an AI-controlled party actor behaves as today (no allowPlayers needed)", () => {
    const ally = combatant({ id: "ally", ai: true, actorId: "pc-actor", shield: SHIELD, items: [shieldItem] });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    expect(collectDefensiveReactionOptions(makeCombat([ally, goblin]), ally, goblin, "damageIncoming", ctx)).toHaveLength(1);
  });
  it("an offline owner is never offered a reaction", () => {
    installStubs({ users: [{ ...owner, active: false }] });
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor", shield: SHIELD, items: [shieldItem] });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    expect(collectDefensiveReactionOptions(makeCombat([pc, goblin]), pc, goblin, "damageIncoming", { ...ctx, allowPlayers: true })).toEqual([]);
  });
  it("ally-protection collector keeps player champions out unless allowPlayers", () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor" });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const combat = makeCombat([pc, goblin]);
    expect(collectAllyProtectionOptions(combat, goblin, pc)).toEqual([]);
  });
});

describe("resolveReactions with a player reactor (#1386)", () => {
  beforeEach(() => installStubs({ users: [owner] }));
  const def = { id: "shield-block", label: "Shield Block", priority: 1, policy: () => true };
  const setup = () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor" });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    return { pc, goblin, combat: makeCombat([pc, goblin]) };
  };

  it("routes a player reactor through the injected source and executes only on Use", async () => {
    const { pc, goblin, combat } = setup();
    const execute = vi.fn(async () => ({ ok: true }));
    const request = vi.fn(async ({ candidates }) => ({ choiceId: candidates[0].id, source: "player" }));
    const ran = await resolveReactions(combat, { trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: {} }] }, execute, {
      requestPlayerDecisionFor: (c, r, owners, args) => request(args),
      ownersFor: () => [owner],
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(ran).toHaveLength(1);
  });
  it("Decline and timeout never execute and leave the reaction unused", async () => {
    for (const source of ["declined", "timeout"]) {
      const { pc, goblin, combat } = setup();
      const execute = vi.fn();
      await resolveReactions(combat, { trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: {} }] }, execute, {
        requestPlayerDecisionFor: async () => ({ choiceId: null, source }),
        ownersFor: () => [owner],
      });
      expect(execute).not.toHaveBeenCalled();
      expect(combat.flags.reactionUsed).toBeUndefined();
    }
  });
  it("no owners: not prompted and never auto-reacts", async () => {
    const { pc, goblin, combat } = setup();
    const execute = vi.fn();
    const request = vi.fn();
    await resolveReactions(combat, { trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: {} }] }, execute, {
      requestPlayerDecisionFor: request,
      ownersFor: () => [],
    });
    expect(request).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it("re-checks the economy after a slow answer", async () => {
    const { pc, goblin, combat } = setup();
    const execute = vi.fn();
    await resolveReactions(combat, { trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: {} }] }, execute, {
      requestPlayerDecisionFor: async (_c, _r, _o, { candidates }) => {
        combat.flags.reactionUsed = { pc: 1 };
        return { choiceId: candidates[0].id, source: "player" };
      },
      ownersFor: () => [owner],
    });
    expect(execute).not.toHaveBeenCalled();
  });
  it("an AI reactor still takes the agent/policy path, never the player source", async () => {
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const guard = combatant({ id: "guard", ai: true });
    const combat = makeCombat([goblin, guard]);
    const execute = vi.fn(async () => ({}));
    const request = vi.fn();
    await resolveReactions(combat, { trigger: "damageIncoming", mover: goblin, options: [{ reactor: guard, def, ctx: {} }] }, execute, {
      requestPlayerDecisionFor: request,
    });
    expect(request).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("offerReactiveStrikesAgainst keeps players out by default (#1386)", () => {
  it("a manual check never prompts a player reactor", async () => {
    installStubs({ users: [owner] });
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor" });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const combat = makeCombat([pc, goblin]);
    combat.flags.dungeonSlot = 1;
    await offerReactiveStrikesAgainst(combat, goblin);
    expect(ChatMessage.calls).toEqual([]);
  });
});

describe("playerReactionTimeoutMs (#1386)", () => {
  it("defaults to 30 s, floors at 5 s, falls back on bad input", () => {
    expect(playerReactionTimeoutMs(30)).toBe(30000);
    expect(playerReactionTimeoutMs(1)).toBe(5000);
    expect(playerReactionTimeoutMs(60)).toBe(60000);
    expect(playerReactionTimeoutMs("abc")).toBe(30000);
    expect(playerReactionTimeoutMs(undefined)).toBe(30000);
    expect(playerReactionTimeoutMs(null)).toBe(30000);
  });
});

describe("requestPlayerReactionDecision (#1386)", () => {
  const gm = { id: "gm1" };
  let cards;
  beforeEach(() => {
    installStubs({ users: [owner] });
    cards = [];
    ChatMessage.getWhisperRecipients = () => [gm];
    ChatMessage.create = async (d) => {
      const card = { id: `card${cards.length}`, ...d, updates: [], update: async (u) => void card.updates.push(u) };
      cards.push(card);
      return card;
    };
    game.settings.get = (_m, k) => (k === "playerReactionTimeoutSeconds" ? 30 : undefined);
  });
  const rig = () => {
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor" });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const def = { id: "shield-block", label: "Shield Block", kind: "damageReduction", priority: 1, policy: () => true };
    const id = `reaction:shield-block:pc`;
    return {
      pc,
      combat: makeCombat([pc, goblin]),
      args: { candidates: [{ id, summary: "x" }, { id: "decline", summary: "d" }], trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: { incomingDamage: 9, shieldName: "Shield", shieldHardness: 5 } }] },
      id,
    };
  };

  it("posts one card to the owners and the GMs with the prompt flag, and resolves Use", async () => {
    const { pc, combat, args, id } = rig();
    const p = requestPlayerReactionDecision(combat, pc, [owner], args);
    await vi.waitFor(() => expect(cards).toHaveLength(1));
    const flag = cards[0].flags["pf2e-dungeon-crawl"].reactionPrompt;
    expect(cards[0].whisper.sort()).toEqual(["gm1", "p1"]);
    expect(flag).toMatchObject({ combatId: "c1", reactorId: "pc", ownerIds: ["p1"] });
    expect(cards[0].content).toContain('data-pf2edc-prompt-choice="decline"');
    expect(playerReactionRegistry.answer(flag.promptId, id, owner)).toBe(true);
    await expect(p).resolves.toMatchObject({ choiceId: id, source: "player" });
    expect(cards[0].updates.at(-1).flags["pf2e-dungeon-crawl"].reactionPrompt.resolved).toBe(true);
    expect(cards[0].updates.at(-1).content).not.toContain("<button");
    expect(cards).toHaveLength(1);
  });
  it("times out as a decline and edits the card to the timed-out state", async () => {
    vi.useFakeTimers();
    try {
      const { pc, combat, args } = rig();
      const p = requestPlayerReactionDecision(combat, pc, [owner], args);
      await vi.advanceTimersByTimeAsync(30000);
      await expect(p).resolves.toEqual({ choiceId: null, source: "timeout" });
      expect(cards[0].updates.at(-1).content).toContain("ReactionPromptTimedOut");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a ChatMessage.create rejection resolves a decline without throwing and leaves nothing pending", async () => {
    const { pc, combat, args } = rig();
    ChatMessage.create = async () => {
      throw new Error("no card");
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(requestPlayerReactionDecision(combat, pc, [owner], args)).resolves.toEqual({ choiceId: null, source: "declined" });
    expect(spy.mock.calls[0][0]).toContain("#1386");
    spy.mockRestore();
    expect(playerReactionRegistry.cancelWhere((p) => p.combatId === "c1")).toBe(0);
  });
  it("an AI strideEnd with allowPlayers reaches the player card path for a Reactive Strike", async () => {
    // collector -> dispatcher -> card: the move's AI source prompts the owner
    const reactive = { type: "action", name: "Reactive Strike", system: { actionType: { value: "reaction" }, rules: [] } };
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor", items: [reactive], x: 100 });
    pc.actor.system.actions = [{ type: "strike", ready: true, slug: "sword", label: "Sword", traits: [], item: { slug: "sword", isRanged: false, system: { attackEffects: { value: [] } } }, variants: [] }];
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const combat = makeCombat([pc, goblin]);
    combat.flags.dungeonSlot = 1;
    game.combats.contents.push(combat);
    const p = offerReactiveStrikesAgainst(combat, goblin, { trigger: "strideEnd", allowPlayers: true });
    await vi.waitFor(() => expect(cards).toHaveLength(1));
    const flag = cards[0].flags["pf2e-dungeon-crawl"].reactionPrompt;
    playerReactionRegistry.answer(flag.promptId, null, owner);
    await p;
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("answering, relay and cleanup (#1386)", () => {
  const gmUser = { id: "gm1", isGM: true };
  const other = { id: "p2", isGM: false };
  const open = (over = {}) =>
    playerReactionRegistry.open({ combatId: "c1", reactorId: "pc", ownerIds: ["p1"], optionIds: ["o1"], timeoutMs: 60000, ...over });
  beforeEach(() => {
    installStubs({ users: [owner] });
    game.user = { id: "gm1", isGM: true };
    game.users.get = (id) => ({ p1: owner, p2: other, gm1: gmUser })[id];
  });

  it("accepts the owner and a GM, rejects another player and an unknown id, and is idempotent", async () => {
    const a = open();
    expect(answerPlayerReactionPrompt(a.promptId, "o1", other)).toBe(false);
    expect(answerPlayerReactionPrompt("nope", "o1", owner)).toBe(false);
    expect(answerPlayerReactionPrompt(a.promptId, "o1", owner)).toBe(true);
    expect(answerPlayerReactionPrompt(a.promptId, "o1", gmUser)).toBe(false);
    await expect(a.promise).resolves.toMatchObject({ choiceId: "o1", source: "player" });
    const b = open();
    expect(answerPlayerReactionPrompt(b.promptId, null, gmUser)).toBe(true);
    await expect(b.promise).resolves.toMatchObject({ choiceId: null, source: "declined" });
  });
  it("a socket answer uses the authenticated sender: a forged userId is dropped, a non-owner sender rejected", () => {
    const a = open();
    expect(handleReactionPromptAnswer({ promptId: a.promptId, choiceId: "o1", userId: "p1" }, "p2")).toBe(false);
    expect(handleReactionPromptAnswer({ promptId: a.promptId, choiceId: "o1", userId: "p2" }, "p2")).toBe(false);
    expect(handleReactionPromptAnswer({ promptId: a.promptId, choiceId: "o1" }, undefined)).toBe(false);
    expect(playerReactionRegistry.get(a.promptId)).not.toBeNull();
    expect(handleReactionPromptAnswer({ promptId: a.promptId, choiceId: "o1", userId: "p1" }, "p1")).toBe(true);
  });
  it("the relay handler ignores messages on a non-GM client", () => {
    const a = open();
    game.user = { id: "p1", isGM: false };
    expect(handleReactionPromptAnswer({ promptId: a.promptId, choiceId: "o1" }, "p1")).toBe(false);
    expect(playerReactionRegistry.get(a.promptId)).not.toBeNull();
    playerReactionRegistry.cancel(a.promptId);
  });
  it("cancelPlayerReactionPrompts resolves only that combat's prompts as cancelled", async () => {
    const a = open();
    const b = open({ combatId: "c2" });
    expect(cancelPlayerReactionPrompts("c1")).toBe(1);
    await expect(a.promise).resolves.toEqual({ choiceId: null, source: "cancelled" });
    expect(playerReactionRegistry.get(b.promptId)).not.toBeNull();
    playerReactionRegistry.cancel(b.promptId);
  });
  it("a defeated reactor cancels only its own prompt", async () => {
    const a = open();
    const b = open({ reactorId: "other" });
    expect(cancelPlayerReactionPromptsForReactor("c1", "pc")).toBe(1);
    await expect(a.promise).resolves.toMatchObject({ source: "cancelled" });
    expect(playerReactionRegistry.get(b.promptId)).not.toBeNull();
    playerReactionRegistry.cancel(b.promptId);
  });
  it("an answer after the combat ended is a no-op", () => {
    const a = open();
    cancelPlayerReactionPrompts("c1");
    expect(answerPlayerReactionPrompt(a.promptId, "o1", owner)).toBe(false);
  });
  it("a cancelled prompt closes its card and the dispatcher skips the reaction", async () => {
    const cards = [];
    ChatMessage.create = async (d) => {
      const card = { ...d, updates: [], update: async (u) => void card.updates.push(u) };
      cards.push(card);
      return card;
    };
    game.settings.get = () => 30;
    const pc = combatant({ id: "pc", ai: false, actorId: "pc-actor" });
    const goblin = combatant({ id: "gob", ai: true, disposition: -1 });
    const combat = makeCombat([pc, goblin]);
    const def = { id: "shield-block", label: "Shield Block", kind: "damageReduction", priority: 1, policy: () => true };
    const execute = vi.fn();
    const p = resolveReactions(combat, { trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: {} }] }, execute, {
      ownersFor: () => [owner],
    });
    await vi.waitFor(() => expect(cards).toHaveLength(1));
    cancelPlayerReactionPrompts("c1");
    await p;
    expect(execute).not.toHaveBeenCalled();
    expect(cards[0].updates.at(-1).content).toContain("ReactionPromptCancelled");
  });
});

// ---- ratchet ----------------------------------------------------------
//
// Audit of every collector call site (#1386). "await" = an async path the AI
// action awaits, trigger source is an AI action: allowPlayers: true.
// "sync" / "player source" = never passes allowPlayers.
//
//  collectStrikeReactionOptions
//    walkWithMoveReactions (AI Stride/NPC movement)      await  -> true
//    resolveStrikeReactions <- offerReactiveStrikesAgainst
//       strideEnd (AI Stride x2)                           await  -> true
//       manual (module.mjs GM check), rangedAttack
//         (createChatMessage hook)                         hook/GM -> false
//    handleTokenMoveForReactions (player move)           player source -> false
//  collectDefensiveReactionOptions
//    resolveShieldBlockForHit (AI strike damage, x2)      await  -> true
//    resolvePlayerShieldBlock / handleAttackRollForReactions
//       (player attacker; createChatMessage)              player source -> false
//    applyTargetedByAttackReactions (AC bonus inline)     left false (plan: AC-bonus
//       reactions on an incoming attack are not prompted; #963 interception owns them)
//    reaction-intercept.mjs, check-roll-install.mjs,
//       spell-intercept.mjs (preCreate* hooks)            sync   -> false
//  collectOtherTriggeredOptions
//    applyOtherTriggeredReactions (AI strike)             await  -> true
//    handleAttackRollForOtherReactions (player attacker)  player source -> false
//  collectAllyProtectionOptions
//    resolveAllyProtection from the AI strike flows (x2)  await  -> true
//    resolveAllyProtection from the player-damage flow
//       and reaction-intercept.mjs                        false
//  collectDeathReactionOptions / collectOtherDeathReactionOptions /
//  collectSaveReactionOptions / collectConditionReactionOptions
//    no AI-origin awaitable trigger source for a player reactor; NPC-ability
//    registry rows. Not widened                           false
//
// The list below is every `allowPlayers: true` literal in the scanned files,
// keyed by its enclosing function. A new one fails this test on purpose.
const SCANNED = [
  "scripts/dungeon-combat.mjs",
  "scripts/combat-leaves-4.mjs", // #2388: collectCoordinatedChargeOptions moved here
  "scripts/combat-base-reactions.mjs", // #2728 PR 3: applyOtherTriggeredReactions and resolveShieldBlockForHit moved here
  "scripts/combat-spell-executors.mjs", // #2728 PR 5: one ally-protection site (rollAndApplyStrikeAtVariantMarked) moved here
  "scripts/combat-strike-reactions.mjs", // #2728 PR 6: walkWithMoveReactions moved here
  "scripts/combat-death-and-movement.mjs", // #2728 PR 7: two of the three stride-end sites moved here
  "scripts/combat-strike-executors.mjs", // #2728 PR 8: two of the three ally-protection sites moved here
  "scripts/combat-npc-abilities.mjs", // #2728 PR 9: the Nightwave stride-end site moved here
  "scripts/check-roll-install.mjs",
  "scripts/spell-intercept.mjs",
  ...readdirSync("scripts").filter((f) => /^reaction-intercept.*\.mjs$/.test(f)).map((f) => `scripts/${f}`),
];
const EXPECTED_SITES = [
  "scripts/combat-base-reactions.mjs :: applyOtherTriggeredReactions",
  "scripts/combat-base-reactions.mjs :: resolveShieldBlockForHit",
  "scripts/combat-strike-reactions.mjs :: walkWithMoveReactions", // #2728 PR 6: moved from dungeon-combat.mjs
  "scripts/combat-death-and-movement.mjs :: <stride-end>", // #2728 PR 7: moved from dungeon-combat.mjs
  "scripts/combat-death-and-movement.mjs :: <stride-end>", // #2728 PR 7: moved from dungeon-combat.mjs
  "scripts/combat-npc-abilities.mjs :: <stride-end>", // #1880: Nightwave Springing Reload's Leap (AI-origin, awaited); #2728 PR 9 moved it here from dungeon-combat.mjs
  "scripts/combat-strike-executors.mjs :: <ally-protection>", // #2728 PR 8: moved from dungeon-combat.mjs
  "scripts/combat-strike-executors.mjs :: <ally-protection>", // #2728 PR 8: moved from dungeon-combat.mjs
  "scripts/combat-spell-executors.mjs :: <ally-protection>", // #1718: executeTwoUnarmedStrikes' combined damage (AI-origin, awaited); one of the three sites, rollAndApplyStrikeAtVariantMarked's, moved here in #2728 PR 5
  "scripts/combat-leaves-4.mjs :: collectCoordinatedChargeOptions", // #1859: raised after an AI user's own sequence resolves (AI-origin, awaited); #2388 moved it
].sort();

function siteList() {
  const sites = [];
  for (const file of SCANNED) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!/allowPlayers:\s*true/.test(line)) return;
      let label;
      if (/trigger:\s*"strideEnd"/.test(line)) label = "<stride-end>";
      else if (/resolveAllyProtection\(/.test(line)) label = "<ally-protection>";
      else {
        for (let j = i; j >= 0; j--) {
          const m = lines[j].match(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/);
          if (m) {
            label = m[1];
            break;
          }
        }
      }
      sites.push(`${file} :: ${label}`);
    });
  }
  return sites.sort();
}

describe("allowPlayers ratchet (#1386)", () => {
  it("only the audited awaitable AI-origin sites pass allowPlayers: true", () => {
    expect(siteList()).toEqual(EXPECTED_SITES);
  });
  it("no synchronous hook module mentions allowPlayers at all", () => {
    for (const f of SCANNED.filter((f) => f !== "scripts/dungeon-combat.mjs" && f !== "scripts/combat-leaves-4.mjs" && f !== "scripts/combat-base-reactions.mjs" && f !== "scripts/combat-spell-executors.mjs" && f !== "scripts/combat-strike-reactions.mjs" && f !== "scripts/combat-death-and-movement.mjs" && f !== "scripts/combat-strike-executors.mjs" && f !== "scripts/combat-npc-abilities.mjs")) {
      expect(readFileSync(f, "utf8")).not.toMatch(/allowPlayers/);
    }
  });
});
