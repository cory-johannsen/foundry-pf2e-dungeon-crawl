import { describe, it, expect } from "vitest";
import { resolvableFire, recordedEffectsOn, rollRecorded, npcCounteractRank, creatureReachFeet, creatureSpellAttack, fireOutcomeFor } from "../scripts/npc-counteract-targets.mjs";

const MID = "pf2e-dungeon-crawl";

// #1956: the shared reader of the counteract numbers the module recorded (fires: #1078, effects: #1105/#1096).
describe("resolvableFire", () => {
  const fire = { id: "spell:s1", kind: "spellFire", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 0, y: 0 } };
  it("is true for a lit magical fire with both numbers", () => expect(resolvableFire(fire)).toBe(true));
  it("is false without a DC, without a rank, unlit or non-magical", () => {
    expect(resolvableFire({ ...fire, casterDc: undefined })).toBe(false);
    expect(resolvableFire({ ...fire, spellRank: undefined })).toBe(false);
    expect(resolvableFire({ ...fire, lit: false })).toBe(false);
    expect(resolvableFire({ ...fire, magical: false })).toBe(false);
    expect(resolvableFire(null)).toBe(false);
  });
  it("a registry source that carries a rank of 0 (a cantrip) is still resolvable", () => {
    expect(resolvableFire({ ...fire, spellRank: 0 })).toBe(true);
  });
});

describe("recordedEffectsOn", () => {
  // The Charm marker as save-outcome-effects.mjs writes it (flags.<module>.saveOutcome; origin in system.context.origin.actor).
  const charm = (over = {}) => ({
    id: "e1", name: "Charm: no hostile actions", type: "effect",
    flags: { [MID]: { agentSelfEffect: true, saveOutcome: { kind: "hostileActionBlock", sourceActorUuid: "Actor.foe", spell: "charm", via: "spell", rank: 1, counteractDC: 21, counteractRank: 1, counteractLevel: 1, ...over } } },
    system: { context: { origin: { actor: "Actor.foe" } } },
  });
  // A Sleep style marker: kind spellEffect, no sourceActorUuid in the saveOutcome, only the origin context.
  const sleep = { id: "e2", name: "Sleep: unconscious", type: "effect", flags: { [MID]: { saveOutcome: { kind: "spellEffect", spell: "sleep", rank: 3, counteractDC: 28, counteractRank: 3, counteractLevel: 5 } } }, system: { context: { origin: { actor: "Actor.foe2" } } } };
  // A curse as curse.mjs writes it: level and DC, no rank.
  const curse = { id: "e3", name: "Curse", type: "effect", flags: { [MID]: { curse: { sourceAbility: "Evil Eye", counteractLevel: 5, counteractDC: 24 } } }, system: { context: { origin: { actor: "Actor.foe" } } } };
  const plain = { id: "e4", name: "Bless", type: "effect", flags: {}, system: {} };

  it("returns a Charm marker with its recorded DC, rank and source", () => {
    const [r] = recordedEffectsOn({ itemTypes: { effect: [charm()] } });
    expect(r).toMatchObject({ dc: 21, rank: 1, sourceActorUuid: "Actor.foe" });
    expect(r.effect.id).toBe("e1");
  });
  it("reads a Sleep marker's source from the origin context", () => {
    const [r] = recordedEffectsOn({ itemTypes: { effect: [sleep] } });
    expect(r).toMatchObject({ dc: 28, rank: 3, sourceActorUuid: "Actor.foe2" });
  });
  it("a curse with only a level resolves to the rank half the level rounded up", () => {
    const [r] = recordedEffectsOn({ itemTypes: { effect: [curse] } });
    expect(r).toMatchObject({ dc: 24, rank: 3 });
  });
  it("skips an effect with no record, a non-finite DC or rank, or a missing DC", () => {
    expect(recordedEffectsOn({ itemTypes: { effect: [plain, charm({ counteractDC: null }), charm({ counteractDC: "x" }), charm({ counteractRank: undefined, counteractLevel: undefined })] } })).toEqual([]);
  });
  it("excludes an effect whose source is in sideIds (the own-side rule)", () => {
    const actor = { itemTypes: { effect: [charm(), sleep] } };
    expect(recordedEffectsOn(actor, { sideIds: ["Actor.foe"] }).map((r) => r.effect.id)).toEqual(["e2"]);
    expect(recordedEffectsOn(actor, { sideIds: ["Actor.foe", "Actor.foe2"] })).toEqual([]);
  });
  it("requireSource drops an effect whose source cannot be determined", () => {
    const anon = { ...charm({ sourceActorUuid: undefined }), system: {} };
    expect(recordedEffectsOn({ itemTypes: { effect: [anon] } })).toHaveLength(1);
    expect(recordedEffectsOn({ itemTypes: { effect: [anon] } }, { requireSource: true })).toEqual([]);
  });
  it("works for itemTypes.effect as an Array and as a Collection-like with contents", () => {
    const arr = recordedEffectsOn({ itemTypes: { effect: [charm()] } });
    const coll = recordedEffectsOn({ itemTypes: { effect: { contents: [charm()], [Symbol.iterator]: function* () { yield charm(); } } } });
    expect(coll).toHaveLength(1);
    expect(coll[0].dc).toBe(arr[0].dc);
  });
  it("reads the flag through getFlag when flags is not a plain object", () => {
    const viaGetFlag = { id: "e5", flags: {}, getFlag: (m, k) => (m === MID && k === "saveOutcome" ? charm().flags[MID].saveOutcome : undefined), system: {} };
    expect(recordedEffectsOn({ itemTypes: { effect: [viaGetFlag] } })).toHaveLength(1);
  });
  it("no effects at all is an empty list", () => {
    expect(recordedEffectsOn({})).toEqual([]);
    expect(recordedEffectsOn(null)).toEqual([]);
  });
});

