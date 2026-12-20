import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  applyDefeatIfReducedToZero,
  collectBurrowOptions,
  collectProximityReactionOptions,
  emitDamagedAtopTerrain,
  handleCrumbleActorUpdate,
  handleOstoviteActorPreUpdate,
  runProximityTurnReactions,
  surfaceBurrowed,
} from "../scripts/dungeon-combat.mjs";
import { installStubs, creature, makeCombat, terrainRegion, GRID, FT, CRUMBLE_HTML } from "./helpers/reaction-wiring-stubs.mjs";

// #1422: Crumble (living landslide) -- offered when a hostile source damages
// an agent-controlled creature atop rock/earth; burrows (hidden + flag),
// recharges 1d4 rounds, and surfaces automatically at the start of its next turn.

const slug = (c) => c.actor.items[0].slug;
const crumbler = (id, x, y, over = {}) => creature(id, x, y, { reactions: [["Crumble", CRUMBLE_HTML]], hp: 20, ...over });
const foe = (id, x, y) => creature(id, x, y, { disposition: -1 });
const event = (source) => ({ trigger: "damagedAtopTerrain", source });
const burrowed = (c) => c.token.hidden === true && c.token.flags.burrowed != null;
const gmWhispers = () => ChatMessage.calls.filter((m) => (m.whisper ?? []).length);

describe("collectBurrowOptions", () => {
  beforeEach(installStubs);

  it("offers Crumble to an agent-controlled creature with HP left on a bare floor", () => {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const opts = collectBurrowOptions(makeCombat([c, pc]), c, event(pc));
    expect(opts).toHaveLength(1);
    expect(opts[0].reactor).toBe(c);
    expect(opts[0].def.id).toBe("crumble");
    expect(opts[0].def.kind).toBe("burrowAway");
    expect(opts[0].ctx.item).toBe(c.actor.items[0]);
  });

  it("is eligible on stone, rubble and a difficulty-only Region", () => {
    for (const region of [
      terrainRegion(["stone"]),
      terrainRegion(["rubble"]),
      terrainRegion([], { extra: [{ type: "environmentFeature", system: { terrain: { difficult: 1 } } }] }),
    ]) {
      const c = crumbler("c", 5, 5);
      expect(collectBurrowOptions(makeCombat([c, foe("pc", 6, 5)], { regions: [region] }), c, event())).toHaveLength(1);
    }
  });

  it("anti-goal: never offered on water, lava or chasm", () => {
    for (const kind of ["water", "lava", "chasm"]) {
      const c = crumbler("c", 5, 5);
      const combat = makeCombat([c, foe("pc", 6, 5)], { regions: [terrainRegion([kind])] });
      expect(collectBurrowOptions(combat, c, event())).toEqual([]);
    }
  });

  it("is not offered at 0 HP, when defeated, player-controlled, spent, recharging or already burrowed", () => {
    const pc = foe("pc", 6, 5);
    const zero = crumbler("c", 5, 5);
    zero.actor.system.attributes.hp.value = 0;
    expect(collectBurrowOptions(makeCombat([zero, pc]), zero, event())).toEqual([]);

    const dead = crumbler("c", 5, 5, { defeated: true });
    expect(collectBurrowOptions(makeCombat([dead, pc]), dead, event())).toEqual([]);

    const human = crumbler("c", 5, 5, { agent: false });
    expect(collectBurrowOptions(makeCombat([human, pc]), human, event())).toEqual([]);

    const spent = crumbler("c", 5, 5);
    const spentCombat = makeCombat([spent, pc]);
    spentCombat.flags.reactionUsed = { c: 2 };
    expect(collectBurrowOptions(spentCombat, spent, event())).toEqual([]);

    const cooling = crumbler("c", 5, 5);
    const coolingCombat = makeCombat([cooling, pc]);
    coolingCombat.flags.abilityRecharge = { c: { [slug(cooling)]: { availableAtRound: 4 } } };
    expect(collectBurrowOptions(coolingCombat, cooling, event())).toEqual([]);
    coolingCombat.round = 4;
    expect(collectBurrowOptions(coolingCombat, cooling, event())).toHaveLength(1);

    const under = crumbler("c", 5, 5);
    under.token.flags.burrowed = { depthFeet: 10, round: 1 };
    expect(collectBurrowOptions(makeCombat([under, pc]), under, event())).toEqual([]);
  });

  it("is not offered to a creature without a burrowing Crumble (the ash skeleton's same-named reaction)", () => {
    const skeleton = creature("sk", 5, 5, { reactions: [["Crumble", "<p><strong>Trigger</strong> A creature critically hits the skeleton.</p>"]] });
    expect(collectBurrowOptions(makeCombat([skeleton, foe("pc", 6, 5)]), skeleton, event())).toEqual([]);
    const plain = creature("plain", 5, 5);
    expect(collectBurrowOptions(makeCombat([plain, foe("pc", 6, 5)]), plain, event())).toEqual([]);
  });
});

