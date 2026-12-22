import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { turnState, lowerHpOnDamage } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { T } from "./helpers/strike-plus-texts.mjs";

// #978: the executors of the five strike-plus shapes, end to end through the
// real getPendingAgentTurn rebuild with persisted picks. Descriptions are the
// real compendium text (or marked synthetic in npc-strike-shapes-978.test.mjs).

beforeEach(() => installStrikeGlobals());

const MID = "pf2e-dungeon-crawl";
const logOf = (combat) => combat.getFlag(MID, "agentLog").at(-1);

describe("lastActionFollowUp executor (Spreading Flames)", () => {
  function board({ weaponTypes = ["fire"], outcomes = ["success"] } = {}) {
    const claw = strike("claw", { damageTypes: weaponTypes, outcomes });
    const item = ability({ name: "Spreading Flames", description: T.spreadingFlames });
    const pc = lowerHpOnDamage(opponent("pc", 2, 1)); // #3058: the follow-up needs a fire Strike that dealt damage
    const near = opponent("near", 2, 2);
    const far = opponent("far", 8, 1);
    const ally = opponent("ally", 3, 1, { disposition: -1 });
    const { npc, combat } = setup({ item, strikes: [claw], opponents: [pc, near, far], allies: [ally], picks: [{ type: "npcStrike", slug: "spreading-flames", targetId: "pc" }] });
    npc.actor.saves = pc.actor.saves;
    return { claw, item, pc, near, far, ally, npc, combat };
  }

  it("is not offered before any Strike, then offered after a fire Strike, and hits the creatures adjacent to the struck target", async () => {
    const { pc, near, far, ally, combat, claw } = board();
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toEqual([]);
    await applyAgentDecision(combat, "npc", "strike:claw:pc", "r");
    expect(claw.variants[0].roll).toHaveBeenCalledTimes(1);
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "lastActionFollowUp", targetId: "pc", targetIds: ["pc"] })]);
    pc.actor.applyDamage.mockClear();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    // one 3d6 roll, each adjacent creature's own basic Reflex save (DC 19)
    expect(near.actor.saves.reflex.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 19 } }));
    expect(near.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "3d6[fire]" }), outcome: "failure" }));
    expect(ally.actor.applyDamage).toHaveBeenCalled();
    expect([...near.actor.applyDamage.mock.calls[0][0].rollOptions], "#3385: Spreading Flames' @Damage has no options:area-damage in the pack").toEqual([]);
    expect(far.actor.applyDamage).not.toHaveBeenCalled();
    // "adjacent to that target": the struck creature itself is not in the area
    expect(pc.actor.applyDamage).not.toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "3d6[fire]" }) }));
    // not an attack: MAP stays at the one Strike's step; two actions spent in all
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 1 });
  });

  it("a Strike that dealt cold damage, or missed, never offers it", async () => {
    const cold = board({ weaponTypes: ["cold"] });
    await applyAgentDecision(cold.combat, "npc", "strike:claw:pc", "r");
    expect((await getPendingAgentTurn(cold.combat)).npcStrikeVocabulary).toEqual([]);
    installStrikeGlobals();
    const miss = board({ outcomes: ["failure"] });
    await applyAgentDecision(miss.combat, "npc", "strike:claw:pc", "r");
    expect((await getPendingAgentTurn(miss.combat)).npcStrikeVocabulary).toEqual([]);
  });

  it("a stale record (the next action was a Stride) makes it unavailable and a stale pick spends nothing", async () => {
    const { combat, near, far } = board();
    await applyAgentDecision(combat, "npc", "strike:claw:pc", "r");
    await applyAgentDecision(combat, "npc", "stride:approach:far", "r");
    expect(turnState(combat).lastAction.type).toBe("stride");
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toEqual([]);
    const before = turnState(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(near.actor.applyDamage).not.toHaveBeenCalled();
    expect(far.actor.applyDamage).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(before.actionsRemaining);
  });
});

