// #2288 Fake Out (Gunslinger 2 reaction, visual): "an ally is about to use an action that requires an attack roll, targeting a creature
// within your weapon's first range increment ... you're wielding a loaded firearm or crossbow. Make an attack roll to Aid the
// triggering attack. If you dealt damage to that enemy with the same weapon since the start of your last turn, you gain a +1
// circumstance bonus to this roll." The result table is the pack's Aid action: critical success +2 (+3 master, +4 legendary)
// circumstance bonus to the ally's roll, success +1, critical failure -1, against Aid's typical DC 15.
// WIRING: the cases run through the REAL `rollAndApplyStrike` and, for the variant seam, the real `applyAgentDecision` Strike
// candidate path (-> rollAndApplyStrikeAtVariant), so the pre-roll seam in each Strike function is what delivers the modifier.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { combatOf, gunslinger, installWorld, liveWeapon, mk, scriptedStrike } from "./helpers/ally-reactions-fixture.mjs";

const load = () => import("../scripts/gunslinger-ally-reactions.mjs");

let world;
beforeEach(() => { world = installWorld(); });
afterEach(() => vi.restoreAllMocks());

describe("fakeOutBonusFor: Aid's result table (pack actions/basic/aid.json)", () => {
  it.each([
    ["criticalSuccess", 1, 2], ["criticalSuccess", 2, 2], ["criticalSuccess", 3, 3], ["criticalSuccess", 4, 4], ["criticalSuccess", undefined, 2],
    ["success", 1, 1], ["success", 4, 1], ["failure", 3, 0], ["criticalFailure", 1, -1], ["criticalFailure", 4, -1],
  ])("%s at proficiency rank %s -> %s", async (degree, rank, expected) => {
    const { fakeOutBonusFor } = await load();
    expect(fakeOutBonusFor(degree, rank)).toBe(expected);
  });
});

describe("the damage memory: 'since the start of your last turn'", () => {
  const combat = (round, turn, ids = ["a", "gun", "b"]) => ({ round, turn, turns: ids.map((id) => ({ id })) });
  it("lastOwnTurnStart: this round's turn once it has come up, else last round's", async () => {
    const { lastOwnTurnStart } = await load();
    expect(lastOwnTurnStart(combat(3, 2), "gun")).toEqual({ round: 3, turn: 1 }); // gun already acted this round
    expect(lastOwnTurnStart(combat(3, 1), "gun")).toEqual({ round: 3, turn: 1 }); // gun's own turn is under way
    expect(lastOwnTurnStart(combat(3, 0), "gun")).toEqual({ round: 2, turn: 1 }); // not yet this round
    expect(lastOwnTurnStart(combat(1, 0), "gun")).toBeNull(); // no earlier turn exists
    expect(lastOwnTurnStart(combat(2, 0), "ghost")).toBeNull();
  });
  it("fakeOutDamageSince: a stamp at or after the last turn start, for that target and weapon", async () => {
    const { fakeOutDamageSince } = await load();
    const memory = [{ targetId: "orc", weaponKey: "pistol", round: 2, turn: 1 }];
    const start = { round: 2, turn: 1 };
    expect(fakeOutDamageSince(memory, { targetId: "orc", weaponKey: "pistol", lastTurnStart: start })).toBe(true);
    expect(fakeOutDamageSince(memory, { targetId: "orc", weaponKey: "pistol", lastTurnStart: { round: 2, turn: 2 } })).toBe(false); // before it
    expect(fakeOutDamageSince(memory, { targetId: "orc", weaponKey: "pistol", lastTurnStart: { round: 1, turn: 5 } })).toBe(true);
    expect(fakeOutDamageSince(memory, { targetId: "other", weaponKey: "pistol", lastTurnStart: start })).toBe(false);
    expect(fakeOutDamageSince(memory, { targetId: "orc", weaponKey: "crossbow", lastTurnStart: start })).toBe(false); // "the same weapon"
    expect(fakeOutDamageSince(memory, { targetId: "orc", weaponKey: "pistol", lastTurnStart: null })).toBe(false);
    expect(fakeOutDamageSince(undefined, { targetId: "orc", weaponKey: "pistol", lastTurnStart: start })).toBe(false);
    expect(fakeOutDamageSince("junk", { targetId: "orc", weaponKey: "pistol", lastTurnStart: start })).toBe(false);
  });
});