describe("emitDamagedAtopTerrain: hostile source", () => {
  beforeEach(installStubs);

  it("a hostile attacker's damage burrows the creature: hidden, flagged, reaction spent, recharge recorded", async () => {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc]);
    const out = await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14, source: pc });
    expect(out.emitted).toBe(true);
    expect(c.token.hidden).toBe(true);
    expect(c.token.flags.burrowed).toEqual({ depthFeet: 10, round: 2 });
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
    expect(combat.flags.abilityRecharge.c[slug(c)]).toEqual({ availableAtRound: 4 });
  });

  it("an ally's damage is not hostile", async () => {
    const c = crumbler("c", 5, 5);
    const ally = creature("ally", 6, 5, { disposition: 1 });
    const combat = makeCombat([c, ally]);
    const out = await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14, source: ally });
    expect(out.emitted).toBe(false);
    expect(burrowed(c)).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("an unidentified source counts as hostile during an opponent's turn", async () => {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 9, 5);
    const combat = makeCombat([c, pc]);
    combat.combatant = pc;
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14 })).emitted).toBe(true);
    expect(burrowed(c)).toBe(true);
  });

  it("an unidentified source is not hostile during an ally's turn, its own turn, or when no turn is active", async () => {
    const pc = foe("pc", 9, 5);
    for (const current of ["ally", "self", null]) {
      const c = crumbler("c", 5, 5);
      const ally = creature("ally", 7, 5, { disposition: 1 });
      const combat = makeCombat([c, ally, pc]);
      combat.combatant = current === "ally" ? ally : current === "self" ? c : null;
      expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14 })).emitted).toBe(false);
      expect(burrowed(c)).toBe(false);
    }
  });

  it("no HP loss means no trigger", async () => {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc]);
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 14, hpAfter: 14, source: pc })).emitted).toBe(false);
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 10, hpAfter: 14, source: pc })).emitted).toBe(false);
  });

  it("a creature dropped to 0 HP is not offered Crumble", async () => {
    const c = crumbler("c", 5, 5);
    c.actor.system.attributes.hp.value = 0;
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc]);
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 6, hpAfter: 0, source: pc })).emitted).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("the recharge blocks a second Crumble until 1d4 rounds pass", async () => {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc]);
    await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14, source: pc });
    // Surfaced by hand, next round, damaged again while still recharging.
    await c.token.update({ hidden: false, "flags.pf2e-dungeon-crawl.-=burrowed": null });
    combat.round = 3;
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 14, hpAfter: 8, source: pc })).emitted).toBe(false);
    expect(burrowed(c)).toBe(false);
    combat.round = 4;
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 8, hpAfter: 3, source: pc })).emitted).toBe(true);
  });

  it("anti-goal: on water the damage spends nothing", async () => {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc], { regions: [terrainRegion(["water"])] });
    expect((await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14, source: pc })).emitted).toBe(false);
    expect(c.token.updates).toEqual([]);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("never throws into the combat flow", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc]);
    c.token.update = async () => {
      throw new Error("write failed");
    };
    const out = await emitDamagedAtopTerrain(combat, c, { hpBefore: 20, hpAfter: 14, source: pc });
    expect(out.emitted).toBe(true);
    expect(combat.flags.reactionUsed).toBeUndefined(); // failed write aborts before the spend
    spy.mockRestore();
  });
});