describe("rollRecorded", () => {
  // modifier 10, rank 2 vs rank 3 target at DC 20.
  const roll = (face) => rollRecorded({ modifier: 10, counteractorRank: 2, dc: 20, targetRank: 3, rng: () => (face - 1) / 20 });
  it("a critical success counteracts", () => expect(roll(20)).toMatchObject({ total: 30, degree: "criticalSuccess", counteracted: true }));
  it("a success against a rank up to one higher counteracts", () => expect(roll(10)).toMatchObject({ total: 20, degree: "success", counteracted: true }));
  it("a failure against a higher rank does not", () => expect(roll(5)).toMatchObject({ degree: "failure", counteracted: false }));
  it("a critical failure never does", () => expect(roll(1)).toMatchObject({ degree: "criticalFailure", counteracted: false }));
  it("a failure against a strictly lower rank counteracts", () => {
    expect(rollRecorded({ modifier: 10, counteractorRank: 4, dc: 20, targetRank: 3, rng: () => 4 / 20 })).toMatchObject({ degree: "failure", counteracted: true });
  });
});

describe("npcCounteractRank", () => {
  it("returns the stated rank", () => expect(npcCounteractRank({ system: { details: { level: { value: 9 } } } }, 2)).toBe(2));
  it("else half the level rounded up, from system.details.level.value or the derived actor.level", () => {
    expect(npcCounteractRank({ system: { details: { level: { value: 7 } } } })).toBe(4);
    expect(npcCounteractRank({ level: 6 })).toBe(3);
    expect(npcCounteractRank({})).toBe(0);
  });
});

describe("creatureReachFeet", () => {
  it("reads the derived system.attributes.reach.base, else 5", () => {
    expect(creatureReachFeet({ system: { attributes: { reach: { base: 10, manipulate: 10 } } } })).toBe(10);
    expect(creatureReachFeet({ system: { attributes: { reach: { base: 0 } } } })).toBe(0);
    expect(creatureReachFeet({ system: { attributes: {} } })).toBe(5);
    expect(creatureReachFeet(null)).toBe(5);
  });
});

describe("creatureSpellAttack", () => {
  // Live: actor.spellcasting is a Collection of SpellcastingEntry objects; each has a Statistic (check.mod, dc.value).
  class Coll extends Map {
    [Symbol.iterator]() { return this.values(); }
    get contents() { return Array.from(this.values()); }
  }
  const entry = (over = {}) => ({ id: "e1", statistic: { check: { mod: 17 }, dc: { value: 25 } }, system: { spelldc: { value: 17, dc: 25 } }, ...over });
  it("reads the first spellcasting statistic's attack modifier (a live Collection)", () => {
    expect(creatureSpellAttack({ spellcasting: new Coll([["e1", entry()]]) })).toBe(17);
  });
  it("reads it from a plain array of entries too", () => {
    expect(creatureSpellAttack({ spellcasting: [entry()] })).toBe(17);
  });
  it("falls back to the entry's own system.spelldc.value (compendium shape: attack +17 against DC 25)", () => {
    expect(creatureSpellAttack({ spellcasting: [entry({ statistic: undefined })] })).toBe(17);
  });
  it("falls back to the spell DC minus 10 when no entry states an attack modifier", () => {
    expect(creatureSpellAttack({ system: { attributes: { spellDC: { value: 25 } } } })).toBe(15);
  });
  it("is null when nothing is known", () => {
    expect(creatureSpellAttack({})).toBeNull();
  });
});

// #1978: what Manipulate Flames may do with a fire, from who made it and who controls it.
describe("fireOutcomeFor", () => {
  const fire = { id: "spell:s1", kind: "spellFire", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 0, y: 0 } };
  const side = { sideActorUuids: ["Actor.dragon1", "Actor.ally1"], tokenId: "dragonTok" };
  it("ends a fire whose recorded caster is not on the dragon's side", () => {
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.mage1" }, null, side)).toBe("end");
  });
  it("takes control of a fire with no recorded caster and no controller", () => {
    expect(fireOutcomeFor(fire, null, side)).toBe("control");
  });
  it("offers nothing for an ally's fire, nor for the dragon's own", () => {
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.ally1" }, null, side)).toBeNull();
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.dragon1" }, null, side)).toBeNull();
  });
  it("offers nothing for a fire this dragon already controls, whoever cast it", () => {
    const mine = { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 2 };
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.mage1" }, mine, side)).toBeNull();
    expect(fireOutcomeFor(fire, mine, side)).toBeNull();
  });
  it("the controller, not the original caster, decides: an enemy controller's fire is ended; an ally controller's is left alone", () => {
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.ally1" }, { controllerTokenId: "x", controllerActorUuid: "Actor.mage1", since: 1 }, side)).toBe("end");
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.mage1" }, { controllerTokenId: "y", controllerActorUuid: "Actor.ally1", since: 1 }, side)).toBeNull();
  });
  it("offers nothing for an unresolvable fire (no DC, no rank, unlit, non-magical) or no source", () => {
    for (const bad of [{ ...fire, casterDc: undefined }, { ...fire, spellRank: undefined }, { ...fire, lit: false }, { ...fire, magical: false }, null]) {
      expect(fireOutcomeFor(bad, null, side)).toBeNull();
    }
  });
  it("works with no side given (everything recorded is an enemy's)", () => {
    expect(fireOutcomeFor({ ...fire, casterActorUuid: "Actor.mage1" }, null)).toBe("end");
  });
});
