/**
 * #3391 (live re-check, v0.134.506): #3654's tests handed the unlock check a READY blast config with the aura down. Live, pf2e's
 * ElementalBlast builds its configs from `flags.pf2e.kineticist.elementalBlast`, which each Gate writes only under the predicate
 * `self:effect:kinetic-aura` (pf2e 8.7.2 air-gate.json), so with the aura down the class returns its single NOT-ready fallback and
 * Channel Elements was never offered after an overflow impulse. Live shapes here: that fallback config, the gate item's rule source,
 * an actor with no `combat` getter (pf2e's ActorPF2e has `combatant`/`inCombat` only), and a game.combat on another round than the
 * acting combat's.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import { computeKineticAuraEntries } from "../scripts/dungeon-combat.mjs";
import { kineticist, foe, turn, slugItem } from "./helpers/elemental-blast-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

afterEach(() => { delete globalThis.game; });

const channel = { ...slugItem("channel-elements", "action"), id: "ce1", system: { slug: "channel-elements", actions: { value: 1 } } };
const airRule = { key: "ActiveEffectLike", mode: "override", path: "flags.system.kineticist.elementalBlast.air", predicate: ["self:effect:kinetic-aura", { not: "battle-form" }], priority: 19, value: { damageTypes: ["electricity", "slashing"], dieFaces: 6, element: "air", label: "Air", range: 60 } };
const NOT_READY = { ready: false, element: "fire", dieFaces: 6, label: "Elemental Blast", actionCost: 1, damageTypes: [{ value: "fire", label: "", icon: "", selected: true }], range: { increment: null, max: 30, label: "" } };

function liveActor({ auraChannelRound = 1, rules = [airRule] } = {}) {
  const actor = kineticist({ aura: false, elements: ["air"], live: false });
  delete actor.combat; // ActorPF2e has no `combat`
  const gate = actor.itemTypes.feat.find((i) => i.slug === "air-gate");
  gate.system = { ...gate.system, rules };
  actor.itemTypes.action = [...actor.itemTypes.action, channel];
  actor.getFlag = (scope, key) => (key === "auraChannelRound" ? auraChannelRound : undefined);
  actor.items = [...actor.itemTypes.feat, ...actor.itemTypes.action]; // the world actor's items include the gate
  return actor;
}
const installAuraDownBlast = ({ gameCombatRound = 1 } = {}) => {
  globalThis.game = {
    combat: { round: gameCombatRound },
    pf2e: { ElementalBlast: class { constructor(actor) { this.actor = actor; this.item = { id: "eb1", slug: "elemental-blast", system: { traits: { value: ["attack", "impulse"] } } }; this.configs = [NOT_READY]; } } },
  };
};

describe("Channel Elements after an overflow impulse took the aura down (live state, #3391)", () => {
  it("is offered in round 2 although pf2e's blast configs are empty with the aura down", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    expect(computeKineticAuraEntries(liveActor(), [foe()], turn(3), 5, 2).map((e) => e.slug)).toEqual(["channel-elements"]);
  });
  it("reads the acting combat's round, not game.combat's (stale round 1 would block the once-per-round gate)", () => {
    installAuraDownBlast({ gameCombatRound: 1 });
    expect(computeKineticAuraEntries(liveActor(), [foe()], turn(3), 5, 2).map((e) => e.slug)).toEqual(["channel-elements"]);
  });
  it("control: no enemy in range => not offered", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    expect(computeKineticAuraEntries(liveActor(), [foe({ distanceFeet: 500, distanceSquares: 100 })], turn(3), 5, 2)).toEqual([]);
  });
  it("control: channelled this round => not offered", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    expect(computeKineticAuraEntries(liveActor({ auraChannelRound: 2 }), [foe()], turn(3), 5, 2)).toEqual([]);
  });
  it("control: no gate blast rule => nothing to unlock", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    expect(computeKineticAuraEntries(liveActor({ rules: [] }), [foe()], turn(3), 5, 2)).toEqual([]);
  });
  it("control: aura up => not offered", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    const a = liveActor();
    a.itemTypes.effect = [slugItem("effect-kinetic-aura", "effect")];
    a.items = [...a.items, ...a.itemTypes.effect];
    expect(computeKineticAuraEntries(a, [foe()], turn(3), 5, 2)).toEqual([]);
  });
});

describe("gate blast rules are read narrowly (#3391)", () => {
  it("ignores a blast-path rule on a non-gate item", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    const a = liveActor({ rules: [] });
    a.items = [...a.items, { slug: "weapon-infusion", system: { slug: "weapon-infusion", rules: [airRule] } }];
    expect(computeKineticAuraEntries(a, [foe()], turn(3), 5, 2)).toEqual([]);
  });
  it("ignores a gate rule whose value is not a blast config", () => {
    installAuraDownBlast({ gameCombatRound: 2 });
    expect(computeKineticAuraEntries(liveActor({ rules: [{ ...airRule, value: "air" }] }), [foe()], turn(3), 5, 2)).toEqual([]);
  });
  it("the combat loop passes the acting combat's round (source pin)", () => {
    expect(readCombatSource()).toContain("computeKineticAuraEntries(combatant.actor, featTargetOpponents, turnState, gridDistanceFt, combat.round)");
  });
});