/**
 * The ally AI archer (same side as the Gunslinger) attacking an orc; the Gunslinger holds a loaded pistol and has Fake Out.
 * `aid` scripts the Gunslinger's Aid roll (the first variant of its pistol Strike).
 */
function scene({ aid = {}, gunOver = {}, orcX = 5, allyOver = {}, attackerStrike = {} } = {}) {
  const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
  const gun = gunslinger({ feats: ["fake-out"], weapons: [pistol], x: 0, strikeScript: { total: 20, natural: 10, ...aid }, ...gunOver });
  const bow = { slug: "shortbow", isRanged: true, system: { range: 2000, ammo: null } };
  const allyStrike = scriptedStrike(bow, { slug: "shortbow", total: 20, natural: 10, outcome: "success", dc: 15, ...attackerStrike });
  const ally = mk({ id: "archer", x: 0, y: 3, disposition: 1, type: "npc", strikes: [allyStrike], ...allyOver });
  const orc = mk({ id: "orc", x: orcX, y: 0, disposition: -1, type: "npc" });
  const combat = combatOf([ally, gun, orc]);
  return { gun, pistol, ally, allyStrike, orc, combat, aidStrike: gun.actor.system.actions[0] };
}

const aidCalls = (s) => s.aidStrike.calls;
const circumstance = (call) => (call.modifiers ?? []).filter((m) => m.type === "circumstance");

