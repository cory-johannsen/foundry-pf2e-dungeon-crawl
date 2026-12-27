import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyRevealingLight, applyIronCommandExtraDamage } from "../scripts/combat-leaves.mjs";
import { withSwallowOffGuard } from "../scripts/combat-leaves-3.mjs";
import { withCoverBonus } from "../scripts/dungeon-combat.mjs";
import { applyUntilHealed } from "../scripts/until-healed.mjs";
import { createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import { mirrorImmunity } from "../scripts/immunity-effect.mjs";
import { createMarker } from "../scripts/afflictions.mjs";
import { wiredFamilies, TROOP_EFFECT_VERDICTS } from "../scripts/troop-effect-verdicts.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3489: the persistent effect creators of the verdict record. pf2e puts a troop on the grid as several unlinked tokens, each with its own
// synthetic actor and its own items. LIVE (ops-verifier, Oprak Firestorm Battalion): `combatant.tokens` holds ONE entry; the other segments' actors
// are only reachable as the Array `actor.otherSegments` (own excluded). A "wire" creator puts the effect on every segment; a "oneActor" one
// creates it exactly once.
const MOD = "pf2e-dungeon-crawl";

/** A segment actor in the LIVE shape: itemTypes.effect a real Array a create pushes into (a create resolving [] means pf2e dropped it). */
function segmentActor(id, { troop = true, immune = false } = {}) {
  const effects = [];
  const actor = {
    id, uuid: `Scene.s.Token.${id}.Actor.${id}`, name: `Seg ${id}`, type: "npc", flags: {}, level: 3,
    system: { attributes: { hp: { value: 50, max: 50 } }, traits: { value: troop ? ["troop", "humanoid"] : ["humanoid"] }, details: { level: { value: 3 } } },
    items: [], conditions: [], itemTypes: { effect: effects, action: [] }, otherSegments: [], created: [],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      if (immune) return [];
      const made = sources.map((s, i) => ({ ...structuredClone(s), id: `${id}-fx${actor.created.length + i}`, parent: actor }));
      actor.created.push(...made);
      effects.push(...made);
      return made;
    }),
  };
  return actor;
}

/** n = 1 is the plain (non-troop) shape; n > 1 the live troop shape: one `tokens` entry, the rest through `actor.otherSegments`. */
function creature(n, { immuneSegments = [], prefix = "a" } = {}) {
  const actors = Array.from({ length: n }, (_, i) => segmentActor(`${prefix}${i}`, { troop: n > 1, immune: immuneSegments.includes(i) }));
  for (const a of actors) a.otherSegments = n > 1 ? actors.filter((x) => x !== a) : [];
  const own = actors[0];
  const token = { id: `t-${own.id}`, uuid: `Scene.s.Token.t-${own.id}`, actor: own, x: 100, y: 0, width: 1, height: 1, disposition: -1 };
  const combatant = { id: `c-${prefix}`, name: `Creature ${prefix}`, isDefeated: false, actor: own, token, tokens: [token] };
  return { combatant, actors, own };
}
const counts = (actors) => actors.map((a) => a.createEmbeddedDocuments.mock.calls.length);

beforeEach(() => {
  stubGlobals();
  globalThis.game.packs = { get: () => ({ getIndex: async () => [{ name: "Dazzled", _id: "dz1" }] }) };
});
afterEach(() => vi.restoreAllMocks());

describe("applyRevealingLight reaches every segment of a troop attacker", () => {
  const reactor = { actor: { uuid: "Actor.champ", level: 5 }, token: { uuid: "Token.champ" } };
  it("a 3-segment troop gets the Dazzled effect on all three actors, once each", async () => {
    const { combatant, actors } = creature(3);
    expect(await applyRevealingLight(reactor, combatant, { uuid: "Item.rl", img: "i.svg" })).toBe(true);
    expect(counts(actors)).toEqual([1, 1, 1]);
    for (const a of actors) expect(a.created[0].name).toBe("Revealing Light (Flash of Grandeur)");
  });
  it("a non-troop attacker gets it once", async () => {
    const { combatant, actors } = creature(1);
    await applyRevealingLight(reactor, combatant, { uuid: "Item.rl" });
    expect(counts(actors)).toEqual([1]);
  });
  it("a segment that drops the effect does not stop the others", async () => {
    const { combatant, actors } = creature(3, { immuneSegments: [1] });
    await applyRevealingLight(reactor, combatant, { uuid: "Item.rl" });
    expect(counts(actors)).toEqual([1, 1, 1]);
    expect(actors.map((a) => a.created.length)).toEqual([1, 0, 1]);
  });
});

describe("applyUntilHealed reaches every segment of a troop victim", () => {
  const source = { actorId: "src", tokenId: "tok", name: "Source" };
  it("a combatant target: all three actors get the Drained effect", async () => {
    const { combatant, actors } = creature(3);
    expect(await applyUntilHealed(combatant, { source, value: 1 })).toBe("applied");
    expect(actors.map((a) => a.created.length)).toEqual([1, 1, 1]);
    expect(actors[2].created[0].flags[MOD].untilHealed).toMatchObject({ sourceTokenId: "tok", conditionSlug: "drained", value: 1 });
  });
  it("an actor target (no combatant wrapper) also reaches the other segments", async () => {
    const { actors, own } = creature(3);
    expect(await applyUntilHealed(own, { source, value: 2, conditionSlug: "clumsy" })).toBe("applied");
    expect(actors.map((a) => a.created.length)).toEqual([1, 1, 1]);
  });
  it("a non-troop gets it once, and a repeat from the same source is 'present' with no second create", async () => {
    const { combatant, actors } = creature(1);
    expect(await applyUntilHealed(combatant, { source, value: 1 })).toBe("applied");
    expect(await applyUntilHealed(combatant, { source, value: 1 })).toBe("present");
    expect(counts(actors)).toEqual([1]);
  });
  it("the own actor dropping the effect is 'failed' and no other segment is written", async () => {
    const { combatant, actors } = creature(3, { immuneSegments: [0] });
    expect(await applyUntilHealed(combatant, { source, value: 1 })).toBe("failed");
    expect(actors.map((a) => a.created.length)).toEqual([0, 0, 0]);
  });
});

