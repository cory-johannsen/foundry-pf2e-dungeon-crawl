// #2288 Redirecting Shot (Gunslinger 10 reaction, fortune): "an ally misses with a ranged attack that uses a thrown weapon or
// ammunition. The ally must be willing, you must see the attack's target, and the target must be within the first range increment of
// your firearm or crossbow ... you're wielding a loaded firearm or crossbow. Discharge your firearm and roll a d20. Your ally uses
// this roll instead of their own, and the attack ignores any bonuses the target would gain against the attack from lesser or
// standard cover, as well as the flat check if the target is Concealed."
// WIRING: the cases run through the REAL `rollAndApplyStrike` and the real `applyAgentDecision` Strike candidate path
// (-> rollAndApplyStrikeAtVariant): the post-roll seam, the reaction collection (resolveReactions), the executor and the damage code
// are the ones the game uses. The feat is the real pack text, the pistol the real compendium weapon in the live shape; the cover is
// an `Effect: Cover` item on the target in the live shape (flags.pf2e.rulesSelections.cover.level).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, rollAndApplyStrike, answerPlayerReactionPrompt, playerReactionRegistry } from "../scripts/dungeon-combat.mjs";
import { combatOf, gunslinger, installWorld, liveWeapon, mk, scriptedStrike, MODULE } from "./helpers/ally-reactions-fixture.mjs";

const load = () => import("../scripts/gunslinger-ally-reactions.mjs");

let world;
beforeEach(() => { world = installWorld(); });
afterEach(() => vi.restoreAllMocks());

describe("redirectedDegree: the d20 replaces the ally's, its modifier is kept, lesser and standard cover are ignored", () => {
  // modifier = attackTotal - natural = 6; DC 19 includes +1 lesser cover
  const base = { attackTotal: 12, natural: 6, dc: 19 };
  it("a d20 of 12 makes 18: a hit once lesser cover is ignored (DC 18), a miss against DC 19", async () => {
    const { redirectedDegree } = await load();
    expect(redirectedDegree({ ...base, d20: 12, coverBonus: 1 })).toBe("success");
    expect(redirectedDegree({ ...base, d20: 12, coverBonus: 0 })).toBe("failure");
  });
  it("standard cover (+2) is ignored the same way: DC 20 -> 18", async () => {
    const { redirectedDegree } = await load();
    expect(redirectedDegree({ attackTotal: 12, natural: 6, dc: 20, d20: 12, coverBonus: 2 })).toBe("success");
  });
  it("a natural 20 steps the degree up and a natural 1 steps it down", async () => {
    const { redirectedDegree } = await load();
    expect(redirectedDegree({ attackTotal: 12, natural: 6, dc: 40, d20: 20, coverBonus: 0 })).toBe("failure"); // 26 vs 40 is a critical failure; a nat 20 -> failure
    expect(redirectedDegree({ attackTotal: 12, natural: 6, dc: 18, d20: 20, coverBonus: 0 })).toBe("criticalSuccess");
    expect(redirectedDegree({ attackTotal: 12, natural: 6, dc: 10, d20: 1, coverBonus: 0 })).toBe("criticalFailure"); // 7 vs 10 is a failure; a nat 1 -> critical failure
  });
  it("only lesser and standard cover are removed: greater cover keeps its bonus", async () => {
    const { ignoredCoverBonus } = await load();
    expect(ignoredCoverBonus("none")).toBe(0);
    expect(ignoredCoverBonus("lesser")).toBe(1);
    expect(ignoredCoverBonus("standard")).toBe(2);
    expect(ignoredCoverBonus("greater")).toBe(0);
  });
});

const coverEffect = (level) => ({ type: "effect", slug: "effect-cover", system: { slug: "effect-cover" }, flags: { pf2e: { rulesSelections: { cover: { level } } } } });

/** An AI archer ally missing the orc (modifier +6, DC `dc`), with a Gunslinger holding a loaded pistol within the first increment. */
function scene({ dc = 18, total = 12, natural = 6, outcome = "failure", gunOver = {}, orcX = 5, allyOver = {}, strikeOver = {}, cover = null } = {}) {
  const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
  const gun = gunslinger({ feats: ["redirecting-shot"], weapons: [pistol], x: 0, ...gunOver });
  const bow = { slug: "shortbow", isRanged: true, system: { range: 2000, ammo: null } };
  const allyStrike = scriptedStrike(bow, { slug: "shortbow", total, natural, outcome, dc, ...strikeOver });
  const ally = mk({ id: "archer", x: 0, y: 3, disposition: 1, type: "npc", strikes: [allyStrike], ...allyOver });
  const orc = mk({ id: "orc", x: orcX, y: 0, disposition: -1, type: "npc", items: cover ? [coverEffect(cover)] : [] });
  const combat = combatOf([ally, gun, orc]);
  return { gun, pistol, ally, allyStrike, orc, combat };
}
const rounds = (pistol) => pistol.subitems.reduce((n, s) => n + s.quantity, 0);