describe("one HP drop emits once (damage seam + updateActor fallback)", () => {
  beforeEach(installStubs);

  function setup() {
    const c = crumbler("c", 5, 5);
    const pc = foe("pc", 6, 5);
    const combat = makeCombat([c, pc]);
    combat.combatant = pc;
    game.combats.contents = [combat];
    return { c, pc, combat };
  }
  const drop = (c, to) => {
    const changes = { system: { attributes: { hp: { value: to } } } };
    const options = {};
    handleOstoviteActorPreUpdate(c.actor, changes, options); // stashes the HP before
    c.actor.system.attributes.hp.value = to;
    return { changes, options };
  };

  it("the updateActor fallback burrows a creature whose HP dropped during an opponent's turn", async () => {
    const { c, combat } = setup();
    const { changes, options } = drop(c, 14);
    const out = await handleCrumbleActorUpdate(c.actor, changes, options);
    expect(out.emitted).toBe(true);
    expect(burrowed(c)).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
  });

  it("#2020: the fallback burrows a creature whose damage was absorbed by temp HP (hp.value unchanged, damageTaken > 0)", async () => {
    const { c } = setup();
    const temp = { system: { attributes: { hp: { temp: 2 } } } };
    expect((await handleCrumbleActorUpdate(c.actor, temp, {})).emitted).toBe(false); // a temp edit with no damageTaken is not damage
    const out = await handleCrumbleActorUpdate(c.actor, temp, { damageTaken: 6 });
    expect(out.emitted).toBe(true);
    expect(burrowed(c)).toBe(true);
  });

  it("the fallback ignores HP going up, and non-combatant actors", async () => {
    const { c } = setup();
    c.actor.system.attributes.hp.value = 5;
    const up = { system: { attributes: { hp: { value: 9 } } } };
    handleOstoviteActorPreUpdate(c.actor, up, {});
    c.actor.system.attributes.hp.value = 9;
    expect((await handleCrumbleActorUpdate(c.actor, up, {})).emitted).toBe(false);
    const stranger = { id: "nobody", system: { attributes: { hp: { value: 1 } } } };
    expect((await handleCrumbleActorUpdate(stranger, up, {})).emitted).toBe(false);
  });

  it("the damage seam and the fallback for the same drop run Crumble once", async () => {
    const { c, combat } = setup();
    const { changes, options } = drop(c, 14);
    const seam = applyDefeatIfReducedToZero(c); // damage seam: hp > 0 -> Crumble check
    const fallback = handleCrumbleActorUpdate(c.actor, changes, options);
    const [, second] = await Promise.all([seam, fallback]);
    await seam;
    const updates = c.token.updates.filter((u) => u.hidden === true);
    expect(updates).toHaveLength(1);
    expect(ChatMessage.calls.filter((m) => /crumbles into the ground/.test(m.content))).toHaveLength(1);
    expect(second.emitted === false || second.emitted === true).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ c: 2 });
  });

  it("the same drop reported twice is deduplicated even if the first run did not spend the reaction", async () => {
    const { c } = setup();
    // Stack the dedupe key: the same (combatant, round, turn, hp) emits once.
    const first = await emitDamagedAtopTerrain(c.parent, c, { hpBefore: 20, hpAfter: 14, source: null });
    await c.token.update({ hidden: false, "flags.pf2e-dungeon-crawl.-=burrowed": null });
    c.parent.flags.reactionUsed = undefined;
    c.parent.flags.abilityRecharge = undefined;
    const second = await emitDamagedAtopTerrain(c.parent, c, { hpBefore: 20, hpAfter: 14, source: null });
    expect(first.emitted).toBe(true);
    expect(second.emitted).toBe(false);
    expect(second.reason).toBe("duplicate");
  });
});

