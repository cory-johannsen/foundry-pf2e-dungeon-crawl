import { describe, it, expect } from "vitest";
import { handleManualStrikeDamage } from "../scripts/dungeon-combat.mjs";

function installFoundryStubs() {
  globalThis.foundry = {
    audio: { AudioHelper: { play: () => ({ catch: () => {} }) } },
  };
  globalThis.game = {
    user: { isGM: true },
    actors: { party: { members: [{ id: "party-actor-1" }] } },
    combats: { contents: [] },
    messages: { contents: [] },
  };
}

// #976: a real CheckRoll's d20 Die term shape, as read live off a stored
// attack-roll message.
function d20Roll(face) {
  return { dice: [{ faces: 20, results: [{ result: face, active: true }] }] };
}

// #976: the manual Strike's own attack-roll message, which
// handleManualStrikeDamage reads the natural d20 face from (the damage
// message carries none). Matches makeMessage's default speaker/target.
function makeAttackMessage({
  natural = 20,
  outcome = "criticalSuccess",
  attackerTokenId = "attacker-token",
  targetTokenUuid = "Scene.scene1.Token.target-token",
  originUuid = undefined,
} = {}) {
  return {
    flags: {
      pf2e: {
        context: { type: "attack-roll", outcome, target: { token: targetTokenUuid } },
        ...(originUuid ? { origin: { uuid: originUuid } } : {}),
      },
    },
    speaker: { scene: "scene1", token: attackerTokenId },
    rolls: [d20Roll(natural)],
  };
}

function makeAttackerCombatant({
  id = "attacker1",
  tokenId = "attacker-token",
  actorId = "party-actor-1",
  agentControlled = false,
  hasPlayerOwner = true,
  isDefeated = false,
} = {}) {
  const flags = { agentControlled };
  return {
    id,
    tokenId,
    isDefeated,
    getFlag: (_moduleId, key) => flags[key],
    actor: { id: actorId, hasPlayerOwner },
  };
}

function makeTargetCombatant({
  id = "target1",
  tokenId = "target-token",
  hp = 10,
} = {}) {
  const applyDamageCalls = [];
  return {
    id,
    tokenId,
    isDefeated: false,
    token: { id: tokenId },
    actor: {
      type: "npc",
      applyDamage: async (args) => {
        applyDamageCalls.push(args);
      },
      increaseCondition: async () => {},
      system: { attributes: { hp: { value: hp } } },
    },
    applyDamageCalls,
  };
}

function makeCombat({ combatants = [], sceneId = "scene1" } = {}) {
  const flags = { dungeonSlot: 1 };
  return {
    combatants,
    scene: { id: sceneId },
    getFlag: (_moduleId, key) => flags[key],
  };
}

function makeMessage({
  type = "damage-roll",
  sceneId = "scene1",
  attackerTokenId = "attacker-token",
  targetTokenUuid = "Scene.scene1.Token.target-token",
  outcome = "success",
  appliedDamage = undefined,
  roll = { total: 7 },
  options = ["item:type:weapon"],
  item = null,
} = {}) {
  const updateCalls = [];
  return {
    flags: {
      pf2e: {
        context: { type, target: { token: targetTokenUuid }, outcome, options },
        appliedDamage,
      },
    },
    speaker: { scene: sceneId, token: attackerTokenId },
    rolls: [roll],
    // PF2e's own `ChatMessagePF2e#item` getter, resolving straight to the
    // live weapon Item off the attacker's actor via the message's stored
    // origin flag -- not a stale clone, so a fumble-deck weapon-damage
    // directive mutates the attacker's real weapon. `handleManualStrikeDamage`
    // has no live `strike` action object of its own (unlike
    // `rollAndApplyStrike`, which rolled the Strike itself), so this is the
    // only source it has for #92's card-draw inputs.
    item,
    update: async (changes) => updateCalls.push(changes),
    updateCalls,
  };
}

// A real weapon Item's shape needed by drawCriticalCardForStrike/
// drawAndApplyCriticalCard -- `isRanged`, `system.damage.damageType`
// (hitDeckCategory/soundContext), `system.category` (isUnarmed check), and
// `system.hp` (a fumble's weapon-HP-damage directive, #60).
function makeWeaponItem({
  damageType = "slashing",
  isRanged = false,
  category = "martial",
  hp,
} = {}) {
  const updateCalls = [];
  return {
    name: "Test Weapon",
    isRanged,
    system: {
      category,
      damage: { damageType },
      ...(hp ? { hp } : {}),
    },
    update: async (data) => updateCalls.push(data),
    updateCalls,
  };
}