describe("Fake Out through the real rollAndApplyStrike (the pre-roll seam)", () => {
  it.each([
    ["a success (20 vs DC 15)", { total: 20, natural: 10 }, 1],
    ["a critical success (26 vs 15)", { total: 26, natural: 12 }, 2],
    ["a failure (12 vs 15)", { total: 12, natural: 6 }, 0],
    ["a critical failure (4 vs 15)", { total: 4, natural: 2 }, -1],
  ])("%s gives the ally's attack roll a circumstance modifier of %s", async (_n, aid, bonus) => {
    const s = scene({ aid });
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(aidCalls(s)).toHaveLength(1);
    const [call] = s.allyStrike.calls;
    if (bonus === 0) expect(call.modifiers ?? []).toHaveLength(0);
    else expect(circumstance(call)).toEqual([expect.objectContaining({ modifier: bonus, type: "circumstance", slug: "fake-out" })]);
    expect(s.combat.flags.reactionUsed).toEqual({ gun: 1 });
  });

  it("the modifier is on the ally's own roll: the attack message total carries it", async () => {
    const s = scene({ aid: { total: 26, natural: 12 } });
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    const attack = world.chat.length && game.messages.contents.filter((m) => m.flags?.pf2e?.context?.options?.includes("ranged"));
    expect(attack.at(-1).rolls[0].total).toBe(22); // 20 + the +2 the scripted system adds from the passed modifier
  });

  it("the Aid roll is the Gunslinger's pistol Strike with no round spent (consumeAmmo: false), untargeted", async () => {
    const s = scene();
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(aidCalls(s)[0]).toMatchObject({ consumeAmmo: false, createMessage: true });
    expect(aidCalls(s)[0].target).toBeUndefined();
    expect(s.pistol.subitems.reduce((n, x) => n + x.quantity, 0)).toBe(1); // still loaded
  });

  it("proficiency rank 3 (master) makes a critical success +3; rank 4 (legendary) +4, read from the Aid roll's own options", async () => {
    for (const [rank, bonus] of [[3, 3], [4, 4]]) {
      world = installWorld();
      const s = scene({ aid: { total: 26, natural: 12, rank } });
      await rollAndApplyStrike(s.combat, s.ally, s.orc);
      expect(circumstance(s.allyStrike.calls[0])[0].modifier).toBe(bonus);
    }
  });

  it("a natural 20 on the Aid roll steps the degree up (the PF2e rule), a natural 1 steps it down", async () => {
    const up = scene({ aid: { total: 16, natural: 20 } }); // 16 vs 15 is a success; a natural 20 makes it a critical success
    await rollAndApplyStrike(up.combat, up.ally, up.orc);
    expect(circumstance(up.allyStrike.calls[0])[0].modifier).toBe(2);
    world = installWorld();
    const down = scene({ aid: { total: 16, natural: 1 } });
    await rollAndApplyStrike(down.combat, down.ally, down.orc);
    expect(down.allyStrike.calls[0].modifiers ?? []).toHaveLength(0); // success -> failure
  });

  it("+1 circumstance to the Aid roll when the Gunslinger damaged that enemy with the same weapon since its last turn", async () => {
    const s = scene();
    s.gun.actor.flags.fakeOutDamage = [{ targetId: "orc", weaponKey: "flintlock-pistol", round: 1, turn: 1 }];
    s.combat.round = 2; s.combat.turn = 0; // gun's last turn started at round 1, turn index 1
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    const aid = circumstance(aidCalls(s)[0]);
    expect(aid).toEqual([expect.objectContaining({ modifier: 1, type: "circumstance" })]);
  });

  it("no +1 without that memory, for another enemy, another weapon, or damage from before its last turn", async () => {
    for (const memory of [undefined, [{ targetId: "other", weaponKey: "flintlock-pistol", round: 1, turn: 1 }], [{ targetId: "orc", weaponKey: "crossbow", round: 1, turn: 1 }], [{ targetId: "orc", weaponKey: "flintlock-pistol", round: 1, turn: 0 }]]) {
      world = installWorld();
      const s = scene();
      if (memory) s.gun.actor.flags.fakeOutDamage = memory;
      s.combat.round = 2; s.combat.turn = 0;
      await rollAndApplyStrike(s.combat, s.ally, s.orc);
      expect(circumstance(aidCalls(s)[0]), JSON.stringify(memory)).toEqual([]);
    }
  });

  it.each([
    ["the target is beyond the first range increment (45 ft vs 40)", { orcX: 9 }],
    ["the weapon is unloaded", { gunOver: { weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] } }],
    ["the Gunslinger has no Fake Out", { gunOver: { feats: [] } }],
    ["the Gunslinger is the attacker's enemy", { gunOver: { disposition: -1 } }],
  ])("is not offered when %s", async (_n, over) => {
    const s = scene(over);
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(aidCalls(s)).toHaveLength(0);
    expect(s.allyStrike.calls[0].modifiers ?? []).toHaveLength(0);
  });

  it("is not offered when the reaction is spent, for the Gunslinger's own attack, or to a Gunslinger who cannot see the target", async () => {
    const spent = scene();
    spent.combat.flags.reactionUsed = { gun: 1 };
    await rollAndApplyStrike(spent.combat, spent.ally, spent.orc);
    expect(aidCalls(spent)).toHaveLength(0);
    world = installWorld();
    const own = scene();
    await rollAndApplyStrike(own.combat, own.gun, own.orc); // the Gunslinger shoots: never its own Fake Out
    expect(aidCalls(own)).toHaveLength(1); // its own attack roll only
    expect(aidCalls(own)[0].consumeAmmo).toBeUndefined(); // an ordinary Strike, not the Aid roll
    expect(own.combat.flags.reactionUsed).toBeUndefined();
    world = installWorld();
    const blind = scene();
    blind.combat.flags.detection = { orc: { gun: "hidden" } }; // stateFor(matrix, targetId, reactorId): the Gunslinger cannot see the orc
    await rollAndApplyStrike(blind.combat, blind.ally, blind.orc);
    expect(aidCalls(blind)).toHaveLength(0);
  });

  it("fires once per round: a second ally attack finds the reaction spent", async () => {
    const s = scene();
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(aidCalls(s)).toHaveLength(1);
    expect(s.allyStrike.calls).toHaveLength(2);
  });

  it("a drifted Fake Out text disables it (the description-hash pin)", async () => {
    const s = scene();
    s.gun.actor.items.find((i) => i.name === "Fake Out").system.description.value += "<p>Changed.</p>";
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(aidCalls(s)).toHaveLength(0);
  });

  it("the card names the roll, the DC, the degree and what changed", async () => {
    const s = scene({ aid: { total: 20, natural: 10 } });
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    const card = world.chat.map((c) => c.content ?? "").find((c) => c.includes("Fake Out"));
    expect(card).toMatch(/DC 15/);
    expect(card).toMatch(/\+1 circumstance/);
  });
});