describe("multiStrikeVariant executor", () => {
  it("Hungry Flurry: four Strikes at an explicit -2 penalty, each against a different target, all at the current MAP which then rises by four", async () => {
    const leaf = strike("leaf");
    const item = ability({ name: "Hungry Flurry", description: T.hungryFlurry, cost: 2 });
    const foes = [opponent("a", 2, 1), opponent("b", 2, 2), opponent("c", 1, 2), opponent("d", 0, 1)];
    const { combat } = setup({ item, strikes: [leaf], opponents: foes, picks: [{ type: "npcStrike", slug: "hungry-flurry", targetId: "a" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary.find((v) => v.targetId === "a").targetIds).toEqual(["a", "b", "c", "d"]);
    expect(pending.npcStrikeVocabulary[0].summary).toBe("4 leaf Strikes at -2, one on each of a, b, c and d; MAP rises after all of them");
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:a,b,c,d", "r");
    expect(leaf.variants[0].roll).toHaveBeenCalledTimes(4);
    expect(leaf.variants[1].roll).not.toHaveBeenCalled();
    for (const call of leaf.variants[0].roll.mock.calls) {
      expect(call[0].modifiers).toEqual([expect.objectContaining({ modifier: -2, type: "untyped" })]);
    }
    const targetsHit = leaf.variants[0].roll.mock.calls.map((c) => c[0].target.document);
    expect(new Set(targetsHit).size).toBe(4);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 4 });
    expect(logOf(combat).result.text).toBe("a: hit; b: hit; c: hit; d: hit");
  });

  it("with fewer foes in reach than Strikes it makes one per foe", async () => {
    const leaf = strike("leaf");
    const item = ability({ name: "Hungry Flurry", description: T.hungryFlurry, cost: 2 });
    const { combat } = setup({ item, strikes: [leaf], opponents: [opponent("a", 2, 1), opponent("b", 2, 2)], picks: [{ type: "npcStrike", slug: "hungry-flurry", targetId: "a" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:a,b", "r");
    expect(leaf.variants[0].roll).toHaveBeenCalledTimes(2);
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  it("without the deferral sentence the normal MAP escalation applies per Strike", async () => {
    const leaf = strike("leaf");
    const text = T.hungryFlurry.replace(/ These attacks.*<\/p>/, "</p>");
    const item = ability({ name: "Hungry Flurry", description: text, cost: 2 });
    const { combat } = setup({ item, strikes: [leaf], opponents: [opponent("a", 2, 1), opponent("b", 2, 2)], picks: [{ type: "npcStrike", slug: "hungry-flurry", targetId: "a" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:a,b", "r");
    expect(leaf.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(leaf.variants[1].roll).toHaveBeenCalledTimes(1);
  });

  it("different maws against the same target: one Strike per maw; the flat all-hit rider lands only when every Strike hit", async () => {
    const maws = ["acid-maw", "flame-maw", "shock-maw"].map((slug) => strike(slug, { outcomes: ["success"] }));
    const item = ability({ name: "Double Maw", description: T.flatRider, cost: 2 });
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item, strikes: maws, opponents: [pc], picks: [{ type: "npcStrike", slug: "double-maw", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(maws[0].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(maws[1].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(maws[2].variants[0].roll).not.toHaveBeenCalled();
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "2d6[slashing]" }) }));
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 2 });
  });

  it("the all-hit rider is skipped when one Strike missed", async () => {
    const acid = strike("acid-maw", { outcomes: ["success"] });
    const flame = strike("flame-maw", { outcomes: ["failure"] });
    const item = ability({ name: "Double Maw", description: T.flatRider, cost: 2 });
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item, strikes: [acid, flame], opponents: [pc], picks: [{ type: "npcStrike", slug: "double-maw", targetId: "pc" }] });
    pc.actor.applyDamage.mockClear();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.applyDamage).not.toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "2d6[slashing]" }) }));
  });

  it("is not offered when the creature lacks enough distinct maws", async () => {
    const item = ability({ name: "Double Maw", description: T.flatRider, cost: 2 });
    const { combat } = setup({ item, strikes: [strike("acid-maw")], opponents: [opponent("pc", 2, 1)], picks: [] });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toEqual([]);
  });
});

describe("eachInReach executor (Thrash)", () => {
  const ring = [[2, 1], [2, 2], [1, 2], [0, 1], [0, 0], [1, 0], [2, 0], [0, 2]];

  it("worm: limbs go to the most hurt enemies first (jaws, then stinger), the body takes the rest; MAP rises only afterwards", async () => {
    const jaws = strike("jaws");
    const stinger = strike("stinger");
    const body = strike("body");
    const item = ability({ name: "Thrash", description: T.thrashWorm, cost: 2 });
    const foes = [opponent("a", 2, 1, { hp: 30 }), opponent("b", 2, 2, { hp: 10 }), opponent("c", 1, 2, { hp: 20 }), opponent("d", 0, 1, { hp: 40 }), opponent("far", 9, 1, { hp: 1 })];
    const { combat } = setup({ item, strikes: [jaws, stinger, body], opponents: foes, picks: [{ type: "npcStrike", slug: "thrash", targetId: "b" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary).toHaveLength(1);
    expect(pending.npcStrikeVocabulary[0].targetIds).toEqual(["b", "c", "a", "d"]);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:b,c,a,d", "r");
    const target = (s) => s.variants[0].roll.mock.calls.map((c) => c[0].target.document);
    expect(target(jaws)).toEqual([foes[1].token]);
    expect(target(stinger)).toEqual([foes[2].token]);
    expect(target(body)).toEqual([foes[0].token, foes[3].token]);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 4 });
    expect(logOf(combat).result.text).toContain("b: jaws: hit");
  });

  it("mukradi: every Strike takes the flat -2 circumstance penalty AND the deferred MAP (the two never substitute for each other)", async () => {
    const maws = ["acid-maw", "flame-maw", "shock-maw"].map((slug) => strike(slug));
    const tail = strike("tail-lash");
    const leg = strike("leg");
    const item = ability({ name: "Thrash", description: T.thrashMukradi, cost: 2 });
    const foes = ring.slice(0, 6).map(([x, y], i) => opponent(`f${i}`, x, y, { hp: 10 + i }));
    const { combat } = setup({ item, strikes: [...maws, tail, leg], opponents: foes, picks: [{ type: "npcStrike", slug: "thrash", targetId: "f0" }] });
    await applyAgentDecision(combat, "npc", `npcStrike:ab1:${foes.map((f) => f.id).join(",")}`, "r");
    const all = [...maws, tail, leg];
    const calls = all.flatMap((s) => s.variants[0].roll.mock.calls);
    expect(calls).toHaveLength(6);
    for (const call of calls) expect(call[0].modifiers).toEqual([expect.objectContaining({ modifier: -2, type: "circumstance" })]);
    for (const s of all) {
      expect(s.variants[1].roll).not.toHaveBeenCalled();
      expect(s.variants[2].roll).not.toHaveBeenCalled();
    }
    // three maws once each, the tail once, the leg takes the remaining two
    expect(maws.map((m) => m.variants[0].roll.mock.calls.length)).toEqual([1, 1, 1]);
    expect(tail.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(leg.variants[0].roll).toHaveBeenCalledTimes(2);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 6 });
  });

  it("is not offered with no enemy in reach", async () => {
    const item = ability({ name: "Thrash", description: T.thrashWorm, cost: 2 });
    const { combat } = setup({ item, strikes: [strike("jaws"), strike("stinger"), strike("body")], opponents: [opponent("far", 9, 1)], picks: [] });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toEqual([]);
  });
});

describe("strikeWithAreaSave executor (Wind Strike)", () => {
  function board({ saveOutcome = "failure" } = {}) {
    const ranseur = strike("ranseur");
    const item = ability({ name: "Wind Strike", description: T.windStrikeInline, cost: 2 });
    const pc = opponent("pc", 2, 1, { saveOutcome });
    const mid = opponent("mid", 4, 1, { saveOutcome });
    const far = opponent("far", 9, 1, { saveOutcome });
    const giant = opponent("giant", 1, 3, { disposition: -1, saveOutcome });
    giant.name = "Cloud Giant Brute";
    giant.actor.name = "Cloud Giant Brute";
    const kin = opponent("kin", 1, 2, { disposition: -1, saveOutcome });
    const { npc, combat } = setup({ item, strikes: [ranseur], opponents: [pc, mid, far], allies: [giant, kin], picks: [{ type: "npcStrike", slug: "wind-strike", targetId: "pc" }] });
    return { ranseur, item, pc, mid, far, giant, kin, npc, combat };
  }

  it("Strikes the target (extra damage and Deafened on a hit), then every creature in the 20-ft emanation but the excluded ancestry saves", async () => {
    const { ranseur, pc, mid, far, giant, kin, combat } = board();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(ranseur.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "4d8[bludgeoning]" }) }));
    expect(pc.actor.increaseCondition).toHaveBeenCalledWith("deafened");
    for (const c of [pc, mid, kin]) expect(c.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 30 } }));
    expect(far.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(giant.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    // failed save: knocked prone
    expect(mid.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(kin.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 1 });
  });

  it("a successful save leaves the creature unaffected", async () => {
    const { mid, combat } = board({ saveOutcome: "success" });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(mid.actor.increaseCondition).not.toHaveBeenCalledWith("prone");
  });

  it("the area applies whether or not the Strike hits", async () => {
    const { ranseur, mid, pc, combat } = board();
    for (const variant of ranseur.variants) {
      variant.roll = vi.fn(async () => {
        game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } }, rolls: [{ total: 5, dice: [{ faces: 20, results: [{ result: 5, active: true }] }] }] });
      });
    }
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.applyDamage).not.toHaveBeenCalledWith(expect.objectContaining({ damage: expect.objectContaining({ formula: "4d8[bludgeoning]" }) }));
    expect(mid.actor.increaseCondition).toHaveBeenCalledWith("prone");
  });

  it("offers one entry per Strike target in reach; the actor-centered emanation catches the same creatures for each", async () => {
    const { combat } = board();
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary.map((v) => v.targetId)).toEqual(["pc"]);
  });
});