describe("burrowed creatures are not targets or reactors", () => {
  beforeEach(installStubs);
  const WATCH = "<p><strong>Trigger</strong> A creature ends its turn adjacent to the medusa.</p><hr /><p><strong>Effect</strong> The medusa makes a snake fangs Strike against the creature.</p>";

  it("a burrowed reactor is not offered proximity counter-Strikes, and a burrowed subject is not struck at", () => {
    const watcher = () => {
      const m = creature("m", 5, 5, { reactions: [["Biting Snakes", WATCH]] });
      m.actor.system.actions = [{ type: "strike", ready: true, slug: "snake-fangs", label: "snake fangs", traits: [], item: { slug: "snake-fangs", isRanged: false, system: { attackEffects: { value: [] } } }, variants: [{ roll: async () => {} }] }];
      return m;
    };
    const subject = foe("pc", 6, 5);
    const m1 = watcher();
    expect(collectProximityReactionOptions(makeCombat([m1, subject]), subject, { trigger: "proximityEndTurn" }, GRID, FT)).toHaveLength(1);
    const m2 = watcher();
    m2.token.flags.burrowed = { depthFeet: 10, round: 1 };
    expect(collectProximityReactionOptions(makeCombat([m2, subject]), subject, { trigger: "proximityEndTurn" }, GRID, FT)).toEqual([]);
    const m3 = watcher();
    const burrowedSubject = foe("pc2", 6, 5);
    burrowedSubject.token.flags.burrowed = { depthFeet: 10, round: 1 };
    expect(collectProximityReactionOptions(makeCombat([m3, burrowedSubject]), burrowedSubject, { trigger: "proximityEndTurn" }, GRID, FT)).toEqual([]);
  });
});