describe("Fake Out through the variant Strike function (the real applyAgentDecision Strike candidate)", () => {
  it("adds its modifier to the ally's variant roll beside any modifier the caller passed", async () => {
    const s = scene({ aid: { total: 26, natural: 12 } });
    s.combat.combatant = s.ally;
    await applyAgentDecision(s.combat, "archer", "strike:shortbow:orc");
    expect(aidCalls(s)).toHaveLength(1);
    expect(circumstance(s.allyStrike.calls[0])).toEqual([expect.objectContaining({ modifier: 2, type: "circumstance" })]);
    expect(s.combat.flags.reactionUsed).toEqual({ gun: 1 });
  });

  it("a failure adds nothing; a target past the first increment is not offered", async () => {
    const s = scene({ aid: { total: 12, natural: 5 } });
    s.combat.combatant = s.ally;
    await applyAgentDecision(s.combat, "archer", "strike:shortbow:orc");
    expect(s.allyStrike.calls[0].modifiers ?? []).toHaveLength(0);
    world = installWorld();
    const far = scene({ orcX: 9 });
    far.combat.combatant = far.ally;
    await applyAgentDecision(far.combat, "archer", "strike:shortbow:orc");
    expect(aidCalls(far)).toHaveLength(0);
  });
});

describe("recordFakeOutDamage: the stamp a damaging Strike leaves", () => {
  const tracked = (over = {}) => ({ kind: "strike", damaged: 7, limb: "flintlock-pistol", attacker: null, target: { id: "orc" }, ...over });

  it("stamps (round, turn) on the Gunslinger's actor for that target and weapon, and keeps the older entries", async () => {
    const { recordFakeOutDamage } = await load();
    const gun = gunslinger({ feats: ["fake-out"] });
    const combat = combatOf([gun], { round: 3, turn: 0 });
    await recordFakeOutDamage(combat, tracked({ attacker: gun }));
    await recordFakeOutDamage(combat, tracked({ attacker: gun, target: { id: "troll" } }));
    expect(gun.actor.flags.fakeOutDamage).toEqual([
      { targetId: "orc", weaponKey: "flintlock-pistol", round: 3, turn: 0 },
      { targetId: "troll", weaponKey: "flintlock-pistol", round: 3, turn: 0 },
    ]);
  });
  it.each([
    ["no damage dealt", { damaged: 0 }],
    ["a save, not a Strike", { kind: "save" }],
    ["no weapon", { limb: null }],
  ])("writes nothing for %s", async (_n, over) => {
    const { recordFakeOutDamage } = await load();
    const gun = gunslinger({ feats: ["fake-out"] });
    await recordFakeOutDamage(combatOf([gun]), tracked({ attacker: gun, ...over }));
    expect(gun.actor.flags.fakeOutDamage).toBeUndefined();
  });
  it("writes nothing for an attacker without Fake Out, and prunes entries older than two rounds", async () => {
    const { recordFakeOutDamage } = await load();
    const plain = gunslinger({ feats: [] });
    await recordFakeOutDamage(combatOf([plain]), tracked({ attacker: plain }));
    expect(plain.actor.flags.fakeOutDamage).toBeUndefined();
    const gun = gunslinger({ feats: ["fake-out"] });
    gun.actor.flags.fakeOutDamage = [{ targetId: "old", weaponKey: "x", round: 1, turn: 0 }];
    await recordFakeOutDamage(combatOf([gun], { round: 5 }), tracked({ attacker: gun }));
    expect(gun.actor.flags.fakeOutDamage.map((e) => e.targetId)).toEqual(["orc"]);
  });
});
