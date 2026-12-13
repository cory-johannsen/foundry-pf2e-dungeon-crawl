// #2288 Instant Return (Gunslinger 16 reaction): "an enemy misses you with a ranged attack using a type of ammunition appropriate to
// your weapon ... you're wielding an unloaded firearm or crossbow. Interact to load the projectile into your weapon, then make a
// Strike with the required weapon against the triggering opponent."
// WIRING: every case runs through the REAL `rollAndApplyStrike` (the enemy's Strike), so the post-roll seam, the reaction
// collection (resolveReactions), the executor and the nested Strike are the ones the game uses. The feat is the real pack text,
// the pistol and rounds are the real compendium data in the live shape (tests/helpers/firearm-fixture.mjs).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rollAndApplyStrike, answerPlayerReactionPrompt, playerReactionRegistry } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { ammoItem, combatOf, featItem, gunslinger, installWorld, liveWeapon, mk, scriptedStrike, MODULE } from "./helpers/ally-reactions-fixture.mjs";

let world;
beforeEach(() => { world = installWorld(); });
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

/** The enemy archer: a ranged Strike (reach = its range) that rolls `outcome`. */
function archer({ id = "orc", x = 3, outcome = "failure", ranged = true, strike = true, total = 10, natural = 4, dc = 18 } = {}) {
  const bow = { slug: "shortbow", isRanged: ranged, system: { range: 2000, ammo: null } };
  const action = scriptedStrike(bow, { slug: "shortbow", outcome, total, natural, dc, ranged, strike });
  return mk({ id, x, y: 0, disposition: -1, type: "npc", strikes: [action] });
}

/** A Gunslinger with an unloaded flintlock pistol and 5 rounds in the pack, with the real Instant Return feat. */
function unloaded(over = {}) {
  const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 });
  const stack = [ammoItem("rounds-flintlock-pistol", 5)];
  const gun = gunslinger({ feats: ["instant-return"], weapons: [pistol], stack, x: 0, ...over });
  return { gun, pistol, stack };
}

async function enemyShoots({ gunOver = {}, archerOver = {}, targetIsGun = true, extra = [] } = {}) {
  const { gun, pistol, stack } = unloaded(gunOver);
  const orc = archer(archerOver);
  const bystander = mk({ id: "pal", x: 0, y: 2, disposition: 1, type: "character", agent: true });
  const combat = combatOf([orc, gun, bystander, ...extra]);
  const outcome = await rollAndApplyStrike(combat, orc, targetIsGun ? gun : bystander);
  return { gun, pistol, stack, orc, bystander, combat, outcome };
}