describe("createTimedEffectFromRules (npc-ended-by, sound-mimicry and false-foe's createEffect) already reaches every segment (#3445)", () => {
  it("a 3-segment troop target gets the timed penalty on all three actors", async () => {
    const { combatant: foe } = creature(1, { prefix: "f" });
    const t = creature(3, { prefix: "t" });
    const made = await createTimedEffectFromRules(foe, { name: "Ability", uuid: "Item.x" }, t.combatant, [], 60, { name: "Penalty" });
    expect(made).not.toBeNull();
    expect(t.actors.map((a) => a.created.length)).toEqual([1, 1, 1]);
  });
});

describe("one-actor creators create exactly once on a troop (#3489 verdicts)", () => {
  it("withSwallowOffGuard: one Off-Guard effect on the swallower's own actor, deleted after the roll", async () => {
    const swallower = creature(3, { prefix: "s" });
    const attacker = { id: "inside", name: "Inside" };
    const combat = { getFlag: (_m, k) => (k === "swallows" ? { inside: { swallowerId: swallower.combatant.id } } : undefined) };
    swallower.own.createEmbeddedDocuments = vi.fn(async (_t, s) => [{ ...s[0], delete: vi.fn(async () => {}) }]);
    const roll = vi.fn(async () => "rolled");
    expect(await withSwallowOffGuard(combat, attacker, swallower.combatant, roll)).toBe("rolled");
    expect(counts(swallower.actors)).toEqual([1, 0, 0]);
  });
  it("withCoverBonus: one cover effect on the attacked troop's own actor (every segment behind a blocker)", async () => {
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ _id: "I9lfZUiCwMiGogVi", name: "Effect: Cover", type: "effect", system: { rules: [] } }) }));
    const attacker = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[6, 0], [6, 2]]);
    const b1 = plainCombatant("b1", 3, 0);
    const b2 = plainCombatant("b2", 3, 1);
    const combat = makeCombat([attacker, ant.combatant, b1, b2], [attacker.token, ...ant.tokens, b1.token, b2.token]);
    await withCoverBonus(combat, attacker, ant.combatant, async () => "ok");
    expect(ant.actors.map((a) => a.createEmbeddedDocuments.mock.calls.length)).toEqual([1, 0]);
  });
  it("mirrorImmunity (display only): one Immune effect on the target actor", async () => {
    const { actors, own } = creature(3);
    expect(await mirrorImmunity({ targetActor: own, sourceActor: { id: "src", uuid: "Actor.src", name: "Src" }, item: { id: "it", name: "Spit", uuid: "Item.it" }, window: { kind: "seconds", seconds: 60 } })).toBe("created");
    expect(counts(actors)).toEqual([1, 0, 0]);
  });
  it("afflictions createMarker (a stateful record): one marker on the target actor", async () => {
    const { combatant, actors } = creature(3);
    const def = { slug: "rot", name: "Rot", level: 1, traits: ["disease"] };
    const marker = await createMarker(combatant, def, { tokenId: "src" }, { round: () => 1, worldTime: () => 1000 });
    expect(marker).not.toBeNull();
    expect(counts(actors)).toEqual([1, 0, 0]);
  });
  it("applyIronCommandExtraDamage: one effect on the reactor's own actor", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const reactor = creature(3, { prefix: "r" });
    const enemy = { token: { uuid: "Scene.s.Token.e1" } };
    expect(await applyIronCommandExtraDamage(reactor.combatant, enemy, { img: "i.svg", uuid: "Item.ic" })).toBe(true);
    expect(counts(reactor.actors)).toEqual([1, 0, 0]);
  });
});

describe("the dungeon-combat.mjs creators (their one creating line each)", () => {
  const src = readCombatSource();
  const bodyOf = (name) => { const i = src.indexOf(`async function ${name}(`); return src.slice(i, src.indexOf("\n}\n", i)); };
  it("castBuffSpellAndApply creates its pack effect on every segment (no e2e fixture exists for the spell cast: pinned here, live-checked by ops-verifier)", () => {
    const body = bodyOf("castBuffSpellAndApply");
    expect(body).toContain("createCopiesOnEachSegment(target, effectDoc.toObject())");
    expect(body).not.toContain("target.actor.createEmbeddedDocuments");
  });
});

describe("the verdict record and the wiring stay in step", () => {
  it("every family wired by the record has a test above or in the extended suites (named here so a new one is noticed)", () => {
    expect(wiredFamilies().sort()).toEqual([
      "applyBaseManeuverOutcome (Disarm effect)", "applyNpcCheckHeal (tinker effect)", "applyRevealingLight", "applyUntilHealed", "castBuffSpellAndApply",
      "executeGunslingerFeat (Cover Fire ranged penalty)", "false-foe", "npc-ended-by-execute", "sound-mimicry",
    ].sort());
    expect(TROOP_EFFECT_VERDICTS.filter((v) => v.verdict === "oneActor")).toHaveLength(7);
  });
});