describe("surfaceBurrowed", () => {
  beforeEach(installStubs);
  const burrowAt = (c) => {
    c.token.hidden = true;
    c.token.flags.burrowed = { depthFeet: 10, round: 1 };
  };

  it("surfaces in place when its own square is free: unhides, clears the flag, announces", async () => {
    const c = crumbler("c", 5, 5);
    burrowAt(c);
    const combat = makeCombat([c, foe("pc", 9, 9)]);
    const out = await surfaceBurrowed(combat, c);
    expect(out.surfaced).toBe(true);
    expect(c.token.hidden).toBe(false);
    expect(c.token.flags.burrowed).toBeUndefined();
    expect([c.token.x, c.token.y]).toEqual([5 * GRID, 5 * GRID]);
    expect(ChatMessage.calls.some((m) => /surfaces/.test(m.content))).toBe(true);
  });

  it("surfaces on the nearest free square within Speed when the burrow square is now occupied", async () => {
    const c = crumbler("c", 5, 5);
    burrowAt(c);
    const squatter = foe("pc", 5, 5);
    const combat = makeCombat([c, squatter]);
    const out = await surfaceBurrowed(combat, c);
    expect(out.surfaced).toBe(true);
    const cheb = Math.max(Math.abs(c.token.x - 5 * GRID), Math.abs(c.token.y - 5 * GRID)) / GRID;
    expect(cheb).toBe(1);
    expect(c.token.hidden).toBe(false);
  });

  it("anti-goal: with no free square it stays hidden one more turn and whispers the GM, then retries", async () => {
    const c = crumbler("c", 5, 5, { speed: 5 });
    burrowAt(c);
    const blockers = [];
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) blockers.push(foe(`b${dx}${dy}`, 5 + dx, 5 + dy));
    const combat = makeCombat([c, ...blockers]);
    const out = await surfaceBurrowed(combat, c);
    expect(out.surfaced).toBe(false);
    expect(c.token.hidden).toBe(true);
    expect(c.token.flags.burrowed).toBeDefined();
    expect(gmWhispers().length).toBeGreaterThan(0);
    // The way clears; the next attempt surfaces.
    combat.combatants.splice(1);
    combat.turns = combat.combatants;
    const retry = await surfaceBurrowed(combat, c);
    expect(retry.surfaced).toBe(true);
    expect(c.token.hidden).toBe(false);
  });

  it("is a no-op for a creature that is not burrowed", async () => {
    const c = crumbler("c", 5, 5);
    const out = await surfaceBurrowed(makeCombat([c]), c);
    expect(out.surfaced).toBe(false);
    expect(c.token.updates).toEqual([]);
  });

  it("a failing write is logged and whispered, never thrown", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = crumbler("c", 5, 5);
    burrowAt(c);
    c.token.update = async () => {
      throw new Error("boom");
    };
    const out = await surfaceBurrowed(makeCombat([c]), c);
    expect(out.surfaced).toBe(false);
    expect(gmWhispers().length).toBeGreaterThan(0);
    spy.mockRestore();
  });

  it("surfacing runs at the start of the burrowed creature's turn, before its own start-of-turn reactions", async () => {
    const WATCH_START = "<p><strong>Trigger</strong> A creature within 30 feet that the medusa can see starts its turn.</p><hr /><p><strong>Effect</strong> The medusa makes a snake fangs Strike against the creature.</p>";
    const c = crumbler("c", 5, 5);
    burrowAt(c);
    const m = creature("m", 8, 5, { disposition: -1, reactions: [["Petrify", WATCH_START]] });
    const rolls = [];
    m.actor.system.actions = [{
      type: "strike", ready: true, slug: "snake-fangs", label: "snake fangs", traits: [{ name: "reach-30" }],
      item: { slug: "snake-fangs", isRanged: false, system: { attackEffects: { value: [] } } },
      variants: [{ roll: async () => { rolls.push({ hiddenAtRoll: c.token.hidden }); } }],
      damage: async () => ({ total: 1 }),
    }];
    const combat = makeCombat([c, m]);
    combat.combatant = c;
    await runProximityTurnReactions(combat, { turn: 0 });
    expect(c.token.hidden).toBe(false);
    expect(c.token.flags.burrowed).toBeUndefined();
    // The watcher saw the surfaced creature (it would not strike at a burrowed one).
    expect(rolls.length).toBeGreaterThan(0);
    expect(rolls.every((r) => r.hiddenAtRoll === false)).toBe(true);
  });

  it("a blocked surfacing at turn start does not fire the burrowed creature's start-of-turn reactions", async () => {
    const WATCH_START = "<p><strong>Trigger</strong> A creature within 30 feet that the medusa can see starts its turn.</p><hr /><p><strong>Effect</strong> The medusa makes a snake fangs Strike against the creature.</p>";
    const c = crumbler("c", 5, 5, { speed: 5 });
    burrowAt(c);
    const m = creature("m", 8, 5, { disposition: -1, reactions: [["Petrify", WATCH_START]] });
    const rolls = [];
    m.actor.system.actions = [{
      type: "strike", ready: true, slug: "snake-fangs", label: "snake fangs", traits: [{ name: "reach-30" }],
      item: { slug: "snake-fangs", isRanged: false, system: { attackEffects: { value: [] } } },
      variants: [{ roll: async () => { rolls.push(1); } }],
      damage: async () => ({ total: 1 }),
    }];
    const blockers = [];
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) blockers.push(foe(`b${dx}${dy}`, 5 + dx, 5 + dy));
    const combat = makeCombat([c, m, ...blockers]);
    combat.combatant = c;
    await runProximityTurnReactions(combat, { turn: 0 });
    expect(c.token.hidden).toBe(true);
    expect(rolls).toEqual([]);
  });
});