describe("Redirecting Shot through the real rollAndApplyStrike (the post-roll seam)", () => {
  it("a miss turned into a hit: the d20 replaces the ally's roll, the modifier is kept, the pistol is discharged, damage is applied", async () => {
    const s = scene(); // ally modifier +6, DC 18
    world.d20s.push(15); // 15 + 6 = 21 >= 18
    const outcome = await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(outcome).toBe("success");
    expect(s.orc.applyDamageCalls).toHaveLength(1);
    expect(s.allyStrike.damage).toHaveBeenCalled();
    expect(rounds(s.pistol)).toBe(0); // discharged
    expect(s.pistol.consumeAmmo).toHaveBeenCalledTimes(1);
    expect(s.combat.flags.reactionUsed).toEqual({ gun: 1 });
    const card = world.chat.map((c) => c.content ?? "").find((c) => c.includes("Redirecting Shot"));
    expect(card).toMatch(/15/);
    expect(card).toMatch(/instead/i);
  });

  it("the new d20 is rolled as a real 1d20 and posted with the fortune flavour", async () => {
    const s = scene();
    world.d20s.push(15);
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(world.rolls).toContain("1d20");
    expect(world.chat.some((c) => c.roll === "1d20" && /Redirecting Shot/.test(c.flavor ?? ""))).toBe(true);
  });

  it("a d20 that still misses: no damage, but the weapon is discharged and the reaction spent", async () => {
    const s = scene();
    world.d20s.push(3); // 3 + 6 = 9 < 18
    const outcome = await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(outcome).toBe("failure");
    expect(s.orc.applyDamageCalls).toHaveLength(0);
    expect(rounds(s.pistol)).toBe(0);
    expect(s.combat.flags.reactionUsed).toEqual({ gun: 1 });
  });

  it("a natural 20 on the new d20 can make it a critical hit that uses the Strike's critical damage", async () => {
    const s = scene({ dc: 30, total: 20, natural: 5 }); // modifier +15; 20 + 15 = 35 vs 30: a success, a natural 20 steps it up
    world.d20s.push(20);
    const outcome = await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(outcome).toBe("criticalSuccess");
    expect(s.allyStrike.critical).toHaveBeenCalled();
  });

  it.each([
    ["lesser cover (DC 19, +1) is ignored: 18 hits DC 18", "lesser", 19, "success"],
    ["standard cover (DC 20, +2) is ignored: 18 hits DC 18", "standard", 20, "success"],
    ["greater cover (DC 22, +4) still applies: 18 misses", "greater", 22, "failure"],
    ["no cover: DC 19 is untouched, 18 misses", null, 19, "failure"],
  ])("%s", async (_n, cover, dc, expected) => {
    const s = scene({ dc, total: 12, natural: 6, cover });
    world.d20s.push(12); // 12 + 6 = 18
    const outcome = await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(outcome).toBe(expected);
  });

  it.each([
    ["the ally hits", { outcome: "success", total: 22, natural: 14 }],
    ["the attack is melee", { strikeOver: { ranged: false } }],
    ["the attack is a spell attack, not a Strike", { strikeOver: { strike: false } }],
    ["the target is beyond the first range increment (45 ft vs 40)", { orcX: 9 }],
    ["the weapon is unloaded", { gunOver: { weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] } }],
    ["the Gunslinger has no Redirecting Shot", { gunOver: { feats: [] } }],
    ["the Gunslinger is the attacker's enemy", { gunOver: { disposition: -1 } }],
    ["the ally is not AI-controlled (not willing to be assisted by the module)", { allyOver: { agent: false } }],
  ])("is not offered when %s", async (_n, over) => {
    const s = scene(over);
    world.d20s.push(15);
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(world.rolls).not.toContain("1d20");
    expect(s.combat.flags.reactionUsed).toBeUndefined();
    if (over.strikeOver || over.outcome) expect(rounds(s.pistol)).toBe(1);
  });

  it("is not offered when the reaction is spent, for the Gunslinger's own miss, or when the Gunslinger cannot see the target", async () => {
    const spent = scene();
    spent.combat.flags.reactionUsed = { gun: 1 };
    world.d20s.push(15);
    await rollAndApplyStrike(spent.combat, spent.ally, spent.orc);
    expect(world.rolls).not.toContain("1d20");
    world = installWorld();
    const own = scene({ gunOver: { strikeScript: { outcome: "failure", total: 12, natural: 6, dc: 18 } } });
    world.d20s.push(15);
    await rollAndApplyStrike(own.combat, own.gun, own.orc);
    expect(world.rolls).not.toContain("1d20");
    world = installWorld();
    const blind = scene();
    blind.combat.flags.detection = { orc: { gun: "hidden" } };
    world.d20s.push(15);
    await rollAndApplyStrike(blind.combat, blind.ally, blind.orc);
    expect(world.rolls).not.toContain("1d20");
  });

  it("the AI uses it only when a 20 could reach the DC without lesser/standard cover (modifier + 20 >= DC)", async () => {
    const hopeless = scene({ dc: 40, total: 12, natural: 6 }); // 6 + 20 = 26 < 40
    world.d20s.push(20);
    await rollAndApplyStrike(hopeless.combat, hopeless.ally, hopeless.orc);
    expect(world.rolls).not.toContain("1d20");
    expect(rounds(hopeless.pistol)).toBe(1);
    world = installWorld();
    const possible = scene({ dc: 26, total: 12, natural: 6 }); // 26 reachable only on a 20
    world.d20s.push(20);
    await rollAndApplyStrike(possible.combat, possible.ally, possible.orc);
    expect(world.rolls).toContain("1d20");
  });

  it("a Concealed target whose flat check ended the attack leaves no roll to replace: the reaction is not offered", async () => {
    const s = scene();
    for (const c of s.combat.combatants) c.token.actor = c.actor;
    for (const c of s.combat.combatants) Object.assign(c.token, { elevation: 0, light: { bright: 0, dim: 0 } });
    s.combat.scene.environment = { darknessLevel: 0.5 }; // dim light: a human attacker sees the target as concealed (DC 5 flat check)
    s.combat.scene.lights = [];
    for (const c of s.combat.combatants) c.actor.system.perception = { senses: [] };
    world.d20s.push(2, 15); // the flat check rolls 2 (fails DC 5); a stray 15 must stay unused
    const outcome = await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(outcome).toBe("failure");
    expect(s.allyStrike.variants[0].roll).not.toHaveBeenCalled(); // no attack roll was made
    expect(world.rolls).toEqual(["1d20"]); // only the flat check
    expect(rounds(s.pistol)).toBe(1);
    expect(s.combat.flags.reactionUsed).toBeUndefined();
  });

  it("one reaction per round: a second miss finds the Gunslinger's reaction spent", async () => {
    const s = scene();
    world.d20s.push(3, 3);
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    s.pistol.subitems.push({ ...s.pistol.subitems[0], quantity: 1 }); // reloaded
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(world.rolls.filter((r) => r === "1d20")).toHaveLength(1);
  });

  it("a drifted Redirecting Shot text disables it (the description-hash pin)", async () => {
    const s = scene();
    s.gun.actor.items.find((i) => i.name === "Redirecting Shot").system.description.value += "<p>Changed.</p>";
    world.d20s.push(15);
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(world.rolls).not.toContain("1d20");
    expect(rounds(s.pistol)).toBe(1);
  });

  describe("a player-controlled Gunslinger (the Use / Decline card)", () => {
    const owner = { id: "p1", active: true, isGM: false };
    const playerScene = () => {
      const s = scene({ gunOver: { agent: false } });
      s.gun.actor.id = "pc-actor";
      s.gun.actor.testUserPermission = (u, lvl) => lvl === "OWNER" && u.id === "p1";
      game.users = Object.assign([owner], { activeGM: { isSelf: true }, get: (id) => (id === "p1" ? owner : null) });
      game.actors.party.members = [{ id: "pc-actor" }];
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

    it("Use: the reaction runs, the miss becomes a hit", async () => {
      const s = playerScene();
      world.d20s.push(15);
      const run = rollAndApplyStrike(s.combat, s.ally, s.orc);
      const { promptId } = await waitForPrompt();
      const optionId = [...(playerReactionRegistry.get(promptId)?.optionIds ?? [])][0];
      expect(optionId).toContain("redirecting-shot");
      expect(answerPlayerReactionPrompt(promptId, optionId, owner)).toBe(true);
      expect(await run).toBe("success");
      expect(s.orc.applyDamageCalls).toHaveLength(1);
    });

    it("Decline: the ally's miss stands and the pistol stays loaded", async () => {
      const s = playerScene();
      world.d20s.push(15);
      const run = rollAndApplyStrike(s.combat, s.ally, s.orc);
      const { promptId } = await waitForPrompt();
      expect(answerPlayerReactionPrompt(promptId, null, owner)).toBe(true);
      expect(await run).toBe("failure");
      expect(rounds(s.pistol)).toBe(1);
      expect(s.combat.flags.reactionUsed).toBeUndefined();
    });
  });
});

describe("Redirecting Shot through the variant Strike function (the real applyAgentDecision Strike candidate)", () => {
  it("a miss turned into a hit reaches the Strike's damage", async () => {
    const s = scene();
    s.combat.combatant = s.ally;
    world.d20s.push(15);
    await applyAgentDecision(s.combat, "archer", "strike:shortbow:orc");
    expect(s.orc.applyDamageCalls).toHaveLength(1);
    expect(rounds(s.pistol)).toBe(0);
    expect(s.combat.flags.reactionUsed).toEqual({ gun: 1 });
  });

  it("a hit is left alone", async () => {
    const s = scene({ outcome: "success", total: 22, natural: 14 });
    s.combat.combatant = s.ally;
    world.d20s.push(15);
    await applyAgentDecision(s.combat, "archer", "strike:shortbow:orc");
    expect(world.rolls).not.toContain("1d20");
    expect(rounds(s.pistol)).toBe(1);
  });
});