// Real fixture content pulled directly from the live pf2e.criticaldeck pack
// (see tests/dungeon-critical-deck.test.mjs's own HIT_DECK_1/FUMBLE_DECK_14
// for the same source) -- single-category matches per card so
// `pickSubentry`'s randomness never makes these tests flaky.
const HIT_DECK_1 =
  '<section class="critical-deck"><h1>Crunch</h1><blockquote><p><strong>Crit Effect:</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 3}.</p></blockquote><p><code>Bludgeoning</code></p><h1>Forearm Piercing</h1><blockquote><p><strong>Crit Effect:</strong> The target drops one weapon it\'s holding (chosen randomly by the GM).</p></blockquote><p><code>Piercing</code></p><h1>Surprise Opening</h1><blockquote><p><strong>Crit Effect:</strong> You gain 1 action that you can use before the end of your turn to use an attack action against the target.</p></blockquote><p><code>Slashing</code></p><h1>Allergic reaction</h1><blockquote><p>The target takes @Damage[1d8[poison]] damage.</p></blockquote><p><code>Bomb or Spell</code></p></section>';

const FUMBLE_DECK_14 =
  '<section class="fumble-deck"><h1>Notched</h1><blockquote><p>Your weapon takes @Damage[1d6] damage, ignoring Hardness.</p></blockquote><p><code>Melee</code></p><h1>Notched Fingers</h1><blockquote><p>You take @Damage[1d4[bleed]].</p></blockquote><p><code>Ranged</code></p><h1>Hit the Wall</h1><blockquote><p>You are @UUID[Compendium.pf2e.conditionitems.Item.Fatigued].</p></blockquote><p><code>Unarmed</code></p><h1>Electrical Feedback</h1><blockquote><p>You take @Damage[2d6[electricity]] damage.</p></blockquote><p><code>Spell</code></p></section>';

function makeDoc(name, html) {
  return { name, pages: [{ text: { content: html } }] };
}

// Layered on top of installFoundryStubs() -- adds the critical-deck pack,
// ChatMessage, i18n and Roll stubs #92's new card-draw path needs, matching
// tests/dungeon-critical-deck.test.mjs's own installFoundryStubs convention.
function installCriticalDeckStubs({ docs }) {
  globalThis.foundry.utils = { escapeHTML: (s) => s };
  globalThis.ChatMessage = {
    create: async (data) => {
      ChatMessage.calls.push(data);
    },
    calls: [],
  };
  globalThis.game.i18n = { format: (key) => key };
  globalThis.game.packs = {
    get: (id) =>
      id === "pf2e.criticaldeck"
        ? { getDocuments: async () => docs }
        : undefined,
  };
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      this.total = 3;
      return this;
    }
  };
}