describe("strikePlusSelfBuff executor", () => {
  it("a hit grants the Quickened-restricted extra action for this turn", async () => {
    const bite = strike("bite");
    const item = ability({ name: "Suck Blood", description: T.suckBloodStrike });
    const { combat } = setup({ item, strikes: [bite], opponents: [opponent("pc", 2, 1)], picks: [{ type: "npcStrike", slug: "suck-blood", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(turnState(combat).extraActions).toEqual([{ count: 1, restrictTo: ["strike", "stride"], expiresAt: { round: 1, turn: 0 } }]);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 1 });
  });

  it("a miss grants nothing", async () => {
    const bite = strike("bite", { outcomes: ["failure"] });
    const item = ability({ name: "Suck Blood", description: T.suckBloodStrike });
    const { combat } = setup({ item, strikes: [bite], opponents: [opponent("pc", 2, 1)], picks: [{ type: "npcStrike", slug: "suck-blood", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(turnState(combat).extraActions).toEqual([]);
  });

  it("a +2 circumstance AC bonus becomes a timed effect on the NPC itself", async () => {
    const tail = strike("tail");
    const item = ability({ name: "Sudden Retreat", description: T.acBonusStrike });
    const { npc, combat } = setup({ item, strikes: [tail], opponents: [opponent("pc", 2, 1)], picks: [{ type: "npcStrike", slug: "sudden-retreat", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    const created = npc.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]);
    expect(created).toEqual([expect.objectContaining({ type: "effect", system: expect.objectContaining({ rules: [expect.objectContaining({ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 })] }) })]);
  });
});

describe("Pull Apart override executor", () => {
  function board({ saveOutcome, outcomes = ["success"], targetType = "npc" }) {
    const maws = ["acid-maw", "flame-maw"].map((slug) => strike(slug, { outcomes }));
    const item = ability({ name: "Pull Apart", description: T.pullApart, cost: 2 });
    const pc = opponent("pc", 2, 1, { saveOutcome });
    pc.actor.type = targetType;
    const { combat } = setup({ item, strikes: maws, opponents: [pc], picks: [{ type: "npcStrike", slug: "pull-apart", targetId: "pc" }] });
    return { maws, pc, combat };
  }

  it("both hit: the extra damage is a basic Fortitude save (halved on a success)", async () => {
    const { pc, combat, maws } = board({ saveOutcome: "success" });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(maws[0].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(maws[1].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(pc.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 36 } }));
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ outcome: "success", damage: expect.objectContaining({ total: 3 }) }));
    expect(pc.actor.applyDamage.mock.calls.at(-1)[0].rollOptions, "#3385: the Pull Apart rider hits the one target").toBeUndefined();
    expect(pc.toggleDefeated).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 2 });
  });

  it("a critical failure tears an NPC apart: it is defeated", async () => {
    const { pc, combat } = board({ saveOutcome: "criticalFailure" });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ outcome: "criticalFailure", damage: expect.objectContaining({ total: 12 }) }));
    expect(pc.toggleDefeated).toHaveBeenCalled();
    expect(logOf(combat).result.text).toContain("torn to pieces");
  });

  it("a character is not silently killed: it goes to dying and the GM is told", async () => {
    const { pc, combat } = board({ saveOutcome: "criticalFailure", targetType: "character" });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.increaseCondition).toHaveBeenCalledWith("dying");
    expect(JSON.stringify(logOf(combat))).toContain("dies");
  });

  it("when a Strike misses, nothing of the rider happens", async () => {
    const { pc, combat } = board({ saveOutcome: "criticalFailure", outcomes: ["failure"] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(pc.toggleDefeated).not.toHaveBeenCalled();
  });
});