describe("Instant Return through the real Strike (#2288)", () => {
  it("an enemy's ranged miss: the free load, then a Strike back at the attacker, the reaction spent, the miss untouched", async () => {
    const { gun, pistol, stack, orc, combat, outcome } = await enemyShoots();
    expect(outcome).toBe("failure"); // the enemy's own attack is still a miss
    expect(gun.applyDamageCalls).toHaveLength(0);
    const strike = gun.actor.system.actions[0];
    expect(strike.variants[0].roll).toHaveBeenCalledTimes(1); // variant 0: a reaction Strike has no MAP
    expect(strike.variants[1].roll).not.toHaveBeenCalled();
    expect(strike.calls[0].target.document).toBe(orc.token);
    expect(orc.applyDamageCalls).toHaveLength(1); // the Strike hit and dealt damage
    expect(combat.flags.reactionUsed).toEqual({ gun: 1 });
    expect(stack[0].quantity).toBe(5); // the foe's round was used: the Gunslinger's own ammunition is net unchanged
    expect(pistol.subitems.reduce((n, s) => n + s.quantity, 0)).toBe(0); // fired, so the chamber is empty again
    const card = world.chat.map((c) => c.content ?? "").find((c) => c.includes("Instant Return"));
    expect(card).toMatch(/special effects/i);
  });

  it("the load really goes through the pistol: weapon.attach took one round off the stack for the Strike", async () => {
    const { pistol } = await enemyShoots();
    expect(pistol.attach).toHaveBeenCalledTimes(1);
    expect(pistol.attach.mock.calls[0][1]).toEqual({ quantity: 1, stack: true });
  });

  it("a critical failure by the enemy triggers it too", async () => {
    const { gun, orc } = await enemyShoots({ archerOver: { outcome: "criticalFailure", natural: 1, total: 3 } });
    expect(gun.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(orc.applyDamageCalls).toHaveLength(1);
  });

  it.each([
    ["the enemy hits", { archerOver: { outcome: "success", total: 25, natural: 14 } }],
    ["a melee attack", { archerOver: { ranged: false } }],
    ["a ranged spell attack (not a Strike)", { archerOver: { strike: false } }],
    ["the attack is on someone else", { targetIsGun: false }],
    ["the Gunslinger has no Instant Return", { gunOver: { feats: [] } }],
  ])("is not offered when %s", async (_n, over) => {
    const { gun, orc } = await enemyShoots(over);
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(orc.applyDamageCalls).toHaveLength(0);
  });

  it("is not offered with a loaded weapon (Requirements: an unloaded firearm or crossbow)", async () => {
    const { gun } = await enemyShoots({ gunOver: { weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })] } });
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  it("is not offered without an appropriate stack of ammunition, with a jammed pistol, or past the weapon's maximum range", async () => {
    const none = await enemyShoots({ gunOver: { stack: [] } });
    expect(none.gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    const wrong = await enemyShoots({ gunOver: { stack: [ammoItem("bolts", 5)] } });
    expect(wrong.gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    const jammedPistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 });
    jammedPistol.flags = { [MODULE]: { jammed: true } };
    const jammed = await enemyShoots({ gunOver: { weapons: [jammedPistol] } });
    expect(jammed.gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    const far = await enemyShoots({ archerOver: { x: 60 } }); // 300 ft > the pistol's 6 x 40 = 240 ft maximum range
    expect(far.gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  it("an attacker in range but past the first increment is still answered (the range penalty is the Strike's own)", async () => {
    const { gun } = await enemyShoots({ archerOver: { x: 20 } }); // 100 ft: two increments
    expect(gun.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("one reaction per round: a spent reaction offers nothing, and a second miss in the same round does not trigger again", async () => {
    const { gun, pistol, orc, combat } = await enemyShoots();
    expect(gun.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1);
    pistol.subitems.length = 0; // unloaded again (the shot spent it)
    await rollAndApplyStrike(combat, orc, gun);
    expect(gun.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1); // still one
    expect(combat.flags.reactionUsed).toEqual({ gun: 1 });
  });

  it("a reaction already spent this round offers nothing", async () => {
    const { gun } = unloaded();
    const orc = archer();
    const combat = combatOf([orc, gun], { extraFlags: { reactionUsed: { gun: 1 } } });
    await rollAndApplyStrike(combat, orc, gun);
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  it("a failed reload spends nothing: the stack and the reaction are untouched and no Strike is made", async () => {
    const { gun, pistol, stack } = unloaded();
    pistol.attach = vi.fn(async () => { throw new Error("nope"); });
    const orc = archer();
    const combat = combatOf([orc, gun]);
    await rollAndApplyStrike(combat, orc, gun);
    expect(stack[0].quantity).toBe(5);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  it("a drifted feat text disables the reaction (the description-hash pin, through the real collection path)", async () => {
    const { gun, pistol, stack } = unloaded();
    gun.actor.items.find((i) => i.name === "Instant Return").system.description.value += "<p>Changed.</p>";
    const orc = archer();
    const combat = combatOf([orc, gun]);
    await rollAndApplyStrike(combat, orc, gun);
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(pistol.attach).not.toHaveBeenCalled();
    expect(stack[0].quantity).toBe(5);
  });

  it("a Gunslinger who cannot see the attacker is not offered it", async () => {
    const { gun } = unloaded();
    const orc = archer();
    const combat = combatOf([orc, gun], { extraFlags: { detection: { orc: { gun: "hidden" } } } });
    await rollAndApplyStrike(combat, orc, gun);
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  it("an ally of the attacker is not an 'enemy': a friendly miss does not trigger it", async () => {
    const { gun } = unloaded({ disposition: -1 });
    const orc = archer();
    const combat = combatOf([orc, gun]);
    await rollAndApplyStrike(combat, orc, gun);
    expect(gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  describe("a player-controlled Gunslinger (the Use / Decline card)", () => {
    const owner = { id: "p1", active: true, isGM: false };
    const playerSetup = () => {
      const s = unloaded({ agent: false });
      s.gun.actor.id = "pc-actor";
      s.gun.actor.testUserPermission = (u, lvl) => lvl === "OWNER" && u.id === "p1";
      game.users = Object.assign([owner], { activeGM: { isSelf: true }, get: (id) => (id === "p1" ? owner : null) });
      game.actors.party.members = [{ id: "pc-actor" }];
      const orc = archer();
      s.combat = combatOf([orc, s.gun]);
      s.orc = orc;
      return s;
    };
    const waitForPrompt = async () => {
      for (let i = 0; i < 50; i++) {
        const card = world.chat.find((c) => c.flags?.[MODULE]?.reactionPrompt);
        if (card) return card.flags[MODULE].reactionPrompt;
        await new Promise((r) => setTimeout(r, 0));
      }
      throw new Error("no reaction prompt card was posted");
    };

    it("Use: the reaction runs", async () => {
      const s = playerSetup();
      const run = rollAndApplyStrike(s.combat, s.orc, s.gun);
      const { promptId } = await waitForPrompt();
      const optionId = [...(playerReactionRegistry.get(promptId)?.optionIds ?? [])][0];
      expect(optionId).toContain("instant-return");
      expect(answerPlayerReactionPrompt(promptId, optionId, owner)).toBe(true);
      await run;
      expect(s.gun.actor.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(1);
      expect(s.combat.flags.reactionUsed).toEqual({ gun: 1 });
    });

    it("Decline: nothing happens and the reaction stays available", async () => {
      const s = playerSetup();
      const run = rollAndApplyStrike(s.combat, s.orc, s.gun);
      const { promptId } = await waitForPrompt();
      expect(answerPlayerReactionPrompt(promptId, null, owner)).toBe(true);
      await run;
      expect(s.gun.actor.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
      expect(s.pistol.attach).not.toHaveBeenCalled();
      expect(s.combat.flags.reactionUsed).toBeUndefined();
      expect(s.stack[0].quantity).toBe(5);
    });
  });
});

void featItem;