describe("handleManualStrikeDamage", () => {
  // #3154 (refs #3135): an unlinked attacker's damage roll (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "scene1", actor: "party-actor-1", token: null, alias: "pc" }], [{ scene: "scene1", actor: "party-actor-1" }]])("applies damage for a manual strike whose speaker has no token (%j)", async (speaker) => {
    installFoundryStubs();
    const combat = makeCombat({ combatants: [makeAttackerCombatant(), makeTargetCombatant()] });
    game.combats.contents.push(combat);
    const message = makeMessage();
    message.speaker = speaker;
    await handleManualStrikeDamage(message);
    expect(combat.combatants.find((c) => c.id !== "attacker1").applyDamageCalls).toHaveLength(1);
  });
  it("applies nothing when the speaker's token matches no combatant, the speaker has no actor, or two combatants hold the actor", async () => {
    for (const [speaker, twin] of [[{ scene: "scene1", actor: "party-actor-1", token: "elsewhere" }, false], [{ scene: "scene1", actor: null, token: null }, false], [{ scene: "scene1", actor: "party-actor-1" }, true]]) {
      installFoundryStubs();
      const combatants = [makeAttackerCombatant(), makeTargetCombatant()];
      if (twin) combatants.push(makeAttackerCombatant({ id: "attacker2", tokenId: "attacker-token-2" }));
      const combat = makeCombat({ combatants });
      game.combats.contents.push(combat);
      const message = makeMessage();
      message.speaker = speaker;
      await handleManualStrikeDamage(message);
      expect(combatants[1].applyDamageCalls).toHaveLength(0);
    }
  });

  it("applies damage to the roll's own stored target for a human party member's manual strike", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    const message = makeMessage();
    await handleManualStrikeDamage(message);

    expect(target.applyDamageCalls).toHaveLength(1);
    expect(target.applyDamageCalls[0]).toMatchObject({
      damage: { total: 7 },
      token: target.token,
      outcome: "success",
    });
    expect(message.updateCalls).toEqual([
      { "flags.pf2e.appliedDamage": { uuid: target.actor.uuid } },
    ]);
  });

  it("ignores a damage-roll message with no weapon/melee item-type tag (e.g. a spell)", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(
      makeMessage({ options: ["item:type:spell"] }),
    );

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  it("marks the target defeated via toggleDefeated (#152: the real Dead-condition path, not a hand-rolled update)", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant({ hp: 0 });
    let toggleDefeatedCalls = 0;
    target.toggleDefeated = async () => {
      toggleDefeatedCalls += 1;
    };
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(makeMessage());

    expect(toggleDefeatedCalls).toBe(1);
  });

  it("ignores a message that isn't a damage-roll", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(makeMessage({ type: "attack-roll" }));

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  it("ignores a message already carrying appliedDamage (defensive double-apply guard)", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(
      makeMessage({ appliedDamage: { uuid: "Actor.someone" } }),
    );

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  it("ignores a combat this module doesn't own", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = {
      combatants: [attacker, target],
      scene: { id: "scene1" },
      getFlag: () => undefined,
    };
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(makeMessage());

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  it("skips an agent-controlled combatant's strike (already applied by rollAndApplyStrike)", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant({ agentControlled: true });
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(makeMessage());

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  it("skips a non-party NPC attacker (already applied by rollAndApplyStrike)", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant({
      actorId: "npc-actor-1",
      hasPlayerOwner: false,
    });
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(makeMessage());

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  it("does nothing when not the GM client", async () => {
    installFoundryStubs();
    game.user.isGM = false;
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    await handleManualStrikeDamage(makeMessage());

    expect(target.applyDamageCalls).toHaveLength(0);
  });

  // #92: a player's own manual Strike went through this hook without ever
  // drawing a Critical Hit/Fumble Deck card on crit/fumble, unlike an
  // AI-controlled combatant's Strike (rollAndApplyStrike's own
  // drawCriticalCardForStrike call).
  it("draws a Critical Hit Deck card and posts it to chat on a player's own critical-success Strike (#92)", async () => {
    installFoundryStubs();
    installCriticalDeckStubs({
      docs: [makeDoc("Critical Hit Deck #1", HIT_DECK_1)],
    });
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);
    const weaponItem = makeWeaponItem({ damageType: "bludgeoning" });
    game.messages.contents.push(makeAttackMessage({ natural: 20 }));

    await handleManualStrikeDamage(
      makeMessage({ outcome: "criticalSuccess", item: weaponItem }),
    );

    // "Crunch" is Bludgeoning's only sub-entry in this fixture, so the draw
    // is deterministic despite pickSubentry's own randomness.
    expect(ChatMessage.calls).toHaveLength(1);
    expect(ChatMessage.calls[0].content).toContain("Sickened");
    // The pre-existing damage-apply/appliedDamage-marking behavior is
    // unaffected by the new card draw.
    expect(target.applyDamageCalls).toHaveLength(1);
    expect(target.applyDamageCalls[0]).toMatchObject({
      outcome: "criticalSuccess",
    });
  });

  it("draws a Critical Fumble Deck card, breaks the attacker's own weapon, and posts it to chat on a player's own critical-failure Strike (#92)", async () => {
    installFoundryStubs();
    installCriticalDeckStubs({
      docs: [makeDoc("Critical Fumble Deck #14", FUMBLE_DECK_14)],
    });
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);
    const weaponItem = makeWeaponItem({
      isRanged: false,
      hp: { value: 10, max: 10, brokenThreshold: 5 },
    });
    game.messages.contents.push(
      makeAttackMessage({ natural: 1, outcome: "criticalFailure" }),
    );

    await handleManualStrikeDamage(
      makeMessage({ outcome: "criticalFailure", item: weaponItem }),
    );

    // "Notched" is Melee's only sub-entry in this fixture (isRanged: false,
    // not unarmed -> fumbleDeckCategory returns "Melee").
    expect(ChatMessage.calls).toHaveLength(1);
    expect(ChatMessage.calls[0].content).toContain("Your weapon takes");
    // The card's own "Your weapon takes 1d6 damage" directive resolves to
    // the attacker's own live weapon item, not a fresh/unrelated one (#60).
    expect(weaponItem.updateCalls).toEqual([{ "system.hp.value": 7 }]);
  });

  it("never attempts a critical-deck draw when the message carries no resolvable weapon item (defensive no-op)", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);

    // No installCriticalDeckStubs() -- game.packs/ChatMessage stay
    // unstubbed, so a stray access would throw and fail this test.
    await handleManualStrikeDamage(
      makeMessage({ outcome: "criticalSuccess", item: null }),
    );

    expect(target.applyDamageCalls).toHaveLength(1);
  });

  it("never attempts a critical-deck draw on a plain (non-critical) success", async () => {
    installFoundryStubs();
    const attacker = makeAttackerCombatant();
    const target = makeTargetCombatant();
    const combat = makeCombat({ combatants: [attacker, target] });
    game.combats.contents.push(combat);
    const weaponItem = makeWeaponItem();

    // No installCriticalDeckStubs() here either -- game.packs stays
    // unstubbed, proving the plain-success path never even looks at it.
    await handleManualStrikeDamage(
      makeMessage({ outcome: "success", item: weaponItem }),
    );

    expect(target.applyDamageCalls).toHaveLength(1);
    expect(weaponItem.updateCalls).toEqual([]);
  });

  // #976: the owner's recorded deviation -- cards draw only on a natural
  // 20 crit / natural 1 fumble, read off the Strike's own attack message.
  describe("natural-roll-only card draws (#976)", () => {
    function setup() {
      installFoundryStubs();
      installCriticalDeckStubs({
        docs: [
          makeDoc("Critical Hit Deck #1", HIT_DECK_1),
          makeDoc("Critical Fumble Deck #14", FUMBLE_DECK_14),
        ],
      });
      const attacker = makeAttackerCombatant();
      const target = makeTargetCombatant();
      game.combats.contents.push(
        makeCombat({ combatants: [attacker, target] }),
      );
      return { attacker, target };
    }

    it("draws no Hit card for a criticalSuccess reached by a 10+ margin on a natural 15, but still applies the crit damage", async () => {
      const { target } = setup();
      game.messages.contents.push(makeAttackMessage({ natural: 15 }));

      await handleManualStrikeDamage(
        makeMessage({
          outcome: "criticalSuccess",
          item: makeWeaponItem({ damageType: "bludgeoning" }),
        }),
      );

      expect(ChatMessage.calls).toHaveLength(0);
      expect(target.applyDamageCalls).toHaveLength(1);
      expect(target.applyDamageCalls[0]).toMatchObject({
        outcome: "criticalSuccess",
      });
    });

    it("draws no Fumble card for a criticalFailure reached by a 10+ margin on a natural 6", async () => {
      setup();
      game.messages.contents.push(
        makeAttackMessage({ natural: 6, outcome: "criticalFailure" }),
      );
      const weaponItem = makeWeaponItem({
        hp: { value: 10, max: 10, brokenThreshold: 5 },
      });

      await handleManualStrikeDamage(
        makeMessage({ outcome: "criticalFailure", item: weaponItem }),
      );

      expect(ChatMessage.calls).toHaveLength(0);
      expect(weaponItem.updateCalls).toEqual([]);
    });

    it("draws no card when no attack-roll message can be found (missing data never draws)", async () => {
      const { target } = setup();

      await handleManualStrikeDamage(
        makeMessage({ outcome: "criticalSuccess", item: makeWeaponItem() }),
      );

      expect(ChatMessage.calls).toHaveLength(0);
      expect(target.applyDamageCalls).toHaveLength(1);
    });

    it("reads the matching attacker's attack roll, not a newer one by someone else", async () => {
      setup();
      game.messages.contents.push(makeAttackMessage({ natural: 20 }));
      // A later natural-20 attack by a different token must not be mistaken
      // for this Strike's own roll -- and vice versa below.
      game.messages.contents.push(
        makeAttackMessage({ natural: 3, attackerTokenId: "someone-else" }),
      );

      await handleManualStrikeDamage(
        makeMessage({
          outcome: "criticalSuccess",
          item: makeWeaponItem({ damageType: "bludgeoning" }),
        }),
      );

      expect(ChatMessage.calls).toHaveLength(1);
      expect(ChatMessage.calls[0].content).toContain("Sickened");
    });

    it("draws no card when the attacker's nearest attack roll disagrees with the damage roll's outcome", async () => {
      setup();
      game.messages.contents.push(makeAttackMessage({ natural: 20 }));
      // A newer attack by the same attacker that merely succeeded: the
      // natural 20 above is a stale, earlier Strike's roll.
      game.messages.contents.push(
        makeAttackMessage({ natural: 12, outcome: "success" }),
      );

      await handleManualStrikeDamage(
        makeMessage({ outcome: "criticalSuccess", item: makeWeaponItem() }),
      );

      expect(ChatMessage.calls).toHaveLength(0);
    });
  });
});