describe("restricted extra action end to end (Quickened from Suck Blood)", () => {
  function board() {
    const bite = strike("bite");
    const item = ability({ name: "Suck Blood", description: T.suckBloodStrike });
    const pc = opponent("pc", 2, 1);
    const far = opponent("far", 9, 1);
    const { combat } = setup({ item, strikes: [bite], opponents: [pc, far], actionsRemaining: 1, picks: [{ type: "npcStrike", slug: "suck-blood", targetId: "pc" }] });
    return { bite, combat };
  }

  it("the turn continues on the extra action with only Strike/Stride/end turn on offer; spending it ends the turn", async () => {
    const { bite, combat } = board();
    const next = await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 0 });
    expect(next).not.toBeNull();
    expect(new Set(next.candidates.map((c) => c.type))).toEqual(new Set(["strike", "stride", "endTurn"]));
    const after = await applyAgentDecision(combat, "npc", "strike:bite:pc", "r");
    expect(bite.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(after).toBeNull();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 0, extraActions: [] });
  });

  it("an extra action past its expiresAt vanishes from the budget", async () => {
    const { combat } = board();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    combat.turn = 1;
    const flag = combat.getFlag("pf2e-dungeon-crawl", "agentTurnState");
    flag.turn = 1;
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.map((c) => c.type)).toEqual(["endTurn"]);
  });
});
